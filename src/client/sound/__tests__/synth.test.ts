// AC-304: los 5 sonidos se sintetizan y cumplen la tabla de GDD §18 (duración, centro del espectro y pico). AC-303 (c): lo que
// ocupan. Que suenen a lo que dicen no lo mide ningún test
import { execFileSync } from 'child_process';
import path from 'path';
import { SOUND_KINDS, SoundKind } from '../cues';
import { SAMPLE_RATE, synthesize } from '../synth';
import { loudestHz, measure } from './spectrum';

// GDD §18, «Qué suena»: [duración en s] y [centro del espectro en Hz]
const TABLE: Record<SoundKind, { seconds: [number, number]; centroid: [number, number] }> = {
  cannon: { seconds: [0.8, 1.2], centroid: [250, 900] },
  hit: { seconds: [0.3, 0.6], centroid: [1000, 2500] },
  splash: { seconds: [0.4, 0.8], centroid: [3000, Infinity] },
  sink: { seconds: [2, 3], centroid: [200, 900] },
  coin: { seconds: [0.2, 0.5], centroid: [1000, 2500] }
};
const within = (v: number, [a, b]: [number, number]) => v >= a && v <= b;

describe('AC-304: los 5 sonidos', () => {
  const made = Object.fromEntries(SOUND_KINDS.map((k) => [k, synthesize(k)])) as Record<SoundKind, Float32Array>;

  test.each([...SOUND_KINDS])('%s: duración, centro del espectro y pico', (kind) => {
    const m = measure(made[kind], SAMPLE_RATE);
    console.log(`AC-304 ${kind}: ${JSON.stringify(m)}`);
    const { seconds, centroid } = TABLE[kind];
    expect(within(m.seconds, seconds)).toBe(true);
    expect(within(m.audible, seconds)).toBe(true); // lo que se oye también: no se cumple con silencio al final
    expect(within(m.centroidEnergy, centroid)).toBe(true);
    expect(within(m.centroidAmplitude, centroid)).toBe(true);
    expect(m.peak).toBeLessThanOrEqual(0.9);
    expect(m.peak).toBeGreaterThan(0.3);
    expect(made[kind].every(Number.isFinite)).toBe(true);
    // Empieza y acaba en 0: sin chasquido
    expect(Math.abs(made[kind][0])).toBeLessThan(0.02);
    expect(Math.abs(made[kind][made[kind].length - 1])).toBeLessThan(0.001);
  });

  test('el cañonazo lleva ≥ 20 % de la energía por encima de 400 Hz, para el altavoz de un móvil', () => {
    expect(measure(made.cannon, SAMPLE_RATE).above400).toBeGreaterThanOrEqual(0.2);
  });

  test('el botín son 2 notas, la 2.ª más aguda', () => {
    const cut = Math.round(0.08 * SAMPLE_RATE);
    const first = loudestHz(made.coin.slice(0, cut), SAMPLE_RATE);
    const second = loudestHz(made.coin.slice(cut), SAMPLE_RATE);
    console.log(`AC-304 botín: ${first.toFixed(0)} Hz y ${second.toFixed(0)} Hz`);
    expect(second).toBeGreaterThan(first * 1.1);
  });

  test('cada uno sale siempre igual: la única variación es el ±5 % de tono al lanzarlo', () => {
    for (const k of SOUND_KINDS) expect(synthesize(k)).toEqual(made[k]);
  });

  test('AC-303 (c): los 5 ocupan ≤ 1,5 MB', () => {
    const bytes = SOUND_KINDS.reduce((n, k) => n + made[k].byteLength, 0);
    console.log(`AC-303 (c): ${bytes} B`);
    expect(SOUND_KINDS).toHaveLength(5);
    expect(bytes).toBeLessThanOrEqual(1.5e6);
  });

  test('el repo no tiene ningún archivo de audio', () => {
    const files = execFileSync('git', ['ls-files'], { cwd: path.join(__dirname, '../../../..'), encoding: 'utf8', maxBuffer: 1e8 }).split('\n');
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => /\.(mp3|ogg|wav|m4a|webm)$/i.test(f))).toEqual([]);
  });
});
