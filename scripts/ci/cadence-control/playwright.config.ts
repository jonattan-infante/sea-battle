// O-280 (c): el control en el navegador de la vara única de cadencia (QA-101 §9), sin servidor de juego. Corre los 3 tests
// de cadence-control.spec.ts con el fixture de los @gpu (e2e/gpu-cadence.ts) y el informe JSON que lee
// scripts/ci/gpu-verdict.ts, la misma cadena que el job gpu-tests de ci.yml:
//   CADENCE_CONTROL=1 PLAYWRIGHT_JSON_OUTPUT_FILE=control.json npx playwright test -c scripts/ci/cadence-control/playwright.config.ts --reporter=list,json
//   npx tsx scripts/ci/gpu-verdict.ts control.json
// Lo esperado: «frenado 1 de cada 3» y «frenado a 700 ms», NO VERIFICADO por cadencia; «sin frenar», rojo (el control separa)
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'cadence-control.spec.ts',
  retries: 0,
  workers: 1,
  use: { channel: process.env.PW_CHANNEL || 'chrome', headless: true }
});
