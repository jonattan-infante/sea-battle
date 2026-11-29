// O-228 (QA-90), lámina B (D135): el escaparate sintético aplica la Pólvora y la Bala ligera al daño como el servidor
// (volleyDamage, src/game/stats.ts), para que la captura «B-polvora-3-impacto» enseñe el «más fuerte» de GDD §7b, punto 2
import { CANNON_LEVELS, GAME_MAP, NORMAL_AMMO } from '../../game/constants';
import { volleyDamage } from '../../game/stats';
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
