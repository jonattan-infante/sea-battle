// Comprobación local del freno de V2 (scripts/ci/ac90-burn.ts), sin servidor de juego: con tsx, como ac90-relative.ts, en una
// página en blanco. Sale con 1 si el freno no corre o no añade el trabajo pedido.
//   npx tsx scripts/ci/ac90-burn-check.ts [ms]
import { chromium } from '@playwright/test';
import { chrome } from '../../playwright.config';
import { BURN_COUNTER, burnScript } from './ac90-burn';

(async () => {
  const ms = Number(process.argv[2] ?? 2);
  const browser = await chromium.launch({ channel: chrome.channel });
  try {
    const page = await browser.newPage();
    await page.addInitScript({ content: burnScript(ms) });
    await page.goto('data:text/html,<title>V2</title>');
    // El trabajo de cada frame, medido en la propia página con otro rAF, registrado después del freno
    const r = await page.evaluate(
      (k) =>
        new Promise<{ burned: number; perFrameMs: number }>((done) => {
          const w = window as unknown as Record<string, number>;
          const start = w[k];
          const t0 = performance.now();
          setTimeout(() => done({ burned: w[k] - start, perFrameMs: (performance.now() - t0) / Math.max(1, w[k] - start) }), 2000);
        }),
      BURN_COUNTER
    );
    console.log(`freno de ${ms} ms: ${r.burned} frames frenados en 2 s (${r.perFrameMs.toFixed(1)} ms por frame)`);
    process.exitCode = r.burned >= 10 ? 0 : 1;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
