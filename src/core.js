// The core flow from his spec: plan the session -> her notes + the assignment around the book -> follow the
// question he's on -> "I'm stuck" writes the next step on his paper in her method -> lesson mode -> other subjects.
import * as THREE from 'three';
import * as AI from './ai.js';
import * as GC from './classroom.js';
import { Book } from './book.js';
import { Paper } from './paper.js';
import { Voice, parse } from './voice.js';

export function initCore(X) {
  const { S, mk, C, font, para, rrect, wrap, click, dirtyAll, scene, V, video, buildVisual, visHolder, loadImg, place } = X;
  const book = new Book(), paper = new Paper(scene); paper.camera = X.camera;
  const K = S.core = {
    phase: 'start', heard: '', heardCmd: false, voiceState: 'off', plan: null, planBusy: '', planText: '',
    notes: { pages: [], page: 0, method: null, label: '', busy: '', err: '', fallback: '' },
    q: { n: null, override: null, busy: '', text: '', why: '', err: '', pending: null, crop: null },
    lesson: null, sub: { busy: '', out: '' }, explain: null,
  };
  const subject = () => K.plan?.subject || 'math';
  const range = () => (K.plan?.questions || []).map(Number).filter((n) => !isNaN(n));

  /* ---------------- voice ---------------- */
  /* ---------------- ambient gate: wake word, sleep window, dictation caption ----------------
     The app is ambient now: no panels at boot, the orb is the interface. Utterances only act after the
     wake phrase ("hey ember"); the window stays open 25 s after each utterance and closes on its own or
     on a sleep phrase. K.gated carries the wake-stripped text to the command/talk dispatch that
     voice.js fires right after onText. */
  const AMB = { awake: false, until: 0 };
  const wakeRe = /\b(hey|hi|ok|okay|yo)?\s*ember\b/i;
  const sleepRe = /\b(go to sleep|good ?night|bye ember|sleep ember|that'?s all for now)\b/i;
  const amb = () => X.ambient;
  function ambState() {
    if (AI.speaking) return 'speaking';
    if (voice.state === 'hearing') return 'listening';
    if (voice.state === 'thinking') return 'thinking';
    return AMB.awake ? 'idle' : 'asleep';
  }
  function syncAmb() { amb()?.setState(ambState()); }
  function wake() { AMB.awake = true; AMB.until = performance.now() + 25000; amb()?.setState('wake'); amb()?.caption({ status: 'listening — talk' }); syncAmb(); }
  function sleepNow() { AMB.awake = false; AI.stopSpeaking(); amb()?.caption({ status: 'asleep — say "hey ember"', you: '', ai: '' }); syncAmb(); }
  const voice = new Voice({
    onState: (s) => { K.voiceState = s; X.dock.dirty = true; startPanel.dirty = true; syncAmb(); },
    onText: (t, cmd, err) => {
      if (!err && t) {
        const low = t.toLowerCase();
        if (!AMB.awake) {
          if (!wakeRe.test(low)) { K.gated = 'drop'; return; } // asleep: only the wake phrase gets through
          wake();
          const rest = t.replace(wakeRe, '').trim();
          K.gated = rest ? { t: rest, cmd: parse(rest) } : 'drop';
        } else {
          if (sleepRe.test(low)) { K.gated = 'drop'; sleepNow(); return; }
          AMB.until = performance.now() + 25000;
          amb()?.caption({ you: t });
          K.gated = { t, cmd };
        }
      }
      const g = K.gated;
      if (g === 'drop') return; // wake-only phrase (or asleep chatter): nothing downstream runs
      const gt = g && g.t ? g.t : t, gc = g && g.cmd !== undefined ? g.cmd : cmd;
      K.heard = err ? '' : gt; K.heardCmd = !!gc; K.heardAt = performance.now(); X.dock.dirty = true; startPanel.dirty = true;
      // a question is waiting for his answer: whatever he says is the answer (not a command)
      if (!err && gt && K.lesson?.waiting && (!gc || gc.type === 'plan' || gc.type === 'ask')) { K.heardCmd = true; K.gated = 'consumed'; lessonAnswer(gt); }
      else if (!err && gt && K.explain?.waiting && (!gc || (!gc.stop && gc.type !== 'clear'))) { K.heardCmd = true; K.explain.lastSpoken = gt; K.gated = 'consumed'; explainAnswer(gt); } // explain-out-loud: while it waits, her words ARE the answer
      else if (!err && gt && !gc && K.phase === 'start') { K.heardCmd = true; K.gated = 'consumed'; talkTo(gt); } // unrecognised words at the start are a conversation, not a failed plan
    },
    onCommand: (cmd) => { const g = K.gated; K.gated = null; if (g === 'drop' || g === 'consumed') return; if (!AMB.awake) return; command(g && g.cmd !== undefined ? g.cmd : cmd); },
    onTalk: (t) => { const g = K.gated; K.gated = null; if (g === 'drop' || g === 'consumed') return; if (!AMB.awake) return; talkTo(g && g.t ? g.t : t); },
  });
  function command(c) {
    click(1500);
    if (c.type === 'clear') return X.toggleClear?.();
    if (c.type === 'quiz') return X.openQuiz?.(); // practice works without a session: the weak-spot list is its own thing
    if (c.type === 'report') return X.openReport?.(); // the session report works any time, even mid-plan
    if (c.type === 'gc') return X.openGc?.(); // Classroom works any time, even mid-plan
    if (c.type === 'gcLesson') return X.openGcLesson?.(c.text);
    if (c.type === 'explain') return c.stop ? stopExplain() : startExplain(); // explain-out-loud works any time too
    if (c.type === 'recenter') return X.recenter?.(); // bring the panels back in front of me, any time
    if (c.type === 'watch') return X.startWatch?.(); // watch mode is opt-in now: the paper-watcher never auto-fires
    if (c.type === 'unwatch') return X.stopWatch?.();
    if (c.type === 'settings') return X.openSettings?.();
    if (c.type === 'pair') return X.openKey?.();
    if (c.type === 'dock') return X.toggleDock?.();
    if (K.phase === 'start' && (c.type === 'plan' || c.type === 'ask' || c.type === 'lesson')) return planFrom(c.text || c.type);
    if (K.phase === 'start' && c.type === 'yes' && K.plan) return begin();
    if (K.phase === 'start') return AI.speak('First tell me what homework you are doing, like: page 142, questions 5 to 12.'); // before the session starts only plan talk counts
    switch (c.type) {
      case 'next': return nextStep(false);
      case 'finish': return nextStep(true);
      case 'check': return X.onCheck();
      case 'question': K.q.override = String(c.n); return refreshQuestion(true);
      case 'nextQuestion': { const r = range(), i = r.indexOf(+K.q.n); K.q.override = String(r[Math.min(r.length - 1, i + 1)] ?? ''); return refreshQuestion(true); }
      case 'clear': return X.toggleClear?.();
      case 'paper': return startCalibration();
      case 'erase': paper.erase(); K.q.why = ''; return (questionPanel.dirty = true);
      case 'lesson': return startLesson();
      case 'quiz': return X.openQuiz?.();
      case 'report': return X.openReport?.();
      case 'gc': return X.openGc?.();
      case 'gcLesson': return X.openGcLesson?.(c.text);
      case 'yes': case 'no': if (K.lesson?.waiting) return lessonAnswer(c.text || c.type); if (c.type === 'no' && S.ex) return X.openExplain(S.exResult, S.exItem, 'different'); return;
      case 'ask': if (K.lesson?.waiting) return; if (subject() !== 'math') return subjectHelp(c.text); return explainHerWay(X.pointText?.() ? c.text + ' — the line I am pointing at reads: ' + X.pointText() : c.text);
      case 'plan': return;
    }
  }

  /* ---------------- free-form conversation (anything parse() didn't match) ---------------- */
  const actCmd = (a) => { const q = /^question:(\d+)$/.exec(a); return q ? { type: 'question', n: q[1] } : { type: a, text: '' }; };
  const chatCtx = () => ({ phase: K.phase, subject: subject(), task: K.assign?.title || K.plan?.summary || null, book: K.plan?.book ?? K.bookTold ?? null, page: K.plan?.page ?? null, questions: range(), current: K.q.n || null, lessonWaiting: !!K.lesson?.waiting, asked: !!K.greeted });
  async function talkTo(t) {
    if (K.explain?.lastSpoken === t) return; // the explain loop already consumed this utterance
    if (K.lesson?.waiting) return lessonAnswer(t);
    if (/book|worksheet|on screen|online|pdf|textbook/i.test(t)) K.bookTold = t.slice(0, 80); // he answered the book question
    K.heardCmd = true; X.dock.dirty = true;
    amb()?.caption({ status: 'thinking' });
    try { const r = await AI.talk(chatCtx(), t); console.info('[talk]', JSON.stringify(r)); if (r.say) { amb()?.caption({ ai: r.say }); AI.speak(r.say); } if (r.act && K.phase !== 'start') command(actCmd(r.act)); } // at the start the words alone carry the conversation
    catch (e) { K.voiceErr = e.message; X.dock.dirty = true; }
  }

  /* ---------------- explain-out-loud: she explains a problem aloud, the AI probes until it holds ---------------- */
  function startExplain() {
    const topic = K.q.text || K.assign?.title || 'the question you are on';
    K.explain = { active: true, waiting: true, round: 0, max: 4, topic, log: [], lastSpoken: '' };
    X.dock.dirty = true; dirtyAll();
    AI.speak(`Okay — explain ${topic} to me out loud, in your own words. Go.`);
  }
  function stopExplain() { if (!K.explain) return; K.explain = null; X.dock.dirty = true; dirtyAll(); AI.speak('Explanation stopped. Back to work.'); }
  async function explainAnswer(said) {
    const E = K.explain; if (!E?.waiting) return;
    E.waiting = false; E.round++; E.log.push(said); X.dock.dirty = true;
    const j = await AI.explainJudge({ question: E.topic, method: K.notes?.method || '', log: E.log.slice(0, -1), said, round: E.round, max: E.max })
      .catch(() => ({ verdict: 'hole', say: 'The AI dropped out for a second — say that again?', nextQ: '' }));
    S.stats.expl = S.stats.expl || { solid: 0, hole: 0 };
    if (j.verdict === 'solid') { S.stats.expl.solid++; K.explain = null; }
    else { S.stats.expl.hole++; if (E.round >= E.max) K.explain = null; else E.waiting = true; }
    X.dock.dirty = true; dirtyAll();
    AI.speak(j.say || 'Hmm — say that again?');
  }

  /* ---------------- panels ---------------- */
  const chip = (p, id, x, y, label, fn, opt) => { p.button(id, x, y, Math.min(560, 60 + label.length * 17), 74, label, fn, { px: 26, ...opt }); };

  // 1. session start: say it, or pick
  const startPanel = mk({ w: 0.72, h: 0.5, minH: 0.36, title: 'Today', render(ctx, p) {
    const W = p.W, x = 44, maxW = W - 88; let y = 92;
    y = para(ctx, 'What do you want to get done?', x, y, maxW, 46, C.text, 1.2, 700) + 6;
    // listening line: a live level bar + the words it heard
    const lv = Math.min(1, voice.level * 18), st = K.voiceState;
    rrect(ctx, x, y + 6, 14, 30, 7); ctx.fillStyle = st === 'hearing' ? C.teal : st === 'thinking' ? C.amber : 'rgba(255,255,255,0.25)'; ctx.fill();
    rrect(ctx, x + 24, y + 16, 160 * (st === 'hearing' ? lv : 0.05) + 6, 10, 5); ctx.fillStyle = C.teal; ctx.fill();
    const hint = st === 'muted' ? 'Voice is muted' : st === 'thinking' ? 'Got it, thinking…' : K.heard ? `"${K.heard}"` : 'Say it, like "math homework, page 142, 5 to 12, with today\'s notes"';
    y = para(ctx, hint, x + 200, y + 4, maxW - 200, 28, K.heard ? C.text : C.dim, 1.3, K.heard ? 600 : 500) + 18;
    if (K.planBusy) { p.shimmerRect = { x: 24, y: y - 6, w: W - 48, h: 110 }; y = para(ctx, K.planBusy, x, y, maxW, 30, C.amber, 1.3, 600) + 20; }
    if (K.plan) {
      rrect(ctx, x, y, maxW, 150, 22); ctx.fillStyle = 'rgba(63,193,176,0.13)'; ctx.fill(); ctx.strokeStyle = C.teal; ctx.lineWidth = 2; ctx.stroke();
      para(ctx, K.plan.summary || 'Your plan', x + 24, y + 18, maxW - 300, 34, C.text, 1.2, 700);
      para(ctx, K.planText || '', x + 24, y + 70, maxW - 300, 24, C.dim, 1.3);
      p.button('go', W - x - 250, y + 34, 226, 84, K.autoGo ? `Start ${Math.ceil(K.autoGo)}` : 'Start', begin, { kind: 'primary' });
      y += 170;
    } else {
      // pick instead of speaking: upcoming work first, then modes
      const up = suggestions().slice(0, 3);
      ctx.font = font(24, 700); ctx.fillStyle = C.dim; ctx.textBaseline = 'top'; if (up.length) { ctx.fillText('DUE SOON', x, y); y += 36; }
      for (const a of up) { p.button('sg' + a.id, x, y, maxW, 76, `${a.course} · ${a.title}${a.due ? ' · ' + X.fmtDate(a.due) : ''}`, () => planFrom(`homework: ${a.title}`, a.id), { px: 26 }); y += 88; }
      y += 6; let cx = x;
      for (const [id, label, said] of [['m1', 'Math homework', 'math homework'], ['m2', 'Learn a math lesson', 'math lesson from her notes'], ['m3', 'English', 'english reading and essay'], ['m4', 'Something else', 'other subject study']]) {
        const cw = Math.min(560, 60 + label.length * 17);
        if (cx > x && cx + cw > x + maxW) { cx = x; y += 88; } // wrap to a new row instead of overflowing the panel edge
        chip(p, id, cx, y, label, () => planFrom(said));
        cx += cw + 14;
      }
      y += 92;
    }
    p.button('mute', x, y, 230, 66, voice.muted ? 'Unmute voice' : 'Mute voice', () => voice.mute(!voice.muted), { px: 24 });
    p.wantH = y + 100;
  } });

  // 2. her notes
  const notesPanel = mk({ w: 0.5, h: 0.72, minH: 0.3, title: 'Her notes', render(ctx, p) {
    const W = p.W, x = 34, maxW = W - 68, N = K.notes; let y = 92;
    if (N.label) y = para(ctx, N.label, x, y, maxW, 28, C.text, 1.25, 700) + 4;
    if (N.fallback) y = para(ctx, N.fallback, x, y, maxW, 24, C.amber, 1.3, 600) + 8;
    if (N.busy) { p.shimmerRect = { x: 20, y: y - 6, w: W - 40, h: 90 }; y = para(ctx, N.busy, x, y, maxW, 26, C.amber, 1.3, 600) + 10; }
    if (N.err) y = para(ctx, N.err, x, y, maxW, 24, C.coral, 1.3) + 8;
    const img = N.pages[N.page];
    if (img) {
      const ih = Math.min(p.H - y - 120, maxW * img.height / img.width);
      ctx.fillStyle = C.paper; rrect(ctx, x, y, maxW, ih, 14); ctx.fill(); ctx.save(); rrect(ctx, x, y, maxW, ih, 14); ctx.clip();
      const s2 = Math.min(maxW / img.width, ih / img.height); ctx.drawImage(img, x + (maxW - img.width * s2) / 2, y, img.width * s2, img.height * s2); ctx.restore();
      y += ih + 14;
    } else if (!N.busy) y = para(ctx, 'No notes open. Say "scan notes" while looking at her notes in your binder, or pick a post in Classroom.', x, y, maxW, 26, C.dim) + 10;
    const by = p.H - 104, n = N.pages.length;
    if (n > 1) { p.button('np', x, by, 100, 76, '‹', () => { N.page = (N.page + n - 1) % n; notesPanel.dirty = true; }); p.button('nn', x + 110, by, 100, 76, '›', () => { N.page = (N.page + 1) % n; notesPanel.dirty = true; }); }
    p.button('scan', x + (n > 1 ? 224 : 0), by, 210, 76, 'Scan notes', scanNotes, { px: 25 });
    if (N.method?.sections?.length) p.button('teach', W - x - 240, by, 240, 76, 'Teach me this', startLesson, { kind: 'primary', px: 25 });
  } });

  // 3. the assignment, with every question's state
  const assignPanel = mk({ w: 0.46, h: 0.5, minH: 0.28, title: 'Assignment', render(ctx, p) {
    const W = p.W, x = 34, maxW = W - 68, a = K.assign; let y = 92;
    if (!K.plan) return;
    y = para(ctx, a ? a.title : K.plan.summary, x, y, maxW, 30, C.text, 1.25, 700);
    if (a) { ctx.font = font(22, 500); ctx.fillStyle = C.dim; ctx.fillText(`${a.course}${a.due ? ' · due ' + X.fmtDate(a.due) : ''}`, x, y + 4); y += 40; if (a.text) y = para(ctx, a.text, x, y, maxW, 22, C.dim, 1.3) + 8; }
    const r = range();
    if (r.length) {
      if (K.plan.page) { ctx.font = font(24, 700); ctx.fillStyle = C.dim; ctx.fillText(`PAGE ${K.plan.page}`, x, y + 6); y += 44; }
      const done = book.current(r, S.results).done, per = Math.floor(maxW / 92);
      r.forEach((n, i) => {
        const cx = x + (i % per) * 92, cy = y + Math.floor(i / per) * 92, isCur = String(n) === K.q.n, isDone = done.has(String(n));
        ctx.beginPath(); ctx.arc(cx + 38, cy + 38, 34, 0, 7); ctx.fillStyle = isDone ? 'rgba(127,191,138,0.25)' : isCur ? C.amber : 'rgba(255,255,255,0.08)'; ctx.fill();
        ctx.font = font(30, 700); ctx.fillStyle = isCur ? '#2a1c00' : isDone ? C.sage : C.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(isDone ? '✓' : n, cx + 38, cy + 39); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        p.region('qq' + n, cx, cy, 76, 76, () => { K.q.override = String(n); refreshQuestion(true); });
      });
      y += Math.ceil(r.length / per) * 92 + 10;
    }
    p.button('key', x, y + 4, 260, 70, X.keyVisible() ? 'Hide answer key' : 'Answer key', X.toggleKey, { px: 24 });
    p.wantH = y + 100;
  } });

  // 4. the question he's on (from the book), and the step help
  const questionPanel = mk({ w: 0.66, h: 0.4, minH: 0.26, title: 'Question', render(ctx, p) {
    const W = p.W, x = 40, maxW = W - 80, Q = K.q; let y = 92;
    if (paper.calib) { // setup: three touches, with a drawn page showing which corner
      y = para(ctx, 'So I can write on your paper', x, y, maxW, 34, C.text, 1.2, 700) + 6;
      y = para(ctx, `Touch the ${paper.calibStep} corner of your page with one fingertip and hold still for a moment.`, x, y, maxW, 28, C.amber, 1.3, 600) + 14;
      const pw = 170, ph = 220, px0 = x + 10, py0 = y; ctx.fillStyle = C.paper; rrect(ctx, px0, py0, pw, ph, 8); ctx.fill();
      const pts = [[px0, py0], [px0 + pw, py0], [px0, py0 + ph]];
      pts.forEach(([cx, cy], i) => { ctx.beginPath(); ctx.arc(cx, cy, i === paper.calib.k ? 18 : 10, 0, 7); ctx.fillStyle = i < paper.calib.k ? C.sage : i === paper.calib.k ? C.amber : 'rgba(0,0,0,0.25)'; ctx.fill(); });
      p.button('cx', x + 220, py0 + 140, 200, 70, 'Cancel', () => { paper.calib = null; Q.pending = null; questionPanel.dirty = true; }, { px: 24 });
      p.wantH = py0 + ph + 50; return;
    }
    const n = Q.n;
    ctx.font = font(30, 700); ctx.fillStyle = C.amber; ctx.textBaseline = 'top';
    ctx.fillText(n ? `#${n}${K.plan?.page ? `  ·  p.${K.plan.page}` : ''}` : (K.plan?.summary || ''), x, y);
    if (K.notes.method) { ctx.font = font(22, 600); ctx.fillStyle = C.dim; ctx.textAlign = 'right'; ctx.fillText(`her way: ${K.notes.method.lesson || K.notes.label}`.slice(0, 48), W - 40, y + 6); ctx.textAlign = 'left'; }
    y += 50;
    if (Q.text) y = para(ctx, Q.text, x, y, maxW, 34, C.text, 1.3, 600) + 10;
    else y = para(ctx, n ? (book.page === K.plan?.page ? `Looking for #${n} on the page…` : `Open your book to page ${K.plan?.page} and look at it. I'll find #${n}.`) : 'Look at your book and paper.', x, y, maxW, 28, C.dim) + 10;
    if (Q.busy) { p.shimmerRect = { x: 24, y: y - 4, w: W - 48, h: 110 }; y = para(ctx, Q.busy, x, y, maxW, 28, C.amber, 1.3, 600) + 10; }
    if (Q.err) y = para(ctx, Q.err, x, y, maxW, 26, C.coral, 1.3) + 8;
    if (Q.why) { ctx.font = font(22, 700); ctx.fillStyle = C.teal; ctx.fillText('WHY (HER WAY)', x, y); y = para(ctx, Q.why, x, y + 30, maxW, 28, C.text, 1.3) + 10; }
    const by = y + 6;
    p.button('nx', x, by, 250, 80, 'Next step', () => nextStep(false), { kind: 'primary', disabled: !!Q.busy, px: 27 });
    p.button('fin', x + 264, by, 230, 80, 'Finish it', () => nextStep(true), { disabled: !!Q.busy, px: 27 });
    p.button('exp', x + 508, by, 250, 80, 'Explain', () => explainHerWay(), { disabled: !!Q.busy, px: 27 });
    if (paper.writings.length) p.button('er', W - 40 - 150, by, 150, 80, 'Erase', () => { paper.erase(); Q.why = ''; questionPanel.dirty = true; }, { px: 25 });
    p.wantH = by + 120;
  } });

  // 5. lesson mode
  const lessonPanel = mk({ w: 0.7, h: 0.6, minH: 0.4, title: 'Lesson', render(ctx, p) {
    const W = p.W, x = 44, maxW = W - 88, L = K.lesson; let y = 92; if (!L) return;
    const secs = K.notes.method?.sections || [];
    secs.forEach((s, i) => { ctx.beginPath(); ctx.arc(x + 12 + i * 34, y + 12, i === L.k ? 10 : 7, 0, 7); ctx.fillStyle = i < L.k ? C.teal : i === L.k ? C.amber : 'rgba(255,255,255,0.2)'; ctx.fill(); });
    ctx.font = font(24, 600); ctx.fillStyle = C.dim; ctx.textBaseline = 'top'; ctx.fillText(`${secs[L.k]?.title || ''}  ·  part ${L.k + 1} of ${secs.length}`, x + 20 + secs.length * 34, y); y += 46;
    const part = L.part || {};
    if (L.busy && !part.say) { p.shimmerRect = { x: 24, y: y - 4, w: W - 48, h: 100 }; y = para(ctx, L.busy, x, y, maxW, 30, C.amber, 1.3, 600) + 10; }
    if (part.say) y = para(ctx, part.say, x, y, maxW, 32, C.text, 1.35, 500) + 14;
    const steps = (part.steps || []).slice(0, 6);
    const revKey = `${L.k}|${(part.say || '').length}`;
    if (p._revKey !== revKey) { p._revKey = revKey; p._revT = performance.now(); }
    const hs = steps.map((st) => { ctx.font = font(32, 600); return wrap(ctx, st.do, maxW - 48).length * 42 + 24; });
    steps.forEach((st, i) => {
      const a = Math.min(1, Math.max(0, (performance.now() - p._revT - i * 420) / 260)); // cards slide+fade in one by one
      if (a < 1) p.dirty = true; // keep redrawing until the last card has landed
      if (a > 0) {
        ctx.save(); ctx.globalAlpha = a; ctx.translate(0, (1 - a) * 18);
        rrect(ctx, x, y, maxW, hs[i], 14); ctx.fillStyle = C.cardFill; ctx.fill();
        ctx.fillStyle = C.teal; rrect(ctx, x, y, 6, hs[i], 3); ctx.fill(); // left spine: reads as a step in a sequence
        para(ctx, st.do, x + 24, y + 12, maxW - 48, 32, C.cardInk, 1.3, 600);
        ctx.restore();
      }
      y += hs[i] + 6;
      if (st.why) { if (a > 0.9) { ctx.save(); ctx.globalAlpha = a; y = para(ctx, st.why, x + 10, y, maxW - 10, 24, C.dim, 1.3) + 10; ctx.restore(); } else y += 36; }
    });
    if (part.check?.question) {
      ctx.font = font(24, 700); ctx.fillStyle = C.amber; ctx.fillText('YOUR TURN (say your answer)', x, y + 6); y = para(ctx, part.check.question, x, y + 40, maxW, 32, C.text, 1.3, 600) + 8;
      if (L.reply) { // coach card: green praise or a coral "let's fix this bit" — never a plain line of text
        const good = !!L.ok, cc = good ? C.sage : C.coral;
        ctx.font = font(28, 600); const wl = wrap(ctx, L.reply, maxW - 56); const hh = wl.length * 38 + 66;
        rrect(ctx, x, y, maxW, hh, 16); ctx.fillStyle = good ? 'rgba(122,220,160,0.10)' : 'rgba(255,107,129,0.10)'; ctx.fill();
        ctx.strokeStyle = cc; ctx.lineWidth = 2; ctx.stroke();
        ctx.font = font(24, 700); ctx.fillStyle = cc; ctx.fillText(good ? '✓ NICE — that\'s the idea' : '↺ COACH — let\'s fix this bit', x + 24, y + 14);
        para(ctx, L.reply, x + 24, y + 50, maxW - 48, 28, C.text, 1.3, 600);
        y += hh + 12;
      }
    }
    const by = y + 10;
    p.button('lb', x, by, 200, 76, '‹ Back', () => lessonGo(L.k - 1), { disabled: L.k === 0, px: 25 });
    p.button('ln', x + 214, by, 260, 76, L.ok || !part.check ? 'Next part ›' : 'Skip ›', () => lessonGo(L.k + 1), { kind: L.ok ? 'primary' : 'normal', px: 25 });
    p.button('ld', x + 488, by, 300, 76, 'Explain differently', () => lessonGo(L.k, true), { px: 25 });
    p.button('lx', W - x - 150, by, 150, 76, 'Close', () => { K.lesson = null; AI.stopSpeaking(); lessonPanel.show(false); questionPanel.show(K.plan?.mode !== 'lesson'); X.clearVisual(); dirtyAll(); }, { px: 25 });
    p.wantH = by + 110;
  } });

  // 6. other subjects
  const subjectPanel = mk({ w: 0.66, h: 0.5, minH: 0.3, title: 'Study', render(ctx, p) {
    const W = p.W, x = 40, maxW = W - 80, U = K.sub; let y = 92;
    const mode = K.plan?.mode || 'study', sub = subject();
    y = para(ctx, `${sub[0].toUpperCase() + sub.slice(1)} · ${mode}`, x, y, maxW, 30, C.amber, 1.2, 700) + 8;
    if (U.busy) { p.shimmerRect = { x: 24, y: y - 4, w: W - 48, h: 100 }; y = para(ctx, U.busy, x, y, maxW, 28, C.amber, 1.3, 600) + 10; }
    p.glyph = { math: '∑', english: 'Aa', science: '⚛', history: '⌛' }[sub] || '✎'; // the panel wears its subject's symbol
    if (U.out) {
      const paras = U.out.split(/\n+/).filter((s) => s.trim());
      if (p._revKey !== U.out.length) { p._revKey = U.out.length; p._revT = performance.now(); }
      paras.forEach((s, i) => {
        const a = Math.min(1, Math.max(0, (performance.now() - p._revT - i * 380) / 300));
        if (a < 1) p.dirty = true;
        ctx.font = font(28, 500); const wl = wrap(ctx, s, maxW - 40); const hh = wl.length * 28 * 1.4 + 18;
        if (a > 0) { ctx.save(); ctx.globalAlpha = a; ctx.translate(0, (1 - a) * 16);
          ctx.fillStyle = C.amber; rrect(ctx, x, y + 3, 5, hh - 6, 3); ctx.fill(); // one idea per card, left bar marks it
          para(ctx, s, x + 20, y + 4, maxW - 40, 28, C.text, 1.4); ctx.restore(); }
        y += hh + 10;
      });
      y += 4;
    } else if (!U.busy) y = para(ctx, mode === 'essay' ? 'Write, then say "check my writing" or press the button. I\'ll give feedback on thesis, evidence and structure, never rewrite it for you.' : 'Look at the page and ask anything, like "what does this paragraph mean?"', x, y, maxW, 28, C.dim) + 12;
    const by = y + 4;
    p.button('s1', x, by, 330, 80, mode === 'essay' ? 'Check my writing' : 'Explain this page', () => subjectHelp(''), { kind: 'primary', px: 26 });
    p.button('s2', x + 344, by, 220, 80, 'Ask (voice)', X.onAsk, { px: 26 });
    p.wantH = by + 120;
  } });

  // each panel wears its own colour + symbol so the chrome says what the panel holds
  questionPanel.glyph = '#'; questionPanel.accent = C.teal;
  lessonPanel.glyph = '∴'; lessonPanel.accent = C.teal;
  subjectPanel.glyph = '✎'; subjectPanel.accent = C.amber;
  notesPanel.glyph = '§'; notesPanel.accent = C.amber;
  assignPanel.glyph = '✓'; assignPanel.accent = C.sage;
  [startPanel, notesPanel, assignPanel, questionPanel, lessonPanel, subjectPanel].forEach((q) => q.show(false));

  /* ---------------- layout ---------------- */
  function layoutCore(head, yaw) {
    place(startPanel, 0, 0.78, 0.06, head, yaw);
    place(questionPanel, 0, 0.74, 0.1, head, yaw);
    place(lessonPanel, 0, 0.78, 0.12, head, yaw);
    place(subjectPanel, 0, 0.74, 0.1, head, yaw);
    place(notesPanel, 42, 0.74, 0.04, head, yaw);
    place(assignPanel, -40, 0.72, 0.06, head, yaw);
  }

  /* ---------------- 1. session start ---------------- */
  function suggestions() {
    const now = Date.now();
    return (S.gc.list.length ? S.gc.list : GC.cached()).filter((i) => i.type === 'work' && !i.done && (!i.due || i.due > now - 864e5))
      .sort((a, b) => (a.due || 9e15) - (b.due || 9e15));
  }
  async function planFrom(said, pickedId) {
    K.planBusy = 'Working out your plan…'; K.heard = said; startPanel.dirty = true;
    try {
      const as = suggestions().slice(0, 12).map((a) => ({ id: a.id, title: a.title, text: a.text, course: a.course, due: a.due ? a.due.toISOString().slice(0, 10) : null }));
      const plan = await AI.parseSession(said, as); if (pickedId) plan.assignmentId = pickedId;
      K.plan = plan; K.assign = suggestions().find((a) => a.id === plan.assignmentId) || null;
      const notes = findNotes(plan);
      K.planText = [K.assign ? `Assignment: ${K.assign.title}` : '', plan.useNotes === 'none' ? 'No notes' : notes ? `Her notes: ${notes.title}${notes.today ? '' : ' (her latest for this class)'}` : 'Her notes: none posted, I\'ll ask', plan.page ? `Book: p.${plan.page}` : ''].filter(Boolean).join('  ·  ');
      K.notesPick = notes;
      // considerate auto-start: he sees the plan, can change it, otherwise it begins
      K.autoGo = 3; const t0 = performance.now(), tick = () => { if (!K.autoGo) return; K.autoGo = 3 - (performance.now() - t0) / 1000; startPanel.dirty = true; if (K.autoGo <= 0) { K.autoGo = 0; begin(); } else setTimeout(tick, 200); }; tick();
    } catch (e) { K.planText = e.message; }
    K.planBusy = ''; startPanel.dirty = true;
  }
  function findNotes(plan) {
    const course = K.assign?.courseId, list = (S.gc.list.length ? S.gc.list : GC.cached()).filter((i) => (i.type === 'material' || i.type === 'post') && i.files?.some((f) => f.kind === 'drive') && (!course || i.courseId === course) && !i.key);
    if (!list.length) return null;
    list.sort((a, b) => b.updated - a.updated);
    const today = list.find((i) => Date.now() - i.updated < 2 * 864e5 && /note|lesson|slides|example|class/i.test(i.title + ' ' + (i.text || '')));
    return today ? { ...today, today: true } : { ...list[0], today: false };
  }
  async function begin() {
    if (!K.plan || K.phase !== 'start') return; K.autoGo = 0;
    K.phase = 'work'; startPanel.show(false); click(1800);
    const sub = subject(), mode = K.plan.mode;
    X.tracker().subject = subject;
    notesPanel.show(true); assignPanel.show(sub === 'math' && mode !== 'lesson');
    questionPanel.show(false); subjectPanel.show(false); lessonPanel.show(false); // the centre slot holds exactly one panel
    if (sub === 'math' && mode === 'lesson') { lessonPanel.show(true); loadNotes().then(() => startLesson()); }
    else if (sub === 'math') { questionPanel.show(true); loadNotes(); refreshQuestion(true); }
    else { subjectPanel.show(true); loadNotes(); }
    X.checkPanelShow(false); dirtyAll();
  }

  /* ---------------- 3. her method ---------------- */
  async function loadNotes() {
    const N = K.notes, pick = K.notesPick;
    if (K.plan?.useNotes === 'none') { N.label = 'Not using notes today'; return; }
    if (!pick) {
      const files = JSON.parse(localStorage.getItem('hw.method.files') || 'null');
      if (files) { N.method = files; N.label = `Your notes files: ${files.source}`; N.fallback = `Using the notes you added on the start page (${files.lesson || 'lesson'}). Her steps: ${(files.steps || []).slice(0, 4).join(' → ')}`; notesPanel.dirty = true; return; }
      const prev = latestMethod();
      if (prev) { N.method = prev; N.label = prev.source; N.fallback = `She didn't post notes for this. Using her earlier notes for this class (${prev.lesson || prev.source}).`; }
      else N.fallback = 'She didn\'t post notes for this, and I don\'t have earlier ones. Look at her notes in your binder and press "Scan notes", or I\'ll teach the standard way and say so.';
      notesPanel.dirty = true; return;
    }
    N.label = pick.title + (pick.today ? '' : ' (her latest for this class)'); N.fallback = pick.today ? '' : 'No notes posted today: using her most recent ones for this class.';
    N.busy = 'Opening her notes…'; notesPanel.dirty = true;
    try {
      const f = pick.files.find((x) => x.kind === 'drive'), imgs = await X.loadDriveImages(f.id);
      N.pages = imgs; N.page = 0; N.busy = 'Learning her method from these notes…'; notesPanel.dirty = true;
      const cached = localStorage.getItem('hw.method.' + f.id);
      N.method = cached ? JSON.parse(cached) : await AI.learnMethod(imgs.map((im) => imgUrl(im)), pick.title);
      N.method.courseId = pick.courseId; N.method.at = pick.updated?.valueOf?.() || Date.now();
      localStorage.setItem('hw.method.' + f.id, JSON.stringify(N.method));
      N.busy = '';
    } catch (e) { N.busy = ''; N.err = e.message; }
    dirtyAll();
  }
  function latestMethod() {
    const course = K.assign?.courseId; let best = null;
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!k.startsWith('hw.method.')) continue; try { const m = JSON.parse(localStorage.getItem(k)); if ((!course || m.courseId === course) && (!best || m.at > best.at)) best = m; } catch {} }
    return best;
  }
  async function scanNotes() {
    const N = K.notes; N.busy = 'Reading the notes in front of you…'; notesPanel.dirty = true;
    try {
      const a = await V.analyze(video, true); if (!a) throw new Error('The camera is not giving pictures.');
      const url = V.pageCrop(a, 1300, 0.88); N.pages.push(await loadImg(url)); N.page = N.pages.length - 1;
      N.method = await AI.learnMethod([url], 'Notes from your binder'); N.method.at = Date.now(); N.method.courseId = K.assign?.courseId;
      localStorage.setItem('hw.method.scan' + Date.now(), JSON.stringify(N.method));
      N.label = 'Notes from your binder'; N.fallback = ''; N.busy = '';
    } catch (e) { N.busy = ''; N.err = e.message; }
    dirtyAll();
  }
  const imgUrl = (im) => { const c = document.createElement('canvas'), k = Math.min(1, 1300 / im.width); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.85); };

  /* ---------------- 2. find + follow the question ---------------- */
  function refreshQuestion(force) {
    if (!K.plan || subject() !== 'math') return;
    const T = X.tracker(), r = range();
    const learned = book.update(T.printed(), K.plan.page, r);
    const cur = K.q.override || book.current(r, S.results).n;
    if (cur !== K.q.n || learned || force) {
      if (cur !== K.q.n && K.q.n) { K.q.why = ''; click(2000); } // moved on to the next question
      K.q.n = cur; K.q.text = cur ? book.question(cur, K.plan.page) : '';
      if (K.q.override && book.current(r, S.results).n === K.q.override) K.q.override = null;
      questionPanel.dirty = assignPanel.dirty = true;
    }
  }

  /* ---------------- 4. next step on his paper ---------------- */
  function startCalibration(then) { paper.startCalibration(); K.q.pending = then || null; questionPanel.show(true); questionPanel.dirty = true; }
  async function nextStep(all) {
    const Q = K.q; if (Q.busy) return;
    if (!paper.ready) return startCalibration(() => nextStep(all));
    Q.busy = all ? 'Working out the rest, her way…' : 'Working out your next step, her way…'; Q.err = ''; questionPanel.dirty = true;
    const T = X.tracker(), res = S.results.find((r) => String(parseInt(r.n, 10)) === Q.n) || S.results.filter((r) => r.from >= 0).sort((a, b) => b.from - a.from)[0];
    const mine = res ? problemLines(res) : T.pageLines().slice(-6);
    const theirs = mine.map((k) => k.text).filter(Boolean);
    if (!Q.text && !res && !theirs.length) { Q.busy = ''; AI.speak('I cannot see a question on the page yet. Write it down, or tell me what you are working on.'); return; } // no question on the page: ask, don't scribble
    const frameLines = T.written().filter((l) => mine.includes(l.known));
    let slot = paper.nextSlot(T.last, frameLines.length ? frameLines : T.written().slice(-4)); K.q.lastSlot = slot && { ...slot, lines: frameLines.length, theirs };
    try {
      let writing = Promise.resolve(), wrote = 0, shown = 0;
      const steps = await AI.nextLines({ question: Q.text || (res ? `#${res.n}` : ''), lines: theirs, method: K.notes.method, all }, (t) => {
        // start the pen on line 1 the moment it is complete; keep streaming the rest
        const done = t.slice(0, t.lastIndexOf('\n') + 1), ls = AI.parseSteps(done).map((x) => x.line).filter(Boolean); // only complete lines start the pen
        const why = /WHY\s*[:：]\s*(.+)/i.exec(t.replace(/[*_`]/g, '')); if (why && !shown) { Q.why = why[1]; shown = 1; }
        Q.busy = ls.length ? '' : Q.busy;
        for (; wrote < ls.length && slot; wrote++) { const s = { ...slot, v: slot.v + wrote * slot.step }; const line = ls[wrote]; writing = writing.then(() => paper.write(s, [line])); }
        questionPanel.dirty = true;
      });
      for (; wrote < steps.length && slot; wrote++) { const s = { ...slot, v: slot.v + wrote * slot.step }; const line = steps[wrote].line; writing = writing.then(() => paper.write(s, [line])); }
      Q.why = steps.map((s) => s.why).filter(Boolean).slice(0, all ? 3 : 1).join(' ');
      if (!slot) Q.err = `I can't see your page clearly enough to place it, so here it is: ${steps.map((s) => s.line).join('   ')}. Look at your paper and ask again, or say "paper moved".`;
      Q.busy = ''; questionPanel.dirty = true; await writing;
    } catch (e) { Q.busy = ''; Q.err = e.message; }
    questionPanel.dirty = true;
  }
  /** A problem's lines: from where it starts to where the next problem starts (not the model's guessed range). */
  function problemLines(res) {
    const all = res.lines || [], starts = S.results.filter((r) => r.from >= 0 && r.lines === all).map((r) => r.from).sort((a, b) => a - b);
    const from = Math.max(0, res.from), next = starts.find((f) => f > from);
    return all.slice(from, next ?? all.length);
  }
  async function explainHerWay(ask) {
    const res = S.results.find((r) => String(parseInt(r.n, 10)) === K.q.n);
    X.openExplain(res || { n: K.q.n, expected: '', hint: '' }, { question: K.q.text || `#${K.q.n}`, answer: res?.answer || '', work: res ? problemLines(res).map((k) => k.text).join('  →  ') : '' }, '', ask, K.notes.method);
  }

  /* ---------------- 5. lesson mode ---------------- */
  async function startLesson() {
    if (!K.notes.method?.sections?.length) { if (!K.notes.busy) await loadNotes(); if (!K.notes.method?.sections?.length) { K.notes.err = 'I need her notes to teach her way. Press "Scan notes" while looking at them.'; notesPanel.show(true); return dirtyAll(); } }
    K.lesson = { k: 0, covered: [] }; questionPanel.show(false); lessonPanel.show(true); lessonGo(0);
  }
  async function lessonGo(k, differently) {
    const L = K.lesson, secs = K.notes.method.sections; if (!L) return;
    if (k >= secs.length) { L.part = { say: 'That\'s the whole lesson. Want to try her homework questions now? Say "math homework" and the page.', steps: [] }; L.waiting = false; lessonPanel.dirty = true; AI.speak(L.part.say); return; }
    L.k = Math.max(0, k); L.part = null; L.reply = ''; L.ok = false; L.waiting = false; L.busy = differently ? 'Trying another way to see it…' : 'Getting this part ready…'; X.clearVisual(); lessonPanel.dirty = true;
    let spoken = 0, speech = Promise.resolve();
    try {
      const part = await AI.lessonPart(K.notes.method, L.k, differently ? [...L.covered, 'student did not understand the last explanation: use a different angle'] : L.covered, (t) => {
        const p = AI.parseLesson(t, false); L.part = p; L.busy = ''; lessonPanel.dirty = true;
        const ends = [...p.say.matchAll(/[.!?](\s|$)/g)].map((m) => m.index + 1).filter((e) => e > spoken && e < p.say.length);
        if (ends.length) { const e = ends[ends.length - 1], s = p.say.slice(spoken, e); spoken = e; speech = speech.then(() => K.lesson === L && AI.speak(s)); }
      });
      L.part = part; if (part.say.length > spoken) { const s = part.say.slice(spoken); speech = speech.then(() => K.lesson === L && AI.speak(s)); }
      const v = buildVisual(part.visual); if (v) { X.setVisual(v); visHolder.position.copy(notesPanel.group.position); visHolder.quaternion.copy(notesPanel.group.quaternion); visHolder.translateX(-0.55); }
      L.covered.push(K.notes.method.sections[L.k]?.title); L.waiting = !!part.check; L.busy = '';
      await speech; if (part.check && K.lesson === L) AI.speak(part.check.question);
    } catch (e) { L.busy = e.message; }
    lessonPanel.dirty = true;
  }
  async function lessonAnswer(said) {
    const L = K.lesson; if (!L?.part?.check) return;
    L.reply = `You said "${said}". Checking…`; lessonPanel.dirty = true;
    try { const v = await AI.checkReply(L.part.check, said); L.ok = v.ok; L.reply = v.say; AI.speak(v.say); if (v.ok) L.waiting = false; } catch (e) { L.reply = e.message; }
    lessonPanel.dirty = true;
  }

  /* ---------------- 6. other subjects ---------------- */
  async function subjectHelp(ask) {
    const U = K.sub, T = X.tracker(); U.busy = ask ? `"${ask}"` : 'Reading the page…'; U.out = ''; subjectPanel.dirty = true;
    try {
      await T.look(true);
      const printed = T.printed().map((l) => l.known.text).join('\n'), written = T.written().map((l) => l.known.text).join('\n');
      await AI.subjectHelp({ subject: subject(), mode: K.plan?.mode, task: K.assign?.title || K.plan?.summary, printed, written, ask, notes: K.notes.method?.raw }, (t) => { U.busy = ''; U.out = t.replace(/\*\*|__|`|^#+\s*/gm, ''); subjectPanel.dirty = true; });
    } catch (e) { U.out = e.message; }
    U.busy = ''; subjectPanel.dirty = true;
  }

  /* ---------------- per-frame ---------------- */
  let lastQ = 0;
  function tick(now) {
    if (paper.calib) {
      const tip = X.fingertip(); const r = paper.tick(tip, now);
      if (r) { click(r === 'done' ? 1900 : 1500); questionPanel.dirty = true; if (r === 'done') { AI.speak('Page locked. Three corners is all I need.'); const f = K.q.pending; K.q.pending = null; f?.(); } }
    }
    if (K.phase === 'work' && now - lastQ > 500) { lastQ = now; refreshQuestion(false); }
    if (AMB.awake && !AI.speaking && performance.now() > AMB.until) sleepNow(); // the window closes on its own
    syncAmb();
  }

  return {
    voice, book, paper, layoutCore, tick, command, startSession() { K.phase = 'start'; X.checkPanelShow(false); amb()?.caption({ status: 'asleep — say "hey ember"' }); voice.start(X.micStream?.() || null).then(() => { K.greeted = true; syncAmb(); }).catch((e) => { K.voiceState = 'off'; K.heard = ''; K.voiceErr = e.name === 'NotAllowedError' ? 'Mic blocked. Close the app and reopen it.' : 'Mic: ' + (e.message || e.name || 'error'); }); dirtyAll(); }, // ambient boot: no panel, no greeting — the orb and its caption are the whole interface
    panels: { startPanel, notesPanel, assignPanel, questionPanel, lessonPanel, subjectPanel },
    nextStep, startLesson, planFrom, begin, refreshQuestion, explainHerWay, subjectHelp, startCalibration,
    startExplain, stopExplain, explainAnswer,
  };
}
