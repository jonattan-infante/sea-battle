// AC-299 (a) y (b): la ganancia de cada sonido y quién se queda sin sitio con más de 12 a la vez (GDD §18, «Mezcla»)
import { SOUND_KINDS, SoundKind } from '../cues';
import { cueGain, isLate, MAX_VOICES, planVoices, VoicePool, Voice } from '../mix';
import { SAMPLE_RATE, synthesize } from '../synth';
import { fleetCombat } from './fleet';

const SECONDS = Object.fromEntries(SOUND_KINDS.map((k) => [k, synthesize(k).length / SAMPLE_RATE])) as Record<SoundKind, number>;

describe('AC-299 (a): ganancia por distancia al centro de la vista', () => {
  test.each([0, 60, 130, 200, 5000])('propio, a %i m: 1', (d) => expect(cueGain(true, d)).toBe(1));
  test.each([
    [0, 0.6],
    [60, 0.6],
    [95, 0.45],
    [130, 0.3],
    [165, 0.15],
    [199.9, 0.0004],
    [200, 0],
    [360, 0]
  ])('ajeno, a %f m: %f', (d, gain) => expect(Math.abs(cueGain(false, d) - gain)).toBeLessThanOrEqual(0.01));
  test('ajeno, a 200 m o más: 0 exacto, no se crea', () => {
    for (const d of [200, 200.01, 300, Infinity]) expect(cueGain(false, d)).toBe(0);
    expect(cueGain(false, 199.99)).toBeGreaterThan(0);
  });
});

describe('AC-302: sucesos atrasados', () => {
  test('hasta 0,5 s suena; más, no', () => {
    expect([0, 0.2, 0.5].map(isLate)).toEqual([false, false, false]);
    expect([0.51, 1, 20].map(isLate)).toEqual([true, true, true]);
  });
});

describe('AC-299 (b): como mucho 12 a la vez', () => {
  const voice = (own: boolean, gain: number, kind: SoundKind = 'cannon'): Voice => ({ kind, own, gain });
  const full = (voices: Voice[]) => {
    const out: Voice[] = [];
    const pool = new VoicePool<Voice>((v) => out.push(v));
    for (const v of voices) expect(pool.add(v)).toBe(true);
    expect(pool.size).toBe(MAX_VOICES);
    return { pool, out };
  };
  const twelve = (make: (i: number) => Voice) => Array.from({ length: 12 }, (_, i) => make(i));

  test('el tope son 12', () => expect(MAX_VOICES).toBe(12));

  test('uno propio quita el sitio al ajeno más flojo', () => {
    const voices = twelve((i) => voice(i % 2 === 0, i % 2 === 0 ? 1 : 0.6 - i * 0.04)); // el 11.º, el más flojo
    const { pool, out } = full(voices);
    expect(pool.add(voice(true, 1))).toBe(true);
    expect(out).toEqual([voices[11]]);
    expect(pool.size).toBe(12);
  });

  test('uno ajeno entra solo si suena más que el más flojo de los ajenos', () => {
    const voices = twelve((i) => voice(false, 0.2 + i * 0.01));
    const { pool, out } = full(voices);
    expect(pool.add(voice(false, 0.1))).toBe(false);
    expect(pool.add(voice(false, 0.2))).toBe(false); // igual de flojo: no suena más
    expect(out).toEqual([]);
    expect(pool.add(voice(false, 0.25))).toBe(true);
    expect(out).toEqual([voices[0]]);
  });

  test('con 12 propios, uno ajeno no entra, y uno propio hace caer al más antiguo', () => {
    const voices = twelve(() => voice(true, 1));
    const { pool, out } = full(voices);
    expect(pool.add(voice(false, 0.6))).toBe(false);
    expect(out).toEqual([]);
    expect(pool.add(voice(true, 1))).toBe(true);
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(voices[0]);
  });

  test('nunca cae tu hundimiento: con él el más antiguo, cae el siguiente', () => {
    const voices = twelve((i) => voice(true, 1, i === 0 ? 'sink' : 'cannon'));
    const { pool, out } = full(voices);
    pool.add(voice(true, 1));
    expect(out[0]).toBe(voices[1]);
  });

  test('uno que acaba deja su sitio, y soltarlo 2 veces no hace nada', () => {
    const voices = twelve(() => voice(false, 0.6));
    const { pool, out } = full(voices);
    pool.release(voices[3]);
    pool.release(voices[3]);
    expect(pool.size).toBe(11);
    expect(pool.add(voice(false, 0.01))).toBe(true);
    expect(out).toEqual([]);
  });

  test.each([
    ['todos a la vez', false],
    ['repartidos, como en una partida', true]
  ])('20 jugadores y 13 NPC a ≤ 200 m durante 30 s, %s: nunca más de 12, los propios no pierden su sitio y caen los más flojos', (name, spread) => {
    const { cues, center, volleys, ships, farthest } = fleetCombat(30, { spread });
    expect(ships).toBe(33);
    expect(farthest).toBeLessThanOrEqual(200);
    const heard = planVoices(cues.map((c) => ({ kind: c.kind, own: c.own, t: c.t, d: Math.hypot(c.x - center.x, c.z - center.z) })), SECONDS);
    const own = heard.filter((v) => v.own);
    const dropped = heard.filter((v) => v.end === v.start);
    const cut = heard.filter((v) => v.cut && v.end > v.start);
    // Cuántos suenan en cada instante, cada 10 ms
    const busy = Array.from({ length: 3000 }, (_, i) => heard.filter((v) => v.start <= i / 100 && v.end > i / 100).length);
    const max = Math.max(...busy);
    for (const v of heard) {
      if (v.end === v.start) continue;
      expect(heard.filter((o) => o.start <= v.start && o.end > v.start).length).toBeLessThanOrEqual(MAX_VOICES);
      // Quien pierde su sitio es el más flojo de los ajenos que suenan en ese instante
      if (v.cut) {
        const rivals = heard.filter((o) => o !== v && !o.own && o.start < v.end && o.end > v.end);
        for (const r of rivals) expect(v.gain).toBeLessThanOrEqual(r.gain);
      }
    }
    // Uno ajeno que no entra es tan flojo o más que todos los ajenos que sonaban
    for (const v of dropped) {
      const rivals = heard.filter((o) => o !== v && !o.own && o.start < v.start && o.end > v.start);
      for (const r of rivals) expect(v.gain).toBeLessThanOrEqual(r.gain);
    }
    const full = busy.filter((n) => n === MAX_VOICES).length / busy.length;
    const silent = busy.filter((n) => n === 0).length / busy.length;
    const shots = cues.filter((c) => c.kind === 'cannon').map((c) => c.t);
    const pause = Math.max(...shots.slice(1).map((t, i) => t - shots[i]));
    console.log(
      `AC-299 (b), ${name}: ${volleys} andanadas en 30 s (${(volleys / 30).toFixed(1)}/s; la pausa más larga, ${pause.toFixed(2)} s), ${cues.length} sonidos pedidos, ${own.length} propios; máximo ${max} a la vez, ` +
        `${(busy.reduce((a, b) => a + b, 0) / busy.length).toFixed(1)} de media, los 12 ocupados el ${(100 * full).toFixed(0)} % del tiempo y silencio el ${(100 * silent).toFixed(0)} %; ajenos sin sitio ${dropped.length}, ajenos cortados ${cut.length}, propios cortados o sin sitio ${own.filter((v) => v.cut || v.end === v.start).length}`
    );
    expect(volleys / 30).toBeGreaterThan(8); // el caso de GDD §18: unas 9,5 por segundo
    expect(own.length).toBeGreaterThan(10);
    expect(dropped.length + cut.length).toBeGreaterThan(0); // el tope actúa: si no, este caso no probaría nada
    expect(max).toBe(MAX_VOICES);
    expect(own.filter((v) => v.cut || v.end === v.start)).toEqual([]);
    // Repartido, es un combate continuo: ni salvas juntas ni silencios. Es el que se graba en sonidos.wav
    if (spread) expect(silent).toBeLessThan(0.01);
    else expect(silent).toBeGreaterThan(0.2);
  });
});
