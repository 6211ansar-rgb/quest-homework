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
        'Return JSON {"results":[{"n":"","correct":true,"expected":"the correct final answer","hint":"one short sentence naming the exact mistake, without the full solution; empty if correct","fromKey":true}]}. ' + MATH_STYLE },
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
