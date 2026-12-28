// El control de sonido del panel de Opciones (E22, AC-300; ART-DIRECTION §20.9, lámina D153), con el Web Audio de verdad. Su
// marcado y sus teclas los cubre también src/components/hud/__tests__/sound-controls.test.ts
import { Browser, BrowserContext, expect, Page, test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { PORTS } from '../playwright.config';
import { OPTIONS_KEY } from '../src/client/options';
import { SOUND_KEY } from '../src/client/sound/settings';
import { C2S } from '../src/game/protocol';
import { closePwWelcome, enterGame, PANEL_READY_MS, presetOptions, trackSocket, waitFor } from './helpers';
import { intents } from './net';
import { earCaughtUp, heard, installEar, peakIn, SILENCE, stats, watchConsole } from './sound-page';

test.use({ trace: 'off' }); // como sound.spec.ts

const EMPTY = `http://localhost:${PORTS.empty}`;
const OUT = path.join(__dirname, '..', 'qa-artifacts', 'release-1-5', 'opciones-sonido');

// §20.9, «Qué se recoloca» y «Medidas de la fila»: x, y, ancho, alto
const SPEC = {
  '1440×900': {
    w: 1440, h: 900, touch: false, gap: 16, lines: [2, 3],
    panel: [808, 64, 424, 660], cameras: [[828, 158, 186, 110], [1026, 158, 186, 110]],
    mute: [828, 288, 186, 40], down: [1026, 288, 40, 40], level: [1066, 288, 106, 40], up: [1172, 288, 40, 40]
  },
  '390×844': {
    w: 390, h: 844, touch: true, gap: 81.3, lines: [2, 3],
    panel: [0, 545.5, 390, 298.5], cameras: [[16, 643.5, 175, 116.5], [199, 643.5, 175, 116.5]],
    mute: [16, 772, 175, 48], down: [199, 772, 48, 48], level: [247, 772, 79, 48], up: [326, 772, 48, 48]
  },
  '844×390': {
    w: 844, h: 390, touch: true, gap: 43.8, lines: [1, 1],
    panel: [72, 88, 264, 290], cameras: [[88, 160, 232, 67], [88, 235, 232, 67]],
    mute: [88, 314, 64, 48], down: [160, 314, 48, 48], level: [208, 314, 64, 48], up: [272, 314, 48, 48]
  }
} as const;
type Size = keyof typeof SPEC;

const contextOf = (browser: Browser, size: Size): Promise<BrowserContext> => {
  const { w, h, touch } = SPEC[size];
  return browser.newContext({ viewport: { width: w, height: h }, isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
};
const press = (page: Page, id: string, touch = false) => (touch ? page.getByTestId(id).tap() : page.getByTestId(id).click());
async function openOptions(page: Page, touch = false): Promise<void> {
  await press(page, 'options-button', touch);
  await expect(page.getByTestId('options-panel')).toBeVisible();
  await page.waitForTimeout(PANEL_READY_MS); // O-381
}
async function enter(page: Page): Promise<void> {
  await enterGame(page, EMPTY);
  await closePwWelcome(page);
}
const volumeIs = async (page: Page, volume: number, on = true) => {
  await expect(page.getByTestId('volume')).toHaveAttribute('aria-valuenow', String(volume));
  await expect(page.getByTestId('sound-switch')).toHaveAttribute('aria-checked', String(on));
};
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const running = (page: Page) => waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
const cannons = async (page: Page) => (await stats(page)).counts.cannon;
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid);

// Todo lo que §20.9 mide del panel, de una vez
const measure = (page: Page) =>
  page.evaluate(() => {
    const box = (e: Element) => {
      const r = e.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    };
    const one = (id: string) => box(document.querySelector(`[data-testid="${id}"]`)!);
    const panel = document.querySelector('[data-testid="options-panel"]')!;
    const ring = getComputedStyle(document.querySelector('.options__volume')!);
    const level = document.querySelector('[data-testid="volume"]')!;
    return {
      panel: box(panel),
      cameras: [...document.querySelectorAll('.options__camera')].map(box),
      mute: one('sound-switch'),
      down: one('volume-down'),
      level: one('volume'),
      up: one('volume-up'),
      lines: [...document.querySelectorAll('.options__camera-text')].map((e) => {
        const g = document.createRange();
        g.selectNodeContents(e);
        return new Set([...g.getClientRects()].map((r) => Math.round(r.y))).size;
      }),
      // Un texto que se sale de su pieza
      cut: [...document.querySelectorAll('.options__camera-text, .options__mute, .options__level')].filter((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight).map((e) => e.className),
      bars: [...document.querySelectorAll('.options__bar')].map((e) => ({ h: e.getBoundingClientRect().height, bg: getComputedStyle(e).backgroundColor })),
      number: level.textContent,
      ring: ring.outlineStyle === 'none' ? 'none' : `${ring.outlineWidth} ${ring.outlineOffset}`,
      inner: panel.scrollHeight - panel.clientHeight,
      page: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight, scrollX, scrollY]
    };
  });
type Measured = Awaited<ReturnType<typeof measure>>;
const HOLLOW = 'rgba(0, 0, 0, 0)';
const GOLD = 'rgb(242, 193, 78)';

function checkBoxes(size: Size, state: string, m: Measured): void {
  const want = SPEC[size];
  const far = (got: number[], w: readonly number[]) => Math.max(...got.map((v, i) => Math.abs(v - w[i])));
  const off = Object.entries({
    panel: far(m.panel, want.panel), camera1: far(m.cameras[0], want.cameras[0]), camera2: far(m.cameras[1], want.cameras[1]),
    mute: far(m.mute, want.mute), down: far(m.down, want.down), level: far(m.level, want.level), up: far(m.up, want.up)
  });
  const [x, y, w] = m.panel;
  const gap = size === '390×844' ? y - want.h * 0.55 : size === '844×390' ? want.w * 0.45 - (x + w) : x - want.w * 0.55;
  console.log(`AC-300 (f) ${size}, ${state}: desvío ${JSON.stringify(Object.fromEntries(off.map(([k, v]) => [k, +v.toFixed(2)])))} px · al centro ${gap.toFixed(1)} px`);
  expect(off.filter(([, v]) => v > 1), `${size}, ${state}: piezas a más de 1 px de §20.9`).toEqual([]);
  expect(Math.abs(gap - want.gap)).toBeLessThanOrEqual(1);
  expect(m.inner, 'el panel no se desplaza por dentro').toBeLessThanOrEqual(0);
  expect(m.page, 'la página no se desplaza').toEqual([0, 0, 0, 0]);
  expect(m.lines).toEqual(want.lines);
  expect(m.cut).toEqual([]);
  if (want.touch) for (const b of [m.mute, m.down, m.level, m.up]) expect(Math.min(b[2], b[3])).toBeGreaterThanOrEqual(48);
}
const checkBars = (m: Measured, volume: number, on: boolean) => {
  expect(m.number).toBe(String(volume));
  const tall = m.bars.filter((b) => b.h > 2);
  expect(tall.map((b) => Math.round(b.h))).toEqual(Array.from({ length: volume / 10 }, (_, i) => 6 + i));
  expect(new Set(tall.map((b) => b.bg))).toEqual(new Set([on ? GOLD : HOLLOW]));
};

test.describe('Control de sonido (E22, AC-300)', () => {
  for (const size of Object.keys(SPEC) as Size[]) {
    const { touch } = SPEC[size];
    test(`AC-300 en ${size}: con sonido y en 60 de partida; las cajas de §20.9 en los 3 estados, 10 a 100, y 0 mensajes`, async ({ browser }) => {
      test.setTimeout(120_000);
      const ctx = await contextOf(browser, size);
      try {
        const page = await ctx.newPage();
        const net = trackSocket(page);
        await enter(page);
        net.reset();
        await openOptions(page, touch);
        await expect(page.getByTestId('options-panel').locator('h2')).toHaveText('Opciones');
        await volumeIs(page, 60);
        const on = await measure(page);
        checkBoxes(size, 'con sonido', on);
        checkBars(on, 60, true);
        expect(on.ring).toBe('none');

        await press(page, 'sound-switch', touch);
        await volumeIs(page, 60, false);
        const muted = await measure(page);
        checkBoxes(size, 'silenciado', muted);
        checkBars(muted, 60, false);
        await press(page, 'sound-switch', touch);

        const tapAt = (px: number, py: number) => (touch ? page.touchscreen.tap(px, py) : page.mouse.click(px, py));
        const middle = ([bx, by, bw, bh]: number[]): [number, number] => [bx + bw / 2, by + bh / 2];
        // Tocar la última barra no pone 100: solo da el foco
        const [x, y, w, h] = on.level;
        await tapAt(x + w - 6, y + h - 6);
        const focus = await measure(page);
        await volumeIs(page, 60);
        checkBoxes(size, 'con el foco', focus);
        expect([await focused(page), focus.ring]).toEqual(['volume', '2px 2px']);

        // De 60 a 100, de 100 a 10: un paso por toque, y en los topes no pasa nada
        const walk = async (id: string, values: number[]) => {
          for (const v of values) {
            // En el tope lleva aria-disabled y Playwright no lo pulsaría: el dedo va a su sitio igual
            await tapAt(...middle(on[id === 'volume-up' ? 'up' : 'down']));
            await volumeIs(page, v);
            checkBars(await measure(page), v, true);
          }
        };
        await walk('volume-up', [70, 80, 90, 100, 100]);
        await expect(page.getByTestId('volume-up')).toHaveAttribute('aria-disabled', 'true');
        await walk('volume-down', [90, 80, 70, 60, 50, 40, 30, 20, 10, 10]);
        await expect(page.getByTestId('volume-down')).toHaveAttribute('aria-disabled', 'true');
        checkBoxes(size, 'en 10', await measure(page));
        await page.waitForTimeout(500);
        expect(intents(net)).toEqual([]);
      } finally {
        await ctx.close();
      }
    });
  }

  test('AC-300 (a) y (b): silenciar calla lo que suena en ≤ 100 ms; al cambiar el volumen, 1 cañonazo a ese volumen; silenciado, ninguno', async ({ page }) => {
    await installEar(page);
    await enter(page);
    await openOptions(page);
    await running(page);
    await earCaughtUp(page);
    // (b) un clic, un cañonazo, y más fuerte cuanto más alto
    const peaks: Record<number, number> = {};
    const shoot = async (volume: number, act: () => Promise<void>) => {
      const before = (await cannons(page)).played ?? 0;
      const t = await page.evaluate(() => performance.now());
      await act();
      await waitFor(() => cannons(page), (c) => (c.played ?? 0) > before, 3000, 20);
      await page.waitForTimeout(1300); // dura 1,05 s: el siguiente no se junta con él
      expect((await cannons(page)).played).toBe(before + 1);
      expect((await stats(page)).masterGain).toBeCloseTo((volume / 100) ** 2, 5);
      await earCaughtUp(page);
      peaks[volume] = peakIn(await heard(page), t, Infinity);
    };
    await shoot(70, () => press(page, 'volume-up'));
    // Con el teclado, al soltar
    const before = (await cannons(page)).played ?? 0;
    await page.keyboard.down('End');
    await page.waitForTimeout(300);
    await volumeIs(page, 100);
    expect((await cannons(page)).played).toBe(before);
    await shoot(100, () => page.keyboard.up('End'));
    await shoot(10, () => page.keyboard.press('Home'));
    console.log(`AC-300 (b): pico del cañonazo a 10, 70 y 100: ${[10, 70, 100].map((v) => peaks[v].toFixed(3)).join(', ')}`);
    expect(peaks[10]).toBeGreaterThan(SILENCE);
    expect(peaks[70]).toBeGreaterThan(peaks[10] * 5);
    expect(peaks[100]).toBeGreaterThan(peaks[70]);

    // (a) con el hundimiento (2,7 s) sonando
    await page.keyboard.press('End');
    await page.waitForTimeout(1300);
    await page.evaluate(() => {
      const w = window as unknown as { __mutedAt: number };
      document.querySelector('[data-testid="sound-switch"]')!.addEventListener('click', () => (w.__mutedAt = performance.now()), { capture: true, once: true });
      window.__SEA_BATTLE__!.sound()!.play('sink', true, 0);
    });
    await page.waitForTimeout(500);
    await press(page, 'sound-switch');
    await page.waitForTimeout(700);
    const mutedAt = await page.evaluate(() => (window as unknown as { __mutedAt: number }).__mutedAt);
    const h = await heard(page);
    const lastLoud = Math.max(...h.filter((x) => x.peak >= SILENCE).map((x) => x.at));
    console.log(`AC-300 (a): lo último que se oye, a los ${(lastLoud - mutedAt).toFixed(0)} ms de silenciar`);
    expect(peakIn(h, mutedAt - 200, mutedAt)).toBeGreaterThan(0.01);
    expect(lastLoud - mutedAt).toBeLessThanOrEqual(100);

    // Silenciado, − cambia el volumen, sigue silenciado y no suena
    const quiet = await cannons(page);
    await press(page, 'volume-down');
    await volumeIs(page, 90, false);
    await page.waitForTimeout(500);
    expect(await cannons(page)).toEqual(quiet);
    expect(peakIn(await heard(page), lastLoud + 1, Infinity)).toBeLessThan(SILENCE);
    // Al volver, el volumen elegido, y vuelve a sonar
    await press(page, 'sound-switch');
    await volumeIs(page, 90);
    await running(page);
    expect((await stats(page)).masterGain).toBeCloseTo(0.81, 5);
    await shoot(80, () => press(page, 'volume-down'));
    expect(peaks[80]).toBeGreaterThan(peaks[70]);
  });

  test('AC-300 (c): lo elegido sigue tras recargar y en otra pestaña; sea-battle-options no cambia; un valor roto da los de partida, sin consola', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await contextOf(browser, '1440×900');
    try {
      const page = await ctx.newPage();
      const out = watchConsole(page);
      await enter(page);
      await openOptions(page);
      await press(page, 'camera-free');
      const options = await stored(page, OPTIONS_KEY);
      expect(options).not.toBeNull();
      expect(await stored(page, SOUND_KEY)).toBeNull(); // sin tocar el sonido no se guarda nada
      await press(page, 'volume-down');
      await press(page, 'volume-down');
      await press(page, 'sound-switch');
      expect(JSON.parse((await stored(page, SOUND_KEY))!)).toEqual({ v: 1, on: false, volume: 40 });
      expect(await stored(page, OPTIONS_KEY)).toBe(options);

      const reload = async () => {
        await page.reload();
        await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 60_000 });
        await openOptions(page);
      };
      await reload();
      await volumeIs(page, 40, false);
      const other = await ctx.newPage();
      await enter(other);
      await openOptions(other);
      await volumeIs(other, 40, false);
      await other.close();

      await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"on":false,"vol'), SOUND_KEY);
      await reload();
      await volumeIs(page, 60);
      expect(await stored(page, OPTIONS_KEY)).toBe(options);
      expect([...out.errors(), ...out.audio()]).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test('AC-300 (c): sin almacenamiento, lo elegido vale hasta recargar', async ({ page }) => {
    const out = watchConsole(page);
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get: () => {
          throw new DOMException('bloqueado', 'SecurityError');
        }
      });
    });
    await enter(page);
    await openOptions(page);
    await press(page, 'volume-up');
    await press(page, 'sound-switch');
    await page.getByTestId('options-close').click();
    await openOptions(page);
    await volumeIs(page, 70, false);
    await page.reload();
    await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 60_000 });
    await openOptions(page);
    await volumeIs(page, 60);
    expect(out.errors()).toEqual([]);
  });

  test('AC-300 (d) y (e), en «Libre»: con el foco en el volumen las flechas no mueven la vista ni mandan viewAt; S y Esc siguen; «Restablecer» no toca el sonido', async ({ page }) => {
    await presetOptions(page, 'free');
    const net = trackSocket(page);
    await enter(page);
    await openOptions(page);
    const view = () =>
      page.evaluate(() => {
        const rt = window.__SEA_BATTLE__!.runtime();
        return { mode: rt.freeView.mode as string, x: rt.focusX, z: rt.focusZ };
      });
    net.reset();
    await press(page, 'volume-up');
    expect(await focused(page)).toBe('volume');
    const v0 = await view();
    for (const [key, volume] of [['ArrowUp', 80], ['ArrowRight', 90], ['ArrowDown', 80], ['ArrowLeft', 70]] as const) {
      await page.keyboard.press(key, { delay: 300 });
      await volumeIs(page, volume);
    }
    await page.waitForTimeout(1000); // un viewAt saldría como mucho 1 vez por segundo
    const v1 = await view();
    expect(v1.mode).toBe('follow');
    expect(Math.hypot(v1.x - v0.x, v1.z - v0.z)).toBeLessThanOrEqual(0.5);
    // «Restablecer» no cambia el sonido, y nada de esto manda mensajes
    await press(page, 'options-reset');
    await volumeIs(page, 70);
    expect(intents(net)).toEqual([]);
    // S llega al juego con el foco en el volumen
    await press(page, 'volume-down');
    await page.keyboard.press('KeyS');
    await waitFor(async () => intents(net).map((i) => i.name), (n) => n.length > 0, 3000, 50);
    expect(intents(net).map((i) => i.name)).toEqual([C2S.stop]);
    // Tras un clic en «Sonido», las flechas vuelven a mover la vista
    await press(page, 'sound-switch');
    expect(await focused(page)).not.toBe('volume');
    await page.keyboard.press('ArrowRight', { delay: 800 });
    const v2 = await view();
    expect(v2.mode).toBe('free');
    expect(v2.x - v1.x).toBeGreaterThan(5);
    await volumeIs(page, 60, false);
    // Esc, con el foco en el volumen, cierra el panel
    await press(page, 'volume-up');
    expect(await focused(page)).toBe('volume');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('options-panel')).toHaveCount(0);
  });

  test('§20.9: con un aviso, el panel mide 424 × 682, y tocar el sonido lo quita y cancela la espera; en 1366×633 se desplaza por dentro hasta «Restablecer»', async ({ page }) => {
    await enter(page);
    await openOptions(page);
    await press(page, 'key-stop');
    await page.keyboard.press('KeyR');
    await expect(page.getByTestId('options-notice')).toBeVisible();
    const m = await measure(page);
    expect(Math.max(...m.panel.map((v, i) => Math.abs(v - [808, 64, 424, 682][i])))).toBeLessThanOrEqual(1);
    await press(page, 'volume-up');
    await expect(page.getByTestId('options-notice')).toHaveCount(0);
    await press(page, 'key-stop');
    await expect(page.getByTestId('options-wait-note')).toBeVisible();
    await press(page, 'sound-switch');
    await expect(page.getByTestId('options-wait-note')).toHaveCount(0);

    await page.setViewportSize({ width: 1366, height: 633 });
    const low = await measure(page);
    expect(low.panel[1] + low.panel[3]).toBeLessThanOrEqual(629);
    expect(low.inner).toBeGreaterThan(0);
    expect(low.page).toEqual([0, 0, 0, 0]);
    await page.getByTestId('options-panel').hover();
    await page.mouse.wheel(0, 500);
    await waitFor(async () => (await page.getByTestId('options-reset').boundingBox())!, (b) => b.y + b.height <= 629, 3000, 50);
  });

  // Para comparar con la lámina D153, §2 y §3: los 3 estados en los 3 tamaños, más los topes
  for (const size of Object.keys(SPEC) as Size[]) {
    test(`AC-300: capturas del panel en ${size} @capture`, async ({ browser }) => {
      test.setTimeout(120_000);
      const { touch } = SPEC[size];
      const ctx = await contextOf(browser, size);
      try {
        const page = await ctx.newPage();
        await enter(page);
        await openOptions(page, touch);
        fs.mkdirSync(OUT, { recursive: true });
        const shot = (state: string) => page.screenshot({ path: path.join(OUT, `${size.replace('×', 'x')}-${state}.png`) });
        await shot('con-sonido');
        await press(page, 'sound-switch', touch);
        await shot('silenciado');
        await press(page, 'sound-switch', touch);
        await press(page, 'volume', touch);
        await shot('foco');
        await page.keyboard.press('Home');
        await shot('en-10');
        await page.keyboard.press('End');
        await shot('en-100');
      } finally {
        await ctx.close();
      }
    });
  }
});
