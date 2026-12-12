// Writing on his real paper. One-time setup: he touches three corners of the page (top-left, top-right,
// bottom-left) with a fingertip, which fixes the page in the room. Each camera frame finds the page's corners,
// so any point in the photo (like the end of his last line) maps to the same point on the real page, where the
// next step is drawn stroke by stroke with a single-line pen font.
import * as THREE from 'three';

/* ---------------- pen font (single-stroke handwriting, EMS Felix, MIT) ---------------- */
let FONT = null;
export async function loadFont(url = 'assets/fonts/EMSFelix.svg') {
  if (FONT) return FONT;
  const svg = await (await fetch(url)).text(), glyphs = {};
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  for (const g of doc.querySelectorAll('glyph')) {
    const u = g.getAttribute('unicode'); if (!u) continue;
    glyphs[u] = { adv: +g.getAttribute('horiz-adv-x') || 500, strokes: pathToStrokes(g.getAttribute('d') || '') };
  }
  const def = doc.querySelector('font')?.getAttribute('horiz-adv-x'); FONT = { glyphs, adv: +def || 500 };
  // symbols the font lacks, drawn as pen strokes in the same units (cap height ~700)
  const add = (u, adv, strokes) => { glyphs[u] = { adv, strokes }; };
  add('√', 640, [[[40, 300], [130, 360], [260, 20], [400, 740], [620, 740]]]);
  add('≤', 560, [[[470, 600], [90, 420], [470, 240]], [[90, 120], [470, 120]]]);
  add('≥', 560, [[[90, 600], [470, 420], [90, 240]], [[90, 120], [470, 120]]]);
  add('≠', 560, [[[90, 440], [470, 440]], [[90, 260], [470, 260]], [[380, 600], [180, 100]]]);
  add('π', 600, [[[60, 470], [540, 470]], [[200, 470], [170, 230], [140, 20]], [[400, 470], [400, 100], [470, 20]]]);
  add('→', 640, [[[60, 330], [580, 330]], [[460, 440], [580, 330], [460, 220]]]);
  add('∴', 520, [[[250, 520], [262, 508]], [[110, 260], [122, 248]], [[390, 260], [402, 248]]]);
  return FONT;
}
function pathToStrokes(d) {
  const out = []; let cur = null, x = 0, y = 0; const tok = d.match(/[MLCQZmlcqz]|-?\d*\.?\d+(?:e-?\d+)?/g) || []; let i = 0, cmd = '';
  const num = () => +tok[i++];
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    if (cmd === 'M') { x = num(); y = num(); cur = [[x, y]]; out.push(cur); cmd = 'L'; }
    else if (cmd === 'L') { x = num(); y = num(); cur?.push([x, y]); }
    else if (cmd === 'C') { const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()]; for (let t = 0.2; t <= 1.001; t += 0.2) { const m = 1 - t; cur?.push([m * m * m * x + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * x3, m * m * m * y + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * y3]); } x = x3; y = y3; }
    else if (cmd === 'Q') { const [x1, y1, x2, y2] = [num(), num(), num(), num()]; for (let t = 0.25; t <= 1.001; t += 0.25) { const m = 1 - t; cur?.push([m * m * x + 2 * m * t * x1 + t * t * x2, m * m * y + 2 * m * t * y1 + t * t * y2]); } x = x2; y = y2; }
    else if (cmd === 'Z' || cmd === 'z') { if (cur?.length) cur.push([...cur[0]]); }
    else i++;
  }
  return out;
}
/** Lay out text as strokes in font units; superscript ² ³ are drawn small and raised. */
function layout(text) {
  const strokes = []; let x = 0;
  for (const ch of text) {
    const sup = ch === '²' || ch === '³', g = FONT.glyphs[sup ? (ch === '²' ? '2' : '3') : ch] || FONT.glyphs['?'];
    if (ch === ' ') { x += 300; continue; }
    if (!g) { x += 400; continue; }
    const k = sup ? 0.55 : 1, dy = sup ? 380 : 0;
    for (const s of g.strokes) strokes.push(s.map(([a, b]) => [x + a * k, b * k + dy]));
    x += g.adv * k + 30;
  }
  return { strokes, width: x };
}

/* ---------------- paper frame ---------------- */
export class Paper {
  constructor(scene) { this.scene = scene; this.corners = null; this.marks = []; this.writings = []; this.calib = null; this.offset = { u: 0, v: 0 }; }
  get ready() { return !!this.corners; }

  /** Start the 3-corner touch setup. Call tick() each frame with the index fingertip (world) until it returns true. */
  startCalibration() { this.calib = { k: 0, pts: [], hist: [], from: null }; this.marks.forEach((m) => this.scene.remove(m)); this.marks = []; }
  get calibStep() { return this.calib ? ['top-left', 'top-right', 'bottom-left'][this.calib.k] : null; }
  tick(tip, now) {
    this.fx(now);
    const c = this.calib; if (!c) { if (this.ring) this.ring.g.visible = false; return false; }
    if (!tip) { if (this.ring) this.ring.g.visible = false; return false; }
    // a corner counts only when the fingertip ARRIVES somewhere (moved 4+ cm) and then holds still: a resting hand never counts
    c.from ||= tip.clone(); if (tip.distanceTo(c.from) > 0.04) c.moved = true;
    c.hist.push({ p: tip.clone(), t: now }); while (c.hist.length && now - c.hist[0].t > 700) c.hist.shift();
    const steady = c.hist.filter((h) => h.p.distanceTo(tip) < 0.006), held = steady.length ? now - steady[0].t : 0;
    const far = c.pts.every((p) => p.distanceTo(tip) > 0.06), arming = c.moved && far;
    this.dwell(tip, arming && held > 120 ? Math.min(1, (held - 120) / 430) : 0); // the halo only appears while he actually holds still on a corner
    if (arming && held > 550) {
      c.pts.push(tip.clone()); c.hist = []; c.k++; c.from = tip.clone(); c.moved = false; this.dwell(null);
      const m = new THREE.Mesh(new THREE.RingGeometry(0.0035, 0.0045, 32), new THREE.MeshBasicMaterial({ color: 0x5ce1ff, transparent: true, opacity: 0.85, depthTest: false })); m.position.copy(tip); m.renderOrder = 12; this.scene.add(m); this.marks.push(m); this.pulse(tip);
      if (c.k === 3) {
        const [tl, tr, bl] = c.pts, U = tr.clone().sub(tl), V = bl.clone().sub(tl);
        // the page's "up" face: right-handed from the top edge and the page's upward direction (always toward his eyes)
        const n = new THREE.Vector3().crossVectors(U.clone().normalize(), V.clone().normalize().negate()).normalize();
        this.corners = { tl, U, V, n };
        this.calib = null; setTimeout(() => { this.marks.forEach((x) => this.scene.remove(x)); this.marks = []; }, 1200);
        return 'done';
      }
      return 'corner';
    }
    return false;
  }
  /** Holographic contact halo: a faint track ring, a bright fill arc and a core dot, only while he holds a corner. */
  dwell(tip, k = 0) {
    if (!this.ring) {
      const g = new THREE.Group(); this.scene.add(g);
      const mk = (geo, col) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending })); m.renderOrder = 13; g.add(m); return m; };
      this.ring = { g, a: 0, track: mk(new THREE.RingGeometry(0.0105, 0.0115, 48), 0x5ce1ff), arc: mk(new THREE.RingGeometry(0.0105, 0.014, 48, 1, Math.PI / 2, 0.0001), 0x9ff9ff), dot: mk(new THREE.CircleGeometry(0.0022, 24), 0xd8fdff) };
    }
    const R = this.ring, on = !!tip && k > 0;
    R.a += ((on ? 1 : 0) - R.a) * 0.3; // fade in and out instead of popping
    if (!on && R.a < 0.03) { R.g.visible = false; return; }
    R.g.visible = true; R.g.position.copy(on ? tip : R.g.position);
    R.track.material.opacity = 0.16 * R.a; R.arc.material.opacity = 0.95 * R.a; R.dot.material.opacity = 0.8 * R.a;
    R.arc.geometry.dispose(); R.arc.geometry = new THREE.RingGeometry(0.0105, 0.014, 48, 1, Math.PI / 2, -Math.PI * 2 * Math.max(0.0001, on ? k : 0));
    if (this.camera) R.g.lookAt(this.camera.getWorldPosition(new THREE.Vector3()));
  }
  /** One expanding holographic ring that fades out: contact feedback at a locked corner. */
  pulse(at) { const m = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.0075, 48), new THREE.MeshBasicMaterial({ color: 0x9ff9ff, transparent: true, opacity: 0.9, depthTest: false, blending: THREE.AdditiveBlending })); m.position.copy(at); m.renderOrder = 14; this.scene.add(m); (this.pulses ||= []).push({ m, t0: performance.now() }); }
  fx(now) { if (!this.pulses) return; this.pulses = this.pulses.filter((p) => { const k = (now - p.t0) / 700; if (k >= 1) { this.scene.remove(p.m); p.m.geometry.dispose(); return false; } p.m.scale.setScalar(1 + k * 2.2); p.m.material.opacity = 0.9 * (1 - k); return true; }); }
  /** Page point (u across, v down, 0..1) -> world. */
  world(u, v) { const c = this.corners; return c.tl.clone().addScaledVector(c.U, u + this.offset.u).addScaledVector(c.V, v + this.offset.v).addScaledVector(c.n, 0.0015); }
  /** World point -> page coords (u across, v down) + signed distance to the page plane (n side is positive). */
  pageOf(p) {
    const c = this.corners; if (!c) return null;
    const d = p.clone().sub(c.tl);
    return { u: d.dot(c.U) / c.U.lengthSq(), v: d.dot(c.V) / c.V.lengthSq(), d: d.dot(c.n) };
  }

  /** Image -> page mapping from the corners found in the camera frame. Null when the view can't be trusted. */
  mapper(analysis) {
    const q = analysis?.paper?.quad; if (!q || !this.corners) return null;
    const area = Math.abs((q[1][0] - q[3][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[3][1])) / 2;
    if (area < analysis.vw * analysis.vh * 0.08) return null;
    const imgAspect = (dist(q[0], q[1]) + dist(q[3], q[2])) / (dist(q[0], q[3]) + dist(q[1], q[2]));
    const realAspect = this.corners.U.length() / this.corners.V.length();
    if (Math.abs(Math.log(imgAspect / realAspect)) > 0.6) return null; // perspective can't explain that: not the same sheet
    const H = homography(q, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    return (x, y) => { const w = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
  }

  /** Where the next line goes, from his last written lines (frame boxes). */
  nextSlot(analysis, lines) {
    const map = this.mapper(analysis); if (!map || !lines.length) return null;
    const boxes = lines.map((l) => { const [u0, v0] = map(l.X, l.Y), [u1, v1] = map(l.X + l.Wd, l.Y + l.Hd); return { u0, v0, u1, v1 }; }).sort((a, b) => a.v0 - b.v0);
    const last = boxes[boxes.length - 1], gaps = boxes.slice(1).map((b, i) => b.v0 - boxes[i].v0).filter((g) => g > 0.01).sort((a, b) => a - b);
    const step = gaps.length ? gaps[gaps.length >> 1] : (last.v1 - last.v0) * 1.6;
    const left = boxes.length > 1 ? Math.min(last.u0, boxes[boxes.length - 2].u0 + 0.02) : last.u0, height = Math.max(0.012, (last.v1 - last.v0) * 0.82); // line up with his working, not the question line
    return { u: left, v: last.v1 + step - (last.v1 - last.v0) * 0.1, h: height, step }; // next baseline, one of his own line gaps below his last baseline
  }

  /** Draw lines of text stroke by stroke starting at a slot. Resolves when the pen lifts at the end. */
  async write(slot, lines, { speed = 1, color = '#2a3040', onLine } = {}) {
    await loadFont();
    const c = this.corners, Wm = c.U.length(), Hm = c.V.length(), group = new THREE.Group(); this.scene.add(group);
    const rec = { group, meshes: [] }; this.writings.push(rec);
    for (let li = 0; li < lines.length; li++) {
      const { strokes, width } = layout(lines[li]);
      const capM = slot.h * Hm, k = capM / 700, widthM = Math.min(width * k, (0.97 - slot.u) * Wm);
      const sx = Math.min(1, widthM / Math.max(1e-6, width * k)); // shrink only if the line would run off the page
      const pxPerM = 2400, cw = Math.ceil(widthM * pxPerM) + 16, ch = Math.ceil(capM * 1.7 * pxPerM) + 16;
      const can = Object.assign(document.createElement('canvas'), { width: cw, height: ch }), ctx = can.getContext('2d');
      const tex = new THREE.CanvasTexture(can); tex.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(cw / pxPerM, ch / pxPerM), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      // orient on the page: x along the top edge, y up the page, z out of the paper
      const xa = c.U.clone().normalize(), ya = c.V.clone().normalize().negate(), za = new THREE.Vector3().crossVectors(xa, ya).normalize();
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xa, ya, za));
      const v = slot.v + li * slot.step, origin = this.world(slot.u, v); // baseline-left of this line
      mesh.position.copy(origin).addScaledVector(xa, cw / pxPerM / 2 - 8 / pxPerM).addScaledVector(ya, ch / pxPerM / 2 - capM * 0.45 - 8 / pxPerM);
      mesh.renderOrder = 4; group.add(mesh); rec.meshes.push(mesh);
      const toPx = ([a, b]) => [8 + a * k * sx * pxPerM, ch - 8 - capM * 0.45 * pxPerM - b * k * pxPerM];
      ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.lineWidth = Math.max(2.2, capM * pxPerM * 0.075);
      onLine?.(li);
      for (const st of strokes) { // the pen moves at a natural pace; a short lift between strokes
        for (let i = 1; i < st.length; i++) {
          const [x0, y0] = toPx(st[i - 1]), [x1, y1] = toPx(st[i]);
          ctx.beginPath(); ctx.moveTo(x0 + jitter(), y0 + jitter()); ctx.lineTo(x1 + jitter(), y1 + jitter()); ctx.stroke(); tex.needsUpdate = true;
          await frame(Math.hypot(x1 - x0, y1 - y0) / (520 * speed));
        }
        await frame(0.035 / speed);
      }
    }
    return rec;
  }
  erase() { const r = this.writings.pop(); if (r) this.scene.remove(r.group); return !!r; }
  clear() { while (this.erase()); }
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const jitter = () => (Math.random() - 0.5) * 0.6;
const frame = (sec) => new Promise((r) => setTimeout(r, Math.max(0, sec * 1000)));

/** 4-point homography (image -> unit square), solved by Gaussian elimination. */
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  return b.map((v, i) => v / A[i][i]);
}
