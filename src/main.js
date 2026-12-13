import * as THREE from 'three';
import { Panel, Input, C, font, para, rrect, wrap, click, THEME_STATE, setTheme } from './ui.js';
import * as AI from './ai.js';
import * as GC from './classroom.js';
import { buildVisual } from './viz.js';
import * as V from './vision.js';
import { Tracker } from './tracker.js';
import { initCore } from './core.js';
import { parse as parseVoice } from './voice.js';
import { ZipGesture } from './gesture.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const S = { // app state
  photo: null, photoImg: null, items: [], results: [], checking: '', checkErr: '', count: 0,
  key: { text: localStorage.getItem('hw.keyText') || '', pages: [], page: 0, name: localStorage.getItem('hw.keyName') || '', busy: '' },
  gc: { list: [], open: null, busy: '', err: '', page: 0, lesson: null },
  ex: null, exStep: 0, exBusy: '', exErr: '', exFor: null, reply: '', replyBusy: false,
  rec: null, recording: false, askBusy: '', status: '',
  live: { on: false, problem: '', lines: [], bad: -1, hint: '', done: false, praise: '', busy: false, err: '', sig: '' },
  model: { busy: '', err: '', spec: null },
  plan: JSON.parse(localStorage.getItem('hw.plan') || 'null'), planBusy: '', planErr: '',
  work: { item: null, pages: [], page: 0, busy: '', name: '' },
  hand: null,
  prac: { quiz: null, i: 0, busy: '', result: null, score: 0, showAns: false, err: '' },
  board: { on: false, k: 0, reveal: 1, playing: false, notes: {}, busy: '' },
  stats: { t0: 0, checks: 0, right: 0, wrong: 0, topics: {} }, pointAt: null, pageBoxes: [],
  gaze: false, // eye-tracking scrapped 2026-12-12 ("it does not understand that") — kept as a dead flag so old localStorage is harmless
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
  else stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1728 }, height: { ideal: 1728 } } : { width: { ideal: 1728 }, height: { ideal: 1728 } }, audio: false });
  video.srcObject = stream; await video.play().catch(() => {});
  localStorage.setItem('hw.cam', stream.getVideoTracks()[0]?.getSettings().deviceId || '');
  return stream;
}
/* HD room view: the passthrough cameras' own feed, opened at launch (same window as mic/cam) because
   getUserMedia hangs once the immersive session is up. Outward-facing pair = stereo passthrough. */
let hdPre = null;
function openHdStreams() {
  hdPre ||= (async () => {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const out = devs.filter((d) => /back|outward/i.test(d.label));
      const pick = (out.length >= 2 ? out : devs).slice(0, 2);
      const eyes = [];
      for (const d of pick) {
        // getUserMedia can PEND (not reject) while a previous session still holds the camera
        // (reload mid-session, fast relaunch) — race a timeout and retry so HD self-heals.
        const grab = () => Promise.race([
          navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: d.deviceId }, width: { ideal: 1728 }, height: { ideal: 1728 } }, audio: false }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('cam-timeout')), 6000)),
        ]).catch(() => null);
        let st = await grab();
        for (let a = 0; !st && a < 2; a++) { await new Promise((r) => setTimeout(r, 2500)); st = await grab(); }
        if (!st) continue;
        const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: st });
        v.play().catch(() => {});
        eyes.push({ v, st });
      }
      window.__hdDbg = () => ({ labels: devs.map((d) => d.label), picked: pick.map((d) => d.label), sizes: eyes.map((e) => e.v.videoWidth + 'x' + e.v.videoHeight), vids: eyes.map((e) => e.v), meshes: () => hd.eyes.map((e) => ({ vis: e.mesh.visible, layers: e.mesh.layers.mask, pos: e.mesh.position.toArray().map((n) => +n.toFixed(2)) })), st: () => ({ on: hd.on, ticks: hd.ticks | 0, poses: hd.poses.length, lp: !!lastPose, vpos: lastPose ? [lastPose.transform.position.x, lastPose.transform.position.y, lastPose.transform.position.z].map((n) => +n.toFixed(2)) : null, vt: hd.eyes.map((e) => e.v.currentTime) }) });
      return eyes;
    } catch { return []; }
  })();
  return hdPre;
}
window.__hwDbg = () => ({ camOk: !!window.__camOk, micOk: !!window.__micOk, camErr: window.__camErr || null, micErr: window.__micErr || null, hasStream: !!stream, videoW: video.videoWidth, videoReady: video.readyState, camSaved: localStorage.getItem('hw.cam') || '', dockN: dock ? dock.group.getWorldDirection(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)) : null, dockP: dock ? dock.group.position.toArray().map((v) => +v.toFixed(3)) : null, camP: camera.position.toArray().map((v) => +v.toFixed(3)), camQ: camera.quaternion.toArray().map((v) => +v.toFixed(3)) });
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
renderer.xr.enabled = true; renderer.xr.setFoveation(0.3); // no extra framebuffer scale: on top of the adb texture size it made the frame too big and the headset showed black
renderer.setClearColor(0x000000, 0);
document.body.appendChild(renderer.domElement); renderer.domElement.id = 'gl';
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.01, 50);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const panels = [];
const UI_SCALE = 0.85, UI_DIST = 1.18; // item 4: panels were oversized/too close in the headset — tune these two numbers to taste
const mk = (o) => { const p = new Panel(o); p.group.scale.setScalar(UI_SCALE); panels.push(p); scene.add(p.group); return p; };

/* ---------- dock ---------- */
/* ---------------- settings: his voice, the look, output on/off ---------------- */
const settingsPanel = mk({ w: 0.52, h: 0.38, minH: 0.34, title: 'Settings', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80; let y = 96;
  const head = (t) => { ctx.font = font(24, 600); ctx.fillStyle = C.dim; ctx.fillText(t, x, y); y += 40; };
  head('VOICE');
  const bw = (maxW - 24) / 3;
  AI.VOICES.forEach((v, i) => p.button('v-' + v, x + (i % 3) * (bw + 12), y + Math.floor(i / 3) * 76, bw, 64, v[0].toUpperCase() + v.slice(1),
    () => { AI.setVoice(v); AI.speak('This is my voice now.'); dirtyAll(); }, { px: 24, kind: AI.getVoice() === v ? 'primary' : 'normal' }));
  y += 76 * 2 + 24;
  head('LOOK');
  const tw = (maxW - 48) / 6;
  ['liquid', 'holo', 'hud', 'aurora', 'notes', 'classic'].forEach((t, i) => p.button('t-' + t, x + i * (tw + 12), y, tw, 64, t[0].toUpperCase() + t.slice(1),
    () => { setTheme(t); dirtyAll(); }, { px: 19, kind: THEME_STATE.name === t ? 'primary' : 'normal' }));
  y += 64 + 24;
  p.button('tts', x, y, maxW, 72, AI.getTts() ? 'Voice output: on' : 'Voice output: off', () => { AI.setTts(!AI.getTts()); dirtyAll(); }, { px: 24 });
  p.button('pc', x, y + 84, maxW, 72, AI.pc.up ? 'PC AI: online — models run on your PC' : 'PC AI: offline — cloud fallback', () => { AI.probePC().then(() => dirtyAll()); }, { px: 24 });
} });

const dock = mk({ w: 0.66, h: 0.24, render(ctx, p) {
  const W = p.W, gap = 14, x0 = 30;
  const row = (y, h, items) => { const bw = (W - x0 * 2 - gap * (items.length - 1)) / items.length; items.forEach(([id, label, fn, opt], i) => p.button(id, x0 + i * (bw + gap), y, bw, h, label, fn, opt)); };
  const busy = !!S.checking;
  row(58, 108, [
    ['check', busy ? 'Checking…' : 'Check page', onCheck, { kind: 'primary', disabled: busy }],
    ['next', S.core?.q.busy ? 'Writing…' : 'Next step', () => core.nextStep(false), { disabled: !!S.core?.q.busy }],
    ['ask', S.recording ? 'Stop & send' : S.askBusy ? 'Thinking…' : 'Ask', onAsk, { kind: S.recording ? 'danger' : 'normal', disabled: !!S.askBusy }],
    ['model', S.model.busy ? 'Building…' : '3D model', makeModel, { disabled: !!S.model.busy }],
    ['clear', clear?.g.visible ? 'Hide clear view' : 'Clear view', () => toggleClear(), {}],
  ]);
  row(180, 84, [
    ['notes', 'Her notes', () => toggle(core.panels.notesPanel), { px: 26 }],
    ['watch', S.live.on ? 'Hide watch' : 'Watch', toggleWatch, { px: 26 }],
    ['plan', 'Week plan', () => side(planPanel), { px: 26 }],
    ['gc', 'Classroom', () => { side(gcPanel); if (gcPanel.visible && !S.gc.list.length) loadGc(); }, { px: 26 }],
    ['prac', 'Practice', () => side(practicePanel), { px: 26 }],
    ['hd', hd.on ? 'HD off' : 'HD view', () => toggleHD(), { px: 26, kind: hd.on ? 'primary' : 'normal' }],
    ['re', 'Recenter', () => layout(true), { px: 26 }],
    ['set', 'Settings', () => toggle(settingsPanel), { px: 26 }],
  ]);
  ctx.font = font(24, 500); ctx.textBaseline = 'top';
  const K = S.core, vs = K ? { ready: 'Listening', hearing: 'Hearing you…', thinking: 'Got it…', muted: 'Voice muted', off: '' }[K.voiceState] : '';
  const heard = K?.heard && performance.now() - (K.heardAt || 0) < 6000 ? ` · "${K.heard}"` : S.pointAt ? ' · pointing at a line — say "explain this"' : ''; // what he said is shown either way: chatter is a conversation now
  const raw = K?.voiceErr ? '!' + K.voiceErr : S.status;
  const rawX = raw || (K?.explain?.active ? (K.explain.waiting ? `Explaining out loud — round ${Math.min(K.explain.round + 1, K.explain.max)} of ${K.explain.max} — say it aloud` : 'Judging your explanation…') : '');
  const st = rawX.replace(/^!/, '') || (vs ? vs + heard : '') || (S.key.text ? `Key loaded: ${S.key.name || 'answer key'}` : 'No key yet: I\'ll solve the questions myself to mark them.');
  const last = AI.metrics[AI.metrics.length - 1];
  const sp = last ? `${last.name}: first word ${last.ttft} ms` : '';
  ctx.font = font(22, 600); const spW = sp ? ctx.measureText(sp).width : 0;
  ctx.font = font(24, 500); ctx.fillStyle = raw.startsWith('!') ? C.coral : C.dim;
  ctx.fillText(wrap(ctx, st, W - 90 - spW)[0], 36, 282);
  if (sp) { ctx.font = font(22, 600); ctx.fillStyle = last.ttft <= 1000 ? C.sage : C.amber; ctx.textAlign = 'right'; ctx.fillText(sp, W - 36, 283); ctx.textAlign = 'left'; }
} });

const reportPanel = mk({ w: 0.5, h: 0.3, minH: 0.26, title: 'Session report', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80; let y = 96;
  const st = S.stats, mins = st.t0 ? Math.round((Date.now() - st.t0) / 60000) : 0;
  const acc = st.checks ? Math.round((st.right / st.checks) * 100) : 0;
  const line = (t, big) => { ctx.font = font(big ? 32 : 27, big ? 600 : 500); ctx.fillStyle = big ? C.text : C.dim; ctx.textBaseline = 'top'; ctx.fillText(t, x, y); y += big ? 44 : 38; };
  line(st.t0 ? `Time on task: ${mins >= 60 ? Math.floor(mins / 60) + ' h ' : ''}${mins % 60} min` : 'No session yet', true);
  line(`Questions checked: ${st.checks}   correct: ${st.right}   wrong: ${st.wrong}`);
  line(`Accuracy so far: ${st.checks ? acc + '%' : '—'}`);
  const top = Object.entries(st.topics).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const unfixed = mistakes.filter((m) => !m.fixed).length;
  line(top.length ? 'Weak spots: ' + top.map(([k, n]) => `${k} ×${n}`).join(', ') : 'Weak spots: none logged yet');
  line(`Mistakes logged: ${mistakes.length} (${unfixed} still open)`);
  y = para(ctx, top.length ? `Next drill: say "quiz me" — I will drill ${top[0][0]} first` : 'Next: keep checking questions as you go', x, y, maxW, 27, C.text, 1.25, 600);
  p.button('rep-copy', x, y + 14, (W - 96) / 2, 80, 'Copy report', () => {
    const md = [`Homework session ${new Date(st.t0 || Date.now()).toLocaleString()}`, `Time: ${mins} min`, `Checked ${st.checks}, correct ${st.right}, wrong ${st.wrong} (${acc}%)`, top.length ? 'Weak: ' + top.map(([k, n]) => k + ' x' + n).join(', ') : 'Weak: none', ...(st.expl ? ['Explain-outs: ' + st.expl.solid + ' solid, ' + st.expl.hole + ' holes'] : [])].join('\n');
    navigator.clipboard?.writeText(md).then(() => say('Report copied.'), () => say('Could not copy.')); dirtyAll();
  }, { px: 24 });
  p.button('rep-close', x + (W - 96) / 2 + 16, y + 14, (W - 96) / 2, 80, 'Close', () => reportPanel.show(false), { px: 24 });
} });

/* ---------- check panel ---------- */
const lineColor = (k) => { if (!k) return null; if (k.reading) return C.amber; if (tracker?.results.some((r) => r.line === k && !r.correct)) return C.coral; return k.text ? C.teal : null; };
const checkPanel = mk({ w: 0.62, h: 0.42, minH: 0.2, title: 'Your page', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80; let y = 100; const T = tracker;
  p.shimmerRect = null;
  if (S.snap) { // the photo appears the instant you press Check, with every line the headset found outlined
    const sc = S.snap.canvas, k = Math.min(maxW / sc.width, 540 / sc.height), dw = sc.width * k, dh = sc.height * k, ox = x + (maxW - dw) / 2;
    ctx.save(); rrect(ctx, ox, y, dw, dh, 18); ctx.clip(); ctx.drawImage(sc, ox, y, dw, dh);
    for (const l of S.snapLines) {
      const col = lineColor(l.known); if (!col) continue;
      const bx = ox + l.X * S.snap.k * k, by = y + l.Y * S.snap.k * k, bw = l.Wd * S.snap.k * k, bh = l.Hd * S.snap.k * k;
      if (col === C.coral) { ctx.fillStyle = 'rgba(255,90,78,0.22)'; ctx.fillRect(bx, by, bw, bh); }
      ctx.strokeStyle = col; ctx.lineWidth = col === C.teal ? 2 : 4; if (col === C.amber) ctx.setLineDash([10, 8]);
      ctx.strokeRect(bx, by, bw, bh); ctx.setLineDash([]);
    }
    ctx.restore(); p.shimmerRect = (T?.reading || T?.checking) ? { x: ox, y, w: dw, h: dh } : null; y += dh + 20;
  }
  if (S.checkErr) { y = para(ctx, S.checkErr, x, y, maxW, 30, C.coral); p.button('retry', x, y + 10, 260, 84, 'Try again', onCheck, { kind: 'primary' }); p.wantH = y + 134; return; }
  const res = S.results, wrong = res.filter((r) => !r.correct && r.finished !== false || r.badLine >= 0), right = res.filter((r) => r.correct).length;
  const phase = T?.reading ? `Reading ${S.newLines || ''} new line${S.newLines === 1 ? '' : 's'}…` : T?.checking ? 'Checking each step…' : '';
  if (!res.length) {
    p.wantH = para(ctx, phase || (S.snap ? 'I can\'t see written answers yet. Move the page closer or add light.' : 'Press "Check page", then look at your homework. I outline each line straight away, then point out only the wrong ones.'), x, y, maxW, 32, phase ? C.amber : C.text, 1.3, phase ? 600 : 500) + 40;
    return;
  }
  ctx.font = font(34, 700); ctx.textBaseline = 'top'; ctx.fillStyle = wrong.length ? C.coral : C.sage;
  ctx.fillText(wrong.length ? `${wrong.length} to fix` : 'All correct so far', x, y);
  if (right) { ctx.fillStyle = C.sage; ctx.font = font(28, 500); ctx.fillText(`✓ ${right} correct`, x + (wrong.length ? 220 : 330), y + 4); }
  ctx.fillStyle = phase ? C.amber : C.dim; ctx.textAlign = 'right'; ctx.fillText(phase || (S.key.text ? 'marked with the key' : 'marked without a key'), W - 40, y + 4); ctx.textAlign = 'left';
  y += 58;
  for (const r of wrong.slice((S.wrongPage || 0) * 3, (S.wrongPage || 0) * 3 + 3)) {
    const rowY = y;
    ctx.font = font(30, 700); ctx.fillStyle = C.coral; ctx.fillText(`${r.n}`, x, y);
    let yy = para(ctx, r.badLine >= 0 && r.line ? `Line: ${r.line.text}` : `You wrote ${r.answer || '?'}`, x + 90, y, maxW - 330, 30, C.text, 1.25, 600);
    yy = para(ctx, r.hint || '', x + 90, yy + 2, maxW - 330, 26, C.dim, 1.25);
    p.button('ex' + r.n, W - 40 - 220, rowY, 220, 76, S.exFor === r.n && S.exBusy ? 'Loading…' : 'Explain', () => openExplain(r, problemOf(r)));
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
/** The problem a result belongs to, as {question, answer} for Explain. */
function problemOf(r) {
  const all = r.lines || [], starts = (S.results || []).filter((x) => x.from >= 0 && x.lines === all).map((x) => x.from).sort((a, b) => a - b), from = Math.max(0, r.from);
  const ls = all.slice(from, starts.find((f) => f > from) ?? all.length).map((k) => k.text);
  return { question: ls[0] || '', answer: r.answer, work: ls.slice(1).join('  →  ') };
}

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
  if (S.key.busy) { para(ctx, S.key.busy, x, p.H - 128, maxW, 28, C.amber, 1.2, 600); p.shimmerRect = { x: 20, y: 140, w: W - 40, h: p.H - 170 }; return; }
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
  if (S.gc.busy && !S.gc.list.length) { para(ctx, S.gc.busy, x, y, maxW, 32, C.amber, 1.3, 600); p.shimmerRect = { x: 20, y: 84, w: W - 40, h: 120 }; return; }
  if (S.gc.err) { y = para(ctx, S.gc.err, x, y, maxW, 30, C.coral); p.button('rl', x, y + 12, 240, 80, 'Retry', loadGc, { kind: 'primary' }); return; }
  const L = S.gc.lesson;
  if (L) {
    p.button('lback', x, y - 8, 170, 70, '‹ Back', () => { S.gc.lesson = null; gcPanel.dirty = true; });
    y += 80;
    y = para(ctx, L.unit, x, y, maxW, 34, C.text, 1.25, 700);
    ctx.font = font(26, 500); ctx.fillStyle = C.dim; ctx.textBaseline = 'top';
    ctx.fillText(`${L.sources.length} thing${L.sources.length === 1 ? '' : 's'} your teacher posted about this unit`, x, y + 6); y += 52;
    if (L.busy) { para(ctx, L.busy, x, y, maxW, 30, C.amber, 1.3, 600); p.shimmerRect = { x: 20, y: 84, w: W - 40, h: 120 }; return; }
    const all = [];
    for (const ln of L.text.split('\n')) all.push(...wrap(ctx, ln, maxW).map((s, i) => (i ? '   ' + s : s)));
    const per = 13, pages = Math.max(1, Math.ceil(all.length / per)), pg = Math.min(L.page, pages - 1);
    ctx.font = font(27, 500); ctx.fillStyle = C.text;
    all.slice(pg * per, pg * per + per).forEach((s, i) => ctx.fillText(s, x, y + i * 38));
    const by = p.H - 100;
    p.button('lprev', x, by, 130, 80, '‹', () => { L.page = (pg + pages - 1) % pages; gcPanel.dirty = true; }, { px: 26 });
    ctx.font = font(26, 600); ctx.fillStyle = C.dim; ctx.textAlign = 'center'; ctx.fillText(`${pg + 1}/${pages}`, x + 205, by + 26); ctx.textAlign = 'left';
    p.button('lnext', x + 240, by, 130, 80, '›', () => { L.page = (pg + 1) % pages; gcPanel.dirty = true; }, { px: 26 });
    p.button('lteach', W - 36 - 320, by, 320, 80, 'Teach me this', () => teachFromLesson(), { kind: 'primary', px: 26 });
    return;
  }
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
  if (S.exBusy) { p.shimmerRect = { x: 24, y: 84, w: W - 48, h: 150 }; para(ctx, S.exBusy, x, y, maxW, 34, C.amber, 1.3, 600); return; }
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
    const more = S.exStreaming && k >= steps.length - 1;
    p.button('nx', W - 40 - 260, by, 260, 84, more ? 'Writing…' : k === steps.length - 1 ? 'Finish ›' : 'Next ›', () => { S.exStep = k + 1; exPanel.dirty = true; }, { kind: 'primary', disabled: more });
  } else {
    p.button('again', x, by, 250, 84, 'From the top', () => { S.exStep = 0; S.reply = ''; exPanel.dirty = true; });
    p.button('diff', x + 266, by, 290, 84, 'Explain differently', () => openExplain(S.exResult, S.exItem, 'different'));
    if (e.check?.question) p.button('rep', W - 40 - 270, by, 270, 84, S.recording ? 'Stop & send' : S.replyBusy ? 'Checking…' : 'Answer by voice', onAsk, { kind: S.recording ? 'danger' : 'primary', disabled: S.replyBusy });
  }
  p.wantH = y + 150;
} });

/* ---------- live watch panel (reads the background tracker; nothing waits here) ---------- */
const livePanel = mk({ w: 0.6, h: 0.4, minH: 0.3, title: 'Watching your pencil', render(ctx, p) {
  const W = p.W, x = 40, maxW = W - 80, T = tracker; let y = 96;
  const res = (T?.results || []).filter((r) => r.from >= 0).sort((a, b) => b.from - a.from), r = res[0];
  ctx.beginPath(); ctx.arc(W - 64, 64, 11, 0, 7); ctx.fillStyle = T?.reading || T?.checking ? C.amber : T?.steady ? C.teal : C.dim; ctx.fill();
  ctx.font = font(22, 600); ctx.fillStyle = C.dim; ctx.textAlign = 'right'; ctx.fillText(T?.reading ? 'reading' : T?.checking ? 'checking' : T?.steady ? 'watching' : 'hold steady', W - 88, 52); ctx.textAlign = 'left';
  if (T?.error) y = para(ctx, T.error, x, y, maxW, 26, C.coral) + 8;
  if (!r) {
    const lines = T?.pageLines() || [];
    y = para(ctx, lines.length ? `Following ${lines.length} line${lines.length > 1 ? 's' : ''} on your page. Keep writing: when a line goes wrong it shows up here with a hint, not the answer.` : 'Start writing. Each line you finish is read as soon as your pen moves on, and checked straight away.', x, y, maxW, 30, C.text) + 20;
  } else {
    const ls = r.lines.slice(r.from, r.to + 1);
    y = para(ctx, `${r.n}  ${ls[0]?.text || ''}`, x, y, maxW, 32, C.text, 1.25, 700) + 14;
    ls.slice(1).forEach((k, j) => {
      const i = j + 1 + r.from, bad = i === r.badLine, after = r.badLine >= 0 && i > r.badLine;
      ctx.font = font(32, 600); const wl = wrap(ctx, k.reading ? 'reading…' : k.text, maxW - 120), h = wl.length * 42 + 20;
      if (bad) { rrect(ctx, x, y, maxW, h, 16); ctx.fillStyle = 'rgba(255,90,78,0.16)'; ctx.fill(); ctx.strokeStyle = C.coral; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.font = font(26, 700); ctx.fillStyle = bad ? C.coral : after || k.reading ? C.dim : C.teal; ctx.fillText(bad ? '!' : after || k.reading ? '·' : '✓', x + 22, y + 14);
      para(ctx, k.reading ? 'reading…' : k.text, x + 70, y + 10, maxW - 120, 32, after || k.reading ? C.dim : C.text, 1.3, 600);
      y += h + 8;
      if (bad && r.hint) { ctx.font = font(24, 700); ctx.fillStyle = C.coral; ctx.fillText('RE-CHECK THIS LINE', x + 70, y); y = para(ctx, r.hint, x + 70, y + 32, maxW - 90, 28, C.text, 1.3) + 14; }
    });
    if (r.correct && r.finished) { ctx.font = font(32, 700); ctx.fillStyle = C.sage; ctx.fillText('✓ Correct, nice work', x, y + 6); y += 60; }
  }
  p.button('lstop', x, y + 10, 220, 80, 'Hide', toggleWatch);
  if (r && r.badLine >= 0) p.button('lex', x + 236, y + 10, 300, 80, 'Teach me this', () => openExplain(r, problemOf(r)));
  p.wantH = y + 130;
} });

/* ---------- 3D model info ---------- */
const modelPanel = mk({ w: 0.46, h: 0.3, minH: 0.2, title: '3D model', render(ctx, p) {
  const W = p.W, x = 36, maxW = W - 72, M = S.model; let y = 96;
  if (M.busy) { p.wantH = para(ctx, M.busy, x, y, maxW, 30, M.busy.startsWith('I see') ? C.text : C.amber, 1.3, 600) + 40; p.shimmerRect = { x: 20, y: 84, w: W - 40, h: p.wantH - 100 }; return; }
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
  if (S.planBusy && !S.plan) { p.wantH = para(ctx, S.planBusy, x, y, maxW, 32, C.amber, 1.3, 600) + 40; p.shimmerRect = { x: 20, y: 84, w: W - 40, h: p.wantH - 100 }; return; }
  if (S.planBusy) p.shimmerRect = { x: 20, y: 84, w: W - 40, h: 60 };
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
  if (Wk.busy) { para(ctx, Wk.busy, x, y, maxW, 28, C.amber, 1.3, 600); p.shimmerRect = { x: 20, y: 84, w: W - 40, h: 160 }; return; }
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
  if (P.busy) { p.wantH = para(ctx, P.busy, x, y, maxW, 32, C.amber, 1.3, 600) + 40; p.shimmerRect = { x: 20, y: 84, w: W - 40, h: p.wantH - 100 }; return; }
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
    p.button('qn', W - 36 - 200, y + 6, 200, 84, P.quiz.questions[P.i + 1] || P.streaming === false ? 'Next ›' : 'Writing…', nextQuiz, { kind: P.result?.correct ? 'primary' : 'normal', disabled: !P.quiz.questions[P.i + 1] && P.streaming !== false });
    y += 100;
  }
  p.wantH = y + 40;
} });

/* ---------- whiteboard teacher ---------- */
const BOARD_FONT = '"Kalam", "Segoe Print", "Comic Sans MS", cursive';
gcPanel.glyph = '▤'; gcPanel.accent = C.teal;
practicePanel.glyph = '✓'; practicePanel.accent = C.sage;
reportPanel.glyph = '▤'; reportPanel.accent = C.amber;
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

/* ---------- clear view: the camera's own sharper picture as a magnifier ---------- */
const clear = (() => {
  const tex = new THREE.VideoTexture(video); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.ShaderMaterial({ uniforms: { map: { value: tex }, zoom: { value: 1 }, texel: { value: new THREE.Vector2(1 / 1280, 1 / 960) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D map; uniform float zoom; uniform vec2 texel; varying vec2 vUv;
      void main(){ vec2 uv = (vUv - 0.5) / zoom + 0.5; vec3 c = texture2D(map, uv).rgb;
        vec3 blur = (texture2D(map, uv + vec2(texel.x,0.)).rgb + texture2D(map, uv - vec2(texel.x,0.)).rgb + texture2D(map, uv + vec2(0.,texel.y)).rgb + texture2D(map, uv - vec2(0.,texel.y)).rgb) * 0.25;
        c = c + (c - blur) * 1.4; c = (c - 0.5) * 1.15 + 0.52; gl_FragColor = vec4(clamp(c, 0., 1.), 1.); }` });
  const g = new THREE.Group(), screen = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.42), mat);
  const frame = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.44), new THREE.MeshBasicMaterial({ color: 0x11151c })); frame.position.z = -0.002;
  g.add(frame, screen); g.visible = false; scene.add(g);
  const bar = mk({ w: 0.56, h: 0.09, title: '', render(ctx, p) {
    const z = mat.uniforms.zoom.value;
    [1, 2, 3].forEach((k, i) => p.button('z' + k, 20 + i * 190, 26, 170, 90, `${k}×`, () => { mat.uniforms.zoom.value = k; bar.dirty = true; }, { kind: z === k ? 'primary' : 'normal' }));
    p.button('zx', p.W - 260, 26, 230, 90, 'Close', () => toggleClear(false));
  } });
  bar.show(false);
  return { g, bar, mat };
})();
function toggleClear(v = !clear.g.visible) {
  clear.g.visible = v; clear.bar.show(v); dock.dirty = true;
  if (v) { // in front of you, a little below eye level, like holding a magnifier
    const head = new THREE.Vector3(); if (lastPose) { const t = lastPose.transform; head.set(t.position.x, t.position.y, t.position.z); }
    clear.g.position.copy(checkPanel.group.position); clear.g.quaternion.copy(checkPanel.group.quaternion);
    place(clear.bar, 0, 0.6, -0.27, head, 0); clear.bar.group.position.copy(clear.g.position); clear.bar.group.quaternion.copy(clear.g.quaternion); clear.bar.group.translateY(-0.29);
  }
}

/* ---------- HD view: the outward cameras' own sharp picture fills your sight (mono by default; stereo behind hw.hdStereo) ----------
   Each frame is placed in the room where the head was when the frame was captured (pose history), so turning
   your head never drags the picture along. hd.delay is the camera latency (tunable while wearing it). */
const hd = { on: false, delay: +(localStorage.getItem('hw.hdDelay') || 70), poses: [], eyes: [] };
async function toggleHD(v = !hd.on) {
  hd.on = v; dock.dirty = true; localStorage.setItem('hw.hd', v ? '1' : '0');
  if (!v) { hd.eyes.forEach((e) => { e.mesh.visible = false; e.bmesh.visible = false; }); hdBar.show(false); return; }
  if (!hd.eyes.length) {
    const pre = await openHdStreams(); // launched at boot: no getUserMedia inside the session
    // ONLY the outward cameras: the launch camera exists to read pages, it is not a room view,
    // and feeding it to an eye made one side stare through the wrong lens.
    const srcs = pre.slice(0, 2).map((e) => e.v);
    // Stereo needs a verified left/right order, so it stays behind a flag until his eyes confirm it.
    const stereo = localStorage.getItem('hw.hdStereo') === '1' && srcs.length > 1;
    for (let i = 0; i < srcs.length && (stereo || i === 0); i++) {
      const v = srcs[i];
      const tex = new THREE.VideoTexture(v); tex.colorSpace = THREE.SRGBColorSpace;
      // sharp sampling: no mipmaps, linear filtering, max anisotropy — the old default trilinear+mips
      // softened the 1280² feed into "extremely low quality" next to the system passthrough (Ansar 2026-12-12)
      tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
      // a curved screen 1.3 m away covering the camera's ~ 90° view
      const geo = new THREE.SphereGeometry(1.3, 64, 48, Math.PI * 1.25, Math.PI * 0.5, Math.PI * 0.27, Math.PI * 0.46); geo.scale(-1, 1, 1);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, depthWrite: false })); mesh.renderOrder = -1;
      // blur surround: the same feed at 96 px stretched over a 240°×83° shell behind the sharp patch, so the
      // room fills the whole lens and the patch has no black edges — the old "little box in front of my eyes"
      const bc = document.createElement('canvas'); bc.width = bc.height = 96;
      const bctx = bc.getContext('2d');
      const btex = new THREE.CanvasTexture(bc); btex.colorSpace = THREE.SRGBColorSpace; btex.minFilter = THREE.LinearFilter; btex.generateMipmaps = false;
      const bgeo = new THREE.SphereGeometry(1.34, 48, 32, Math.PI * 1.15, Math.PI * 0.7, Math.PI * 0.18, Math.PI * 0.64); bgeo.scale(-1, 1, 1);
      const bmesh = new THREE.Mesh(bgeo, new THREE.MeshBasicMaterial({ map: btex, side: THREE.DoubleSide, depthWrite: false, transparent: true, opacity: 0.92 }));
      bmesh.renderOrder = -2; scene.add(bmesh);
      if (stereo) { mesh.layers.set(i === 0 ? 1 : 2); bmesh.layers.set(i === 0 ? 1 : 2); } // left camera -> left eye, right camera -> right eye
      scene.add(mesh); hd.eyes.push({ mesh, v, tex, last: -1, bc, bctx, btex, bmesh });
    }
  }
  hd.eyes.forEach((e) => { e.mesh.visible = true; e.bmesh.visible = true; }); hdBar.show(true);
  hdBar.group.position.copy(dock.group.position); hdBar.group.quaternion.copy(dock.group.quaternion); hdBar.group.translateY(0.17);
}
function hdTick(now) {
  hd.ticks = (hd.ticks | 0) + 1;
  if (!lastPose) return; const t = lastPose.transform;
  hd.poses.push({ now, p: new THREE.Vector3(t.position.x, t.position.y, t.position.z), q: new THREE.Quaternion(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w) });
  while (hd.poses.length > 90) hd.poses.shift();
  if (!hd.on) return;
  for (const e of hd.eyes) {
    const ft = e.v.currentTime; if (ft === e.last) continue; e.last = ft; // only move when a new camera frame arrives
    const want = now - hd.delay; let best = hd.poses[0]; for (const x of hd.poses) if (Math.abs(x.now - want) < Math.abs(best.now - want)) best = x;
    e.mesh.position.copy(best.p); e.mesh.quaternion.copy(best.q);
    e.bmesh.position.copy(best.p); e.bmesh.quaternion.copy(best.q);
    if ((hd.ticks & 3) === 0) { e.bctx.drawImage(e.v, 0, 0, 96, 96); e.btex.needsUpdate = true; } // blur feed refresh ~18 Hz
  }
}
const hdBar = mk({ w: 0.5, h: 0.085, title: '', render(ctx, p) {
  p.button('hdl', 20, 22, 190, 92, '‹ Earlier', () => { hd.delay = Math.max(0, hd.delay - 10); localStorage.setItem('hw.hdDelay', hd.delay); hdBar.dirty = true; }, { px: 26 });
  ctx.font = font(26, 600); ctx.fillStyle = C.dim; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(`${hd.delay} ms`, 300, 68); ctx.textAlign = 'left';
  p.button('hdr', 390, 22, 190, 92, 'Later ›', () => { hd.delay = Math.min(200, hd.delay + 10); localStorage.setItem('hw.hdDelay', hd.delay); hdBar.dirty = true; }, { px: 26 });
  p.button('hdx', p.W - 210, 22, 190, 92, 'HD off', () => toggleHD(false), { px: 26 });
} });
hdBar.show(false);

/* ---------------- layout ---------------- */
const visHolder = new THREE.Group(); scene.add(visHolder);
function place(p, yawDeg, dist, dy, head, yaw) {
  dist *= UI_DIST;
  const a = yaw + THREE.MathUtils.degToRad(yawDeg);
  p.group.position.set(head.x - Math.sin(a) * dist, head.y + dy, head.z - Math.cos(a) * dist);
  p.group.lookAt(head.x, p.group.position.y, head.z);
  // lean the face TOWARD the eyes: positive rotateX tips the normal down, so a
  // panel below head level (dy<0) needs a negative angle to face up at the viewer
  p.group.rotateX(Math.atan2(dy, dist) * 0.7);
}
let lastPose = null; // viewer pose from the XR frame (the three camera only updates inside render)
function layout(force) {
  const head = new THREE.Vector3(), q = new THREE.Quaternion();
  if (lastPose) { const t = lastPose.transform; head.set(t.position.x, t.position.y, t.position.z); q.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w); }
  else { camera.getWorldPosition(head); camera.getWorldQuaternion(q); }
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  const yaw = Math.atan2(-dir.x, -dir.z);
  place(dock, 0, 0.62, -0.33, head, yaw); // farther + lower: its top edge clears the panels' bottom edge
  place(checkPanel, -32, 0.72, 0, head, yaw);
  place(keyPanel, 32, 0.72, 0, head, yaw);
  for (const q of [gcPanel, planPanel, practicePanel]) place(q, 62, 0.8, 0.02, head, yaw);
  place(settingsPanel, -62, 0.8, 0.02, head, yaw);
  place(reportPanel, 0, 0.92, 0.06, head, yaw); reportPanel.group.translateY(0.45); // above the start panel, never on top of it
  place(workPanel, 30, 0.74, 0.0, head, yaw); workPanel.group.translateX(0.05);
  place(exPanel, -4, 0.8, 0.1, head, yaw);
  for (const q of [livePanel, modelPanel]) { q.group.position.copy(checkPanel.group.position); q.group.quaternion.copy(checkPanel.group.quaternion); }
  modelPanel.group.translateY(-0.33);
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion);
  boardPanel.group.position.copy(exPanel.group.position); boardPanel.group.quaternion.copy(exPanel.group.quaternion); boardPanel.group.translateZ(-0.18);
  core?.layoutCore(head, yaw);
  if (force) panels.forEach((p) => { p.t0 = performance.now(); p.dirty = true; });
}
function toggle(p) { p.show(!p.visible); if (p === keyPanel && p.visible) workPanel.show(false); dock.dirty = true; }
[keyPanel, gcPanel, exPanel, livePanel, modelPanel, planPanel, workPanel, practicePanel, boardPanel, settingsPanel, reportPanel].forEach((p) => p.show(false));
if (S.key.text) keyPanel.show(true);

/* ---------------- flows ---------------- */
/* ---------------- the background tracker (on-device line finding + crop-only AI) ---------------- */
let tracker = null, loggedWrong = new Set();
function ensureTracker() {
  if (tracker) return tracker;
  tracker = new Tracker(video, { getKey: AI.getKey, onChange: onTrack });
  tracker.keyText = () => S.key.text;
  return tracker;
}
function onTrack(kind) {
  const T = tracker;
  if (kind === 'result' || kind === 'checked') {
    S.results = T.results; core?.refreshQuestion(false);
    // page-space line boxes (image px -> page uv) so AR marks and point-to-ask anchor to real lines
    const map = core.paper.mapper(T.last);
    if (map && T.last?.lines?.length) S.pageBoxes = T.last.lines.map((l) => { const [u0, v0] = map(l.X, l.Y), [u1, v1] = map(l.X + l.Wd, l.Y + l.Hd); return { u0, v0, u1, v1, text: l.text || '' }; });
    S.stats.checks = T.results.length; S.stats.right = T.results.filter((r) => r.correct).length; S.stats.wrong = S.stats.checks - S.stats.right;
    for (const r of T.results) if (!r.correct && r.finished && r.topic) S.stats.topics[r.topic] = (S.stats.topics[r.topic] || 0) + 1;
    drawMarks();
    for (const r of T.results) if ((!r.correct && r.finished) || r.badLine >= 0) {
      const id = r.n + '|' + (r.line?.text || r.answer);
      if (!loggedWrong.has(id)) { loggedWrong.add(id); const pq = problemOf(r); logMistake({ question: pq.question, answer: r.line?.text || r.answer, expected: r.expected, hint: r.hint, topic: r.topic, from: 'page' }); }
    }
    const bad = T.results.filter((r) => r.badLine >= 0 || (!r.correct && r.finished));
    S.status = bad.length ? `!${bad[0].n}: ${bad[0].badLine >= 0 ? 'a line needs a second look' : 'answer needs a second look'}${bad.length > 1 ? ` (+${bad.length - 1} more)` : ''}` : T.results.length ? 'Everything I can see so far is right' : S.status;
  }
  const busy = T.reading || T.checking ? 'busy' : '';
  if (busy !== S.checking) { S.checking = busy; dock.dirty = true; }
  if (kind === 'reading' && S.forceSnap) S.newLines = T.reading;
  if (kind === 'result' || kind === 'checked') dock.dirty = true;
  if (checkPanel.visible && (kind !== 'look' || S.forceSnap)) checkPanel.dirty = true;
  if (livePanel.visible) livePanel.dirty = true;
}
/** Check page: the photo and every line outline appear at once; results stream in (or are already waiting). */
async function onCheck() {
  S.checkErr = ''; checkPanel.show(true); clearMarks(); if (S.live.on) toggleWatch();
  const T = ensureTracker();
  try {
    S.forceSnap = true;
    S.snap = V.quickSnapshot(video); S.snapLines = []; checkPanel.dirty = true; // the photo, immediately
    const lookP = T.look(true);
    for (let i = 0; i < 60 && (!T.last || T.last.t < performance.now() - 1500); i++) await sleep(8);
    if (T.last?.full) { S.snap = V.snapshot(T.last); S.snapLines = T.last.lines; checkPanel.dirty = true; } // + line outlines
    await lookP;
    if (T.last?.full) { S.snap = V.snapshot(T.last); S.snapLines = T.last.lines; }
    S.results = T.results; S.wrongPage = 0;
  } catch (e) { S.checkErr = e.message; }
  S.forceSnap = false; dirtyAll();
}
/* ---------------- AR teacher marks + point-to-ask highlight (anchored to real lines on the page) ---------------- */
const marksGroup = new THREE.Group(); scene.add(marksGroup);
function markSprite() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d');
  x.lineWidth = 16; x.lineCap = 'round'; x.strokeStyle = x.shadowColor = '#ff5d5d'; x.shadowBlur = 20;
  x.beginPath(); x.moveTo(34, 34); x.lineTo(94, 94); x.moveTo(94, 34); x.lineTo(34, 94); x.stroke();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false })); s.renderOrder = 15; return s;
}
function clearMarks() { for (const m of [...marksGroup.children]) { marksGroup.remove(m); m.material.map?.dispose(); m.material.dispose(); } }
/** Red crosses float just past the end of every line the checker flagged; they live in page space, so they sit on the real paper. */
function drawMarks() {
  clearMarks();
  const T = tracker; if (!T?.results?.length || !core.paper.ready) return;
  for (const r of T.results) {
    if (!(r.badLine >= 0)) continue;
    const b = S.pageBoxes[r.badLine - 1]; if (!b) continue;
    const s = markSprite(); s.scale.setScalar(0.05);
    s.position.copy(core.paper.world(Math.min(1.06, b.u1 + 0.045), (b.v0 + b.v1) / 2));
    marksGroup.add(s);
  }
}
// the line being pointed at gets a soft teal underline that follows it
const pointHi = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x22e0b8, transparent: true, opacity: 0.22, depthTest: false, blending: THREE.AdditiveBlending }));
pointHi.renderOrder = 14; pointHi.visible = false; scene.add(pointHi);
function pointHiTick() {
  const pa = S.pointAt; if (!pa || !core.paper.ready || !S.pageBoxes[pa.i]) { pointHi.visible = false; return; }
  const b = S.pageBoxes[pa.i], c = core.paper.corners;
  const a = core.paper.world(b.u0, b.v1 + 0.012), e = core.paper.world(b.u1, b.v1 + 0.012);
  pointHi.visible = true;
  pointHi.position.copy(a.clone().lerp(e, 0.5)).addScaledVector(c.n, 0.002);
  pointHi.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(c.U.clone().normalize(), c.V.clone().normalize(), c.n.clone()));
  pointHi.scale.set(Math.max(0.01, a.distanceTo(e)), 0.006, 1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function dirtyAll() { panels.forEach((p) => { p.dirty = true; }); }

let visual = null;
async function openExplain(r, it, style, ask, method) {
  S.exFor = r?.n; S.exResult = r; S.exItem = it; S.exBusy = ask ? `"${ask}"` : 'Working out the steps…'; S.exErr = ''; S.reply = ''; S.ex = null; S.exStreaming = true;
  exPanel.show(true); dirtyAll(); clearVisual();
  // the graph takes the page panel's spot while explaining; Close brings the page back
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion); checkPanel.show(false);
  try {
    // words appear as they are written: step 1 shows while the rest is still coming
    const final = await AI.explainStream({ question: [it?.question, it?.work].filter(Boolean).join('  →  '), answer: it?.answer || '', expected: r?.expected || '', hint: r?.hint || '', ask, style, method: method || S.core?.notes.method }, (part) => {
      if (part.title || part.steps.length) { S.ex = part; if (S.exBusy) { S.exBusy = ''; S.exStep = 0; } exPanel.dirty = true; }
    });
    S.ex = final; S.exBusy = ''; S.exStreaming = false;
    visual = buildVisual(S.ex.visual);
    if (visual) { visual.userData.t0 = performance.now(); visHolder.add(visual); }
  } catch (e) { S.exErr = e.message; }
  S.exBusy = ''; S.exStreaming = false; dirtyAll();
}
function clearVisual() { if (visual) { visHolder.remove(visual); visual.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); }); visual = null; } }
function closeExplain() { if (S.board.on) closeBoard(); exPanel.show(false); checkPanel.show(!S.live.on); clearVisual(); S.ex = null; S.exFor = null; dirtyAll(); }

/* voice: one button records, the same button sends */
let micStream = null, micP = null; // micP: asked for at launch, before the room view can refuse it
async function onAsk() {
  if (S.recording) { S.rec.stop(); return; }
  try {
    micStream ||= await (micP || navigator.mediaDevices.getUserMedia({ audio: true }));
    const chunks = [], rec = new MediaRecorder(micStream);
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      S.recording = false; dirtyAll();
      const blob = new Blob(chunks, { type: rec.mimeType });
      const answeringCheck = exPanel.visible && S.ex && S.exStep >= (S.ex.steps || []).length && S.ex.check?.question;
      try {
        if (answeringCheck) { S.replyBusy = true; dirtyAll(); const said = await AI.transcribe(blob); const v = await AI.checkReply(S.ex.check, said); S.reply = `You said "${said}". ${v.say}`; S.replyOk = v.ok; S.replyBusy = false; }
        else if (S.board.on) { S.askBusy = 'Listening…'; dirtyAll(); const q = await AI.transcribe(blob); S.askBusy = ''; if (q) askWhy(S.board.k, q); }
        else { S.askBusy = 'Listening…'; dirtyAll(); const q = await AI.transcribe(blob); S.askBusy = ''; if (q) core.command(parseVoice(q) || { type: 'ask', text: q }); }
      } catch (e) { S.status = '!' + e.message; S.askBusy = ''; S.replyBusy = false; }
      dirtyAll();
    };
    rec.start(); S.rec = rec; S.recording = true; S.status = 'Listening… press again when you\'re done'; dirtyAll();
  } catch (e) { S.status = '!Microphone blocked (' + (e.name || 'error') + '). Close the app and reopen it: it asks for the mic when it starts.'; dirtyAll(); }
}

/* answer key */
function setKeyText(text, name) {
  S.key.text = text; S.key.name = name;
  localStorage.setItem('hw.keyText', text); localStorage.setItem('hw.keyName', name);
}
async function scanKey() {
  S.key.busy = 'Reading the key…'; keyPanel.dirty = true;
  try {
    const a = await V.analyze(video, true); if (!a) throw new Error('The camera is not giving pictures.');
    const shot = V.pageCrop(a, 1200); S.key.pages = [await loadImg(shot)]; S.key.page = 0; keyPanel.dirty = true;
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
/* ---------------- "pull up the first lesson": homework post -> unit -> everything the teacher posted ---------------- */
const imgToUrl = (im) => { const c = document.createElement('canvas'); c.width = im.naturalWidth || im.width; c.height = im.naturalHeight || im.height; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/jpeg', 0.85); };
async function openGcLesson(want) {
  if (!GC.signedIn()) { side(gcPanel); S.gc.err = 'Sign in to Classroom first (step 2 on the PC page).'; gcPanel.dirty = true; AI.speak('Sign in to Classroom first, then ask me again.'); return; }
  if (!S.gc.list.length) { S.gc.list = GC.cached(); if (!S.gc.list.length) await loadGc(); }
  const works = S.gc.list.filter((i) => i.type === 'work');
  const post = works.find((i) => GC.unitsOf(i).length) || works[0]; // the homework post that lists the units
  if (!post) { AI.speak('I could not find a homework post in Classroom yet.'); return; }
  const units = GC.unitsOf(post);
  const unit = (want && units.find((u) => GC.matchesFor([post], want).length)) || units[0] || post.title;
  const sources = GC.matchesFor(S.gc.list, unit);
  S.gc.lesson = { unit, sources, page: 0, busy: 'Reading what your teacher posted…', text: '' };
  [planPanel, gcPanel, practicePanel].forEach((q) => q.show(false)); gcPanel.show(true); dirtyAll();
  try {
    const parts = [`Homework post: ${post.title} (${post.course})`, post.text];
    for (const s of sources.slice(0, 4)) {
      parts.push(`--- ${s.title} (${s.course}) ---`, s.text || '');
      const f = s.files.find((x) => x.kind === 'drive');
      if (f) { try { const imgs = await loadSheet(s); if (imgs?.length) parts.push(await AI.readKey(imgs.slice(0, 3).map(imgToUrl))); } catch { /* a file we can't read yet doesn't block the rest */ } }
    }
    S.gc.lesson.text = parts.filter(Boolean).join('\n');
    AI.setExtraCtx(S.gc.lesson.text.slice(0, 2500));
  } catch (e) { S.gc.lesson.text = S.gc.lesson.text || post.text || ''; }
  S.gc.lesson.busy = ''; gcPanel.dirty = true;
  AI.speak(`Found it. ${unit}. I opened everything your teacher posted for it — ${sources.length} thing${sources.length === 1 ? '' : 's'}. Read through it, then say teach me this when you want me to go over it with you.`);
}
function teachFromLesson() {
  const L = S.gc.lesson; if (!L) return;
  AI.speak(`Okay — teaching you ${L.unit} from what your teacher posted.`);
  command({ type: 'ask', text: `Teach me ${L.unit}. Use what my teacher posted about it (it is in your context) — go step by step like she taught it, and check I understood.` });
}

async function loadGc() { // shows the cached list instantly, refreshes behind it
  if (!S.gc.list.length) S.gc.list = GC.cached();
  S.gc.busy = 'Loading your classes…'; S.gc.err = ''; gcPanel.dirty = true;
  try { S.gc.list = await GC.loadClassroom(); S.gc.page = Math.min(S.gc.page, 9); prefetchToday(); } catch (e) { if (!S.gc.list.length) S.gc.err = e.message; }
  S.gc.busy = ''; dirtyAll();
}

/* ---------------- live pencil watch: the tracker runs all session; this only shows it ---------------- */
function toggleWatch() {
  S.live.on = !S.live.on;
  if (S.live.on) { closeModel(); livePanel.group.position.copy(checkPanel.group.position); livePanel.group.quaternion.copy(checkPanel.group.quaternion); checkPanel.show(false); livePanel.show(true); }
  else { livePanel.show(false); if (!S.ex && !S.model.spec) checkPanel.show(true); }
  dirtyAll();
}

/* ---------------- page diagram -> 3D model ---------------- */
async function makeModel() {
  const M = S.model; if (M.busy) return;
  if (S.live.on) toggleWatch();
  exPanel.show(false); clearVisual(); S.ex = null;
  modelPanel.show(true); checkPanel.show(false);
  visHolder.position.copy(checkPanel.group.position); visHolder.quaternion.copy(checkPanel.group.quaternion);
  modelPanel.group.position.copy(checkPanel.group.position); modelPanel.group.quaternion.copy(checkPanel.group.quaternion); modelPanel.group.translateY(-0.33);
  M.busy = 'Looking at the diagram…'; M.spec = null; M.err = ''; dirtyAll();
  try {
    // reuse the tracker's latest steady frame when it is fresh: no new capture, no wait
    const T = tracker, fresh = T?.last && performance.now() - T.last.t < 700 && T.steady;
    const a = fresh ? await V.ensureFull({ ...T.last, full: null }, video) : await V.analyze(video, true); // own frame copy: the tracker frees its frames if (!a) throw new Error('The camera is not giving pictures.');
    const crop = V.pageCrop(a, 640, 0.78);
    const desc = await AI.describeStream(crop, (t) => { M.busy = t; modelPanel.dirty = true; }); // first words in under a second
    M.busy = desc + '\n\nBuilding it in 3D…'; modelPanel.dirty = true;
    const spec = await AI.diagramModel(desc);
    M.spec = spec;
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
  if (!S.gc.list.length) { S.gc.list = GC.cached(); if (!S.gc.list.length) await loadGc(); else loadGc(); }
  if (!S.plan || S.plan.made !== DAY(new Date())) await makePlan(false);
}
async function makePlan(force) {
  if (!GC.signedIn()) return;
  S.planBusy = 'Planning your week…'; S.planErr = ''; planPanel.dirty = true;
  try {
    if (force || !S.gc.list.length) S.gc.list = force ? await GC.loadClassroom() : (GC.cached().length ? GC.cached() : await GC.loadClassroom());
    const soon = Date.now() + 21 * 864e5;
    const pending = S.gc.list.filter((i) => i.type === 'work' && !i.done && (!i.due || i.due < soon))
      .map((i) => ({ id: i.id, title: i.title, course: i.course, due: i.due ? DAY(i.due) : null, overdue: !!(i.due && i.due < Date.now()), points: i.points || null, kind: i.workType }));
    if (!pending.length) { S.plan = { made: DAY(new Date()), note: 'Nothing left to do this week. Enjoy it, or get ahead with Practice.', days: [] }; }
    else { S.plan = await AI.planWeek(pending, DAY(new Date())); S.plan.made = DAY(new Date()); }
    localStorage.setItem('hw.plan', JSON.stringify(S.plan)); prefetchToday();
  } catch (e) { S.planErr = e.message; }
  S.planBusy = ''; dirtyAll();
}
const sheetCache = new Map(); // item id -> Promise<Image[]>, filled in the background
function loadSheet(it) {
  if (sheetCache.has(it.id)) return sheetCache.get(it.id);
  const f = it.files.find((x) => x.kind === 'drive'); if (!f) return Promise.resolve(null);
  const pr = GC.fetchDriveFile(f.id).then(async ({ blob, mime }) => {
    const urls = mime === 'application/pdf' ? await pdfToImages(blob) : mime.startsWith('image/') ? [await blobToDataUrl(blob)] : null;
    if (!urls) throw new Error(`Can't show ${mime} files here yet.`);
    return Promise.all(urls.map(loadImg));
  });
  pr.catch(() => sheetCache.delete(it.id)); sheetCache.set(it.id, pr); return pr;
}
function prefetchToday() { // today's worksheets are already open by the time he asks for them
  if (!GC.signedIn()) return;
  const today = (S.plan?.days || []).find((d) => d.date === DAY(new Date()));
  const ids = today ? today.tasks.map((t) => t.id) : S.gc.list.filter((i) => i.type === 'work' && !i.done).slice(0, 3).map((i) => i.id);
  for (const id of ids) { const it = S.gc.list.find((i) => i.id === id); if (it) loadSheet(it).catch(() => {}); }
}
async function openWorksheet(it) {
  workPanel.show(true); keyPanel.show(false); S.hand = null;
  const Wk = S.work; Wk.item = it; Wk.pages = []; Wk.page = 0;
  if (!it.files.some((x) => x.kind === 'drive')) { Wk.busy = it.files.length ? 'This one is a link: open it in the Quest browser after you exit.' : 'No worksheet attached. Your teacher may have handed it out on paper.'; dirtyAll(); return; }
  Wk.busy = sheetCache.has(it.id) ? '' : 'Opening the worksheet…'; dirtyAll();
  try { Wk.pages = (await loadSheet(it)) || []; Wk.busy = ''; } catch (e) { Wk.busy = e.message; }
  dirtyAll();
}
function startHandIn(it) { workPanel.show(true); keyPanel.show(false); S.hand = { item: it, shots: [], urls: [], confirm: false, msg: '', busy: false }; dirtyAll(); }
async function handShot() {
  const H = S.hand;
  try { const a = await V.analyze(video, true); if (!a) throw new Error('The camera is not giving pictures.'); const u = V.pageCrop(a, 1800, 0.9); H.urls.push(u); H.shots.push(await loadImg(u)); H.msg = ''; click(1800); }
  catch (e) { H.msg = e.message; }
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
  const P = S.prac; P.busy = 'Building a quiz from your mistakes…'; P.err = ''; P.quiz = null; P.streaming = true; practicePanel.dirty = true;
  try {
    // question 1 shows as soon as it is written; the rest arrive while he works on it
    await AI.quizStream(weakSpots().slice(0, 4), 5, (q, i) => {
      if (i === 0) { P.quiz = { questions: [] }; P.i = 0; P.score = 0; P.result = null; P.showAns = false; P.busy = ''; }
      P.quiz.questions.push(q); practicePanel.dirty = true;
    });
  } catch (e) { P.err = e.message; }
  P.streaming = false; P.busy = ''; practicePanel.dirty = true;
}
async function checkQuizAnswer() {
  const P = S.prac, q = P.quiz.questions[P.i];
  P.busy = 'Reading your answer…'; practicePanel.dirty = true;
  try {
    const a = await V.analyze(video, true); if (!a) throw new Error('The camera is not giving pictures.');
    const newest = [...a.lines].sort((m, n) => m.Y - n.Y).slice(-6); // only the newest working, cropped
    if (!newest.length) throw new Error('I can\'t see your working. Look at the page and try again.');
    const r = await AI.checkPracticeCrop(V.stack(a, newest), newest.length, q);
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
  boardPause(); const B = S.board; B.k = k; B.busy = question ? `"${question}"` : `Why step ${k + 1}?`; boardPanel.dirty = true;
  let speech = Promise.resolve(); const run = boardRun;
  try {
    const r = await AI.whyStream(S.exItem?.question || S.ex.title, S.ex.steps, k, question,
      (t) => { B.busy = t; boardPanel.dirty = true; },                                   // words on the board as they arrive
      (sentence) => { speech = speech.then(() => run === boardRun && AI.speak(sentence)); }); // voice starts after the first sentence
    B.notes[k] = r.board || r.say.slice(0, 60); boardPanel.dirty = true;
    await speech;
  } catch (e) { B.busy = e.message; }
  B.busy = ''; boardPanel.dirty = true;
}

/* ---------------- render loop ---------------- */
const input = new Input(renderer, scene, camera, panels);
window.__input = input; // debug hook
// on-device hand-input diagnostic: are XR hand sources arriving, are joint poses readable, does pinch fire
window.__inputDbg = () => { const s = renderer.xr.getSession?.(); return { presenting: renderer.xr.isPresenting, sources: s?.inputSources ? [...s.inputSources].map((x) => ({ h: x.handedness, hand: !!x.hand, joints: x.hand ? x.hand.size : 0 })) : null, tips: input.tips.map((t) => (t ? t.toArray().map((n) => +n.toFixed(2)) : null)), pinch: input.state.map((st) => st.pinch), ctrlPinch: input.state.map((st) => st.ctrlPinch), loopErr: window.__loopErr || null }; };
input.hands.forEach((h) => h.addEventListener('connected', (e) => { h.userData.handedness = e.data.handedness; }));
input.grabbables = () => [visual];
AI.setOnBusy((m) => { S.status = m || S.status.replace(/^Busy.*$/, ''); dock.dirty = true; }); // a rate-limit wait is a status, not an error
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
const XAPI = {
  camera, micStream: () => micP, toggleClear: () => toggleClear(), toggleHD: () => toggleHD(), recenter: () => layout(true), S, mk, C, font, para, rrect, wrap, click, dirtyAll, scene, V, video, buildVisual, visHolder, loadImg, place, dock, fmtDate, onCheck, openExplain, onAsk,
  clearVisual, setVisual: (v) => { clearVisual(); visual = v; v.userData.t0 = performance.now(); visHolder.add(v); },
  keyVisible: () => keyPanel.visible, toggleKey: () => toggle(keyPanel), checkPanelShow: (v) => checkPanel.show(v),
  tracker: ensureTracker,
  openQuiz: () => { if (!practicePanel.visible) side(practicePanel); if (!S.prac.quiz && !S.prac.busy) startQuiz(); },
  openReport: () => { reportPanel.show(true); }, pointText: () => S.pointAt?.text || null,
  openGc: () => { [planPanel, gcPanel, practicePanel].forEach((q) => q.show(false)); gcPanel.show(true); if (!S.gc.list.length) loadGc(); dirtyAll(); },
  openGcLesson: (want) => openGcLesson(want),
  loadDriveImages: async (id) => { if (window.__fakeDrive) return Promise.all(window.__fakeDrive(id).map(loadImg)); // test hook (only when a test sets it)
    const { blob, mime } = await GC.fetchDriveFile(id); const urls = mime === 'application/pdf' ? await pdfToImages(blob) : mime.startsWith('image/') ? [await blobToDataUrl(blob)] : null; if (!urls) throw new Error(`Can't open ${mime} notes yet.`); return Promise.all(urls.map(loadImg)); },
  fingertip: () => { if (window.__tip) return window.__tip.clone(); /* test hook */ for (const t of [input.tips[1], input.tips[0]]) if (t) return t.clone(); return null; },
};
const core = initCore(XAPI);
window.__hwCore = core; // test hook: inject() text into the voice pipeline from CDP
window.__hwUI = { settingsPanel, dock, toggle }; // test hook: open panels from CDP
// zip-gesture mute: swipe across the face to mute, swipe back to unmute (see gesture.js)
const zip = new ZipGesture((muted) => {
  core.voice.mute(muted);
  if (muted) AI.stopSpeaking(); // zipping the mic shut silences the AI mid-sentence too
  dirtyAll();
});
window.__zip = zip; // test hook: synthetic swipes from CDP/emulator
// the display face arrives async: redraw every panel once it lands so titles/keys never stay on the fallback
document.fonts?.load?.('600 30px "Chakra Petch"').then(() => dirtyAll()).catch(() => {});
document.fonts?.load?.('700 26px "Chakra Petch"').then(() => dirtyAll()).catch(() => {});
renderer.setAnimationLoop((t, frame) => {
  // one bad frame must not kill the whole loop: a throw here stops rAF for good and freezes every panel
  try { loopTick(t, frame); } catch (e) { window.__loopErr = String((e && e.stack) || e).slice(0, 500); }
});
function loopTick(t, frame) {
  { const xc = renderer.xr.getCamera(); if (xc.cameras?.length === 2) { xc.cameras[0].layers.enable(1); xc.cameras[1].layers.enable(2); } }
  hdTick(t);
  if (renderer.xr.isPresenting && frame) {
    lastPose = frame.getViewerPose(renderer.xr.getReferenceSpace()) || lastPose;
    if (lastPose && !laidOut) { layout(true); laidOut = true; ensureTracker().start(); core.startSession(); S.stats.t0 ||= Date.now(); }
  }
  if (renderer.xr.isPresenting && lastPose) zip.feed(XAPI.fingertip(), lastPose.transform.position, lastPose.transform.orientation, t);
  // point-to-ask: a fingertip hovering over a written line scopes "explain this" to that line
  { const tip = XAPI.fingertip();
    if (core.paper.ready && tip) {
      const pg = core.paper.pageOf(tip); let idx = -1;
      if (pg && pg.d > -0.08 && pg.d < 0.32 && pg.u > -0.05 && pg.u < 1.05 && pg.v > -0.05 && pg.v < 1.05)
        idx = S.pageBoxes.findIndex((b) => pg.u >= b.u0 - 0.012 && pg.u <= b.u1 + 0.012 && pg.v >= b.v0 - 0.014 && pg.v <= b.v1 + 0.014);
      const cur = S.pointAt?.i ?? -1;
      if (idx !== cur) { S.pointAt = idx >= 0 ? { i: idx, text: S.pageBoxes[idx].text } : null; dock.dirty = true; }
    } else if (S.pointAt) { S.pointAt = null; dock.dirty = true; } }
  pointHiTick();
  core.tick(t);
  for (const p of panels) { p.tick(t); p.shimmer(p.visible ? p.shimmerRect : null); }
  // panels that measured their content grow or shrink (canvas px -> metres)
  for (const p of panels) if (p.wantH) { const m = Math.min(1.0, Math.max(p.minH || 0.2, p.wantH / 1600)); if (Math.abs(m - p.hM) > 0.02) p.resize(m); p.wantH = 0; }
  if (visual) {
    const k = Math.min(1, (t - visual.userData.t0) / 400); visual.scale.setScalar(0.9 + 0.1 * k);
    if (visual.userData.spin) visual.userData.spin.rotation.z = t * 0.00025;
  }
  if (renderer.xr.isPresenting) input.update(t, frame);
  renderer.render(scene, camera);
}
renderer.xr.addEventListener('sessionend', () => { laidOut = false; tracker?.stop(); if (S.live.on) toggleWatch(); AI.stopSpeaking(); document.body.classList.remove('in-xr'); refreshLobby(); });

/* ---------------- lobby (2D page) ---------------- */
let entering = false;
async function enterAR() { if (entering) return; entering = true; try { await enterARInner(); } finally { entering = false; } }
async function enterARInner() {
  if (!AI.getKey()) return say('Pair the AI first (step 1).');
  // ask for the camera now, while the tap still counts (it's refused once the room view is up), but don't wait for it
  const cam = stream ? Promise.resolve(stream) : startCamera(localStorage.getItem('hw.cam') || undefined);
  cam.catch(() => {});
  cam.then(() => { window.__camOk = 1; }, () => {});
  // same for the mic: asked here, reused by voice listening and the Ask button
  micP ||= navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  micP.catch((e) => { window.__micErr = (e.name || 'Error') + ': ' + e.message; });
  micP.then(() => { window.__micOk = 1; }, () => {});
  // the good room feed, opened in the same pre-session window — with a capped head start: the session
  // grabs the cameras the moment it starts, so waiting a beat here is what lets the HD feed win the race;
  // openHdStreams' own retries keep working after the session is up if the cameras were still held.
  await Promise.race([openHdStreams().catch(() => []), new Promise((r) => setTimeout(r, 5000))]);
  // depth-sensing (optional): if the session grants it, three.js r181 auto-renders a real-depth occlusion
  // mesh (WebXRDepthSensing) BEFORE the scene, so real hands/furniture hide the panels — the fix for "my hand
  // passes through the menus". Optional = graceful: not granted -> session proceeds exactly as before. Quest 3
  // grants it in-browser; the TWA grant is the one unverified piece (probe session.enabledFeatures on-device).
  const session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', 'depth-sensing'], depthSensing: { usagePreference: ['gpu-optimized', 'cpu-optimized'], dataFormatPreference: ['float32', 'luminance-alpha'] } }).catch((e) => { say('Could not start AR: ' + e.message); return null; });
  if (!session) return;
  renderer.xr.setReferenceSpaceType('local-floor');
  try { await renderer.xr.setSession(session); } catch (e) { session.end().catch(() => {}); return say('Could not start the 3D view: ' + e.message); }
  document.body.classList.add('in-xr');
  window.__xrSession = session; // debug hook: environmentBlendMode says whether the system composites passthrough
  window.__pc = AI.pc; // debug hook: {up, url, checked} — which PC-AI endpoint the probe won
  // HD view is the room view ONLY when the system does not composite its own passthrough: if the session
  // reports alpha-blend, the system view beats our camera patch (sharper, zero latency) so HD stays off
  // unless he explicitly turned it on. 'opaque' = no passthrough at all, HD is the only room view.
  const blend = session.environmentBlendMode, hdPref = localStorage.getItem('hw.hd');
  if (hdPref === '1' || (hdPref === null && blend === 'opaque')) openHdStreams().then((e) => { if (e.length && !hd.on) toggleHD(true); });
  if (GC.getClientId() && !GC.signedIn() && localStorage.getItem('hw.gcOk')) { say('Signing in to Classroom…'); GC.signIn().catch(() => {}); } // only once it has worked before
  // camera after the room view: it can't start while the headset's loading screen is up
  cam.catch((e) => { window.__camErr = e.name + ': ' + e.message; AI.speak('I cannot use the camera yet. ' + e.message); });
}
// installed app (?app): go straight into the room view; the icon tap counts as the user gesture
if (new URLSearchParams(location.search).has('app')) { if (document.readyState === 'complete') enterAR(); else addEventListener('load', () => enterAR()); }
// auto-recover: the TWA can launch with the webview HIDDEN (activity never fronted) and the session never
// starts; also taking the headset off can end the session. Whenever the page becomes visible again with no
// session up, re-enter — the app should just be there when he puts the headset back on.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !renderer.xr.isPresenting && new URLSearchParams(location.search).has('app')) enterAR();
});
function say(t) { $('#msg').textContent = t; }
function speedCard() {
  const box = $('#speed'); if (!box) return; const m = AI.metrics.slice(-60);
  box.hidden = !m.length; if (!m.length) return;
  const by = {}; for (const x of m) (by[x.name.replace(/\d+ lines?/, 'N lines')] ||= []).push(x);
  const med = (a) => { const v = a.slice().sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
  box.querySelector('tbody').innerHTML = Object.entries(by).map(([k, a]) => `<tr><td>${k}</td><td>${a.length}</td><td class="${med(a.map((x) => x.ttft)) <= 1000 ? 'ok' : 'slow'}">${med(a.map((x) => x.ttft))} ms</td><td>${med(a.map((x) => x.total))} ms</td><td>${Math.round(med(a.map((x) => x.kb || 0)))} KB</td></tr>`).join('');
}
function refreshLobby() {
  speedCard();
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
  if (j?.p) localStorage.setItem('hw.pctoken', j.p); // PC-AI funnel token (private/pair.html carries it)
  refreshLobby(); return true;
}
async function scanPair() {
  const msg = (t) => { $('#pairmsg').textContent = t; say(t); };
  msg('Starting the camera…');
  try { await startCamera(localStorage.getItem('hw.cam') || undefined); } catch (e) { return msg('Camera blocked: ' + e.message + '. Allow camera access for this site, then try again.'); }
  let jsQR; try { ({ default: jsQR } = await import('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/+esm')); } catch { return msg('Could not load the QR reader. Check the Wi-Fi and try again.'); }
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true }), pv = $('#pv1');
  pv.srcObject = stream; pv.play().catch(() => {}); pv.hidden = false; pv.scrollIntoView({ block: 'center' });
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    await sleep(200);
    if (!video.videoWidth) { msg('Waiting for the camera picture…'); continue; }
    msg(`Look at the QR code on your PC screen (about an arm's length away)… ${Math.ceil(90 - (Date.now() - t0) / 1000)} s`);
    c.width = video.videoWidth; c.height = video.videoHeight; ctx.drawImage(video, 0, 0);
    const code = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    if (code && applyPair(code.data)) {
      pv.hidden = true; msg('Checking the key…');
      return msg(await AI.ping() ? 'Paired ✓ The AI is ready.' : 'Paired, but Groq refused the key. Make a new QR.');
    }
  }
  pv.hidden = true; msg('No QR code found. Try again, closer to the screen and with the code filling more of the view.');
}
async function listCams() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'), sel = $('#cam');
    sel.innerHTML = devs.map((d, i) => `<option value="${d.deviceId}">${d.label || 'Camera ' + (i + 1)}</option>`).join('');
    sel.value = localStorage.getItem('hw.cam') || '';
  } catch {}
}

$('#enter').onclick = enterAR;
/* notes from files (downloaded or screenshotted in this browser): read them and show exactly what was learned */
function showLearned() {
  const m = JSON.parse(localStorage.getItem('hw.method.files') || 'null'), out = $('#notesout'); $('#s-notes').dataset.ok = !!m;
  if (!m) { out.innerHTML = ''; return; }
  const esc = (t) => String(t || '').replace(/[<&]/g, (c) => ({ '<': '&lt;', '&': '&amp;' }[c]));
  out.innerHTML = `<b style="color:var(--teal)">I learned from: ${esc(m.source)}</b><br><span style="color:var(--dim)">Lesson: ${esc(m.lesson || '?')}</span>
    <ol>${(m.steps || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
    <span style="color:var(--dim)">Her wording: ${esc((m.wording || []).join(', '))}</span><br>
    <span style="color:var(--amber)">If this isn't what her notes say, press Forget notes and add clearer pages.</span>`;
}
$('#notesfile').onchange = async (e) => {
  const files = [...e.target.files]; if (!files.length) return; const out = $('#notesout');
  out.textContent = `Reading ${files.length} file${files.length > 1 ? 's' : ''}…`;
  try {
    let urls = [];
    for (const f of files) urls.push(...(f.type === 'application/pdf' ? await pdfToImages(f) : [await blobToDataUrl(f)]));
    out.textContent = 'Learning her method from these pages…';
    const m = await AI.learnMethod(urls.slice(0, 5), files.map((f) => f.name).join(', '));
    m.at = Date.now(); localStorage.setItem('hw.method.files', JSON.stringify(m)); showLearned();
  } catch (err) { out.textContent = 'Could not read them: ' + err.message; }
  e.target.value = '';
};
$('#notesclear').onclick = () => { localStorage.removeItem('hw.method.files'); showLearned(); };
showLearned();
$('#pair').onclick = scanPair;
$('#paste-go').onclick = async () => { if (!applyPair($('#paste').value)) return say('That doesn\'t look like a pairing code or a Groq key (gsk_…).'); $('#paste').value = ''; say(await AI.ping() ? 'Paired ✓ The AI is ready.' : 'Groq refused that key.'); };
$('#gc-save').onclick = () => { GC.setClientId($('#gc-id').value); say('Client ID saved.'); refreshLobby(); };
$('#gc-in').onclick = async () => { try { await GC.signIn(); say('Classroom connected ✓ Loading your classes in the background…'); preloadClassroom(); } catch (e) { say(e.message); } refreshLobby(); };
async function preloadClassroom() { if (!GC.signedIn()) return; try { S.gc.list = await GC.loadClassroom(); prefetchToday(); } catch {} }
$('#cam').onchange = async (e) => { await startCamera(e.target.value).catch(() => say('That camera would not open.')); };
$('#camtest').onclick = async () => { try { await startCamera($('#cam').value || undefined); await listCams(); const pv = $('#pv'); pv.srcObject = stream; pv.hidden = false; pv.play(); say('This is what Check page will see.'); } catch (e) { say('Camera blocked: ' + e.message); } };

(async () => {
  refreshLobby(); listCams(); preloadClassroom();
  if (location.hash.startsWith('#pair=')) { applyPair(decodeURIComponent(location.hash.slice(6))); history.replaceState(null, '', location.pathname + location.search); }
  const ok = navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  if (!ok) { $('#enter').disabled = true; $('#enter').textContent = 'Open this page in the Quest browser'; }
  if (params.has('emulate')) window.__hw = { core, get tracker() { return ensureTracker(); }, V, speedCard, input, S, panels, get paper() { return core.paper; }, marksGroup, reportPanel, drawMarks, visHolder, layout, onCheck, openExplain, dirtyAll, AI, scene, camera, renderer, toggleWatch, makeModel, openBoard, startQuiz, logMistake, mistakes, weakSpots, side, makePlan, startHandIn, buildVisual, get visual() { return visual; }, set visual(v) { visual = v; } };
})();
