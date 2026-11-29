// AC-164 (1.3; AC-232 b): el bot de AC-60 que, al tener la Fragata con sus 6 mejoras, compra el Navío en cuanto tiene el
// nivel 9 y 12 000 de oro, y después sus 6 mejoras, lo más barato primero (economy-bot.ts, con `line`). Mapa 1.1 y el I2,
// los de por defecto (AC-210), y las semillas 1–5, como AC-60. Va en `npm run test:map11` porque pasa de 60 s (AC-232 b).
// Es la guarda de AC-232 (c): ningún PR que toque las cifras de barcos o cañones, el combate o la economía se fusiona sin
// este test y el de AC-163 (ships-1-1-duels.test.ts) en verde
import { MAP_1_1 } from '../constants';
import { OUTSIDE_PAUSES, simulateShipFirst, tOutside } from '../__tests__/economy-bot'; import { T_FUERA } from '../__tests__/t-fuera';
import { median } from '../__tests__/helpers';

const SEEDS = [1, 2, 3, 4, 5];
const min = (v: number) => (v === Infinity ? '∞' : (v / 60).toFixed(1));

test('AC-164: con el bot de AC-60 que sigue hasta el Navío, la mediana de las semillas 1–5 compra el Navío en 75–110 min y lo tiene con sus 6 mejoras en ≤ 140 min, y la columna de la Fragata es la de AC-60, semilla a semilla', () => {
  const ac60 = SEEDS.map((seed) => simulateShipFirst(seed, true, MAP_1_1));
  const runs = SEEDS.map((seed) => simulateShipFirst(seed, true, MAP_1_1, { line: true }));
  console.log(
    `AC-164 por semilla (min Fragata con sus 6 [AC-60] / nivel 9 / Navío / Navío con sus 6; compras rechazadas bajo fuego; muertes): ${runs
      .map((r, i) => `s${SEEDS[i]} ${min(r.tAll)} [${min(ac60[i].tAll)}] / ${min(r.tLevel9)} / ${min(r.tLine)} / ${min(r.tLineAll)}; ${r.underFire}; ${r.deaths}`)
      .join(' · ')} → mediana ${min(median(runs.map((r) => r.tAll)))} / ${min(median(runs.map((r) => r.tLevel9)))} / ${min(median(runs.map((r) => r.tLine)))} / ${min(median(runs.map((r) => r.tLineAll)))}`
  );
  console.log(`AC-164 JSON ${JSON.stringify(runs.map((r, i) => ({ seed: SEEDS[i], ac60: [ac60[i].t500, ac60[i].tBrig, ac60[i].tAll], line: [r.t500, r.tBrig, r.tAll, r.tLevel9, r.tLine, r.tLineAll], underFire: r.underFire, deaths: r.deaths })))}`);
  // Es el bot de AC-60: hasta la Fragata con sus 6 mejoras, los mismos hitos al tick, semilla a semilla
  expect(runs.map((r) => [r.t500, r.tBrig, r.tAll])).toEqual(ac60.map((r) => [r.t500, r.tBrig, r.tAll]));
  const tLine = median(runs.map((r) => r.tLine));
  const tLineAll = median(runs.map((r) => r.tLineAll));
  expect(tLine).toBeGreaterThanOrEqual(75 * 60);
  expect(tLine).toBeLessThanOrEqual(110 * 60);
  expect(tLineAll).toBeLessThanOrEqual(140 * 60);
  // O-177 (QA-84) y AC-287 (b): comparar con el bot del mismo árbol no ve si un cambio mueve la curva; los hitos del Navío,
  // [nivel 9, Navío, Navío con sus 6] en ticks, quedan fijados con los de ea19143 (la Fragata, en ac60-pinned-curve.test.ts)
  expect(runs.map((r) => [r.tLevel9, r.tLine, r.tLineAll].map((t) => Math.round(t * 20)))).toEqual([
    [55899, 110340, 135120],
    [56142, 110320, 134510],
    [49781, 106190, 133190],
    [45290, 96910, 122980],
    [44062, 100730, 126320]
  ]);
  // AC-287 (a): el T_fuera de la Fragata desde N3 hasta el Navío, con el contador de AC-60; su mediana no baja de la constante
  // del sumidero (es una de las 4 medianas de las que sale) y ningún tramo cruza un cambio de barco
  for (const pause of OUTSIDE_PAUSES) {
    const xs = runs.map((r) => tOutside(r.outside, 'frigateN3', pause));
    console.log(`AC-287 (a) T_fuera de la Fragata desde N3 con pausa de ${pause} s: ${xs.map((x) => x.toFixed(2)).join(' / ')} → mediana ${median(xs).toFixed(3)} s (constante ${T_FUERA} s)`);
    if (pause === OUTSIDE_PAUSES[0]) expect(median(xs)).toBeGreaterThanOrEqual(T_FUERA);
  }
  expect(runs.map((r) => r.outside.crossings[OUTSIDE_PAUSES[0]])).toEqual(runs.map(() => 0));
}, 900_000);
