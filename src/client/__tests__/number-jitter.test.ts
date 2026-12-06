// O-311 (aceptación de QA-109 y QA-110, punto 3): en las escenas sintéticas, el jitter horizontal del número de daño sale de
// un dado con la semilla de la escena, con los ±10 px de VFX-SPEC §9 (DAMAGE_TEXT.jitterPx), así que la captura B sale igual
// en cada corrida; en partida sigue siendo Math.random. El dado del número es otro que el de las andanadas: los impactos de la
// captura B, y con ellos sus cifras, no cambian. frameShip es el encuadre de la captura B en 390×844, que deja entero el
// número del pirata con el peor jitter
import { CANNON_LEVELS, GAME_MAP } from '../../game/constants';
import type { GameEvent } from '../../game/types';
import { computePpm0, DAMAGE_TEXT, frameRangeM, ZOOM } from '../art';
import { NUMBER_ROOM_PX, showcaseScene, SyntheticSource } from '../synthetic-scene';

type Impact = Extract<GameEvent, { type: 'impact' }>;

const showcase = (seed?: number) => {
  const spec = showcaseScene({ powers: true });
  return new SyntheticSource(seed === undefined ? spec : { ...spec, seed }, GAME_MAP.islands);
};
const draws = (src: SyntheticSource, n = 200) => Array.from({ length: n }, () => src.numberJitter());

// Las 12 andanadas de la captura B (e2e/capture-pertrechos.spec.ts), en su orden: cada munición en los 3 instantes. jitter:
// cuántos números saca el runtime entre andanada y andanada (1 por andanada, como en la captura)
function captureB(src: SyntheticSource, jitter: number): { hits: number; damage: number }[] {
  const impacts: Impact[] = [];
  src.onEvent((e) => {
    if (e.type === 'impact') impacts.push(e);
  });
  let t = performance.now();
  for (const [am, pf] of [[undefined, false], ['c', false], ['l', false], [undefined, true]] as const) {
    for (let k = 0; k < 3; k++) {
      src.setVolley('me', am, pf);
      src.fire('me', k);
      src.update((t += 10));
      src.update((t += 5000)); // el impacto llega tras el vuelo (< 1 s)
      draws(src, jitter);
    }
  }
  return impacts.map((i) => ({ hits: i.hits, damage: i.damage }));
}

describe('O-311: el jitter del número en las escenas sintéticas', () => {
  test('2 escenas con la misma semilla dan el mismo jitter, siempre dentro de ±10 px', () => {
    expect(DAMAGE_TEXT.jitterPx).toBe(10); // VFX-SPEC §9
    const a = draws(showcase());
    const b = draws(showcase());
    expect(a).toEqual(b);
    for (const j of a) expect(Math.abs(j)).toBeLessThanOrEqual(DAMAGE_TEXT.jitterPx);
    // Un dado que cubre el rango, no una constante
    expect(Math.min(...a)).toBeLessThan(-DAMAGE_TEXT.jitterPx / 2);
    expect(Math.max(...a)).toBeGreaterThan(DAMAGE_TEXT.jitterPx / 2);
  });

  test('otra semilla da otro jitter', () => {
    expect(draws(showcase(4))).not.toEqual(draws(showcase()));
  });

  test('el número tira de su propio dado: los impactos de la captura B no cambian', () => {
    const plain = captureB(showcase(), 0);
    expect(plain).toHaveLength(12);
    expect(captureB(showcase(), 1)).toEqual(plain);
    expect(captureB(showcase(), 7)).toEqual(plain);
  });
});

describe('O-311: el encuadre de la captura B (frameShip)', () => {
  // El ppm al que llega la cámara del escaparate (GameRuntime.targetPpm, con el nivel de zoom por defecto y los cañones de
  // nivel 3 de la captura)
  const ppmFor = (w: number, h: number) => computePpm0(w, h, frameRangeM(CANNON_LEVELS[2].range)) / ZOOM.levels[1];
  const fromRight = (src: SyntheticSource, id: string, w: number, ppm: number) => w - (w / 2 + (src.getShip(id)!.x - src.focus.x) * ppm);

  test('en 390×844 corre el foco lo justo para dejar al pirata a NUMBER_ROOM_PX del borde derecho', () => {
    const [w, ppm] = [390, ppmFor(390, 844)];
    const src = showcase();
    const z = src.focus.z;
    // Sin el encuadre, el pirata queda a menos: es el corte de QA-110 §8
    expect(fromRight(src, 'pirate', w, ppm)).toBeLessThan(NUMBER_ROOM_PX);
    src.frameShip('pirate', { w, ppm });
    expect(fromRight(src, 'pirate', w, ppm)).toBeCloseTo(NUMBER_ROOM_PX, 6);
    expect(src.focus.z).toBe(z);
  });

  test('en 1440×900 no cambia el foco', () => {
    const src = showcase();
    const before = { ...src.focus };
    src.frameShip('pirate', { w: 1440, ppm: ppmFor(1440, 900) });
    expect(src.focus).toEqual(before);
  });

  test('el margen cubre la mitad del número más ancho de la captura, el peor jitter y 8 px', () => {
    // El de la Pólvora, con el barril, mide 74 px CSS en escritorio (QA-110, number-edge.txt)
    expect(NUMBER_ROOM_PX).toBeGreaterThanOrEqual(74 / 2 + DAMAGE_TEXT.jitterPx + 8);
  });
});
