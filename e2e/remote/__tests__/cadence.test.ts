// AC-235 (e) en macOS: la ventana de la cadencia (de firstFrameAt a shownAt) y el texto que relanza el job
import fs from 'fs';
import path from 'path';
import { CADENCE_MAX_MS, CADENCE_NOT_VERIFIED, entryFrameGaps } from '../cadence';

test('los ms entre frames de firstFrameAt a shownAt, sin los de antes ni los de después', () => {
  const frames = [0, 50, 100, 116.7, 133.4, 150, 250, 400];
  expect(entryFrameGaps(frames, 100, 150)).toEqual([16.7, 16.7, 16.6]);
});

test('con menos de 2 frames en la entrada, los 10 primeros desde firstFrameAt', () => {
  const frames = Array.from({ length: 30 }, (_, i) => 1000 + i * 20);
  expect(entryFrameGaps(frames, 1000, 1005)).toEqual(Array(9).fill(20));
  expect(entryFrameGaps([], 0, 100)).toEqual([]);
});

test('la vara es la de O-157 (34 ms, menos de 30 fps) y el job busca el mismo texto para relanzar', () => {
  expect(CADENCE_MAX_MS).toBe(34);
  const ci = fs.readFileSync(path.join(__dirname, '..', '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  expect(ci).toContain(`grep -q '${CADENCE_NOT_VERIFIED}'`);
});
