// Pantallas pequeñas (1.6): el panel de Opciones en 320×568 y 360×640 (O-367; ART-DIRECTION §20.10, D154), el doble toque en
// la pantalla de niveles (O-360) y en Opciones (O-381), y el motivo de P dentro de ella (O-361; §12.11, D155). Los 3 tamaños de AC-205 los
// mide sound-options.spec.ts, y las cajas de la pantalla de niveles, levels.spec.ts. El motivo del guardado caído, con la BD
// cortada de verdad, va en persistence-db.spec.ts (AC-132)
import { Browser, expect, Page, test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { PORTS } from '../playwright.config';
import { UNDER_FIRE } from '../server/scenarios';
import { OPTIONS_KEY } from '../src/client/options';
import { SOUND_KEY } from '../src/client/sound/settings';
import { closePwWelcome, enterGame, hud, me, PANEL_READY_MS, ships, trackSocket, waitFor } from './helpers';
import { Net, sailTo } from './net';
import { OwnServer, startOwnServer } from './own-server';

const EMPTY = `http://localhost:${PORTS.empty}`;
const OUT = path.join(__dirname, '..', 'qa-artifacts', 'release-1-6', 'pantallas-pequenas');
type Box = [number, number, number, number]; // x, y, ancho, alto
const off = (got: number[], want: readonly number[]) => Math.max(...got.map((v, i) => Math.abs(v - want[i])));

async function enter(browser: Browser, url: string, width: number, height: number, touch = true): Promise<{ page: Page; net: Net }> {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // sin las pistas de primera sesión
  const net = trackSocket(page); // antes de entrar: solo ve los sockets que se abren después
  await enterGame(page, url);
  await closePwWelcome(page);
  net.reset();
  return { page, net };
}

// ---------- O-367 ----------

const SHEET = {
  '320×568': {
    w: 320, h: 568, free: 2.6,
    panel: [0, 315, 320, 253], close: [256, 331, 48, 48], cameras: [[16, 387, 140, 97], [164, 387, 140, 97]],
    mute: [16, 496, 64, 48], down: [88, 496, 48, 48], level: [136, 496, 120, 48], up: [256, 496, 48, 48]
  },
  '360×640': {
    w: 360, h: 640, free: 35,
    panel: [0, 387, 360, 253], close: [296, 403, 48, 48], cameras: [[16, 459, 160, 97], [184, 459, 160, 97]],
    mute: [16, 568, 160, 48], down: [184, 568, 48, 48], level: [232, 568, 64, 48], up: [296, 568, 48, 48]
  }
} as const;
type Sheet = keyof typeof SHEET;

const measureOptions = (page: Page) =>
  page.evaluate(() => {
    const rect = (r: DOMRect): Box => [r.x, r.y, r.width, r.height];
    const box = (id: string) => rect(document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect());
    const textOf = (e: Element) => {
      const g = document.createRange();
      g.selectNodeContents(e);
      return g.getBoundingClientRect();
    };
    const panel = document.querySelector('[data-testid="options-panel"]')!;
    const p = panel.getBoundingClientRect();
    return {
      panel: rect(p), close: box('options-close'), cameras: [box('camera-centered'), box('camera-free')],
      mute: box('sound-switch'), down: box('volume-down'), level: box('volume'), up: box('volume-up'),
      free: p.top - innerHeight * 0.55, // hasta la caja del 10 % central, donde va el barco; < 0, la tapa
      nameToRadio: [...panel.querySelectorAll('.options__camera')].map((c) => c.querySelector('.options__radio')!.getBoundingClientRect().left - textOf(c.querySelector('.options__camera-name')!).right),
      // Un texto fuera de su tarjeta o de su control
      cut: [...panel.querySelectorAll('.options__camera-name, .options__camera-text, .options__mute-name, .options__level-value')]
        .filter((e) => {
          const [t, b] = [textOf(e), e.closest('button, [role="slider"]')!.getBoundingClientRect()];
          return t.left < b.left || t.right > b.right || t.top < b.top || t.bottom > b.bottom;
        })
        .map((e) => e.textContent),
      over: [panel.scrollWidth - panel.clientWidth, panel.scrollHeight - panel.clientHeight],
      page: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight, scrollX, scrollY]
    };
  });

async function checkSheet(page: Page, size: Sheet, state: string): Promise<void> {
  const m = await measureOptions(page);
  const want = SHEET[size];
  const far = {
    panel: off(m.panel, want.panel), close: off(m.close, want.close), centered: off(m.cameras[0], want.cameras[0]), free: off(m.cameras[1], want.cameras[1]),
    mute: off(m.mute, want.mute), down: off(m.down, want.down), level: off(m.level, want.level), up: off(m.up, want.up)
  };
  const label = `${size}, ${state}`;
  console.log(`O-367 ${label}: desvío ${JSON.stringify(far)} px · al centro ${m.free.toFixed(1)} · de los nombres a sus círculos ${m.nameToRadio.map((v) => v.toFixed(1)).join(' y ')}`);
  expect(Object.entries(far).filter(([, v]) => v > 1), `${label}: piezas a más de 1 px de §20.10`).toEqual([]);
  for (const [x, y, w, h] of [m.mute, m.down, m.level, m.up, m.close]) {
    expect(Math.min(w, h), label).toBeGreaterThanOrEqual(48);
    expect(x >= 0 && y >= 0 && x + w <= want.w && y + h <= want.h, `${label}: enteros en la pantalla`).toBe(true);
  }
  expect(Math.min(...m.nameToRadio), label).toBeGreaterThanOrEqual(8);
  expect(m.free, `${label}: el panel no tapa la caja central`).toBeGreaterThanOrEqual(0);
  expect(Math.abs(m.free - want.free), label).toBeLessThanOrEqual(1);
  expect({ cut: m.cut, over: m.over, page: m.page }, label).toEqual({ cut: [], over: [0, 0], page: [0, 0, 0, 0] });
}

async function openSheet(page: Page): Promise<void> {
  await page.getByTestId('options-button').tap();
  await expect(page.getByTestId('options-panel')).toBeVisible();
  await page.waitForTimeout(PANEL_READY_MS); // O-381
}

// Los 3 estados de la lámina: con sonido, silenciado y con el foco en el volumen
async function eachState(page: Page, act: (state: string) => Promise<unknown>): Promise<void> {
  await act('con sonido');
  await page.getByTestId('sound-switch').tap();
  await expect(page.getByTestId('sound-switch')).toHaveAttribute('aria-checked', 'false');
  await act('silenciado');
  await page.getByTestId('sound-switch').tap();
  await page.getByTestId('volume').tap();
  await expect(page.getByTestId('volume')).toBeFocused();
  await act('con el foco');
}

test('O-367: en 320×568 y 360×640 los controles caben enteros y el panel no tapa el barco, en los 3 estados; al girar o cambiar de alto, el panel sigue abierto', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page } = await enter(browser, EMPTY, 320, 568);
  try {
    const panel = page.getByTestId('options-panel');
    for (const size of Object.keys(SHEET) as Sheet[]) {
      await page.setViewportSize({ width: SHEET[size].w, height: SHEET[size].h });
      await openSheet(page);
      await eachState(page, (state) => checkSheet(page, size, state));
      await page.getByTestId('options-close').tap();
      await expect(panel).toHaveCount(0);
    }

    // De 360×800 a 360×640 con el panel abierto, y girar el móvil: es el mismo panel, con la cámara y el volumen elegidos
    await page.setViewportSize({ width: 360, height: 800 });
    await openSheet(page);
    await page.getByTestId('camera-free').tap();
    await page.getByTestId('volume-up').tap();
    await panel.evaluate((e) => (e.dataset.same = 'yes'));
    const state = () =>
      page.evaluate(() => ({
        same: document.querySelector<HTMLElement>('[data-testid="options-panel"]')?.dataset.same,
        free: document.querySelector('[data-testid="camera-free"]')?.getAttribute('aria-checked'),
        volume: document.querySelector('[data-testid="volume"]')?.getAttribute('aria-valuenow'),
        heading: document.querySelectorAll('.options__heading').length
      }));
    const kept = { same: 'yes', free: 'true', volume: '70' };
    expect(await state()).toEqual({ ...kept, heading: 1 });
    expect(off((await measureOptions(page)).panel, [0, 501.5, 360, 298.5])).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 360, height: 640 });
    await expect(page.locator('.options__heading')).toHaveCount(0);
    expect(await state()).toEqual({ ...kept, heading: 0 });
    await checkSheet(page, '360×640', 'tras bajar de 360×800');
    await page.setViewportSize({ width: 844, height: 390 });
    expect(await state()).toEqual({ ...kept, heading: 0 });
    expect(off((await measureOptions(page)).panel, [72, 88, 264, 290])).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.options__heading')).toHaveCount(1);
    expect(await state()).toEqual({ ...kept, heading: 1 });
    expect(off((await measureOptions(page)).panel, [0, 545.5, 390, 298.5])).toBeLessThanOrEqual(1);
  } finally {
    await page.context().close();
  }
});

// ---------- O-360 ----------

// Los toques y los clics van por CDP con su hora puesta: así la separación es la que dice el test aunque la máquina vaya lenta.
// Es la hora que llega a la página como `timeStamp`, la que mira el juego. `opens`: lo que se abre con el 1.º
type Point = [number, number];
type Taps = { __clicks: { at: number; on?: string }[]; __openAt: number };
async function tapper(page: Page, touch: boolean, opens: string) {
  await page.evaluate((id) => {
    const w = window as unknown as Taps;
    window.addEventListener('click', (e) => w.__clicks.push({ at: e.timeStamp, on: (e.target as Element).closest<HTMLElement>('[data-testid]')?.dataset.testid }), true);
    w.__clicks = [];
    new MutationObserver((ms) => {
      if (ms.some((m) => [...m.addedNodes].some((n) => n instanceof HTMLElement && n.dataset.testid === id))) w.__openAt = performance.now();
    }).observe(document.querySelector('.game-root')!, { childList: true, subtree: true });
  }, opens);
  const cdp = await page.context().newCDPSession(page);
  const hit = async ([x, y]: Point, timestamp = Date.now() / 1000, clickCount = 1) => {
    if (touch) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp });
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount, timestamp });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount, timestamp });
    }
  };
  return {
    hit,
    // 2 toques en el mismo punto, separados `gap` ms. Devuelve en qué cae cada uno
    double: async (at: Point, gap: number) => {
      await page.evaluate(() => void ((window as unknown as Taps).__clicks = []));
      const t = Date.now() / 1000;
      await hit(at, t, 1);
      await page.waitForTimeout(gap);
      await hit(at, t + gap / 1000, 2);
      const [first, second] = await waitFor(() => page.evaluate(() => (window as unknown as Taps).__clicks), (c) => c.length === 2, 5000, 50);
      expect(Math.abs(second.at - first.at - gap), `${gap} ms pedidos, ${(second.at - first.at).toFixed(1)} medidos`).toBeLessThanOrEqual(5);
      return [first.on, second.on];
    },
    // Un toque `ms` después de abrirse
    afterOpen: async (at: Point, ms: number) => {
      await page.waitForTimeout(ms);
      await hit(at, await page.evaluate((d) => (performance.timeOrigin + (window as unknown as Taps).__openAt + d) / 1000, ms));
    }
  };
}
const centreOf = async (page: Page, id: string): Promise<Point> => {
  const b = (await page.getByTestId(id).boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
};

for (const touch of [true, false]) {
  test(`O-360: 2 ${touch ? 'toques' : 'clics'} seguidos en el icono dejan abierta la pantalla de niveles; a los 400 ms de abrirse, el velo la cierra, en ${touch ? '390×844' : '1440×900'}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { page, net } = await enter(browser, EMPTY, touch ? 390 : 1440, touch ? 844 : 900, touch);
    try {
      const levels = page.getByTestId('levels');
      const taps = await tapper(page, touch, 'levels');
      const icon = await centreOf(page, 'open-levels');
      for (const gap of [0, 80, 200]) {
        expect(await taps.double(icon, gap), `${gap} ms`).toEqual(['open-levels', 'levels']); // el 2.º cae en el velo
        await page.waitForTimeout(300);
        await expect(levels).toHaveCount(1);
        await page.keyboard.press('KeyN');
        await expect(levels).toHaveCount(0);
      }

      // Con N, Esc y ✕ se cierra sin esperar; con el velo, a los 400 ms de abrirse
      await page.keyboard.press('KeyN');
      await page.keyboard.press('KeyN');
      await expect(levels).toHaveCount(0);
      await page.keyboard.press('KeyN');
      await page.keyboard.press('Escape');
      await expect(levels).toHaveCount(0);
      await taps.hit(icon);
      await expect(levels).toHaveCount(1);
      await taps.afterOpen(icon, 400);
      await expect(levels).toHaveCount(0);
      expect(net.sent).toEqual([]); // ni navega ni selecciona
    } finally {
      await page.context().close();
    }
  });
}

// ---------- O-381 ----------

// Dónde cae el 2.º toque: en vertical, la hoja sale debajo del dedo, y en los demás queda el velo
for (const [w, h, under] of [[320, 568, 'camera-centered'], [360, 640, 'camera-centered'], [390, 844, 'camera-centered'], [844, 390, 'options-scrim'], [1440, 900, 'options-scrim']] as const) {
  test(`O-381: 2 toques seguidos en Opciones dejan el panel abierto, la cámara en «Libre» y lo guardado como estaba; a los 400 ms, todo responde, en ${w}×${h}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const touch = w !== 1440;
    const { page, net } = await enter(browser, EMPTY, w, h, touch);
    try {
      const panel = page.getByTestId('options-panel');
      const press = (id: string) => (touch ? page.getByTestId(id).tap() : page.getByTestId(id).click());
      const saved = () => page.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), [OPTIONS_KEY, SOUND_KEY]);
      const closed = async () => {
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
      };
      await press('options-button');
      await page.waitForTimeout(PANEL_READY_MS);
      await press('camera-free');
      await press('volume-up');
      await closed();
      const before = await saved();
      expect(before).toEqual([expect.stringContaining('"free"'), expect.stringContaining('70')]);

      const taps = await tapper(page, touch, 'options-scrim');
      const button = await centreOf(page, 'options-button');
      net.reset();
      for (const gap of [0, 80, 200]) {
        expect(await taps.double(button, gap), `${gap} ms`).toEqual(['options-button', under]);
        await page.waitForTimeout(400); // el toque perdido tampoco se aplica después
        await expect(panel, `${gap} ms`).toBeVisible();
        await expect(page.getByTestId('camera-free'), `${gap} ms`).toHaveAttribute('aria-checked', 'true');
        expect(await saved(), `${gap} ms`).toEqual(before);
        await closed();
      }
      // La ✕, al instante
      await taps.hit(button);
      await expect(panel).toBeVisible();
      await taps.afterOpen(await centreOf(page, 'options-close'), 0);
      await expect(panel).toHaveCount(0);
      expect(net.sent).toEqual([]);

      // A los 400 ms de abrirse, el velo cierra y «Centrada» se elige
      await taps.hit(button);
      await expect(panel).toBeVisible();
      await taps.afterOpen([w * 0.95, h * 0.3], 400);
      await expect(panel).toHaveCount(0);
      await taps.hit(button);
      await expect(panel).toBeVisible();
      await taps.afterOpen(await centreOf(page, 'camera-centered'), 400);
      await expect(page.getByTestId('camera-centered')).toHaveAttribute('aria-checked', 'true');
      expect(await saved()).toEqual([expect.stringContaining('"centered"'), before[1]]);
    } finally {
      await page.context().close();
    }
  });
}

// ---------- O-361 ----------

const NOTICE = {
  '1440×900': [540, 722, 360, 36],
  '390×844': [16, 792, 358, 36],
  '844×390': [242, 316, 360, 36],
  '360×640': [16, 570, 328, 54],
  '320×568': [16, 498, 288, 54]
} as const satisfies Record<string, Box>;
const ZONE_TEXT = 'El puerto solo abre en la zona segura';
const FIRE_TEXT = /^Bajo fuego: el puerto abre tras (\d+) s sin disparos$/;

const readNotice = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="levels-notice"]');
    const panel = document.querySelector('[data-testid="levels-panel"]');
    if (!el || !panel) return null;
    const b = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('.toast__text')!);
    const t = range.getBoundingClientRect();
    const under = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    const style = getComputedStyle(el);
    return {
      text: el.textContent!, box: [b.x, b.y, b.width, b.height], fire: el.querySelectorAll('svg').length, key: el.dataset.toastKey, border: style.borderLeftColor, background: style.backgroundColor,
      cut: t.left < b.left || t.right > b.right || t.top < b.top || t.bottom > b.bottom || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
      count: document.querySelectorAll('.levels__notice').length,
      passes: !el.contains(under) && panel.contains(under), // el clic pasa a lo que hay debajo
      column: [...document.querySelectorAll('[data-testid="toasts"] .toast')].map((e) => e.textContent).filter((c) => /puerto/.test(c!)),
      left: (window as unknown as { __left: number }).__left
    };
  });
type Notice = NonNullable<Awaited<ReturnType<typeof readNotice>>>;

async function pressP(page: Page): Promise<Notice> {
  // Los segundos de marca que tiene el HUD al pulsar P, que son los que enseña el aviso. Leídos después no valen: una andanada
  // que llega entre medias la renueva (QA180-1)
  await page.evaluate(() => {
    const d = window.__SEA_BATTLE__!;
    const save = () => ((window as unknown as { __left: number }).__left = (d.hud() as { me: { underFireUntil: number } }).me.underFireUntil - d.serverTime());
    window.addEventListener('keydown', save, { capture: true, once: true });
  });
  await page.keyboard.press('KeyP');
  await expect(page.getByTestId('levels-notice')).toBeVisible();
  const n = (await readNotice(page))!;
  expect({ count: n.count, cut: n.cut, passes: n.passes, column: n.column, background: n.background }).toEqual({ count: 1, cut: false, passes: true, column: [], background: 'rgb(11, 26, 36)' });
  return n;
}
async function pressUnderFire(page: Page): Promise<Notice> {
  const n = await pressP(page);
  const s = Number(FIRE_TEXT.exec(n.text)?.[1]);
  expect(Math.abs(s - Math.ceil(n.left)), `«${n.text}», con ${n.left.toFixed(2)} s de marca al pulsar P`).toBeLessThanOrEqual(1);
  expect([n.fire, n.key, n.border]).toEqual([1, 'port-under-fire', 'rgb(255, 122, 122)']);
  return n;
}
const atSize = async (page: Page, size: keyof typeof NOTICE) => {
  const [width, height] = size.split('×').map(Number);
  await page.setViewportSize({ width, height });
};
const goTo = async (page: Page, p: { x: number; z: number }) => {
  await sailTo(page, p.x, p.z);
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - p.x, s.z - p.z) < 4, 60_000, 200);
};
// Atacar al mercante, que no se hunde, renueva la marca con cada andanada. Espera a la de este ataque: que haya marca no basta,
// porque la anterior puede seguir viva (QA180-1). Se mira en el HUD, que la recibe a 10 Hz y es de donde la lee P
async function openFire(page: Page): Promise<void> {
  const merchant = (await ships(page)).find((s) => s.kind === 'merchant')!;
  const before = (await me(page))!.underFireUntil;
  await page.evaluate((id) => window.__SEA_BATTLE__!.runtime().client.attack(id), merchant.id);
  await waitFor(() => hud(page), (h) => (h.me as { underFireUntil: number }).underFireUntil > before, 15_000, 50);
}

test.describe('O-361: con los niveles abiertos, P dice dentro de ellos por qué no abre el puerto', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'under-fire' });
  });
  test.afterAll(async () => server?.kill());

  test('la caja en los 5 tamaños, bajo fuego y fuera de la zona, y al girar el móvil', async ({ browser }) => {
    test.setTimeout(240_000);
    const { page } = await enter(browser, server.url, 1440, 900, false);
    try {
      const panel = page.getByTestId('levels-panel');
      const everySize = async (label: string, check: (size: keyof typeof NOTICE) => Promise<Notice>, oneLine: boolean) => {
        for (const size of Object.keys(NOTICE) as (keyof typeof NOTICE)[]) {
          await atSize(page, size);
          await page.keyboard.press('KeyN');
          await expect(panel).toBeVisible();
          const n = await check(size);
          const [x, y, w, h] = NOTICE[size];
          const want = oneLine ? [x, y + h - 36, w, 36] : [x, y, w, h];
          console.log(`O-361 ${label} en ${size}: ${JSON.stringify(n.box.map((v) => +v.toFixed(1)))} · «${n.text}»`);
          expect(off(n.box, want), `${label} en ${size}: ${n.box} frente a ${want}`).toBeLessThanOrEqual(1);
          await expect(panel).toBeVisible();
          await page.keyboard.press('KeyN');
          await expect(panel).toHaveCount(0);
        }
      };
      await goTo(page, UNDER_FIRE.inside);
      await openFire(page);
      await everySize('bajo fuego', () => pressUnderFire(page), false);

      // Girar el móvil con el aviso a la vista: el mismo aviso, en su caja nueva, y el nivel actual sigue a la vista
      await atSize(page, '390×844');
      await page.keyboard.press('KeyN');
      const before = await pressUnderFire(page);
      await atSize(page, '844×390');
      const turned = await readNotice(page);
      expect(turned?.text).toBe(before.text);
      expect(off(turned!.box, NOTICE['844×390'])).toBeLessThanOrEqual(1);
      expect({ cut: turned!.cut, count: turned!.count }).toEqual({ cut: false, count: 1 });
      expect(await page.evaluate(() => {
        const [c, l] = ['.levels__cell.is-current', '.levels__list'].map((q) => document.querySelector(q)!.getBoundingClientRect());
        return c.top >= l.top - 0.5 && c.bottom <= l.bottom + 0.5;
      })).toBe(true);
      await page.keyboard.press('KeyN');

      await atSize(page, '1440×900');
      await page.evaluate(() => window.__SEA_BATTLE__!.runtime().client.cancelAttack());
      await goTo(page, UNDER_FIRE.outside);
      await everySize('fuera de la zona', async () => {
        const n = await pressP(page);
        expect([n.text, n.fire, n.key, n.border]).toEqual([ZONE_TEXT, 0, undefined, 'rgb(242, 193, 78)']);
        return n;
      }, true);
    } finally {
      await page.context().close();
    }
  });

  test('dura 3,5 s, otra P lo renueva, se va con los niveles, y P abre el puerto cuando ya puede', async ({ browser }) => {
    test.setTimeout(180_000);
    const { page } = await enter(browser, server.url, 1440, 900, false);
    try {
      const [panel, notice] = [page.getByTestId('levels-panel'), page.getByTestId('levels-notice')];
      // Cuándo se pulsa P y cuándo entra y sale el aviso, con el reloj de la página
      await page.evaluate(() => {
        const w = window as unknown as { __log: { what: string; at: number }[] };
        w.__log = [];
        window.addEventListener('keydown', (e) => e.code === 'KeyP' && w.__log.push({ what: 'P', at: performance.now() }), true);
        const is = (n: Node) => n instanceof HTMLElement && n.dataset.testid === 'levels-notice';
        new MutationObserver((ms) => {
          for (const m of ms) {
            if ([...m.addedNodes].some(is)) w.__log.push({ what: 'entra', at: performance.now() });
            if ([...m.removedNodes].some(is)) w.__log.push({ what: 'sale', at: performance.now() });
          }
        }).observe(document.querySelector('.game-root')!, { childList: true, subtree: true });
      });
      const log = () => page.evaluate(() => (window as unknown as { __log: { what: string; at: number }[] }).__log.splice(0));
      await goTo(page, UNDER_FIRE.inside);
      await openFire(page);
      await page.evaluate(() => window.__SEA_BATTLE__!.runtime().client.cancelAttack()); // la marca corre: la 2.ª P enseña otra N

      await page.keyboard.press('KeyN');
      const first = await pressUnderFire(page);
      await page.waitForTimeout(2000);
      const second = await pressUnderFire(page);
      expect(second.text).not.toBe(first.text);
      await expect(notice).toHaveCount(0, { timeout: 8000 });
      await expect(panel).toBeVisible();
      const events = await log();
      const [p1, p2] = events.filter((e) => e.what === 'P');
      const gone = events.at(-1)!;
      console.log(`O-361: «${first.text}» y, ${(p2.at - p1.at).toFixed(0)} ms después, «${second.text}»; se va ${(gone.at - p2.at).toFixed(0)} ms tras la 2.ª P`);
      expect(events.map((e) => e.what)).toEqual(['P', 'entra', 'P', 'sale']); // el mismo aviso: no sale y entra otro
      expect(gone.at - p2.at).toBeGreaterThanOrEqual(3500);
      expect(gone.at - p2.at).toBeLessThanOrEqual(4200);

      // Con el aviso a la vista, N los cierra a la vez: no aparece en ningún otro sitio, ni al volver a abrirlos
      await openFire(page);
      await page.evaluate(() => window.__SEA_BATTLE__!.runtime().client.cancelAttack());
      await pressUnderFire(page);
      await page.keyboard.press('KeyN');
      await expect(panel).toHaveCount(0);
      // Se lee una vez: toHaveCount(0) reintenta, y un aviso de más caducaría solo a los 3,5 s sin que nadie lo viera
      const shown = async () => ({ panel: await notice.count(), anywhere: await page.getByText(FIRE_TEXT).count() });
      await page.waitForTimeout(300);
      expect(await shown()).toEqual({ panel: 0, anywhere: 0 });
      await page.keyboard.press('KeyN');
      await expect(panel).toBeVisible();
      expect(await shown()).toEqual({ panel: 0, anywhere: 0 });

      // Sin la marca, P abre el puerto y cierra los niveles, como siempre
      await waitFor(() => hud(page), (h) => !(h.me as { underFireMark: boolean }).underFireMark, 15_000, 100);
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('shop')).toBeVisible();
      await expect(panel).toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });

  test('capturas frente a las láminas D154 y D155 @capture', async ({ browser }) => {
    test.setTimeout(240_000);
    fs.mkdirSync(OUT, { recursive: true });
    const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `${name.replace(/×/g, 'x').replace(/ /g, '-')}.png`) });
    const { page: sheet } = await enter(browser, EMPTY, 320, 568);
    await goTo(sheet, { x: 0, z: 92 }); // en el agua, como en la lámina: se ve qué tapa el panel
    for (const size of Object.keys(SHEET) as Sheet[]) {
      await sheet.setViewportSize({ width: SHEET[size].w, height: SHEET[size].h });
      await openSheet(sheet);
      await eachState(sheet, async (state) => {
        await sheet.waitForTimeout(300);
        await shot(sheet, `opciones-${size}-${state}`);
      });
      await sheet.getByTestId('options-close').tap();
    }
    await sheet.context().close();

    const { page } = await enter(browser, server.url, 1440, 900, false);
    await goTo(page, UNDER_FIRE.inside);
    await openFire(page);
    for (const size of Object.keys(NOTICE) as (keyof typeof NOTICE)[]) {
      await atSize(page, size);
      await page.keyboard.press('KeyN');
      await page.waitForTimeout(400);
      await pressUnderFire(page);
      await page.waitForTimeout(300); // el fundido de entrada, 200 ms
      await shot(page, `niveles-${size}-bajo-fuego`);
      await page.keyboard.press('KeyN');
    }
    await page.context().close();
  });
});
