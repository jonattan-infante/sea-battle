// La cadencia de frames (la vara de O-157), común a AC-235 (e) y (d) en el runner macOS (decisiones 2 y 4 de «QA-90, QA-91 y
// QA-92»): un registro de requestAnimationFrame en la página (recordFrames, para addInitScript) y su lectura. Con frames
// largos, una medida en ms dice lo que dura un frame, no lo que mide: con la mediana entre frames por encima de 34 ms
// (menos de 30 fps) la medida es NO VERIFICADA, ni verde ni roja
export const CADENCE_MAX_MS = 34;
// El texto que busca el job entry-staging (ci.yml) para relanzar la medida de (e) una vez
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

// La mediana de los ms entre frames (el percentil 50 por arriba, como pct de entry.spec.ts); NaN sin datos
export function medianGap(gaps: readonly number[]): number {
  if (!gaps.length) return NaN;
  const s = [...gaps].sort((a, b) => a - b);
  return s[Math.ceil(s.length / 2) - 1];
}

// El veredicto de un @gpu en el runner macOS (AC-235 d, decisión 4): verde si pasa; si cae, NO VERIFICADO por cadencia con
// la mediana por encima de 34 ms, y rojo de verdad con la cadencia buena. Un rojo sin cadencia medida (cayó antes de pintar
// un frame) cuenta como rojo: no se tapa ningún fallo
export type GpuVerdict = 'verde' | 'saltado' | typeof CADENCE_NOT_VERIFIED | 'rojo' | 'rojo sin cadencia';
export function gpuVerdict(status: string, expectedStatus: string, median: number): GpuVerdict {
  if (status === expectedStatus) return status === 'skipped' ? 'saltado' : 'verde';
  if (Number.isNaN(median)) return 'rojo sin cadencia';
  return median > CADENCE_MAX_MS ? CADENCE_NOT_VERIFIED : 'rojo';
}
export const isRed = (v: GpuVerdict) => v === 'rojo' || v === 'rojo sin cadencia';

// Lo que e2e/gpu-cadence.ts deja de cada @gpu: el adjunto del informe JSON y la línea del log
export const CADENCE_ATTACHMENT = 'cadence';
export const CADENCE_LOG = 'AC-235 (d) cadencia';
export interface GpuCadence {
  intervals: number; // ms entre frames registrados
  median: number | null; // null sin frames
  maxMs: number;
}
