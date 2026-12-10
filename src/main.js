import * as THREE from 'three';
import { Panel, Input, C, font, para, rrect, wrap } from './ui.js';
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
};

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
async function fakeCam() { // test mode: a photo of a homework page as the camera
  const img = await loadImg('test/page.jpg'), c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d'); setInterval(() => ctx.drawImage(img, 0, 0), 200); ctx.drawImage(img, 0, 0);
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
const dock = mk({ w: 0.6, h: 0.145, render(ctx, p) {
  const W = p.W, by = 64, bh = 104, gap = 16, n = 5, bw = (W - 64 - gap * (n - 1)) / n;
  const busy = !!S.checking;
  p.button('check', 32, by, bw, bh, busy ? 'Checking…' : 'Check page', onCheck, { kind: 'primary', disabled: busy });
  p.button('ask', 32 + (bw + gap), by, bw, bh, S.recording ? 'Stop & send' : S.askBusy ? 'Thinking…' : 'Ask', onAsk, { kind: S.recording ? 'danger' : 'normal', disabled: !!S.askBusy });
  p.button('key', 32 + (bw + gap) * 2, by, bw, bh, keyPanel.visible ? 'Hide key' : 'Key', () => toggle(keyPanel));
  p.button('gc', 32 + (bw + gap) * 3, by, bw, bh, gcPanel.visible ? 'Hide class' : 'Classroom', () => { toggle(gcPanel); if (gcPanel.visible && !S.gc.list.length) loadGc(); });
  p.button('re', 32 + (bw + gap) * 4, by, bw, bh, 'Recenter', () => layout(true));
  ctx.font = font(24, 500); ctx.fillStyle = S.status.startsWith('!') ? C.coral : C.dim; ctx.textBaseline = 'top';
  const st = S.status.replace(/^!/, '') || (S.key.text ? `Key loaded: ${S.key.name || 'answer key'}` : 'No key yet: I\'ll solve the questions myself to mark them.');
  ctx.fillText(wrap(ctx, st, W - 72)[0], 36, 186);
} });

/* ---------- check panel ---------- */
const checkPanel = mk({ w: 0.62, h: 0.42, title: 'Your page', render(ctx, p) {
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
const exPanel = mk({ w: 0.66, h: 0.7, title: 'Explain', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80; let y = 96;
  if (S.exBusy) { para(ctx, S.exBusy, x, y, maxW, 34, C.amber, 1.3, 600); return; }
  if (S.exErr) { y = para(ctx, S.exErr, x, y, maxW, 30, C.coral); p.button('x', x, y + 10, 200, 80, 'Close', closeExplain); return; }
  const e = S.ex; if (!e) return;
  y = para(ctx, e.title || 'Let\'s work through it', x, y, maxW - 180, 38, C.text, 1.2, 700);
  p.button('close', W - 40 - 160, 88, 160, 68, 'Close', closeExplain);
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
  p.wantH = Math.max(0.5, (y + 150) / 1600);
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
  place(gcPanel, 64, 0.78, 0.02, head, yaw);
  place(exPanel, -8, 0.78, 0.08, head, yaw);
  if (force) panels.forEach((p) => { p.t0 = performance.now(); p.dirty = true; });
}
function toggle(p) { p.show(!p.visible); dock.dirty = true; }
[keyPanel, gcPanel, exPanel].forEach((p) => p.show(false));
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
function closeExplain() { exPanel.show(false); checkPanel.show(true); clearVisual(); S.ex = null; S.exFor = null; dirtyAll(); }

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

/* ---------------- render loop ---------------- */
const input = new Input(renderer, scene, camera, panels);
input.hands.forEach((h) => h.addEventListener('connected', (e) => { h.userData.handedness = e.data.handedness; }));
let laidOut = false;
renderer.setAnimationLoop((t, frame) => {
  if (renderer.xr.isPresenting && frame) {
    lastPose = frame.getViewerPose(renderer.xr.getReferenceSpace()) || lastPose;
    if (lastPose && !laidOut) { layout(true); laidOut = true; }
  }
  for (const p of panels) p.tick(t);
  // panels that measured their content grow or shrink (canvas px -> metres)
  for (const p of [checkPanel]) if (p.wantH) { const m = Math.min(1.0, Math.max(0.2, p.wantH / 1600)); if (Math.abs(m - p.hM) > 0.02) p.resize(m); p.wantH = 0; }
  if (exPanel.wantH) { const m = Math.min(1.0, Math.max(0.5, exPanel.wantH)); if (Math.abs(m - exPanel.hM) > 0.02) exPanel.resize(m); exPanel.wantH = 0; }
  if (visual) {
    const k = Math.min(1, (t - visual.userData.t0) / 400); visual.scale.setScalar(0.9 + 0.1 * k);
    if (visual.userData.spin) visual.userData.spin.rotation.z = t * 0.00025;
  }
  if (renderer.xr.isPresenting) input.update(t);
  renderer.render(scene, camera);
});
renderer.xr.addEventListener('sessionend', () => { laidOut = false; document.body.classList.remove('in-xr'); refreshLobby(); });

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
  if (params.has('emulate')) window.__hw = { S, panels, visHolder, layout, onCheck, openExplain, dirtyAll, AI, scene, camera, renderer };
})();
