// E21 — AC-288 (dato, P2): el bot que gasta. El bot de AC-60 (economy-bot.ts) con una sola diferencia, `spend`: carga la Bala
// calibrada en cada combate mientras le queden cargas y, cuando se queda sin ellas, su siguiente compra es un lote de
// calibrada, antes que la mejora o el barco que tocaba (política de producto del 2026-11-29; con la de antes compraba 0 lotes).
// La cota: su mediana hasta la Fragata con sus 6 mejoras es ≥ la del bot de AC-60 − 2 min. Una semilla que no llega en el tope
// de la corrida (90 min) cuenta en la mediana como más que el tope, y el test aserta que el tope es ≥ la mediana de AC-60
// − 2 min: con uno más corto, no llegar no probaría nada (producto, 2026-11-29). Mapa 1.1 y el I2, los de producción
// (AC-210), y las semillas 1–5, como AC-60. Va en test:map11 por lo que tarda
import { MAP_1_1 } from '../constants';
import { AC60_MINUTES, simulateShipFirst } from '../__tests__/economy-bot';
import { median } from '../__tests__/helpers';

const SEEDS = [1, 2, 3, 4, 5];
const min = (v: number) => (v === Infinity ? '∞' : (v / 60).toFixed(1));

test('AC-288: la mediana del bot que gasta hasta la Fragata con sus 6 mejoras es ≥ la de AC-60 − 2 min', () => {
  const base = SEEDS.map((seed) => simulateShipFirst(seed, true, MAP_1_1));
  const runs = SEEDS.map((seed) => simulateShipFirst(seed, true, MAP_1_1, { spend: true }));
  const baseMedian = median(base.map((r) => r.tAll));
  const m = median(runs.map((r) => r.tAll));
  console.log(
    `AC-288 por semilla (min hasta la Fragata con sus 6 [AC-60]; lotes; andanadas de calibrada; muertes): ${runs
      .map((r, i) => `s${SEEDS[i]} ${r.tAll === Infinity ? `> ${AC60_MINUTES} (último hito: ${r.lastBuy})` : min(r.tAll)} [${min(base[i].tAll)}]; ${r.lots}; ${r.volleysSpent}; ${r.deaths}`)
      .join(' · ')} → mediana ${min(m)} frente a ${min(baseMedian)} (${((m - baseMedian) / 60).toFixed(1)} min)`
  );
  expect(AC60_MINUTES * 60).toBeGreaterThanOrEqual(baseMedian - 120);
  expect(m).toBeGreaterThanOrEqual(baseMedian - 120); // Infinity: no llega en el tope, más que el tope
}, 900_000);
