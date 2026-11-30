// O-228 (QA-90), lámina B (D135): el escaparate sintético aplica la Pólvora y la Bala ligera al daño como el servidor
// (volleyDamage, src/game/stats.ts), para que la captura «B-polvora-3-impacto» enseñe el «más fuerte» de GDD §7b, punto 2
import { ACCURACY_CAP, CANNON_LEVELS, GAME_MAP, NORMAL_AMMO } from '../../game/constants';
import { volleyAccuracy, volleyDamage } from '../../game/stats';
import type { GameEvent } from '../../game/types';
import { showcaseScene, SyntheticSource } from '../synthetic-scene';

type Impact = Extract<GameEvent, { type: 'impact' }>;

function impactOf(am: 'c' | 'l' | undefined, pf: boolean): Impact {
  const src = new SyntheticSource(showcaseScene({ powers: true }), GAME_MAP.islands);
  const events: GameEvent[] = [];
  src.onEvent((e) => events.push(e));
  const t0 = performance.now();
  src.setVolley('me', am, pf);
  src.fire('me');
  src.update(t0 + 10);
  src.update(t0 + 5000); // el impacto llega tras el vuelo (< 1 s)
  const impact = events.find((e): e is Impact => e.type === 'impact');
  expect(impact).toBeDefined();
  expect(impact!.hits).toBeGreaterThan(0);
  return impact!;
}

describe('O-228: el daño de las andanadas del escaparate (lámina B)', () => {
  // La Fragata del escaparate dispara con los cañones de nivel 3 (48 por bala)
  const base = CANNON_LEVELS[CANNON_LEVELS.length - 1].damage;

  test.each([
    ['la rasa', undefined, false, NORMAL_AMMO],
    ['la calibrada', 'c', false, 'calibrated'],
    ['la ligera', 'l', false, 'light'],
    ['la Pólvora', undefined, true, NORMAL_AMMO]
  ] as const)('%s: cada bala hace el daño de volleyDamage', (_name, am, pf, ammo) => {
    const impact = impactOf(am, pf);
    expect(impact.damage / impact.hits).toBe(volleyDamage(base, ammo, pf));
  });

  test('con la Pólvora, 60 por bala (48 × 1,25), y con la ligera, 38 (48 × 0,8)', () => {
    expect(impactOf(undefined, true).damage / impactOf(undefined, true).hits).toBe(60);
    const light = impactOf('l', false);
    expect(light.damage / light.hits).toBe(38);
  });
});

// O-260 (QA-95), lámina B: los impactos del escaparate salen de la precisión de la munición, como el servidor
// (volleyAccuracy, src/game/stats.ts): la calibrada suma CALIBRATED_ACCURACY_BONUS (tope ACCURACY_CAP). Antes, el dado usaba
// la precisión del duelo con cualquier munición, y la captura B enseñaba la calibrada con menos impactos que la rasa
describe('O-260: la precisión de las andanadas del escaparate', () => {
  function hitsOf(am: 'c' | 'l' | undefined, seed: number, roll?: number): number {
    const src = new SyntheticSource({ ...showcaseScene({ powers: true }), seed }, GAME_MAP.islands);
    if (roll !== undefined) (src as unknown as { rng: () => number }).rng = () => roll;
    const events: GameEvent[] = [];
    src.onEvent((e) => events.push(e));
    const t0 = performance.now();
    src.setVolley('me', am, false);
    src.fire('me');
    src.update(t0 + 10);
    const volley = events.find((e): e is Extract<GameEvent, { type: 'volley' }> => e.type === 'volley');
    expect(volley).toBeDefined();
    return volley!.hits;
  }

  test('con el dado en 0,8, entre la precisión del duelo (0,75) y la de la calibrada (0,9): 0 impactos con la rasa y la ligera, y los 8 con la calibrada', () => {
    const duel = showcaseScene({ powers: true }).duels.find((d) => d.shooter === 'me')!;
    expect(volleyAccuracy(duel.accuracy, NORMAL_AMMO)).toBeLessThan(0.8);
    expect(volleyAccuracy(duel.accuracy, 'calibrated')).toBeGreaterThan(0.8);
    expect([hitsOf(undefined, 11, 0.8), hitsOf('l', 11, 0.8), hitsOf('c', 11, 0.8)]).toEqual([0, 0, 8]);
  });

  test('con la misma semilla, la calibrada nunca enseña menos impactos que la rasa (40 semillas)', () => {
    for (let seed = 1; seed <= 40; seed++) expect([seed, hitsOf('c', seed) >= hitsOf(undefined, seed)]).toEqual([seed, true]);
  });
});

// O-275 (QA-100), opción (b) de producto: el escaparate tira cada instante con los mismos dados para todas las municiones,
// así que «la calibrada nunca enseña menos impactos que la rasa» se cumple por construcción y no por la semilla. Antes, la
// captura B tiraba la rasa con las andanadas 1 a 3 del dado de la escena y la calibrada con las 4 a 6: con la semilla 11
// cumplía, pero 309 de 1 000 semillas daban una calibrada con menos impactos en algún instante
describe('O-275: los mismos dados en cada instante de la captura B', () => {
  type Volley = Extract<GameEvent, { type: 'volley' }>;
  type Shot = readonly [name: string, am: 'c' | 'l' | undefined, pf: boolean];
  const CAPTURE_B: readonly Shot[] = [
    ['rasa', undefined, false],
    ['calibrada', 'c', false],
    ['ligera', 'l', false],
    ['polvora', undefined, true]
  ];
  const INSTANTS = [60, 400, 820]; // ms tras el disparo: 1-fogonazo, 2-vuelo y 3-impacto (capture-pertrechos.spec.ts)

  // La secuencia de la captura B: cada munición, en su orden, con 1 andanada forzada por instante y su índice. `before`
  // fuerza antes andanadas sin índice, que tiran con el dado de la escena. Da los impactos por munición e instante
  function capture(seed: number, shots: readonly Shot[], instants = INSTANTS, before = 0): Record<string, number[]> {
    const src = new SyntheticSource({ ...showcaseScene({ powers: true }), seed }, GAME_MAP.islands);
    const volleys: Volley[] = [];
    src.onEvent((e) => {
      if (e.type === 'volley') volleys.push(e);
    });
    let now = performance.now();
    const shoot = (instant?: number): number => {
      const n = volleys.length;
      now += 1500; // que acabe lo de la anterior
      src.update(now);
      src.fire('me', instant);
      now += INSTANTS[0];
      src.update(now);
      expect(volleys.length).toBe(n + 1);
      return volleys[n].hits;
    };
    for (let i = 0; i < before; i++) shoot();
    const out: Record<string, number[]> = {};
    for (const [name, am, pf] of shots) {
      src.setVolley('me', am, pf);
      out[name] = instants.map((_ms, i) => shoot(i));
    }
    return out;
  }

  // Las semillas en las que la calibrada da menos impactos que la rasa en algún instante, con las 3 primeras de ejemplo
  function calibratedBelowNormal(shots: readonly Shot[], instants = INSTANTS, before = 0) {
    const bad: string[] = [];
    for (let seed = 1; seed <= 1000; seed++) {
      const r = capture(seed, shots, instants, before);
      if (r.calibrada.some((hits, i) => hits < r.rasa[i])) bad.push(`semilla ${seed}: rasa ${r.rasa.join(', ')} · calibrada ${r.calibrada.join(', ')}`);
    }
    return { semillas: bad.length, ejemplos: bad.slice(0, 3) };
  }

  test('con la secuencia de la captura B y las semillas 1 a 1 000, la calibrada da ≥ impactos que la rasa en cada instante', () => {
    expect(calibratedBelowNormal(CAPTURE_B)).toEqual({ semillas: 0, ejemplos: [] });
  });

  // La ligera y la Pólvora tiran con la precisión de la rasa (volleyAccuracy): con los mismos dados, los mismos impactos
  test('en cada instante, la ligera y la Pólvora dan los mismos impactos que la rasa (semillas 1 a 1 000)', () => {
    const differ: number[] = [];
    for (let seed = 1; seed <= 1000; seed++) {
      const r = capture(seed, CAPTURE_B);
      if (r.ligera.join() !== r.rasa.join() || r.polvora.join() !== r.rasa.join()) differ.push(seed);
    }
    expect(differ).toEqual([]);
  });

  // Por construcción: vale también con otro orden de municiones, con un 4.º instante y con andanadas sin índice antes
  test('también con la calibrada antes que la rasa, un 4.º instante y 2 andanadas sin índice antes (semillas 1 a 1 000)', () => {
    const reordered = [CAPTURE_B[1], CAPTURE_B[3], CAPTURE_B[0], CAPTURE_B[2]];
    expect(calibratedBelowNormal(reordered, [...INSTANTS, 1200], 2)).toEqual({ semillas: 0, ejemplos: [] });
  });

  // Aceptación de QA-103: la semilla del escaparate enseña la ventaja de la calibrada, como la lámina B (9 frente a 7). En
  // «3-impacto», la calibrada da más impactos que la rasa (con la 11 daban 8 las 2), y la rasa acierta alguna en cada
  // instante, para que la ligera (38 por bala) y la Pólvora (60) se distingan de ella (48) por el daño. Las cifras son las que
  // QA coteja en las capturas de la regresión
  test('la semilla del escaparate (3): la calibrada da más impactos que la rasa en «3-impacto» y ≥ en los otros 2', () => {
    const scene = showcaseScene({ powers: true });
    expect(scene.seed).toBe(3);
    // La garantía de O-275 vale con una precisión base ≤ ACCURACY_CAP: con una mayor, la calibrada daría menos que la rasa
    for (const d of scene.duels) expect(d.accuracy).toBeLessThanOrEqual(ACCURACY_CAP);
    const r = capture(scene.seed, CAPTURE_B);
    expect(r).toEqual({ rasa: [7, 6, 7], calibrada: [8, 8, 8], ligera: [7, 6, 7], polvora: [7, 6, 7] });
    expect(r.calibrada[2]).toBeGreaterThan(r.rasa[2]);
    r.calibrada.forEach((hits, i) => expect(hits).toBeGreaterThanOrEqual(r.rasa[i]));
    r.rasa.forEach((hits) => expect(hits).toBeGreaterThan(0));
  });
});
