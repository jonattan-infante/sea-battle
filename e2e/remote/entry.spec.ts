// AC-235 (e): la entrada de AC-193 (c) y AC-227 (c) contra un despliegue real (staging con el SHA del PR de la versión),
// con el usuario de prueba de Clerk y los perfiles de red de AC-136 emulados en el navegador (latencia y ancho de banda,
// por CDP), en lugar de la red física del hotspot. Es la medida de e2e/entry-download.spec.ts, que corre en local con el
// escenario navio-13; aquí no hay escenarios ni modo invitado, así que se mide con el barco activo que el usuario de
// prueba tenga guardado en ese despliegue, que tiene que llevar familia (si no, la entrada no espera a ningún modelo
// propio y no hay nada que medir: NO VERIFICADO). Si no es el Navío, se anota: no es el GLB más pesado.
//
// Por perfil, AC227_RUNS corridas por brazo, alternas: «hoy» (la misma entrada sin esperar al modelo propio, con
// shipGlb.waiting anulado; la del puerto sigue) y B (la espera real, con su tope). Cada corrida, en un contexto nuevo (sin
// caché HTTP) con la sesión de .auth/ y el barco guardado en el navegador, como el jugador que vuelve (la predicción
// acierta, opción A). Desde la 1.4 cuenta solo en el runner macOS (decisión 2 de «QA-90, QA-91 y QA-92»), y (e) va partido en
// 3 (decisión de Jonattan del 2026-11-30; e2e/remote/entry-verdict.ts):
//   (e1) puerta: las 10 combinaciones en caché ≤ 10 s por el hotspot (Resource Timing) y el GLB propio ≤ 120 000 B;
//   (e2) dato con regla: la red del barco propio (GLB + KTX2) ≤ 500 ms en ≥ 19 de 20 corridas en casa; si no, hallazgo P2;
//   (e3) el Δ p95 de la entrada (B − hoy) ≤ 517 ms en casa y en el hotspot si las ventanas de entrada del brazo B pasan la
//        vara única (O-280: ≥ 90 % del tiempo en frames de ≤ 34 ms); si no, NO VERIFICADO sin relanzar, que no frena.
// El log da, por perfil y por brazo, la cadencia con la vara, `ownOnTime`, `encoded` (O-242, la suma de encodedBodySize de
// los 20 archivos, comparable con los bytes de cuerpo de un curl) y `transfer` (añade ~300 B por respuesta).
// Controles (§2, punto 5): AC235E_MODELS_DELAY_MS añade esa espera a las peticiones de /models/ solo en el brazo B (el
// positivo, con 600: 0 de 20 en (e2) en casa), y E2E_MIN_FRAME_MS frena los frames de la página (helpers.ts, slowFrames: la
// mediana de (e2) en casa con 700 tiene que diferir ≤ 20 % de la de sin freno).
//
// Fuera de test:remote por defecto: AC227_RUNS=20 BASE_URL=https://… npx playwright test -c playwright.remote.config.ts entry
// (AC227_PROFILES=casa,hotspot para elegir perfiles). En la CI, el job entry-staging del PR de la versión.
import fs from 'fs';
import path from 'path';
import { Browser, expect, test } from '@playwright/test';
import { NO_FAMILY } from '../../src/game/constants';
import { SHIP_GLB } from '../../src/client/models/ship-glb';
import { entryOf, MIN_FRAME_MS, slowFrames, waitFor } from '../helpers';
import { CADENCE_NOT_VERIFIED, describeStats, entryFrameGaps, recordFrames } from '../cadence';
import { cacheFrameGaps, describeE1, EntryRun, networkOf, pct, profileVerdict } from './entry-verdict';
import { baseUrl, notVerified, stateFile } from './env';
import { health, saveRun, waitForGame } from './game';

const RUNS = Number(process.env.AC227_RUNS ?? 0);
// Los de AC-136, como entry-download.spec.ts
const PROFILES = {
  casa: { latency: 157, downloadThroughput: -1, uploadThroughput: -1 },
  hotspot: { latency: 200, downloadThroughput: 10e6 / 8, uploadThroughput: 2e6 / 8 },
  'hotspot-malo': { latency: 300, downloadThroughput: 3e6 / 8, uploadThroughput: 1e6 / 8 }
} as const;
type Profile = keyof typeof PROFILES;
const CHOSEN = (process.env.AC227_PROFILES?.split(',') ?? Object.keys(PROFILES)) as Profile[];
const COTA = 1_020_000;
const MODELS_DELAY_MS = Number(process.env.AC235E_MODELS_DELAY_MS ?? 0); // el control positivo de (e2), solo en el brazo B

const MODELS = path.join(__dirname, '..', '..', 'public');
const LAST_SHIP = 'sea-battle-last-ship:';

// Los 20 archivos de las 10 combinaciones: cada GLB y la KTX2 que nombra su uri (paso 4c)
const family = Object.entries(SHIP_GLB).filter(([k]) => k.includes(':')).map(([, u]) => u!);
const ktx2Of = (glbUrl: string) => {
  const b = fs.readFileSync(path.join(MODELS, glbUrl));
  const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as { images?: { uri?: string }[] };
  const uri = json.images?.find((i) => i.uri?.endsWith('.ktx2'))?.uri;
  return uri ? `/models/${uri}` : null;
};
const FILES = family.flatMap((g) => [g, ktx2Of(g)!]);
const ON_DISK = FILES.reduce((n, f) => n + fs.statSync(path.join(MODELS, f)).size, 0);

interface Own {
  storageKey: string; // sea-battle-last-ship:user:<id>
  value: string; // «clase:familia»
  glb: string;
  ktx2: string | null; // la que nombra su GLB: con él, la red del barco propio de (e2)
}

interface Run extends EntryRun {
  arm: 'hoy' | 'B';
  shownAt: number;
  firstFrameAt: number;
  welcomeAt: number;
  withGlb: boolean;
  capped: boolean;
  ownBytes: number;
  ownTransfer: number;
  cachedAfterEntry: number;
  transfer: number;
  encoded: number; // O-242: la suma de encodedBodySize de los 20 archivos
  frameGaps: number[]; // ms entre frames durante la entrada (de firstFrameAt a shownAt)
  encodings: string[];
}

const url = () => baseUrl();
const newContext = (browser: Browser) => browser.newContext({ baseURL: url().origin, storageState: stateFile(url()), viewport: { width: 1440, height: 900 } });

// Una visita sin medir: el cliente guarda el barco activo (rememberShip), y de ahí salen la clave, el valor y su GLB
async function learnOwnShip(browser: Browser): Promise<Own> {
  const ctx = await newContext(browser);
  try {
    const page = await ctx.newPage();
    await page.goto('/game');
    await waitForGame(page);
    const saved = await waitFor(
      () => page.evaluate((prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => [k, localStorage.getItem(k) ?? ''] as const), LAST_SHIP),
      (kv) => kv.length === 1,
      15_000,
      200
    ).catch(() => null);
    if (!saved) throw notVerified('AC-235 (e): el cliente no guardó el barco activo (sea-battle-last-ship:*) tras entrar');
    const [storageKey, value] = saved[0];
    const [classId, fam = NO_FAMILY] = value.split(':');
    if (fam === NO_FAMILY) throw notVerified(`AC-235 (e): el barco activo del usuario de prueba (${classId}) no lleva familia; la entrada no espera a ningún modelo propio`);
    const glb = SHIP_GLB[value as keyof typeof SHIP_GLB];
    if (!glb) throw notVerified(`AC-235 (e): ${value} no tiene GLB en SHIP_GLB`);
    return { storageKey, value, glb, ktx2: ktx2Of(glb) };
  } finally {
    await ctx.close();
  }
}

async function once(browser: Browser, own: Own, profile: Profile, arm: Run['arm']): Promise<Run> {
  const ctx = await newContext(browser);
  try {
    const page = await ctx.newPage();
    // El control de independencia del frame: la página pinta como mucho un frame cada E2E_MIN_FRAME_MS (antes que el registro)
    if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS);
    // El control positivo de (e2): una espera añadida por el arnés a las peticiones de /models/, solo en el brazo B
    if (arm === 'B' && MODELS_DELAY_MS > 0)
      await page.route('**/models/**', async (route) => {
        await new Promise((r) => setTimeout(r, MODELS_DELAY_MS));
        await route.continue();
      });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, ...PROFILES[profile] });
    const encodings = new Set<string>();
    page.on('response', (r) => {
      const p = new URL(r.url()).pathname;
      if (FILES.includes(p)) encodings.add(`${path.extname(p)}: ${r.headers()['content-encoding'] ?? 'identity'}`);
    });
    // La cadencia: la hora de cada frame (requestAnimationFrame, la misma base que performance.now) hasta 60 s, con el
    // registro común de e2e/cadence.ts
    await page.addInitScript(recordFrames, { untilMs: 60_000 });
    await page.addInitScript(
      ([key, value, hoy]) => {
        localStorage.setItem(key as string, value as string);
        const w = window as unknown as { __WELCOME_AT__: number };
        w.__WELCOME_AT__ = 0;
        let debug: { runtime(): unknown } | undefined;
        Object.defineProperty(window, '__SEA_BATTLE__', {
          configurable: true,
          get: () => debug,
          set: (v: { runtime(): unknown }) => {
            if (!debug) {
              const rt = v.runtime() as { shipGlb: { waiting(k: string | null): boolean }; src: { myShipId: string | null } };
              if (hoy) rt.shipGlb.waiting = () => false; // «hoy»: la entrada no espera al modelo propio (sí al puerto)
              const id = setInterval(() => {
                if (rt.src.myShipId) {
                  w.__WELCOME_AT__ = performance.now();
                  clearInterval(id);
                }
              }, 5);
            }
            debug = v;
          }
        });
      },
      [own.storageKey, own.value, arm === 'hoy'] as const
    );
    await page.goto('/game');
    await waitForGame(page);
    const entry = await waitFor(() => entryOf(page), (e) => e.shownAt > 0, 60_000, 20);
    const timing = await waitFor(
      () =>
        page.evaluate((files) => {
          const es = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).map((e) => ({ path: new URL(e.name).pathname, start: e.startTime, end: e.responseEnd, transfer: e.transferSize, encoded: e.encodedBodySize, body: e.decodedBodySize }));
          const w = window as unknown as { __WELCOME_AT__: number; __SEA_BATTLE_FRAMES__: number[] };
          return { done: files.filter((f) => es.some((e) => e.path === f && e.end > 0)).length, es: es.filter((e) => files.includes(e.path)), welcomeAt: w.__WELCOME_AT__, frames: [...w.__SEA_BATTLE_FRAMES__] };
        }, FILES),
      (t) => t.done === FILES.length,
      90_000,
      100
    );
    const ownEntry = timing.es.find((e) => e.path === own.glb);
    return {
      arm,
      shownAt: Math.round(entry.shownAt),
      firstFrameAt: Math.round(entry.firstFrameAt),
      welcomeAt: Math.round(timing.welcomeAt),
      withGlb: entry.withGlb,
      capped: entry.capped,
      ownBytes: ownEntry?.body ?? -1,
      ownTransfer: ownEntry?.transfer ?? -1,
      cachedAfterEntry: Math.round(Math.max(...timing.es.map((e) => e.end)) - entry.shownAt),
      ...networkOf(timing.es, own.glb, own.ktx2),
      transfer: timing.es.reduce((n, e) => n + e.transfer, 0),
      encoded: timing.es.reduce((n, e) => n + e.encoded, 0),
      frameGaps: entryFrameGaps(timing.frames, entry.firstFrameAt, entry.shownAt),
      cacheFrameGaps: cacheFrameGaps(timing.frames, timing.es), // O-307 (a): la ventana de las 10
      encodings: [...encodings]
    };
  } finally {
    await ctx.close();
  }
}

test.describe('AC-235 (e): la entrada de AC-227 (c) contra el despliegue', () => {
  test.skip(!RUNS, 'medida a mano o del job entry-staging: AC227_RUNS=<corridas por brazo>');
  let own: Own;
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    own = await learnOwnShip(browser);
    console.log(`AC-235 (e): barco activo del usuario de prueba ${own.value} (${own.glb} + ${own.ktx2 ?? 'sin KTX2'})${own.value.startsWith('line:') ? '' : ' · no es el Navío: no es el GLB más pesado'}`);
    if (MODELS_DELAY_MS > 0) console.log(`AC-235 (e): control positivo de (e2), +${MODELS_DELAY_MS} ms en /models/ en el brazo B; no es una medida de la versión`);
    if (MIN_FRAME_MS > 0) console.log(`AC-235 (e): control de independencia del frame, E2E_MIN_FRAME_MS=${MIN_FRAME_MS}; no es una medida de la versión`);
  });

  for (const profile of CHOSEN) {
    test(`${profile}: (e1) la red, (e2) el barco propio y (e3) el Δ de la entrada`, async ({ browser }, info) => {
      test.setTimeout(RUNS * 2 * 150_000);
      const h = await health(url());
      const runs: Run[] = [];
      for (let i = 0; i < RUNS; i++) for (const arm of i % 2 ? (['B', 'hoy'] as const) : (['hoy', 'B'] as const)) runs.push(await once(browser, own, profile, arm));
      // Un push al PR de la versión redespliega staging: si el commit cambió a mitad, la medida mezcla 2 builds
      const after = await health(url());
      if (after.commit !== h.commit) throw notVerified(`AC-235 (e): staging pasó de ${h.commit} a ${after.commit} durante la medida`);
      const of = (arm: Run['arm']) => runs.filter((r) => r.arm === arm);
      const shown = (arm: Run['arm']) => of(arm).map((r) => r.shownAt);
      const v = profileVerdict(profile, runs);
      const summary = {
        profile,
        host: url().host,
        commit: h.commit ?? null,
        own: own.value,
        runs: RUNS,
        controls: { modelsDelayMsB: MODELS_DELAY_MS, minFrameMs: MIN_FRAME_MS },
        e1: v.e1,
        e2: v.e2,
        e3: { ...v.e3, cadenceText: { hoy: describeStats(v.e3.cadence.hoy), B: describeStats(v.e3.cadence.B) } },
        entry: { hoy: { p50: pct(shown('hoy'), 50), p95: pct(shown('hoy'), 95) }, B: { p50: pct(shown('B'), 50), p95: pct(shown('B'), 95) } },
        ownOnTime: `${of('B').filter((r) => r.withGlb && !r.capped).length} de ${RUNS}`,
        ownBytes: Math.max(...runs.map((r) => r.ownBytes)),
        ownTransfer: Math.max(...runs.map((r) => r.ownTransfer)),
        cachedAfterEntry: { p50: pct(runs.map((r) => r.cachedAfterEntry), 50), p95: pct(runs.map((r) => r.cachedAfterEntry), 95) },
        transfer: { min: Math.min(...runs.map((r) => r.transfer)), max: Math.max(...runs.map((r) => r.transfer)) },
        encoded: { min: Math.min(...runs.map((r) => r.encoded)), max: Math.max(...runs.map((r) => r.encoded)) },
        encodings: [...new Set(runs.flatMap((r) => r.encodings))],
        onDisk: ON_DISK,
        cota: COTA
      };
      console.log(`AC-235 (e) ${profile}: ${JSON.stringify(summary)}`);
      console.log(
        [
          describeE1(profile, v.e1), // O-307: la cadencia de la ventana de las 10, la red y el caso de (b)
          `AC-235 (e2) ${profile}: ${v.e2.onTime} de ${v.e2.of} corridas del brazo B ≤ 500 ms, mediana ${v.e2.median} ms${v.e2.rule ? (v.e2.rule.pass ? ` · cumple (≥ ${v.e2.rule.min})` : ` · NO CUMPLE (≥ ${v.e2.rule.min}): hallazgo P2 de una 1.4.x`) : ' (dato)'}`,
          `AC-235 (e3) ${profile}: Δ p95 ${v.e3.deltaP95} ms (≤ ${v.e3.limit}) → ${v.e3.verdict} · cadencia del brazo B: ${summary.e3.cadenceText.B} · del brazo hoy: ${summary.e3.cadenceText.hoy}`
        ].join('\n')
      );
      fs.writeFileSync(info.outputPath(`ac235e-${profile}.json`), JSON.stringify({ summary, runs }, null, 1));
      saveRun(`ac235e-${profile}`, url().host, { summary, runs });
      // (e1), la puerta: no depende de la cadencia
      expect(v.e1.ownBytes, 'AC-235 (e1): el GLB propio').toBeLessThanOrEqual(v.e1.ownLimit);
      if (v.e1.cacheGated) expect(v.e1.cacheP95, 'AC-235 (e1): las 10 en caché por el hotspot, p95').toBeLessThanOrEqual(v.e1.cacheLimit);
      // (e3): con la vara cumplida, verde o rojo de verdad; sin ella, NO VERIFICADO sin relanzar (no tumba el job)
      if (v.e3.verdict === 'NO VERIFICADO por cadencia') {
        const why = `AC-235 (e3) ${profile}: ${CADENCE_NOT_VERIFIED}, sin relanzar (Δ p95 ${v.e3.deltaP95} ms; cadencia del brazo B: ${summary.e3.cadenceText.B})`;
        test.info().annotations.push({ type: 'NO VERIFICADO', description: why });
      } else if (v.e3.gated) expect(v.e3.deltaP95, 'AC-235 (e3): Δ p95 de la entrada').toBeLessThanOrEqual(v.e3.limit);
    });
  }
});
