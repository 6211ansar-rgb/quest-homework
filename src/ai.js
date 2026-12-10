// AI calls go straight from the headset to Groq (CORS allowed). The key lives only in localStorage.
const API = 'https://api.groq.com/openai/v1';
export const MODELS = { vision: 'qwen/qwen3.8-27b', reason: 'openai/gpt-oss-120b', speech: 'whisper-large-v3-turbo' };

export const getKey = () => localStorage.getItem('hw.groq') || '';
export const setKey = (k) => localStorage.setItem('hw.groq', k.trim());

async function chat(body, tries = 2) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${API}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getKey()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (r.ok) {
      const j = await r.json();
      return j.choices[0].message.content;
    }
    const msg = (await r.text()).slice(0, 300);
    if (r.status === 401) throw new Error('The AI key was refused. Pair again from the start page.');
    if (i >= tries) throw new Error(`AI error ${r.status}: ${msg}`);
    await new Promise((res) => setTimeout(res, 700 * (i + 1)));
  }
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
    model: MODELS.reason,
    reasoning_effort: 'low',
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Judge a student\'s reply to a check question. Return JSON {"ok":true,"say":"one or two encouraging sentences: confirm, or gently show the gap"}. ' + MATH_STYLE },
      { role: 'user', content: JSON.stringify({ question: check.question, expected: check.answer, reply }) },
    ],
  });
  return json(out);
}

/** Speech to text for the hold-to-ask button. */
export async function transcribe(blob) {
  const fd = new FormData();
  fd.append('file', blob, 'ask.webm');
  fd.append('model', MODELS.speech);
  fd.append('language', 'en');
  const r = await fetch(`${API}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${getKey()}` }, body: fd });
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
let ttsOk = localStorage.getItem('hw.tts') !== 'no', voice = localStorage.getItem('hw.voice') || 'tara';
let current = null;
export function stopSpeaking() { if (current) { current.pause(); current = null; } speechSynthesis?.cancel?.(); }
/** Speak text; resolves when finished (or after a reading-time estimate if muted). */
export async function speak(text, onStart) {
  stopSpeaking();
  const spoken = text.replace(/²/g, ' squared').replace(/³/g, ' cubed').replace(/√/g, 'the square root of ').replace(/±/g, 'plus or minus ').replace(/·/g, ' times ').replace(/≠/g, ' is not equal to ').replace(/≤/g, ' is at most ').replace(/≥/g, ' is at least ').replace(/π/g, 'pi');
  if (ttsOk) {
    try {
      const r = await fetch(`${API}/audio/speech`, { method: 'POST', headers: { Authorization: `Bearer ${getKey()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', input: spoken.slice(0, 1000), voice, response_format: 'wav' }) });
      if (r.ok) {
        const a = new Audio(URL.createObjectURL(await r.blob())); current = a;
        return await new Promise((res) => { a.onended = res; a.onerror = res; a.onplay = () => onStart?.(a.duration); a.play().catch(res); });
      }
      const err = await r.text();
      if (/terms|model_terms_required|not found|does not exist/i.test(err)) { ttsOk = false; localStorage.setItem('hw.tts', 'no'); }
      const m = /voice must be one of[^\[]*\[([^\]]+)\]/i.exec(err);
      if (m) { voice = m[1].split(/[,\s"']+/).filter(Boolean)[0]; localStorage.setItem('hw.voice', voice); return speak(text, onStart); }
    } catch {}
  }
  if (window.speechSynthesis) {
    return new Promise((res) => {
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
