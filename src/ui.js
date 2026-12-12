// Floating canvas panels + hand input (poke, pinch-ray, pinch-drag grab bar) for WebXR.
import * as THREE from 'three';

export const C = {
  glass: 'rgba(17,21,28,0.9)', glassHi: 'rgba(255,255,255,0.08)', ink: '#1d232c', paper: '#f4efe4',
  text: '#eef1f5', dim: '#9aa6b5', teal: '#3fc1b0', coral: '#ff5a4e', sage: '#7fbf8a', amber: '#ffb547',
};
// cardFill/cardInk = what step/check cards draw with. Defaults to paper-on-ink; themes
// (holo) override so cards read as smoked glass instead of bright paper on dark glass.
const C_BASE = { ...C, cardFill: C.paper, cardInk: C.ink };
const FONT = '"Segoe UI", system-ui, sans-serif';
const FONTD = '"Chakra Petch", "Segoe UI", system-ui, sans-serif'; // display face: angular tech, not stock
// ---- design directions, switchable with ?theme= (item 5) ----
// Each theme swaps the C palette + type + panel/button styling. Panel content renderers
// read C.* and call font()/rrect(), so they restyle automatically.
const THEMES = {
  classic: { font: FONT, titleFont: FONT, radius: 34, btn: 'pill', pal: {} },
  aurora: { // A — premium spatial glass: cool, edge-lit, glowing, generous
    font: FONT, titleFont: FONT, radius: 44, btn: 'glass',
    pal: { glass: 'rgba(9,13,21,0.84)', glassHi: 'rgba(130,190,255,0.10)', ink: '#0a0e15', text: '#f2f6fb', dim: '#8ea2b8', teal: '#4fd8ff', coral: '#ff6b5e', sage: '#7fd6a0', amber: '#ffc65e' },
  },
  notes: { // B — warm field-notes: charcoal+cream, handwriting titles, stamp buttons
    font: 'Georgia, "Palatino Linotype", serif', titleFont: 'Kalam, "Segoe Print", cursive', radius: 14, btn: 'stamp',
    pal: { glass: 'rgba(30,26,22,0.93)', glassHi: 'rgba(255,240,210,0.07)', ink: '#241f1a', paper: '#f2ead8', text: '#f0e7d6', dim: '#a89a83', teal: '#3fa394', coral: '#e06a52', sage: '#8aa86a', amber: '#e8b45a' },
  },
  hud: { // C — technical instrument: near-black, mono, corner brackets, grid
    font: '"Cascadia Code", Consolas, "Courier New", monospace', titleFont: '"Cascadia Code", Consolas, monospace', radius: 4, btn: 'hud',
    pal: { glass: 'rgba(5,9,9,0.93)', glassHi: 'rgba(0,255,205,0.05)', ink: '#03070a', paper: '#dfe8e6', text: '#d9f3ec', dim: '#6f8c86', teal: '#22e0b8', coral: '#ff5470', sage: '#8affc1', amber: '#ffd166' },
  },
  holo: { // D — instrument glass: smoked frosted body with depth + refracted edges, hard luminous instrumentation
    font: FONT, titleFont: FONTD, radius: 24, btn: 'holo',
    pal: { glass: 'rgba(10,16,24,0.5)', glassHi: 'rgba(120,225,255,0.10)', ink: '#070b12', paper: '#e8f4ff', text: '#eaf6ff', dim: '#93a9bd', teal: '#5ce1ff', coral: '#ff6b81', sage: '#7dffc4', amber: '#ffd479', cardFill: 'rgba(151,214,238,0.10)', cardInk: '#eaf6ff' },
  },
};
export const THEME_STATE = { name: 'classic', ...THEMES.classic };
export function applyTheme(name) {
  const t = THEMES[name] || THEMES.classic;
  THEME_STATE.name = THEMES[name] ? name : 'classic';
  Object.assign(THEME_STATE, t);
  Object.assign(C, C_BASE); // reset first so keys a theme doesn't set (cardFill…) can't leak from the previous theme
  Object.assign(C, t.pal);
}
export function setTheme(name) { applyTheme(name); localStorage.setItem('hw.theme', name); }
// apply before any panel draws (ui.js is imported before main.js builds panels)
// holo is the default design (Ansar 2026-12-11: "make it feel like THE FUTURE"); ?theme= still overrides.
const _themeParam = new URLSearchParams(location.search).get('theme');
applyTheme(_themeParam || localStorage.getItem('hw.theme') || 'holo');
export const font = (px, w = 500) => `${w} ${px}px ${THEME_STATE.font}`;
export const fontD = (px, w = 600) => `${w} ${px}px ${THEME_STATE.titleFont}`; // display type: titles, keys, micro-labels
const PX_PER_M = 1600; // canvas pixels per metre: 0.64 m panel = 1024 px

let audio;
export function click(f = 1400) {
  try {
    audio ||= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; o.type = 'triangle';
    g.gain.setValueAtTime(0.06, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.06);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.07);
  } catch {}
}

export function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}

/** AI math markup -> readable text: \frac{a}{b} -> (a)/(b), ^2 -> ², \Longleftrightarrow -> ⇔, \times -> ×. */
export function cleanMath(s) {
  let t = String(s ?? '');
  const sup = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', n: 'ⁿ' };
  t = t.replace(/\\\(([\s\S]*?)\\\)/g, '$1').replace(/\\\[[\s\S]*?\\\]/g, '$1');
  t = t.replace(/\\Longleftrightarrow(?![a-zA-Z])/g, ' ⇔ ').replace(/\\Leftrightarrow(?![a-zA-Z])/g, ' ⇔ ')
    .replace(/\\Rightarrow(?![a-zA-Z])/g, ' ⇒ ').replace(/\\rightarrow(?![a-zA-Z])/g, ' → ')
    .replace(/\\times(?![a-zA-Z])/g, ' × ').replace(/\\div(?![a-zA-Z])/g, ' ÷ ').replace(/\\pm(?![a-zA-Z])/g, ' ± ')
    .replace(/\\leq(?![a-zA-Z])/g, ' ≤ ').replace(/\\geq(?![a-zA-Z])/g, ' ≥ ').replace(/\\neq(?![a-zA-Z])/g, ' ≠ ')
    .replace(/\\cdot(?![a-zA-Z])/g, ' · ').replace(/\\pi(?![a-zA-Z])/g, 'π').replace(/\\theta(?![a-zA-Z])/g, 'θ')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)').replace(/\\sqrt(?![a-zA-Z{])/g, '√')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\^\{([^{}]+)\}/g, (m, g) => g.split('').map((c) => sup[c] || c).join(''))
    .replace(/\^([0-9n])/g, (m, g) => sup[g])
    .replace(/_\{([^{}]+)\}/g, '($1)')
    .replace(/\\[a-zA-Z]+/g, '').replace(/\\(?=\d)/g, '').replace(/[{}]/g, '').replace(/\\,/g, ' ').replace(/~/g, ' ')
    .replace(/ {2,}/g, ' ');
  return t;
}

/** Wrap text into lines that fit maxW; returns lines. */
export function wrap(ctx, text, maxW) {
  text = cleanMath(text);
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word; }
      else line = t;
      while (ctx.measureText(line).width > maxW && line.length > 1) { // very long token
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
        out.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out;
}

/** Draw wrapped text, return the y after it. Shrinks nothing: caller sizes the panel. */
export function para(ctx, text, x, y, maxW, px, color, lh = 1.32, weight = 500) {
  ctx.font = font(px, weight); ctx.fillStyle = color; ctx.textBaseline = 'top';
  for (const l of wrap(ctx, text, maxW)) { ctx.fillText(l, x, y); y += px * lh; }
  return y;
}

export class Panel {
  constructor({ w = 0.64, h = 0.42, title = '', render }) {
    this.wM = w; this.hM = h; this.title = title; this.render = render;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(w * PX_PER_M); this.canvas.height = Math.round(h * PX_PER_M);
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false }));
    this.mesh.renderOrder = 2; this.mesh.userData.panel = this;
    this.group = new THREE.Group(); this.group.add(this.mesh);
    this.regions = []; this.hover = null; this.pressed = null; this.visible = true; this.t0 = performance.now();
    this.dirty = true;
  }
  resize(hM) {
    if (Math.abs(hM - this.hM) < 0.005) return;
    this.hM = hM; this.canvas.height = Math.round(hM * PX_PER_M);
    this.mesh.geometry.dispose(); this.mesh.geometry = new THREE.PlaneGeometry(this.wM, hM);
    this.tex.dispose(); this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh.material.map = this.tex; this.dirty = true;
  }
  show(v = true) { if (v && !this.visible) this.t0 = performance.now(); this.visible = v; this.group.visible = v; if (v) { this.dirty = true; this._sweep = performance.now(); setTimeout(() => { this._sweep = 0; this.shimmerRect = null; this.dirty = true; }, 820); } } // data may have changed while hidden: always redraw on show; open runs a one-shot light sweep
  get W() { return this.canvas.width; } get H() { return this.canvas.height; }

  /** Register a hit region; draws nothing. */
  region(id, x, y, w, h, onPress, opts = {}) { this.regions.push({ id, x, y, w, h, onPress, ...opts }); }

  button(id, x, y, w, h, label, onPress, { kind = 'normal', icon = '', disabled = false, px = 30 } = {}) {
    const ctx = this.ctx, hov = this.hover === id, prs = this.pressed === id, style = THEME_STATE.btn;
    const accent = kind === 'primary' ? C.teal : kind === 'danger' ? C.coral : null;
    const sink = prs ? 4 : 0;
    ctx.save();
    if (style === 'stamp') { // B: ink-bordered tag / stamp on warm ground
      if (!disabled && hov) { ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 12; }
      rrect(ctx, x, y + sink, w, h - sink, 6);
      ctx.fillStyle = disabled ? 'rgba(255,255,255,0.04)' : accent || 'rgba(255,240,210,0.06)';
      ctx.fill(); ctx.shadowBlur = 0;
      ctx.strokeStyle = disabled ? C.dim : accent || C.text; ctx.lineWidth = 2.5; ctx.stroke();
      if (!prs) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; rrect(ctx, x + 3, y + h - 7 + sink, w - 6, 3, 1.5); ctx.fill(); }
    } else if (style === 'hud') { // C: sharp instrument key, 1px border, corner ticks
      rrect(ctx, x, y + sink, w, h - sink, 2);
      ctx.fillStyle = disabled ? 'rgba(255,255,255,0.03)' : accent || (hov ? 'rgba(34,224,184,0.14)' : 'rgba(255,255,255,0.03)');
      ctx.fill();
      ctx.strokeStyle = disabled ? 'rgba(255,255,255,0.12)' : accent || (hov ? C.teal : 'rgba(255,255,255,0.28)');
      ctx.lineWidth = 1.5; ctx.stroke();
      ctx.strokeStyle = disabled ? 'rgba(255,255,255,0.10)' : C.teal; ctx.lineWidth = 1.5;
      const t = 6; ctx.beginPath();
      ctx.moveTo(x + 1, y + sink + t); ctx.lineTo(x + 1, y + sink + 1); ctx.lineTo(x + t, y + sink + 1);
      ctx.moveTo(x + w - t, y + h - sink - 1); ctx.lineTo(x + w - 1, y + h - sink - 1); ctx.lineTo(x + w - 1, y + h - sink - t);
      ctx.stroke();
    } else if (style === 'glass') { // A: soft-gradient glass key with accent edge-light
      const r = Math.min(h / 2, h * 0.34);
      if (!disabled && hov) { ctx.shadowColor = accent || 'rgba(140,200,255,0.6)'; ctx.shadowBlur = 26; }
      const g = ctx.createLinearGradient(0, y + sink, 0, y + h);
      if (accent) { g.addColorStop(0, accent); g.addColorStop(1, C.ink); }
      else { g.addColorStop(0, hov ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0.05)'); }
      rrect(ctx, x, y + sink, w, h - sink, r); ctx.fillStyle = disabled ? 'rgba(255,255,255,0.05)' : g; ctx.fill();
      ctx.shadowBlur = 0;
      if (!prs && !disabled) { rrect(ctx, x + 2, y + 2, w - 4, h * 0.42, r); ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fill(); }
      rrect(ctx, x, y + sink, w, h - sink, r); ctx.strokeStyle = accent || 'rgba(160,210,255,0.35)'; ctx.lineWidth = hov ? 2.5 : 1.5; ctx.stroke();
    } else if (style === 'holo') { // D: machined key — bevelled smoked body, icon chip slot, under-glow, display type
      const r = Math.min(h / 2, 24);
      if (!disabled && (hov || prs)) { ctx.shadowColor = accent || C.teal; ctx.shadowBlur = prs ? 10 : 24; }
      const g = ctx.createLinearGradient(0, y + sink, 0, y + h);
      if (accent) { g.addColorStop(0, accent === C.coral ? 'rgba(255,107,129,0.50)' : 'rgba(92,225,255,0.46)'); g.addColorStop(1, 'rgba(8,20,32,0.85)'); }
      else { g.addColorStop(0, hov ? 'rgba(150,220,255,0.22)' : 'rgba(140,210,255,0.10)'); g.addColorStop(1, 'rgba(8,16,26,0.72)'); }
      rrect(ctx, x, y + sink, w, h - sink, r); ctx.fillStyle = disabled ? 'rgba(255,255,255,0.04)' : g; ctx.fill(); ctx.shadowBlur = 0;
      if (!prs && !disabled) { // top bevel light + bottom inner shadow: the key has real thickness
        rrect(ctx, x + 2, y + sink + 2, w - 4, (h - sink) * 0.44, r); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
        rrect(ctx, x + 2, y + h - 6, w - 4, 4, 2); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
      }
      rrect(ctx, x, y + sink, w, h - sink, r);
      ctx.strokeStyle = disabled ? 'rgba(255,255,255,0.12)' : accent || (hov ? C.teal : 'rgba(150,220,255,0.55)');
      ctx.lineWidth = hov ? 2.2 : 1.4; ctx.stroke();
      if (!disabled) { // under-glow line: the key reads as lit from below, like a console control
        ctx.save(); ctx.globalAlpha = hov ? 0.95 : 0.45; ctx.strokeStyle = accent || C.teal; ctx.lineWidth = 2;
        if (hov) { ctx.shadowColor = accent || C.teal; ctx.shadowBlur = 10; }
        ctx.beginPath(); ctx.moveTo(x + r * 0.8, y + h - 2 + sink); ctx.lineTo(x + w - r * 0.8, y + h - 2 + sink); ctx.stroke(); ctx.restore();
      }
      if (icon && !disabled) { // icon chip slot: the key carries its own symbol
        const cs = Math.min(h - 18, 40), cx = x + 12, cy = y + sink + (h - sink - cs) / 2;
        rrect(ctx, cx, cy, cs, cs, 10);
        ctx.fillStyle = (accent || C.teal) + '26'; ctx.fill();
        ctx.strokeStyle = (accent || C.teal) + (hov ? 'cc' : '66'); ctx.lineWidth = 1.4; ctx.stroke();
        ctx.fillStyle = accent || C.teal; ctx.font = fontD(Math.round(cs * 0.52), 600);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(icon, cx + cs / 2, cy + cs / 2 + 1);
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      }
    } else { // classic pill (default, unchanged)
      const fill = disabled ? 'rgba(255,255,255,0.05)' : kind === 'primary' ? C.teal : kind === 'danger' ? C.coral : 'rgba(255,255,255,0.10)';
      if (!disabled && hov) { ctx.shadowColor = kind === 'primary' ? C.teal : 'rgba(255,255,255,0.5)'; ctx.shadowBlur = 24; }
      rrect(ctx, x, y + sink, w, h - sink, h / 2); ctx.fillStyle = fill; ctx.fill();
      ctx.shadowBlur = 0;
      if (!prs && !disabled) { rrect(ctx, x + 2, y + 2, w - 4, h * 0.45, h / 2); ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fill(); }
      if (hov && !disabled) { rrect(ctx, x, y + sink, w, h - sink, h / 2); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 3; ctx.stroke(); }
    }
    const holo = THEME_STATE.btn === 'holo';
    ctx.fillStyle = disabled ? C.dim : holo ? (accent ? '#06121a' : C.text) : accent ? '#0a1214' : C.text;
    let size = px; ctx.font = holo ? fontD(size, 600) : font(size, 600);
    if (holo) { try { ctx.letterSpacing = '1.5px'; } catch {} }
    const text = holo ? label : (icon ? icon + '  ' : '') + label; // holo puts the icon in its own chip slot
    const chipW = holo && icon ? 12 + Math.min(h - 18, 40) + 12 : 0;
    while (ctx.measureText(text).width > w - 36 - chipW && size > 18) { size -= 1; ctx.font = holo ? fontD(size, 600) : font(size, 600); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x + chipW + (w - chipW) / 2, y + h / 2 + sink / 2 + 1);
    ctx.restore();
    if (!disabled) this.region(id, x, y, w, h, onPress);
  }

  redraw() {
    const ctx = this.ctx, W = this.W, H = this.H, th = THEME_STATE;
    this.regions = [];
    ctx.clearRect(0, 0, W, H);
    const R = th.radius;
    // body
    if (th.name === 'holo') { // D: instrument glass — smoked frosted body with real depth, lit from behind
      ctx.save(); // back glow: the panel floats above the room instead of sitting on it
      rrect(ctx, 10, 12, W - 20, H - 20, R);
      ctx.shadowColor = 'rgba(70,190,235,0.35)'; ctx.shadowBlur = 46; ctx.shadowOffsetY = 10;
      ctx.fillStyle = 'rgba(6,12,20,0.55)'; ctx.fill();
      ctx.restore();
      const bg = ctx.createLinearGradient(0, 6, 0, H - 6);
      bg.addColorStop(0, 'rgba(24,38,54,0.86)'); bg.addColorStop(0.4, 'rgba(13,22,34,0.82)'); bg.addColorStop(1, 'rgba(7,12,19,0.88)');
      rrect(ctx, 6, 6, W - 12, H - 12, R); ctx.fillStyle = bg; ctx.fill();
      const st = ctx.createLinearGradient(0, 0, W * 0.7, H * 0.5); // diagonal liquid-glass sheen
      st.addColorStop(0, 'rgba(255,255,255,0.07)'); st.addColorStop(0.35, 'rgba(255,255,255,0.02)'); st.addColorStop(0.6, 'rgba(255,255,255,0)');
      rrect(ctx, 6, 6, W - 12, H - 12, R); ctx.fillStyle = st; ctx.fill();
      const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75); // inner vignette: depth
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.30)');
      rrect(ctx, 6, 6, W - 12, H - 12, R); ctx.fillStyle = vg; ctx.fill();
    } else {
      rrect(ctx, 6, 6, W - 12, H - 12, R); ctx.fillStyle = C.glass; ctx.fill();
      const g = ctx.createLinearGradient(0, 0, 0, 120);
      g.addColorStop(0, th.name === 'aurora' ? 'rgba(160,210,255,0.14)' : 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      rrect(ctx, 6, 6, W - 12, H - 12, R); ctx.fillStyle = g; ctx.fill();
    }
    if (th.name === 'hud') { // C: faint grid, bright hairline, corner brackets
      ctx.save(); rrect(ctx, 6, 6, W - 12, H - 12, R); ctx.clip();
      ctx.strokeStyle = 'rgba(34,224,184,0.05)'; ctx.lineWidth = 1;
      for (let gx = 6; gx < W; gx += 48) { ctx.beginPath(); ctx.moveTo(gx, 6); ctx.lineTo(gx, H); ctx.stroke(); }
      for (let gy = 6; gy < H; gy += 48) { ctx.beginPath(); ctx.moveTo(6, gy); ctx.lineTo(W, gy); ctx.stroke(); }
      ctx.restore();
      rrect(ctx, 6.5, 6.5, W - 13, H - 13, R); ctx.strokeStyle = 'rgba(34,224,184,0.40)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.strokeStyle = C.teal; ctx.lineWidth = 3; const b = 26; ctx.beginPath();
      ctx.moveTo(8, 8 + b); ctx.lineTo(8, 8); ctx.lineTo(8 + b, 8);
      ctx.moveTo(W - 8 - b, 8); ctx.lineTo(W - 8, 8); ctx.lineTo(W - 8, 8 + b);
      ctx.moveTo(8, H - 8 - b); ctx.lineTo(8, H - 8); ctx.lineTo(8 + b, H - 8);
      ctx.moveTo(W - 8 - b, H - 8); ctx.lineTo(W - 8, H - 8); ctx.lineTo(W - 8, H - 8 - b);
      ctx.stroke();
    } else if (th.name === 'notes') { // B: warm double border (printed-card feel)
      rrect(ctx, 6.5, 6.5, W - 13, H - 13, R); ctx.strokeStyle = 'rgba(240,231,214,0.30)'; ctx.lineWidth = 2; ctx.stroke();
      rrect(ctx, 12, 12, W - 24, H - 24, Math.max(2, R - 6)); ctx.strokeStyle = 'rgba(240,231,214,0.12)'; ctx.lineWidth = 1; ctx.stroke();
    } else if (th.name === 'holo') { // D: double hairline frame + refracted fringe + instrument brackets
      const sh = ctx.createLinearGradient(0, 6, 0, 96);
      sh.addColorStop(0, 'rgba(140,230,255,0.10)'); sh.addColorStop(1, 'rgba(140,230,255,0)');
      rrect(ctx, 6, 6, W - 12, 90, R); ctx.fillStyle = sh; ctx.fill();
      ctx.save(); // outer luminous rim
      rrect(ctx, 6.5, 6.5, W - 13, H - 13, R);
      ctx.strokeStyle = 'rgba(170,240,255,0.72)'; ctx.lineWidth = 1.6;
      ctx.shadowColor = 'rgba(92,225,255,0.7)'; ctx.shadowBlur = 12; ctx.stroke();
      ctx.restore();
      ctx.save(); // refracted fringe: cool + warm hairlines just inside the rim, like light bending in glass
      rrect(ctx, 9.5, 9.5, W - 19, H - 19, Math.max(2, R - 3));
      ctx.strokeStyle = 'rgba(120,225,255,0.30)'; ctx.lineWidth = 1; ctx.stroke();
      rrect(ctx, 11.5, 11.5, W - 23, H - 23, Math.max(2, R - 4));
      ctx.strokeStyle = 'rgba(255,150,190,0.16)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      ctx.save(); // glass lip: a 1px light catch along the inner top edge sells the material
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(6 + R, 7.5); ctx.lineTo(W - 6 - R, 7.5); ctx.stroke();
      ctx.restore();
      ctx.save(); // corner brackets with node dots: the signature instrument-glass detail
      ctx.strokeStyle = 'rgba(195,246,255,0.95)'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(92,225,255,0.9)'; ctx.shadowBlur = 9;
      const b = 34, o = 9;
      ctx.beginPath();
      ctx.moveTo(o, o + b); ctx.lineTo(o, o); ctx.lineTo(o + b, o);
      ctx.moveTo(W - o - b, o); ctx.lineTo(W - o, o); ctx.lineTo(W - o, o + b);
      ctx.moveTo(o, H - o - b); ctx.lineTo(o, H - o); ctx.lineTo(o + b, H - o);
      ctx.moveTo(W - o - b, H - o); ctx.lineTo(W - o, H - o); ctx.lineTo(W - o, H - o - b);
      ctx.stroke();
      ctx.fillStyle = 'rgba(220,250,255,0.95)';
      for (const [nx, ny] of [[o, o + b], [o + b, o], [W - o - b, o], [W - o, o + b], [o, H - o - b], [o + b, H - o], [W - o - b, H - o], [W - o, H - o - b]]) {
        ctx.beginPath(); ctx.arc(nx, ny, 2.6, 0, 7); ctx.fill();
      }
      ctx.restore();
      ctx.save(); // header dot-matrix microtexture: cockpit density without moiré in the body
      rrect(ctx, 6, 6, W - 12, 108, R); ctx.clip();
      ctx.fillStyle = 'rgba(150,230,255,0.05)';
      for (let dx = 16; dx < W; dx += 14) for (let dy = 16; dy < 108; dy += 14) ctx.fillRect(dx, dy, 1.6, 1.6);
      ctx.restore();
    } else { // classic + aurora
      rrect(ctx, 6.5, 6.5, W - 13, H - 13, R);
      ctx.strokeStyle = th.name === 'aurora' ? 'rgba(120,190,255,0.30)' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 2; ctx.stroke();
      if (th.name === 'aurora') { // accent edge-light along the top
        const eg = ctx.createLinearGradient(0, 6, 0, 60); eg.addColorStop(0, 'rgba(79,216,255,0.30)'); eg.addColorStop(1, 'rgba(79,216,255,0)');
        rrect(ctx, 6, 6, W - 12, 60, R); ctx.fillStyle = eg; ctx.fill();
      }
    }
    // grab bar
    const gw = W * 0.34, gx = (W - gw) / 2, grabHot = this.hover === '__grab' || this.dragging;
    rrect(ctx, gx, 18, gw, th.name === 'holo' ? 6 : 12, th.name === 'hud' ? 2 : 6);
    if (th.name === 'holo') { ctx.save(); if (grabHot) { ctx.shadowColor = C.teal; ctx.shadowBlur = 12; } ctx.fillStyle = grabHot ? C.teal : 'rgba(120,225,255,0.45)'; ctx.fill(); ctx.restore(); }
    else { ctx.fillStyle = grabHot ? C.teal : (th.name === 'notes' ? 'rgba(240,231,214,0.30)' : 'rgba(255,255,255,0.32)'); ctx.fill(); }
    this.region('__grab', gx - 40, 0, gw + 80, 52, null, { grab: true });
    if (this.accent) { // content-shaped header: the panel carries its own subject's colour, not a generic tint
      const ab = ctx.createLinearGradient(0, 6, 0, 110);
      ab.addColorStop(0, this.accent + '2e'); ab.addColorStop(1, this.accent + '00');
      rrect(ctx, 6, 6, W - 12, 104, R); ctx.fillStyle = ab; ctx.fill();
    }
    if (this.glyph) { // medallion: the panel wears the symbol of what it holds
      ctx.save(); ctx.beginPath(); ctx.arc(52, 52, 27, 0, 7);
      ctx.fillStyle = (this.accent || C.teal) + '22'; ctx.fill();
      ctx.strokeStyle = this.accent || C.teal; ctx.lineWidth = 2;
      ctx.shadowColor = this.accent || C.teal; ctx.shadowBlur = 10; ctx.stroke(); ctx.shadowBlur = 0;
      ctx.font = font(26, 700); ctx.fillStyle = this.accent || C.teal;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(this.glyph, 52, 53);
      ctx.restore(); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    }
    if (this.title) {
      ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      const tx = this.glyph ? 96 : 40;
      if (th.name === 'holo') {
        ctx.font = fontD(27, 600); ctx.fillStyle = 'rgba(205,245,255,0.96)';
        try { ctx.letterSpacing = '4px'; } catch {}
        ctx.save(); ctx.shadowColor = 'rgba(92,225,255,0.55)'; ctx.shadowBlur = 12;
        ctx.fillText(this.title.toUpperCase(), tx, 44); ctx.restore();
        try { ctx.letterSpacing = '0px'; } catch {}
        const rw = W - 44 - tx; // instrument rule under the title: ticks + status LED read as a live panel
        ctx.strokeStyle = 'rgba(150,230,255,0.28)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(tx, 86); ctx.lineTo(tx + rw, 86); ctx.stroke();
        ctx.beginPath();
        for (let i = 1; i <= 3; i++) { const px2 = tx + rw * (i / 4); ctx.moveTo(px2, 82); ctx.lineTo(px2, 90); }
        ctx.stroke();
        ctx.save(); ctx.fillStyle = C.teal; ctx.shadowColor = C.teal; ctx.shadowBlur = 8;
        ctx.beginPath(); ctx.arc(tx + rw - 4, 86, 3.4, 0, 7); ctx.fill(); ctx.restore();
      } else {
        ctx.font = `600 30px ${th.titleFont}`; ctx.fillStyle = th.name === 'notes' ? C.amber : C.dim;
        ctx.fillText(th.name === 'hud' ? '[ ' + this.title.toUpperCase() + ' ]' : this.title.toUpperCase(), tx, 46);
      }
    }
    ctx.textAlign = 'left';
    this.shimmerRect = this._sweep && performance.now() - this._sweep < 800 ? { x: 0, y: 0, w: this.W, h: this.H } : null; // open-sweep band rides the shimmer shader
    this.dirty = false; // clear BEFORE render: frames the render itself asks for (reveal anims, shimmer busy) must survive to the next tick
    this.render?.(ctx, this);
    this.tex.needsUpdate = true;
  }

  /** Animated "looking…" light band over a canvas-px rect (null hides it). Pure shader: no canvas redraws. */
  shimmer(rect, color = 0x3fc1b0) {
    if (!rect) { if (this.sh) this.sh.visible = false; return; }
    if (!this.sh) {
      this.sh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms: { t: { value: 0 }, c: { value: new THREE.Color(color) }, a: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform float t; uniform vec3 c; uniform float a; varying vec2 vUv; void main(){ float x = vUv.x * 0.8 + vUv.y * 0.2 - fract(t * 0.55) * 1.6 + 0.3; float b = exp(-x * x * 40.0); float edge = smoothstep(0.0, 0.04, vUv.x) * smoothstep(0.0, 0.04, 1.0 - vUv.x) * smoothstep(0.0, 0.08, vUv.y) * smoothstep(0.0, 0.08, 1.0 - vUv.y); gl_FragColor = vec4(c, (0.10 + 0.32 * b) * edge * a); }',
      }));
      this.sh.renderOrder = 3; this.mesh.add(this.sh);
    }
    const { x, y, w, h } = rect, sx = w / this.W * this.wM, sy = h / this.H * this.hM;
    this.sh.scale.set(sx, sy, 1); this.sh.position.set((x + w / 2) / this.W * this.wM - this.wM / 2, this.hM / 2 - (y + h / 2) / this.H * this.hM, 0.002);
    this.sh.material.uniforms.c.value.set(color); this.sh.visible = true;
  }

  /** World point -> canvas px + local depth. */
  toCanvas(worldPos) {
    const p = this.mesh.worldToLocal(worldPos.clone());
    return { x: (p.x / this.wM + 0.5) * this.W, y: (0.5 - p.y / this.hM) * this.H, z: p.z };
  }
  hit(cx, cy) {
    if (cx < 0 || cy < 0 || cx > this.W || cy > this.H) return null;
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) return r;
    }
    return { id: '__body' };
  }
  tick(now) {
    const k = Math.min(1, (now - this.t0) / 220), e = 1 - Math.pow(1 - k, 3);
    this.mesh.scale.setScalar(0.96 + 0.04 * e); this.mesh.material.opacity = e;
    if (this.sh?.visible) this.sh.material.uniforms.t.value = now / 1000;
    // redraw at most ~45 times a second per panel; animations never cost a full canvas upload every frame
    if (this.dirty && now - (this.lastDraw || 0) > (this.minGap ?? 22)) { this.lastDraw = now; this.redraw(); }
  }
}

/** Hands + controllers -> poke, ray hover, pinch click, grab-bar drag. */
export class Input {
  constructor(renderer, scene, camera, panels) {
    this.r = renderer; this.scene = scene; this.camera = camera; this.panels = panels;
    this.hands = [0, 1].map((i) => renderer.xr.getHand(i));
    this.ctrls = [0, 1].map((i) => renderer.xr.getController(i));
    this.state = [{}, {}];
    this.ray = new THREE.Raycaster();
    const tipGeo = new THREE.SphereGeometry(0.006, 16, 12);
    this.vis = [0, 1].map((i) => {
      const g = new THREE.Group();
      const tip = new THREE.Mesh(tipGeo, new THREE.MeshBasicMaterial({ color: C.teal, transparent: true, opacity: 0.9 }));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
      const dot = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.010, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false }));
      dot.renderOrder = 10; line.frustumCulled = false;
      g.add(tip, line, dot); scene.add(g); return { g, tip, line, dot };
    });
    // joint dots so he can see tracking quality
    this.jointDots = [0, 1].map(() => {
      const m = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }), 25);
      m.frustumCulled = false; scene.add(m); return m;
    });
    this.ctrls.forEach((c, i) => {
      scene.add(c);
      c.addEventListener('selectstart', () => { this.state[i].ctrlPinch = true; });
      c.addEventListener('selectend', () => { this.state[i].ctrlPinch = false; });
    });
    this.tmp = new THREE.Matrix4();
  }

  joint(hand, name) { const j = hand.joints?.[name]; return j && j.visible !== false && j.position ? j : null; }

  sample(i, frame) {
    const hand = this.hands[i], s = this.state[i];
    const tip = this.joint(hand, 'index-finger-tip'), thumb = this.joint(hand, 'thumb-tip'), knuckle = this.joint(hand, 'index-finger-phalanx-proximal');
    const head = new THREE.Vector3(); this.camera.getWorldPosition(head);
    if (tip && thumb && knuckle) {
      const tp = tip.getWorldPosition(new THREE.Vector3()), th = thumb.getWorldPosition(new THREE.Vector3()), kn = knuckle.getWorldPosition(new THREE.Vector3());
      const d = tp.distanceTo(th);
      s.pinch = s.pinch ? d < 0.035 : d < 0.018; // hysteresis
      // shoulder-anchored ray like the Quest system pointer
      const side = i === 0 ? -1 : 1, right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion()));
      const shoulder = head.clone().add(new THREE.Vector3(0, -0.18, 0)).addScaledVector(right, 0.17 * (hand.userData.handedness === 'left' ? -1 : hand.userData.handedness === 'right' ? 1 : side));
      const pinchPt = tp.clone().lerp(th, 0.5);
      return { kind: 'hand', poke: tp, pinchPt, pinch: s.pinch, ray: { o: kn, d: kn.clone().sub(shoulder).normalize() }, hand };
    }
    const c = this.ctrls[i];
    if (c.visible !== false && c.matrixWorld && s.ctrlPinch !== undefined) {
      const o = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld);
      const d = new THREE.Vector3(0, 0, -1).transformDirection(c.matrixWorld);
      return { kind: 'ctrl', poke: null, pinchPt: o.clone().addScaledVector(d, 0.05), pinch: !!s.ctrlPinch, ray: { o, d } };
    }
    return null;
  }

  update(now) {
    const vis = this.panels.filter((p) => p.visible);
    const meshes = vis.map((p) => p.mesh);
    for (let i = 0; i < 2; i++) {
      const s = this.state[i], v = this.vis[i], src = this.sample(i);
      this.drawJoints(i);
      if (!src) { v.g.visible = false; this.release(i); continue; }
      v.g.visible = true;
      let target = null; // {panel, region, cx, cy, mode}
      // 1) poke: fingertip near a panel face
      if (src.poke) {
        v.tip.position.copy(src.poke); v.tip.visible = true;
        for (const p of vis) {
          const c = p.toCanvas(src.poke);
          if (c.z > -0.02 && c.z < 0.05) { const r = p.hit(c.x, c.y); if (r) { target = { p, r, c, mode: 'poke' }; break; } }
        }
      } else v.tip.visible = false;
      // 2) ray (only when not poking something)
      let hitPoint = null;
      if (!target && src.ray && !s.drag) {
        this.ray.set(src.ray.o, src.ray.d);
        const h = this.ray.intersectObjects(meshes, false)[0];
        if (h && h.distance > 0.12) {
          const p = h.object.userData.panel, c = p.toCanvas(h.point), r = p.hit(c.x, c.y);
          if (r) { target = { p, r, c, mode: 'ray' }; hitPoint = h.point; }
        }
      }
      // ray visuals
      const showRay = src.ray && !s.drag && (!target || target.mode === 'ray');
      v.line.visible = showRay && !!hitPoint; v.dot.visible = !!hitPoint;
      if (showRay && hitPoint) {
        v.line.geometry.setFromPoints([src.ray.o, hitPoint]);
        v.dot.position.copy(hitPoint); v.dot.quaternion.copy(target.p.mesh.getWorldQuaternion(new THREE.Quaternion()));
        v.dot.scale.setScalar(src.pinch ? 0.7 : 1);
      }
      // dragging a panel by its grab bar
      if (s.drag) {
        if (!src.pinch) { this.release(i); continue; }
        const p = s.drag.panel, goal = src.pinchPt.clone().add(s.drag.offset);
        if (s.drag.mode === 'ray') { // move along the ray at the grab distance
          goal.copy(src.ray.o).addScaledVector(src.ray.d, s.drag.dist).add(s.drag.offset);
        }
        p.group.position.lerp(goal, 0.6);
        const head = new THREE.Vector3(); this.camera.getWorldPosition(head);
        p.group.lookAt(head.x, p.group.position.y, head.z);
        p.group.rotateX(-Math.atan2(head.y - p.group.position.y, Math.hypot(head.x - p.group.position.x, head.z - p.group.position.z)) * 0.6);
        continue;
      }
      // turning / resizing a 3D model (pinch on it; pinch with both hands to resize)
      if (s.rot) { if (!src.pinch) { s.rot = null; s.down = false; continue; } this.rotateGrab(i, src); continue; }
      if (!target && src.pinch && !s.down) { const gr = this.pickGrabbable(i, src); if (gr) { s.down = true; s.rot = gr; click(700); continue; } }
      // hover
      const id = target ? target.r.id : null;
      if (s.hoverPanel && (s.hoverPanel !== target?.p || s.hoverId !== id)) { s.hoverPanel.hover = null; s.hoverPanel.dirty = true; }
      if (target) { if (target.p.hover !== id) { target.p.hover = id; target.p.dirty = true; } }
      s.hoverPanel = target?.p; s.hoverId = id;
      // press logic
      const pressing = target && (target.mode === 'poke' ? target.c.z < 0.006 : src.pinch);
      if (pressing && !s.down) {
        s.down = true;
        if (target.r.grab) {
          const p = target.p, start = target.mode === 'poke' ? src.pinchPt : hitPoint;
          if (target.mode === 'ray' || src.pinch) {
            s.drag = { panel: p, mode: target.mode, offset: p.group.position.clone().sub(start), dist: start.distanceTo(src.ray.o) };
            if (target.mode === 'ray') s.drag.offset = p.group.position.clone().sub(hitPoint);
            p.dragging = true; p.dirty = true; click(900);
          }
        } else if (target.r.onPress) {
          target.p.pressed = target.r.id; target.p.dirty = true; s.pressedPanel = target.p;
          click(); this.pulse(target.mode === 'poke' ? src.poke : hitPoint);
          try { target.r.onPress(target.c); } catch (e) { console.error(e); }
        }
      } else if (!pressing && s.down) {
        // release needs the finger to back off a bit (poke) or the pinch to open
        if (!target || target.mode === 'ray' || target.c.z > 0.02) this.release(i);
      }
    }
  }

  /** Head-gaze dwell select: look at a button and hold ~1 s; a ring fills and fires it.
   *  Quest WebXR has no eye-tracking module, so "gaze" is the head direction; the ring makes the dwell visible. */
  gaze(now, headPos, headDir, on = true) {
    const g = (this.gazeState ||= { p: null, id: null, t0: 0 });
    if (!this.gazeRing) {
      const grp = new THREE.Group(); grp.visible = false; this.scene.add(grp);
      const mk = (geo, col) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending })); m.renderOrder = 14; grp.add(m); return m; };
      this.gazeRing = { g: grp, track: mk(new THREE.RingGeometry(0.016, 0.0175, 48), 0x5ce1ff), arc: mk(new THREE.RingGeometry(0.016, 0.021, 48, 1, Math.PI / 2, 0.0001), 0x9ff9ff) };
    }
    const R = this.gazeRing;
    const fail = () => { if (g.p) { g.p.hover = null; g.p.dirty = true; } g.p = null; g.id = null; R.g.visible = false; };
    if (!on) return fail();
    this.ray.set(headPos, headDir);
    const meshes = this.panels.filter((p) => p.visible).map((p) => p.mesh);
    const h = this.ray.intersectObjects(meshes, false)[0];
    if (!h || h.distance < 0.25) return fail();
    const p = h.object.userData.panel, c = p.toCanvas(h.point), r = p.hit(c.x, c.y);
    if (!r || !r.onPress || r.grab) return fail();
    if (g.p !== p || g.id !== r.id) {
      if (g.p) { g.p.hover = null; g.p.dirty = true; }
      g.p = p; g.id = r.id; g.t0 = now; p.hover = r.id; p.dirty = true; click(600);
    }
    const k = Math.min(1, (now - g.t0) / 1000);
    R.g.visible = true;
    const lx = (c.x / p.W - 0.5) * p.wM, ly = (0.5 - c.y / p.H) * p.hM;
    R.g.position.copy(p.mesh.localToWorld(new THREE.Vector3(lx, ly, 0.006)));
    R.g.quaternion.copy(p.mesh.getWorldQuaternion(new THREE.Quaternion()));
    R.track.material.opacity = 0.25; R.arc.material.opacity = 0.9;
    R.arc.geometry.dispose(); R.arc.geometry = new THREE.RingGeometry(0.016, 0.021, 48, 1, Math.PI / 2, -Math.PI * 2 * Math.max(0.0001, k));
    if (k >= 1) { fail(); click(); this.pulse(R.g.position.clone()); try { r.onPress(c); } catch (e) { console.error(e); } }
  }

  pickGrabbable(i, src) {
    const list = (typeof this.grabbables === 'function' ? this.grabbables() : this.grabbables || []).filter((o) => o && o.visible && o.parent);
    for (const obj of list) {
      const sphere = new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
      if (!isFinite(sphere.radius) || sphere.radius <= 0) continue;
      let mode = null, start = null, dist = 0;
      if (src.pinchPt && src.pinchPt.distanceTo(sphere.center) < sphere.radius * 1.15) { mode = 'near'; start = src.pinchPt.clone(); }
      else if (src.ray) {
        this.ray.set(src.ray.o, src.ray.d);
        const hit = this.ray.ray.intersectSphere(sphere, new THREE.Vector3());
        if (hit) { mode = 'ray'; start = hit; dist = hit.distanceTo(src.ray.o); }
      }
      if (!mode) continue;
      const g = { obj, mode, start, dist, q0: obj.quaternion.clone(), s0: obj.scale.x };
      const other = this.state[1 - i].rot;
      if (other && other.obj === obj) { const o = this.grabPoint(1 - i, other); if (o) g.pair = other.pair = { d0: o.distanceTo(start), s0: obj.scale.x }; }
      return g;
    }
    return null;
  }

  grabPoint(i, g) {
    const src = this.sample(i); if (!src) return null;
    return g.mode === 'near' ? src.pinchPt.clone() : src.ray.o.clone().addScaledVector(src.ray.d, g.dist);
  }

  rotateGrab(i, src) {
    const g = this.state[i].rot, cur = g.mode === 'near' ? src.pinchPt.clone() : src.ray.o.clone().addScaledVector(src.ray.d, g.dist);
    const other = this.state[1 - i].rot;
    if (g.pair && other && other.obj === g.obj) { // two hands: spread to grow, pinch together to shrink
      const o = this.grabPoint(1 - i, other); if (!o) return;
      const k = THREE.MathUtils.clamp(g.pair.s0 * o.distanceTo(cur) / Math.max(0.02, g.pair.d0), 0.4, 3.5);
      g.obj.scale.setScalar(k); return;
    }
    const delta = cur.sub(g.start), camQ = this.camera.getWorldQuaternion(new THREE.Quaternion());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camQ), up = new THREE.Vector3(0, 1, 0);
    const turn = new THREE.Quaternion().setFromAxisAngle(up, delta.dot(right) * 9).multiply(new THREE.Quaternion().setFromAxisAngle(right, -delta.y * 9));
    const parentQ = g.obj.parent.getWorldQuaternion(new THREE.Quaternion()), inv = parentQ.clone().invert();
    g.obj.quaternion.copy(inv.multiply(turn).multiply(parentQ).multiply(g.q0));
  }

  release(i) {
    const s = this.state[i];
    s.rot = null;
    if (s.drag) { s.drag.panel.dragging = false; s.drag.panel.dirty = true; s.drag = null; }
    if (s.pressedPanel) { s.pressedPanel.pressed = null; s.pressedPanel.dirty = true; s.pressedPanel = null; }
    s.down = false;
  }

  pulse(at) {
    if (!at) return;
    const m = new THREE.Mesh(new THREE.RingGeometry(0.004, 0.007, 32), new THREE.MeshBasicMaterial({ color: C.teal, transparent: true, depthTest: false }));
    m.position.copy(at); m.lookAt(this.camera.getWorldPosition(new THREE.Vector3())); m.renderOrder = 11; this.scene.add(m);
    const t0 = performance.now();
    const step = () => { const k = (performance.now() - t0) / 260; if (k >= 1) { this.scene.remove(m); return; }
      m.scale.setScalar(1 + k * 3); m.material.opacity = 1 - k; requestAnimationFrame(step); };
    step();
  }

  drawJoints(i) {
    const hand = this.hands[i], m = this.jointDots[i];
    let n = 0;
    if (hand.joints) for (const k in hand.joints) {
      const j = hand.joints[k]; if (!j.visible || n >= 25) continue;
      this.tmp.copy(j.matrixWorld); m.setMatrixAt(n++, this.tmp);
    }
    m.count = n; m.instanceMatrix.needsUpdate = true;
  }
}
