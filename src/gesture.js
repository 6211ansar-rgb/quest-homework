// Zip-gesture mute: swipe your hand horizontally across your face to "zip" the mic shut,
// swipe back the other way to "unzip". Detected in head-local space so it works no matter
// which way you are facing. Dependency-free on purpose (plain {x,y,z} / {x,y,z,w} in, bool out).
const WIN_MS = 700;      // how long a swipe may take
const MIN_NET = 0.16;    // metres of horizontal travel to count as a swipe
const MAX_RISE = 0.12;   // how much vertical drift is tolerated (a zip is horizontal)
const MIN_SPEED = 0.25;  // m/s — slow drifts across the face must not trigger
const COOLDOWN = 900;    // ms between triggers
const NEAR = 0.20, FAR = 0.85;   // hand must be at arm's-reach distance from the head
const FRONT = -0.08;     // head-local z: negative is in front of the face (three.js looks down -z)
const HEIGHT = 0.28;     // head-local y: keep swipes at face height, not chest or ceiling

export class ZipGesture {
  /** onFlip(muted) fires once per detected swipe: true = zip (mute), false = unzip (unmute). */
  constructor(onFlip) { this.onFlip = onFlip; this.buf = []; this.last = 0; this.goneAt = 0; }

  /** tip: world position {x,y,z} or null when no hand; hp/hq: viewer pose position/orientation; now: ms. */
  feed(tip, hp, hq, now) {
    if (!tip || !hp) { this.buf = []; this.goneAt = now; return false; }
    if (now - this.last < COOLDOWN) return false;
    // head-local vector: undo the head rotation so "across the face" is the same gesture anywhere
    const dx = tip.x - hp.x, dy = tip.y - hp.y, dz = tip.z - hp.z;
    const q = hq || { x: 0, y: 0, z: 0, w: 1 };
    const v = rotInv(q, dx, dy, dz);
    const len = Math.hypot(v.x, v.y, v.z);
    if (len < NEAR || len > FAR || v.z > FRONT || Math.abs(v.y) > HEIGHT) {
      this.buf = []; this.goneAt = now; return false;
    }
    if (this.buf.length && now - this.buf[this.buf.length - 1].t > 250) this.buf = []; // hand paused: not a swipe
    this.buf.push({ t: now, x: v.x, y: v.y });
    while (this.buf.length && now - this.buf[0].t > WIN_MS) this.buf.shift();
    if (this.buf.length < 6) return false;
    const a = this.buf[0], b = this.buf[this.buf.length - 1];
    const net = b.x - a.x, rise = b.y - a.y, span = b.t - a.t;
    if (Math.abs(net) < MIN_NET || Math.abs(rise) > MAX_RISE || span <= 0) return false;
    if (Math.abs(net) / span * 1000 < MIN_SPEED) return false;
    // direction must be consistent: most steps of the path travel the same way
    const sign = Math.sign(net); let agree = 0, steps = 0;
    for (let i = 1; i < this.buf.length; i++) {
      const s = this.buf[i].x - this.buf[i - 1].x;
      if (Math.abs(s) > 0.004) { steps++; if (Math.sign(s) === sign) agree++; }
    }
    if (steps < 3 || agree / steps < 0.75) return false;
    this.buf = []; this.last = now;
    this.onFlip(sign > 0); // rightward across the face = zip shut, leftward = unzip
    return true;
  }
}

// rotate (x,y,z) by the inverse of quaternion q (head rotation), in place-free math
function rotInv(q, x, y, z) {
  const ix = -q.x, iy = -q.y, iz = -q.z, iw = q.w;
  // v' = q^-1 * v * q  expanded (same as THREE.Vector3.applyQuaternion(inverse))
  const tx = 2 * (iy * z - iz * y), ty = 2 * (iz * x - ix * z), tz = 2 * (ix * y - iy * x);
  return {
    x: x + iw * tx + (iy * tz - iz * ty),
    y: y + iw * ty + (iz * tx - ix * tz),
    z: z + iw * tz + (ix * ty - iy * tx),
  };
}