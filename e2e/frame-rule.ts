// La regla en frames de O-157 y O-158 (BACKLOG; QA-79), común a los specs que miden por frame lo que hace el HUD:
// e2e/under-fire.spec.ts (AC-253 a AC-255) y e2e/loop.spec.ts (AC-58 y AC-127, O-240 y O-254). En la CI, que con WebGL por
// CPU puede pintar un frame cada ~265 ms, se asertan frames; los ms van al log, y sus cotas solo se asertan con la escena a
// ≥ 30 fps en esa misma muestra (mediana entre frames ≤ 34 ms). Si no llega, la medida queda NO VERIFICADA (anotación del
// test), no en rojo. E2E_MIN_FRAME_MS frena los frames de la página para comprobarlo (e2e/helpers.ts, slowFrames)
import { expect, test } from '@playwright/test';
import { CADENCE_MAX_MS } from './cadence';

export const SYNC_MS = 100; // el ciclo del sync del HUD (GameApp.tsx): lo que toma de cada snapshot, lo toma cada 100 ms
export const FPS30_MS = CADENCE_MAX_MS; // O-157: los ms solo se asertan con la mediana entre frames ≤ 34 ms (≥ 30 fps)

// O-158 (BACKLOG; CI del PR #90, run 43935027066): con 650 ms entre frames, la tienda salió cerrada en el frame 2 y no en el 1.
// Producto da 1 frame de margen a todo lo de (b), sea cual sea la causa. HIPÓTESIS del lead, sin traza: el sync cambia el
// store entre 2 frames, pero el DOM cambia en una tarea posterior de React (la tienda se cierra en un useEffect, Shop.tsx) que
// cae detrás del rAF del frame siguiente. La regla (a) no lleva margen: allí el cambio lo hace el ticker en el frame
export const REACT_COMMIT_FRAMES = 1;

// (b) El índice del frame en que, como mucho, tiene que verse lo que toma el sync a partir del frame i: el primero que empieza
// más de 100 ms después, más REACT_COMMIT_FRAMES (o el final de la muestra si no hay tantos)
export function syncDue(frames: { p: number }[], i: number): number {
  const j = frames.findIndex((f, k) => k > i && f.p - frames[i].p > SYNC_MS);
  return j < 0 ? frames.length : Math.min(frames.length, j + REACT_COMMIT_FRAMES);
}

// La cadencia de una muestra: la mediana, el p90 y el máximo entre frames, en ms
export type Cadence = { frames: number; median: number; p90: number; max: number };
export function cadence(frames: { p: number }[]): Cadence {
  const d = frames.slice(1).map((f, i) => f.p - frames[i].p).sort((a, b) => a - b);
  const at = (q: number) => (d.length ? d[Math.min(d.length - 1, Math.floor(q * d.length))] : Infinity);
  return { frames: frames.length, median: at(0.5), p90: at(0.9), max: d.length ? d[d.length - 1] : Infinity };
}
export const describeCadence = (c: Cadence) => `${c.frames} frames, entre frames mediana ${c.median.toFixed(0)} / p90 ${c.p90.toFixed(0)} / máx. ${c.max.toFixed(0)} ms`;

// La cota en ms de una medida tomada por frame: se aserta solo si esa muestra va a ≥ 30 fps (al menos minFrames frames, 6 por
// defecto, y mediana ≤ 34 ms); si no, va al log y a las anotaciones del test como NO VERIFICADA, con la cadencia
export function msBound(label: string, ms: number, bound: number, c: Cadence, minFrames = 6): void {
  const cad = describeCadence(c);
  if (c.frames >= minFrames && c.median <= FPS30_MS) {
    console.log(`${label}: ${ms.toFixed(0)} ms (cota ${bound} ms, asertada) · ${cad}`);
    expect(ms, `${label} (${cad})`).toBeLessThanOrEqual(bound);
    return;
  }
  const why = `${label}: ${ms.toFixed(0)} ms NO VERIFICADA (la cota de ${bound} ms solo se aserta a ≥ 30 fps) · ${cad}`;
  console.log(why);
  test.info().annotations.push({ type: 'NO VERIFICADA', description: why });
}
