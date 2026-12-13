// Ambient presence: the AI's spatial body. The Drift volumetric orb (design/ambient-companion.html, the form
// Ansar approved) rendered as a billboarded canvas texture in the room, plus the dictation caption above it.
// No panels: the orb IS the interface. The ray-march engine below is ported byte-for-byte from the mock-up —
// same noise, same march, same layers, same state table — so the thing in the room looks like what he picked.
import * as THREE from 'three';

const TINTS = {
  warm: ['#fff8ec', '#ffe3b0', '#ffb46b', '#ff8a3c', '#e85a20'],
  cool: ['#f4f2ff', '#d9d2ff', '#b9a3ff', '#8f7ae0', '#6a55b8'],
};

/* state behaviour: swirl speed, energy, palette, lean — the approved table (+ asleep = dim idle) */
const STATE = {
  asleep:    { swirl: .5, dim: .55, pal: 'warm', lean: 0 },
  idle:      { swirl: 1.0, dim: 1.0, pal: 'warm', lean: 0 },
  wake:      { swirl: 1.6, dim: 1.2, pal: 'warm', lean: 0 },
  listening: { swirl: 1.7, dim: 1.15, pal: 'warm', lean: 1 },
  thinking:  { swirl: .45, dim: .85, pal: 'cool', lean: 0 },
  speaking:  { swirl: 1.5, dim: 1.1, pal: 'warm', lean: 0 },
};

/* cheap smooth turbulence — layered sines, good enough at this scale (mock-up nz, unchanged) */
const nz = (x, y, t) =>
  Math.sin(x * .045 + t * 1.35) + Math.sin(y * .06 - t * .8) +
  Math.sin((x + y) * .032 + t * .6) + Math.sin((x - y) * .05 - t * 1.1);

export class Ambient {
  constructor(scene) {
    this.scene = scene; this.placed = false; this.stateName = 'asleep';
    this.cap = { status: 'asleep — say "hey ember"', you: '', ai: '' }; this.capDirty = true;
    this.mtl = 0; this.nsl = 0; this.t = 0; this.last = performance.now();

    // pre-rendered tinted soft sprites (mock-up sprites, unchanged)
    this.sprites = {};
    for (const pal of Object.values(TINTS))
      for (const c of pal) {
        const s = document.createElement('canvas'); s.width = s.height = 64;
        const g = s.getContext('2d');
        const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        rg.addColorStop(0, c); rg.addColorStop(.45, c + 'aa'); rg.addColorStop(1, c + '00');
        g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
        this.sprites[c] = s;
      }

    // orb texture canvas + volumetric scratch canvas
    this.W = 512; this.H = 512;
    this.cv = document.createElement('canvas'); this.cv.width = this.W; this.cv.height = this.H;
    this.ctx = this.cv.getContext('2d');
    this.vol = document.createElement('canvas');
    this.tex = new THREE.CanvasTexture(this.cv); this.tex.colorSpace = THREE.SRGBColorSpace;

    const orbMat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.orb = new THREE.Mesh(new THREE.PlaneGeometry(.62, .62), orbMat);
    this.group = new THREE.Group(); this.group.add(this.orb);

    // light pool: the orb throwing light down onto the desk/floor (horizontal additive plane)
    const pc = document.createElement('canvas'); pc.width = pc.height = 256;
    const pg = pc.getContext('2d');
    const grd = pg.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, 'rgba(255,166,88,.42)'); grd.addColorStop(.55, 'rgba(255,166,88,.16)'); grd.addColorStop(1, 'rgba(255,166,88,0)');
    pg.fillStyle = grd; pg.fillRect(0, 0, 256, 256);
    this.poolTex = new THREE.CanvasTexture(pc);
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(.95, .95),
      new THREE.MeshBasicMaterial({ map: this.poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: .5 }));
    this.pool.rotation.x = -Math.PI / 2; this.pool.position.y = -.52;
    this.group.add(this.pool);

    // dictation caption: smoked-glass pill above the orb showing his words going through
    this.capCv = document.createElement('canvas'); this.capCv.width = 768; this.capCv.height = 192;
    this.capCtx = this.capCv.getContext('2d');
    this.capTex = new THREE.CanvasTexture(this.capCv); this.capTex.colorSpace = THREE.SRGBColorSpace;
    this.capMesh = new THREE.Mesh(new THREE.PlaneGeometry(.66, .165),
      new THREE.MeshBasicMaterial({ map: this.capTex, transparent: true, depthWrite: false }));
    this.capMesh.position.y = .40;
    this.group.add(this.capMesh);

    this.base = new THREE.Vector3();
    scene.add(this.group);
    this.drawCaption();
  }

  /* anchor the presence in front of his head at sitting/standing height */
  placeFromPose(pose, camera) {
    const p = pose.transform.position;
    const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    this.placeAt(new THREE.Vector3(p.x, p.y, p.z), fwd);
  }
  placeAt(head, fwd) {
    this.base.set(head.x + fwd.x * 1.05, head.y - .30, head.z + fwd.z * 1.05);
    this.group.position.copy(this.base);
    this.placed = true;
  }
  setState(s) { if (STATE[s] && s !== this.stateName) { this.stateName = s; } }
  caption(patch) { Object.assign(this.cap, patch); this.capDirty = true; }

  tick(t, camera) {
    if (!this.placed) return;
    const dt = Math.min((t - this.last) / 1000, .05); this.last = t;
    const st = STATE[this.stateName] || STATE.idle;
    this.t += dt; this.mtl += dt; this.nsl += dt * st.swirl;
    const W = this.W, H = this.H, ctx = this.ctx;
    let surge = 1;
    if (this.stateName === 'speaking') surge = .75 + .45 * ((Math.sin(this.t * 9.1) + Math.sin(this.t * 13.7 + 1.3)) * .5 + .5);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    const flick = .88 + .12 * (nz(7, 3, this.t * 2.2) * .25);
    const energy = st.dim * surge * flick;
    const pal = TINTS[st.pal];
    const R = W * .28 * (1 + .025 * Math.sin(this.t * .9) + .012 * nz(2, 9, this.t * .7));
    const cx = W / 2, cy = H * .5;

    /* 1. ambient halo — the glow the orb throws into the room */
    { const s = R * 3.2; ctx.globalAlpha = Math.min(1, .16 * energy); ctx.drawImage(this.sprites[pal[2]], cx - s / 2, cy - s / 2, s, s); }
    /* 2. smooth body: radial gradient, white-hot core -> amber -> deep rim */
    { const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      g.addColorStop(0, `rgba(255,248,236,${Math.min(1, .55 * energy).toFixed(3)})`);
      g.addColorStop(.35, `rgba(255,227,176,${Math.min(1, .45 * energy).toFixed(3)})`);
      g.addColorStop(.72, `rgba(255,180,107,${Math.min(1, .32 * energy).toFixed(3)})`);
      g.addColorStop(1, `rgba(232,90,32,${Math.min(1, .18 * energy).toFixed(3)})`);
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill(); }
    /* 3. volumetric shell: ray-march the sphere per pixel, accumulate emission front-to-back */
    { const vol = this.vol; const vs = Math.min(168, Math.max(96, Math.round(R * 1.3)));
      if (vol.width !== vs) vol.width = vol.height = vs;
      const vctx = vol.getContext('2d');
      const img = vctx.createImageData(vs, vs); const dat = img.data;
      const cool = st.pal === 'cool';
      const step = 2 / 14;
      const c0 = cool ? [244, 242, 255] : [255, 248, 236];
      const c1 = cool ? [185, 163, 255] : [255, 180, 107];
      const c2 = cool ? [106, 85, 184] : [232, 90, 32];
      for (let py2 = 0; py2 < vs; py2++) {
        const yy = (py2 / vs) * 2.4 - 1.2;
        for (let px2 = 0; px2 < vs; px2++) {
          const xx = (px2 / vs) * 2.4 - 1.2;
          const r2 = xx * xx + yy * yy;
          if (r2 > 1.21) continue;
          const zmax = Math.sqrt(Math.max(0, 1 - r2));
          let rr = 0, gg = 0, bb = 0, aa = 0;
          for (let z = zmax; z > -zmax; z -= step) {
            const ang = z * 2.2 + this.nsl * .3;
            const ca2 = Math.cos(ang), sa2 = Math.sin(ang);
            const dens = .5 + .5 * nz((xx * ca2 - yy * sa2) * 260, (xx * sa2 + yy * ca2) * 260, this.nsl * 1.1);
            const e = dens * dens * .10;
            const mixv = .5 + .5 * nz(xx * 70, yy * 70, this.nsl * .6);
            const cr = c0[0] + (c1[0] - c0[0]) * mixv;
            const cg = c0[1] + (c1[1] - c0[1]) * mixv;
            const cb = c0[2] + (c1[2] - c0[2]) * mixv;
            const fr = cr + (c2[0] - cr) * (1 - zmax);
            const fg = cg + (c2[1] - cg) * (1 - zmax);
            const fb = cb + (c2[2] - cb) * (1 - zmax);
            rr += fr * e; gg += fg * e; bb += fb * e;
            aa += e * (1 - aa);
          }
          const limb = 1 + 1.6 * Math.pow(r2, 3);
          const o = (py2 * vs + px2) * 4;
          dat[o] = Math.min(255, rr * limb);
          dat[o + 1] = Math.min(255, gg * limb);
          dat[o + 2] = Math.min(255, bb * limb);
          dat[o + 3] = Math.min(255, aa * 255 * energy * .6);
        }
      }
      vctx.putImageData(img, 0, 0);
      ctx.globalAlpha = 1; ctx.drawImage(vol, cx - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4); }
    /* 4. fresnel rim: a bright silhouette edge so it reads as a glass shell */
    { const rc = st.pal === 'cool' ? '217,210,255' : '255,227,176';
      const rg = ctx.createRadialGradient(cx, cy, R * .70, cx, cy, R * 1.06);
      rg.addColorStop(0, `rgba(${rc},0)`);
      rg.addColorStop(.82, `rgba(${rc},${(.30 * energy).toFixed(3)})`);
      rg.addColorStop(1, `rgba(${rc},0)`);
      ctx.globalAlpha = 1; ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(cx, cy, R * 1.06, 0, 7); ctx.fill(); }
    /* 5. motes inside the volume, brighter in front so the orbit reads as 3D */
    for (const m of this.motes || (this.motes = Array.from({ length: 26 }, () => ({ a: Math.random() * 6.28, sp: .5 + Math.random() * .9, tilt: Math.random() * 3.14, rad: .55 + Math.random() * .4, sz: .028 + Math.random() * .022, off: Math.random() * 10 })))) {
      const a = m.a + this.mtl * m.sp;
      const x = Math.cos(a) * m.rad, z = Math.sin(a) * m.rad;
      const y = Math.sin(a * .5 + m.off) * .35;
      const rx = x * Math.cos(m.tilt) - y * Math.sin(m.tilt);
      const ry = x * Math.sin(m.tilt) + y * Math.cos(m.tilt);
      const depth = (z + 1) / 2;
      const s = R * m.sz * (1.4 - depth * .6);
      ctx.globalAlpha = Math.min(1, (.35 + depth * .50) * energy);
      ctx.drawImage(this.sprites[pal[depth > .5 ? 0 : 1]], cx + rx * R - s / 2, cy + ry * R - s / 2, s, s);
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    this.tex.needsUpdate = true;
    this.pool.material.opacity = Math.min(1, .28 + .5 * energy * (st.pal === 'cool' ? .5 : 1));

    /* slow wander — the presence shifts its perch, it does not bob on a sine */
    this.group.position.set(
      this.base.x + Math.sin(this.t * .21) * .012 + Math.sin(this.t * .077) * .008,
      this.base.y + Math.sin(this.t * .16 + 2) * .008,
      this.base.z);
    /* face the viewer */
    this.orb.quaternion.copy(camera.quaternion);
    this.capMesh.quaternion.copy(camera.quaternion);
    if (this.capDirty) this.drawCaption();
  }

  drawCaption() {
    this.capDirty = false;
    const g = this.capCtx, W = 768, H = 192;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(10,12,16,.62)';
    const r = 26;
    g.beginPath(); g.roundRect(8, 8, W - 16, H - 16, r); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = 2; g.stroke();
    g.font = '600 30px "Chakra Petch", sans-serif'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,180,107,.95)';
    g.fillText(this.cap.status || '', 40, 52);
    g.font = '500 34px "Chakra Petch", sans-serif';
    const line = this.cap.you ? { t: 'you: ' + this.cap.you, c: 'rgba(240,244,250,.95)' }
      : this.cap.ai ? { t: 'ember: ' + this.cap.ai, c: 'rgba(255,227,176,.95)' } : null;
    if (line) { g.fillStyle = line.c; g.fillText(clip(g, line.t, W - 80), 40, 122); }
    this.capTex.needsUpdate = true;
  }
}
function clip(g, s, maxW) { if (g.measureText(s).width <= maxW) return s; while (s.length > 4 && g.measureText(s + '…').width > maxW) s = s.slice(0, -1); return s + '…'; }