// AC-235 (e) en macOS (decisión 2 de «QA-90, QA-91 y QA-92»): la cadencia de la entrada. Con frames largos (llvmpipe), el Δ
// de la entrada mide el tope más un frame, no la descarga; por eso el log da la mediana entre frames de cada brazo, y con la
// del brazo B por encima de 34 ms (menos de 30 fps, la vara de O-157) la medida es NO VERIFICADA, ni verde ni roja
export const CADENCE_MAX_MS = 34;
// El texto que busca el job entry-staging (ci.yml) para relanzar la medida una vez
export const CADENCE_NOT_VERIFIED = 'NO VERIFICADO por cadencia';

// Los ms entre frames durante la entrada: los requestAnimationFrame de firstFrameAt a shownAt. Con menos de 2 frames en esa
// ventana (una entrada de un frame), los 10 primeros desde firstFrameAt
export function entryFrameGaps(frames: readonly number[], firstFrameAt: number, shownAt: number): number[] {
  let inEntry = frames.filter((t) => t >= firstFrameAt && t <= shownAt);
  if (inEntry.length < 2) inEntry = frames.filter((t) => t >= firstFrameAt).slice(0, 10);
  return inEntry.slice(1).map((t, i) => Math.round((t - inEntry[i]) * 10) / 10);
}
