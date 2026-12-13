// Always-ready voice: speech is detected on the headset (energy VAD), only real utterances are sent to be
// transcribed, and only commands act. Chatter around him shows as a faint caption and is otherwise ignored.
import * as AI from './ai.js';

const WORKLET = `
class Tap extends AudioWorkletProcessor { process(inputs) { const c = inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } }
registerProcessor('hw-tap', Tap);`;

export class Voice {
  constructor({ onState, onText, onCommand, onTalk }) {
    this.onState = onState; this.onText = onText; this.onCommand = onCommand; this.onTalk = onTalk;
    this.on = false; this.muted = false; // every session starts listening; mute only lasts until the app closes this.level = 0; this.state = 'off';
    this.recent = []; this.log = []; // dedupe window + what the mic actually heard (window.__hwVoiceLog)
  }
  async start(existing) {
    if (this.on) return; this.on = true;
    // existing: the stream (or promise) requested at launch, while the tap still counted
    let stream;
    try { stream = existing ? await existing : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { this.on = false; throw e; }
    this.ctx = new AudioContext(); const rate = this.ctx.sampleRate;
    await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
    const src = this.ctx.createMediaStreamSource(stream), tap = new AudioWorkletNode(this.ctx, 'hw-tap');
    src.connect(tap); // not connected to the speakers
    const frame = Math.round(rate * 0.03); let acc = [], accN = 0;
    let floor = 0.004, speaking = false, quiet = 0, buf = [], pre = [], dur = 0, wasSpeaking = false, graceUntil = 0;
    tap.port.onmessage = ({ data }) => {
      acc.push(data); accN += data.length; if (accN < frame) return;
      const chunk = concat(acc); acc = []; accN = 0;
      let e = 0; for (const v of chunk) e += v * v; const rms = Math.sqrt(e / chunk.length); this.level = rms;
      if (!speaking) floor = floor * 0.97 + Math.min(rms, 0.05) * 0.03;
      const loud = rms > Math.max(0.012, floor * 3.2);
      if (this.muted || AI.speaking) { pre = []; wasSpeaking = true; return; } // never hear itself talking
      if (wasSpeaking && !AI.speaking) { wasSpeaking = false; graceUntil = performance.now() + 1200; } // echo tail: our own voice's aftermath is not him talking
      if (!speaking) {
        pre.push(chunk); if (pre.length > 10) pre.shift(); // 300 ms pre-roll so the first word isn't cut
        if (loud && performance.now() > graceUntil) { speaking = true; buf = [...pre]; pre = []; quiet = 0; dur = 0; this.set('hearing'); }
      } else {
        buf.push(chunk); dur += 0.03; quiet = loud ? 0 : quiet + 0.03;
        if (quiet > 0.65 || dur > 9) {
          speaking = false; const audio = concat(buf); buf = [];
          if (dur - quiet > 0.35) this.send(audio, rate); else this.set('ready');
        }
      }
    };
    this.set('ready');
  }
  set(s) { this.state = s; this.onState?.(s); }
  mute(v) { this.muted = v; this.set(v ? 'muted' : 'ready'); } // session-only: a zip-mute must not outlive the app

  async send(samples, rate) {
    if (AI.speaking) return; // an utterance that started just before the app spoke: drop it, don't transcribe our own voice
    this.set('thinking');
    try {
      const text = await AI.transcribe(wav(downsample(samples, rate, 16000), 16000));
      this.log.push({ t: Date.now(), text }); if (this.log.length > 20) this.log.shift();
      if (!heardGate(text, this.recent)) { this.set(this.muted ? 'muted' : 'ready'); return; } // noise hallucinations repeat verbatim: drop repeats and canned phrases
      const cmd = parse(text); this.onText?.(text, cmd);
      if (cmd) this.onCommand?.(cmd, text); else if (text && this.onTalk) this.onTalk(text); // chatter is a conversation now, not silence
    } catch (e) { this.onText?.('', null, e.message); }
    this.set(this.muted ? 'muted' : 'ready');
  }
  /** Tests feed text straight in (same path after transcription). */
  inject(text) { const cmd = parse(text); this.onText?.(text, cmd); if (cmd) this.onCommand?.(cmd, text); else if (this.onTalk) this.onTalk(text); }
}

/** Drop whisper noise-hallucinations: canned phrases, and verbatim repeats inside 45 s (noise repeats word-for-word). */
export function heardGate(text, recent) {
  const t = (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return false;
  if (/^(thank you|thanks|bye\.?|you\.?|okay\.?|ok\.?|\.+|\[.*\]|subtitles by|www\.|thank\.)/.test(t)) return false;
  const now = Date.now();
  for (let i = recent.length - 1; i >= 0; i--) { if (now - recent[i].t > 45000) recent.splice(i, 1); else if (recent[i].k === t) return false; }
  recent.push({ t: now, k: t });
  return true;
}

/** On-device command parser. Returns {type, ...} or null for chatter. */
export function parse(raw) {
  const t = (raw || '').toLowerCase().replace(/[^a-z0-9#.,'?\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length < 2) return null; // only skip empty/1-char noise — "no" is a real 2-char command (no-rule below); every other rule needs a longer phrase
  if (/\b(help (me )?finish|finish (this|it|the question|the rest)|rest of (it|the steps)|all the (other )?steps|show me (all|the rest))\b/.test(t)) return { type: 'finish' };
  if (/\b(next step|help (me )?with (the )?next|what('?s| is| do i do) next|i'?m stuck|stuck|give me a hint|hint)\b/.test(t)) return { type: 'next' };
  const q = /\b(?:go to|do|skip to|move to|on) (?:number|question|#)\s*(\d+)\b/.exec(t) || /\bquestion (\d+)\b/.exec(t);
  if (q) return { type: 'question', n: q[1] };
  if (/\bnext question\b/.test(t)) return { type: 'nextQuestion' };
  if (/\b(check (my|this|the)( work| page| answer)?|is (this|that|it) right|did i get (it|this) right)\b/.test(t)) return { type: 'check' };
  if (/\b(clear view|magnif|zoom in|make it clearer|i can'?t read)\b/.test(t)) return { type: 'clear' };
  if (/\b(paper moved|move (the )?writing|set up (the )?paper|redo (the )?paper)\b/.test(t)) return { type: 'paper' };
  if (/\b(erase|clear|remove) (that|it|the writing|the step)\b/.test(t)) return { type: 'erase' };
  if (/\b(re[- ]?cent(?:re|er)|reset (?:my |the )?panels?|cent(?:re|er) (?:my |the )?panels?|bring (?:my |the |all )?panels? back|bring back (?:my |the |all )?panels?|panels? behind me|where(?:'?s| are| did) (?:my |the )?panels?|(?:my |the )?panels? (?:are |got )?(?:gone|lost|disappeared)|lost my panels?)\b/.test(t)) return { type: 'recenter' };
  if (/\b(watch my (page|work|hand|hands)|watch me|keep an eye (on|at) my|start watching)\b/.test(t)) return { type: 'watch' };
  if (/\b(stop watching|done watching|stop watching (my|me))\b/.test(t)) return { type: 'unwatch' };
  if (/\b(settings|preferences|change (the )?(look|theme|voice)|voice settings)\b/.test(t)) return { type: 'settings' };
  if (/\b(pair (the )?ai|add (the )?api key|pairing)\b/.test(t)) return { type: 'pair' };
  if (/\b(show (the )?(dock|menu|buttons)|open (the )?(dock|menu)|hide (the )?(dock|menu))\b/.test(t)) return { type: 'dock' };
  if (/\b(classroom|google classroom|my classes)\b/.test(t)) return { type: 'gc' };
  if (/\b(first unit|first item|first lesson|first homework|first one|pull up the lesson|open the lesson|the lesson she)\b/.test(t)) return { type: 'gcLesson' };
  if (/\b(teach me|go through (the |her )?notes|start (the )?lesson|lesson mode)\b/.test(t)) return { type: 'lesson' };
  if (/\b(quiz me|practice me|test me|drill me)\b/.test(t)) return { type: 'quiz' };
  if (/\b(session report|summary report|report card|how did i do|how am i doing)\b/.test(t)) return { type: 'report' };
  if (/\b(stop explaining|done explaining|end (the )?explanation|stop the explanation)\b/.test(t)) return { type: 'explain', stop: true };
  if (/\b(let me explain|i want to explain|i'?ll explain|explain it to you|explain it back|explain my thinking|test my understanding|test my explanation)\b/.test(t)) return { type: 'explain' };
  if (/\b(got it|i get it|makes sense|i understand|continue|keep going|go on|yes)\b/.test(t)) return { type: 'yes', text: raw };
  if (/\b(no|not yet|i don'?t (get|understand)|confused|again|explain (it )?differently)\b/.test(t)) return { type: 'no', text: raw };
  if (/\b(why|how come|explain|what does|what is|what's|how do)\b/.test(t)) return { type: 'ask', text: raw };
  if (/\b(math|english|science|history|homework|lesson|essay|reading|page|p\.?\s*\d+|questions?)\b/.test(t)) return { type: 'plan', text: raw };
  return null;
}

const concat = (arr) => { let n = 0; for (const a of arr) n += a.length; const o = new Float32Array(n); let i = 0; for (const a of arr) { o.set(a, i); i += a.length; } return o; };
function downsample(x, from, to) {
  if (from === to) return x; const r = from / to, n = Math.floor(x.length / r), o = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.floor(i * r), b = Math.min(x.length, Math.floor((i + 1) * r)); let s = 0; for (let j = a; j < b; j++) s += x[j]; o[i] = s / Math.max(1, b - a); }
  return o;
}
function wav(x, rate) {
  const b = new ArrayBuffer(44 + x.length * 2), v = new DataView(b), w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true);
  return new Blob([b], { type: 'audio/wav' });
}
