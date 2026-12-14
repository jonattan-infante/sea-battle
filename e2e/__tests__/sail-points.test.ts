// O-331, punto 5 (BACKLOG, «QA-130 (#169)», §2): la lista fija de puntos de agua de AC-206 (b) y (c) en móvil. Cada punto, desde
// cada uno de los 12 amarres de MAP_1_1 (el barco atracado como lo deja mooringSpot de world.ts: el centro a su margen de Q en el
// rumbo ψ y la proa hacia fuera), hace navegar a la Balandra al menos MIN_EDGES veces la distancia del centro al borde de la
// caja central, contada como en el spec: desde que se ha movido 1 m (sail espera a eso antes de markStart). Y llega a ellas
// antes del plazo de la espera de finish (10 s), sin contar el gesto. Simulación pura, con la vista de 390×844 de la entrada
import { CAMERA, computePpm0, frameRangeM } from '../../src/client/art';
import { MAP_1_1, MOORINGS_1_1, navClearance } from '../../src/game/constants';
import { addPlayer, createWorld, moveTo, step } from '../../src/game/world';
import { boxEdges, BoxView, MIN_EDGES, SAIL_POINTS } from '../sail-points';

const VIEW: BoxView = { ppm: computePpm0(390, 844, frameRangeM(0)), sinT: Math.sin(CAMERA.elevation), w: 390, h: 844 };
const DT = 1 / 20;
const SAIL_S = 30;
const FINISH_S = 10; // el plazo de las esperas de finish en camera-options.spec.ts

function sailFrom(mooring: number, [px, py]: readonly [number, number]) {
  const world = createWorld({ seed: 1, spawnNpcs: false, i2: true, map: MAP_1_1 });
  addPlayer(world, 'p', 'p');
  const ship = [...world.ships.values()].find((s) => s.kind === 'player')!;
  const m = MOORINGS_1_1[mooring];
  const psi = (m.psiDeg * Math.PI) / 180;
  const d = navClearance(ship.classId);
  ship.pos = { x: m.x + Math.sin(psi) * d, z: m.z + Math.cos(psi) * d };
  ship.heading = psi;
  const from = { ...ship.pos };
  // El punto del mundo bajo el dedo, con la cámara centrada en el barco: derecha = +x, abajo = +z (art.ts, CAMERA)
  expect(moveTo(world, 'p', { x: from.x + px / VIEW.ppm, z: from.z + py / (VIEW.ppm * VIEW.sinT) }).ok).toBe(true);
  let start: { x: number; z: number } | null = null;
  let startT = 0;
  let reachedS = Infinity;
  for (let t = DT; t <= SAIL_S; t += DT) {
    step(world, DT);
    if (!start && Math.hypot(ship.pos.x - from.x, ship.pos.z - from.z) > 1) [start, startT] = [{ ...ship.pos }, t];
    if (start && reachedS === Infinity && boxEdges(ship.pos.x - start.x, ship.pos.z - start.z, VIEW) >= MIN_EDGES) reachedS = t - startT;
  }
  const edges = start ? boxEdges(ship.pos.x - start.x, ship.pos.z - start.z, VIEW) : 0;
  return { edges, reachedS };
}

test('el 1.º punto es el de siempre, y no hay 2 iguales', () => {
  expect(SAIL_POINTS[0]).toEqual([-100, 120]);
  expect(new Set(SAIL_POINTS.map((p) => p.join(','))).size).toBe(SAIL_POINTS.length);
});

test(`cada punto, desde los 12 amarres, da ≥ ${MIN_EDGES} veces la distancia al borde de la caja central, en ≤ ${FINISH_S} s`, () => {
  const rows = SAIL_POINTS.map((p) => {
    const runs = MOORINGS_1_1.map((_, k) => sailFrom(k, p));
    return { p, minEdges: Math.min(...runs.map((r) => r.edges)), maxReachedS: Math.max(...runs.map((r) => r.reachedS)) };
  });
  console.log(rows.map((r) => `punto (${r.p.join(', ')}) px: ${r.minEdges.toFixed(2)} veces como mínimo, a ${r.maxReachedS.toFixed(2)} s como mucho`).join('\n'));
  // Los que no cumplen, con sus cifras: vacío
  expect(rows.filter((r) => !(r.minEdges >= MIN_EDGES && r.maxReachedS <= FINISH_S))).toEqual([]);
});
