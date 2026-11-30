// O-228 (QA-90), lámina B (D135): el escaparate sintético aplica la Pólvora y la Bala ligera al daño como el servidor
// (volleyDamage, src/game/stats.ts), para que la captura «B-polvora-3-impacto» enseñe el «más fuerte» de GDD §7b, punto 2
import { CANNON_LEVELS, GAME_MAP, NORMAL_AMMO } from '../../game/constants';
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

// O-275 (QA-100; BACKLOG, «Aceptación y triaje de QA-100»): la secuencia de la captura B (capture-pertrechos.spec.ts, test «A y
// B»: rasa, calibrada, ligera y Pólvora, 3 instantes cada una y una andanada nueva por instante, en un escaparate recién
// creado) con las semillas 1 a 1 000. El escaparate tira el instante n de cada munición con los mismos dados, así que la
// calibrada (0,9) nunca da menos impactos que la rasa (0,75) por construcción, no por la semilla. Con una sola secuencia del
// dado para todas las andanadas, 309 de las 1 000 semillas daban una calibrada con menos impactos en algún instante (QA-100)
describe('O-275: la captura B tira cada instante con los mismos dados para todas las municiones', () => {
  const TYPES = [
    ['rasa', undefined, false],
    ['calibrada', 'c', false],
    ['ligera', 'l', false],
    ['Pólvora', undefined, true]
  ] as const;

  // Los impactos de cada andanada, por munición, en el orden de la captura
  function captureB(seed: number): Record<string, number[]> {
    const src = new SyntheticSource({ ...showcaseScene({ powers: true }), seed }, GAME_MAP.islands);
    const hits: Record<string, number[]> = {};
    let current = '';
    src.onEvent((e) => {
      if (e.type === 'volley') hits[current].push(e.hits);
    });
    let now = performance.now();
    for (const [name, am, pf] of TYPES) {
      current = name;
      hits[name] = [];
      for (let instant = 0; instant < 3; instant++) {
        now += 1500; // la captura espera 1,5 s a que acabe lo de la anterior
        src.setVolley('me', am, pf);
        src.fire('me');
        now += 10;
        src.update(now);
        now += 900; // el impacto (95 m a 120 m/s)
        src.update(now);
      }
    }
    return hits;
  }

  test('con las semillas 1 a 1 000, la calibrada da ≥ impactos que la rasa en cada instante', () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 1000; seed++) {
      const b = captureB(seed);
      for (const [name] of TYPES) expect([seed, name, b[name].length]).toEqual([seed, name, 3]);
      if (b.calibrada.some((h, i) => h < b.rasa[i])) bad.push(`semilla ${seed}: rasa ${b.rasa.join(', ')} · calibrada ${b.calibrada.join(', ')}`);
    }
    expect({ semillas: bad.length, ejemplos: bad.slice(0, 3) }).toEqual({ semillas: 0, ejemplos: [] });
  });

  test('el instante n de cada munición usa los mismos dados: con la precisión de la rasa, la ligera y la Pólvora dan lo mismo que la rasa', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const b = captureB(seed);
      expect([seed, b.ligera, b['Pólvora']]).toEqual([seed, b.rasa, b.rasa]);
    }
  });
});
