// Pure page analysis (runs in a Web Worker): paper bounds, ink lines, line signatures, motion.
export function analyzePixels(px, W, H, prevGray) {
  const g = new Uint8Array(W * H);
  let sum = 0;
  for (let i = 0; i < g.length; i++) { const v = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.55 + px[i * 4 + 2] * 0.15) | 0; g[i] = v; sum += v; }
  let motion = 255;
  if (prevGray && prevGray.length === g.length) { let d = 0, n = 0; for (let i = 0; i < g.length; i += 7) { d += Math.abs(g[i] - prevGray[i]); n++; } motion = d / n; }
  const mean = sum / g.length, bright = Math.min(250, mean * 1.08);
  let x0 = W, x1 = 0, y0 = H, y1 = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (g[y * W + x] > bright) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 - x0 < W * 0.25 || y1 - y0 < H * 0.2) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  let ps = 0, pn = 0;
  for (let y = y0; y <= y1; y += 4) for (let x = x0; x <= x1; x += 4) { const v = g[y * W + x]; if (v > mean) { ps += v; pn++; } }
  const paper = pn ? ps / pn : mean, inkT = paper * 0.62, edgeT = paper * 0.85;
  const ink = new Uint8Array(W * H), rows = new Uint16Array(H), m = 4;
  // ink only counts inside the page on that row (a tilted page leaves dark table showing in the box corners)
  for (let y = y0 + m; y <= y1 - m; y++) {
    let l = -1, r = -1;
    for (let x = x0; x <= x1; x++) if (g[y * W + x] > edgeT) { l = x; break; }
    for (let x = x1; x >= x0; x--) if (g[y * W + x] > edgeT) { r = x; break; }
    if (l < 0 || r - l < 20) continue;
    for (let x = l + m + 2; x <= r - m - 2; x++) if (g[y * W + x] < inkT) { ink[y * W + x] = 1; rows[y]++; }
  }
  const minInk = Math.max(2, (x1 - x0) * 0.004), bands = [];
  let start = -1, gap = 0;
  for (let y = y0; y <= y1 + 1; y++) {
    const on = y <= y1 && rows[y] >= minInk;
    if (on) { if (start < 0) start = y; gap = 0; }
    else if (start >= 0 && ++gap > 3) { const end = y - gap; if (end - start >= 6) bands.push([start, end]); start = -1; gap = 0; }
  }
  const lines = [];
  for (const [a, b] of bands) {
    let lx = W, rx = 0, n = 0;
    for (let y = a; y <= b; y++) for (let x = x0; x <= x1; x++) if (ink[y * W + x]) { n++; if (x < lx) lx = x; if (x > rx) rx = x; }
    if (n < 25 || rx - lx < 12) continue;
    const pad = 6, box = { x: Math.max(0, lx - pad), y: Math.max(0, a - pad), w: Math.min(W, rx + pad) - Math.max(0, lx - pad), h: Math.min(H, b + pad) - Math.max(0, a - pad) };
    lines.push({ ...box, sig: signature(ink, W, box) });
  }
  // paper corners: extreme bright pixels along the diagonals (works for a tilted page)
  let tl = null, tr = null, br = null, bl = null, a1 = 1e9, a2 = -1e9, a3 = -1e9, a4 = 1e9;
  for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) if (g[y * W + x] > edgeT) {
    const s1 = x + y, s2 = x - y;
    if (s1 < a1) { a1 = s1; tl = [x, y]; } if (s1 > a3) { a3 = s1; br = [x, y]; } if (s2 > a2) { a2 = s2; tr = [x, y]; } if (s2 < a4) { a4 = s2; bl = [x, y]; }
  }
  return { lines, paper: { x: x0, y: y0, w: x1 - x0, h: y1 - y0, quad: tl ? [tl, tr, br, bl] : null }, motion, gray: g };
}

function signature(ink, W, b) {
  const sw = 48, sh = 10, out = new Uint8Array(sw * sh);
  for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
    const xa = b.x + Math.floor(i * b.w / sw), xb = b.x + Math.floor((i + 1) * b.w / sw), ya = b.y + Math.floor(j * b.h / sh), yb = b.y + Math.floor((j + 1) * b.h / sh);
    let c = 0; for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) c += ink[y * W + x] || 0;
    out[j * sw + i] = c > 0 ? 1 : 0;
  }
  return { bits: out, len: b.w, h: b.h };
}

/** 0 = identical, 1 = nothing alike. */
export function distance(a, b) {
  if (Math.abs(a.len - b.len) / Math.max(a.len, b.len) > 0.18) return 1;
  let d = 0, n = 0; for (let i = 0; i < a.bits.length; i++) { if (a.bits[i] || b.bits[i]) { n++; if (a.bits[i] !== b.bits[i]) d++; } }
  return n ? d / n : 0;
}
