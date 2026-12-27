// AC-287 (b) y O-177 (QA-84): la curva de AC-60, fijada al tick con los valores de `ea19143` (la 1.3.0 con los documentos de
// E21, antes de cualquier código de E21). El test de AC-164 compara el bot extendido con el bot del mismo árbol, así que no ve
// si un cambio mueve la curva (QA-84 lo demostró con la recompensa de la Cañonera ×2: la Fragata baja de 60,9 a 53,2 min y
// AC-164 sigue en verde). Este sí: el bot de AC-60 no usa pertrechos, así que E21 no puede mover ni un tick.
// Los valores salen de `simulateShipFirst` en `ea19143` (economy-bot.ts no cambia entre `ea19143` y `4b6ed5d`, que solo
// añade `line`). Si un cambio de balance los mueve a propósito, se actualizan aquí con la decisión de producto que lo pide
import { GALLEON_PERIOD, MAP_1_1, TICK_RATE } from '../constants';
import { OUTSIDE_PAUSES, simulateShipFirst, tOutside } from './economy-bot';
import { median } from './helpers';
import { T_FUERA } from './t-fuera';

const SEEDS = [1, 2, 3, 4, 5];
// [500 de oro, Bergantín, Fragata con sus 6 mejoras] en ticks, por semilla
// El mapa de producción (AC-210) con el I2, el de QA-80: Fragata con sus 6 mejoras en 64,2 / 67,1 / 60,9 / 55,8 / 57,1 min
// (mediana 60,9). El mapa 1.0 lo cubre AC-60 en economy.test.ts con sus bandas, y los hitos del Navío, AC-164 en test:map11,
// fijados también desde ea19143 (~39 s en Jest: el bot simula hasta la Fragata)
const PINNED: [string, boolean, typeof MAP_1_1, number[][]][] = [
  ['mapa 1.1, I2 encendido', true, MAP_1_1, [[9537, 24950, 77050], [2737, 15510, 80470], [4401, 18620, 73060], [3004, 13400, 66970], [5031, 15750, 68480]]]
];

const tick = (t: number) => (t === Infinity ? Infinity : Math.round(t * TICK_RATE));

test.each(PINNED)('AC-287 (b): %s, semillas 1–5: 500 de oro, Bergantín y Fragata con sus 6 mejoras al mismo tick que en ea19143', (_label, i2, map, pinned) => {
  const runs = SEEDS.map((seed) => simulateShipFirst(seed, i2, map));
  const got = runs.map((r) => [tick(r.t500), tick(r.tBrig), tick(r.tAll)]);
  console.log(`AC-287 (b) ${_label}: Fragata con sus 6 en ${got.map((g) => (g[2] / TICK_RATE / 60).toFixed(1)).join(' / ')} min`);
  expect(got).toEqual(pinned);
  // AC-287 (a): T_fuera por clase y semilla, con la pausa de UNDER_FIRE_WINDOW; ninguna mediana baja de la constante del
  // sumidero, y ningún tramo de combate cruza un cambio de barco (el puerto está cerrado bajo fuego). Pausas de 8 y 20 s, al log
  const classes = ['sloop', 'brig', 'frigate'] as const;
  for (const pause of OUTSIDE_PAUSES) {
    const medians = classes.map((k) => median(runs.map((r) => tOutside(r.outside, k, pause))));
    console.log(`AC-287 (a) T_fuera con pausa de ${pause} s: ${classes.map((k, i) => `${k} ${runs.map((r) => tOutside(r.outside, k, pause).toFixed(2)).join(' / ')} (mediana ${medians[i].toFixed(3)})`).join(' · ')} → menor ${Math.min(...medians).toFixed(3)} s (constante ${T_FUERA} s)`);
    if (pause === OUTSIDE_PAUSES[0]) expect(medians.filter((m) => m < T_FUERA)).toEqual([]);
  }
  expect(runs.map((r) => r.outside.crossings[OUTSIDE_PAUSES[0]])).toEqual(runs.map(() => 0));
});

// AC-168 (b): el Galeón del tesoro (1.6) no mueve la curva. Encendido como en el servidor, el bot da los mismos ticks de arriba
// con las semillas 1 y 2: tiene su propio azar (AC-306 a), así que ni aparecer ni navegar cambian una tirada del mundo
test('AC-168 (b): con el Galeón encendido, las semillas 1 y 2 dan los mismos ticks, con ≥ 3 Galeones por corrida y sin una andanada entre él y el bot', () => {
  const [, i2, map, pinned] = PINNED[0];
  const runs = [1, 2].map((seed) => simulateShipFirst(seed, i2, map, { galleon: GALLEON_PERIOD }));
  const got = runs.map((r) => [tick(r.t500), tick(r.tBrig), tick(r.tAll)]);
  console.log(`AC-168 (b): Galeones que salieron, ${runs.map((r, i) => `semilla ${i + 1}: ${r.galleons} en ${(r.tAll / 60).toFixed(1)} min`).join(' · ')}`);
  expect(got).toEqual(pinned.slice(0, 2));
  expect(Math.min(...runs.map((r) => r.galleons))).toBeGreaterThanOrEqual(3);
  expect(runs.map((r) => r.galleonVolleys)).toEqual([0, 0]);
});
