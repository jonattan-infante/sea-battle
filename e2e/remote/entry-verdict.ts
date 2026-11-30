// AC-235 (e), partido en 3 (decisión de Jonattan del 2026-11-30, «Partir (e) en 3»; letra en §2 de «Decisiones de Jonattan
// del 2026-11-30»): el veredicto de un perfil con las corridas de e2e/remote/entry.spec.ts. Puro, con sus unitarios
// (e2e/remote/__tests__/entry-verdict.test.ts).
//   (e1) La red. Puerta: las 10 combinaciones en caché en ≤ 10 s por el hotspot (Resource Timing, de la primera petición de
//        los 20 archivos al responseEnd del último; el p95 de las 20 corridas del brazo B) y el GLB propio ≤ 120 000 B.
//   (e2) La red del barco propio. Dato con regla: por corrida del brazo B, la suma de las duraciones del GLB propio y de su
//        KTX2 (responseEnd − startTime de cada una, sin el hueco entre las 2). En casa, ≥ 19 de 20 corridas ≤ 500 ms; si no,
//        es un hallazgo P2 de una 1.4.x (no tumba el job). En el hotspot y en el hotspot malo, solo dato.
//   (e3) El Δ del p95 de la entrada (B − hoy) ≤ 517 ms en casa y en el hotspot, si las ventanas de entrada del brazo B pasan
//        la vara única (O-280). Si no la pasan, NO VERIFICADO sin relanzar: va a «Límites conocidos» y no frena.
import { CadenceStats, cadenceStats, passesCadence } from '../cadence';

export const E1_CACHE_MS = 10_000;
export const E1_OWN_BYTES = 120_000;
export const E2_OWN_MS = 500;
export const E2_MIN_ON_TIME = 19; // de 20, en casa
export const E3_DELTA_MS = 517;

export type Profile = 'casa' | 'hotspot' | 'hotspot-malo';
export interface Timing {
  path: string;
  start: number; // startTime
  end: number; // responseEnd
}
export interface EntryRun {
  arm: 'hoy' | 'B';
  shownAt: number;
  ownBytes: number;
  cacheAllMs: number; // (e1): de la primera petición de los 20 archivos al responseEnd del último
  ownNetMs: number | null; // (e2): GLB propio + su KTX2; null si falta alguna de las 2
  frameGaps: number[]; // (e3): los ms entre frames de la ventana de entrada
}

export const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN;
};

// (e1) y (e2) de una corrida, de sus entradas de Resource Timing de los 20 archivos
export function networkOf(es: readonly Timing[], ownGlb: string, ownKtx2: string | null): { cacheAllMs: number; ownNetMs: number | null } {
  const dur = (p: string | null) => {
    const e = p ? es.find((x) => x.path === p) : undefined;
    return e && e.end > 0 ? e.end - e.start : null;
  };
  const glb = dur(ownGlb);
  const ktx2 = dur(ownKtx2);
  return {
    cacheAllMs: es.length ? Math.round(Math.max(...es.map((e) => e.end)) - Math.min(...es.map((e) => e.start))) : NaN,
    ownNetMs: glb === null || ktx2 === null ? null : Math.round(glb + ktx2)
  };
}

export interface ProfileVerdict {
  e1: { cacheP95: number; cacheLimit: number; cacheGated: boolean; ownBytes: number; ownLimit: number; pass: boolean };
  e2: { ms: (number | null)[]; onTime: number; of: number; median: number; rule: { min: number; pass: boolean } | null };
  e3: { deltaP95: number; limit: number; gated: boolean; cadence: { hoy: CadenceStats; B: CadenceStats }; cadenceOk: boolean; verdict: 'verde' | 'rojo' | 'NO VERIFICADO por cadencia' | 'dato' };
}

export function profileVerdict(profile: Profile, runs: readonly EntryRun[]): ProfileVerdict {
  const of = (arm: EntryRun['arm']) => runs.filter((r) => r.arm === arm);
  const B = of('B');
  // (e1)
  const cacheP95 = pct(B.map((r) => r.cacheAllMs), 95);
  const ownBytes = Math.max(...runs.map((r) => r.ownBytes));
  const cacheGated = profile === 'hotspot';
  const e1 = { cacheP95, cacheLimit: E1_CACHE_MS, cacheGated, ownBytes, ownLimit: E1_OWN_BYTES, pass: ownBytes <= E1_OWN_BYTES && (!cacheGated || cacheP95 <= E1_CACHE_MS) };
  // (e2): una corrida sin las 2 entradas no está a tiempo
  const ms = B.map((r) => r.ownNetMs);
  const onTime = ms.filter((x) => x !== null && x <= E2_OWN_MS).length;
  const e2 = { ms, onTime, of: B.length, median: pct(ms.filter((x): x is number => x !== null), 50), rule: profile === 'casa' ? { min: E2_MIN_ON_TIME, pass: onTime >= E2_MIN_ON_TIME } : null };
  // (e3)
  const deltaP95 = pct(B.map((r) => r.shownAt), 95) - pct(of('hoy').map((r) => r.shownAt), 95);
  const cadence = { hoy: cadenceStats(of('hoy').flatMap((r) => r.frameGaps)), B: cadenceStats(B.flatMap((r) => r.frameGaps)) };
  const gated = profile !== 'hotspot-malo';
  const cadenceOk = passesCadence(cadence.B);
  const verdict = !gated ? 'dato' : !cadenceOk ? 'NO VERIFICADO por cadencia' : deltaP95 <= E3_DELTA_MS ? 'verde' : 'rojo';
  return { e1, e2, e3: { deltaP95, limit: E3_DELTA_MS, gated, cadence, cadenceOk, verdict } };
}
