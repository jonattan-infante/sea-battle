// La regla en frames de O-157 y O-158 (BACKLOG; QA-79), común a los specs que miden por frame lo que hace el HUD:
// e2e/under-fire.spec.ts (AC-253 a AC-255) y e2e/loop.spec.ts (AC-58 y AC-127, O-240 y O-254). En la CI, que con WebGL por
// CPU puede pintar un frame cada ~265 ms, se asertan frames; los ms van al log, y sus cotas solo se asertan con la escena a
// ≥ 30 fps en esa misma muestra: desde O-280, la vara única de e2e/cadence.ts, ≥ 90 % del tiempo en frames de ≤ 34 ms (antes,
// la mediana entre frames ≤ 34 ms, que cuenta frames y no tiempo). Si no llega, la medida queda NO VERIFICADA (anotación del
// test), no en rojo. E2E_MIN_FRAME_MS frena los frames de la página para comprobarlo (e2e/helpers.ts, slowFrames)
import { expect, test } from '@playwright/test';
import { CADENCE_MAX_MS, CADENCE_OK_SHARE, CadenceStats, cadenceStats, NOT_VERIFIED_MS, passesCadence } from './cadence';

export const SYNC_MS = 100; // el ciclo del sync del HUD (GameApp.tsx): lo que toma de cada snapshot, lo toma cada 100 ms
export const FPS30_MS = CADENCE_MAX_MS; // O-157: un frame de ≤ 34 ms va a ≥ 30 fps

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

// La cadencia de una muestra: la mediana, el p90 y el máximo entre frames, en ms, y la vara de O-280 (stats: la parte del
// tiempo en frames de ≤ 34 ms y los fps efectivos)
export type Cadence = { frames: number; median: number; p90: number; max: number; stats: CadenceStats };
export function cadence(frames: { p: number }[]): Cadence {
  const gaps = frames.slice(1).map((f, i) => f.p - frames[i].p);
  const d = [...gaps].sort((a, b) => a - b);
  const at = (q: number) => (d.length ? d[Math.min(d.length - 1, Math.floor(q * d.length))] : Infinity);
  return { frames: frames.length, median: at(0.5), p90: at(0.9), max: d.length ? d[d.length - 1] : Infinity, stats: cadenceStats(gaps) };
}
export const describeCadence = (c: Cadence) =>
  `${c.frames} frames, entre frames mediana ${c.median.toFixed(0)} / p90 ${c.p90.toFixed(0)} / máx. ${c.max.toFixed(0)} ms, ${c.stats.okShare === null ? '–' : (c.stats.okShare * 100).toFixed(0)} % del tiempo en frames de ≤ ${CADENCE_MAX_MS} ms (${c.stats.fps ?? '–'} fps efectivos)`;

// ¿Se asertan los ms de una muestra? Con al menos minFrames frames, la vara de O-280 (≥ 90 % del tiempo en frames de ≤ 34 ms)
// y, si se pide, ningún frame de más de maxFrameMs (O-270: la vara mira el tiempo de toda la ventana y no ve una parada
// corta, que basta para explicar un solo retraso)
export function msAsserted(c: Cadence, minFrames: number, maxFrameMs = Infinity): boolean {
  return c.frames >= minFrames && passesCadence(c.stats) && c.max <= maxFrameMs;
}

// La cota en ms de una medida tomada por frame: se aserta solo si esa muestra va a ≥ 30 fps (al menos minFrames frames, 6 por
// defecto, y la vara de O-280); si no, va al log y a las anotaciones del test como NO VERIFICADA, con la cadencia
export function msBound(label: string, ms: number, bound: number, c: Cadence, minFrames = 6): void {
  boundOrNote(label, ms, bound, msAsserted(c, minFrames), c, `a ≥ 30 fps: ≥ ${minFrames} frames y ≥ ${CADENCE_OK_SHARE * 100} % del tiempo en frames de ≤ ${CADENCE_MAX_MS} ms (O-280)`);
}

function boundOrNote(label: string, ms: number, bound: number, asserted: boolean, c: Cadence, rule: string): void {
  const cad = describeCadence(c);
  if (asserted) {
    console.log(`${label}: ${ms.toFixed(0)} ms (cota ${bound} ms, asertada) · ${cad}`);
    expect(ms, `${label} (${cad})`).toBeLessThanOrEqual(bound);
    return;
  }
  const why = `${label}: ${ms.toFixed(0)} ms NO VERIFICADA (la cota de ${bound} ms solo se aserta ${rule}) · ${cad}`;
  console.log(why);
  test.info().annotations.push({ type: NOT_VERIFIED_MS, description: why }); // O-312 (i): quien llama aserta aparte la regla en frames
}

// O-270 (QA-99; BACKLOG, «Aceptación y triaje de QA-99», §4): la ventana de la cadencia del aviso del capitán (AC-111) cubre
// el mismo intervalo que el retraso que se aserta, de la aparición en el servidor al aviso, con el frame del aviso entero:
// - empieza en el último frame que empieza antes de la aparición, pasada al reloj de la página con el desfase de
//   serverTime() (appearP). No en la llegada: la llegada la fecha el cliente al procesar el mensaje, y una parada del hilo
//   principal antes de ella quedaría fuera de la ventana;
// - acaba en la marca del frame siguiente al del aviso (enterAt + 1): el aviso entra dentro del frame enterAt, así que su
//   duración cuenta (O-270 a).
// Los ms se asertan solo con ≥ 3 frames, la vara de O-280 (≥ 90 % del tiempo en frames de ≤ 34 ms) y ningún frame de más de
// 100 ms (el margen de O-158). Si no, NO VERIFICADA; la regla en frames se aserta siempre, aparte
export const AC111_MIN_FRAMES = 3;
export const MAX_FRAME_MS = 100;
export interface NoticeTiming {
  frames: { p: number }[]; // cada frame (rAF), con su marca de tiempo en el reloj de la página
  appearP: number; // la aparición del capitán en el servidor, en el reloj de la página
  arrivalP: number; // la llegada del evento (performance.now() al recibir el frame del servidor)
  noticeP: number; // la entrada del aviso en el DOM (performance.now() en el MutationObserver, O-270 b)
  enterAt: number; // el primer frame con el aviso en el DOM
  delayMs: number; // el retraso que se aserta: de la aparición al aviso, en el reloj del servidor
}
export interface NoticeVerdict {
  timing: NoticeTiming;
  from: number;
  to: number; // incluido
  cadence: Cadence;
  asserted: boolean; // se asertan los ms
  red: boolean; // se asertan y pasan de la cota (la rama 2 de O-255)
}
export function noticeVerdict(timing: NoticeTiming, boundMs = 5000): NoticeVerdict {
  const { frames, appearP, enterAt } = timing;
  let from = 0;
  for (let i = 0; i < frames.length; i++) if (frames[i].p < appearP) from = i;
  const to = Math.min(frames.length - 1, enterAt + 1);
  const c = cadence(frames.slice(from, to + 1));
  const asserted = msAsserted(c, AC111_MIN_FRAMES, MAX_FRAME_MS);
  return { timing, from, to, cadence: c, asserted, red: asserted && timing.delayMs > boundMs };
}
// La cota de AC-111 (≤ 5 s) con la decisión de noticeVerdict: asertada, o NO VERIFICADA con su motivo
export function noticeBound(label: string, v: NoticeVerdict, boundMs = 5000): void {
  boundOrNote(label, v.timing.delayMs, boundMs, v.asserted, v.cadence, `con la página a ≥ 30 fps en la ventana de O-270: ≥ ${AC111_MIN_FRAMES} frames, ≥ ${CADENCE_OK_SHARE * 100} % del tiempo en frames de ≤ ${CADENCE_MAX_MS} ms (O-280) y ninguno de más de ${MAX_FRAME_MS} ms`);
}
export function describeNoticeVerdict(v: NoticeVerdict): string {
  const { appearP, arrivalP, noticeP } = v.timing;
  return (
    `aparición ${appearP.toFixed(0)}, llegada ${arrivalP.toFixed(0)} y aviso ${noticeP.toFixed(0)} ms (reloj de la página): de la aparición a la llegada ${(arrivalP - appearP).toFixed(0)} ms y de la llegada al aviso ${(noticeP - arrivalP).toFixed(0)} ms · ` +
    `ventana de la aparición al frame siguiente al del aviso (frames ${v.from} a ${v.to}): ${describeCadence(v.cadence)}, el más largo ${v.cadence.max.toFixed(0)} ms · ms ${v.asserted ? 'asertados' : 'NO asertados'}`
  );
}
