// La regla en frames de O-157 y O-158 (BACKLOG; QA-79), común a los specs que miden por frame lo que hace el HUD:
// e2e/under-fire.spec.ts (AC-253 a AC-255) y e2e/loop.spec.ts (AC-58 y AC-127, O-240 y O-254). En la CI, que con WebGL por
// CPU puede pintar un frame cada ~265 ms, se asertan frames; los ms van al log, y sus cotas solo se asertan con la escena a
// ≥ 30 fps en esa misma muestra: desde O-280, la vara única de e2e/cadence.ts, ≥ 90 % del tiempo en frames de ≤ 34 ms (antes,
// la mediana entre frames ≤ 34 ms, que cuenta frames y no tiempo). Si no llega, la medida queda NO VERIFICADA (anotación del
// test), no en rojo. E2E_MIN_FRAME_MS frena los frames de la página para comprobarlo (e2e/helpers.ts, slowFrames)
import { expect, test } from '@playwright/test';
import { CADENCE_MAX_MS, CADENCE_OK_SHARE, CadenceStats, cadenceStats, FRAME_FREE_FAIL, Note, NOT_VERIFIED, NOT_VERIFIED_MS, passesCadence } from './cadence';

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

// O-281 (QA-101 §9; BACKLOG, fila de O-281): las rondas de input-toggle.spec.ts (AC-125 y AC-128) muestrean el estado de acción
// del HUD frame a frame en una ventana de 500 ms, y con menos de minFrames frames ese muestreo no dice nada. Cada ronda sale:
// - FALLA si cae alguna condición funcional (las intenciones, el servidor, la latencia, la secuencia de estados, los cambios
//   tras 50 ms...), también con pocos frames;
// - NO VERIFICADA si solo le faltan frames;
// - OK si no.
// El test cae solo con una FALLA. Sus rondas NO VERIFICADAS van a 1 anotación NOT_VERIFIED (O-312, caso ii: el muestreo por frame
// no tiene nada equivalente), que el veredicto de (d) lee como NO VERIFICADO por anotación (e2e/cadence.ts, gpuVerdict). Y cada
// FALLA en una condición de FRAME_FREE_CHECKS, a 1 anotación FRAME_FREE_FAIL, con la que (d) da rojo aunque la cadencia no pase
export const ROUND_OK = 'OK';
export const ROUND_FAILED = 'FALLA';
export const ROUND_NOT_VERIFIED = 'NO VERIFICADA';
export type RoundVerdict = typeof ROUND_OK | typeof ROUND_FAILED | typeof ROUND_NOT_VERIFIED;

// Las condiciones que no se cumplen, por su nombre y en el orden en que se dan: el log y el mensaje de la aserción dicen cuál cae
export const failedChecks = (checks: Record<string, boolean>): string[] =>
  Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);

export function roundVerdict(failed: readonly string[], frames: number, minFrames: number): RoundVerdict {
  if (failed.length) return ROUND_FAILED;
  return frames >= minFrames ? ROUND_OK : ROUND_NOT_VERIFIED;
}

// La anotación de un test con sus rondas NO VERIFICADAS, todas en 1, con la línea del log de cada una; null si no hay ninguna.
// O-344 (QA145-1; BACKLOG, «O-344 (QA145-1): el motivo de una ronda NO VERIFICADA»): el motivo son las cuentas de sus intentos
// (withAttempts, repeats), «k cortos de frames y m con el Δ fuera de ±40 ms», y no un «menos de 10 frames» fijo, que no vale
// para una ronda con el Δ fuera ni dice nada de una mixta. El encabezado suma los intentos de las rondas NO VERIFICADAS, y si
// son varias, cada una da también los suyos
export interface UnverifiedRound {
  verdict: RoundVerdict;
  line: string;
  repeats: Repeats;
}
export const repeatsText = (r: Repeats) => `${r.short} cortos de frames y ${r.gapOff} con el Δ fuera de ±${GAP_TOLERANCE_MS} ms`;
export function unverifiedRoundsNote(label: string, rounds: readonly UnverifiedRound[], minFrames: number, windowMs: number): Required<Note> | null {
  const nv = rounds.filter((r) => r.verdict === ROUND_NOT_VERIFIED);
  if (!nv.length) return null;
  const sum = nv.reduce((s, r) => ({ short: s.short + r.repeats.short, gapOff: s.gapOff + r.repeats.gapOff }), { short: 0, gapOff: 0 });
  const each = (r: UnverifiedRound) => (nv.length > 1 ? `${r.line} → ${repeatsText(r.repeats)}` : r.line);
  return {
    type: NOT_VERIFIED,
    description: `${label}: ${nv.length} de ${rounds.length} rondas NO VERIFICADAS (en sus intentos, ${repeatsText(sum)}; corto: < ${minFrames} frames en ${windowMs} ms, y sus condiciones funcionales sí se asertan): ${nv.map(each).join(' | ')}`
  };
}

// La anota en el test y la escribe en el log, si la hay
export function noteUnverifiedRounds(label: string, rounds: readonly UnverifiedRound[], minFrames: number, windowMs: number): void {
  const note = unverifiedRoundsNote(label, rounds, minFrames, windowMs);
  if (!note) return;
  console.log(note.description);
  test.info().annotations.push(note);
}

// O-281 (b): las condiciones de una ronda que no dependen del ritmo de frames (la salvaguarda de (d), §5 de «Decisiones de
// Jonattan del 2026-11-30» en BACKLOG): las intenciones, el estado del servidor (el ataque, y en AC-128 si repara) y la secuencia
// de estados del HUD, que da el MutationObserver y no los frames. No están la latencia ni lo muestreado desde los 50 ms de la
// pulsación (los cambios y el «fuera del estado final»): con un HUD que tarda más de 50 ms, caen a la vez que la latencia.
// O-338 (BACKLOG, «QA-135 (#179: O-331 y O-281) y QA-136 (#180: O-332 y O-329)», §3) suma «selección», «panel» y «aviso»: se leen
// del estado final, al acabar la ronda. La 2.ª Esc deselecciona en el manejador de la tecla (GameApp.tsx), la selección y el panel
// salen del store y del DOM, y el aviso de AC-128 (c) es un rechazo del servidor (world.ts) que el cliente entrega al recibirlo
// (game-client.ts). Δ, casco y objetivo son condiciones de que la ronda vale, no del juego, y quedan sin marcar
export const FRAME_FREE_CHECKS: readonly string[] = ['intenciones', 'servidor', 'reparando', 'sin reparar', 'secuencia', 'selección', 'panel', 'aviso'];

// La anotación de un test con sus rondas que caen en alguna de esas condiciones, todas en 1; null si no hay ninguna
export function frameFreeFailNote(label: string, rounds: readonly { failed: readonly string[]; line: string }[]): Required<Note> | null {
  const hits = rounds.map((r) => ({ line: r.line, free: r.failed.filter((f) => FRAME_FREE_CHECKS.includes(f)) })).filter((r) => r.free.length);
  if (!hits.length) return null;
  return { type: FRAME_FREE_FAIL, description: `${label}: ${hits.map((r) => `${r.line}, cae en ${r.free.join(', ')}`).join(' | ')}` };
}

// La anota en el test y la escribe en el log, si la hay
export function noteFrameFreeFails(label: string, rounds: readonly { failed: readonly string[]; line: string }[]): void {
  const note = frameFreeFailNote(label, rounds);
  if (!note) return;
  console.log(note.description);
  test.info().annotations.push(note);
}

// O-337 (BACKLOG, «QA-135 (#179: O-331 y O-281) y QA-136 (#180: O-332 y O-329)», §3), con la precisión sobre el #184 (QA-140,
// §2 y §3 de su sección en BACKLOG, con el paso 1 que añadió producto): una ronda corta por azar casi nunca lo es 3 veces
// seguidas, y una regresión que alarga los frames tras una pulsación sí. Así que una ronda tiene hasta maxAttempts intentos
// (GAP_ATTEMPTS en input-toggle.spec.ts), repartidos entre el Δ y los frames, y cada intento se juzga en este orden:
// 1. si cae una condición marcada (FRAME_FREE_CHECKS), FALLA aunque el Δ haya caído: el AC pide el mismo resultado de 80 a
//    300 ms, y nada en el cliente ni en el servidor depende del Δ para las intenciones, el servidor o la secuencia;
// 2. si cae el Δ entre pulsaciones (GAP_CHECK), el intento no mide: no se juzga más y se repite (Δ es una condición de que la
//    ronda vale, no del juego);
// 3. si cae otra condición, FALLA, tenga los frames que tenga (O-281 a: así I2 y E2 siguen en rojo con 700 ms por frame);
// 4. con menos de minFrames frames, es corto y se repite;
// 5. si no, OK.
// Una FALLA no se repite: el test cae. Si ningún intento acaba en OK ni en FALLA, la ronda queda NO VERIFICADA, sin condiciones
// caídas, también con el Δ caído en los 3 (antes de QA-140, FALLA por el Δ). `tries` da cada intento para el log: su medida
// (`describe`: en el spec, el Δ real y los frames) y su estado («Δ fuera», «corto», «FALLA (…)» u «OK»). `repeats` cuenta los
// intentos que se repitieron, cortos o con el Δ fuera (O-344): en una ronda NO VERIFICADA, son todos, y dan su motivo
export const GAP_CHECK = 'Δ';
// El Δ real entre las 2 pulsaciones, medido en la página, es el pedido ± GAP_TOLERANCE_MS (input-toggle.spec.ts)
export const GAP_TOLERANCE_MS = 40;
export interface Attempt {
  failed: string[];
  frames: number;
}
export interface Repeats {
  short: number;
  gapOff: number;
}
export async function withAttempts<T extends Attempt>(
  run: (attempt: number) => Promise<T>,
  minFrames: number,
  maxAttempts: number,
  describe: (a: T) => string | undefined = () => undefined
): Promise<{ last: T; verdict: RoundVerdict; failed: string[]; tries: string[]; repeats: Repeats }> {
  const tries: string[] = [];
  const repeats: Repeats = { short: 0, gapOff: 0 };
  for (let attempt = 1; ; attempt++) {
    const last = await run(attempt);
    const gapOff = last.failed.includes(GAP_CHECK);
    // Con el Δ caído solo se juzgan las marcadas (paso 1); con el Δ bien, todas
    const judged = gapOff ? last.failed.filter((f) => FRAME_FREE_CHECKS.includes(f)) : last.failed;
    const verdict = gapOff && !judged.length ? ROUND_NOT_VERIFIED : roundVerdict(judged, last.frames, minFrames);
    const failed = verdict === ROUND_FAILED ? judged : [];
    const status =
      verdict === ROUND_FAILED ? `${ROUND_FAILED} (${failed.join(', ')})${gapOff ? ', con el Δ fuera' : ''}` : gapOff ? 'Δ fuera' : verdict === ROUND_NOT_VERIFIED ? 'corto' : ROUND_OK;
    tries.push(`${describe(last) ?? `${last.frames} frames`} → ${status}`);
    if (verdict === ROUND_NOT_VERIFIED) repeats[gapOff ? 'gapOff' : 'short']++;
    if (verdict !== ROUND_NOT_VERIFIED || attempt >= maxAttempts) return { last, verdict, failed, tries, repeats };
  }
}
