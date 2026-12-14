// La cadencia de frames, común a AC-235 (e) y (d) en el runner macOS y a la regla de O-157: un registro de
// requestAnimationFrame en la página (recordFrames, para addInitScript), su lectura y la vara única de O-280 (producto,
// 2026-11-30, §5 de «Decisiones de Jonattan del 2026-11-30»): la ventana medida pasa si ≥ 90 % de su tiempo va en frames de
// ≤ 34 ms (la suma de los intervalos de ≤ 34 ms entre la suma de todos). Es tiempo y no frames: en el runner macOS, tras
// cada frame largo llega uno corto, y la mediana caía en los cortos con la escena el 74 % del tiempo por debajo de 30 fps
// (QA-101 §3). Con marcas de rAF en múltiplos de 16,67 ms, un intervalo de 33,4 ms (2 vsyncs, 30 fps) cuenta como bueno. Una
// medida en ms con la vara sin pasar es NO VERIFICADA, ni verde ni roja
export const CADENCE_MAX_MS = 34;
export const CADENCE_OK_SHARE = 0.9;
export const CADENCE_NOT_VERIFIED = 'NO VERIFICADO por cadencia';

export interface FrameRecorder {
  // (e): la hora de cada frame en window.__SEA_BATTLE_FRAMES__ hasta esa hora de performance.now
  untilMs?: number;
  // (d): los ms entre frames se guardan en la página y van cada segundo, y al salir de ella, al binding con este nombre
  // (context.exposeBinding), para que sobrevivan a las navegaciones; __SEA_BATTLE_TAKE_FRAME_GAPS__ devuelve y vacía lo que
  // quede por mandar
  flush?: string;
}

// En la página (addInitScript): no toca window.__FRAMES__, que algún spec usa para lo suyo (input-toggle.spec.ts)
export function recordFrames(opts: FrameRecorder): void {
  const w = window as unknown as Record<string, unknown>;
  const frames: number[] = [];
  let gaps: number[] = [];
  let last = -1;
  const tick = (t: number) => {
    if (opts.flush) {
      if (last >= 0) gaps.push(Math.round((t - last) * 10) / 10);
      last = t;
    } else frames.push(t);
    if (opts.untilMs === undefined || t < opts.untilMs) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  if (!opts.flush) {
    w.__SEA_BATTLE_FRAMES__ = frames;
    return;
  }
  const name = opts.flush;
  const take = () => {
    const out = gaps;
    gaps = [];
    return out;
  };
  const flush = () => {
    const send = w[name] as ((batch: number[]) => Promise<unknown>) | undefined;
    if (!send || !gaps.length) return;
    send(take()).catch(() => undefined);
  };
  w.__SEA_BATTLE_TAKE_FRAME_GAPS__ = take;
  setInterval(flush, 1000);
  addEventListener('pagehide', flush);
}

// Los ms entre frames durante la entrada de (e): los requestAnimationFrame de firstFrameAt a shownAt. Con menos de 2 frames
// en esa ventana (una entrada de un frame), los 10 primeros desde firstFrameAt
export function entryFrameGaps(frames: readonly number[], firstFrameAt: number, shownAt: number): number[] {
  let inEntry = frames.filter((t) => t >= firstFrameAt && t <= shownAt);
  if (inEntry.length < 2) inEntry = frames.filter((t) => t >= firstFrameAt).slice(0, 10);
  return inEntry.slice(1).map((t, i) => Math.round((t - inEntry[i]) * 10) / 10);
}

// La cadencia de una ventana, de sus ms entre frames: el reparto del tiempo (okShare, la fracción del tiempo en frames de
// ≤ 34 ms), el p50, el p90 y el máximo (percentiles por arriba, como pct de entry.spec.ts) y los fps efectivos (intervalos
// entre segundos). Sin intervalos, todo null
export interface CadenceStats {
  intervals: number;
  okShare: number | null;
  p50: number | null;
  p90: number | null;
  max: number | null;
  fps: number | null;
}
export function cadenceStats(gaps: readonly number[]): CadenceStats {
  if (!gaps.length) return { intervals: 0, okShare: null, p50: null, p90: null, max: null, fps: null };
  const s = [...gaps].sort((a, b) => a - b);
  const at = (q: number) => s[Math.max(0, Math.ceil(q * s.length) - 1)];
  const total = s.reduce((a, b) => a + b, 0);
  const ok = s.filter((g) => g <= CADENCE_MAX_MS).reduce((a, b) => a + b, 0);
  const r = (x: number) => Math.round(x * 10) / 10;
  return { intervals: s.length, okShare: total > 0 ? ok / total : null, p50: at(0.5), p90: at(0.9), max: s[s.length - 1], fps: total > 0 ? r((s.length * 1000) / total) : null };
}

// La vara única: ≥ 90 % del tiempo de la ventana en frames de ≤ 34 ms. Sin intervalos no pasa (no hay medida)
export const passesCadence = (c: CadenceStats | null | undefined): boolean => !!c && c.okShare !== null && c.okShare >= CADENCE_OK_SHARE;
export const describeStats = (c: CadenceStats | null | undefined): string =>
  !c || c.okShare === null
    ? 'sin frames'
    : `${(c.okShare * 100).toFixed(1)} % del tiempo en frames de ≤ ${CADENCE_MAX_MS} ms (vara ≥ ${CADENCE_OK_SHARE * 100} %), p50 ${c.p50} / p90 ${c.p90} / máx. ${c.max} ms, ${c.fps} fps, ${c.intervals} intervalos`;

// El veredicto de un @gpu en el runner macOS (AC-235 d, decisión 4, con la vara única de O-280): verde si pasa; si cae en una
// aserción, NO VERIFICADO por cadencia si su ventana no pasa la vara, y rojo de verdad si la pasa. Un rojo sin cadencia medida
// (cayó antes de pintar un frame) cuenta como rojo: no se tapa ningún fallo. Uno que no acaba, porque agota su tiempo o se
// interrumpe, es rojo también sin la vara (O-322; BACKLOG, «O-322: un @gpu que agota su tiempo es un rojo»)
//
// O-312 (QA-112 §7; BACKLOG, «Aceptación de QA-111 (#152), rechazo de QA-112 (#153) y triaje de O-312», §3): uno que pasa con una
// medida anotada como NO VERIFICADA no es un verde sin más. El tipo de la anotación dice su caso, y quien anota lo elige:
// (i) NOT_VERIFIED_MS, una cota en ms cuyo test aserta siempre su regla en frames: cuenta como verificado, en frames;
// (ii) NOT_VERIFIED, una aserción que queda sin nada equivalente: NO VERIFICADO, y va a «Límites conocidos». Basta una del (ii),
// y cualquier otro «NO VERIFICAD…» es del (ii): lo que no dice su caso no cuenta como verificado
export const NOT_VERIFIED_MS = 'NO VERIFICADA en ms';
export const NOT_VERIFIED = 'NO VERIFICADA';
export const TIMEOUT_RED = 'rojo: agotó el tiempo, sin la vara';
export const FRAMES_VERIFIED = 'verificado en frames';
export const NOTE_NOT_VERIFIED = 'NO VERIFICADO por anotación';
export interface Note {
  type: string;
  description?: string;
}
export const notVerifiedNotes = (notes: Note[]): { text: string; inFrames: boolean }[] =>
  notes.filter((n) => n.type.startsWith('NO VERIFICAD')).map((n) => ({ text: n.description ?? n.type, inFrames: n.type === NOT_VERIFIED_MS }));

// O-281 (b), con la salvaguarda de (d) (§5 de «Decisiones de Jonattan del 2026-11-30» en BACKLOG: «un rojo en una aserción que
// no depende del ritmo de frames (una intención de más, un cruce en px² o la secuencia de estados) es un rojo de verdad aunque
// la cadencia no pase la vara»): el test anota con este tipo cada aserción de esas que cae (e2e/frame-rule.ts,
// frameFreeFailNote). Si no sale como se esperaba y lleva alguna, es rojo aunque la cadencia de todo el test no pase la vara
export const FRAME_FREE_FAIL = 'FALLA que no depende de los frames';

export type GpuVerdict = 'verde' | 'saltado' | typeof FRAMES_VERIFIED | typeof NOTE_NOT_VERIFIED | typeof CADENCE_NOT_VERIFIED | typeof TIMEOUT_RED | 'rojo' | 'rojo sin cadencia';
export function gpuVerdict(status: string, expectedStatus: string, c: CadenceStats | null | undefined, notes: Note[] = []): GpuVerdict {
  if (status === expectedStatus) {
    if (status === 'skipped') return 'saltado';
    const pending = notVerifiedNotes(notes);
    if (!pending.length) return 'verde';
    return pending.every((n) => n.inFrames) ? FRAMES_VERIFIED : NOTE_NOT_VERIFIED;
  }
  if (!c || !c.intervals) return 'rojo sin cadencia';
  if (passesCadence(c)) return 'rojo';
  if (notes.some((n) => n.type === FRAME_FREE_FAIL)) return 'rojo';
  if (status === 'failed') return CADENCE_NOT_VERIFIED;
  return status === 'timedOut' ? TIMEOUT_RED : 'rojo';
}
export const isRed = (v: GpuVerdict) => v === 'rojo' || v === 'rojo sin cadencia' || v === TIMEOUT_RED;

// Lo que e2e/gpu-cadence.ts deja de cada @gpu: el adjunto del informe JSON y la línea del log
export const CADENCE_ATTACHMENT = 'cadence';
export const CADENCE_LOG = 'AC-235 (d) cadencia';
export interface GpuCadence extends CadenceStats {
  maxMs: number; // la vara: CADENCE_MAX_MS
  okShareMin: number; // y CADENCE_OK_SHARE
}
