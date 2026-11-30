// La vara única de cadencia (O-280; BACKLOG, «Decisiones de Jonattan del 2026-11-30, y aceptación y triaje de QA-98 y
// QA-101», §5): una ventana va a ≥ 30 fps si pasa ≥ 90 % de su tiempo en frames de ≤ 34 ms, es decir, si la suma de los
// intervalos de ≤ 34 ms es ≥ 90 % de la suma de todos. Es tiempo y no frames: una distribución de 2 modos (frames de 17 ms y
// de 100 ms) da una mediana buena con la escena lenta. Con marcas de rAF en múltiplos de 16,67 ms, un intervalo de 33,4 ms
// (2 vsyncs, 30 fps) cuenta como bueno. Sin Playwright: la usan frame-rule.ts (msBound y noticeVerdict) y los unitarios. El
// bloque de abajo es el mismo que el del #142 (dev-stress), que añade a este archivo el registro de frames de AC-235
export const CADENCE_MAX_MS = 34;
export const CADENCE_OK_SHARE = 0.9;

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
