// O-270 (QA-99; BACKLOG, «Aceptación y triaje de QA-99», §4): la ventana de la cadencia de AC-111 y la decisión de asertar los
// ms del aviso del capitán, con frames sintéticos de 17 ms. La aparición está en el ms 1 000 del reloj de la página; el primer
// frame grabado, en el 990
import { CADENCE_MAX_MS, CADENCE_OK_SHARE } from '../cadence';
import { AC111_MIN_FRAMES, cadence, describeNoticeVerdict, MAX_FRAME_MS, msAsserted, noticeVerdict } from '../frame-rule';

const APPEAR = 1000;
const FRAME = 17;

// Frames de 17 ms desde el ms 990, con un frame largo (de `long` ms) que empieza en el ms `at`, si se pide
function frames(count: number, long?: { at: number; ms: number }): { p: number }[] {
  const out: { p: number }[] = [];
  let p = 990;
  for (let i = 0; i < count; i++) {
    out.push({ p });
    p += long && p >= long.at && p - FRAME < long.at ? long.ms : FRAME;
  }
  return out;
}
const enterOf = (fs: { p: number }[], noticeP: number) => fs.findIndex((f) => f.p >= noticeP);

describe('O-270: la ventana de la cadencia de AC-111', () => {
  test('(a) 330 frames desde la aparición y el aviso a 5,6 s: se asertan los ms, y sale el rojo de la rama 2', () => {
    const fs = frames(336);
    const enterAt = enterOf(fs, APPEAR + 5600);
    const v = noticeVerdict({ frames: fs, appearP: APPEAR, arrivalP: APPEAR + 100, noticeP: APPEAR + 5600, enterAt, delayMs: 5600 });
    expect({ from: v.from, to: v.to, frames: v.cadence.frames, median: v.cadence.median, max: v.cadence.max }).toEqual({ from: 0, to: enterAt + 1, frames: enterAt + 2, median: FRAME, max: FRAME });
    expect(enterAt - v.from).toBeGreaterThanOrEqual(330);
    expect(v.asserted).toBe(true);
    expect(v.red).toBe(true);
  });

  test('(b) lo mismo, con 1 frame de 2 s antes de la llegada: NO VERIFICADA', () => {
    // La página se para 2 s tras la aparición: la llegada se fecha al acabar ese frame
    const fs = frames(220, { at: 1007, ms: 2000 });
    const arrivalP = 3010;
    const enterAt = enterOf(fs, APPEAR + 5600);
    const v = noticeVerdict({ frames: fs, appearP: APPEAR, arrivalP, noticeP: APPEAR + 5600, enterAt, delayMs: 5600 });
    expect(fs.some((f, i) => i > 0 && f.p - fs[i - 1].p === 2000 && f.p <= arrivalP)).toBe(true);
    expect(v.cadence.max).toBe(2000);
    expect(v.asserted).toBe(false);
    expect(v.red).toBe(false);
  });

  test('(c) lo mismo, con el frame de 2 s entre la llegada y el aviso: NO VERIFICADA', () => {
    const fs = frames(220, { at: 3000, ms: 2000 });
    const arrivalP = APPEAR + 100;
    const enterAt = enterOf(fs, APPEAR + 5600);
    const v = noticeVerdict({ frames: fs, appearP: APPEAR, arrivalP, noticeP: APPEAR + 5600, enterAt, delayMs: 5600 });
    const long = fs.findIndex((f, i) => i > 0 && f.p - fs[i - 1].p === 2000);
    expect(fs[long - 1].p).toBeGreaterThan(arrivalP);
    expect(long).toBeLessThan(enterAt);
    expect(v.cadence.median).toBe(FRAME);
    expect(v.asserted).toBe(false);
    expect(v.red).toBe(false);
  });

  // Con la vara de O-280, el frame de 2 s de (c) ya deja la ventana por debajo del 90 % del tiempo en frames de ≤ 34 ms, así
  // que la condición del frame más largo no decide allí. (c2) es la parada que solo ella ve: 300 ms en 5,6 s
  test('(c2) lo mismo, con un frame de 300 ms entre la llegada y el aviso (el 95 % del tiempo en frames de ≤ 34 ms): NO VERIFICADA por el frame más largo', () => {
    const fs = frames(340, { at: 3000, ms: 300 });
    const arrivalP = APPEAR + 100;
    const enterAt = enterOf(fs, APPEAR + 5600);
    const v = noticeVerdict({ frames: fs, appearP: APPEAR, arrivalP, noticeP: APPEAR + 5600, enterAt, delayMs: 5600 });
    expect(v.cadence.max).toBe(300);
    expect(v.cadence.stats.okShare).toBeGreaterThanOrEqual(CADENCE_OK_SHARE);
    expect(v.cadence.frames).toBeGreaterThanOrEqual(AC111_MIN_FRAMES);
    expect(v.asserted).toBe(false);
    expect(v.red).toBe(false);
  });

  test('(d) 10 frames y el del aviso de 600 ms: NO VERIFICADA, y el log da 600 ms como el más largo', () => {
    // 10 frames de 17 ms; el 11.º (índice 10) es el del aviso y dura 600 ms; después, 4 más
    const fs = frames(15, { at: 990 + 10 * FRAME, ms: 600 });
    const enterAt = 10;
    const v = noticeVerdict({ frames: fs, appearP: APPEAR, arrivalP: APPEAR + 100, noticeP: fs[enterAt].p + 540, enterAt, delayMs: fs[enterAt].p + 540 - APPEAR });
    expect(fs[enterAt + 1].p - fs[enterAt].p).toBe(600);
    expect(v.cadence.max).toBe(600);
    expect(v.asserted).toBe(false);
    expect(v.red).toBe(false);
    expect(describeNoticeVerdict(v)).toContain('el más largo 600 ms');
  });

  test('(e) 2 frames en total, con 30 ms de retraso: NO VERIFICADA', () => {
    const fs = frames(2);
    const v = noticeVerdict({ frames: fs, appearP: APPEAR, arrivalP: APPEAR + 5, noticeP: APPEAR + 30, enterAt: 1, delayMs: 30 });
    expect(v.cadence.frames).toBe(2);
    expect(v.cadence.frames).toBeLessThan(AC111_MIN_FRAMES);
    expect(v.cadence.median).toBe(FRAME);
    expect(v.cadence.max).toBeLessThanOrEqual(MAX_FRAME_MS);
    expect(v.asserted).toBe(false);
    expect(v.red).toBe(false);
  });
});

// O-280 (BACKLOG, «Decisiones de Jonattan del 2026-11-30, y aceptación y triaje de QA-98 y QA-101», §5): msBound (la regla de
// O-157) aserta los ms con la vara única, ≥ 90 % del tiempo en frames de ≤ 34 ms, y no con la mediana
describe('O-280: la vara de msBound', () => {
  // 1 de cada 3 intervalos de 100 ms y el resto de 16,7 ms: la mediana da 16,7 ms, pero solo el 25 % del tiempo va en frames
  // de ≤ 34 ms
  const twoModes = Array.from({ length: 61 }, (_, i) => i).reduce<{ p: number }[]>((out, i) => [...out, { p: i === 0 ? 0 : out[i - 1].p + (i % 3 === 0 ? 100 : 16.7) }], []);

  test('una muestra de 2 modos, con la mediana buena y el 25 % del tiempo en frames de ≤ 34 ms: NO VERIFICADA', () => {
    const c = cadence(twoModes);
    expect(c.median).toBeLessThanOrEqual(CADENCE_MAX_MS);
    expect(c.stats.okShare).toBeCloseTo(33.4 / 133.4, 3);
    expect(msAsserted(c, 6)).toBe(false);
  });

  test('frames de 33,4 ms (2 vsyncs, 30 fps) cuentan como buenos; uno de 34,1 ms ya no', () => {
    const at = (gap: number) => Array.from({ length: 10 }, (_, i) => ({ p: i * gap }));
    expect(msAsserted(cadence(at(33.4)), 6)).toBe(true);
    expect(msAsserted(cadence(at(34.1)), 6)).toBe(false);
  });

  test('el 90 % del tiempo exacto se aserta; un poco menos, no', () => {
    // n intervalos de 20 ms y 1 de 40 ms: 20n / (20n + 40) ≥ 0,9 si n ≥ 18
    const mk = (n: number) => Array.from({ length: n + 2 }, (_, i) => ({ p: i <= n ? i * 20 : n * 20 + 40 }));
    expect(cadence(mk(18)).stats.okShare).toBe(0.9);
    expect(msAsserted(cadence(mk(18)), 6)).toBe(true);
    expect(cadence(mk(17)).stats.okShare).toBeLessThan(0.9);
    expect(msAsserted(cadence(mk(17)), 6)).toBe(false);
  });
});
