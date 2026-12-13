// PC AI server for Homework Desk (Ansar 2026-12-12): the Quest 3 talks to this, this proxies to
// local Ollama so homework AI runs on his PC with no quota and no daily limit.
//   node pc-ai/server.mjs
// Two listeners (added 2026-12-12 ~01:30):
//   http  0.0.0.0:8790  trusted local path. The https TWA page blocks raw http://LAN-IP fetches as
//                       mixed content but trusts http://127.0.0.1, so the Quest reaches this over the
//                       USB tunnel: adb reverse tcp:8790 tcp:8790.
//   http  127.0.0.1:443 + ::1:443  public path via Tailscale Funnel. Funnel terminates TLS at
//                       Tailscale's edge (node tailnet cert) and dials the node's loopback:443 over
//                       PLAIN HTTP — a TLS listener there 502s the public path (measured 2026-12-12).
//                       The public side requires the x-pc-token header (pc-ai/token.txt, gitignored);
//                       the local/tunnel side is trusted without it. pc-ai/certs/ holds the tailscale-
//                       issued LE cert (Chromium-trusted) — unused by funnel, kept for a future
//                       tailnet-only https path.
// Models the app uses: 'basalt' (the assistant's resident multimodal model — the primary lane since
// 2026-12-12 ~18:5x; text AND vision, no quota, no VRAM guard). Ollama models (qwen2.5vl:7b,
// jarvis-heavy, qwen3:4b-instruct) stay reachable by name with the VRAM guard below.
// Groq stays the LAST-RESORT fallback in src/ai.js when this server is unreachable OR says 503.
//
// VRAM guard (measured 2026-12-12): the desktop already holds ~15.4 of 16 GB on the 4070 Ti SUPER,
// so a model that spills into shared memory degenerates and Ollama aborts with "token repeat limit
// reached". Refuse early with 503 instead of burning minutes on a broken generation; the app then
// falls back to Groq. keep_alive is short so VRAM goes back to the desktop when he stops studying.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Crash log: the server died overnight 2026-12-12 with zero trace (WMI launch = stdout lost, and the
// HKCU Run key only fires at logon). Log fatals to pc-ai/server.log and STAY ALIVE — a degraded proxy
// beats a dead one, and the app's 60 s re-probe + Groq fallback cover any window where it is down.
const LOG = path.join(HERE, 'server.log');
const slog = (...a) => { try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + a.map(String).join(' ') + '\n'); } catch {} };
process.on('uncaughtException', (e) => slog('FATAL uncaughtException', (e && e.stack) || String(e)));
process.on('unhandledRejection', (e) => slog('FATAL unhandledRejection', (e && e.stack) || String(e)));
slog('server start pid=' + process.pid);
const PORT = 8790;
const PUB_PORT = 443; // what tailscale funnel dials on the node (plain http; TLS terminates at the edge)
const TLS_DOMAIN = 'birbs-world.platypus-procyon.ts.net';
const CERT_DIR = path.join(HERE, 'certs');
const CERT = path.join(CERT_DIR, TLS_DOMAIN + '.crt');
const KEY = path.join(CERT_DIR, TLS_DOMAIN + '.key');
const OLLAMA = process.env.PC_AI_OLLAMA || 'http://127.0.0.1:11434';
// basalt lane (2026-12-12 ~18:5x): the assistant's own inference server (Qwen4-35B-A3B, multimodal,
// 163k ctx, always resident in VRAM). The Quest's homework AI is an isolated lane on it: requests
// named 'basalt' are forwarded OpenAI-shape as-is — no VRAM guard (already loaded), no ctx cap,
// no quota. If basalt is down, answer 503 and the app drops to Groq (last resort, per Ansar).
const BASALT = process.env.PC_AI_BASALT || 'http://127.0.0.1:8090';
let basaltModel = null; // resolved from /v1/models on first use
async function getBasaltModel() {
  if (basaltModel) return basaltModel;
  const r = await fetch(BASALT + '/v1/models', { signal: AbortSignal.timeout(3000) });
  const j = await r.json();
  basaltModel = j?.data?.[0]?.id || 'basalt';
  return basaltModel;
}
let cachedBasalt = { up: false };
const refreshBasalt = async () => {
  try {
    const r = await fetch(BASALT + '/health', { signal: AbortSignal.timeout(2000) });
    const j = await r.json();
    cachedBasalt = { up: !!(j && (j.loaded || j.status === 'ok')), model: j?.model || '' };
  } catch { cachedBasalt = { up: false }; }
};
refreshBasalt(); setInterval(refreshBasalt, 30000);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-pc-token',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  // Chromium Private Network Access: an https page (github.io) talking to localhost/private IP
  // sends a preflight with this header; answering it is what lets the fetch through
  'Access-Control-Allow-Private-Network': 'true',
};
const TOKEN = (process.env.PC_AI_TOKEN || fs.readFileSync(path.join(HERE, 'token.txt'), 'utf8')).trim();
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

// Tailscale-issued Let's Encrypt certs last 90 days: re-issue at startup once older than 60 days,
// or issue now if missing, so the wireless path survives without anyone remembering to renew.
try {
  if (!fs.existsSync(CERT) || Date.now() - fs.statSync(CERT).mtimeMs > 60 * 86400e3) {
    execSync(`tailscale cert ${TLS_DOMAIN}`, { cwd: CERT_DIR, timeout: 30000, stdio: 'ignore' });
  }
} catch { /* no tailscale CLI or offline: keep whatever cert files exist */ }

const route = async (req, res, pub) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...CORS });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  // the funnel side is the open internet: only callers carrying the shared token get in
  if (pub && req.headers['x-pc-token'] !== TOKEN) return send(401, { error: { message: 'missing or bad x-pc-token' } });
  if (req.url === '/health') return send(200, { ok: true, ollama: OLLAMA, freeGB: +cachedFree.toFixed(1), basalt: cachedBasalt });
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let body = '';
    for await (const c of req) body += c;
    let openai;
    try { openai = JSON.parse(body); } catch { return send(400, { error: { message: 'bad json' } }); }
    const model = openai.model || '';
    if (model === 'basalt' || model === 'auto') {
      // isolated lane on the assistant's resident model: forward OpenAI shape as-is (basalt speaks it
      // natively, streaming included). No VRAM guard — it is already loaded. Down => 503 => app uses Groq.
      try {
        const bm = await getBasaltModel();
        const r = await fetch(BASALT + '/v1/chat/completions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...openai, model: bm }),
        });
        if (!r.ok) { const t = await r.text(); return send(502, { error: { message: 'basalt ' + r.status + ': ' + t.slice(0, 300) } }); }
        if (!openai.stream) {
          const j = await r.json();
          res.writeHead(200, { 'Content-Type': 'application/json', ...CORS });
          return res.end(JSON.stringify(j));
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', ...CORS });
        const dec = new TextDecoder();
        for await (const chunk of r.body) res.write(dec.decode(chunk, { stream: true }));
        res.end();
        return;
      } catch (e) {
        return send(503, { error: { message: 'basalt lane unavailable: ' + e.message + ' — the app falls back to the cloud AI' } });
      }
    }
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
};
http.createServer((req, res) => { route(req, res, false); }).listen(PORT, '0.0.0.0', () => console.log(`pc-ai listening on :${PORT} -> ${OLLAMA}`));
if (fs.existsSync(CERT) && fs.existsSync(KEY)) {
  // NOTE 2026-12-12 ~02:00: the https listener that used to live here was WRONG for funnel:
  // funnel terminates TLS at Tailscale's edge (the node's tailnet cert, see CertDomains in
  // `tailscale status --json`) and dials the local port over PLAIN HTTP. A TLS listener on 443
  // made the public path 502 while the tunnel path worked. The public http listener below is what
  // funnel actually reaches; the cert files in pc-ai/certs/ are kept for a future tailnet-only
  // https path (Quest running the Tailscale app) and are otherwise unused.
  console.log('pc-ai: tailnet cert present (unused by funnel; kept for a tailnet-only https path)');
}
// Public path: funnel dials loopback:443 over plain HTTP and adds its own TLS at the edge.
// Token-gated (pub=true) because anything on the internet can reach it.
for (const host of ['127.0.0.1', '::1']) {
  const s = http.createServer((req, res) => { route(req, res, true); });
  s.on('error', (e) => console.log(`pc-ai public bind ${host} failed: ${e.code}`));
  s.listen(PUB_PORT, host, () => console.log(`pc-ai public http on [${host}]:${PUB_PORT} (funnel: ${TLS_DOMAIN})`));
}