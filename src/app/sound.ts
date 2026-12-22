// A few sounds made on the spot, without any files. They are off until someone switches them on.
import { save, settings } from './state.ts';

type Name = 'crash' | 'dent' | 'hold' | 'star' | 'win';

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let last = 0;

function ready(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return ctx;
  } catch {
    return null;
  }
}

function hiss(c: AudioContext, type: BiquadFilterType, from: number, to: number, time: number, gain: number, at = 0): void {
  const s = c.createBufferSource();
  const f = c.createBiquadFilter();
  const g = c.createGain();
  const t = c.currentTime + at;
  s.buffer = noise;
  f.type = type;
  f.Q.value = type === 'bandpass' ? 7 : 0.8;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + time);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + time);
  s.connect(f).connect(g).connect(c.destination);
  s.start(t, Math.random() * 0.3, time + 0.05);
}

function ping(c: AudioContext, hz: number, time: number, gain: number, at = 0, type: OscillatorType = 'triangle'): void {
  const o = c.createOscillator();
  const g = c.createGain();
  const t = c.currentTime + at;
  o.type = type;
  o.frequency.setValueAtTime(hz, t);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0006, t + time);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + time + 0.02);
}

export function play(n: Name): void {
  if (!settings.sound || document.hidden) return;
  const c = ready();
  if (!c) return;
  // Several verdicts at once would only be noise.
  if (n !== 'win' && c.currentTime - last < 0.09) return;
  last = c.currentTime;
  if (n === 'crash') {
    hiss(c, 'lowpass', 2600, 90, 0.6, 0.5);
    hiss(c, 'bandpass', 3400, 1500, 0.32, 0.22, 0.02);
    ping(c, 62, 0.4, 0.5, 0, 'sine');
    [1870, 2430, 3110].forEach((f, i) => ping(c, f, 0.24, 0.035, 0.09 + i * 0.07));
  } else if (n === 'dent') {
    hiss(c, 'lowpass', 900, 120, 0.22, 0.32);
    ping(c, 95, 0.2, 0.25, 0, 'sine');
  } else if (n === 'hold') hiss(c, 'bandpass', 2300, 1500, 0.26, 0.05);
  else if (n === 'star') [880, 660, 440].forEach((f, i) => ping(c, f, 0.3, 0.07, 0.1 + i * 0.09));
  else [523, 659, 784, 1047].forEach((f, i) => ping(c, f, 0.45, 0.09, i * 0.11));
}

export function toggleSound(): void {
  save({ sound: !settings.sound });
  if (settings.sound) play('hold');
}
