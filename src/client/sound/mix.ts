// La mezcla (E22, AC-299 y AC-302; GDD §18, «Mezcla»): a qué ganancia suena cada cosa, a quién se le quita el sitio con 12 a la
// vez y qué suceso llega tarde. Puro, sin audio
import type { SoundKind } from './cues';

export const MAX_VOICES = 12;
const OTHER_GAIN = 0.6;
const NEAR_M = 60; // hasta aquí, un sonido ajeno va a OTHER_GAIN
const FAR_M = 200; // desde aquí no se crea: un cañonazo de un barco que no se puede ver confunde
export const LATE_S = 0.5;

// d: metros del suceso al centro de la vista, no al barco. 0: no se crea
export function cueGain(own: boolean, d: number): number {
  if (own) return 1;
  return OTHER_GAIN * Math.max(0, Math.min(1, (FAR_M - d) / (FAR_M - NEAR_M)));
}

export const isLate = (seconds: number): boolean => seconds > LATE_S;

// El techo de la mezcla (AC-299 c): hasta 0,9 deja la señal como está, que es el pico de un sonido solo; lo que pase de ahí se
// aplana sin llegar a 0,99. Lo usa el limitador de graph.ts
const LINEAR = 0.9;
const ROOM = 0.08;
export function ceiling(x: number): number {
  const a = Math.abs(x);
  return a <= LINEAR ? x : Math.sign(x) * (LINEAR + ROOM * Math.tanh((a - LINEAR) / ROOM));
}

export interface Voice {
  kind: SoundKind;
  own: boolean;
  gain: number;
}

// Los sonidos que suenan ahora, del más antiguo al más nuevo. `evict` corta el que pierde su sitio
export class VoicePool<V extends Voice> {
  private readonly voices: V[] = [];
  constructor(private readonly evict: (v: V) => void) {}

  get size(): number {
    return this.voices.length;
  }

  // false: no entra
  add(v: V): boolean {
    if (this.voices.length >= MAX_VOICES) {
      const victim = this.victimFor(v);
      if (!victim) return false;
      this.release(victim);
      this.evict(victim);
    }
    this.voices.push(v);
    return true;
  }

  release(v: V): void {
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  // Saca todos los que cumplan la condición, cortándolos
  evictIf(match: (v: V) => boolean): void {
    for (const v of this.voices.filter(match)) {
      this.release(v);
      this.evict(v);
    }
  }

  private victimFor(v: V): V | null {
    let weakest: V | null = null;
    for (const o of this.voices) if (!o.own && (!weakest || o.gain < weakest.gain)) weakest = o;
    if (!v.own) return weakest && v.gain > weakest.gain ? weakest : null;
    return weakest ?? this.voices.find((o) => o.kind !== 'sink') ?? null;
  }
}

export interface PlannedVoice extends Voice {
  start: number; // s
  end: number; // s; igual a start si no tuvo sitio
  cut: boolean; // otro le quitó el sitio
  rate: number; // tono: 1 ± 5 %
}

// La misma regla sobre una lista de sonidos con su hora, para mezclarla fuera de tiempo real (los tests y sonidos.wav). Los
// que están demasiado lejos no salen
export function planVoices(cues: readonly { kind: SoundKind; own: boolean; d: number; t: number; rate?: number }[], seconds: Record<SoundKind, number>): PlannedVoice[] {
  const out: PlannedVoice[] = [];
  let now = 0;
  const pool = new VoicePool<PlannedVoice>((v) => {
    v.end = now;
    v.cut = true;
  });
  for (const c of cues) {
    now = c.t;
    const gain = cueGain(c.own, c.d);
    if (gain <= 0) continue;
    for (const v of out) if (v.end <= now) pool.release(v);
    const rate = c.rate ?? 1;
    const v: PlannedVoice = { kind: c.kind, own: c.own, gain, start: now, end: now + seconds[c.kind] / rate, cut: false, rate };
    if (!pool.add(v)) v.end = now;
    out.push(v);
  }
  return out;
}
