// O-280 (c) (QA-101 §9; «Decisiones de Jonattan del 2026-11-30», §6): con un rojo forzado, un gancho que frena 1 de cada 3
// frames unos 100 ms da NO VERIFICADO por cadencia, y con la página frenada a 700 ms por frame (E2E_MIN_FRAME_MS) también.
// Sin frenar, el mismo rojo es rojo de verdad: el control separa. Una página en blanco, sin juego ni servidor: lo que se
// prueba es la cadena del fixture de los @gpu (registro de rAF, vara y veredicto). Fuera de las suites (testDir propio)
import { expect } from '@playwright/test';
import { test } from '../../../e2e/gpu-cadence';
import { slowFrames } from '../../../e2e/helpers';

test.skip(!process.env.CADENCE_CONTROL, 'control de O-280 (c): CADENCE_CONTROL=1, con su config (scripts/ci/cadence-control)');

const PAGE = 'data:text/html,<title>O-280 (c)</title><body>control de la vara de cadencia</body>';
const WINDOW_MS = 4000;

test('O-280 (c) frenado 1 de cada 3 frames unos 100 ms, con un rojo forzado @gpu', async ({ page }) => {
  await page.addInitScript(() => {
    let n = 0;
    const hook = () => {
      if (++n % 3 === 0) {
        const t0 = performance.now();
        while (performance.now() - t0 < 100);
      }
      requestAnimationFrame(hook);
    };
    requestAnimationFrame(hook);
  });
  await page.goto(PAGE);
  await page.waitForTimeout(WINDOW_MS);
  expect(false, 'rojo forzado del control de O-280 (c)').toBe(true);
});

test('O-280 (c) frenado a 700 ms por frame (E2E_MIN_FRAME_MS), con un rojo forzado @gpu', async ({ page }) => {
  await slowFrames(page, 700);
  await page.goto(PAGE);
  await page.waitForTimeout(WINDOW_MS);
  expect(false, 'rojo forzado del control de O-280 (c)').toBe(true);
});

test('O-280 (c) sin frenar, con un rojo forzado: rojo de verdad @gpu', async ({ page }) => {
  await page.goto(PAGE);
  await page.waitForTimeout(WINDOW_MS);
  expect(false, 'rojo forzado del control de O-280 (c)').toBe(true);
});
