// AI calls go straight from the headset. Preferred path: the homework PC runs the models locally
// (Ollama) and serves them over LAN via pc-ai/server.mjs — Ansar 2026-12-12: "make an isolated section
// inside the harness which is specifically for the MetaQuest AI... my PC AI would help me with the math
// homework". Groq stays the automatic fallback when the PC is off or unreachable.
const API = 'https://api.groq.com/openai/v1';
export const MODELS = { vision: 'qwen/qwen3.8-27b', reason: 'openai/gpt-oss-120b', fast: 'openai/gpt-oss-20b', speech: 'whisper-large-v3-turbo' };

/* ---------- PC AI (local, no quota, no daily limit) ---------- */
// Probe order matters: the TWA page is https on github.io, which blocks raw http:// LAN fetches as
// mixed content but TRUSTS http://127.0.0.1 — so the USB tunnel (adb reverse tcp:8790 tcp:8790) is
// candidate 1. Candidate 2 is the Tailscale Funnel public https endpoint (server.mjs serves the
// tailnet cert on loopback:443 and funnel dials it): wireless, no Tailscale app on the Quest, and it
// carries the x-pc-token header the public side requires. Candidate 3 is the raw LAN IP (dead while
// three live paths, first one that answers wins: USB tunnel, Tailscale Funnel (public https, token),
// LAN. (The old "router isolates clients" claim was retracted 2026-12-12 — LAN fetches 200 from the
// https TWA page; the unreachable readings were the router-hang window.) Funnel edge can be cold-slow
// from the headset, hence the 9 s probe window (measured: 5 s skipped a working funnel).
const PC_CANDIDATES = ['http://127.0.0.1:8790', 'https://birbs-world.platypus-procyon.ts.net', 'http://192.168.50.131:8790'];
const pcToken = () => localStorage.getItem('hw.pctoken') || '';
const pcHeaders = () => (pcToken() ? { 'x-pc-token': pcToken() } : {});
export const pc = { up: false, url: localStorage.getItem('hw.pcUrl') || '', checked: 0 };
// 2026-12-12 ~18:5x: the PC lane is now basalt — the assistant's own resident model (multimodal,
// 163k ctx, already in VRAM, zero extra cost, no quota). Ansar: Groq was "very very inefficient and
// slow", and he won't be prompting the assistant mid-homework, so the homework brain IS the
// assistant's brain in an isolated lane on the same resident model. The Ollama models stay
// reachable by name; Groq stays the last-resort fallback (502/503/network drop, below).
const PC_BY_VALUE = { [MODELS.vision]: 'basalt', [MODELS.reason]: 'basalt', [MODELS.fast]: 'basalt' };
export async function probePC() {
  pc.checked = Date.now();
  const tryUrl = async (u) => {
    try { return (await fetch(u + '/health', { headers: pcHeaders(), signal: AbortSignal.timeout(9000) })).ok; } catch { return false; }
  };
  if (pc.url && await tryUrl(pc.url)) { pc.up = true; return true; }
  const pinned = localStorage.getItem('hw.pcUrl');
  if (!pinned) {
    for (const c of PC_CANDIDATES) {
      if (await tryUrl(c)) { pc.url = c; pc.up = true; return true; }
    }
  }
  pc.up = false;
  return false;
}
probePC(); setInterval(probePC, 60000); // re-check every minute: PC sleeps/wakes with his study sessions

export const getKey = () => localStorage.getItem('hw.groq') || '';
export const setKey = (k) => localStorage.setItem('hw.groq', k.trim());

/* ---------- timing: every request logs time to first word ---------- */
export const metrics = JSON.parse(localStorage.getItem('hw.metrics') || '[]');
export let onBusy = null; export const setOnBusy = (f) => { onBusy = f; };
function record(m) {
  metrics.push({ ...m, at: Date.now() }); if (metrics.length > 300) metrics.shift();
  localStorage.setItem('hw.metrics', JSON.stringify(metrics));
  console.info(`[speed] ${m.name}: first word ${m.ttft} ms, done ${m.total} ms (${m.model}${m.kb ? ', ' + m.kb + ' KB image' : ''})`);
}
const imgKB = (body) => { let n = 0; for (const msg of body.messages) if (Array.isArray(msg.content)) for (const c of msg.content) if (c.image_url) n += c.image_url.url.length * 0.75; return Math.round(n / 1024); };

/* Groq counts image pixels against the DAILY token quota: one 1280x1280 passthrough photo burns
   ~2k tokens per call and the free tier only has 200k/day. Downscale anything big to a 1100 px
   JPEG before it leaves the device, and cache so repeated reads of the same photo cost nothing. */
const shrinkCache = new Map();
async function doShrink(dataUrl) {
  try {
    if (dataUrl.length < 300000) return dataUrl;
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
    const s = Math.min(1, 1100 / Math.max(img.width, img.height));
    if (s >= 1) return dataUrl;
    const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch { return dataUrl; }
}
export async function shrinkImage(dataUrl) {
  let p = shrinkCache.get(dataUrl);
  if (!p) { p = doShrink(dataUrl); shrinkCache.set(dataUrl, p); }
  return p;
}

let extraCtx = '';
export const setExtraCtx = (t) => { extraCtx = t || ''; };
async function post(url, body) {
  if (extraCtx && Array.isArray(body.messages)) { // the teacher-materials dossier the student opened: every prompt can use it
    const sys = body.messages.find((m) => m.role === 'system');
    if (sys && typeof sys.content === 'string') sys.content += `\n\nContext the student opened earlier (their teacher's posts about the current unit). Use it when relevant, never invent beyond it:\n${extraCtx}`;
  }
  // Measured 2026-12-11: the on-demand tier caps qwen vision at 1000 OUTPUT tokens/min, so any
  // vision call asking for 4000 is rejected before quota even matters. Clamp, and shrink images.
  // (The clamp is Groq-only; the local PC model has no such cap.)
  let pcModel = pc.up ? PC_BY_VALUE[body.model] : null;
  if (!pcModel && body.model === MODELS.vision && body.max_tokens > 950) body.max_tokens = 950;
  if (Array.isArray(body.messages)) for (const m of body.messages) if (Array.isArray(m.content)) for (const c of m.content) if (c.image_url) c.image_url.url = await shrinkImage(c.image_url.url);
  let u = url, headers = { 'Content-Type': 'application/json' }, b = body;
  if (pcModel) { u = pc.url + '/v1/chat/completions'; b = { ...body, model: pcModel }; Object.assign(headers, pcHeaders()); }
  else headers.Authorization = `Bearer ${getKey()}`;
  for (let i = 0; ; i++) {
    let r;
    try { r = await fetch(u, { method: 'POST', headers, body: JSON.stringify(b) }); }
    catch (e) {
      // PC unreachable mid-session: drop to Groq for this call and stop trusting the PC until the next probe
      if (pcModel && i === 0) {
        pc.up = false; onBusy?.('PC AI unreachable — using the cloud AI instead');
        u = url; b = body; pcModel = null; headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${getKey()}` };
        continue;
      }
      throw e;
    }
    // PC said 502/503 (ollama down, or not enough free video memory): same graceful drop to Groq
    if (pcModel && (r.status === 502 || r.status === 503)) {
      pc.up = false; onBusy?.('PC AI busy or out of video memory — using the cloud AI instead');
      u = url; b = body; pcModel = null; headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${getKey()}` };
      continue;
    }
    if (r.ok) return r;
    if (r.status === 401) throw new Error('The AI key was refused. Pair again from the start page.');
    if (r.status === 429) {
      const wait = parseFloat(r.headers.get('retry-after') || '2');
      if (wait > 20) throw new Error('The free AI daily limit is used up — it resets once a day, so photo reading is paused until then. Voice and typing still work.');
      if (i < 3) { // free-tier per-minute limit: wait exactly as long as Groq says
        const w = Math.min(12, wait); onBusy?.(`Busy for ${Math.ceil(w)} s (free AI limit), retrying…`);
        await new Promise((res) => setTimeout(res, w * 1000)); onBusy?.(''); continue;
      }
    }
    if (i >= 1) throw new Error(`AI error ${r.status}: ${(await r.text()).slice(0, 200)}`);
    await new Promise((res) => setTimeout(res, 500));
  }
}

async function chat(body, name = 'request') {
  const t0 = performance.now(), r = await post(`${API}/chat/completions`, body), j = await r.json(), total = Math.round(performance.now() - t0);
  record({ name, model: body.model, ttft: total, total, kb: imgKB(body), stream: false });
  return j.choices[0].message.content;
}

/** Streamed answer: onText(textSoFar) fires as words arrive. Returns the full text. */
export let userBusy = 0;
const BACKGROUND = /^(read \d|check lines|plan)/;
export async function streamChat(body, name, onText) {
  const fg = !BACKGROUND.test(name); if (fg) userBusy++;
  try { return await streamChatInner(body, name, onText); } finally { if (fg) userBusy--; }
}
async function streamChatInner(body, name, onText) {
  const t0 = performance.now(); let first = 0, text = '';
  const r = await post(`${API}/chat/completions`, { ...body, stream: true });
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:') || line === 'data: [DONE]') continue;
      const d = JSON.parse(line.slice(5)).choices?.[0]?.delta; if (!d?.content) continue;
      if (!first) first = Math.round(performance.now() - t0);
      text += d.content; onText?.(text);
    }
  }
  record({ name, model: body.model, ttft: first || Math.round(performance.now() - t0), total: Math.round(performance.now() - t0), kb: imgKB(body), stream: true });
  return text;
}

const json = (s) => {
  const t = s.trim().replace(/^```(json)?/i, '').replace(/```$/, '');
  return JSON.parse(t);
};

const MATH_STYLE =
  'Write all math as plain Unicode a student reads easily: x², x³, √, ±, ≤, ≥, ≠, π, θ, ·, fractions as a/b. Never use LaTeX, $ or backslashes.';

/** Read every question + the student's final answer from a page photo. */
export async function readPage(dataUrl) {
  const out = await chat({
    model: MODELS.vision,
    response_format: { type: 'json_object' },
    max_tokens: 4000,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text:
          'This is a photo of a student\'s handwritten homework. Return JSON {"items":[{"n":"question number as written","question":"the problem as written","work":"the student\'s working, short","answer":"the student\'s final answer exactly as written"}]}. ' +
          'Transcribe exactly, including mistakes; never correct anything. For expand/simplify/factor/prove questions the answer is the student\'s written result (for "(x+2)(x-3) = x² - x - 6" the question is "(x+2)(x-3)" and the answer is "x² - x - 6"). Skip questions with no answer yet. If the photo shows no homework, return {"items":[],"note":"what you see instead"}. ' + MATH_STYLE },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    }],
  });
  const j = json(out);
  return { items: Array.isArray(j) ? j : j.items || [], note: j.note || '' };
}

/** Transcribe an answer key (photo, PDF page render, or screenshot) to text once. */
export async function readKey(dataUrls) {
  const parts = dataUrls.slice(0, 4).map((u) => ({ type: 'image_url', image_url: { url: u } }));
  return chat({
    model: MODELS.vision,
    max_tokens: 4000,
    messages: [{ role: 'user', content: [
      { type: 'text', text: 'This is a teacher\'s answer key. List every question number with its answer, one per line, like "3) x = ±3". ' + MATH_STYLE },
      ...parts,
    ] }],
  });
}

/** Mark the items: compare with the key when there is one, otherwise solve. */
export async function mark(items, keyText) {
  const out = await chat({
    model: MODELS.reason,
    reasoning_effort: 'medium',
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content:
        'You mark high-school homework. For each item decide if the student\'s final answer is correct. ' +
        (keyText ? 'Compare with the ANSWER KEY (match question numbers; accept equivalent forms such as 0.5 = 1/2). If the key lacks a question, solve it yourself. ' : 'There is no answer key: solve each problem yourself carefully. ') +
        'If an item\'s answer is empty but its question or work already contains the student\'s result, judge that result; never mark wrong just because a field is empty. ' +
        'Return JSON {"results":[{"n":"","correct":true,"expected":"the correct final answer","hint":"one short sentence naming the exact mistake, without the full solution; empty if correct","topic":"the skill tested, 2-5 words, e.g. solving quadratics by square roots","fromKey":true}]}. ' + MATH_STYLE },
      { role: 'user', content: (keyText ? `ANSWER KEY:\n${keyText}\n\n` : '') + `STUDENT ITEMS:\n${JSON.stringify(items)}` },
    ],
  });
  return json(out).results || [];
}

const VISUAL_SPEC =
  '"visual": one of ' +
  '{"type":"function","title":"","exprs":["x^2-4x+3"],"x":[-2,6],"marks":[{"x":2,"y":-1,"label":"vertex (2, -1)"}]} (2D graph, mathjs syntax, up to 3 exprs), ' +
  '{"type":"surface","title":"","expr":"x^2-y^2","x":[-3,3],"y":[-3,3]} (3D z=f(x,y)), ' +
  '{"type":"points","title":"","points":[{"x":1,"y":2,"label":"(1, 2)"}],"connect":true} (plot points / a line through them), ' +
  '{"type":"triangle","title":"","sides":{"a":3,"b":4,"c":5},"labels":{"A":"","B":"","C":""}} (right or general triangle), ' +
  '{"type":"numberline","title":"","from":-5,"to":5,"marks":[{"x":2,"label":"x = 2","open":false}],"shade":[2,5]} or null when nothing helps.';

/** math-teach style explanation: a reason for every step, then a check question. */
export async function explain({ question, answer, expected, hint, ask, style }) {
  const out = await chat({
    model: MODELS.reason,
    reasoning_effort: 'medium',
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content:
        'You are a patient math tutor for a high-school student. Teaching rules: give the reason for every step (why it is allowed or why we do it), keep each step to one idea, use plain layout, ' +
        'start from what the student already did and name exactly where it went wrong, never skip algebra, and finish by checking understanding with one short question the student answers. ' +
        (style === 'different' ? 'The student did not get the first explanation: use a different angle (a picture, a simpler number example, or working backwards). ' : '') +
        'Include a visual whenever the problem involves x and y, a function, an equation in one variable, slope, geometry or an inequality. For an equation in one variable, graph both sides as two functions (e.g. exprs ["2x^2","18"]) and mark where they cross, because the crossings are the solutions. Use null only for pure arithmetic. ' +
        'Return JSON {"title":"short","mistake":"one sentence on where the student went wrong, or empty","steps":[{"do":"the math line","why":"the reason, one or two sentences"}],' +
        '"visual":null,"check":{"question":"","answer":"","hint":""},"idea":"one-sentence big idea to remember"}. ' + VISUAL_SPEC + ' ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ question, studentAnswer: answer, correctAnswer: expected, markerHint: hint, studentQuestion: ask || '' }) },
    ],
  });
  return json(out);
}

/** Check the student's spoken reply to the understanding question. */
export async function checkReply(check, reply) {
  const out = await chat({
    model: MODELS.fast,
    reasoning_effort: 'low',
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Judge a student\'s reply to a check question. Return JSON {"ok":true,"say":"one or two encouraging sentences: confirm, or gently show the gap"}. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ question: check.question, expected: check.answer, reply }) },
    ],
  });
  return json(out);
}

/** Explain-out-loud: judge her spoken explanation of one question; probe the hole or close it out. */
export async function explainJudge({ question, method, log, said, round, max }) {
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'You are a warm math tutor listening to a student EXPLAIN a problem out loud (her words, transcribed by speech-to-text, so expect small transcription noise). ' +
        'Judge whether the explanation is correct AND complete: right method, right reasoning, no skipped justification. ' +
        (method ? 'Her teacher\'s method, for reference: ' + method + '. ' : '') +
        'If there is a hole, ask exactly ONE short probing follow-up question about that hole, in plain spoken language. ' +
        'If it holds up, say specifically what was right and close it out warmly. ' +
        'Return JSON {"verdict":"solid"|"hole","say":"what you say out loud, under 40 words, spoken language, no markdown","nextQ":"the follow-up question, empty string when solid"}' },
      { role: 'user', content: JSON.stringify({ question, priorExplanation: log, currentExplanation: said, round, max }) },
    ],
  });
  return json(out);
}

/** Speech to text for the hold-to-ask button. */
export async function transcribe(blob) {
  const fd = new FormData();
  fd.append('file', blob, /wav/.test(blob.type) ? 'ask.wav' : 'ask.webm');
  fd.append('model', MODELS.speech);
  fd.append('language', 'en');
  const t0 = performance.now(), r = await fetch(`${API}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${getKey()}` }, body: fd });
  record({ name: 'hear voice', model: MODELS.speech, ttft: Math.round(performance.now() - t0), total: Math.round(performance.now() - t0), kb: Math.round(blob.size / 1024), stream: false });
  if (!r.ok) throw new Error(`Speech error ${r.status}`);
  return (await r.json()).text.trim();
}

export async function ping() {
  const r = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${getKey()}` } });
  return r.ok;
}

/* ---------------- live pencil watch ---------------- */
/** Read the problem being worked on right now and every line written for it so far. */
export async function watchRead(dataUrl) {
  const out = await chat({
    model: MODELS.vision, response_format: { type: 'json_object' }, max_tokens: 2000,
    messages: [{ role: 'user', content: [
      { type: 'text', text:
        'A student is writing homework right now. Find the problem they are currently working on (the one with the newest or unfinished working, usually the lowest on the page). ' +
        'Return JSON {"n":"its number or empty","problem":"the problem as printed or written","lines":["each line of the student\'s working for it, top to bottom, exactly as written, mistakes included"]}. ' +
        'If the pen or hand hides part of a line, give the visible part. If no working is visible, return {"lines":[]}. ' + MATH_STYLE },
      { type: 'image_url', image_url: { url: dataUrl } },
    ] }],
  });
  return json(out);
}

/** Check the working line by line; never reveal the answer. */
export async function watchCheck(problem, lines) {
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content:
        'You watch a student work a math problem line by line. Check each line follows correctly from the previous line (or from the problem for line 1). ' +
        'Unfinished last lines are fine; only judge what is written. Return JSON {"bad":-1,"hint":"","topic":"skill, 2-5 words","done":false,"praise":""} where bad is the index (0-based) of the FIRST line with a mistake or -1, ' +
        'hint is one short nudge that points at what to re-check in that line without giving the corrected line or the answer, done is true when the last line is a correct final answer, praise is a 3-6 word note when done. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ problem, lines }) },
    ],
  });
  return json(out);
}

/* ---------------- page diagram -> 3D ---------------- */
export async function describeDiagram(dataUrl) {
  return chat({
    model: MODELS.vision, max_tokens: 1500,
    messages: [{ role: 'user', content: [
      { type: 'text', text: 'Describe the main diagram, graph, figure or setup on this page precisely so someone could rebuild it in 3D: what kind it is (function graph, vectors, 3D solid, triangle/geometry, molecule or chemical structure, physics setup such as an incline, projectile, forces, pulley, lens), every number, label, angle, length, unit and equation, and how the parts connect. If there is no diagram, describe the problem it shows. ' + MATH_STYLE },
      { type: 'image_url', image_url: { url: dataUrl } },
    ] }],
  });
}

export const MODEL_SPEC =
  'Return JSON {"title":"","model":SPEC,"notes":["2-4 short facts to notice while turning it"]} where SPEC is one of: ' +
  '{"type":"function","exprs":["x^2-4"],"x":[-4,4],"marks":[{"x":2,"y":0,"label":""}]} | ' +
  '{"type":"surface","expr":"x^2-y^2","x":[-3,3],"y":[-3,3]} | ' +
  '{"type":"points","points":[{"x":1,"y":2,"label":""}],"connect":true} | ' +
  '{"type":"triangle","sides":{"a":3,"b":4,"c":5},"labels":{"A":"","B":"","C":""}} | ' +
  '{"type":"numberline","from":-5,"to":5,"marks":[{"x":2,"label":"","open":false}],"shade":[2,5]} | ' +
  '{"type":"vectors","vectors":[{"from":[0,0,0],"to":[3,4,0],"label":"a"}],"showSum":true} (3D arrows, x y z) | ' +
  '{"type":"solid","shape":"prism|cube|cylinder|cone|sphere|pyramid|cuboid","dims":{"w":4,"h":3,"d":2,"r":0,"l":0},"labels":["h = 3 cm"],"unit":"cm"} | ' +
  '{"type":"molecule","atoms":[{"el":"C","x":0,"y":0,"z":0}],"bonds":[[0,1,1]]} (3D coordinates in ångström with realistic bond angles, include hydrogens) | ' +
  '{"type":"incline","angle":30,"mass":"5 kg","forces":[{"name":"mg","dir":"down","mag":49},{"name":"N","dir":"normal","mag":42},{"name":"f","dir":"up-slope","mag":10}]} | ' +
  '{"type":"projectile","v0":20,"angle":45,"g":9.8,"unit":"m"}.';

export async function diagramModel(description) {
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'medium', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Turn a description of a homework diagram into a 3D model spec the student can grab and turn. Use the numbers from the description. ' + MODEL_SPEC + ' ' + MATH_STYLE },
      { role: 'user', content: description },
    ],
  });
  return json(out);
}

/* ---------------- week plan ---------------- */
export async function planWeek(items, today) {
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'medium', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content:
        'You plan a high-school student\'s homework week. Spread work so nothing is rushed the night before, put the nearest due dates and bigger tasks first, keep each evening under about 2 hours, and estimate minutes realistically. ' +
        'Return JSON {"note":"one encouraging sentence about the week","days":[{"date":"YYYY-MM-DD","tasks":[{"id":"","minutes":30,"why":"short reason it is today"}]}]} covering today and the next 6 days, only using ids given. Days with nothing get an empty list.' },
      { role: 'user', content: JSON.stringify({ today, assignments: items }) },
    ],
  });
  return json(out);
}

/* ---------------- practice from mistakes ---------------- */
export async function makeQuiz(weak, n = 5) {
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'medium', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content:
        `Write a ${n}-question practice quiz for a high-school student, aimed at their weak spots (most practice on the topics with the most recent mistakes). Make each question new but the same skill as their real mistakes, ` +
        'start easier and get harder, one clear final answer each, solvable on paper in 2-5 minutes. Return JSON {"title":"","questions":[{"q":"","answer":"","topic":"","solution":["short worked lines"]}]}. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify(weak) },
    ],
  });
  return json(out);
}

/** Read the student's paper answer to one practice question and judge it. */
export async function checkPractice(dataUrl, q) {
  const read = await chat({
    model: MODELS.vision, response_format: { type: 'json_object' }, max_tokens: 1200,
    messages: [{ role: 'user', content: [
      { type: 'text', text: `The student just worked this question on paper: "${q.q}". Return JSON {"lines":["their working, top to bottom"],"answer":"their final answer exactly as written, or empty"}. Look at the newest working. ` + MATH_STYLE },
      { type: 'image_url', image_url: { url: dataUrl } },
    ] }],
  });
  const r = json(read);
  const verdict = await chat({
    model: MODELS.reason, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Judge a practice answer. Accept equivalent forms. Return JSON {"correct":true,"say":"one sentence: confirm, or name the exact slip without giving the answer"}. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ question: q.q, correctAnswer: q.answer, studentWork: r.lines, studentAnswer: r.answer }) },
    ],
  });
  return { ...json(verdict), answer: r.answer, lines: r.lines || [] };
}

/* ---------------- whiteboard teacher ---------------- */
export async function whyStep(problem, steps, k, question) {
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'You are a calm math teacher at a whiteboard. Answer the student\'s question about one step in 2-4 short sentences a teenager follows, giving the reason (the rule or idea that makes it allowed). Return JSON {"say":"spoken answer","board":"a short note to write on the board, under 60 characters"}. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ problem, steps, stepNumber: k + 1, question: question || 'Why that step?' }) },
    ],
  });
  return json(out);
}

/* speech: Groq Orpheus when the account has accepted its terms, else the headset's own voice */
let ttsOk = localStorage.getItem('hw.tts') !== 'no', voice = localStorage.getItem('hw.voice') || 'diana';
export const VOICES = ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'];
export const getVoice = () => voice;
export function setVoice(v) { voice = v; localStorage.setItem('hw.voice', v); }
export const getTts = () => ttsOk;
export function setTts(on) { ttsOk = on; localStorage.setItem('hw.tts', on ? 'yes' : 'no'); }
let current = null;
let speakSeq = 0; // epoch: two speak() calls racing on fetch must not both play (the "two voices at once" bug)
export let speaking = false;
export function stopSpeaking() { speakSeq++; speaking = false; if (current) { current.pause(); current = null; } window.speechSynthesis?.cancel?.(); }
/** Speak text; resolves when finished (or after a reading-time estimate if muted). */
export async function speak(text, onStart) {
  stopSpeaking();
  const my = ++speakSeq;
  const spoken = text.replace(/²/g, ' squared').replace(/³/g, ' cubed').replace(/√/g, 'the square root of ').replace(/±/g, 'plus or minus ').replace(/·/g, ' times ').replace(/≠/g, ' is not equal to ').replace(/≤/g, ' is at most ').replace(/≥/g, ' is at least ').replace(/π/g, 'pi');
  if (ttsOk) {
    try {
      const r = await fetch(`${API}/audio/speech`, { method: 'POST', headers: { Authorization: `Bearer ${getKey()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', input: spoken.slice(0, 1000), voice, response_format: 'wav' }) });
      if (my !== speakSeq) return; // a newer speak() took over while we were fetching
      if (r.ok) {
        const blob = await r.blob();
        if (my !== speakSeq) return;
        const a = new Audio(URL.createObjectURL(blob)); current = a;
        speaking = true; try { return await new Promise((res) => { a.onended = res; a.onerror = res; a.onplay = () => onStart?.(a.duration);
          // WebView may block autoplay until the first touch: retry the play on the first gesture instead of failing silently
          a.play().catch(() => { const g = () => { document.removeEventListener('pointerdown', g); document.removeEventListener('keydown', g); a.play().catch(() => {}); };
            document.addEventListener('pointerdown', g); document.addEventListener('keydown', g); setTimeout(res, 10000); }); }); } finally { speaking = false; }
      }
      const err = await r.text();
      if (/terms|model_terms_required|not found|does not exist/i.test(err)) { ttsOk = false; localStorage.setItem('hw.tts', 'no'); }
      const m = /voice must be one of[^\[]*\[([^\]]+)\]/i.exec(err);
      if (m) { voice = m[1].split(/[,\s"']+/).filter(Boolean)[0]; localStorage.setItem('hw.voice', voice); return speak(text, onStart); }
    } catch {}
  }
  if (window.speechSynthesis) {
    speaking = true;
    return new Promise((res0) => { const res = () => { speaking = false; res0(); };
      const u = new SpeechSynthesisUtterance(spoken); u.rate = 1.0;
      const en = speechSynthesis.getVoices().find((v) => /en[-_]/i.test(v.lang)); if (en) u.voice = en;
      u.onstart = () => onStart?.(spoken.length / 14); u.onend = res; u.onerror = res; speechSynthesis.speak(u);
      setTimeout(res, 4000 + spoken.length * 90); // never hang if the engine is silent
    });
  }
  onStart?.(spoken.length / 14);
  return new Promise((res) => setTimeout(res, spoken.length * 70));
}
export function resetVoice() { ttsOk = true; localStorage.removeItem('hw.tts'); }

/* ---------- free-form conversation: anything he says that is not a known command ---------- */
const TUTOR = 'You are the voice of a calm, sharp homework tutor sitting beside a high-school student in AR. You hear what he says aloud; the session state says what is already known. Reply in JSON {"say":"...","act":...}: say is 1-3 short spoken sentences, warm and direct, no markdown, no lists, under 40 words; act is one of: null, "next", "finish", "check", "lesson", "erase", "hd", "clear", "paper", "yes", "no", or "question:N" / "nextQuestion" when he names a question number. Rules: if state.task is empty and state.asked is not true, ask him what homework he is doing; if state.asked is true the launch greeting already asked that — never ask it again, just prompt him to begin or ask what subject it is; if he describes the task but state.book is null and he never said book, worksheet, pages or screen, ask exactly one short question asking whether it is from a book, a worksheet or on screen and which page, before anything else; answer his actual question when he asks one; never read the session state back to him.';
export async function talk(ctx, text) {
  const sys = TUTOR + ' Session state: ' + JSON.stringify(ctx);
  const user = JSON.stringify({ said: text });
  const pick = (out) => { try { const j = json(out); return { say: String(j.say || '').slice(0, 400), act: j.act == null ? null : String(j.act) }; } catch { return { say: out.slice(0, 300), act: null }; } };
  try {
    return pick(await chat({ model: MODELS.fast, response_format: { type: 'json_object' }, max_tokens: 300,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }, 'talk'));
  } catch {
    // the fast model can flake structured-output validation: fall back to plain text and parse leniently
    return pick(await chat({ model: MODELS.fast, max_tokens: 300,
      messages: [{ role: 'system', content: sys + ' Reply with one JSON object {"say":"...","act":...} and nothing else.' }, { role: 'user', content: user }] }, 'talk'));
  }
}


/* ================= streamed, crop-based calls (speed spec) ================= */
const split = (l) => l.split('||').map((x) => x.trim());

/** Read stacked line strips. onLine(index, text) fires per line as it streams. */
export async function readLines(stripUrl, count, onLine) {
  if (window.__fakeRead) { const out = window.__fakeRead(count); out.forEach((t, i) => onLine?.(i, t)); return out; } // test hook (only when a test sets it)
  const seen = new Set();
  const text = await streamChat({
    model: MODELS.vision, max_tokens: 60 * count + 100, reasoning_effort: 'none',
    messages: [{ role: 'user', content: [
      { type: 'text', text: `This image is ${count} handwritten line${count > 1 ? 's' : ''} of homework stacked top to bottom (thin gray rules between them). ` +
        `Transcribe each strip exactly, mistakes included, one per output line, as "L1: [h] ..." for handwriting or "L1: [p] ..." for printed text (a textbook), up to L${count}. Keep every number on the line, including page numbers at the far left or right. Write "L3: ?" for a strip you can't read. Nothing else. ` + MATH_STYLE },
      { type: 'image_url', image_url: { url: stripUrl } },
    ] }],
  }, `read ${count} line${count > 1 ? 's' : ''}`, (t) => {
    for (const m of t.matchAll(/^L(\d+):\s*(.*)$/gm)) { const k = +m[1] - 1; if (!seen.has(k) && t.indexOf('\n', m.index) > 0) { seen.add(k); onLine?.(k, m[2].trim()); } }
  });
  const out = Array(count).fill('');
  for (const m of text.matchAll(/^L(\d+):\s*(.*)$/gm)) { const k = +m[1] - 1; if (k < count) out[k] = m[2].trim(); }
  out.forEach((t, k) => { if (!seen.has(k)) onLine?.(k, t); });
  return out;
}

/** Check a whole page of lines (problems + working). Streams one result per problem. */
export async function checkLines(lines, keyText, onResult) {
  const done = new Set(), results = [];
  const parse = (t, final) => {
    for (const m of t.matchAll(/^R:\s*(.+)$/gm)) {
      const end = t.indexOf('\n', m.index); if (end < 0 && !final) continue;
      const [n, verdict, answer, expected, badLine, hint, topic, range] = split(m[1]);
      const rg = /L?(\d+)\s*[-–]\s*L?(\d+)/.exec(range || '') || /L?(\d+)/.exec(range || '');
      if (done.has(n)) continue; done.add(n);
      const bl = parseInt(String(badLine).replace(/\D/g, ''), 10);
      const r = { n, correct: /^ok/i.test(verdict), finished: !/^unfinished/i.test(verdict), answer, expected, badLine: bl > 0 ? bl - 1 : -1, hint, topic,
        from: rg ? +rg[1] - 1 : -1, to: rg ? +(rg[2] || rg[1]) - 1 : -1 };
      results.push(r); onResult?.(r, results);
    }
  };
  const text = await streamChat({
    model: MODELS.reason, reasoning_effort: 'low',
    messages: [
      { role: 'system', content:
        'You check a high-school student\'s handwritten homework page, given as numbered lines (L1, L2, ...). Group lines into problems by their number. ' +
        'For each problem, check every line of working follows from the previous one, and check the final answer' + (keyText ? ' against the ANSWER KEY (accept equivalent forms)' : ' by solving it yourself') + '. ' +
        'Output one line per problem, nothing else: "R: number || ok or wrong or unfinished || student final answer || correct final answer || L-number of the FIRST wrong line or 0 || one short hint naming what to re-check, never the corrected line or answer || skill in 2-5 words || first L-number-last L-number of this problem, e.g. L3-L6". ' +
        'Use "unfinished" when the working stops before an answer and no line is wrong yet. ' + MATH_STYLE },
      { role: 'user', content: (keyText ? `ANSWER KEY:\n${keyText}\n\n` : '') + lines.map((l, i) => `L${i + 1}: ${l}`).join('\n') },
    ],
  }, 'check lines', (t) => parse(t, false));
  parse(text + '\n', true);
  return results;
}

/** Explanation streamed as it is written: onPartial(obj) fires with whatever has arrived. */
export function parseExplain(t, final) {
  const o = { title: '', mistake: '', steps: [], visual: null, check: null, idea: '' };
  const lines = t.split('\n'); if (!final && !t.endsWith('\n')) { /* last line may be partial */ }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], partial = i === lines.length - 1 && !final, m = /^(TITLE|MISTAKE|STEP|VISUAL|CHECK|IDEA):\s*(.*)$/.exec(l.trim()); if (!m) continue;
    const [, k, v] = m;
    if (k === 'TITLE') o.title = v; else if (k === 'MISTAKE') o.mistake = v; else if (k === 'IDEA') o.idea = v;
    else if (k === 'STEP') { const [d, w] = split(v); o.steps.push({ do: d || '', why: w || '', partial }); }
    else if (k === 'CHECK' && !partial) { const [q, a, h] = split(v); o.check = { question: q, answer: a, hint: h }; }
    else if (k === 'VISUAL' && !partial) { try { o.visual = JSON.parse(v); } catch { o.visual = null; } }
  }
  return o;
}
// Each Groq model has its own free budget (8,000 tokens/min), so jobs are spread: vision reads on Qwen,
// checking + explaining on the big GPT-OSS, quick spoken answers on the small one.
export const EXPLAIN_MODEL = { model: MODELS.reason, reasoning_effort: 'low' };
export async function explainStream({ question, answer, expected, hint, ask, style, method }, onPartial) {
  const text = await streamChat({
    ...EXPLAIN_MODEL, max_tokens: 1400,
    messages: [
      { role: 'system', content:
        'You are a patient math tutor for a high-school student. Give the reason for every step, one idea per step, start from what the student did and name exactly where it went wrong, never skip algebra, and end by checking understanding. ' +
        (style === 'different' ? 'The first explanation did not land: use a different angle (a picture, a simpler number example, or working backwards). ' : '') +
        'Write ONLY these lines, in this order, each on its own line:\nTITLE: short title\nMISTAKE: one sentence on where they went wrong (or leave empty)\nSTEP: the math line || why it is allowed, one or two sentences\n(repeat STEP for every step)\n' +
        'VISUAL: one-line JSON. Required whenever the problem has an equation, function, graph, slope, geometry or inequality; null only for pure arithmetic. ' + VISUAL_SPEC + ' For an equation in one variable, graph both sides as two functions so the crossing is the solution.\nCHECK: a short question for the student || its answer || a hint\nIDEA: one-sentence big idea. ' + MATH_STYLE + methodBlock(method) },
      { role: 'user', content: JSON.stringify({ question, studentAnswer: answer, correctAnswer: expected, markerHint: hint, studentQuestion: ask || '' }) },
    ],
  }, 'explain', (t) => onPartial?.(parseExplain(t, false)));
  return parseExplain(text, true);
}

/** Whiteboard "why that step?": streams; onSentence fires per finished sentence so speech starts early. */
export async function whyStream(problem, steps, k, question, onText, onSentence) {
  let spoken = 0;
  const text = await streamChat({ // small fast model, its own budget
    model: MODELS.fast, reasoning_effort: 'low', max_tokens: 500,
    messages: [
      { role: 'system', content: 'You are a calm math teacher at a whiteboard. Answer the student\'s question about one step in 2-4 short sentences a teenager follows, giving the rule or idea that makes it allowed. Then a last line "BOARD: note under 60 characters". ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ problem, steps, stepNumber: k + 1, question: question || 'Why that step?' }) },
    ],
  }, 'why step', (t) => {
    const say = t.split(/\nBOARD:/)[0]; onText?.(say);
    const ends = [...say.matchAll(/[.!?](\s|$)/g)].map((m) => m.index + 1).filter((e) => e > spoken && say.length > e);
    if (ends.length) { const e = ends[ends.length - 1]; onSentence?.(say.slice(spoken, e).trim()); spoken = e; }
  });
  const say = text.split(/\nBOARD:/)[0].trim(); if (say.length > spoken) onSentence?.(say.slice(spoken).trim());
  return { say, board: (/BOARD:\s*(.*)/.exec(text) || [])[1]?.trim() || '' };
}

/** Practice quiz, streamed: onQuestion(q, i) fires as each question arrives. */
export async function quizStream(weak, n, onQuestion) {
  const qs = [];
  const parse = (t, final) => { // questions may arrive one per line or all on one line: split on every "Q:"
    const parts = t.split(/(?:^|\s)Q\d*\s*:\s*/).slice(1), complete = final ? parts : parts.slice(0, -1);
    for (let i = qs.length; i < complete.length; i++) {
      const [q, answer, topic, sol] = split(complete[i].trim()); if (!q || !answer) continue;
      const item = { q, answer, topic, solution: (sol || '').split(';;').map((x) => x.trim()).filter(Boolean) }; qs.push(item); onQuestion?.(item, qs.length - 1);
    }
  };
  const text = await streamChat({
    model: MODELS.reason, reasoning_effort: 'low',
    messages: [
      { role: 'system', content: `Write a ${n}-question practice quiz aimed at the student's weak spots (most on the topics with the most recent mistakes). Same skill as their real mistakes, new numbers, easier first. ` +
        'Double-check every answer by substituting it back. Fully simplify answers (e.g. ±2√3, not ±√12). Put each question on its own line, nothing else: "Q: question || final answer || topic || worked line 1 ;; worked line 2 ;; ...". ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify(weak) },
    ],
  }, 'quiz', (t) => parse(t, false));
  parse(text + '\n', true);
  return { title: 'Practice', questions: qs };
}

/** Practice answer from a crop of the newest lines only. */
export async function checkPracticeCrop(stripUrl, count, q) {
  const lines = await readLines(stripUrl, count);
  const v = await chat({
    model: MODELS.fast, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Judge a practice answer. Accept equivalent forms. Return JSON {"correct":true,"answer":"their final answer","say":"one sentence: confirm, or name the exact slip without giving the answer"}. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ question: q.q, correctAnswer: q.answer, studentWork: lines }) },
    ],
  }, 'practice check');
  return { ...json(v), lines };
}

/** Diagram, streamed description first (shown within a second), then the 3D spec. */
export async function describeStream(stripOrPageUrl, onText) {
  return streamChat({
    model: MODELS.vision, max_tokens: 700, reasoning_effort: 'none',
    messages: [{ role: 'user', content: [
      { type: 'text', text: 'Describe the main diagram, graph, figure or setup on this page precisely so it can be rebuilt in 3D: its kind, every number, label, angle, length, unit and equation, and how parts connect. Start with "I see". If there is no diagram, describe the problem shown. ' + MATH_STYLE },
      { type: 'image_url', image_url: { url: stripOrPageUrl } },
    ] }],
  }, 'describe diagram', onText);
}


/* ================= core spec: session, her method, next step, lesson, other subjects ================= */
/** "Math homework p.142 #5-12 with today's notes" -> a plan. */
export async function parseSession(said, assignments) {
  const out = await chat({
    model: MODELS.fast, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Turn a student\'s spoken plan for a homework session into JSON {"subject":"math|english|science|history|other","mode":"homework|lesson|reading|essay|study","page":142,"questions":[5,6,7],"assignmentId":"id of the matching assignment or empty","useNotes":"today|unit|none","summary":"short plan in his words, e.g. Math homework: p.142 #5-12"}. ' +
        'Expand ranges ("5 to 12", "#5-12") into every number; "odd"/"evens" filter them. Pick the assignment whose title or description matches the page or topic, else the soonest-due one in that subject. If he gave no page, use the matched assignment\'s text to fill page and questions.' },
      { role: 'user', content: JSON.stringify({ said, assignments }) },
    ],
  }, 'plan session');
  return json(out);
}

/** Read her lesson notes (page images) into a method profile: steps, wording, notation, worked examples. */
export async function learnMethod(pageUrls, title) {
  const text = await chat({
    model: MODELS.vision, reasoning_effort: 'none', max_tokens: 3000,
    messages: [{ role: 'user', content: [
      { type: 'text', text: 'These are a teacher\'s lesson notes. Transcribe them faithfully, keeping her exact wording, notation, layout of worked examples (line by line) and any boxed rules or steps. ' + MATH_STYLE },
      ...pageUrls.slice(0, 5).map((u) => ({ type: 'image_url', image_url: { url: u } })),
    ] }],
  }, 'read notes');
  const out = await chat({
    model: MODELS.reason, reasoning_effort: 'low', response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'From a teacher\'s lesson notes, write her method profile so a tutor can teach EXACTLY her way. JSON {"lesson":"","unit":"","topics":[""],"steps":["her procedure, her order, her words"],"wording":["phrases she uses, verbatim"],"notation":["how she writes things, e.g. writes ∴, boxes the answer, labels steps"],"layout":"how a worked solution is laid out line by line","examples":[{"problem":"","lines":["her worked lines"]}],"sections":[{"title":"","points":["the teaching points of that part"]}]}. Only use what is in the notes.' },
      { role: 'user', content: `TITLE: ${title}\n\n${text}` },
    ],
  }, 'learn method');
  return { ...json(out), source: title, raw: text.slice(0, 6000) };
}

export const methodBlock = (m) => !m ? '' :
  `\nTEACHER'S METHOD (from her notes "${m.source}"; follow her steps, wording and notation exactly, never a generic method):\n` +
  JSON.stringify({ steps: m.steps, wording: m.wording, notation: m.notation, layout: m.layout, examples: (m.examples || []).slice(0, 2) }) + '\n';

/** The next line(s) of his solution, continuing his own working, her way. */
export async function nextLines({ question, lines, method, all }, onText) {
  const text = await streamChat({
    model: MODELS.reason, reasoning_effort: 'low', max_tokens: 900,
    messages: [
      { role: 'system', content:
        'You continue a student\'s handwritten math solution on their own paper. Read the question and their lines so far. ' +
        (all ? 'Write every remaining line needed to finish, ' : 'Write ONLY the single next line (one step), ') +
        'exactly as it should be written on paper, continuing from their last line, in the teacher\'s method and notation. If a line of theirs is wrong, the next line is the corrected version of that line. ' +
        'Output format: each line as "W: <math line as written>" then "WHY: <one short reason in her wording>". Nothing else. ' + MATH_STYLE + methodBlock(method) },
      { role: 'user', content: JSON.stringify({ question, theirLines: lines }) },
    ],
  }, all ? 'finish steps' : 'next step', onText);
  return parseSteps(text);
}
/** Tolerant: "W:", "**W:**", "- W -", numbered, or (fallback) plain lines. */
export function parseSteps(text) {
  const out = []; let cur = null;
  for (const raw of text.split('\n')) {
    const l = raw.replace(/[*_`]/g, '').trim(); if (!l) continue;
    const m = /^(?:\d+[.)]\s*)?(W|WHY|Line|Step|Reason)\s*[:：\-–]\s*(.*)$/i.exec(l);
    if (m && /^(w|line|step)$/i.test(m[1])) { cur = { line: m[2].trim(), why: '' }; out.push(cur); }
    else if (m && cur) cur.why = m[2].trim();
  }
  if (!out.length) { const plain = text.split('\n').map((x) => x.replace(/[*_`]/g, '').trim()).filter((x) => x && /[=<>]/.test(x)); if (plain[0]) out.push({ line: plain[0], why: '' }); }
  return out;
}

/** Lesson mode: one part of her notes at a time, streamed, with a visual and a check question. */
export async function lessonPart(method, k, prior, onText) {
  const sec = (method.sections || [])[k];
  const text = await streamChat({
    model: MODELS.reason, reasoning_effort: 'low', max_tokens: 1200,
    messages: [
      { role: 'system', content: 'Teach ONE part of the teacher\'s lesson to a high-school student, her way: her wording, her notation, her worked example layout. A reason for every step. Then check understanding. ' +
        'Write ONLY these lines: "SAY: ..." (2-4 short sentences, spoken), "STEP: math line || why" (repeat, from her example), "VISUAL: one-line JSON or null" (' + VISUAL_SPEC + '), "CHECK: question || answer || hint". ' + MATH_STYLE + methodBlock(method) },
      { role: 'user', content: JSON.stringify({ part: sec, partNumber: k + 1, of: (method.sections || []).length, alreadyCovered: prior }) },
    ],
  }, 'lesson part', onText);
  return parseLesson(text, true);
}
export function parseLesson(t, final) {
  const o = { say: '', steps: [], visual: null, check: null };
  const lines = t.split('\n');
  lines.forEach((l, i) => {
    const partial = i === lines.length - 1 && !final, m = /^(SAY|STEP|VISUAL|CHECK):\s*(.*)$/.exec(l.trim()); if (!m) return;
    if (m[1] === 'SAY') o.say += (o.say ? ' ' : '') + m[2]; else if (m[1] === 'STEP') { const [d, w] = split(m[2]); o.steps.push({ do: d, why: w || '' }); }
    else if (m[1] === 'VISUAL' && !partial) { try { o.visual = JSON.parse(m[2]); } catch {} }
    else if (m[1] === 'CHECK' && !partial) { const [q, a, h] = split(m[2]); o.check = { question: q, answer: a, hint: h }; }
  });
  return o;
}

/** English and other subjects: feedback on his writing, or help with what he's reading. */
export async function subjectHelp({ subject, mode, task, printed, written, ask, notes }, onText) {
  return streamChat({
    model: MODELS.reason, reasoning_effort: 'low', max_tokens: 900,
    messages: [
      { role: 'system', content: `You are a ${subject} tutor for a high-school student in ${mode} mode. ` +
        (mode === 'essay' ? 'Give feedback on his writing: thesis, evidence, explanation, structure, then 1-2 sentence-level fixes. Quote his words. Never rewrite the essay for him. ' :
         mode === 'reading' ? 'Help him understand what he is reading: plain-language meaning, key ideas, any hard words, one question to think about. ' : 'Help him with what he asks, step by step, checking understanding. ') +
        (notes ? `Follow the teacher's notes/rubric: ${notes.slice(0, 2500)} ` : '') + 'Short paragraphs. Speak to him directly.' },
      { role: 'user', content: JSON.stringify({ task, textOnPage: printed, hisWriting: written, question: ask || '' }) },
    ],
  }, `${subject} help`, onText);
}
