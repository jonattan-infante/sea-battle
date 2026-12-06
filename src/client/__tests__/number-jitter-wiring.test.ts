/** @jest-environment jsdom */
// O-314 (QA-119): el camino del número pintado, FloatingTextLayer.spawn → GameRuntime.numberJitter → la fuente. En una escena
// sintética, el jitter del número en pantalla sale del dado de la escena (O-311), sin pasar por Math.random; en partida (una
// fuente sin numberJitter), de Math.random, con los ±10 px de VFX-SPEC §9 y 1 tirada por número. El dado y el encuadre de la
// captura B los cubre number-jitter.test.ts
import { GAME_MAP } from '../../game/constants';
import { DAMAGE_TEXT } from '../art';
import { GameClient } from '../game-client';
import { FloatingTextLayer, OverlayHost, ScreenPoint } from '../overlays';
import { GameRuntime, RenderSource } from '../runtime';
import { showcaseScene, SyntheticSource } from '../synthetic-scene';

const SX = 100; // la x en pantalla del punto del mundo donde nace cada número
const N = 12; // los de la captura B: 4 municiones × 3 instantes

const scene = () => new SyntheticSource(showcaseScene({ powers: true }), GAME_MAP.islands);
// La fuente de una partida, sin conectar: lo que se usa de ella aquí es que no tiene numberJitter
const match = () => Object.create(GameClient.prototype) as RenderSource;

// La x en pantalla de N números seguidos, pintados por la capa con el numberJitter del runtime sobre esa fuente
function paintedX(src: RenderSource): number[] {
  const host = {
    mobile: false,
    numberJitter: () => GameRuntime.prototype.numberJitter.call({ src } as unknown as GameRuntime),
    projectInto: (_x: number, _y: number, _z: number, out: ScreenPoint) => Object.assign(out, { sx: SX, sy: 50 })
  } as unknown as OverlayHost;
  const box = document.createElement('div');
  const layer = new FloatingTextLayer(box, host);
  for (let i = 0; i < N; i++) layer.spawn('dealt', `−${i}`, 0, 0, 0, `k${i}`, 1000 + i);
  return [...box.querySelectorAll<HTMLElement>('[data-float]')].slice(0, N).map((e) => Number(/^translate3d\((-?\d+)px/.exec(e.style.transform)?.[1]));
}

describe('O-314: el jitter del número pintado', () => {
  afterEach(() => jest.restoreAllMocks());

  test('escena sintética: 2 escenas con la misma semilla ponen los números en la misma x, la de su dado y sin Math.random', () => {
    const random = jest.spyOn(Math, 'random');
    const a = paintedX(scene());
    const b = paintedX(scene());
    expect(random).not.toHaveBeenCalled();
    expect(b).toEqual(a);
    const dice = scene();
    expect(a).toEqual(Array.from({ length: N }, () => Math.round(SX + dice.numberJitter())));
    expect(new Set(a).size).toBeGreaterThan(1); // se mueven: no es una x fija
  });

  test('partida: cada número tira una vez de Math.random, en ±10 px', () => {
    const rolls = Array.from({ length: N }, (_, i) => i / (N - 1)); // de 0 a 1: los 2 extremos del rango
    const random = jest.spyOn(Math, 'random');
    for (const r of rolls) random.mockReturnValueOnce(r);
    const xs = paintedX(match());
    expect(random).toHaveBeenCalledTimes(N);
    expect(xs).toEqual(rolls.map((r) => Math.round(SX + (r * 2 - 1) * DAMAGE_TEXT.jitterPx)));
    expect([xs[0], xs[N - 1]]).toEqual([SX - 10, SX + 10]);
  });
});
