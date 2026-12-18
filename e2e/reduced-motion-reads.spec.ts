// AC-296 (O-333, Q): el runtime lee `matches` del MediaQueryList de prefers-reduced-motion como mucho 1 vez por frame, lo lea quien
// lo lea (updateShips, updateRings, la capa de placas y la de chips, que tienen el runtime como host), con la escena de AC-197 (41
// barcos, 20 Navíos con familia), con poderes activos y sin ellos; y el frame siguiente a cambiar la preferencia ya usa el valor
// nuevo. Antes de cargar la página se envuelve matchMedia: cada MediaQueryList de prefers-reduced-motion cuenta sus lecturas de
// `matches` (las de cualquier código de la página, no solo las del runtime). Un rAF propio apunta en cada frame el total de
// lecturas, la preferencia del navegador (leída por el prototipo, sin contar) y lo que usa el runtime (runtime.reducedMotion, sin
// contar): la diferencia entre 2 frames seguidos son las lecturas de un frame del runtime (R3F llama a frame() 1 vez entre 2
// llamadas del rAF propio).
import { expect, Page, test } from '@playwright/test';
import { enterGame } from './helpers';

interface Tick {
  reads: number; // lecturas de matches hasta este frame
  native: boolean; // la preferencia del navegador en este frame
  rm: boolean; // runtime.reducedMotion en este frame: lo que usan sus lectores
}
interface Probe {
  reads: number;
  counting: boolean;
  mqls: MediaQueryList[];
  log: Tick[];
  on: boolean;
}
type Win = Window & { __rm: Probe };
type Rt = { reducedMotion: boolean; reducedMotionQuery: MediaQueryList | null };

const installProbe = (page: Page) =>
  page.addInitScript(() => {
    const probe: Probe = { reads: 0, counting: true, mqls: [], log: [], on: false };
    (window as unknown as Win).__rm = probe;
    const native = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches')!.get!;
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const mql = matchMedia(query);
      if (/prefers-reduced-motion/.test(query)) {
        Object.defineProperty(mql, 'matches', {
          configurable: true,
          get() {
            if (probe.counting) probe.reads++;
            return native.call(mql);
          }
        });
        probe.mqls.push(mql);
      }
      return mql;
    };
  });

// La escena de AC-197 con N3 y 1,0× (como standard-scene.spec.ts), con los 2 poderes en los 20 jugadores o sin ellos
async function startScene(page: Page, powers: boolean) {
  const setup = await page.evaluate((powers) => {
    const rt = window.__SEA_BATTLE__!.runtime();
    rt.setCameraPreset('game');
    rt.setZoomLevel(1);
    const ships = rt.startScene('standard', { cannonLevel: 3, families: true, powers }).spec.ships;
    return { ships: ships.length, navios: ships.filter((s) => s.classId === 'line').length, withFamily: ships.filter((s) => s.family).length };
  }, powers);
  expect(setup, 'la escena de AC-197').toEqual({ ships: 41, navios: 20, withFamily: 20 });
  await page.waitForTimeout(3000); // la transición de zoom y las primeras andanadas
}

const startLog = (page: Page) =>
  page.evaluate(() => {
    const p = (window as unknown as Win).__rm;
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as Rt;
    const native = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches')!.get!;
    p.log = [];
    p.on = true;
    const tick = () => {
      if (!p.on) return;
      const reads = p.reads;
      p.counting = false; // lo que lee la prueba no cuenta
      p.log.push({ reads, native: native.call(rt.reducedMotionQuery!), rm: rt.reducedMotion });
      p.counting = true;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

const stopLog = (page: Page) =>
  page.evaluate(() => {
    const p = (window as unknown as Win).__rm;
    p.on = false;
    return p.log;
  });

// Espera n frames del rAF propio
const frames = (page: Page, n: number) =>
  page.evaluate((n) => new Promise<void>((resolve) => {
    let k = 0;
    const step = () => (++k >= n ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);

const perFrame = (log: Tick[]) => log.slice(1).map((t, i) => t.reads - log[i].reads);

test.describe('AC-296: prefers-reduced-motion, como mucho 1 lectura por frame', () => {
  test('41 barcos, sin poderes y con ellos: ≤ 1 lectura de matches por frame; el frame siguiente a cambiar la preferencia usa el valor nuevo', async ({ page }) => {
    test.setTimeout(120_000);
    await installProbe(page);
    await enterGame(page);
    // La prueba mide de verdad: el MediaQueryList del runtime es uno de los que cuentan
    expect(await page.evaluate(() => (window as unknown as Win).__rm.mqls.includes((window.__SEA_BATTLE__!.runtime() as unknown as Rt).reducedMotionQuery!)), 'el MediaQueryList del runtime cuenta sus lecturas').toBe(true);

    for (const powers of [false, true]) {
      await test.step(powers ? 'con los 2 poderes en los 20 jugadores' : 'sin poderes', async () => {
        await startScene(page, powers);
        await startLog(page);
        await frames(page, 120);
        const log = await stopLog(page);
        const reads = perFrame(log);
        console.log(`AC-296 (${powers ? 'con poderes' : 'sin poderes'}): ${reads.length} frames · lecturas por frame: máx. ${Math.max(...reads)}, total ${reads.reduce((s, x) => s + x, 0)}`);
        expect(reads.length, 'frames medidos').toBeGreaterThanOrEqual(100);
        expect(Math.max(...reads), 'lecturas de matches en un frame').toBeLessThanOrEqual(1);
        await page.evaluate(() => window.__SEA_BATTLE__!.runtime().stopScene());
      });
    }

    await test.step('al cambiar la preferencia, con poderes', async () => {
      await startScene(page, true);
      await startLog(page);
      await frames(page, 30);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await frames(page, 30);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await frames(page, 30);
      const log = await stopLog(page);
      const reads = perFrame(log);
      // Los frames en que cambia la preferencia del navegador; en el siguiente, el runtime ya usa el valor nuevo
      const changes = log.map((t, k) => k).filter((k) => k > 0 && log[k].native !== log[k - 1].native);
      console.log(`AC-296 (cambio de preferencia): ${log.length} frames · cambios en los frames ${changes.join(', ')} · lecturas por frame: máx. ${Math.max(...reads)}`);
      expect(changes.length, 'la preferencia cambia 2 veces').toBe(2);
      for (const k of changes) {
        expect(k + 1, 'hay un frame después del cambio').toBeLessThan(log.length);
        expect(log[k + 1].rm, `el frame siguiente al cambio del frame ${k} usa el valor nuevo`).toBe(log[k].native);
      }
      expect(Math.max(...reads), 'lecturas de matches en un frame, también al cambiar').toBeLessThanOrEqual(1);
      await page.evaluate(() => window.__SEA_BATTLE__!.runtime().stopScene());
    });
  });
});
