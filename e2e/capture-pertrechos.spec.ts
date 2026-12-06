// Capturas de los pertrechos (1.4; ART-DIRECTION «Pertrechos (1.4)», PT-11) para comparar con las láminas en qa-artifacts/:
// A (D130) el barco potenciado y B (D135) las 4 andanadas en 3 instantes, con el escaparate sintético del runtime; C (D136) el
// estado de AC-276, el de la ligera y «Se acabó la Bala calibrada» (AC-271, "pertrechos-out"), D (D141) el estado de AC-276 en
// móvil y E (D142) la pestaña Pertrechos, con un servidor propio y el escenario "pertrechos"; F (D143) la bienvenida, con los
// pertrechos de bienvenida que nombra su texto ("pertrechos-starter", STARTER_STOCK; O-228). Lo que no se puede reproducir
// igual va al log de cada captura.
import fs from 'node:fs';
import path from 'node:path';
import { Browser, expect, Page, test } from '@playwright/test';
import { PERTRECHOS } from '../server/scenarios';
import { STARTER_STOCK, StockId } from '../src/game/constants';
import { closePwWelcome, enterGame, me, ships, waitFor } from './helpers';
import { sailTo } from './net';
import { OwnServer, startOwnServer } from './own-server';

const OUT = path.join(__dirname, '..', 'qa-artifacts');
const SIZES = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
  { name: 'mobile-landscape', width: 844, height: 390, mobile: true }
] as const;
type Size = (typeof SIZES)[number];

async function newPage(browser: Browser, vp: Size): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: vp.mobile ? 2 : 1 });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // pistas vistas
  // Un invitado nuevo en cada carga: entra con los pertrechos de bienvenida y con la bienvenida
  await page.addInitScript(() => localStorage.setItem('sea-battle-guest-id', `cap${Math.random().toString(36).slice(2, 10)}`));
  return page;
}

const shot = (page: Page, vp: Size, name: string) => page.screenshot({ path: path.join(OUT, `${vp.name}-pertrechos-${name}.png`) });

// Congela el bucle de frames (como en capture.spec): el lienzo, el HUD y las placas quedan en el último frame pintado
const freeze = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const raf = window.requestAnimationFrame.bind(window);
        raf(() => {
          const queued: FrameRequestCallback[] = [];
          window.requestAnimationFrame = (cb) => (queued.push(cb), 0);
          (window as unknown as { __thaw: () => void }).__thaw = () => {
            window.requestAnimationFrame = raf;
            queued.splice(0).forEach((cb) => raf(cb));
          };
          raf(() => raf(() => resolve()));
        });
      })
  );
const thaw = (page: Page) => page.evaluate(() => (window as unknown as { __thaw: () => void }).__thaw());

test.describe('Capturas de pertrechos @capture', () => {
  let server: OwnServer;
  let starter: OwnServer;
  test.beforeAll(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
    starter = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos-starter' });
  });
  test.afterAll(async () => {
    await server?.kill();
    await starter?.kill();
  });

  // Las cargas de las ranuras de una captura, para el log
  const stockLog = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-pertrecho][data-stock]')].filter((e) => e.offsetParent).map((e) => `${e.dataset.pertrecho} ${e.dataset.stock}`).join(' · ')
    );

  for (const vp of SIZES) {
    // F (D143): la bienvenida al entrar, con las ranuras en los pertrechos de bienvenida (1 carga de cada poder y 20 andanadas)
    test(`F: la bienvenida en ${vp.name} (${vp.width}×${vp.height})`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await newPage(browser, vp);
      try {
        await enterGame(page, starter.url);
        await expect(page.getByTestId('pw-welcome')).toBeVisible();
        await page.waitForTimeout(500); // el fundido de entrada (200 ms) y el primer latido del anillo de oro
        console.log(`F ${vp.name}: ranuras ${await stockLog(page)}`);
        // Las ranuras dicen lo mismo que el texto: 1 carga de cada poder y 20 andanadas de cada munición (STARTER_STOCK)
        const ids = vp.mobile ? (['m-wind', 'm-powder'] as const) : (['btn-wind', 'btn-powder', 'btn-calibrated', 'btn-light'] as const);
        for (const id of ids) await expect(page.getByTestId(id)).toHaveAttribute('data-stock', String(STARTER_STOCK[id.replace(/^(m|btn)-/, '') as StockId]));
        await shot(page, vp, 'F-bienvenida');
      } finally {
        await page.context().close();
      }
    });

    // E (D142): la pestaña con las cifras de la Fragata con todo a N3 y 250 de oro
    test(`E: la pestaña Pertrechos en ${vp.name} (${vp.width}×${vp.height})`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await newPage(browser, vp);
      try {
        await enterGame(page, server.url);
        await closePwWelcome(page);
        if (vp.mobile) await page.getByTestId('m-port').tap();
        else await page.keyboard.press('p');
        await expect(page.getByTestId('shop')).toBeVisible();
        await page.getByTestId('tab-pertrechos').click();
        await expect(page.getByTestId('pw-tab')).toBeVisible();
        await page.waitForTimeout(300);
        await shot(page, vp, 'E-tienda');
      } finally {
        await page.context().close();
      }
    });

    // C (D136) en escritorio y D (D141) en móvil: Viento activo 9 s con 2 cargas, Pólvora en enfriamiento (27 s) con 1 y la
    // calibrada cargada con 13, en el puesto y con el mercante seleccionado (la lámina tiene una Cañonera: el escenario no lleva
    // NPC con IA). Después, la de la ligera: la ligera cargada, su círculo de 95 m con el fantasma de 80 y su icono en el panel
    // del objetivo, y el Viento en sus últimos 3 s. «Se acabó la Bala calibrada» no sale aquí (pide gastar las 13): tiene su
    // captura aparte, «C-se-acabo», con el escenario "pertrechos-out"
    test(`C y D: el estado de AC-276 y el de la ligera en ${vp.name} (${vp.width}×${vp.height})`, async ({ browser }) => {
      test.setTimeout(180_000);
      const page = await newPage(browser, vp);
      try {
        await enterGame(page, server.url);
        await closePwWelcome(page);
        const post = PERTRECHOS.post;
        await sailTo(page, post.x, post.z);
        await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3, 60_000, 250);
        await page.waitForTimeout(1500); // el barco termina de frenar
        const merchant = (await ships(page)).find((s) => s.kind === 'merchant')!;
        await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
        await page.keyboard.press('3');
        // El enfriamiento cuenta desde la activación (45 s): la Pólvora 18 s antes de la captura deja 27 s; el Viento, 6 s antes, 9
        await page.keyboard.press('2');
        await page.waitForTimeout(12_000);
        await page.keyboard.press('1');
        await page.waitForTimeout(6_000);
        await freeze(page);
        const state = await page.evaluate(() =>
          ['wind', 'powder', 'calibrated'].map((k) => {
            const el = document.querySelector<HTMLElement>(`[data-testid="btn-${k}"]`)!;
            return `${k} ${el.dataset.powerState ?? el.dataset.powerBlock ?? (el.getAttribute('aria-pressed') === 'true' ? 'cargada' : 'lista')} ${el.dataset.powerSeconds ?? ''} ×${el.dataset.stock}`;
          })
        );
        console.log(`C/D ${vp.name}: ${state.join(' · ')}`);
        await shot(page, vp, vp.mobile ? 'D-movil' : 'C-hud');
        await thaw(page);
        // La de la ligera, con el Viento en sus últimos 3 s
        await page.keyboard.press('4');
        await page.waitForTimeout(6_500);
        await freeze(page);
        console.log(`C-ligera ${vp.name}: Viento ${await page.getByTestId('btn-wind').getAttribute('data-power-seconds')} s, círculo ${await page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { effectiveRangeM(): number }).effectiveRangeM())} m`);
        await shot(page, vp, vp.mobile ? 'D-movil-ligera' : 'C-ligera');
        await thaw(page);
      } finally {
        await page.context().close();
      }
    });
  }

  // C (D136), AC-271: «Se acabó la Bala calibrada: vuelve la bala rasa» con la última andanada de calibrada, a 70 m del
  // mercante (dentro de los 80 m de la calibrada). El escenario "pertrechos-out" trae 1 sola andanada. La lámina enseña además
  // la ligera cargada y el Viento en sus últimos 3 s: aquí el Viento y la ligera están a 0 (lo que exige el escenario)
  test('C: «Se acabó la Bala calibrada» en desktop (1440×900)', async ({ browser }) => {
    test.setTimeout(150_000);
    const out = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos-out' });
    const vp = SIZES[0];
    const page = await newPage(browser, vp);
    try {
      await enterGame(page, out.url);
      await closePwWelcome(page);
      const at = { x: PERTRECHOS.merchant.x + 70, z: PERTRECHOS.merchant.z };
      await sailTo(page, at.x, at.z);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - at.x, s.z - at.z) < 3, 60_000, 250);
      await page.waitForTimeout(1500); // el barco termina de frenar
      const merchant = (await ships(page)).find((s) => s.kind === 'merchant')!;
      await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
      await page.keyboard.press('3');
      await page.waitForTimeout(300);
      await page.keyboard.press('Space');
      const toast = page.locator('[data-toast-key="ammo-out"]');
      await expect(toast).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(250); // el fundido de entrada del aviso
      await freeze(page);
      const slot = await page.getByTestId('btn-calibrated').evaluate((e) => `${e.getAttribute('data-power-block')} ×${e.getAttribute('data-stock')}`);
      console.log(`C-se-acabo: aviso «${await toast.innerText()}» · calibrada ${slot}`);
      await shot(page, vp, 'C-se-acabo');
      await thaw(page);
    } finally {
      await page.context().close();
      await out.kill();
    }
  });

  // A (D130) y B (D135): el escaparate sintético con los poderes. A: el propio con los 2 poderes, la Capitana Morgana con el
  // Viento en la fase apagada de sus últimos 3 s y la Balandra con la Pólvora (la lámina usa otras clases y familias: lo que se
  // compara es la regla de cada estado, VFX-27 a VFX-29). B: la andanada del propio al pirata con cada munición, en el fogonazo,
  // en vuelo y en el impacto
  for (const vp of SIZES.slice(0, 2)) {
    test(`A y B: el barco potenciado y las andanadas especiales en ${vp.name} (${vp.width}×${vp.height})`, async ({ browser }) => {
      test.setTimeout(180_000);
      const page = await newPage(browser, vp);
      try {
        await enterGame(page, server.url);
        await closePwWelcome(page);
        await page.evaluate(() => {
          const rt = window.__SEA_BATTLE__!.runtime();
          (window as unknown as { __scene: unknown }).__scene = rt.startScene('showcase', { cannonLevel: 3, powers: true });
        });
        await page.waitForTimeout(2000);
        // La fase apagada de los últimos 3 s de la Capitana Morgana (D133): su intensidad a 0,25
        const level = () => page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { view(id: string): { wind: number } | undefined }).view('ally')?.wind ?? -1);
        // La fase dura 250 ms y congelar tarda 2 frames: si al congelar ya cambió, se espera a la siguiente (cada 500 ms)
        for (let tries = 0; ; tries++) {
          await waitFor(level, (w) => w === 0.25, 25_000, 20);
          await freeze(page);
          if ((await level()) === 0.25 || tries === 5) break;
          await thaw(page);
        }
        console.log(`A ${vp.name}: la Capitana Morgana a ${await level()} (fase apagada de los últimos 3 s)`);
        await shot(page, vp, 'A-potenciado');
        await thaw(page);

        // O-311: en B, el foco se corre lo justo para que el número del pirata salga entero con cualquier jitter (en 390×844 el
        // pirata queda a ~37 px del borde derecho, y el número de la Pólvora mide 74). En escritorio no se mueve. A se queda
        // como estaba: la placa de la Capitana Morgana, que es lo que enseña, va a 11 px del borde izquierdo
        const framed = await page.evaluate(() => {
          const rt = window.__SEA_BATTLE__!.runtime();
          const scene = (window as unknown as { __scene: { focus: { x: number }; frameShip(id: string, view: { w: number; ppm: number }): void } }).__scene;
          const x0 = scene.focus.x;
          scene.frameShip('pirate', { w: rt.viewW, ppm: rt.targetPpm() });
          return { dx: scene.focus.x - x0, ppm: rt.targetPpm() };
        });
        console.log(`B ${vp.name}: el foco se corre ${framed.dx.toFixed(2)} m (${(framed.dx * framed.ppm).toFixed(1)} px CSS) para el número del pirata (O-311)`);

        const types = [
          { name: 'rasa', am: undefined, pf: false },
          { name: 'calibrada', am: 'c', pf: false },
          { name: 'ligera', am: 'l', pf: false },
          { name: 'polvora', am: undefined, pf: true }
        ] as const;
        // 95 m a 120 m/s: 0,8 s de vuelo. Los instantes son aproximados (el reloj de la escena avanza con los frames)
        const instants = [
          { name: '1-fogonazo', ms: 60 },
          { name: '2-vuelo', ms: 400 },
          { name: '3-impacto', ms: 820 }
        ];
        // Cada instante con su índice: todas las municiones tiran con los mismos dados en el mismo instante, así que la calibrada
        // nunca enseña menos impactos que la rasa, con cualquier semilla y en cualquier orden (O-275)
        for (const t of types) {
          for (const [k, i] of instants.entries()) {
            await page.waitForTimeout(1500); // que acabe lo de la anterior
            await page.evaluate(([am, pf, instant]) => {
              const scene = (window as unknown as { __scene: { setVolley(s: string, am?: string, pf?: boolean): void; fire(s: string, instant?: number): void } }).__scene;
              scene.setVolley('me', (am as string) || undefined, pf as boolean);
              scene.fire('me', instant as number);
            }, [t.am ?? '', t.pf, k] as const);
            await page.waitForTimeout(i.ms);
            await freeze(page);
            await shot(page, vp, `B-${t.name}-${i.name}`);
            if (i.name === '3-impacto') {
              // O-311: la cifra y su caja (con el barril) en el frame congelado de la captura, y lo que queda hasta el borde derecho
              const nums = await page.evaluate(() =>
                [...document.querySelectorAll<HTMLElement>('[data-float]')]
                  .filter((e) => e.style.display === 'block')
                  .map((e) => {
                    const r = e.querySelector('.wo-float__rise')!.getBoundingClientRect();
                    return { text: e.textContent ?? '', left: r.left, right: r.right, edge: document.documentElement.clientWidth - r.right };
                  })
              );
              console.log(`B ${vp.name} ${t.name} 3-impacto: ${nums.map((n) => `«${n.text}» de x ${n.left.toFixed(1)} a ${n.right.toFixed(1)} px CSS, a ${n.edge.toFixed(1)} del borde derecho`).join('; ') || 'sin número'}`);
            }
            await thaw(page);
          }
        }
        await page.evaluate(() => window.__SEA_BATTLE__!.runtime().stopScene());
      } finally {
        await page.context().close();
      }
    });
  }
});
