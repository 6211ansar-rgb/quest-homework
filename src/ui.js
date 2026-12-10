// Floating canvas panels + hand input (poke, pinch-ray, pinch-drag grab bar) for WebXR.
import * as THREE from 'three';

export const C = {
  glass: 'rgba(17,21,28,0.9)', glassHi: 'rgba(255,255,255,0.08)', ink: '#1d232c', paper: '#f4efe4',
  text: '#eef1f5', dim: '#9aa6b5', teal: '#3fc1b0', coral: '#ff5a4e', sage: '#7fbf8a', amber: '#ffb547',
};
const FONT = '"Segoe UI", system-ui, sans-serif';
export const font = (px, w = 500) => `${w} ${px}px ${FONT}`;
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

/** Wrap text into lines that fit maxW; returns lines. */
export function wrap(ctx, text, maxW) {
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
  show(v = true) { if (v && !this.visible) this.t0 = performance.now(); this.visible = v; this.group.visible = v; }
  get W() { return this.canvas.width; } get H() { return this.canvas.height; }

  /** Register a hit region; draws nothing. */
  region(id, x, y, w, h, onPress, opts = {}) { this.regions.push({ id, x, y, w, h, onPress, ...opts }); }

  button(id, x, y, w, h, label, onPress, { kind = 'normal', icon = '', disabled = false, px = 30 } = {}) {
    const ctx = this.ctx, hov = this.hover === id, prs = this.pressed === id;
    const fill = disabled ? 'rgba(255,255,255,0.05)' : kind === 'primary' ? C.teal : kind === 'danger' ? C.coral : 'rgba(255,255,255,0.10)';
    ctx.save();
    if (!disabled && hov) { ctx.shadowColor = kind === 'primary' ? C.teal : 'rgba(255,255,255,0.5)'; ctx.shadowBlur = 24; }
    const sink = prs ? 4 : 0;
    rrect(ctx, x, y + sink, w, h - sink, h / 2); ctx.fillStyle = fill; ctx.fill();
    ctx.shadowBlur = 0;
    if (!prs && !disabled) { rrect(ctx, x + 2, y + 2, w - 4, h * 0.45, h / 2); ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fill(); }
    if (hov && !disabled) { rrect(ctx, x, y + sink, w, h - sink, h / 2); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 3; ctx.stroke(); }
    ctx.fillStyle = disabled ? C.dim : kind === 'primary' ? '#06211d' : C.text;
    let size = px; ctx.font = font(size, 600);
    const text = (icon ? icon + '  ' : '') + label;
    while (ctx.measureText(text).width > w - 36 && size > 18) { size -= 1; ctx.font = font(size, 600); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + w / 2, y + h / 2 + sink / 2 + 1);
    ctx.restore();
    if (!disabled) this.region(id, x, y, w, h, onPress);
  }

  redraw() {
    const ctx = this.ctx, W = this.W, H = this.H;
    this.regions = [];
    ctx.clearRect(0, 0, W, H);
    // glass body
    rrect(ctx, 6, 6, W - 12, H - 12, 34); ctx.fillStyle = C.glass; ctx.fill();
    const g = ctx.createLinearGradient(0, 0, 0, 120); g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    rrect(ctx, 6, 6, W - 12, H - 12, 34); ctx.fillStyle = g; ctx.fill();
    rrect(ctx, 6.5, 6.5, W - 13, H - 13, 34); ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 2; ctx.stroke();
    // grab bar
    const gw = W * 0.34, gx = (W - gw) / 2, grabHot = this.hover === '__grab' || this.dragging;
    rrect(ctx, gx, 18, gw, 12, 6); ctx.fillStyle = grabHot ? C.teal : 'rgba(255,255,255,0.32)'; ctx.fill();
    this.region('__grab', gx - 40, 0, gw + 80, 52, null, { grab: true });
    if (this.title) { ctx.font = font(30, 600); ctx.fillStyle = C.dim; ctx.textBaseline = 'top'; ctx.textAlign = 'left'; ctx.fillText(this.title.toUpperCase(), 40, 46); }
    ctx.textAlign = 'left';
    this.shimmerRect = null;
    this.render?.(ctx, this);
    this.tex.needsUpdate = true; this.dirty = false;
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
