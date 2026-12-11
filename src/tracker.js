// Background page brain: watches the camera on-device, reads only NEW or CHANGED lines (as small crops),
// and re-checks the page whenever its text changes, so feedback is waiting before he asks for it.
import * as V from './vision.js';
import * as AI from './ai.js';

const MATCH = 0.24;      // signature distance that counts as "the same line"
const STEADY = 14;       // mean gray change per sample below which the view is steady
const PERIOD = 380;      // ms between on-device looks

export class Tracker {
  constructor(video, { getKey, onChange }) {
    this.video = video; this.getKey = getKey; this.onChange = onChange;
    this.known = [];     // {sig, text, reading, seen, Y}
    this.pending = [];   // new lines waiting one more steady look (pen may still be on them)
    this.last = null;    // last analysis (with lines matched to known)
    this.results = []; this.checking = false; this.checkedSig = ''; this.reading = 0; this.on = false;
    this.lastMs = 0; this.steady = false;
  }
  start() { if (this.on) return; this.on = true; this.loop(); }
  stop() { this.on = false; clearTimeout(this.t); }

  async loop() {
    if (!this.on) return;
    try { await this.look(false); } catch (e) { console.warn('tracker', e); }
    this.t = setTimeout(() => this.loop(), PERIOD);
  }

  /** One on-device look. force = read every unread line now (Check page). */
  async look(force) {
    const a = await V.analyze(this.video, force); if (!a) return null;
    this.lastMs = a.ms; const was = this.steady; this.steady = a.motion < STEADY;
    if (!this.steady && !force) { if (was !== this.steady) this.onChange?.('steady'); return null; }
    const matched = a.lines.map((l) => {
      let best = null, bd = MATCH;
      for (const k of this.known) { const d = V.distance(l.sig, k.sig); if (d < bd) { bd = d; best = k; } }
      if (best) { best.sig = l.sig; best.Y = l.Y; best.seen = performance.now(); }
      return { ...l, known: best };
    });
    // new lines must look the same twice in a row (pen lifted) before we spend an AI call on them
    const fresh = [];
    for (const l of matched.filter((m) => !m.known)) {
      const p = this.pending.find((q) => V.distance(q.sig, l.sig) < MATCH);
      if (p || force) { const k = { sig: l.sig, text: '', reading: true, seen: performance.now(), Y: l.Y }; this.known.push(k); l.known = k; fresh.push(l); }
    }
    this.pending = matched.filter((m) => !m.known).map((m) => ({ sig: m.sig }));
    if (this.known.length > 120) this.known.splice(0, this.known.length - 120);
    if (this.last?.full && this.last.full !== a.full) { this.last.full.close?.(); this.last.full = null; }
    const changed = !this.last || this.last.lines.length !== matched.length || was !== this.steady;
    this.last = { ...a, lines: matched };
    if (changed || force) this.onChange?.('look');
    const gate = force || performance.now() - (this.lastRead || 0) > 2500; // free-tier limits: never fire vision calls back to back
    if (fresh.length && this.getKey() && gate && (force || !AI.userBusy)) { this.lastRead = performance.now(); await this.read(a, fresh); } // he's waiting on an answer: don't compete
    else if (fresh.length) { this.known = this.known.filter((k) => !fresh.some((f) => f.known === k)); }
    else if (force) this.check(false);
    return this.last;
  }

  async read(a, lines) {
    await V.ensureFull(a, this.video);
    const batch = lines.slice(0, 12), rest = lines.slice(12), url = V.stack(a, batch);
    this.reading++; this.onChange?.('reading');
    try {
      await AI.readLines(url, batch.length, (i, text) => {
        const k = batch[i]?.known; if (!k) return;
        const m = /^\[(p|h)\]\s*/i.exec(text); k.kind = m ? m[1].toLowerCase() : 'h'; k.text = m ? text.slice(m[0].length) : text; k.reading = false; this.onChange?.('line');
      });
    } catch (e) { batch.forEach((l) => { if (l.known) { l.known.reading = false; l.known.err = true; } }); this.error = e.message; }
    batch.forEach((l) => { if (l.known) l.known.reading = false; });
    this.reading--; if (rest.length) return this.read(a, rest); this.check(false);
  }

  /** Lines of the page as currently seen, top to bottom, with their text. */
  /** A line counts as textbook only when the reader called it print AND the frame looks like a book page
   *  (several printed lines, or numbered questions). One misjudged line never hides his work. */
  isBook(l) {
    if (l.known?.kind !== 'p') return false;
    const ls = (this.last?.lines || []).filter((x) => x.known?.kind === 'p');
    return ls.length >= 4 || ls.filter((x) => /^\(?\d{1,3}[.)](?!\d)\s/.test(x.known.text.trim())).length >= 2;
  }
  pageLines() { return (this.last?.lines || []).filter((l) => l.known && !this.isBook(l)).sort((p, q) => p.Y - q.Y).map((l) => l.known); }
  /** Printed (textbook) lines in view, top to bottom, with their frame boxes. */
  printed() { return (this.last?.lines || []).filter((l) => this.isBook(l)).sort((p, q) => p.Y - q.Y); }
  /** His handwriting lines in view with their frame boxes. */
  written() { return (this.last?.lines || []).filter((l) => l.known && !this.isBook(l)).sort((p, q) => p.Y - q.Y); }

  async check(force) {
    const lines = this.pageLines().filter((k) => k.text && k.text !== '?'), sig = lines.map((k) => k.text).join('\n');
    if (!lines.length || (!force && sig === this.checkedSig) || this.checking || !this.getKey()) return;
    if (!force && performance.now() - (this.lastCheck || 0) < 8000) return; // checking after every batch was burning the free-tier limit
    this.lastCheck = performance.now();
    this.checking = true; this.checkedSig = sig; this.onChange?.('checking');
    const fresh = [];
    try {
      if (this.subject && this.subject() !== 'math') { this.checking = false; return; } // other subjects: feedback on request, not line checking
      await AI.checkLines(lines.map((k) => k.text), this.keyText?.() || '', (r) => {
        r.line = r.badLine >= 0 ? lines[r.badLine] : null; r.lines = lines;
        fresh.push(r); this.results = [...fresh, ...this.results.filter((o) => !fresh.some((f) => f.n === o.n))]; this.onChange?.('result');
      });
      this.results = fresh; this.error = '';
    } catch (e) { this.error = e.message; }
    this.checking = false; this.onChange?.('checked');
    const now = this.pageLines().filter((k) => k.text && k.text !== '?').map((k) => k.text).join('\n');
    if (now !== sig) this.check(false); // text changed while we were checking
  }
}
