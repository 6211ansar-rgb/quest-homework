// PC AI server for Homework Desk (Ansar 2026-12-12): the Quest 3 talks to this over LAN, this proxies
// to local Ollama so homework AI runs on his PC with no quota and no daily limit.
//   node pc-ai/server.mjs        (listens on 0.0.0.0:8790)
// Models the app uses: qwen2.5vl:7b (vision), jarvis-heavy (reasoning), qwen3:4b-instruct (fast).
// Groq stays the fallback in src/ai.js when this server is unreachable.
import http from 'node:http';

const PORT = 8790;
const OLLAMA = process.env.PC_AI_OLLAMA || 'http://127.0.0.1:11434';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};

http.createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...CORS });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (req.url === '/health') return send(200, { ok: true, ollama: OLLAMA });
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let body = '';
    for await (const c of req) body += c;
    const streaming = /"stream"\s*:\s*true/.test(body);
    try {
      const r = await fetch(OLLAMA + '/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      });
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json', ...CORS });
      if (streaming && r.body) { for await (const chunk of r.body) res.write(chunk); return res.end(); }
      res.end(await r.text());
    } catch (e) {
      send(502, { error: { message: 'ollama unreachable: ' + e.message } });
    }
    return;
  }
  send(404, { error: 'not found' });
}).listen(PORT, '0.0.0.0', () => console.log(`pc-ai listening on :${PORT} -> ${OLLAMA}`));