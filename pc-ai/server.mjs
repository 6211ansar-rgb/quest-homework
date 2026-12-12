// PC AI server for Homework Desk (Ansar 2026-12-12): the Quest 3 talks to this over LAN, this proxies
// to local Ollama so homework AI runs on his PC with no quota and no daily limit.
//   node pc-ai/server.mjs        (listens on 0.0.0.0:8790)
// Models the app uses: qwen2.5vl:7b (vision), jarvis-heavy (reasoning), qwen3:4b-instruct (fast).
// Groq stays the fallback in src/ai.js when this server is unreachable OR says 503.
//
// VRAM guard (measured 2026-12-12): the desktop already holds ~15.4 of 16 GB on the 4070 Ti SUPER,
// so a model that spills into shared memory degenerates and Ollama aborts with "token repeat limit
// reached". Refuse early with 503 instead of burning minutes on a broken generation; the app then
// falls back to Groq. keep_alive is short so VRAM goes back to the desktop when he stops studying.
import http from 'node:http';
import { execSync } from 'node:child_process';

const PORT = 8790;
const OLLAMA = process.env.PC_AI_OLLAMA || 'http://127.0.0.1:11434';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  // Chromium Private Network Access: an https page (github.io) talking to localhost/private IP
  // sends a preflight with this header; answering it is what lets the fetch through
  'Access-Control-Allow-Private-Network': 'true',
};
// GB needed on the GPU incl. KV-cache headroom; num_ctx is capped below so KV stays small
const NEED = { 'qwen2.5vl:7b': 7, 'jarvis-heavy': 15, 'qwen3:4b-instruct': 3 };
const CTX = { 'qwen2.5vl:7b': 4096, 'jarvis-heavy': 8192, 'qwen3:4b-instruct': 8192 };

function freeGB() {
  try {
    const out = execSync('nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits', { timeout: 4000 }).toString().trim();
    return parseInt(out.split('\n')[0], 10) / 1024;
  } catch { return -1; } // no nvidia-smi: don't block, let Ollama decide
}
// nvidia-smi costs 0.5-2 s, so /health must not run it inline: the app probes with a short timeout
// and would always abort. Refresh in the background, serve the cached number.
let cachedFree = -1;
const refreshFree = () => { cachedFree = freeGB(); };
refreshFree();
setInterval(refreshFree, 30000);

http.createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...CORS });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (req.url === '/health') return send(200, { ok: true, ollama: OLLAMA, freeGB: +cachedFree.toFixed(1) });
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let body = '';
    for await (const c of req) body += c;
    let openai;
    try { openai = JSON.parse(body); } catch { return send(400, { error: { message: 'bad json' } }); }
    const model = openai.model || '';
    const need = NEED[model] ?? 8;
    const free = freeGB();
    if (free >= 0 && free < need) {
      return send(503, { error: { message: `PC AI: only ${free.toFixed(1)} GB video memory free, ${model} needs ~${need} GB — close GPU-heavy apps or let the cloud AI answer` } });
    }
    // translate OpenAI shape -> Ollama native /api/chat (native gives format:'json', options.num_ctx, keep_alive)
    const native = {
      model, messages: openai.messages, stream: !!openai.stream,
      keep_alive: openai.keep_alive || '10m',
      options: { num_ctx: openai.num_ctx || CTX[model] || 8192 },
    };
    if (openai.response_format && openai.response_format.type === 'json_object') native.format = 'json';
    if (typeof openai.temperature === 'number') native.options.temperature = openai.temperature;
    let r;
    try {
      r = await fetch(OLLAMA + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(native) });
    } catch (e) {
      return send(502, { error: { message: 'ollama unreachable: ' + e.message } });
    }
    if (!r.ok) {
      const t = await r.text();
      return send(502, { error: { message: 'ollama ' + r.status + ': ' + t.slice(0, 300) } });
    }
    if (!openai.stream) {
      const j = await r.json();
      res.writeHead(200, { 'Content-Type': 'application/json', ...CORS });
      return res.end(JSON.stringify({
        id: 'chatcmpl-pc', object: 'chat.completion', created: Math.floor(Date.now() / 1000), model,
        choices: [{ index: 0, message: { role: 'assistant', content: j.message?.content || '' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: j.prompt_eval_count || 0, completion_tokens: j.eval_count || 0, total_tokens: (j.prompt_eval_count || 0) + (j.eval_count || 0) },
      }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', ...CORS });
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i; while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let d; try { d = JSON.parse(line); } catch { continue; }
        res.write('data: ' + JSON.stringify({
          id: 'chatcmpl-pc', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
          choices: [{ index: 0, delta: { content: d.message?.content || '' }, finish_reason: d.done ? 'stop' : null }],
        }) + '\n\n');
        if (d.done) { res.write('data: [DONE]\n\n'); return res.end(); }
      }
    }
    res.end();
    return;
  }
  send(404, { error: 'not found' });
}).listen(PORT, '0.0.0.0', () => console.log(`pc-ai listening on :${PORT} -> ${OLLAMA}`));