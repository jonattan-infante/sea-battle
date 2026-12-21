// Los 5 sonidos, sintetizados (E22, AC-304; GDD §18, «De dónde salen»): 0 archivos y 0 bytes de descarga. Puro: solo números.
// Cada uno sale siempre igual (el azar lleva semilla). La duración y el centro del espectro de cada uno son los de la tabla de
// GDD §18, y los comprueba synth.test.ts. Para cambiar cómo suena algo, se cambia aquí.
// Corre una vez, al entrar, en el hilo principal: las envolventes van por recurrencia, sin un Math.exp por muestra
import { createRng } from '../../game/vec';
import type { SoundKind } from './cues';

export const SAMPLE_RATE = 48_000;
const TAU = 2 * Math.PI;

type Rng = () => number;
const samples = (seconds: number) => Math.round(seconds * SAMPLE_RATE);
const buffer = (seconds: number) => new Float32Array(samples(seconds));
// Lo que queda de una caída exponencial de constante `tau` (s) al pasar una muestra
const perSample = (tau: number) => Math.exp(-1 / (tau * SAMPLE_RATE));

// Ruido blanco que sube con la constante `rise` (0: de golpe) y cae con `fall`
function noise(seconds: number, rng: Rng, fall: number, rise = 0): Float32Array {
  const out = buffer(seconds);
  const down = perSample(fall);
  const up = rise > 0 ? perSample(rise) : 0;
  let env = 1;
  let missing = rise > 0 ? 1 : 0;
  for (let i = 0; i < out.length; i++) {
    out[i] = (rng() * 2 - 1) * env * (1 - missing);
    env *= down;
    missing *= up;
  }
  return out;
}

// Suma un tono que cae con la constante `fall`, con una entrada lineal de `attack` s. `bend`: cuánto sube de tono (1/s)
function tone(out: Float32Array, at: number, seconds: number, hz: number, fall: number, level: number, attack: number, bend = 0): void {
  const from = samples(at);
  const to = Math.min(out.length, from + samples(seconds));
  const down = perSample(fall);
  let env = level;
  for (let i = from; i < to; i++) {
    const t = (i - from) / SAMPLE_RATE;
    out[i] += env * Math.min(1, t / attack) * Math.sin(TAU * hz * t * (1 + bend * t));
    env *= down;
  }
}

// Filtro de 2.º orden (Audio EQ Cookbook, R. Bristow-Johnson), en el sitio
function filter(x: Float32Array, type: 'low' | 'high' | 'band', hz: number, q = Math.SQRT1_2): Float32Array {
  const w = (TAU * hz) / SAMPLE_RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const b0 = (type === 'low' ? (1 - cos) / 2 : type === 'high' ? (1 + cos) / 2 : alpha) / (1 + alpha);
  const b1 = (type === 'low' ? 1 - cos : type === 'high' ? -(1 + cos) : 0) / (1 + alpha);
  const b2 = type === 'band' ? -b0 : b0;
  const a1 = (-2 * cos) / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

function mix(out: Float32Array, layer: Float32Array, gain: number, at = 0): void {
  const from = samples(at);
  const n = Math.min(layer.length, out.length - from);
  for (let i = 0; i < n; i++) out[from + i] += layer[i] * gain;
}

// Aplana los picos: el mismo pico con más cuerpo
function saturate(out: Float32Array, drive: number): void {
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * drive);
}

// Quita lo que sobra por arriba, y deja el pico fijo, la entrada de 1 ms y la salida suave: sin chasquido en los extremos
function finish(out: Float32Array, top: number, peak: number, fadeOut: number): Float32Array {
  filter(filter(out, 'low', top), 'low', top);
  const fadeIn = samples(0.001);
  const fade = samples(fadeOut);
  let max = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] *= Math.min(1, i / fadeIn, (out.length - 1 - i) / fade);
    max = Math.max(max, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] *= peak / max;
  return out;
}

// Golpe grave y seco, con cola: un tono que cae de 170 a 50 Hz, el estallido de la pólvora y su eco sobre el agua
function cannon(rng: Rng): Float32Array {
  const out = buffer(1.05);
  const down = perSample(0.12);
  const slide = perSample(0.05);
  let env = 0.62;
  let sweep = 1;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] = env * Math.sin(phase);
    phase += (TAU * (50 + 120 * sweep)) / SAMPLE_RATE;
    env *= down;
    sweep *= slide;
  }
  mix(out, filter(noise(0.6, rng, 0.07), 'band', 620, 0.6), 3.4);
  mix(out, filter(noise(0.12, rng, 0.012), 'band', 1500, 0.7), 1.6);
  mix(out, filter(noise(1.05, rng, 0.24, 0.03), 'low', 420), 1.6);
  saturate(out, 1.4);
  return finish(out, 2000, 0.9, 0.12);
}

// Madera que se parte: 5 chasquidos seguidos, cada uno con las resonancias de una tabla
function hit(rng: Rng): Float32Array {
  const out = buffer(0.45);
  [0, 0.028, 0.061, 0.118, 0.19].forEach((at, i) => {
    const level = [1, 0.7, 0.85, 0.5, 0.35][i];
    const crack = noise(0.12, rng, 0.006 + 0.004 * i);
    for (const [hz, q, gain] of [[520, 5, 2.6], [1150, 7, 2.6], [1950, 8, 1.5], [2900, 6, 0.4]] as const) {
      mix(out, filter(crack.slice(), 'band', hz * (0.92 + rng() * 0.16), q), gain * level, at);
    }
  });
  mix(out, filter(noise(0.45, rng, 0.075), 'band', 1300, 0.8), 0.5);
  saturate(out, 3.2);
  return finish(out, 3800, 0.85, 0.06);
}

// Agua: la cortina que sube y cae, y las gotas sueltas de después
function splash(rng: Rng): Float32Array {
  const out = buffer(0.7);
  mix(out, noise(0.7, rng, 0.085, 0.012), 1);
  mix(out, noise(0.7, rng, 0.19, 0.012), 0.28);
  filter(out, 'high', 1900);
  for (let i = 0; i < 26; i++) tone(out, 0.06 + rng() * 0.5, 0.05, 2600 + rng() * 3200, 0.008, 0.05 + rng() * 0.09, 0.0008, 3);
  return finish(out, 6500, 0.5, 0.12);
}

// Crujido y burbujeo: la madera que cede a tirones y el aire que sale mientras el agua lo cubre
function sink(rng: Rng): Float32Array {
  const out = buffer(2.7);
  // Los tirones: de [desde, hasta) en s, de tantos a tantos por segundo
  const jolts = buffer(2.1);
  for (const [from, to, slow, fast, level] of [[0, 0.55, 24, 52, 1], [0.7, 1.15, 40, 20, 0.75], [1.45, 1.8, 18, 34, 0.45]] as const) {
    for (let t = from; t < to; ) {
      const k = (t - from) / (to - from);
      jolts[samples(t)] += level * Math.sin(Math.PI * (0.15 + 0.8 * k)) * (0.7 + rng() * 0.6);
      t += (1 / (slow + (fast - slow) * k)) * (0.85 + rng() * 0.3);
    }
  }
  for (const [hz, q, gain] of [[290, 9, 26], [530, 11, 24], [960, 9, 9]] as const) mix(out, filter(jolts.slice(), 'band', hz, q), gain);
  mix(out, filter(noise(2.7, rng, 0.9, 0.25), 'low', 420), 0.6);
  for (let i = 0; i < 46; i++) {
    const at = 0.35 + 2.1 * rng() ** 0.8;
    const fall = 0.022 + rng() * 0.035;
    tone(out, at, fall * 5, 190 + rng() ** 2 * 620, fall, (0.1 + rng() * 0.22) * (1 - Math.max(0, at - 1.6) / 1.4), 0.003, 2.2);
  }
  return finish(out, 1500, 0.75, 0.35);
}

// Moneda: 2 notas, la 2.ª una quinta más arriba, con los parciales de un metal
function coin(): Float32Array {
  const out = buffer(0.45);
  for (const [at, hz, fall, level] of [[0, 1175, 0.045, 0.8], [0.085, 1760, 0.075, 1]] as const) {
    for (const [ratio, gain, k] of [[1, 1, 1], [2.76, 0.16, 0.55], [5.4, 0.05, 0.3]] as const) tone(out, at, fall * k * 7, hz * ratio, fall * k, level * gain, 0.0015);
  }
  return finish(out, 12_000, 0.55, 0.06);
}

const RECIPES: Record<SoundKind, (rng: Rng) => Float32Array> = { cannon, hit, splash, sink, coin };

export function synthesize(kind: SoundKind): Float32Array {
  return RECIPES[kind](createRng(1805));
}
