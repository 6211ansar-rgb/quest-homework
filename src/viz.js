// 3D visuals for explanations: graphs, surfaces, points, triangles, number lines.
import * as THREE from 'three';
import { compile } from 'mathjs';
import { C, font } from './ui.js';

const SIZE = 0.36; // metres across

function label(text, color = '#eef1f5', px = 44) {
  const c = document.createElement('canvas'), ctx = c.getContext('2d');
  ctx.font = font(px, 600); const w = Math.ceil(ctx.measureText(text).width) + 28;
  c.width = w; c.height = px + 24;
  ctx.font = font(px, 600); ctx.fillStyle = 'rgba(17,21,28,0.78)'; ctx.beginPath(); ctx.roundRect(0, 0, w, c.height, 14); ctx.fill();
  ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(text, 14, c.height / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false }));
  s.scale.set(w / 2400, c.height / 2400, 1); s.renderOrder = 6; return s;
}

const fn1 = (expr) => { const f = compile(expr); return (x) => { try { const v = f.evaluate({ x }); return typeof v === 'number' && isFinite(v) ? v : NaN; } catch { return NaN; } }; };
const fn2 = (expr) => { const f = compile(expr); return (x, y) => { try { const v = f.evaluate({ x, y }); return typeof v === 'number' && isFinite(v) ? v : NaN; } catch { return NaN; } }; };
const COLORS = [0x3fc1b0, 0xffb547, 0xff7ab6];

/** Frame with grid + axes in a plane; returns helpers to map data -> local. */
function frame2D(g, x0, x1, y0, y1) {
  const sx = SIZE / (x1 - x0), sy = SIZE / (y1 - y0), map = (x, y) => new THREE.Vector3((x - x0) * sx - SIZE / 2, (y - y0) * sy - SIZE / 2, 0);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(SIZE + 0.04, SIZE + 0.04), new THREE.MeshBasicMaterial({ color: 0x11151c, transparent: true, opacity: 0.82 }));
  back.position.z = -0.002; g.add(back);
  const step = niceStep(x1 - x0), stepY = niceStep(y1 - y0), pts = [];
  for (let x = Math.ceil(x0 / step) * step; x <= x1 + 1e-9; x += step) pts.push(map(x, y0), map(x, y1));
  for (let y = Math.ceil(y0 / stepY) * stepY; y <= y1 + 1e-9; y += stepY) pts.push(map(x0, y), map(x1, y));
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.10 })));
  const ax = [];
  if (y0 <= 0 && y1 >= 0) ax.push(map(x0, 0), map(x1, 0));
  if (x0 <= 0 && x1 >= 0) ax.push(map(0, y0), map(0, y1));
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ax), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 })));
  // tick labels on axes
  const lx = Math.min(Math.max(0, y0), y1), ly = Math.min(Math.max(0, x0), x1);
  for (let x = Math.ceil(x0 / step) * step; x <= x1 + 1e-9; x += step) if (Math.abs(x) > 1e-9) { const l = label(fmt(x), '#9aa6b5', 30); l.position.copy(map(x, lx)).add(new THREE.Vector3(0, -0.012, 0.002)); g.add(l); }
  for (let y = Math.ceil(y0 / stepY) * stepY; y <= y1 + 1e-9; y += stepY) if (Math.abs(y) > 1e-9) { const l = label(fmt(y), '#9aa6b5', 30); l.position.copy(map(ly, y)).add(new THREE.Vector3(-0.016, 0, 0.002)); g.add(l); }
  return map;
}
const niceStep = (span) => { const raw = span / 8, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };
const fmt = (v) => (Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v) ? v.toExponential(0) : +v.toFixed(2)).toString();

function tube(points, color, r = 0.0022) {
  if (points.length < 2) return null;
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(400, points.length * 2), r, 8, false), new THREE.MeshBasicMaterial({ color }));
}

function functionGraph(v) {
  const g = new THREE.Group(), [x0, x1] = v.x || [-10, 10], fs = (v.exprs || [v.expr]).filter(Boolean).slice(0, 3).map(fn1);
  // auto y-range from samples, clipped to sane values
  const ys = [];
  for (const f of fs) for (let i = 0; i <= 200; i++) { const y = f(x0 + (x1 - x0) * i / 200); if (!isNaN(y)) ys.push(y); }
  (v.marks || []).forEach((m) => ys.push(m.y));
  ys.sort((a, b) => a - b);
  let y0 = ys.length ? ys[Math.floor(ys.length * 0.02)] : -10, y1 = ys.length ? ys[Math.ceil(ys.length * 0.98) - 1] : 10;
  if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.12; y0 = Math.min(y0 - pad, 0 - pad * 0.2); y1 = Math.max(y1 + pad, pad * 0.2);
  const map = frame2D(g, x0, x1, y0, y1);
  fs.forEach((f, k) => {
    let seg = [];
    const flush = () => { const t = tube(seg, COLORS[k]); if (t) g.add(t); seg = []; };
    for (let i = 0; i <= 400; i++) {
      const x = x0 + (x1 - x0) * i / 400, y = f(x);
      if (isNaN(y) || y < y0 || y > y1) { flush(); continue; }
      seg.push(map(x, y).setZ(0.003));
    }
    flush();
    if ((v.exprs || []).length > 1) { const l = label(`y = ${(v.exprs[k])}`, '#' + COLORS[k].toString(16).padStart(6, '0'), 34); l.position.set(-SIZE / 2 + 0.07, SIZE / 2 - 0.02 - k * 0.026, 0.004); g.add(l); }
  });
  (v.marks || []).forEach((m) => pointMark(g, map(m.x, m.y), m.label));
  return g;
}

function pointMark(g, p, text, color = C.amber) {
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 20, 14), new THREE.MeshBasicMaterial({ color }));
  dot.position.copy(p).setZ(0.006); g.add(dot);
  if (text) { const l = label(text, color, 34); l.position.copy(p).add(new THREE.Vector3(0.03, 0.02, 0.01)); g.add(l); }
}

function surface(v) {
  const g = new THREE.Group(), f = fn2(v.expr), [x0, x1] = v.x || [-3, 3], [y0, y1] = v.y || [-3, 3], N = 70;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, N, N), pos = geo.attributes.position, zs = [];
  for (let i = 0; i < pos.count; i++) { const u = pos.getX(i) / SIZE + 0.5, w = pos.getY(i) / SIZE + 0.5; zs.push(f(x0 + u * (x1 - x0), y0 + w * (y1 - y0))); }
  const ok = zs.filter((z) => !isNaN(z)).sort((a, b) => a - b), lo = ok[Math.floor(ok.length * 0.02)] ?? -1, hi = ok[Math.ceil(ok.length * 0.98) - 1] ?? 1, span = hi - lo || 1;
  const col = [], c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = isNaN(zs[i]) ? 0 : Math.min(1, Math.max(0, (zs[i] - lo) / span));
    pos.setZ(i, (t - 0.5) * SIZE * 0.6);
    c.setHSL(0.52 - t * 0.45, 0.6, 0.38 + t * 0.25); col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55 }));
  const wire = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.06 }));
  const s = new THREE.Group(); s.add(mesh, wire); s.rotation.x = -Math.PI / 2.6; g.add(s);
  g.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
  const l = label(`z = ${v.expr}`, C.teal, 36); l.position.set(0, SIZE * 0.42, 0); g.add(l);
  g.userData.spin = s; return g;
}

function points(v) {
  const pts = v.points || [], xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const pad = (a) => { const lo = Math.min(...a, 0), hi = Math.max(...a, 0), d = (hi - lo) * 0.2 || 2; return [lo - d, hi + d]; };
  const g = new THREE.Group(), [x0, x1] = pad(xs), [y0, y1] = pad(ys), map = frame2D(g, x0, x1, y0, y1);
  if (v.connect && pts.length > 1) {
    // extend the line through the points across the frame
    const a = pts[0], b = pts[pts.length - 1], m = (b.y - a.y) / (b.x - a.x || 1e-9), seg = [];
    for (let i = 0; i <= 60; i++) { const x = x0 + (x1 - x0) * i / 60, y = a.y + m * (x - a.x); if (y >= y0 && y <= y1) seg.push(map(x, y).setZ(0.003)); }
    const t = tube(seg, COLORS[0]); if (t) g.add(t);
    // rise / run
    const corner = map(b.x, a.y);
    const legs = [map(a.x, a.y), corner, corner, map(b.x, b.y)].map((p) => p.setZ(0.004));
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(legs), new THREE.LineDashedMaterial({ color: C.amber, dashSize: 0.006, gapSize: 0.004 })).computeLineDistances());
    const run = label(`run ${fmt(b.x - a.x)}`, C.amber, 32); run.position.copy(map((a.x + b.x) / 2, a.y)).add(new THREE.Vector3(0, -0.016, 0.01)); g.add(run);
    const rise = label(`rise ${fmt(b.y - a.y)}`, C.amber, 32); rise.position.copy(map(b.x, (a.y + b.y) / 2)).add(new THREE.Vector3(0.04, 0, 0.01)); g.add(rise);
  }
  pts.forEach((p) => pointMark(g, map(p.x, p.y), p.label || `(${fmt(p.x)}, ${fmt(p.y)})`));
  return g;
}

function triangle(v) {
  const g = new THREE.Group(), { a = 3, b = 4, c = 5 } = v.sides || {};
  // place with side c on the base using the law of cosines
  const cosA = (b * b + c * c - a * a) / (2 * b * c), A = Math.acos(Math.max(-1, Math.min(1, cosA)));
  const P = [new THREE.Vector2(0, 0), new THREE.Vector2(c, 0), new THREE.Vector2(b * Math.cos(A), b * Math.sin(A))];
  const minX = Math.min(...P.map((p) => p.x)), maxX = Math.max(...P.map((p) => p.x)), maxY = Math.max(...P.map((p) => p.y));
  const s = SIZE * 0.8 / Math.max(maxX - minX, maxY), off = new THREE.Vector2(-(minX + maxX) / 2, -maxY / 2);
  const V = P.map((p) => new THREE.Vector3((p.x + off.x) * s, (p.y + off.y) * s, 0));
  const shape = new THREE.Shape(V.map((p) => new THREE.Vector2(p.x, p.y)));
  g.add(new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: C.teal, transparent: true, opacity: 0.18 })));
  const t = tube([...V, V[0]], 0x3fc1b0, 0.0025); if (t) g.add(t);
  const names = ['A', 'B', 'C'], L = v.labels || {};
  V.forEach((p, i) => { const l = label(L[names[i]] ? `${names[i]}  ${L[names[i]]}` : names[i], C.text, 36); l.position.copy(p).multiplyScalar(1.15).setZ(0.01); g.add(l); });
  const sideLbl = [[V[1], V[2], `a = ${fmt(a)}`], [V[0], V[2], `b = ${fmt(b)}`], [V[0], V[1], `c = ${fmt(c)}`]];
  for (const [p, q, txt] of sideLbl) { const l = label(txt, C.amber, 34); l.position.copy(p).add(q).multiplyScalar(0.5).multiplyScalar(1.1).setZ(0.012); g.add(l); }
  return g;
}

function numberline(v) {
  const g = new THREE.Group(), from = v.from ?? -5, to = v.to ?? 5, map = (x) => new THREE.Vector3(((x - from) / (to - from) - 0.5) * SIZE * 1.2, 0, 0);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(SIZE * 1.3, 0.1), new THREE.MeshBasicMaterial({ color: 0x11151c, transparent: true, opacity: 0.82 }));
  back.position.z = -0.003; g.add(back);
  g.add(tube([map(from), map(to)], 0xffffff, 0.0015));
  for (let x = Math.ceil(from); x <= to; x += niceStep(to - from) / 1) { const l = label(fmt(x), '#9aa6b5', 30); l.position.copy(map(x)).add(new THREE.Vector3(0, -0.022, 0.003)); g.add(l); }
  if (v.shade) { const s = tube([map(v.shade[0]).setY(0.004), map(v.shade[1]).setY(0.004)], 0x3fc1b0, 0.004); if (s) g.add(s); }
  (v.marks || []).forEach((m) => {
    const dot = new THREE.Mesh(m.open ? new THREE.TorusGeometry(0.007, 0.0018, 8, 24) : new THREE.SphereGeometry(0.007, 18, 12), new THREE.MeshBasicMaterial({ color: C.amber }));
    dot.position.copy(map(m.x)).setZ(0.004); g.add(dot);
    if (m.label) { const l = label(m.label, C.amber, 32); l.position.copy(map(m.x)).add(new THREE.Vector3(0, 0.028, 0.006)); g.add(l); }
  });
  return g;
}


/* ---------- 3D models from page diagrams ---------- */
function arrow(from, to, color, r = 0.0026) {
  const g = new THREE.Group(), dir = to.clone().sub(from), len = dir.length(); if (len < 1e-6) return g;
  const head = Math.min(0.025, len * 0.3), mat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.1 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len - head, 16), mat); shaft.position.y = (len - head) / 2;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(r * 3.2, head, 20), mat); tip.position.y = len - head / 2;
  g.add(shaft, tip); g.position.copy(from); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()); return g;
}
function lights(g) { g.add(new THREE.HemisphereLight(0xffffff, 0x2a3340, 2.0)); const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(0.3, 0.6, 0.5); g.add(d); }

function axes3(g, half, unit = 1) {
  const pts = [];
  for (const [a, b] of [[[-1, 0, 0], [1, 0, 0]], [[0, -1, 0], [0, 1, 0]], [[0, 0, -1], [0, 0, 1]]]) pts.push(new THREE.Vector3(...a).multiplyScalar(half), new THREE.Vector3(...b).multiplyScalar(half));
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 })));
  // floor grid for depth
  const grid = new THREE.GridHelper(half * 2, 10, 0x3fc1b0, 0x3a4452); grid.material.transparent = true; grid.material.opacity = 0.35; g.add(grid);
  [['x', [half + 0.015, 0, 0]], ['y', [0, half + 0.015, 0]], ['z', [0, 0, half + 0.015]]].forEach(([t, p]) => { const l = label(t, '#9aa6b5', 34); l.position.set(...p); g.add(l); });
}

function vectors(v) {
  const g = new THREE.Group(), vs = v.vectors || [], all = vs.flatMap((a) => [...(a.from || [0, 0, 0]), ...a.to]).map(Math.abs);
  const max = Math.max(1, ...all) * (v.showSum ? 2 : 1.15), half = SIZE / 2, s = half / max, P = (a) => new THREE.Vector3(a[0] * s, (a[2] ?? 0) * s, -(a[1] ?? 0) * s);
  // math (x, y, z) -> three (x, z-up as y, -y as z) so z points up like a textbook
  axes3(g, half); lights(g);
  vs.forEach((a, i) => {
    const from = P(a.from || [0, 0, 0]), to = P(a.to), col = COLORS[i % 3];
    g.add(arrow(from, to, col));
    const l = label(a.label ? `${a.label} = (${a.to.map(fmt).join(', ')})` : `(${a.to.map(fmt).join(', ')})`, '#' + col.toString(16).padStart(6, '0'), 34); l.position.copy(to).add(new THREE.Vector3(0.015, 0.015, 0)); g.add(l);
  });
  if (v.showSum && vs.length > 1) {
    const sum = vs.reduce((acc, a) => acc.map((x, k) => x + (a.to[k] ?? 0) - ((a.from || [0, 0, 0])[k] ?? 0)), [0, 0, 0]);
    g.add(arrow(new THREE.Vector3(), P(sum), 0xffffff, 0.002));
    const l = label(`sum = (${sum.map(fmt).join(', ')})`, '#ffffff', 34); l.position.copy(P(sum)).add(new THREE.Vector3(0.015, -0.02, 0)); g.add(l);
  }
  return g;
}

function solid(v) {
  const g = new THREE.Group(), d = v.dims || {}, sh = (v.shape || 'cube').toLowerCase();
  const w = d.w || d.l || d.s || d.r * 2 || 2, h = d.h || d.w || 2, dp = d.d || d.w || 2, r = d.r || Math.min(w, dp) / 2;
  const big = Math.max(w, h, dp, r * 2), k = SIZE * 0.7 / big;
  let geo;
  if (sh.includes('cyl')) geo = new THREE.CylinderGeometry(r * k, r * k, h * k, 64);
  else if (sh.includes('cone')) geo = new THREE.ConeGeometry(r * k, h * k, 64);
  else if (sh.includes('sphere')) geo = new THREE.SphereGeometry(r * k, 64, 48);
  else if (sh.includes('pyr')) geo = new THREE.ConeGeometry(Math.max(w, dp) * k / Math.SQRT2, h * k, 4);
  else if (sh.includes('prism') && !sh.includes('rect')) { // triangular prism
    const t = new THREE.Shape([new THREE.Vector2(-w * k / 2, -h * k / 2), new THREE.Vector2(w * k / 2, -h * k / 2), new THREE.Vector2(0, h * k / 2)]);
    geo = new THREE.ExtrudeGeometry(t, { depth: dp * k, bevelEnabled: false }); geo.translate(0, 0, -dp * k / 2);
  } else geo = new THREE.BoxGeometry(w * k, h * k, (sh.includes('cube') ? w : dp) * k);
  if (sh.includes('pyr')) geo.rotateY(Math.PI / 4);
  const body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x3fc1b0, transparent: true, opacity: 0.55, roughness: 0.35, side: THREE.DoubleSide, depthWrite: false }));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), new THREE.LineBasicMaterial({ color: 0xffffff }));
  g.add(body, edges); lights(g);
  // textbook-style dimension lines with the real measurements
  const u = v.unit ? ` ${v.unit}` : '', amber = 0xffb547;
  const dim = (a, b, text, off) => {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b), t = tube([A, Bv], amber, 0.0014); if (t) g.add(t);
    for (const P of [A, Bv]) { const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0035, 12, 8), new THREE.MeshBasicMaterial({ color: amber })); dot.position.copy(P); g.add(dot); }
    const l = label(text, C.amber, 34); l.position.copy(A).add(Bv).multiplyScalar(0.5).add(new THREE.Vector3(...(off || [0.03, 0, 0]))); g.add(l);
  };
  const W2 = w * k / 2, H2 = h * k / 2, D2 = (sh.includes('cube') ? w : dp) * k / 2, R = r * k;
  if (sh.includes('cyl') || sh.includes('cone')) {
    const y = sh.includes('cone') ? -H2 : H2;
    dim([0, y, 0], [R, y, 0], `r = ${fmt(r)}${u}`, [0, 0.022, 0]);
    dim([R + 0.03, -H2, 0], [R + 0.03, H2, 0], `h = ${fmt(h)}${u}`, [0.05, 0, 0]);
  } else if (sh.includes('sphere')) dim([0, 0, 0], [R, 0, 0], `r = ${fmt(r)}${u}`, [0, 0.022, 0]);
  else {
    dim([-W2, -H2 - 0.025, D2], [W2, -H2 - 0.025, D2], `${fmt(w)}${u}`, [0, -0.02, 0]);
    dim([W2 + 0.025, -H2, D2], [W2 + 0.025, H2, D2], `${fmt(h)}${u}`, [0.045, 0, 0]);
    if (!sh.includes('cube') && !sh.includes('pyr')) dim([W2 + 0.025, -H2, D2], [W2 + 0.025, -H2, -D2], `${fmt(dp)}${u}`, [0.045, -0.01, 0]);
  }
  (v.labels || []).filter((t) => !/^\s*[rh]\s*=/.test(t)).slice(0, 3).forEach((t, i) => { const l = label(t, C.text, 30); l.position.set(0, -SIZE * 0.5 - i * 0.028, 0); g.add(l); });
  return g;
}

const CPK = { H: 0xf2f2f2, C: 0x3a3f47, N: 0x3a6df0, O: 0xe8453c, S: 0xf2d33b, P: 0xff9a2e, F: 0x8fe05a, Cl: 0x39d36b, Br: 0xa1352b, I: 0x7a2fb5, Na: 0xab5cf2, K: 0x8f40d4, Mg: 0x8aff00, Ca: 0x3dff00, Fe: 0xe06633 };
const RAD = { H: 0.31, C: 0.7, N: 0.65, O: 0.6, S: 1.0, P: 1.0, F: 0.5, Cl: 1.0, Br: 1.15, I: 1.4 };
function molecule(v) {
  const g = new THREE.Group(), atoms = v.atoms || [];
  if (!atoms.length) return null;
  const c = atoms.reduce((a, t) => a.add(new THREE.Vector3(t.x, t.y, t.z)), new THREE.Vector3()).divideScalar(atoms.length);
  const span = Math.max(1, ...atoms.map((t) => new THREE.Vector3(t.x, t.y, t.z).distanceTo(c))), k = SIZE * 0.42 / span;
  const P = atoms.map((t) => new THREE.Vector3(t.x, t.y, t.z).sub(c).multiplyScalar(k));
  atoms.forEach((t, i) => {
    const el = (t.el || 'C').replace(/[^A-Za-z]/g, ''), r = (RAD[el] || 0.8) * k * 0.42;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 24), new THREE.MeshStandardMaterial({ color: CPK[el] ?? 0xff69b4, roughness: 0.35, metalness: 0.05 }));
    m.position.copy(P[i]); g.add(m);
    if (el !== 'H' && el !== 'C') { const l = label(el, '#ffffff', 30); l.position.copy(P[i]).add(new THREE.Vector3(0, r + 0.012, 0)); g.add(l); }
  });
  (v.bonds || []).forEach(([a, b, order = 1]) => {
    if (!P[a] || !P[b]) return;
    const dir = P[b].clone().sub(P[a]), len = dir.length(), side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0.3)).normalize().multiplyScalar(0.0055);
    for (let j = 0; j < Math.min(3, order); j++) {
      const off = side.clone().multiplyScalar(j - (Math.min(3, order) - 1) / 2);
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, len, 12), new THREE.MeshStandardMaterial({ color: 0xc9d1dc, roughness: 0.5 }));
      cyl.position.copy(P[a]).add(P[b]).multiplyScalar(0.5).add(off); cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()); g.add(cyl);
    }
  });
  lights(g); return g;
}

function incline(v) {
  const g = new THREE.Group(), ang = THREE.MathUtils.degToRad(v.angle || 30), L = SIZE * 0.9, H = L * Math.tan(ang) > SIZE * 0.7 ? SIZE * 0.7 : L * Math.tan(ang), B = H / Math.tan(ang), D = 0.12;
  const sh = new THREE.Shape([new THREE.Vector2(-B / 2, -H / 2), new THREE.Vector2(B / 2, -H / 2), new THREE.Vector2(-B / 2, H / 2)]);
  const wedge = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: D, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0x5d6b7c, roughness: 0.8 }));
  wedge.position.z = -D / 2; g.add(wedge); lights(g);
  // block sitting on the slope, rotated to it
  const slopeDir = new THREE.Vector3(B, -H, 0).normalize(), normal = new THREE.Vector3(H, B, 0).normalize(), bs = 0.05;
  const mid = new THREE.Vector3(-B / 2, H / 2, 0).lerp(new THREE.Vector3(B / 2, -H / 2, 0), 0.42), bc = mid.clone().addScaledVector(normal, bs / 2);
  const block = new THREE.Mesh(new THREE.BoxGeometry(bs, bs, bs), new THREE.MeshStandardMaterial({ color: 0xffb547, roughness: 0.5 }));
  block.position.copy(bc); block.rotation.z = -ang; g.add(block);
  if (v.mass) { const l = label(v.mass, '#2a1c00', 30); l.material.color = new THREE.Color(1, 1, 1); l.position.copy(bc).setZ(bs / 2 + 0.01); g.add(l); }
  const fs = v.forces || [], mags = fs.map((f) => Math.abs(f.mag || 1)), mx = Math.max(1, ...mags);
  const dirOf = (d) => ({ down: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 1, 0), normal: normal.clone(), 'up-slope': slopeDir.clone().negate(), 'down-slope': slopeDir.clone(), left: new THREE.Vector3(-1, 0, 0), right: new THREE.Vector3(1, 0, 0) }[d] || new THREE.Vector3(0, -1, 0));
  fs.forEach((f, i) => {
    const dir = dirOf(f.dir), len = 0.05 + 0.09 * Math.abs(f.mag || 1) / mx, end = bc.clone().addScaledVector(dir, len);
    g.add(arrow(bc.clone(), end, COLORS[i % 3], 0.002));
    const l = label(f.mag ? `${f.name} = ${fmt(f.mag)} N` : f.name, '#' + COLORS[i % 3].toString(16).padStart(6, '0'), 30); l.position.copy(end).addScaledVector(dir, 0.018); g.add(l);
  });
  const a = label(`${fmt(v.angle || 30)}°`, C.text, 32); a.position.set(B / 2 - 0.06, -H / 2 + 0.018, 0.07); g.add(a);
  return g;
}

function projectile(v) {
  const v0 = v.v0 || 20, a = THREE.MathUtils.degToRad(v.angle ?? 45), gg = v.g || 9.8, T = 2 * v0 * Math.sin(a) / gg, R = v0 * Math.cos(a) * T, Hm = (v0 * Math.sin(a)) ** 2 / (2 * gg);
  const g = new THREE.Group(), map = frame2D(g, 0, R * 1.1 || 1, 0, Math.max(Hm * 1.3, R * 0.25) || 1), pts = [];
  for (let i = 0; i <= 120; i++) { const t = T * i / 120; pts.push(map(v0 * Math.cos(a) * t, v0 * Math.sin(a) * t - gg * t * t / 2).setZ(0.003)); }
  const tb = tube(pts, COLORS[0]); if (tb) g.add(tb);
  const u = v.unit || 'm';
  pointMark(g, map(R / 2, Hm), `max height ${fmt(Hm)} ${u}`);
  pointMark(g, map(R, 0), `range ${fmt(R)} ${u}`, C.teal);
  const l = label(`v₀ = ${fmt(v0)} ${u}/s at ${fmt(v.angle ?? 45)}°  ·  time ${fmt(T)} s`, C.text, 32); l.position.set(0, -SIZE / 2 - 0.035, 0.004); g.add(l);
  return g;
}

/** Build the visual group for a spec, or null. Never throws. */
export function buildVisual(v) {
  if (!v || !v.type) return null;
  try {
    const g = { function: functionGraph, surface, points, triangle, numberline, vectors, solid, molecule, incline, projectile }[v.type]?.(v);
    if (!g) return null;
    if (v.title) { const l = label(v.title, C.text, 38); l.position.set(0, SIZE / 2 + 0.04, 0.004); g.add(l); }
    return g;
  } catch (e) { console.warn('visual failed', e, v); return null; }
}
