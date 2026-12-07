// La cadencia de AC-235 (e) y (d) en macOS y de la regla de O-157: la ventana de la entrada, la vara única de O-280 (≥ 90 %
// del tiempo de la ventana en frames de ≤ 34 ms) y el veredicto de un @gpu
import fs from 'fs';
import path from 'path';
import { CADENCE_MAX_MS, CADENCE_NOT_VERIFIED, CADENCE_OK_SHARE, cadenceStats, describeStats, entryFrameGaps, gpuVerdict, isRed, passesCadence, TIMEOUT_RED } from '../cadence';
import { FPS30_MS } from '../frame-rule';

// La muestra de 2 modos de O-280 (b): 1 de cada 3 intervalos de 100 ms y el resto de 16,7 (el patrón del runner macOS,
// QA-101 §3.2: tras cada frame largo llega uno corto)
const BIMODAL = Array.from({ length: 300 }, (_, i) => (i % 3 === 0 ? 100 : 16.7));
const SMOOTH = Array(300).fill(16.7);

test('(e): los ms entre frames de firstFrameAt a shownAt, sin los de antes ni los de después', () => {
  const frames = [0, 50, 100, 116.7, 133.4, 150, 250, 400];
  expect(entryFrameGaps(frames, 100, 150)).toEqual([16.7, 16.7, 16.6]);
});

test('(e): con menos de 2 frames en la entrada, los 10 primeros desde firstFrameAt', () => {
  const frames = Array.from({ length: 30 }, (_, i) => 1000 + i * 20);
  expect(entryFrameGaps(frames, 1000, 1005)).toEqual(Array(9).fill(20));
  expect(entryFrameGaps([], 0, 100)).toEqual([]);
});

describe('la vara única de O-280: ≥ 90 % del tiempo en frames de ≤ 34 ms', () => {
  test('la muestra de 2 modos no pasa (25 % del tiempo), aunque su mediana (16,7) sí pasaría la vara de antes', () => {
    const c = cadenceStats(BIMODAL);
    expect(c.okShare).toBeCloseTo(33.4 / 133.4, 6);
    expect([c.p50, c.p90, c.max, c.intervals]).toEqual([16.7, 100, 100, 300]);
    expect(c.fps).toBeCloseTo(22.5, 1);
    expect(c.p50!).toBeLessThanOrEqual(CADENCE_MAX_MS); // con la mediana habría pasado
    expect(passesCadence(c)).toBe(false);
  });
  test('a 60 fps pasa, y un intervalo de 33,4 ms (2 vsyncs, 30 fps) cuenta como bueno', () => {
    expect(passesCadence(cadenceStats(SMOOTH))).toBe(true);
    expect(cadenceStats(Array(10).fill(33.4)).okShare).toBe(1);
    expect(cadenceStats([34, 34.1]).okShare).toBeCloseTo(34 / 68.1, 6);
  });
  test('el límite: el 90 % justo pasa; un pelo menos, no', () => {
    expect(CADENCE_OK_SHARE).toBe(0.9);
    const ok = Array(18).fill(20); // 360 ms en frames buenos
    expect(passesCadence(cadenceStats([...ok, 40]))).toBe(true); // 360 / 400
    expect(passesCadence(cadenceStats([...ok, 41]))).toBe(false); // 360 / 401
  });
  test('sin intervalos no hay medida: no pasa', () => {
    expect(cadenceStats([])).toEqual({ intervals: 0, okShare: null, p50: null, p90: null, max: null, fps: null });
    expect(passesCadence(cadenceStats([]))).toBe(false);
    expect(describeStats(cadenceStats([]))).toBe('sin frames');
  });
  test('el log da el % del tiempo, el p50, el p90, el máximo, los fps y los intervalos', () => {
    expect(describeStats(cadenceStats(BIMODAL))).toBe('25.0 % del tiempo en frames de ≤ 34 ms (vara ≥ 90 %), p50 16.7 / p90 100 / máx. 100 ms, 22.5 fps, 300 intervalos');
  });
  test('es la vara de O-157 (34 ms), la misma que la de frame-rule.ts, y el job de (e) ya no relanza la medida (e3: NO VERIFICADO sin relanzar)', () => {
    expect(CADENCE_MAX_MS).toBe(34);
    expect(FPS30_MS).toBe(CADENCE_MAX_MS);
    const ci = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).not.toContain(`grep -q '${CADENCE_NOT_VERIFIED}'`);
  });
});

describe('(d): el veredicto de un @gpu (decisión 4, con la vara única)', () => {
  test('verde si pasa, con cualquier cadencia; saltado si se salta a propósito', () => {
    expect(gpuVerdict('passed', 'passed', cadenceStats(SMOOTH))).toBe('verde');
    expect(gpuVerdict('passed', 'passed', cadenceStats(BIMODAL))).toBe('verde');
    expect(gpuVerdict('skipped', 'skipped', null)).toBe('saltado');
  });
  test('O-280 (b): un rojo con la muestra de 2 modos es NO VERIFICADO por cadencia (con la mediana habría sido rojo)', () => {
    expect(gpuVerdict('failed', 'passed', cadenceStats(BIMODAL))).toBe(CADENCE_NOT_VERIFIED);
    expect(gpuVerdict('failed', 'passed', cadenceStats(Array(50).fill(265)))).toBe(CADENCE_NOT_VERIFIED);
    expect(isRed(CADENCE_NOT_VERIFIED)).toBe(false);
  });
  // O-322 (producto, 2026-12-07): solo un test que acaba y cae en una aserción puede ser NO VERIFICADO por cadencia
  test('O-322: uno que no acaba es rojo también sin la vara, y si agota su tiempo el veredicto lo dice', () => {
    expect(gpuVerdict('timedOut', 'passed', cadenceStats(Array(50).fill(265)))).toBe(TIMEOUT_RED);
    expect(gpuVerdict('timedOut', 'passed', cadenceStats(BIMODAL))).toBe(TIMEOUT_RED);
    expect(isRed(TIMEOUT_RED)).toBe(true);
    expect(gpuVerdict('interrupted', 'passed', cadenceStats(BIMODAL))).toBe('rojo');
  });
  test('un rojo pasando la vara es rojo de verdad, también si agota su tiempo', () => {
    expect(gpuVerdict('failed', 'passed', cadenceStats(SMOOTH))).toBe('rojo');
    expect(gpuVerdict('timedOut', 'passed', cadenceStats(SMOOTH))).toBe('rojo');
    expect(isRed('rojo')).toBe(true);
  });
  test('rojo sin cadencia medida (o sin llegar a correr): cuenta como rojo, no se tapa', () => {
    expect(gpuVerdict('failed', 'passed', null)).toBe('rojo sin cadencia');
    expect(gpuVerdict('timedOut', 'passed', null)).toBe('rojo sin cadencia');
    expect(gpuVerdict('failed', 'passed', cadenceStats([]))).toBe('rojo sin cadencia');
    expect(gpuVerdict('skipped', 'passed', null)).toBe('rojo sin cadencia');
    expect(isRed('rojo sin cadencia')).toBe(true);
  });
});
