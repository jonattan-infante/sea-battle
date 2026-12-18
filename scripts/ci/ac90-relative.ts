// AC-235 (b): AC-90 relativo con el método v3 (BACKLOG, «Aceptación y triaje de QA-86, QA-87 y QA-88», decisión 1;
// informativo en la 1.4, decisión de Jonattan del 2026-11-30). El candidato (B) frente a la última versión publicada (A, el tag anterior), en la misma máquina y el mismo
// job, en el peor caso de AC-197 (20 Navíos con familia y los 20 NPC, en combate: la escena estándar con
// { cannonLevel: 3, families: true }):
//   1. Calentamiento de AC90_WARMUP_S (300) s al empezar, con bloques de A y de B alternos, que no cuentan.
//   2. Por fase, AC90_PAIRS (6) pares de bloques de AC90_BLOCK_S (30) s, con el orden alterno dentro del par (A B, B A…; en
//      el A/A, A A′, A′ A…) y las 2 fases intercaladas (un par del A/A, uno del A/B…). El orden lo da `ac90_relative.py
//      --plan`, que es también el que lo comprueba al dar el veredicto.
//   3. Si el navegador de un bloque no arranca, un reintento. Si vuelve a fallar, el intento acaba sin medida
//      (attempt.json con status sin-medida) y el dato es NO VERIFICADO.
//   4. Si el A/A del intento 1 sale de [1/1,05, 1,05] (`ac90_relative.py --retry-check`), la medida entera se repite una
//      vez, sin repetir el calentamiento. La repetición depende solo del A/A.
// Cada intento va en AC90_OUT/<k>/: la traza de Chrome (devtools.timeline) de cada bloque, como NN-<fase>-<par>-<brazo>.json
// (fase warm, aa o ab; par 0 en el calentamiento), blocks.jsonl (una línea por bloque, con sus reintentos de arranque) y
// attempt.json. En AC90_OUT, run.json con la configuración. La métrica y el veredicto los calcula
// scripts/ci/ac90_relative.py, con sus unitarios (test_ac90_relative.py).
//
// Cada bloque abre un navegador nuevo (sin caché ni estado del anterior), entra en /game del servidor de su build, arranca
// la escena, espera AC90_SETTLE_S (15) s y graba.
//
// V2, el control positivo de la verificación del método: con AC90_B_EXTRA_MS (0 por defecto) > 0, el arnés añade ese
// trabajo, en espera activa, en cada frame del hilo principal del renderer, solo en el brazo B (un requestAnimationFrame
// propio, puesto antes de que cargue la página como texto, scripts/ci/ac90-burn.ts; sin tocar src/). En cada bloque B
// comprueba que el freno corrió (≥ 10 frames frenados, en blocks.jsonl) y, si no, sale en rojo. run.json lo apunta y el
// informe lo dice en su 1.ª línea.
//
// O-333, punto 3 (BACKLOG, «O-333 tras QA-160…» y `:6739`): con AC90_B_POWERS=1, el mismo build en los 2 brazos (AC90_A_URL
// = AC90_B_URL) y el brazo B con los poderes y la munición especial de la escena (startScene con `powers: true`: los barcos
// de jugador con los 2 poderes, en ciclos que empiezan y acaban, y sus duelos con munición especial, AC-281 a); A y A′, la
// escena de siempre. Cada bloque apunta en blocks.jsonl su escena (`scene`: base o powers), los barcos con poder y los duelos
// con munición especial del spec y, solo en B, el máximo de halos vivos (`stats().halos`) antes y después de grabar, fuera
// de la traza (en A y A′, null). Sin el modo, el bloque hace en el navegador lo mismo que antes y apunta `scene: base`.
// El arnés lo comprueba en cada bloque y sale en rojo si la escena no es la de su brazo; ac90_relative.py lo vuelve a
// comprobar al dar el dato. run.json lo apunta (bPowers) y el informe lo dice en su 1.ª línea.
//   AC90_A_URL=http://localhost:3200 AC90_B_URL=http://localhost:3300 AC90_OUT=ac90 npx tsx scripts/ci/ac90-relative.ts
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { chromium } from '@playwright/test';
import { chrome } from '../../playwright.config';
import { BURN_COUNTER, burnScript } from './ac90-burn';

const A_URL = process.env.AC90_A_URL;
const B_URL = process.env.AC90_B_URL;
const OUT = process.env.AC90_OUT ?? 'ac90';
const BLOCK_S = Number(process.env.AC90_BLOCK_S ?? 30);
const PAIRS = Number(process.env.AC90_PAIRS ?? 6);
const SETTLE_S = Number(process.env.AC90_SETTLE_S ?? 15);
const WARMUP_S = Number(process.env.AC90_WARMUP_S ?? 300);
const B_EXTRA_MS = Number(process.env.AC90_B_EXTRA_MS ?? 0);
const B_POWERS = process.env.AC90_B_POWERS === '1';
const READY_TIMEOUT_MS = 180_000;
const VERDICT = path.join(__dirname, 'ac90_relative.py');
// La traza de AC-90: RunTask (toplevel o disabled-by-default-devtools.timeline, según la versión de Chrome) y
// FireAnimationFrame (devtools.timeline)
const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'toplevel'];

type Arm = 'A' | 'A2' | 'B';
type Step = [phase: 'warm' | 'aa' | 'ab', pair: number, arm: Arm];

// El navegador no arrancó o la página no llegó a estar lista: no hubo medida, así que se puede reintentar (punto 3)
class StartupError extends Error {}

function python(args: string[]): string {
  return execFileSync('python3', ['-B', VERDICT, ...args], { encoding: 'utf-8' }).trim();
}

async function block(arm: Arm, file: string) {
  const url = arm === 'B' ? B_URL! : A_URL!;
  const browser = await chromium.launch({ channel: chrome.channel, args: chrome.launchOptions.args }).catch((e: Error) => {
    throw new StartupError(`el navegador no arrancó: ${e.message.split('\n')[0]}`);
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('dialog', (d) => void d.dismiss());
    // V2: trabajo añadido en cada frame, dentro de la misma tarea que los requestAnimationFrame del juego (como texto: ver
    // scripts/ci/ac90-burn.ts)
    const burning = arm === 'B' && B_EXTRA_MS > 0;
    if (burning) await page.addInitScript({ content: burnScript(B_EXTRA_MS) });
    try {
      await page.goto(`${url}/game`);
      await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: READY_TIMEOUT_MS });
    } catch (e) {
      throw new StartupError(`la página no estuvo lista en ${READY_TIMEOUT_MS / 1000} s: ${(e as Error).message.split('\n')[0]}`);
    }
    // Punto 3 de O-333: solo el brazo B lleva los poderes. Sin el modo, las opciones son las de siempre (sin `powers`)
    const powers = arm === 'B' && B_POWERS;
    const setup = await page.evaluate((powers) => {
      const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
        setCameraPreset(p: string): void;
        setZoomLevel(z: number): void;
        startScene(name: string, o: object): { spec: { ships: { classId: string; family?: string | null; powers?: object }[]; duels: { am?: string }[] } };
      };
      rt.setCameraPreset('game');
      rt.setZoomLevel(1);
      // Sin el modo, la llamada de siempre (la guarda server/__tests__/ci-workflow.test.ts)
      const scene = powers ? rt.startScene('standard', { cannonLevel: 3, families: true, powers: true }) : rt.startScene('standard', { cannonLevel: 3, families: true });
      const ships = scene.spec.ships;
      return {
        ships: ships.length, navios: ships.filter((s) => s.classId === 'line').length, withFamily: ships.filter((s) => s.family).length,
        withPowers: ships.filter((s) => s.powers).length, specialDuels: (scene.spec.duels ?? []).filter((d) => d.am).length
      };
    }, powers);
    // El peor caso de AC-197: 41 barcos, 20 Navíos y los 20 con familia. Una versión sin familias no lo tiene
    if (setup.ships !== 41 || setup.navios !== 20 || setup.withFamily !== 20) throw new Error(`${url}: la escena no es el peor caso de AC-197 (${JSON.stringify(setup)})`);
    // Punto 3: la escena de cada brazo, en el spec (con poderes: barcos con poder y duelos con munición especial; sin ellos, ninguno)
    if (powers ? !(setup.withPowers > 0 && setup.specialDuels > 0) : setup.withPowers !== 0 || setup.specialDuels !== 0) {
      throw new Error(`${url}: la escena del brazo ${arm} no es la ${powers ? 'de los poderes' : 'de siempre'} (${JSON.stringify(setup)})`);
    }
    // Punto 3: los halos vivos, solo con los poderes y fuera de la traza. Sin ellos, el bloque no hace nada más que antes
    const halosNow = () => page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { stats(): Record<string, number> }).stats().halos ?? 0);
    await page.waitForTimeout(SETTLE_S * 1000);
    const halosBefore = powers ? await halosNow() : null;
    await browser.startTracing(page, { categories: CATEGORIES });
    const t0 = Date.now();
    await page.waitForTimeout(BLOCK_S * 1000);
    const trace = await browser.stopTracing();
    const halos = powers ? Math.max(halosBefore!, await halosNow()) : null;
    // Punto 3: con los poderes, los halos tienen que haberse pintado; si no, la medida no compara lo que dice
    if (powers && !(halos! > 0)) throw new Error(`punto 3: el brazo B no pintó ningún halo de poder (stats().halos ${halosBefore} antes de grabar, máx. ${halos})`);
    // V2: el freno tiene que haber corrido en el bloque; si no, el control no prueba nada y el job sale en rojo
    const burned = burning ? await page.evaluate((k) => (window as unknown as Record<string, number>)[k] ?? 0, BURN_COUNTER) : null;
    if (burning && !(burned! >= 10)) throw new Error(`V2: el freno de ${B_EXTRA_MS} ms no corrió en el bloque (${burned} frames frenados)`);
    fs.writeFileSync(file, trace);
    return { seconds: (Date.now() - t0) / 1000, bytes: trace.length, burned, scene: powers ? 'powers' : 'base', halos, ...setup };
  } finally {
    await browser.close();
  }
}

// Un intento: el calentamiento (solo en el 1), los bloques del plan y attempt.json. false si acabó sin medida
async function attempt(k: number, steps: Step[]): Promise<boolean> {
  const dir = path.join(OUT, String(k));
  fs.mkdirSync(dir, { recursive: true });
  const log = fs.openSync(path.join(dir, 'blocks.jsonl'), 'w');
  let n = 0;
  const run = async ([phase, pair, arm]: Step) => {
    n += 1;
    const file = path.join(dir, `${String(n).padStart(2, '0')}-${phase}-${pair}-${arm}.json`);
    const started = Date.now();
    for (let tries = 0; ; tries++) {
      try {
        const r = await block(arm, file);
        const wallS = (Date.now() - started) / 1000;
        fs.writeSync(log, JSON.stringify({ n, phase, pair, arm, startedAt: new Date(started).toISOString(), seconds: r.seconds, wallS, mb: r.bytes / 1e6, launchRetries: tries, scene: r.scene, withPowers: r.withPowers, specialDuels: r.specialDuels, halos: r.halos, ...(r.burned === null ? {} : { burnedFrames: r.burned }) }) + '\n');
        console.log(`intento ${k} · ${path.basename(file)}: ${r.seconds.toFixed(1)} s grabados (${wallS.toFixed(0)} s el bloque), ${(r.bytes / 1e6).toFixed(1)} MB de traza, ${r.ships} barcos (${r.navios} Navíos, ${r.withFamily} con familia)${r.scene === 'powers' ? `, con poderes (${r.withPowers} barcos con poder, ${r.specialDuels} duelos con munición especial, halos máx. ${r.halos})` : ''}${tries ? `, ${tries} reintento de arranque` : ''}${r.burned === null ? '' : `, ${r.burned} frames frenados (V2)`}`);
        return;
      } catch (e) {
        if (!(e instanceof StartupError) || tries >= 1) throw e;
        console.log(`intento ${k} · ${path.basename(file)}: ${e.message}; reintento de arranque (AC-235 b, v3: 1 por bloque)`);
      }
    }
  };
  const meta = { attempt: k, warmupS: 0, warmBlocks: 0, status: 'medida', reason: null as string | null };
  try {
    if (k === 1) {
      // 1. El calentamiento: bloques de A y de B alternos hasta llegar a WARMUP_S
      const t0 = Date.now();
      for (let i = 0; (Date.now() - t0) / 1000 < WARMUP_S; i++) {
        await run(['warm', 0, i % 2 ? 'B' : 'A']);
        meta.warmBlocks += 1;
      }
      meta.warmupS = (Date.now() - t0) / 1000;
      console.log(`intento ${k} · calentamiento: ${meta.warmBlocks} bloques, ${meta.warmupS.toFixed(0)} s`);
    }
    for (const step of steps) await run(step);
  } catch (e) {
    if (!(e instanceof StartupError)) {
      // Un fallo del arnés o de la escena, no del arranque: el paso sale en rojo y attempt.json no dice que hubo medida
      meta.status = 'error';
      meta.reason = `bloque ${String(n).padStart(2, '0')}: ${(e as Error).message.split('\n')[0]}`;
      throw e;
    }
    meta.status = 'sin-medida';
    meta.reason = `el navegador del bloque ${String(n).padStart(2, '0')} no arrancó tras su reintento (${e.message})`;
    console.log(`intento ${k}: sin medida, ${meta.reason}`);
  } finally {
    fs.closeSync(log);
    fs.writeFileSync(path.join(dir, 'attempt.json'), JSON.stringify(meta, null, 1));
  }
  return meta.status === 'medida';
}

(async () => {
  if (!A_URL || !B_URL) throw new Error('faltan AC90_A_URL y AC90_B_URL');
  // Punto 3 de O-333: el mismo build con los poderes frente a sin ellos, sin el control positivo encima
  if (B_POWERS && A_URL !== B_URL) throw new Error(`AC90_B_POWERS=1 compara el mismo build: AC90_A_URL (${A_URL}) y AC90_B_URL (${B_URL}) tienen que ser iguales`);
  if (B_POWERS && B_EXTRA_MS > 0) throw new Error('AC90_B_POWERS=1 no va con el control positivo (AC90_B_EXTRA_MS > 0)');
  if (!(PAIRS >= 6 && BLOCK_S >= 30 && WARMUP_S >= 300)) {
    throw new Error(`AC-235 (b), v3, pide ≥ 6 pares de bloques de ≥ 30 s y ≥ 300 s de calentamiento (AC90_PAIRS=${PAIRS}, AC90_BLOCK_S=${BLOCK_S}, AC90_WARMUP_S=${WARMUP_S})`);
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'run.json'), JSON.stringify({ pairs: PAIRS, blockS: BLOCK_S, settleS: SETTLE_S, warmupS: WARMUP_S, bExtraMs: B_EXTRA_MS, bPowers: B_POWERS, startedAt: new Date().toISOString() }, null, 1));
  if (B_EXTRA_MS > 0) console.log(`Control positivo (V2): +${B_EXTRA_MS} ms de trabajo en cada frame del brazo B`);
  if (B_POWERS) console.log('O-333, punto 3: el mismo build en los 2 brazos; B con los poderes y la munición especial de la escena, A y A′ sin ellos');
  const steps = (JSON.parse(python(['--plan', String(PAIRS)])) as Step[]).map(([phase, pair, arm]): Step => [phase, pair, arm]);
  console.log(`Plan de cada intento (${steps.length} bloques): ${steps.map(([phase, pair, arm]) => `${phase}${pair}:${arm}`).join(' ')}`);
  if (!(await attempt(1, steps))) return;
  const retry = python(['--retry-check', path.join(OUT, '1')]);
  console.log(`intento 1: ${retry}`);
  if (retry === 'retry=true') await attempt(2, steps);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
