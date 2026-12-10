// On-headset page analysis (no network). A worker finds the paper and every written line in a 640-px copy of
// the camera frame; the full-res frame stays here so only the chosen line crops ever go to the AI.
import { analyzePixels, distance } from './vision-core.js';
export { distance };
const AW = 640;
let worker = null, wid = 0; const waiting = new Map(); let inlinePrev = null;
try { worker = new Worker(new URL('./vision-worker.js', import.meta.url), { type: 'module' }); worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data); waiting.delete(data.id); }; } catch { worker = null; }

/** Analyse the current camera frame. Resolves with lines in full-res pixels plus the frame bitmap for crops. */
export async function analyze(video, withFull = false) {
  const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return null;
  const s = AW / vw, H = Math.round(vh * s);
  const full = withFull ? await createImageBitmap(video) : null; // full-res only when crops are needed
  let r;
  if (worker) {
    const small = await createImageBitmap(full || video, { resizeWidth: AW, resizeHeight: H, resizeQuality: 'low' }), id = ++wid;
    r = await new Promise((res) => { waiting.set(id, res); worker.postMessage({ bmp: small, id }, [small]); });
  } else {
    const c = new OffscreenCanvas(AW, H), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(full || video, 0, 0, AW, H);
    const t0 = performance.now(); r = analyzePixels(x.getImageData(0, 0, AW, H).data, AW, H, inlinePrev); inlinePrev = r.gray; r.ms = performance.now() - t0;
  }
  const lines = r.lines.map((l) => ({ ...l, X: l.x / s, Y: l.y / s, Wd: l.w / s, Hd: l.h / s }));
  return { lines, paper: { x: r.paper.x / s, y: r.paper.y / s, w: r.paper.w / s, h: r.paper.h / s, quad: r.paper.quad?.map(([x, y]) => [x / s, y / s]) }, motion: r.motion, ms: r.ms, full, t: performance.now(), vw, vh };
}

/** Stack the chosen lines (full-res crops) into one compact strip image, top to bottom. */
export function stack(a, lines, maxW = 1024, quality = 0.82) {
  if (!lines.length) return null;
  const pad = 10, wMax = Math.max(...lines.map((l) => l.Wd)), k = Math.min(1, maxW / wMax);
  const out = document.createElement('canvas'); out.width = Math.round(wMax * k) + pad * 2;
  out.height = Math.round(lines.reduce((acc, l) => acc + l.Hd * k + pad, pad));
  const o = out.getContext('2d'); o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height);
  let y = pad;
  for (const l of lines) { o.drawImage(a.full, l.X, l.Y, l.Wd, l.Hd, pad, y, l.Wd * k, l.Hd * k); y += l.Hd * k + pad; o.fillStyle = '#ccc'; o.fillRect(0, y - pad / 2, out.width, 1); }
  return out.toDataURL('image/jpeg', quality);
}

/** The paper only (for diagrams, keys and hand-in photos). */
export function pageCrop(a, maxW = 1100, quality = 0.82) {
  const p = a.paper, k = Math.min(1, maxW / p.w), c = document.createElement('canvas'); c.width = Math.max(1, p.w * k); c.height = Math.max(1, p.h * k);
  c.getContext('2d').drawImage(a.full, p.x, p.y, p.w, p.h, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', quality);
}

/** Small photo of the frame for the panel (drawn instantly, no network). */
export function snapshot(a, maxW = 1000) {
  const k = Math.min(1, maxW / a.full.width), c = document.createElement('canvas'); c.width = a.full.width * k; c.height = a.full.height * k;
  c.getContext('2d').drawImage(a.full, 0, 0, c.width, c.height); return { canvas: c, k };
}

/** Make sure an analysis has its full-res frame (grabbed now; the view was steady, so lines still line up). */
export async function ensureFull(a, video) { if (!a.full) a.full = await createImageBitmap(video); return a; }

/** Instant photo straight from the camera (no analysis), for the first frame of feedback. */
export function quickSnapshot(video, maxW = 1000) {
  const k = Math.min(1, maxW / video.videoWidth), c = document.createElement('canvas'); c.width = video.videoWidth * k; c.height = video.videoHeight * k;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); return { canvas: c, k };
}
