import { analyzePixels } from './vision-core.js';
let prev = null; const c = new OffscreenCanvas(640, 480), x = c.getContext('2d', { willReadFrequently: true });
self.onmessage = ({ data: { bmp, id } }) => {
  const t0 = performance.now(); c.width = bmp.width; c.height = bmp.height; x.drawImage(bmp, 0, 0); bmp.close();
  const r = analyzePixels(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, prev); prev = r.gray;
  self.postMessage({ id, lines: r.lines, paper: r.paper, motion: r.motion, ms: performance.now() - t0 });
};
