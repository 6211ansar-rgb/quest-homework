import * as THREE from 'three';
import { Panel, Input, C, font, para, rrect, wrap, click } from './ui.js';
import * as AI from './ai.js';
import * as GC from './classroom.js';
import { buildVisual } from './viz.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const S = { // app state
  photo: null, photoImg: null, items: [], results: [], checking: '', checkErr: '', count: 0,
  key: { text: localStorage.getItem('hw.keyText') || '', pages: [], page: 0, name: localStorage.getItem('hw.keyName') || '', busy: '' },
  gc: { list: [], open: null, busy: '', err: '', page: 0 },
  ex: null, exStep: 0, exBusy: '', exErr: '', exFor: null, reply: '', replyBusy: false,
  rec: null, recording: false, askBusy: '', status: '',
  live: { on: false, problem: '', lines: [], bad: -1, hint: '', done: false, praise: '', busy: false, err: '', sig: '' },
  model: { busy: '', err: '', spec: null },
  plan: JSON.parse(localStorage.getItem('hw.plan') || 'null'), planBusy: '', planErr: '',
  work: { item: null, pages: [], page: 0, busy: '', name: '' },
  hand: null,
  prac: { quiz: null, i: 0, busy: '', result: null, score: 0, showAns: false, err: '' },
  board: { on: false, k: 0, reveal: 1, playing: false, notes: {}, busy: '' },
};
const mistakes = JSON.parse(localStorage.getItem('hw.mistakes') || '[]');
function logMistake(m) {
  const key = (m.question || '') + '|' + (m.answer || '');
  if (mistakes.some((x) => x.key === key)) return;
  mistakes.push({ key, t: Date.now(), fixed: 0, ...m }); if (mistakes.length > 500) mistakes.shift();
  localStorage.setItem('hw.mistakes', JSON.stringify(mistakes));
}

/* ---------------- camera ---------------- */
let stream = null; const video = document.createElement('video');
video.muted = true; video.playsInline = true;
async function startCamera(deviceId) {
  stream?.getTracks().forEach((t) => t.stop());
  if (params.has('fakecam')) { stream = await fakeCam(); }
  else stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 960 } } : { width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
  video.srcObject = stream; await video.play().catch(() => {});
  localStorage.setItem('hw.cam', stream.getVideoTracks()[0]?.getSettings().deviceId || '');
  return stream;
}
let fakeImg = null;
async function fakeCam() { // test mode: a photo of a homework page as the camera (?fakecam=work picks test/work.jpg)
  fakeImg = await loadImg(`test/${params.get('fakecam') || 'page'}.jpg`); const c = document.createElement('canvas'); c.width = fakeImg.width; c.height = fakeImg.height;
  const ctx = c.getContext('2d'); setInterval(() => ctx.drawImage(fakeImg, 0, 0, c.width, c.height), 200); ctx.drawImage(fakeImg, 0, 0);
  window.__setFake = async (name) => { fakeImg = await loadImg(`test/${name}.jpg`); };
  return c.captureStream(5);
}
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
function grab(maxW = 1600) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w) throw new Error('The camera is not giving pictures. Exit AR and allow camera access.');
  const s = Math.min(1, maxW / w), c = document.createElement('canvas'); c.width = w * s; c.height = h * s;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}

/* ---------------- three.js scene ---------------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio); renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true; renderer.xr.setFoveation(0.3);
renderer.setClearColor(0x000000, 0);
document.body.appendChild(renderer.domElement); renderer.domElement.id = 'gl';
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.01, 50);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const panels = [];
const mk = (o) => { const p = new Panel(o); panels.push(p); scene.add(p.group); return p; };

/* ---------- dock ---------- */
const dock = mk({ w: 0.66, h: 0.24, render(ctx, p) {
  const W = p.W, gap = 14, x0 = 30;
  const row = (y, h, items) => { const bw = (W - x0 * 2 - gap * (items.length - 1)) / items.length; items.forEach(([id, label, fn, opt], i) => p.button(id, x0 + i * (bw + gap), y, bw, h, label, fn, opt)); };
  const busy = !!S.checking;
  row(58, 108, [
    ['check', busy ? 'Checking…' : 'Check page', onCheck, { kind: 'primary', disabled: busy }],
    ['watch', S.live.on ? 'Stop watching' : 'Watch me', toggleWatch, { kind: S.live.on ? 'danger' : 'normal' }],
    ['model', S.model.busy ? 'Building…' : '3D model', makeModel, { disabled: !!S.model.busy }],
    ['ask', S.recording ? 'Stop & send' : S.askBusy ? 'Thinking…' : 'Ask', onAsk, { kind: S.recording ? 'danger' : 'normal', disabled: !!S.askBusy }],
  ]);
  row(180, 84, [
    ['key', keyPanel.visible ? 'Hide key' : 'Key', () => toggle(keyPanel), { px: 27 }],
    ['plan', 'Week plan', () => side(planPanel), { px: 27 }],
    ['gc', 'Classroom', () => { side(gcPanel); if (gcPanel.visible && !S.gc.list.length) loadGc(); }, { px: 27 }],
    ['prac', 'Practice', () => side(practicePanel), { px: 27 }],
    ['re', 'Recenter', () => layout(true), { px: 27 }],
  ]);
  ctx.font = font(24, 500); ctx.fillStyle = S.status.startsWith('!') ? C.coral : C.dim; ctx.textBaseline = 'top';
  const st = S.status.replace(/^!/, '') || (S.key.text ? `Key loaded: ${S.key.name || 'answer key'}` : 'No key yet: I\'ll solve the questions myself to mark them.');
  ctx.fillText(wrap(ctx, st, W - 72)[0], 36, 282);
} });

/* ---------- check panel ---------- */
const checkPanel = mk({ w: 0.62, h: 0.42, minH: 0.2, title: 'Your page', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80; let y = 100;
  if (S.count) {
    p.wantH = 720;
    ctx.font = font(220, 700); ctx.fillStyle = C.teal; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(S.count, W / 2, p.H / 2 - 20); ctx.textAlign = 'left';
    para(ctx, 'Look at your page and hold it still', x, p.H / 2 + 110, maxW, 32, C.text);
    return;
  }
  if (S.photoImg) { // photo with a soft frame
    const iw = maxW, ih = Math.min(560, iw * S.photoImg.height / S.photoImg.width);
    ctx.save(); rrect(ctx, x, y, iw, ih, 18); ctx.clip();
    const s = Math.max(iw / S.photoImg.width, ih / S.photoImg.height);
    ctx.drawImage(S.photoImg, x + (iw - S.photoImg.width * s) / 2, y + (ih - S.photoImg.height * s) / 2, S.photoImg.width * s, S.photoImg.height * s);
    if (S.checking) { ctx.fillStyle = 'rgba(17,21,28,0.55)'; ctx.fillRect(x, y, iw, ih); }
    ctx.restore(); y += ih + 24;
  }
  if (S.checking) { p.wantH = para(ctx, S.checking, x, y, maxW, 34, C.amber, 1.3, 600) + 40; return; }
  if (S.checkErr) { y = para(ctx, S.checkErr, x, y, maxW, 30, C.coral); p.button('retry', x, y + 10, 260, 84, 'Try again', onCheck, { kind: 'primary' }); p.wantH = y + 134; return; }
  if (!S.results.length) {
    p.wantH = para(ctx, S.photoImg ? 'I couldn\'t find any answers on this page. Move closer, add light, and press Check page again.' : 'Press "Check page" on the bar below, then look at your homework. I\'ll read your answers and only point out the wrong ones.', x, y, maxW, 32, C.text) + 40;
    return;
  }
  const wrong = S.results.filter((r) => !r.correct), right = S.results.length - wrong.length;
  ctx.font = font(34, 700); ctx.textBaseline = 'top';
  ctx.fillStyle = wrong.length ? C.coral : C.sage;
  ctx.fillText(wrong.length ? `${wrong.length} to fix` : 'All correct', x, y);
  ctx.fillStyle = C.sage; ctx.font = font(28, 500); ctx.fillText(`✓ ${right} correct`, x + (wrong.length ? 220 : 260), y + 4);
  if (!S.key.text) { ctx.fillStyle = C.dim; ctx.fillText('marked without a key', W - 340, y + 4); }
  y += 58;
  for (const r of wrong.slice(S.wrongPage * 3 || 0, (S.wrongPage || 0) * 3 + 3)) {
    const it = S.items.find((i) => i.n === r.n) || {}, rowY = y;
    ctx.font = font(30, 700); ctx.fillStyle = C.coral; ctx.fillText(`${r.n}`, x, y);
    let yy = para(ctx, `You wrote ${it.answer ?? '?'}`, x + 90, y, maxW - 330, 30, C.text, 1.25, 600);
    yy = para(ctx, r.hint || '', x + 90, yy + 2, maxW - 330, 26, C.dim, 1.25);
    p.button('ex' + r.n, W - 40 - 220, rowY, 220, 76, S.exFor === r.n && S.exBusy ? 'Loading…' : 'Explain', () => openExplain(r, it));
    y = Math.max(yy, rowY + 84) + 18;
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x, y - 10, maxW, 2);
  }
  if (wrong.length > 3) {
    const pg = S.wrongPage || 0, pages = Math.ceil(wrong.length / 3);
    p.button('wp', x, y + 4, 200, 70, '‹ Prev', () => { S.wrongPage = (pg + pages - 1) % pages; checkPanel.dirty = true; });
    p.button('wn', x + 216, y + 4, 200, 70, 'Next ›', () => { S.wrongPage = (pg + 1) % pages; checkPanel.dirty = true; });
    y += 90;
  }
  p.wantH = y + 40;
} });

/* ---------- key panel ---------- */
const keyPanel = mk({ w: 0.52, h: 0.66, title: 'Answer key', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72; let y = 96;
  ctx.font = font(30, 600); ctx.fillStyle = C.text; ctx.textBaseline = 'top';
  ctx.fillText(wrap(ctx, S.key.name || 'No key loaded', maxW)[0], x, y); y += 52;
  const img = S.key.pages[S.key.page];
  if (img) {
    const iw = maxW, ih = Math.min(p.H - y - 140, iw * img.height / img.width);
    ctx.fillStyle = C.paper; rrect(ctx, x, y, iw, ih, 14); ctx.fill();
    ctx.save(); rrect(ctx, x, y, iw, ih, 14); ctx.clip();
    const s = Math.min(iw / img.width, ih / img.height); ctx.drawImage(img, x + (iw - img.width * s) / 2, y, img.width * s, img.height * s); ctx.restore();
    y += ih + 16;
  } else if (S.key.text) {
    ctx.fillStyle = C.paper; rrect(ctx, x, y, maxW, p.H - y - 150, 14); ctx.fill();
    ctx.save(); rrect(ctx, x, y, maxW, p.H - y - 150, 14); ctx.clip();
    para(ctx, S.key.text, x + 24, y + 20, maxW - 48, 28, C.ink, 1.3); ctx.restore(); y = p.H - 134;
  } else {
    y = para(ctx, 'Open Classroom and pick the answer key file, or hold the printed key in front of you and press Scan key. Without a key, I solve each question myself.', x, y, maxW, 28, C.dim);
  }
  if (S.key.busy) { para(ctx, S.key.busy, x, p.H - 128, maxW, 28, C.amber, 1.2, 600); return; }
  const by = p.H - 112, n = S.key.pages.length;
  p.button('scan', x, by, 230, 80, 'Scan key', scanKey);
  if (n > 1) {
    p.button('kp', x + 246, by, 110, 80, '‹', () => { S.key.page = (S.key.page + n - 1) % n; keyPanel.dirty = true; });
    ctx.font = font(26, 600); ctx.fillStyle = C.dim; ctx.textAlign = 'center'; ctx.fillText(`${S.key.page + 1}/${n}`, x + 412, by + 28); ctx.textAlign = 'left';
    p.button('kn', x + 468, by, 110, 80, '›', () => { S.key.page = (S.key.page + 1) % n; keyPanel.dirty = true; });
  }
  if (S.key.text) p.button('clear', W - 36 - 180, by, 180, 80, 'Clear', () => { setKeyText('', ''); S.key.pages = []; keyPanel.dirty = true; });
} });

/* ---------- classroom panel ---------- */
const gcPanel = mk({ w: 0.6, h: 0.7, title: 'Classroom', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72; let y = 96;
  if (!GC.getClientId() || !GC.signedIn()) {
    para(ctx, GC.getClientId() ? 'Your Google sign-in expired (it lasts about an hour). Exit AR, tap "Sign in to Classroom", then come back.' : 'Classroom isn\'t connected yet. On the start page, follow "Connect Google Classroom".', x, y, maxW, 30, C.text);
    p.button('exit', x, p.H - 120, 300, 84, 'Exit AR', () => renderer.xr.getSession()?.end(), { kind: 'primary' });
    return;
  }
  if (S.gc.busy) { para(ctx, S.gc.busy, x, y, maxW, 32, C.amber, 1.3, 600); return; }
  if (S.gc.err) { y = para(ctx, S.gc.err, x, y, maxW, 30, C.coral); p.button('rl', x, y + 12, 240, 80, 'Retry', loadGc, { kind: 'primary' }); return; }
  const open = S.gc.open;
  if (open) {
    p.button('back', x, y - 8, 170, 70, '‹ Back', () => { S.gc.open = null; gcPanel.dirty = true; });
    y += 80; y = para(ctx, open.title, x, y, maxW, 34, C.text, 1.25, 700);
    ctx.font = font(26, 500); ctx.fillStyle = C.dim; ctx.fillText(`${open.course}${open.due ? '  ·  due ' + fmtDate(open.due) : ''}`, x, y + 4); y += 56;
    if (!open.files.length) para(ctx, 'No files attached to this one.', x, y, maxW, 28, C.dim);
    for (const f of open.files.slice(0, 6)) {
      p.button('f' + f.title + f.id, x, y, maxW, 84, (f.kind === 'drive' ? '' : '↗ ') + f.title, () => f.kind === 'drive' ? openKeyFile(f) : (S.status = '!Links open outside AR: use the Quest browser for this one.', dock.dirty = true), { px: 28 });
      y += 100;
    }
    return;
  }
  const list = S.gc.list, per = 5, pages = Math.max(1, Math.ceil(list.length / per)), pg = Math.min(S.gc.page, pages - 1);
  if (!list.length) para(ctx, 'Nothing found in your active classes.', x, y, maxW, 28, C.dim);
  for (const it of list.slice(pg * per, pg * per + per)) {
    const rowY = y, hot = p.hover === 'row' + it.title + it.course;
    rrect(ctx, x, y, maxW, 104, 18); ctx.fillStyle = hot ? 'rgba(63,193,176,0.18)' : 'rgba(255,255,255,0.05)'; ctx.fill();
    ctx.font = font(30, 600); ctx.fillStyle = C.text; ctx.textBaseline = 'top';
    ctx.fillText(wrap(ctx, it.title, maxW - 200)[0], x + 22, y + 16);
    ctx.font = font(24, 500); ctx.fillStyle = C.dim;
    ctx.fillText(`${it.course}${it.due ? '  ·  due ' + fmtDate(it.due) : ''}  ·  ${it.files.length} file${it.files.length === 1 ? '' : 's'}`, x + 22, y + 60);
    if (it.key) { rrect(ctx, x + maxW - 150, y + 30, 128, 44, 22); ctx.fillStyle = C.amber; ctx.fill(); ctx.fillStyle = '#2a1c00'; ctx.font = font(24, 700); ctx.fillText('ANSWERS', x + maxW - 140, y + 40); }
    p.region('row' + it.title + it.course, x, rowY, maxW, 104, () => { S.gc.open = it; gcPanel.dirty = true; });
    y += 118;
  }
  const by = p.H - 108;
  p.button('rf', x, by, 220, 80, 'Refresh', loadGc);
  if (pages > 1) {
    p.button('gp', W - 36 - 260, by, 120, 80, '‹', () => { S.gc.page = (pg + pages - 1) % pages; gcPanel.dirty = true; });
    p.button('gn', W - 36 - 120, by, 120, 80, '›', () => { S.gc.page = (pg + 1) % pages; gcPanel.dirty = true; });
  }
} });
const fmtDate = (d) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/* ---------- explain panel ---------- */
const exPanel = mk({ w: 0.66, h: 0.7, minH: 0.5, title: 'Explain', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80; let y = 96;
  if (S.exBusy) { para(ctx, S.exBusy, x, y, maxW, 34, C.amber, 1.3, 600); return; }
  if (S.exErr) { y = para(ctx, S.exErr, x, y, maxW, 30, C.coral); p.button('x', x, y + 10, 200, 80, 'Close', closeExplain); return; }
  const e = S.ex; if (!e) return;
  y = para(ctx, e.title || 'Let\'s work through it', x, y, maxW - 400, 38, C.text, 1.2, 700);
  p.button('close', W - 40 - 160, 88, 160, 68, 'Close', closeExplain);
  p.button('board', W - 40 - 160 - 16 - 190, 88, 190, 68, 'On board', openBoard, { px: 26 });
  if (e.mistake) y = para(ctx, e.mistake, x, y + 8, maxW, 28, C.coral, 1.3, 600);
  y += 14;
  const steps = e.steps || [], k = S.exStep, done = k >= steps.length;
  // step dots
  steps.forEach((_, i) => { ctx.beginPath(); ctx.arc(x + 12 + i * 34, y + 12, i === k ? 10 : 7, 0, 7); ctx.fillStyle = i < k ? C.teal : i === k ? C.amber : 'rgba(255,255,255,0.2)'; ctx.fill(); });
  if (!done && steps.length) { ctx.font = font(24, 600); ctx.fillStyle = C.dim; ctx.fillText(`Step ${k + 1} of ${steps.length}`, x + 20 + steps.length * 34, y); }
  y += 44;
  // previous step faded for context
  if (k > 0 && !done) { y = para(ctx, steps[k - 1].do, x, y, maxW, 28, 'rgba(238,241,245,0.45)', 1.25, 600) + 14; }
  if (!done) {
    const s = steps[k];
    ctx.fillStyle = C.paper; const lines = wrap((ctx.font = font(36, 600), ctx), s.do, maxW - 48), boxH = lines.length * 46 + 36;
    rrect(ctx, x, y, maxW, boxH, 18); ctx.fill();
    ctx.fillStyle = C.amber; ctx.fillRect(x, y + 14, 6, boxH - 28);
    para(ctx, s.do, x + 28, y + 18, maxW - 48, 36, C.ink, 1.28, 600); y += boxH + 18;
    ctx.font = font(26, 700); ctx.fillStyle = C.amber; ctx.fillText('WHY', x, y); y += 36;
    y = para(ctx, s.why, x, y, maxW, 30, C.text, 1.35);
  } else {
    if (e.idea) { ctx.font = font(26, 700); ctx.fillStyle = C.teal; ctx.fillText('REMEMBER', x, y); y = para(ctx, e.idea, x, y + 34, maxW, 30, C.text, 1.3, 600) + 16; }
    if (e.check?.question) {
      ctx.font = font(26, 700); ctx.fillStyle = C.amber; ctx.fillText('YOUR TURN', x, y); y += 34;
      y = para(ctx, e.check.question, x, y, maxW, 32, C.text, 1.3, 600) + 10;
      if (S.reply) y = para(ctx, S.reply, x, y, maxW, 28, S.replyOk ? C.sage : C.amber, 1.3) + 8;
    }
  }
  const by = p.H - 110;
  if (!done) {
    p.button('pb', x, by, 220, 84, '‹ Back', () => { S.exStep = Math.max(0, k - 1); exPanel.dirty = true; }, { disabled: k === 0 });
    p.button('nx', W - 40 - 260, by, 260, 84, k === steps.length - 1 ? 'Finish ›' : 'Next ›', () => { S.exStep = k + 1; exPanel.dirty = true; }, { kind: 'primary' });
  } else {
    p.button('again', x, by, 250, 84, 'From the top', () => { S.exStep = 0; S.reply = ''; exPanel.dirty = true; });
    p.button('diff', x + 266, by, 290, 84, 'Explain differently', () => openExplain(S.exResult, S.exItem, 'different'));
    if (e.check?.question) p.button('rep', W - 40 - 270, by, 270, 84, S.recording ? 'Stop & send' : S.replyBusy ? 'Checking…' : 'Answer by voice', onAsk, { kind: S.recording ? 'danger' : 'primary', disabled: S.replyBusy });
  }
  p.wantH = y + 150;
} });

/* ---------- live watch panel ---------- */
const livePanel = mk({ w: 0.6, h: 0.4, minH: 0.3, title: 'Watching your pencil', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80, L = S.live; let y = 96;
  // breathing dot = camera is watching
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 380);
  ctx.beginPath(); ctx.arc(W - 64, 64, 10 + pulse * 3, 0, 7); ctx.fillStyle = L.busy ? C.amber : C.teal; ctx.globalAlpha = 0.5 + pulse * 0.5; ctx.fill(); ctx.globalAlpha = 1;
  if (L.err) { y = para(ctx, L.err, x, y, maxW, 28, C.coral) + 10; }
  if (!L.lines.length) {
    y = para(ctx, 'Start writing. I look every few seconds and stop you at the first line that goes wrong, with a hint, not the answer.', x, y, maxW, 30, C.text) + 20;
  } else {
    if (L.problem) y = para(ctx, (L.n ? L.n + '  ' : '') + L.problem, x, y, maxW, 32, C.text, 1.25, 700) + 14;
    L.lines.forEach((line, i) => {
      const bad = i === L.bad, after = L.bad >= 0 && i > L.bad;
      ctx.font = font(32, 600);
      const lines = wrap(ctx, line, maxW - 120), h = lines.length * 42 + 20;
      if (bad) { rrect(ctx, x, y, maxW, h, 16); ctx.fillStyle = 'rgba(255,90,78,0.16)'; ctx.fill(); ctx.strokeStyle = C.coral; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.font = font(26, 700); ctx.fillStyle = bad ? C.coral : after ? C.dim : C.teal;
      ctx.fillText(bad ? '!' : after ? `${i + 1}` : '✓', x + 22, y + 14);
      para(ctx, line, x + 70, y + 10, maxW - 120, 32, after ? C.dim : C.text, 1.3, 600);
      y += h + 8;
      if (bad && L.hint) { ctx.font = font(24, 700); ctx.fillStyle = C.coral; ctx.fillText('RE-CHECK THIS LINE', x + 70, y); y = para(ctx, L.hint, x + 70, y + 32, maxW - 90, 28, C.text, 1.3) + 14; }
    });
    if (L.done) { ctx.font = font(32, 700); ctx.fillStyle = C.sage; ctx.fillText(`✓ ${L.praise || 'Correct, nice work'}`, x, y + 6); y += 60; }
  }
  p.button('lstop', x, y + 10, 280, 80, 'Stop watching', toggleWatch, { kind: 'danger' });
  if (L.bad >= 0) p.button('lex', x + 296, y + 10, 300, 80, 'Teach me this', () => openExplain({ n: L.n, expected: '', hint: L.hint }, { question: L.problem, answer: L.lines.join('  →  ') }));
  p.wantH = y + 130;
  p.dirty = true; // keep the watching dot alive
} });

/* ---------- 3D model info ---------- */
const modelPanel = mk({ w: 0.46, h: 0.3, minH: 0.2, title: '3D model', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72, M = S.model; let y = 96;
  if (M.busy) { p.wantH = para(ctx, M.busy, x, y, maxW, 30, C.amber, 1.3, 600) + 40; return; }
  if (M.err) y = para(ctx, M.err, x, y, maxW, 28, C.coral) + 10;
  if (M.spec) {
    y = para(ctx, M.spec.title || 'Your diagram', x, y, maxW, 32, C.text, 1.25, 700) + 8;
    for (const n of (M.spec.notes || []).slice(0, 4)) y = para(ctx, '•  ' + n, x, y, maxW, 26, C.dim, 1.3) + 4;
    y = para(ctx, 'Pinch the model to turn it. Pinch it with both hands and spread them to make it bigger.', x, y + 8, maxW, 24, C.teal, 1.3, 600) + 10;
  }
  p.button('mre', x, y + 6, 250, 78, 'Scan again', makeModel);
  p.button('mx', W - 36 - 180, y + 6, 180, 78, 'Close', closeModel);
  p.wantH = y + 120;
} });

/* ---------- week plan ---------- */
const DAY = (d) => d.toISOString().slice(0, 10);
const planPanel = mk({ w: 0.6, h: 0.7, minH: 0.35, title: 'This week', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72; let y = 96;
  if (!GC.getClientId() || !GC.signedIn()) { y = para(ctx, 'Sign in to Classroom on the start page and I\'ll plan your week from your real assignments.', x, y, maxW, 30, C.text); p.wantH = y + 40; return; }
  if (S.planBusy) { p.wantH = para(ctx, S.planBusy, x, y, maxW, 32, C.amber, 1.3, 600) + 40; return; }
  if (S.planErr) y = para(ctx, S.planErr, x, y, maxW, 28, C.coral) + 10;
  const plan = S.plan, byId = Object.fromEntries(S.gc.list.filter((i) => i.type === 'work').map((i) => [i.id, i]));
  if (!plan) { p.button('pmk', x, y, 320, 84, 'Plan my week', () => makePlan(true), { kind: 'primary' }); p.wantH = y + 130; return; }
  if (plan.note) y = para(ctx, plan.note, x, y, maxW, 28, C.dim, 1.3) + 10;
  const today = DAY(new Date());
  for (const d of (plan.days || []).filter((d) => d.date >= today).slice(0, 4)) {
    const isToday = d.date === today, tasks = (d.tasks || []).filter((t) => byId[t.id]);
    ctx.font = font(26, 700); ctx.fillStyle = isToday ? C.amber : C.dim;
    ctx.fillText(isToday ? 'TODAY' : new Date(d.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase(), x, y); y += 38;
    if (!tasks.length) { ctx.font = font(26, 500); ctx.fillStyle = C.dim; ctx.fillText('Nothing planned', x, y); y += 44; continue; }
    for (const t of isToday ? tasks : tasks.slice(0, 3)) {
      const it = byId[t.id], rowY = y, done = it.done;
      rrect(ctx, x, y, maxW, isToday ? 112 : 70, 16); ctx.fillStyle = done ? 'rgba(127,191,138,0.12)' : isToday ? 'rgba(255,181,71,0.10)' : 'rgba(255,255,255,0.04)'; ctx.fill();
      ctx.font = font(isToday ? 30 : 26, 600); ctx.fillStyle = done ? C.sage : C.text; ctx.textBaseline = 'top';
      ctx.fillText(wrap(ctx, (done ? '✓ ' : '') + it.title, maxW - (isToday ? 380 : 40))[0], x + 20, y + 14);
      ctx.font = font(22, 500); ctx.fillStyle = C.dim;
      ctx.fillText(`${it.course} · ${t.minutes} min${it.due ? ' · due ' + fmtDate(it.due) : ''}`, x + 20, y + (isToday ? 60 : 44) - (isToday ? 0 : 6));
      if (isToday && !done) {
        p.button('po' + t.id, W - 36 - 350, rowY + 18, 160, 76, 'Open', () => openWorksheet(it), { px: 26 });
        p.button('ph' + t.id, W - 36 - 176, rowY + 18, 160, 76, 'Hand in', () => startHandIn(it), { px: 26 });
      }
      y += (isToday ? 112 : 70) + 10;
    }
    y += 10;
  }
  p.button('prf', x, y + 4, 300, 78, 'Re-plan my week', () => makePlan(true), { px: 26 });
  p.wantH = y + 120;
} });

/* ---------- worksheet + hand-in ---------- */
const workPanel = mk({ w: 0.52, h: 0.72, minH: 0.32, title: 'Worksheet', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72; let y = 96;
  const H = S.hand;
  if (H) { // hand-in flow (always confirmed by him first)
    y = para(ctx, `Hand in: ${H.item.title}`, x, y, maxW, 32, C.text, 1.25, 700) + 6;
    ctx.font = font(24, 500); ctx.fillStyle = C.dim; ctx.fillText(H.item.course, x, y); y += 44;
    if (H.count) { ctx.font = font(160, 700); ctx.fillStyle = C.teal; ctx.textAlign = 'center'; ctx.fillText(H.count, W / 2, y + 20); ctx.textAlign = 'left'; y += 200; para(ctx, 'Hold the finished page still', x, y, maxW, 28, C.text); return; }
    const tw = 190, th = 250;
    H.shots.forEach((im, i) => { const tx = x + (i % 4) * (tw + 14), ty = y + Math.floor(i / 4) * (th + 14); ctx.save(); rrect(ctx, tx, ty, tw, th, 12); ctx.clip(); const s2 = Math.max(tw / im.width, th / im.height); ctx.drawImage(im, tx + (tw - im.width * s2) / 2, ty + (th - im.height * s2) / 2, im.width * s2, im.height * s2); ctx.restore(); });
    if (H.shots.length) y += Math.ceil(H.shots.length / 4) * (th + 14) + 6;
    if (H.msg) y = para(ctx, H.msg, x, y, maxW, 28, H.ok ? C.sage : H.busy ? C.amber : C.coral, 1.3, 600) + 12;
    if (H.busy) return;
    if (H.finished) { p.button('hdone', x, y, 220, 80, 'Done', () => { S.hand = null; workPanel.dirty = true; }, { kind: 'primary' }); p.wantH = y + 120; return; }
    if (!H.confirm) {
      p.button('hadd', x, y, 280, 80, H.shots.length ? 'Add page' : 'Photograph page', handShot, { kind: H.shots.length ? 'normal' : 'primary' });
      if (H.shots.length) p.button('hrm', x + 296, y, 200, 80, 'Remove last', () => { H.shots.pop(); H.urls.pop(); workPanel.dirty = true; });
      y += 96;
      if (H.shots.length) p.button('hgo', x, y, maxW, 84, `Hand in ${H.shots.length} page${H.shots.length > 1 ? 's' : ''}…`, () => { H.confirm = true; workPanel.dirty = true; }, { kind: 'primary' });
      p.button('hcx', x, y + (H.shots.length ? 100 : 0), 200, 72, 'Cancel', () => { S.hand = null; workPanel.dirty = true; }, { px: 26 });
      p.wantH = y + (H.shots.length ? 100 : 0) + 120;
    } else {
      y = para(ctx, `Upload ${H.shots.length} photo${H.shots.length > 1 ? 's' : ''} to your Google Drive and hand in "${H.item.title}" to ${H.item.course}?`, x, y, maxW, 30, C.amber, 1.3, 700) + 14;
      p.button('hyes', x, y, 330, 86, 'Yes, hand it in', doHandIn, { kind: 'primary' });
      p.button('hno', x + 346, y, 220, 86, 'Not yet', () => { H.confirm = false; workPanel.dirty = true; });
      p.wantH = y + 130;
    }
    return;
  }
  const Wk = S.work; if (!Wk.pages.length) p.wantH = 600; else p.wantH = 1150;
  ctx.font = font(30, 600); ctx.fillStyle = C.text; ctx.textBaseline = 'top';
  ctx.fillText(wrap(ctx, Wk.item?.title || 'No worksheet open', maxW)[0], x, y); y += 50;
  if (Wk.busy) { para(ctx, Wk.busy, x, y, maxW, 28, C.amber, 1.3, 600); return; }
  const img = Wk.pages[Wk.page];
  if (img) {
    const ih = Math.min(p.H - y - 130, maxW * img.height / img.width);
    ctx.fillStyle = C.paper; rrect(ctx, x, y, maxW, ih, 14); ctx.fill();
    ctx.save(); rrect(ctx, x, y, maxW, ih, 14); ctx.clip(); const s2 = Math.min(maxW / img.width, ih / img.height); ctx.drawImage(img, x + (maxW - img.width * s2) / 2, y, img.width * s2, img.height * s2); ctx.restore();
  } else para(ctx, 'Pick a task in Week plan or Classroom and its worksheet opens here.', x, y, maxW, 28, C.dim);
  const by = p.H - 108, n = Wk.pages.length;
  if (n > 1) {
    p.button('wkp', x, by, 110, 80, '‹', () => { Wk.page = (Wk.page + n - 1) % n; workPanel.dirty = true; });
    ctx.font = font(26, 600); ctx.fillStyle = C.dim; ctx.textAlign = 'center'; ctx.fillText(`${Wk.page + 1}/${n}`, x + 165, by + 26); ctx.textAlign = 'left';
    p.button('wkn', x + 220, by, 110, 80, '›', () => { Wk.page = (Wk.page + 1) % n; workPanel.dirty = true; });
  }
  if (Wk.item?.type === 'work' && !Wk.item.done) p.button('wkh', W - 36 - 220, by, 220, 80, 'Hand in', () => startHandIn(Wk.item), { kind: 'primary' });
} });

/* ---------- practice from mistakes ---------- */
function weakSpots() {
  const now = Date.now(), m = {};
  for (const x of mistakes) {
    const t = (x.topic || 'mixed skills').toLowerCase(), age = (now - x.t) / 864e5, w = Math.max(0.25, 1 - age / 30) - (x.fixed || 0) * 0.5;
    (m[t] ||= { topic: t, score: 0, count: 0, examples: [] });
    m[t].score += w; m[t].count++; if (m[t].examples.length < 3) m[t].examples.push({ question: x.question, wrote: x.answer, correct: x.expected, slip: x.hint });
  }
  return Object.values(m).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}
const practicePanel = mk({ w: 0.6, h: 0.7, minH: 0.35, title: 'Practice', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72, P = S.prac; let y = 96;
  if (P.busy) { p.wantH = para(ctx, P.busy, x, y, maxW, 32, C.amber, 1.3, 600) + 40; return; }
  if (P.err) y = para(ctx, P.err, x, y, maxW, 28, C.coral) + 10;
  const tests = S.gc.list.filter((i) => i.due && /test|quiz|exam|assessment/i.test(i.title) && i.due - Date.now() < 10 * 864e5 && i.due > Date.now());
  if (!P.quiz) {
    const weak = weakSpots();
    for (const t of tests.slice(0, 2)) { y = para(ctx, `${t.title} is ${fmtDate(t.due)}. Practise your weak spots before it.`, x, y, maxW, 28, C.amber, 1.3, 700) + 8; }
    ctx.font = font(26, 700); ctx.fillStyle = C.dim; ctx.textBaseline = 'top'; ctx.fillText(`YOUR WEAK SPOTS  ·  ${mistakes.length} mistakes logged`, x, y); y += 40;
    if (!weak.length) y = para(ctx, 'No mistakes logged yet. Every wrong answer from Check page or Watch me lands here, and I build quizzes from them.', x, y, maxW, 28, C.text) + 10;
    for (const w of weak.slice(0, 5)) {
      const bar = Math.min(1, w.score / Math.max(1, weak[0].score));
      ctx.font = font(28, 600); ctx.fillStyle = C.text; ctx.fillText(wrap(ctx, w.topic, maxW - 160)[0], x, y);
      ctx.font = font(24, 500); ctx.fillStyle = C.dim; ctx.textAlign = 'right'; ctx.fillText(`${w.count}×`, x + maxW, y + 2); ctx.textAlign = 'left';
      rrect(ctx, x, y + 40, maxW, 10, 5); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
      rrect(ctx, x, y + 40, maxW * bar, 10, 5); ctx.fillStyle = C.coral; ctx.fill(); y += 70;
    }
    p.button('qz', x, y + 6, 320, 86, 'Quiz me (5)', startQuiz, { kind: 'primary', disabled: !weak.length });
    p.wantH = y + 140; return;
  }
  const q = P.quiz.questions[P.i];
  if (!q) { // finished
    y = para(ctx, `Done: ${P.score} of ${P.quiz.questions.length} right`, x, y, maxW, 40, P.score === P.quiz.questions.length ? C.sage : C.text, 1.2, 700) + 10;
    y = para(ctx, P.score === P.quiz.questions.length ? 'Those weak spots are getting stronger. They count less in the next quiz.' : 'The ones you missed stay on your weak-spot list for next time.', x, y, maxW, 28, C.dim) + 14;
    p.button('qa', x, y, 280, 84, 'Another quiz', startQuiz, { kind: 'primary' });
    p.button('qb', x + 296, y, 200, 84, 'Back', () => { P.quiz = null; practicePanel.dirty = true; });
    p.wantH = y + 130; return;
  }
  ctx.font = font(24, 700); ctx.fillStyle = C.dim; ctx.textBaseline = 'top'; ctx.fillText(`QUESTION ${P.i + 1} OF ${P.quiz.questions.length}  ·  ${q.topic || ''}`.toUpperCase(), x, y); y += 40;
  ctx.font = font(36, 600); const ql = wrap(ctx, q.q, maxW - 48), qh = ql.length * 48 + 40;
  rrect(ctx, x, y, maxW, qh, 18); ctx.fillStyle = C.paper; ctx.fill(); para(ctx, q.q, x + 24, y + 20, maxW - 48, 36, C.ink, 1.3, 600); y += qh + 16;
  if (P.count) { ctx.font = font(120, 700); ctx.fillStyle = C.teal; ctx.fillText(P.count, x, y); y += 140; }
  if (P.result) { y = para(ctx, (P.result.correct ? '✓ ' : '') + P.result.say, x, y, maxW, 30, P.result.correct ? C.sage : C.coral, 1.3, 600) + 10; }
  if (P.showAns) { y = para(ctx, `Answer: ${q.answer}`, x, y, maxW, 30, C.amber, 1.3, 700) + 6; for (const l of (q.solution || []).slice(0, 5)) y = para(ctx, l, x + 20, y, maxW - 20, 26, C.text, 1.3) + 2; y += 8; }
  if (!P.count) {
    p.button('qc', x, y + 6, 300, 84, P.result ? 'Check again' : 'Check my work', checkQuizAnswer, { kind: P.result?.correct ? 'normal' : 'primary' });
    p.button('qs', x + 316, y + 6, 240, 84, 'Show answer', () => { P.showAns = true; practicePanel.dirty = true; }, { disabled: P.showAns });
    p.button('qn', W - 36 - 200, y + 6, 200, 84, 'Next ›', nextQuiz, { kind: P.result?.correct ? 'primary' : 'normal' });
    y += 100;
  }
  p.wantH = y + 40;
} });

/* ---------- whiteboard teacher ---------- */
const BOARD_FONT = '"Kalam", "Segoe Print", "Comic Sans MS", cursive';
const boardPanel = mk({ w: 1.04, h: 0.6, title: '', render(ctx, p) {
  const W = p.W, H = p.H, B = S.board, e = S.ex; if (!e) return;
  ctx.clearRect(0, 0, W, H); p.regions = [];
  // aluminium frame + whiteboard surface + marker tray
  rrect(ctx, 0, 0, W, H, 26); const fr = ctx.createLinearGradient(0, 0, 0, H); fr.addColorStop(0, '#c9ced6'); fr.addColorStop(1, '#8a919c'); ctx.fillStyle = fr; ctx.fill();
  rrect(ctx, 18, 18, W - 36, H - 150, 12); const sf = ctx.createLinearGradient(0, 0, W, H); sf.addColorStop(0, '#fbfbf8'); sf.addColorStop(1, '#eceee9'); ctx.fillStyle = sf; ctx.fill();
  ctx.save(); rrect(ctx, 18, 18, W - 36, H - 150, 12); ctx.clip(); // faint ghosting of old marker, like a real board
  ctx.globalAlpha = 0.05; ctx.strokeStyle = '#4a5a7a'; ctx.lineWidth = 30; ctx.beginPath(); ctx.moveTo(W * 0.62, 60); ctx.bezierCurveTo(W * 0.8, 120, W * 0.7, 260, W * 0.92, 300); ctx.stroke(); ctx.globalAlpha = 1;
  ctx.restore();
  const tray = H - 132; ctx.fillStyle = '#5b626d'; rrect(ctx, 30, tray, W - 60, 22, 8); ctx.fill();
  [['#1f3f8a', 80], ['#c8322a', 150], ['#1d7a52', 220]].forEach(([c, mx]) => { rrect(ctx, mx, tray - 14, 58, 16, 6); ctx.fillStyle = c; ctx.fill(); rrect(ctx, mx + 46, tray - 14, 12, 16, 3); ctx.fillStyle = '#ddd'; ctx.fill(); });
  // grab bar on the frame
  const gw = W * 0.2; rrect(ctx, (W - gw) / 2, 4, gw, 10, 5); ctx.fillStyle = p.hover === '__grab' || p.dragging ? C.teal : 'rgba(255,255,255,0.8)'; ctx.fill();
  p.region('__grab', (W - gw) / 2 - 40, 0, gw + 80, 34, null, { grab: true });
  // board writing
  const steps = e.steps || [], ink = '#1f3f8a', why = '#1d7a52', red = '#c8322a';
  ctx.textBaseline = 'top'; ctx.font = `700 46px ${BOARD_FONT}`; ctx.fillStyle = ink; ctx.fillText(wrap(ctx, e.title || 'Let\'s work it out', W - 200)[0], 54, 40);
  ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(54, 98); ctx.lineTo(Math.min(W - 80, 54 + ctx.measureText(e.title || '').width + 20), 102); ctx.stroke();
  const colW = (W - 140) / 2, top = 124, bottom = tray - 30;
  let col = 0, y = top;
  for (let i = 0; i <= Math.min(B.k, steps.length - 1); i++) {
    const s = steps[i], k = i === B.k ? B.reveal : 1, cx = 54 + col * (colW + 32);
    ctx.font = `700 38px ${BOARD_FONT}`;
    const doLines = wrap(ctx, s.do, colW - 60); ctx.font = `400 27px ${BOARD_FONT}`; const whyLines = wrap(ctx, s.why, colW - 60);
    const need = doLines.length * 46 + whyLines.length * 34 + 24 + (B.notes[i] ? 70 : 0);
    if (y + need > bottom && col === 0 && i > 0) { col = 1; y = top; }
    const x0 = 54 + col * (colW + 32), rowY = y;
    if (i === B.k) { ctx.fillStyle = 'rgba(255,181,71,0.18)'; rrect(ctx, x0 - 12, y - 6, colW, need, 14); ctx.fill(); }
    ctx.font = `700 34px ${BOARD_FONT}`; ctx.fillStyle = ink; ctx.fillText(`${i + 1}.`, x0, y);
    // reveal text as if written
    const all = doLines.join('\n'), shown = Math.floor(all.length * Math.min(1, k * 1.6));
    let left = shown; ctx.font = `700 38px ${BOARD_FONT}`;
    for (const l of doLines) { ctx.fillText(l.slice(0, Math.max(0, left)), x0 + 50, y); left -= l.length + 1; y += 46; }
    if (k > 0.55) { ctx.font = `400 27px ${BOARD_FONT}`; ctx.fillStyle = why; ctx.globalAlpha = Math.min(1, (k - 0.55) * 3); for (const l of whyLines) { ctx.fillText(l, x0 + 50, y); y += 34; } ctx.globalAlpha = 1; }
    if (B.notes[i]) { ctx.font = `700 28px ${BOARD_FONT}`; ctx.fillStyle = red; ctx.fillText('← ' + B.notes[i], x0 + 50, y + 8); y += 70; }
    p.region('step' + i, x0 - 12, rowY - 6, colW, need, () => askWhy(i));
    if (p.hover === 'step' + i) { ctx.strokeStyle = 'rgba(31,63,138,0.4)'; ctx.lineWidth = 3; rrect(ctx, x0 - 12, rowY - 6, colW, need, 14); ctx.stroke(); }
    y += 24;
  }
  if (B.k >= steps.length - 1 && B.reveal >= 1 && e.check?.question) {
    ctx.font = `700 30px ${BOARD_FONT}`; ctx.fillStyle = red; const cx = col === 0 ? 54 + colW + 32 : 54 + colW + 32; ctx.fillText('Your turn:', cx, Math.min(y + 6, bottom - 90)); ctx.font = `400 28px ${BOARD_FONT}`;
    para(ctx, e.check.question, cx, Math.min(y + 46, bottom - 50), colW - 40, 28, red, 1.25, 400);
  }
  ctx.font = font(22, 600); ctx.fillStyle = B.busy ? '#b8661a' : '#7a8290'; ctx.fillText(B.busy || 'Poke any step to ask "why that step?"', 54, tray - 40);
  // controls on the tray rail
  const by = H - 104, bh = 70;
  p.button('bb', W - 860, by, 150, bh, '‹ Back', () => boardGo(B.k - 1), { px: 26, disabled: B.k === 0 });
  p.button('bp', W - 696, by, 180, bh, B.playing ? 'Pause' : 'Play', () => { B.playing ? boardPause() : boardPlay(); }, { px: 26, kind: 'primary' });
  p.button('bn', W - 502, by, 150, bh, 'Next ›', () => boardGo(B.k + 1), { px: 26, disabled: B.k >= steps.length - 1 });
  p.button('bq', W - 338, by, 170, bh, S.recording ? 'Send' : 'Ask', onAsk, { px: 26, kind: S.recording ? 'danger' : 'normal' });
  p.button('bx', W - 154, by, 124, bh, 'Close', closeBoard, { px: 26 });
} });

/* ---------------- layout ---------------- */
const visHolder = new THREE.Group(); scene.add(visHolder);
function place(p, yawDeg, dist, dy, head, yaw) {
  const a = yaw + THREE.MathUtils.degToRad(yawDeg);
  p.group.position.set(head.x - Math.sin(a) * dist, head.y + dy, head.z - Math.cos(a) * dist);
  p.group.lookAt(head.x, p.group.position.y, head.z);
  p.group.rotateX(Math.atan2(-dy, dist) * 0.7);
}
let lastPose = null; // viewer pose from the XR frame (the three camera only updates inside render)
function layout(force) {
  const head = new THREE.Vector3(), q = new THREE.Quaternion();
  if (lastPose) { const t = lastPose.transform; head.set(t.position.x, t.position.y, t.position.z); q.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w); }
  else { camera.getWorldPosition(head); camera.getWorldQuaternion(q); }
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  const yaw = Math.atan2(-dir.x, -dir.z);
  place(dock, 0, 0.5, -0.22, head, yaw);
  place(checkPanel, -32, 0.72, 0, head, yaw);
  place(keyPanel, 32, 0.72, 0, head, yaw);
  for (const q of [gcPanel, planPanel, practicePanel]) place(q, 62, 0.8, 0.02, head, yaw);
  place(workPanel, 30, 0.74, 0.0, head, yaw); workPanel.group.translateX(0.05);
  place(exPanel, -4, 0.8, 0.1, head, yaw);
  for (const q of [livePanel, modelPanel]) { q.group.position.copy(checkPanel.group.position); q.group.quaternion.copy(checkPanel.group.quaternion); }
  modelPanel.group.translateY(-0.33);
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion);
  boardPanel.group.position.copy(exPanel.group.position); boardPanel.group.quaternion.copy(exPanel.group.quaternion); boardPanel.group.translateZ(-0.18);
  if (force) panels.forEach((p) => { p.t0 = performance.now(); p.dirty = true; });
}
function toggle(p) { p.show(!p.visible); if (p === keyPanel && p.visible) workPanel.show(false); dock.dirty = true; }
[keyPanel, gcPanel, exPanel, livePanel, modelPanel, planPanel, workPanel, practicePanel, boardPanel].forEach((p) => p.show(false));
if (S.key.text) keyPanel.show(true);

/* ---------------- flows ---------------- */
async function onCheck() {
  if (S.checking) return;
  S.checkErr = ''; S.results = []; checkPanel.show(true);
  for (let n = 3; n > 0; n--) { S.count = n; checkPanel.dirty = true; await sleep(700); }
  S.count = 0;
  try {
    const shot = grab(); S.photo = shot; S.photoImg = await loadImg(shot);
    S.checking = 'Reading your handwriting…'; dirtyAll();
    const read = await AI.readPage(shot);
    S.items = read.items;
    if (!read.items.length) { S.checking = ''; S.checkErr = read.note ? `I can't see answers. I see: ${read.note}` : 'I couldn\'t find any answers. Move the page closer and add light.'; return dirtyAll(); }
    S.checking = `Found ${read.items.length} answers. ${S.key.text ? 'Comparing with the key…' : 'Solving them to check…'}`; dirtyAll();
    S.results = await AI.mark(read.items, S.key.text);
    S.wrongPage = 0; S.checking = '';
    for (const r of S.results.filter((x) => !x.correct)) { const it = S.items.find((i) => i.n === r.n) || {}; logMistake({ question: it.question, answer: it.answer, expected: r.expected, hint: r.hint, topic: r.topic, from: 'check' }); }
    const wrong = S.results.filter((r) => !r.correct).length;
    S.status = wrong ? `${wrong} answer${wrong > 1 ? 's' : ''} to look at again` : 'Everything on this page is right';
  } catch (e) { S.checking = ''; S.checkErr = e.message; }
  dirtyAll();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function dirtyAll() { panels.forEach((p) => { p.dirty = true; }); }

let visual = null;
async function openExplain(r, it, style, ask) {
  S.exFor = r?.n; S.exResult = r; S.exItem = it; S.exBusy = ask ? `"${ask}"\n\nWorking it out…` : 'Working out the steps…'; S.exErr = ''; S.reply = '';
  exPanel.show(true); dirtyAll(); clearVisual();
  // the graph takes the page panel's spot while explaining; Close brings the page back
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion); checkPanel.show(false);
  try {
    S.ex = await AI.explain({ question: it?.question || '', answer: it?.answer || '', expected: r?.expected || '', hint: r?.hint || '', ask, style });
    S.exStep = 0;
    visual = buildVisual(S.ex.visual);
    if (visual) { visual.userData.t0 = performance.now(); visHolder.add(visual); }
  } catch (e) { S.exErr = e.message; }
  S.exBusy = ''; dirtyAll();
}
function clearVisual() { if (visual) { visHolder.remove(visual); visual.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); }); visual = null; } }
function closeExplain() { if (S.board.on) closeBoard(); exPanel.show(false); checkPanel.show(!S.live.on); clearVisual(); S.ex = null; S.exFor = null; dirtyAll(); }

/* voice: one button records, the same button sends */
let micStream = null;
async function onAsk() {
  if (S.recording) { S.rec.stop(); return; }
  try {
    micStream ||= await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [], rec = new MediaRecorder(micStream);
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      S.recording = false; dirtyAll();
      const blob = new Blob(chunks, { type: rec.mimeType });
      const answeringCheck = exPanel.visible && S.ex && S.exStep >= (S.ex.steps || []).length && S.ex.check?.question;
      try {
        if (answeringCheck) { S.replyBusy = true; dirtyAll(); const said = await AI.transcribe(blob); const v = await AI.checkReply(S.ex.check, said); S.reply = `You said "${said}". ${v.say}`; S.replyOk = v.ok; S.replyBusy = false; }
        else if (S.board.on) { S.askBusy = 'Listening…'; dirtyAll(); const q = await AI.transcribe(blob); S.askBusy = ''; if (q) askWhy(S.board.k, q); }
        else { S.askBusy = 'Listening…'; dirtyAll(); const q = await AI.transcribe(blob); S.askBusy = ''; if (q) openExplain(S.exResult, S.exItem, '', q); }
      } catch (e) { S.status = '!' + e.message; S.askBusy = ''; S.replyBusy = false; }
      dirtyAll();
    };
    rec.start(); S.rec = rec; S.recording = true; S.status = 'Listening… press again when you\'re done'; dirtyAll();
  } catch (e) { S.status = '!Microphone blocked: allow it in the browser settings.'; dirtyAll(); }
}

/* answer key */
function setKeyText(text, name) {
  S.key.text = text; S.key.name = name;
  localStorage.setItem('hw.keyText', text); localStorage.setItem('hw.keyName', name);
}
async function scanKey() {
  S.key.busy = 'Hold the key in front of you…'; keyPanel.dirty = true;
  await sleep(1800);
  try {
    const shot = grab(); S.key.pages = [await loadImg(shot)]; S.key.page = 0;
    S.key.busy = 'Reading the key…'; keyPanel.dirty = true;
    setKeyText(await AI.readKey([shot]), 'Scanned key'); S.key.busy = '';
  } catch (e) { S.key.busy = ''; S.status = '!' + e.message; }
  dirtyAll();
}
async function openKeyFile(f) {
  keyPanel.show(true); S.key.busy = `Opening ${f.title}…`; dirtyAll();
  try {
    const { blob, mime, name } = await GC.fetchDriveFile(f.id);
    let urls = [];
    if (mime === 'application/pdf') urls = await pdfToImages(blob);
    else if (mime.startsWith('image/')) urls = [await blobToDataUrl(blob)];
    else throw new Error(`Can't show ${mime} files yet. Ask your teacher for a PDF, or use Scan key.`);
    S.key.pages = await Promise.all(urls.map(loadImg)); S.key.page = 0;
    S.key.busy = 'Reading the key…'; dirtyAll();
    setKeyText(await AI.readKey(urls), name); S.key.busy = '';
  } catch (e) { S.key.busy = ''; S.status = '!' + e.message; }
  dirtyAll();
}
const blobToDataUrl = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
async function pdfToImages(blob) {
  const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise, out = [];
  for (let i = 1; i <= Math.min(doc.numPages, 6); i++) {
    const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 1 }), s = 1400 / vp.width, v2 = pg.getViewport({ scale: s });
    const c = document.createElement('canvas'); c.width = v2.width; c.height = v2.height;
    await pg.render({ canvasContext: c.getContext('2d'), viewport: v2 }).promise; out.push(c.toDataURL('image/jpeg', 0.85));
  }
  return out;
}
async function loadGc() {
  S.gc.busy = 'Loading your classes…'; S.gc.err = ''; gcPanel.dirty = true;
  try { S.gc.list = await GC.loadClassroom(); S.gc.page = 0; } catch (e) { S.gc.err = e.message; }
  S.gc.busy = ''; gcPanel.dirty = true;
}

/* ---------------- live pencil watch ---------------- */
let watchTimer = null, lastThumb = null;
function thumbDiff() { // cheap motion check so we only call the AI when the page changed
  const c = thumbDiff.c ||= Object.assign(document.createElement('canvas'), { width: 48, height: 36 }), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(video, 0, 0, 48, 36); const d = x.getImageData(0, 0, 48, 36).data, g = new Uint8Array(48 * 36);
  for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
  let diff = 255; if (lastThumb) { diff = 0; for (let i = 0; i < g.length; i++) diff += Math.abs(g[i] - lastThumb[i]); diff /= g.length; }
  return { diff, g };
}
function toggleWatch() {
  const L = S.live;
  if (L.on) { L.on = false; clearTimeout(watchTimer); livePanel.show(false); if (!S.ex && !S.model.spec) checkPanel.show(true); dirtyAll(); return; }
  closeModel(); Object.assign(L, { on: true, problem: '', lines: [], bad: -1, hint: '', done: false, err: '', sig: '' }); lastThumb = null;
  livePanel.group.position.copy(checkPanel.group.position); livePanel.group.quaternion.copy(checkPanel.group.quaternion);
  checkPanel.show(false); livePanel.show(true); dirtyAll(); watchTick();
}
async function watchTick() {
  const L = S.live; if (!L.on) return;
  try {
    const { diff, g } = video.videoWidth ? thumbDiff() : { diff: 0 };
    if (diff > 2.2 && !L.busy) {
      L.busy = true; lastThumb = g;
      const r = await AI.watchRead(grab(1400));
      const lines = (r.lines || []).filter((l) => l && l.trim()), sig = (r.problem || '') + '|' + lines.join('|');
      if (lines.length && sig !== L.sig) {
        const v = await AI.watchCheck(r.problem, lines);
        const newBad = v.bad >= 0 && (v.bad !== L.bad || r.problem !== L.problem);
        Object.assign(L, { n: r.n, problem: r.problem, lines, bad: v.bad ?? -1, hint: v.bad >= 0 ? v.hint : '', done: !!v.done && v.bad < 0, praise: v.praise || '', sig, err: '' });
        if (newBad) { click(420); setTimeout(() => click(360), 120); logMistake({ question: r.problem, answer: lines[v.bad], expected: '', hint: v.hint, topic: v.topic, from: 'watch' }); }
        if (L.done) click(1800);
      }
      L.busy = false;
    }
  } catch (e) { L.busy = false; L.err = e.message; }
  livePanel.dirty = true;
  if (L.on) watchTimer = setTimeout(watchTick, 2600);
}

/* ---------------- page diagram -> 3D model ---------------- */
async function makeModel() {
  const M = S.model; if (M.busy) return;
  if (S.live.on) toggleWatch();
  exPanel.show(false); clearVisual(); S.ex = null;
  modelPanel.show(true); checkPanel.show(false);
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion);
  modelPanel.group.position.copy(checkPanel.group.position); modelPanel.group.quaternion.copy(checkPanel.group.quaternion); modelPanel.group.translateY(-0.33);
  for (let n = 2; n > 0; n--) { M.busy = `Look at the diagram… ${n}`; dirtyAll(); await sleep(700); }
  try {
    const shot = grab();
    M.busy = 'Reading the diagram…'; dirtyAll();
    const desc = await AI.describeDiagram(shot);
    M.busy = 'Building it in 3D…'; dirtyAll();
    const spec = await AI.diagramModel(desc);
    M.spec = spec; M.err = '';
    visual = buildVisual(spec.model);
    if (visual) { visual.userData.t0 = performance.now(); visHolder.add(visual); }
    else M.err = 'I couldn\'t turn that into a model. Try a clearer view of one diagram.';
  } catch (e) { M.err = e.message; }
  M.busy = ''; dirtyAll();
}
function closeModel() { if (!S.model.spec && !S.model.err) return; S.model.spec = null; S.model.err = ''; modelPanel.show(false); clearVisual(); checkPanel.show(!S.live.on); dirtyAll(); }

/* ---------------- side stack: plan / classroom / practice share one spot ---------------- */
function side(p) { const was = p.visible; [planPanel, gcPanel, practicePanel].forEach((q) => q.show(false)); p.show(!was); if (p === planPanel && !was) ensurePlan(); dirtyAll(); }

/* ---------------- week plan + worksheets ---------------- */
async function ensurePlan() {
  if (!GC.signedIn()) return;
  if (!S.gc.list.length) await loadGc();
  if (!S.plan || S.plan.made !== DAY(new Date())) await makePlan(false);
}
async function makePlan(force) {
  if (!GC.signedIn()) return;
  S.planBusy = 'Planning your week…'; S.planErr = ''; planPanel.dirty = true;
  try {
    if (force || !S.gc.list.length) S.gc.list = await GC.loadClassroom();
    const soon = Date.now() + 21 * 864e5;
    const pending = S.gc.list.filter((i) => i.type === 'work' && !i.done && (!i.due || i.due < soon))
      .map((i) => ({ id: i.id, title: i.title, course: i.course, due: i.due ? DAY(i.due) : null, overdue: !!(i.due && i.due < Date.now()), points: i.points || null, kind: i.workType }));
    if (!pending.length) { S.plan = { made: DAY(new Date()), note: 'Nothing left to do this week. Enjoy it, or get ahead with Practice.', days: [] }; }
    else { S.plan = await AI.planWeek(pending, DAY(new Date())); S.plan.made = DAY(new Date()); }
    localStorage.setItem('hw.plan', JSON.stringify(S.plan));
  } catch (e) { S.planErr = e.message; }
  S.planBusy = ''; dirtyAll();
}
async function openWorksheet(it) {
  workPanel.show(true); keyPanel.show(false); S.hand = null;
  const Wk = S.work; Wk.item = it; Wk.pages = []; Wk.page = 0;
  const f = it.files.find((x) => x.kind === 'drive');
  if (!f) { Wk.busy = it.files.length ? 'This one is a link: open it in the Quest browser after you exit.' : 'No worksheet attached. Your teacher may have handed it out on paper.'; dirtyAll(); return; }
  Wk.busy = `Opening ${f.title}…`; dirtyAll();
  try {
    const { blob, mime } = await GC.fetchDriveFile(f.id);
    const urls = mime === 'application/pdf' ? await pdfToImages(blob) : mime.startsWith('image/') ? [await blobToDataUrl(blob)] : null;
    if (!urls) throw new Error(`Can't show ${mime} files here yet.`);
    Wk.pages = await Promise.all(urls.map(loadImg)); Wk.busy = '';
  } catch (e) { Wk.busy = e.message; }
  dirtyAll();
}
function startHandIn(it) { workPanel.show(true); keyPanel.show(false); S.hand = { item: it, shots: [], urls: [], confirm: false, msg: '', busy: false }; dirtyAll(); }
async function handShot() {
  const H = S.hand;
  for (let n = 3; n > 0; n--) { H.count = n; workPanel.dirty = true; await sleep(700); }
  H.count = 0;
  try { const u = grab(1800); H.urls.push(u); H.shots.push(await loadImg(u)); H.msg = ''; } catch (e) { H.msg = e.message; }
  workPanel.dirty = true;
}
async function doHandIn() {
  const H = S.hand; H.busy = true; H.confirm = false; H.msg = 'Uploading to your Drive…'; workPanel.dirty = true;
  try {
    const files = await GC.uploadPhotos(H.urls, H.item.title);
    H.msg = 'Handing in…'; workPanel.dirty = true;
    const r = await GC.turnIn(H.item, files);
    if (r.handedIn) { H.ok = true; H.msg = 'Handed in ✓'; H.item.done = true; }
    else {
      H.ok = false; H.msg = `Your photos are in Drive (Homework Desk folder). ${r.reason} It's on the start page under "Finish handing in": open it, tap Add, Drive, pick the photos, then Turn in.`;
      const pend = JSON.parse(localStorage.getItem('hw.pending') || '[]');
      pend.push({ title: H.item.title, course: H.item.course, link: H.item.link, files: files.map((f) => f.webViewLink), t: Date.now() });
      localStorage.setItem('hw.pending', JSON.stringify(pend.slice(-20)));
    }
    H.finished = true;
  } catch (e) { H.msg = e.message; }
  H.busy = false; dirtyAll();
}

/* ---------------- practice ---------------- */
async function startQuiz() {
  const P = S.prac; P.busy = 'Building a quiz from your mistakes…'; P.err = ''; practicePanel.dirty = true;
  try { P.quiz = await AI.makeQuiz(weakSpots().slice(0, 4)); P.i = 0; P.score = 0; P.result = null; P.showAns = false; }
  catch (e) { P.err = e.message; }
  P.busy = ''; practicePanel.dirty = true;
}
async function checkQuizAnswer() {
  const P = S.prac, q = P.quiz.questions[P.i];
  for (let n = 3; n > 0; n--) { P.count = n; practicePanel.dirty = true; await sleep(700); }
  P.count = 0; P.busy = 'Reading your answer…'; practicePanel.dirty = true;
  try {
    const r = await AI.checkPractice(grab(), q);
    if (r.correct && !P.result?.correct) { P.score++; for (const m of mistakes) if ((m.topic || '').toLowerCase() === (q.topic || '').toLowerCase()) m.fixed = (m.fixed || 0) + 1; localStorage.setItem('hw.mistakes', JSON.stringify(mistakes)); }
    if (!r.correct) logMistake({ question: q.q, answer: r.answer, expected: q.answer, hint: r.say, topic: q.topic, from: 'practice' });
    P.result = r;
  } catch (e) { P.err = e.message; }
  P.busy = ''; practicePanel.dirty = true;
}
function nextQuiz() { const P = S.prac; P.i++; P.result = null; P.showAns = false; practicePanel.dirty = true; }

/* ---------------- whiteboard teacher ---------------- */
let boardRun = 0;
async function openBoard() {
  if (!S.ex) return;
  await document.fonts.load(`700 38px Kalam`).catch(() => {});
  const B = S.board; Object.assign(B, { on: true, k: 0, reveal: 0, notes: {}, busy: '' });
  boardPanel.group.position.copy(exPanel.group.position); boardPanel.group.quaternion.copy(exPanel.group.quaternion); boardPanel.group.translateZ(-0.18);
  exPanel.show(false); boardPanel.show(true);
  // the explanation's graph stands just right of the board while it teaches
  visHolder.position.copy(boardPanel.group.position); visHolder.quaternion.copy(boardPanel.group.quaternion); visHolder.translateX(0.78); visHolder.translateZ(0.06); visHolder.rotateY(-0.35);
  dirtyAll(); boardPlay();
}
function closeBoard() { boardRun++; AI.stopSpeaking(); S.board.on = false; S.board.playing = false; boardPanel.show(false); exPanel.show(true);
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion); dirtyAll(); }
function boardPause() { boardRun++; AI.stopSpeaking(); S.board.playing = false; S.board.reveal = 1; boardPanel.dirty = true; }
function boardGo(k) { boardRun++; AI.stopSpeaking(); const B = S.board; B.k = Math.max(0, Math.min((S.ex.steps || []).length - 1, k)); B.reveal = 1; B.playing = false; boardPanel.dirty = true; }
async function boardPlay() {
  const B = S.board, run = ++boardRun, steps = S.ex.steps || []; B.playing = true; boardPanel.dirty = true;
  for (let k = B.reveal >= 1 && B.k < steps.length - 1 && B.k > 0 ? B.k + 1 : B.k; k < steps.length; k++) {
    if (run !== boardRun) return;
    B.k = k; B.reveal = 0; boardPanel.dirty = true;
    const t0 = performance.now(); let dur = 4;
    const anim = () => { if (run !== boardRun) return; B.reveal = Math.min(1, (performance.now() - t0) / 1000 / dur); boardPanel.dirty = true; if (B.reveal < 1) requestAnimationFrame(anim); };
    requestAnimationFrame(anim);
    await AI.speak(`Step ${k + 1}. ${steps[k].do}. ${steps[k].why}`, (d) => { if (d && isFinite(d)) dur = Math.max(1.5, d * 0.9); });
    B.reveal = 1; boardPanel.dirty = true;
    if (run !== boardRun) return;
    await sleep(500);
  }
  if (run !== boardRun) return;
  const e = S.ex; if (e.idea || e.check?.question) await AI.speak(`${e.idea || ''} ${e.check?.question ? 'Your turn. ' + e.check.question : ''}`);
  if (run === boardRun) { B.playing = false; boardPanel.dirty = true; }
}
async function askWhy(k, question) {
  boardPause(); const B = S.board; B.k = k; B.busy = question ? `"${question}"…` : `Why step ${k + 1}?…`; boardPanel.dirty = true;
  try {
    const r = await AI.whyStep(S.exItem?.question || S.ex.title, S.ex.steps, k, question);
    B.notes[k] = r.board; B.busy = ''; boardPanel.dirty = true;
    await AI.speak(r.say);
  } catch (e) { B.busy = e.message; }
  boardPanel.dirty = true;
}

/* ---------------- render loop ---------------- */
const input = new Input(renderer, scene, camera, panels);
input.hands.forEach((h) => h.addEventListener('connected', (e) => { h.userData.handedness = e.data.handedness; }));
input.grabbables = () => [visual];
async function autopilot() { // sitting down: today's plan + the first worksheet, ready
  if (!GC.signedIn()) return;
  try {
    await ensurePlan(); side(planPanel); if (!planPanel.visible) side(planPanel);
    const today = (S.plan?.days || []).find((d) => d.date === DAY(new Date()));
    const first = today?.tasks?.map((t) => S.gc.list.find((i) => i.id === t.id)).find((i) => i && !i.done);
    if (first) { S.status = `Today first: ${first.title}`; openWorksheet(first); }
  } catch (e) { S.status = '!' + e.message; }
  dirtyAll();
}
let laidOut = false;
renderer.setAnimationLoop((t, frame) => {
  if (renderer.xr.isPresenting && frame) {
    lastPose = frame.getViewerPose(renderer.xr.getReferenceSpace()) || lastPose;
    if (lastPose && !laidOut) { layout(true); laidOut = true; autopilot(); }
  }
  for (const p of panels) p.tick(t);
  // panels that measured their content grow or shrink (canvas px -> metres)
  for (const p of panels) if (p.wantH) { const m = Math.min(1.0, Math.max(p.minH || 0.2, p.wantH / 1600)); if (Math.abs(m - p.hM) > 0.02) p.resize(m); p.wantH = 0; }
  if (visual) {
    const k = Math.min(1, (t - visual.userData.t0) / 400); visual.scale.setScalar(0.9 + 0.1 * k);
    if (visual.userData.spin) visual.userData.spin.rotation.z = t * 0.00025;
  }
  if (renderer.xr.isPresenting) input.update(t);
  renderer.render(scene, camera);
});
renderer.xr.addEventListener('sessionend', () => { laidOut = false; if (S.live.on) toggleWatch(); AI.stopSpeaking(); document.body.classList.remove('in-xr'); refreshLobby(); });

/* ---------------- lobby (2D page) ---------------- */
async function enterAR() {
  if (!AI.getKey()) return say('Pair the AI first (step 1).');
  try { if (!stream) await startCamera(localStorage.getItem('hw.cam') || undefined); }
  catch (e) { return say('Camera blocked: allow camera access for this site, then try again.'); }
  const session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] }).catch((e) => { say('Could not start AR: ' + e.message); return null; });
  if (!session) return;
  renderer.xr.setReferenceSpaceType('local-floor');
  await renderer.xr.setSession(session);
  document.body.classList.add('in-xr');
}
function say(t) { $('#msg').textContent = t; }
function refreshLobby() {
  const pend = JSON.parse(localStorage.getItem('hw.pending') || '[]'), box = $('#pending');
  box.hidden = !pend.length;
  box.querySelector('ul').innerHTML = pend.map((x, i) => `<li><a href="${x.link}" target="_blank" rel="noopener">${x.title.replace(/</g, '&lt;')}</a> <span style="color:var(--dim)">· ${x.course.replace(/</g, '&lt;')}</span> <button data-i="${i}" class="done">Done</button></li>`).join('');
  box.querySelectorAll('.done').forEach((b) => b.onclick = () => { pend.splice(+b.dataset.i, 1); localStorage.setItem('hw.pending', JSON.stringify(pend)); refreshLobby(); });
  $('#s-ai').dataset.ok = !!AI.getKey(); $('#s-gc').dataset.ok = GC.signedIn();
  $('#gc-id').value = GC.getClientId(); $('#gc-in').textContent = GC.signedIn() ? 'Signed in ✓ (lasts about an hour)' : 'Sign in to Classroom';
}
function applyPair(text) {
  const m = /^QHW1:(.+)$/s.exec(text.trim()); let j = null;
  try { j = m ? JSON.parse(m[1]) : null; } catch {}
  if (j?.g) AI.setKey(j.g); else if (/^gsk_/.test(text.trim())) AI.setKey(text.trim()); else return false;
  if (j?.c) GC.setClientId(j.c);
  refreshLobby(); return true;
}
async function scanPair() {
  say('Point the headset at the pairing QR code on your PC screen…');
  try { await startCamera(localStorage.getItem('hw.cam') || undefined); } catch { return say('Camera blocked: allow camera access, then try again.'); }
  const { default: jsQR } = await import('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/+esm');
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true }), pv = $('#pv');
  pv.srcObject = stream; pv.play().catch(() => {}); pv.hidden = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    await sleep(250); if (!video.videoWidth) continue;
    c.width = video.videoWidth; c.height = video.videoHeight; ctx.drawImage(video, 0, 0);
    const code = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    if (code && applyPair(code.data)) {
      pv.hidden = true; say('Checking the key…');
      return say(await AI.ping() ? 'Paired ✓ The AI is ready.' : 'Paired, but Groq refused the key. Make a new QR.');
    }
  }
  pv.hidden = true; say('No QR code found. Try again, closer to the screen.');
}
async function listCams() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'), sel = $('#cam');
    sel.innerHTML = devs.map((d, i) => `<option value="${d.deviceId}">${d.label || 'Camera ' + (i + 1)}</option>`).join('');
    sel.value = localStorage.getItem('hw.cam') || '';
  } catch {}
}

$('#enter').onclick = enterAR;
$('#pair').onclick = scanPair;
$('#paste-go').onclick = async () => { if (!applyPair($('#paste').value)) return say('That doesn\'t look like a pairing code or a Groq key (gsk_…).'); $('#paste').value = ''; say(await AI.ping() ? 'Paired ✓ The AI is ready.' : 'Groq refused that key.'); };
$('#gc-save').onclick = () => { GC.setClientId($('#gc-id').value); say('Client ID saved.'); refreshLobby(); };
$('#gc-in').onclick = async () => { try { await GC.signIn(); say('Classroom connected ✓'); } catch (e) { say(e.message); } refreshLobby(); };
$('#cam').onchange = async (e) => { await startCamera(e.target.value).catch(() => say('That camera would not open.')); };
$('#camtest').onclick = async () => { try { await startCamera($('#cam').value || undefined); await listCams(); const pv = $('#pv'); pv.srcObject = stream; pv.hidden = false; pv.play(); say('This is what Check page will see.'); } catch (e) { say('Camera blocked: ' + e.message); } };

(async () => {
  refreshLobby(); listCams();
  if (location.hash.startsWith('#pair=')) { applyPair(decodeURIComponent(location.hash.slice(6))); history.replaceState(null, '', location.pathname + location.search); }
  const ok = navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  if (!ok) { $('#enter').disabled = true; $('#enter').textContent = 'Open this page in the Quest browser'; }
  if (params.has('emulate')) window.__hw = { input, S, panels, visHolder, layout, onCheck, openExplain, dirtyAll, AI, scene, camera, renderer, toggleWatch, makeModel, openBoard, startQuiz, logMistake, mistakes, weakSpots, side, makePlan, startHandIn, buildVisual, get visual() { return visual; }, set visual(v) { visual = v; } };
})();
