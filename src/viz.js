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

/** Build the visual group for a spec, or null. Never throws. */
export function buildVisual(v) {
  if (!v || !v.type) return null;
  try {
    const g = { function: functionGraph, surface, points, triangle, numberline }[v.type]?.(v);
    if (!g) return null;
    if (v.title) { const l = label(v.title, C.text, 38); l.position.set(0, SIZE / 2 + 0.04, 0.004); g.add(l); }
    return g;
  } catch (e) { console.warn('visual failed', e, v); return null; }
}
