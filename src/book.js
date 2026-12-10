// Finds the assigned page and questions in his textbook from the printed lines the tracker already read,
// remembers every question it has seen, and decides which question he's on from what he's writing.
export class Book {
  constructor() { this.pages = JSON.parse(localStorage.getItem('hw.book') || '{}'); this.page = null; this.seenAt = 0; this.visible = []; }
  save() { localStorage.setItem('hw.book', JSON.stringify(this.pages)); }

  /** Feed the printed lines in view (tracker.printed()). Returns true if anything new was learned. */
  update(printed, target, range) {
    if (!printed.length) { this.visible = []; return false; }
    let page = null;
    for (const l of printed) { // page number: a lone number, or "Page 142", or a header starting/ending with it
      const t = l.known.text.trim(), m = /^(?:page\s*)?(\d{1,4})$/i.exec(t) || /^(\d{2,4})\s+[A-Z]/.exec(t) || /\s(\d{2,4})$/.exec(t);
      if (m && +m[1] > 0 && (!target || Math.abs(+m[1] - target) <= 6)) { page = +m[1]; break; }
    }
    if (!page && target && this.page === target && performance.now() - this.seenAt < 20000) page = target; // same page, number just out of view
    if (!page && target && range?.length) { // number not read: the assigned question numbers on the page identify it
      const nums = printed.map((l) => /^\(?(\d{1,3})[.)](?!\d)/.exec(l.known.text.trim())?.[1]).filter(Boolean).map(Number);
      if (nums.filter((n) => range.includes(n)).length >= 2) page = target;
    }
    if (!page) { this.visible = []; return false; }
    this.page = page; this.seenAt = performance.now();
    const store = (this.pages[page] ||= {}); let learned = false, cur = null;
    this.visible = [];
    for (const l of printed) {
      const t = l.known.text.trim(), m = /^\(?(\d{1,3})[.)](?!\d)\s*(.*)$/.exec(t);
      if (m && +m[1] !== page) { cur = m[1]; const text = m[2] || ''; if (!store[cur] || store[cur].text.length < text.length) { store[cur] = { text, more: [] }; learned = true; } this.visible.push({ n: cur, lines: [l] }); continue; }
      if (cur) { const q = store[cur]; if (!q.more.includes(t) && t.length > 1) { q.more.push(t); learned = true; } this.visible[this.visible.length - 1].lines.push(l); }
    }
    if (learned) this.save();
    return learned;
  }
  question(n, page) { const q = this.pages[page ?? this.page]?.[n]; return q ? [q.text, ...q.more].join(' ').trim() : ''; }

  /** Current question: what he's writing now if it's in the assigned range, else the first one not done. */
  current(range, results) {
    const done = new Set(results.filter((r) => r.correct && r.finished).map((r) => String(parseInt(r.n, 10))));
    const working = results.filter((r) => r.from >= 0).sort((a, b) => b.from - a.from)[0];
    const wn = working && String(parseInt(working.n, 10));
    if (wn && range.includes(+wn) && !done.has(wn)) return { n: wn, done };
    const next = range.find((n) => !done.has(String(n)));
    return { n: next != null ? String(next) : null, done };
  }
}
