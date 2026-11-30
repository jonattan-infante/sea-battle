// AC-235 (e), partido en 3 (decisión de Jonattan del 2026-11-30, «Partir (e) en 3»; letra en §2 de «Decisiones de Jonattan
// del 2026-11-30»): el veredicto de un perfil con las corridas de e2e/remote/entry.spec.ts. Puro, con sus unitarios
// (e2e/remote/__tests__/entry-verdict.test.ts).
//   (e1) La red. Puerta: las 10 combinaciones en caché en ≤ 10 s por el hotspot (Resource Timing, de la primera petición de
//        los 20 archivos al responseEnd del último; el p95 de las 20 corridas del brazo B) y el GLB propio ≤ 120 000 B.
//        O-307 (a): el log da además la cadencia de esa ventana (vara única de O-280) y la p95 de la suma de las duraciones de
//        red de los 20 archivos, y el veredicto dice en cuál de los 4 casos de O-307 (b) cae (describeE1).
//   (e2) La red del barco propio. Dato con regla: por corrida del brazo B, la suma de las duraciones del GLB propio y de su
//        KTX2 (responseEnd − startTime de cada una, sin el hueco entre las 2). En casa, ≥ 19 de 20 corridas ≤ 500 ms; si no,
//        es un hallazgo P2 de una 1.4.x (no tumba el job). En el hotspot y en el hotspot malo, solo dato.
//   (e3) El Δ del p95 de la entrada (B − hoy) ≤ 517 ms en casa y en el hotspot, si las ventanas de entrada del brazo B pasan
//        la vara única (O-280). Si no la pasan, NO VERIFICADO sin relanzar: va a «Límites conocidos» y no frena.
import { CadenceStats, cadenceStats, describeStats, passesCadence } from '../cadence';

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
  // O-307 (a); sin ellas en los JSON de antes. La suma de las duraciones de red de los 20 archivos (responseEnd − startTime
  // de cada uno, sin los huecos entre ellos) y los ms entre frames de la ventana de las 10 (cacheFrameGaps)
  netSumMs?: number | null;
  cacheFrameGaps?: number[];
}

export const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN;
};

// (e1) y (e2) de una corrida, de sus entradas de Resource Timing de los 20 archivos
export function networkOf(es: readonly Timing[], ownGlb: string, ownKtx2: string | null): { cacheAllMs: number; ownNetMs: number | null; netSumMs: number | null } {
  const dur = (p: string | null) => {
    const e = p ? es.find((x) => x.path === p) : undefined;
    return e && e.end > 0 ? e.end - e.start : null;
  };
  const glb = dur(ownGlb);
  const ktx2 = dur(ownKtx2);
  return {
    cacheAllMs: es.length ? Math.round(Math.max(...es.map((e) => e.end)) - Math.min(...es.map((e) => e.start))) : NaN,
    ownNetMs: glb === null || ktx2 === null ? null : Math.round(glb + ktx2),
    netSumMs: es.length ? Math.round(es.filter((e) => e.end > 0).reduce((n, e) => n + (e.end - e.start), 0)) : null
  };
}

// O-307 (a): los ms entre frames de la ventana de las 10 en caché (de la primera petición al último responseEnd), con los
// frames que la cubren: del último que empieza en su inicio o antes al primero que llega a su final. Como entryFrameGaps,
// redondeados a 0,1 ms
export function cacheFrameGaps(frames: readonly number[], es: readonly Timing[]): number[] {
  if (!es.length || !frames.length) return [];
  const from = Math.min(...es.map((e) => e.start));
  const to = Math.max(...es.map((e) => e.end));
  let first = 0;
  for (let i = 0; i < frames.length; i++) if (frames[i] <= from) first = i;
  let last = frames.findIndex((t) => t >= to);
  if (last < 0) last = frames.length - 1;
  const inWindow = frames.slice(first, last + 1);
  return inWindow.slice(1).map((t, i) => Math.round((t - inWindow[i]) * 10) / 10);
}

// O-307 (b), los 4 casos de un veredicto de (e1): 1, verde (vale con cualquier cadencia); 2, rojo de verdad (la ventana de las
// 10 dentro de la vara, o el GLB propio por encima, que es un tamaño de archivo); 3, rojo de la caché con la ventana fuera de
// la vara: se relanza una vez (a mano). byNetwork es lo que diría el 4.º, si repite fuera de la vara: la p95 de la suma de las
// duraciones de red ≤ 10 s, pasa por la red; si no, rojo de verdad (null sin ese dato)
export interface E1Reading {
  case: 1 | 2 | 3;
  byNetwork: boolean | null;
}
export interface E1Verdict {
  cacheP95: number;
  cacheLimit: number;
  cacheGated: boolean;
  ownBytes: number;
  ownLimit: number;
  pass: boolean;
  cadence: CadenceStats; // O-307 (a): la de las ventanas de las 10 de las 20 corridas del brazo B, juntas
  cadenceOk: boolean;
  netSumP95: number | null;
  reading: E1Reading;
}

export interface ProfileVerdict {
  e1: E1Verdict;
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
  const ownOk = ownBytes <= E1_OWN_BYTES;
  const pass = ownOk && (!cacheGated || cacheP95 <= E1_CACHE_MS);
  const e1Cadence = cadenceStats(B.flatMap((r) => r.cacheFrameGaps ?? []));
  const sums = B.map((r) => r.netSumMs).filter((x): x is number => typeof x === 'number');
  const netSumP95 = sums.length ? pct(sums, 95) : null;
  const e1CadenceOk = passesCadence(e1Cadence);
  const reading: E1Reading = pass
    ? { case: 1, byNetwork: null }
    : !ownOk || e1CadenceOk
      ? { case: 2, byNetwork: null }
      : { case: 3, byNetwork: netSumP95 === null ? null : netSumP95 <= E1_CACHE_MS };
  const e1: E1Verdict = { cacheP95, cacheLimit: E1_CACHE_MS, cacheGated, ownBytes, ownLimit: E1_OWN_BYTES, pass, cadence: e1Cadence, cadenceOk: e1CadenceOk, netSumP95, reading };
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

// La línea de (e1) del log: la puerta, la cadencia de la ventana de las 10, la red y el caso de O-307 (b)
export function describeE1(profile: Profile, e1: E1Verdict): string {
  const r = e1.reading;
  const net = e1.netSumP95 === null ? 'sin el dato' : `p95 ${e1.netSumP95} ms`;
  const why =
    r.case === 1
      ? 'caso 1: verde, vale con cualquier cadencia'
      : r.case === 2
        ? e1.ownBytes > e1.ownLimit
          ? 'caso 2: rojo de verdad, el GLB propio es un tamaño de archivo y no depende del frame'
          : 'caso 2: rojo con la ventana de las 10 dentro de la vara, rojo de verdad: vuelve a producto antes del botón'
        : `caso 3: rojo fuera de la vara, se relanza una vez; si repite fuera de la vara, caso 4: la suma de las duraciones de red, ${net}` +
          (r.byNetwork === null ? ', no se puede decidir' : r.byNetwork ? ` (≤ ${e1.cacheLimit}), pasa por la red` : ` (> ${e1.cacheLimit}), rojo de verdad`);
  return (
    `AC-235 (e1) ${profile}: ${e1.pass ? 'verde' : 'ROJO'} · GLB propio ${e1.ownBytes} B (≤ ${e1.ownLimit}) · las 10 en caché p95 ${e1.cacheP95} ms` +
    `${e1.cacheGated ? ` (≤ ${e1.cacheLimit}, puerta)` : ' (dato)'} · ventana de las 10: ${describeStats(e1.cadence)} (${e1.cadenceOk ? 'dentro de la vara' : 'fuera de la vara'})` +
    ` · suma de las duraciones de red ${net} · ${why}`
  );
}
