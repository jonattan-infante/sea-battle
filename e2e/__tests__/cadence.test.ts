// La cadencia de AC-235 (e) y (d) en macOS: la ventana de la entrada, la mediana, el veredicto de un @gpu y el texto que
// relanza el job de (e)
import fs from 'fs';
import path from 'path';
import { CADENCE_MAX_MS, CADENCE_NOT_VERIFIED, entryFrameGaps, gpuVerdict, isRed, medianGap } from '../cadence';
import { FPS30_MS } from '../frame-rule';

test('(e): los ms entre frames de firstFrameAt a shownAt, sin los de antes ni los de después', () => {
  const frames = [0, 50, 100, 116.7, 133.4, 150, 250, 400];
  expect(entryFrameGaps(frames, 100, 150)).toEqual([16.7, 16.7, 16.6]);
});

test('(e): con menos de 2 frames en la entrada, los 10 primeros desde firstFrameAt', () => {
  const frames = Array.from({ length: 30 }, (_, i) => 1000 + i * 20);
  expect(entryFrameGaps(frames, 1000, 1005)).toEqual(Array(9).fill(20));
  expect(entryFrameGaps([], 0, 100)).toEqual([]);
});

test('la mediana es el percentil 50 por arriba, como pct de entry.spec.ts, y NaN sin datos', () => {
  expect(medianGap([30, 10, 20])).toBe(20);
  expect(medianGap([10, 40, 20, 30])).toBe(20);
  expect(medianGap([])).toBeNaN();
});

test('la vara es la de O-157 (34 ms, menos de 30 fps), la misma que la de frame-rule.ts, y el job de (e) busca el mismo texto para relanzar', () => {
  expect(CADENCE_MAX_MS).toBe(34);
  expect(FPS30_MS).toBe(CADENCE_MAX_MS);
  const ci = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  expect(ci).toContain(`grep -q '${CADENCE_NOT_VERIFIED}'`);
});

describe('(d): el veredicto de un @gpu (decisión 4)', () => {
  test('verde si pasa, con cualquier cadencia; saltado si se salta a propósito', () => {
    expect(gpuVerdict('passed', 'passed', 16.7)).toBe('verde');
    expect(gpuVerdict('passed', 'passed', 120)).toBe('verde');
    expect(gpuVerdict('skipped', 'skipped', NaN)).toBe('saltado');
  });
  test('rojo con la mediana por encima de 34 ms: NO VERIFICADO por cadencia, no rojo', () => {
    expect(gpuVerdict('failed', 'passed', 34.1)).toBe(CADENCE_NOT_VERIFIED);
    expect(gpuVerdict('timedOut', 'passed', 265)).toBe(CADENCE_NOT_VERIFIED);
    expect(isRed(CADENCE_NOT_VERIFIED)).toBe(false);
  });
  test('rojo con la cadencia buena (≤ 34 ms): rojo de verdad', () => {
    expect(gpuVerdict('failed', 'passed', 34)).toBe('rojo');
    expect(gpuVerdict('failed', 'passed', 16.7)).toBe('rojo');
    expect(isRed('rojo')).toBe(true);
  });
  test('rojo sin cadencia medida (o sin llegar a correr): cuenta como rojo, no se tapa', () => {
    expect(gpuVerdict('failed', 'passed', NaN)).toBe('rojo sin cadencia');
    expect(gpuVerdict('skipped', 'passed', NaN)).toBe('rojo sin cadencia');
    expect(isRed('rojo sin cadencia')).toBe(true);
  });
});
