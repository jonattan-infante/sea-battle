// AC-235 (b): AC-90 relativo. El candidato (B) frente a la última versión publicada (A, el tag anterior), en la misma
// máquina y el mismo job, en el peor caso de AC-197 (20 Navíos con familia y los 20 NPC, en combate: la escena estándar
// con { cannonLevel: 3, families: true }). El método de producto del 2026-11-29 (O-188 de QA-85):
//   - un bloque de calentamiento por build (A y B), que no cuenta;
//   - después, por fase, AC90_PAIRS (6) pares de bloques de AC90_BLOCK_S (30) s: el A/A (la versión anterior contra sí
//     misma: A A′, 6 veces) y el A/B (A B, 6 veces).
// De cada bloque guarda la traza de Chrome (devtools.timeline) en AC90_OUT, como NN-<fase>-<par>-<brazo>.json (fase warm,
// aa o ab; par 0 en el calentamiento). La métrica y el veredicto los calcula scripts/ci/ac90_relative.py, con sus
// unitarios: por bloque, el p95 de la duración de la tarea de nivel superior (RunTask) del hilo CrRendererMain que
// contiene cada FireAnimationFrame, la de AC-90 (QA-12); por par, el cociente; por fase, la mediana de los cocientes.
//
// Cada bloque abre un navegador nuevo (sin caché ni estado del anterior), entra en /game del servidor de su build, arranca
// la escena, espera AC90_SETTLE_S (15) s y graba.
//   AC90_A_URL=http://localhost:3200 AC90_B_URL=http://localhost:3300 AC90_OUT=ac90 npx tsx scripts/ci/ac90-relative.ts
import fs from 'fs';
import path from 'path';
import { chromium } from '@playwright/test';
import { chrome } from '../../playwright.config';

const A_URL = process.env.AC90_A_URL;
const B_URL = process.env.AC90_B_URL;
const OUT = process.env.AC90_OUT ?? 'ac90';
const BLOCK_S = Number(process.env.AC90_BLOCK_S ?? 30);
const PAIRS = Number(process.env.AC90_PAIRS ?? 6);
const SETTLE_S = Number(process.env.AC90_SETTLE_S ?? 15);
// La traza de AC-90: RunTask (toplevel o disabled-by-default-devtools.timeline, según la versión de Chrome) y
// FireAnimationFrame (devtools.timeline)
const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'toplevel'];
type Arm = 'A' | 'A2' | 'B';
// [fase, par, brazo]: A′ es la misma versión anterior, otra vez (el mismo servidor que A)
const pairs = (phase: 'aa' | 'ab', other: Arm) =>
  Array.from({ length: PAIRS }, (_, k): [string, number, Arm][] => [[phase, k + 1, 'A'], [phase, k + 1, other]]).flat();
const PLAN: [string, number, Arm][] = [['warm', 0, 'A'], ['warm', 0, 'B'], ...pairs('aa', 'A2'), ...pairs('ab', 'B')];

async function block(url: string, file: string) {
  const browser = await chromium.launch({ channel: chrome.channel, args: chrome.launchOptions.args });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('dialog', (d) => void d.dismiss());
    await page.goto(`${url}/game`);
    await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 180_000 });
    const setup = await page.evaluate(() => {
      const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
        setCameraPreset(p: string): void;
        setZoomLevel(z: number): void;
        startScene(name: string, o: object): { spec: { ships: { classId: string; family?: string | null }[] } };
      };
      rt.setCameraPreset('game');
      rt.setZoomLevel(1);
      const scene = rt.startScene('standard', { cannonLevel: 3, families: true });
      const ships = scene.spec.ships;
      return { ships: ships.length, navios: ships.filter((s) => s.classId === 'line').length, withFamily: ships.filter((s) => s.family).length };
    });
    // El peor caso de AC-197: 41 barcos, 20 Navíos y los 20 con familia. Una versión sin familias no lo tiene
    if (setup.ships !== 41 || setup.navios !== 20 || setup.withFamily !== 20) throw new Error(`${url}: la escena no es el peor caso de AC-197 (${JSON.stringify(setup)})`);
    await page.waitForTimeout(SETTLE_S * 1000);
    await browser.startTracing(page, { categories: CATEGORIES });
    const t0 = Date.now();
    await page.waitForTimeout(BLOCK_S * 1000);
    const trace = await browser.stopTracing();
    fs.writeFileSync(file, trace);
    return { seconds: (Date.now() - t0) / 1000, bytes: trace.length, ...setup };
  } finally {
    await browser.close();
  }
}

(async () => {
  if (!A_URL || !B_URL) throw new Error('faltan AC90_A_URL y AC90_B_URL');
  fs.mkdirSync(OUT, { recursive: true });
  if (!(PAIRS >= 6 && BLOCK_S >= 30)) throw new Error(`AC-235 (b) pide ≥ 6 pares de bloques de ≥ 30 s (AC90_PAIRS=${PAIRS}, AC90_BLOCK_S=${BLOCK_S})`);
  for (const [i, [phase, pair, arm]] of PLAN.entries()) {
    const file = path.join(OUT, `${String(i + 1).padStart(2, '0')}-${phase}-${pair}-${arm}.json`);
    const r = await block(arm === 'B' ? B_URL : A_URL, file);
    console.log(`${path.basename(file)}: ${r.seconds.toFixed(1)} s grabados, ${(r.bytes / 1e6).toFixed(1)} MB de traza, ${r.ships} barcos (${r.navios} Navíos, ${r.withFamily} con familia)`);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
