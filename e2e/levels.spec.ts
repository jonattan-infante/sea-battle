// La pantalla de niveles e insignias (AC-190; ART-DIRECTION §12.11, D78), en los 3 tamaños de §12. La lógica (lo que falta,
// los grupos y una sola ventana a la vez) la cubre src/client/__tests__/levels.test.ts; aquí, la sesión real: cómo se abre y
// se cierra, lo que enseña, las cajas de §12.11 y los frames WebSocket. El reposo con ella abierta (AC-83 y AC-86) va en
// perf.spec.ts. Servidores propios con los escenarios de la XP (server/scenarios.ts)
import { Browser, BrowserContextOptions, expect, Page, test } from '@playwright/test';
import { TARGET_FAN, TARGETS_POINT, VIEW_RETURN, XP_BAIT_POINT } from '../server/scenarios';
import { rankBadgeSvg } from '../src/client/badges';
import { LEVEL_XP, RANKS } from '../src/game/constants';
import { C2S } from '../src/game/protocol';
import { closePwWelcome, enterGame, hud, me, ships, trackSocket, waitFor } from './helpers';
import { intentNames, sailTo } from './net';
import { startOwnServer } from './own-server';

type Size = 'desktop' | 'portrait' | 'landscape';
const SIZES: Record<Size, BrowserContextOptions> = {
  desktop: { viewport: { width: 1440, height: 900 } },
  portrait: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  landscape: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
};
const HINT = 'Niveles e insignias (N)';
const fmt = (n: number) => n.toLocaleString('es-ES');
const markup = (html: string | null) => (html ?? '').replace(/><\/(rect|circle|polygon|path)>/g, '/>');
const sizeless = (svg: string) => svg.replace(/ (width|height)="[\d.]+"(?=[^<]*>)/g, (m, _k, at: number) => (at < svg.indexOf('>') ? '' : m));

// Las cajas de §12.11, en px de la ventana (±1): el contenedor, la tarjeta propia, su insignia y la lista
const BOXES: Record<Size, Record<string, [number, number, number, number]>> = {
  desktop: { panel: [280, 120, 880, 660], own: [306, 206, 828, 88], badge: [318, 218, 64, 64], track: [398, 272, 280, 8], list: [306, 306, 828, 452], close: [1098, 135.5, 44, 44] },
  portrait: { panel: [0, 151.9, 390, 692.1], own: [16, 227.9, 358, 140], badge: [28, 239.9, 48, 48], list: [16, 379.9, 358, 452.1], close: [330, 165.4, 48, 48] },
  landscape: { panel: [16, 16, 812, 358], own: [34, 86, 296, 270], badge: [46, 98, 56, 56], list: [342, 86, 468, 270], close: [762, 23.5, 48, 48] }
};
const SLAB: Record<Size, number> = { desktop: 40, portrait: 32, landscape: 32 };
// Un punto fuera de la pantalla de niveles y sobre el agua: a la izquierda en escritorio, por encima de la hoja y en el margen
const OUTSIDE: Record<Size, [number, number]> = { desktop: [140, 450], portrait: [150, 130], landscape: [7, 200] };

// Todo lo que enseña, de una lectura
async function read(page: Page) {
  return page.evaluate(() => {
    const q = <T extends Element = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)!;
    const text = (id: string) => q(id).textContent;
    const box = (el: Element): [number, number, number, number] => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    };
    const panel = q('levels-panel');
    const list = q('levels-list');
    const inList = (el: Element) => {
      const [a, b] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
      return a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    };
    const cells = [...panel.querySelectorAll<HTMLElement>('[data-testid^="level-"]')];
    // Cada elemento con texto propio: si su texto no cabe en su caja, o su caja se sale de la celda o de la tarjeta
    const texts = [...panel.querySelectorAll<HTMLElement>('*')].filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()));
    const clipped = texts.filter((el) => {
      const holder = (el.closest('[data-testid^="level-"], .levels__rank, [data-testid="levels-own"], header') ?? panel).getBoundingClientRect();
      return el.clientWidth === 0 || el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > holder.right + 0.5;
    });
    return {
      own: { title: text('levels-title-own'), xp: text('levels-xp'), numbers: text('levels-numbers'), level: text('levels-next-level'), rank: text('levels-next-rank'), track: q('levels-track').getAttribute('aria-label') },
      fill: q('levels-track').firstElementChild!.getBoundingClientRect().width / q('levels-track').getBoundingClientRect().width,
      cells: cells.map((c) => ({
        lines: [...c.children].map((l) => l.textContent),
        state: c.dataset.state,
        check: !!c.querySelector('[aria-label="Superado"] svg'),
        here: c.getAttribute('aria-current') === 'true',
        background: getComputedStyle(c).backgroundColor,
        bar: getComputedStyle(c).boxShadow
      })),
      groups: [1, 2, 3, 4, 5].map((r) => {
        const g = q(`levels-group-${r}`);
        return { title: [...g.querySelectorAll('h3 > *')].map((e) => e.textContent), svg: g.querySelector('header svg')!.outerHTML, levels: g.querySelectorAll('[data-testid^="level-"]').length, slab: box(g.querySelector('.levels__slab')!), box: box(g) };
      }),
      hudBadge: document.querySelector('[data-testid="player-badge"] svg')!.outerHTML,
      currentVisible: inList(cells.find((c) => c.dataset.state === 'current')!),
      list: { scroll: list.scrollHeight, client: list.clientHeight, top: list.scrollTop, above: list.classList.contains('has-above'), below: list.classList.contains('has-below') },
      page: [document.scrollingElement!.scrollTop, document.querySelector('.game-root')!.scrollTop, scrollY],
      overflowPage: document.documentElement.scrollHeight - innerHeight,
      clipped: clipped.map((el) => `${el.className || el.tagName}: ${el.scrollWidth} > ${el.clientWidth} «${el.textContent}»`),
      boxes: Object.fromEntries(Object.entries({ panel: 'levels-panel', own: 'levels-own', badge: 'levels-own-badge', track: 'levels-track', list: 'levels-list', close: 'levels-close' }).map(([k, id]) => [k, box(q(id))]))
    };
  });
}
type Read = Awaited<ReturnType<typeof read>>;

// (c) a (g) con una XP: lo propio, los 20 niveles, las 5 insignias, las cajas y que nada se recorta
function expectScreen(r: Read, size: Size, want: { xp: number; level: number; title: string; numbers: string; next: string; rank: string }) {
  const label = `${size}, ${want.xp} XP`;
  expect(r.own, label).toEqual({ title: want.title, xp: `${fmt(want.xp)} XP`, numbers: want.numbers, level: want.next, rank: want.rank, track: want.numbers });
  // (d, f) 20 niveles con los textos de LEVEL_XP y RANKS; ✓ en los pasados, un solo «Estás aquí» y lo que falta en el siguiente
  const unlocks: Record<number, string> = { 5: 'Goleta', 9: 'Navío de línea' };
  expect(r.cells.map((c) => c.lines), label).toEqual(
    LEVEL_XP.map((xp, i) => {
      const missing = xp - want.xp;
      const status = i + 1 === want.level ? ['Estás aquí'] : i + 1 === want.level + 1 ? [missing === 1 ? 'Te falta 1 XP' : `Te faltan ${fmt(missing)} XP`] : [];
      return [`Nivel ${i + 1}`, `${fmt(xp)} XP`, ...status, ...(unlocks[i + 1] ? [unlocks[i + 1]] : [])];
    })
  );
  expect(r.cells.map((c) => c.check), label).toEqual(LEVEL_XP.map((_, i) => i + 1 < want.level));
  // El actual, con 3 señales: el fondo --paper-current, la barra --ui-gold-lo de 4 px y el texto
  expect(r.cells.flatMap((c, i) => (c.here ? [[i + 1, c.background, c.bar]] : [])), label).toEqual([[want.level, 'rgb(243, 217, 140)', 'rgb(184, 134, 43) 4px 0px 0px 0px inset']]);
  expect(r.groups.map((g) => [...g.title, g.levels]), label).toEqual(RANKS.map(({ label: name, fromLevel }) => [name, `Niveles ${fromLevel}–${fromLevel + 3}`, 4]));
  // (e) las 5 insignias: las de la placa, a 32 (24 en móvil), y la del panel del jugador es la de su rango
  const px = size === 'desktop' ? 32 : 24;
  expect(r.groups.map((g) => markup(g.svg)), label).toEqual(RANKS.map((_, i) => rankBadgeSvg((i + 1) as 1 | 2 | 3 | 4 | 5, px)));
  const mine = RANKS.filter((k) => k.fromLevel <= want.level).length;
  expect(sizeless(markup(r.hudBadge)), label).toBe(sizeless(markup(r.groups[mine - 1].svg)));
  // (d) el nivel actual a la vista, y (g) nada recortado, la página sin scroll y, en escritorio, la lista entera
  expect({ visible: r.currentVisible, clipped: r.clipped, page: r.page, over: r.overflowPage }, label).toEqual({ visible: true, clipped: [], page: [0, 0, 0], over: 0 });
  if (size === 'desktop') expect(r.list, label).toEqual({ scroll: r.list.client, client: r.list.client, top: 0, above: false, below: false });
  else expect(r.list.scroll, label).toBeGreaterThan(r.list.client);
  // Las cajas de §12.11, a ±1 px
  const off = Object.entries(BOXES[size]).filter(([k, b]) => b.some((v, i) => Math.abs(v - r.boxes[k][i]) > 1));
  expect(off.map(([k, b]) => ({ [k]: r.boxes[k], esperado: b })), label).toEqual([]);
  expect(r.groups.every((g) => Math.abs(g.slab[2] - SLAB[size]) <= 0.5 && Math.abs(g.slab[3] - SLAB[size]) <= 0.5), label).toBe(true);
  if (size === 'desktop') expect(r.groups.every((g) => Math.abs(g.box[3] - 84) <= 0.5), label).toBe(true);
}

async function newPage(browser: Browser, size: Size, url: string) {
  const ctx = await browser.newContext(SIZES[size]);
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // sin las pistas de primera sesión
  const net = trackSocket(page);
  await enterGame(page, url);
  await closePwWelcome(page);
  return { ctx, page, net };
}

const levels = (page: Page) => page.getByTestId('levels');
const SCRIM_READY_MS = 350; // O-360: en los 300 ms siguientes a abrirla, un clic o un toque fuera no la cierra (small-screens.spec.ts)
const NINE = { xp: 2400, level: 9, title: 'Contramaestre · Nivel 9', numbers: '0 / 900 XP', next: 'Te faltan 900 XP para el nivel 10', rank: 'Te faltan 5600 XP para Teniente (nivel 13)' };

test.describe('Pantalla de niveles e insignias (AC-190)', () => {
  for (const size of ['desktop', 'portrait', 'landscape'] as const) {
    test(`AC-190 en ${size} (a, c a h): con 2400 XP se abre desde el panel y con N, y se cierra con Esc, ✕, N y fuera, sin enviar nada; lo propio, los 20 niveles y las 5 insignias`, async ({ browser }) => {
      test.setTimeout(150_000);
      const touch = size !== 'desktop';
      const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'xp-9' });
      const { ctx, page, net } = await newPage(browser, size, server.url);
      try {
        const press = (id: string) => (touch ? page.getByTestId(id).tap() : page.getByTestId(id).click());
        const before = await me(page);
        net.reset();

        // (a) lo que la abre: el nombre accesible y el title, y en móvil el bloque de 52 × 52 con su marco siempre puesto
        const opener = page.getByRole('button', { name: HINT, exact: true });
        await expect(opener).toHaveAttribute('title', HINT);
        const area = (await opener.boundingBox())!;
        const frame = () => page.getByTestId('open-levels').evaluate((el) => ({ w: getComputedStyle(el, '::before').width, h: getComputedStyle(el, '::before').height, opacity: getComputedStyle(el, '::before').opacity }));
        const side = { desktop: 62, portrait: 42, landscape: 38 }[size];
        console.log(`AC-190 ${size}: bloque ${JSON.stringify(area)}, marco ${JSON.stringify(await frame())}`);
        expect([area.width, area.height]).toEqual(touch ? [52, 52] : [56, 56]);
        expect(await frame()).toEqual({ w: `${side}px`, h: `${side}px`, opacity: touch ? '1' : '0' });
        if (!touch) {
          await expect(page.getByTestId('player-level')).toHaveAttribute('title', HINT);
          for (const id of ['open-levels', 'player-level']) {
            await page.getByTestId(id).hover();
            expect({ ...(await frame()), line: await page.getByTestId('player-level').evaluate((el) => getComputedStyle(el).textDecorationLine) }, id).toMatchObject({ opacity: '1', line: 'underline' });
          }
        }

        // Se abre desde el panel (en móvil, también en la esquina del bloque) y se cierra con Esc
        if (touch) await page.touchscreen.tap(area.x + 2, area.y + 3);
        else await press('open-levels');
        await expect(levels(page)).toBeVisible();
        const r = await read(page);
        console.log(`AC-190 ${size}: ${JSON.stringify({ own: r.own, list: r.list, boxes: r.boxes })}`);
        expectScreen(r, size, NINE);
        if (touch) expect({ above: r.list.above, below: r.list.below }).toEqual({ above: true, below: true });
        expect((await hud(page)).levelsOpen).toBe(true);
        await page.keyboard.press('Escape');
        await expect(levels(page)).toHaveCount(0);
        // Ya cerrada y sin el ratón encima, el clic no deja el foco en el panel: ni marco ni subrayado al seguir con las teclas
        if (!touch) {
          await page.mouse.move(...OUTSIDE.desktop);
          await page.keyboard.press('Tab');
          expect({ ...(await frame()), focus: await page.evaluate(() => document.activeElement?.tagName) }).toMatchObject({ opacity: '0', focus: 'BODY' });
        }

        // Con ✕ (≥ 48 × 48 en móvil), abierta desde «Nivel 9» en escritorio
        await press(touch ? 'open-levels' : 'player-level');
        const close = (await page.getByTestId('levels-close').boundingBox())!;
        if (touch) expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(48);
        await press('levels-close');
        await expect(levels(page)).toHaveCount(0);

        // Con N, otra vez con N, y con un clic o un toque fuera, que solo la cierra
        await page.keyboard.press('KeyN');
        await expect(levels(page)).toBeVisible();
        await page.keyboard.press('KeyN');
        await expect(levels(page)).toHaveCount(0);
        await page.keyboard.press('KeyN');
        await expect(levels(page)).toBeVisible();
        await page.waitForTimeout(SCRIM_READY_MS);
        const [x, y] = OUTSIDE[size];
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await expect(levels(page)).toHaveCount(0);

        // (h) 0 mensajes en todo el rato, y el barco donde estaba
        await page.waitForTimeout(500);
        const after = await me(page);
        expect({ sent: net.sent, selected: (await hud(page)).selectedId, moved: Math.hypot(after!.x - before!.x, after!.z - before!.z) }).toEqual({ sent: [], selected: null, moved: 0 });

        // En móvil la lista se desplaza con el dedo, y la página no (g). El dedo va evento a evento: synthesizeScrollGesture no
        // desplaza nada en esta emulación, tampoco la tienda
        if (touch) {
          await press('open-levels');
          const list = (await page.getByTestId('levels-list').boundingBox())!;
          const start = (await read(page)).list.top;
          const cdp = await ctx.newCDPSession(page);
          const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', dy = 0) =>
            cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: list.x + list.width / 2, y: list.y + list.height / 2 + dy }] });
          await finger('touchStart', -60);
          for (let dy = -60; dy <= 60; dy += 10) {
            await finger('touchMove', dy);
            await page.waitForTimeout(16);
          }
          await finger('touchEnd');
          const moved = await waitFor(() => read(page), (v) => v.list.top < start - 60, 5000, 100);
          console.log(`AC-190 ${size}: la lista, con el dedo, de ${start} a ${moved.list.top} px`);
          expect(moved.page).toEqual([0, 0, 0]);
          // Los fundidos, solo donde hay algo más
          const at = (top: number) => page.getByTestId('levels-list').evaluate(async (el, y) => {
            el.scrollTop = y;
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return [el.classList.contains('has-above'), el.classList.contains('has-below')];
          }, top);
          expect({ top: await at(0), bottom: await at(1e6) }).toEqual({ top: [false, true], bottom: [true, false] });
        }
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }

  // (c, g) Los extremos y las líneas más largas de lo que falta, en los 3 tamaños: la disposición la deciden las mismas media
  // queries que en móvil, así que una página por XP basta
  for (const [scenario, want] of [
    [null, { xp: 0, level: 1, title: 'Grumete · Nivel 1', numbers: '0 / 60 XP', next: 'Te faltan 60 XP para el nivel 2', rank: 'Te faltan 500 XP para Marinero (nivel 5)' }],
    ['xp-5', { xp: 500, level: 5, title: 'Marinero · Nivel 5', numbers: '0 / 300 XP', next: 'Te faltan 300 XP para el nivel 6', rank: 'Te faltan 1900 XP para Contramaestre (nivel 9)' }],
    ['xp-13', { xp: 8000, level: 13, title: 'Teniente · Nivel 13', numbers: '0 / 2500 XP', next: 'Te faltan 2500 XP para el nivel 14', rank: 'Te faltan 13.000 XP para Almirante (nivel 17)' }],
    ['xp-20', { xp: 36_000, level: 20, title: 'Almirante · Nivel 20', numbers: 'Nivel máximo', next: 'Nivel máximo', rank: 'Rango máximo' }]
  ] as const) {
    test(`AC-190 (c a g) con ${want.xp} XP: «${want.rank}» y todo lo demás caben en 1440×900, 390×844 y 844×390, con el nivel actual a la vista al abrir`, async ({ browser }) => {
      test.setTimeout(120_000);
      const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', ...(scenario ? { SEA_BATTLE_SCENARIO: scenario } : {}) });
      const { ctx, page } = await newPage(browser, 'desktop', server.url);
      try {
        for (const size of ['desktop', 'portrait', 'landscape'] as const) {
          await page.setViewportSize(SIZES[size].viewport!);
          await page.keyboard.press('KeyN');
          await expect(levels(page)).toBeVisible();
          const r = await read(page);
          console.log(`AC-190 ${want.xp} XP en ${size}: ${JSON.stringify({ own: r.own, fill: r.fill, list: r.list })}`);
          expectScreen(r, size, want);
          expect(r.fill).toBe(want.level === 20 ? 1 : 0);
          await page.keyboard.press('KeyN');
          await expect(levels(page)).toHaveCount(0);
        }
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }

  test('AC-190 (a, b) en combate: el clic fuera y la 1.ª Esc solo la cierran y el ataque sigue; la 2.ª Esc lo cancela; R y S funcionan con ella abierta', async ({ browser }) => {
    test.setTimeout(120_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'targets' });
    const { ctx, page, net } = await newPage(browser, 'desktop', server.url);
    try {
      await sailTo(page, TARGETS_POINT.x, TARGETS_POINT.z);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - TARGETS_POINT.x, s.z - TARGETS_POINT.z) < 2.5, 45_000, 250);
      const far = TARGET_FAN.find((t) => t.d === 90)!; // fuera de alcance: el ataque queda activo sin hundir a nadie
      const target = (await ships(page)).find((s) => s.kind === 'merchant' && Math.hypot(s.x - far.x, s.z - far.z) < 1)!;
      await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), target.id);
      await page.keyboard.press('Space');
      await waitFor(() => me(page), (s) => s?.targetId === target.id, 5000, 50);
      const state = async () => ({ target: (await me(page))!.targetId, selected: (await hud(page)).selectedId, sent: intentNames(net) });
      const going = { target: target.id, selected: target.id, sent: [] };

      net.reset();
      await page.keyboard.press('KeyN');
      await expect(levels(page)).toBeVisible();
      await page.waitForTimeout(SCRIM_READY_MS);
      await page.mouse.click(...OUTSIDE.desktop);
      await expect(levels(page)).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(await state()).toEqual(going); // ni navega, ni selecciona, ni cancela
      await page.keyboard.press('KeyN');
      await expect(levels(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(levels(page)).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(await state()).toEqual(going);
      await page.keyboard.press('Escape');
      await waitFor(() => me(page), (s) => s?.targetId === null, 5000, 50);
      expect(await state()).toEqual({ target: null, selected: target.id, sent: [C2S.cancelAttack] });

      net.reset();
      await page.keyboard.press('KeyN');
      await page.keyboard.press('KeyR');
      await page.keyboard.press('KeyS');
      await waitFor(async () => intentNames(net), (n) => n.length >= 2, 3000, 50);
      expect(intentNames(net)).toEqual([C2S.repair, C2S.stop]);
      await expect(levels(page)).toBeVisible();
    } finally {
      await ctx.close();
      await server.kill();
    }
  });

  test('AC-190 (a): una sola ventana a la vez, con la tienda y con el panel de opciones en los 2 órdenes; N no abre nada mientras el panel espera una tecla', async ({ browser }) => {
    test.setTimeout(90_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'xp-9' });
    const { ctx, page, net } = await newPage(browser, 'desktop', server.url);
    try {
      await waitFor(async () => (await hud(page)).me as { inSafeZone?: boolean } | null, (m) => !!m?.inSafeZone, 10_000, 100);
      net.reset();
      const open = async () => ({ levels: await levels(page).count(), shop: await page.getByTestId('shop').count(), options: await page.getByTestId('options-panel').count() });
      const step = async (key: string, want: Awaited<ReturnType<typeof open>>) => {
        await page.keyboard.press(key);
        await waitFor(open, (o) => JSON.stringify(o) === JSON.stringify(want), 3000, 50);
      };
      await step('KeyP', { levels: 0, shop: 1, options: 0 });
      await step('KeyN', { levels: 1, shop: 0, options: 0 });
      await step('KeyP', { levels: 0, shop: 1, options: 0 });
      await step('Escape', { levels: 0, shop: 0, options: 0 });
      // Opciones y luego N: la abre y cierra el panel. Mientras el panel espera una tecla, N se rechaza como tecla fija (AC-209)
      const options = page.getByTestId('options-button');
      await options.click();
      await page.getByTestId('key-viewUp').click();
      await page.keyboard.press('KeyN');
      await expect(page.getByTestId('options-notice')).toHaveText('Esa tecla es de Niveles.');
      expect(await open()).toEqual({ levels: 0, shop: 0, options: 1 });
      await step('KeyN', { levels: 1, shop: 0, options: 0 });
      // N y luego Opciones: ni con el botón, que está tapado, ni con un clic encima de él, que solo cierra la de niveles
      await options.evaluate((el: HTMLElement) => el.click());
      await page.waitForTimeout(SCRIM_READY_MS);
      expect(await open()).toEqual({ levels: 1, shop: 0, options: 0 });
      const at = (await options.boundingBox())!;
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      await page.waitForTimeout(200);
      expect(await open()).toEqual({ levels: 0, shop: 0, options: 0 });
      expect(net.sent).toEqual([]);
    } finally {
      await ctx.close();
      await server.kill();
    }
  });

  test('AC-190 (h) en 390×844: la XP que llega con ella abierta sube «Estás aquí» del 8 al 9 sin mover la lista', async ({ browser }) => {
    test.setTimeout(120_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'xp' });
    const { ctx, page } = await newPage(browser, 'portrait', server.url);
    try {
      const post = { x: XP_BAIT_POINT.x, z: XP_BAIT_POINT.z - 45 };
      await sailTo(page, post.x, post.z);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 4, 45_000, 200);
      await page.getByTestId('open-levels').tap();
      const before = await read(page);
      expect([before.own.title, before.own.numbers, before.own.level, before.currentVisible]).toEqual(['Marinero · Nivel 8', '690 / 700 XP', 'Te faltan 10 XP para el nivel 9', true]);
      await page.keyboard.press('Tab'); // las demás teclas siguen funcionando (b): elige el cebo y lo ataca
      await page.keyboard.press('Space');
      const after = await waitFor(() => read(page), (r) => r.own.title === 'Contramaestre · Nivel 9', 30_000, 100);
      console.log(`AC-190 (h): ${JSON.stringify({ before: before.own, after: after.own, top: [before.list.top, after.list.top] })}`);
      expect([after.own.xp, after.own.numbers, after.own.level]).toEqual(['2420 XP', '20 / 900 XP', 'Te faltan 880 XP para el nivel 10']);
      expect(after.cells.flatMap((c, i) => (c.here ? [i + 1] : []))).toEqual([9]);
      expect(after.list.top).toBe(before.list.top);
    } finally {
      await ctx.close();
      await server.kill();
    }
  });

  test('AC-190 (a): al hundirse el barco propio se cierra y sale la tarjeta de muerte, y N no la abre encima', async ({ browser }) => {
    test.setTimeout(120_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'view-return' });
    const { ctx, page } = await newPage(browser, 'desktop', server.url);
    try {
      const post = { x: VIEW_RETURN.pirate.x, z: VIEW_RETURN.pirate.z - 32 };
      await sailTo(page, post.x, post.z);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 4, 30_000, 200);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space'); // atacar quita la protección: la 3.ª andanada del pirata hunde
      await page.keyboard.press('KeyN');
      await expect(levels(page)).toBeVisible();
      await expect(page.getByTestId('death-card')).toBeVisible({ timeout: 40_000 });
      await expect(levels(page)).toHaveCount(0);
      await page.keyboard.press('KeyN');
      await page.waitForTimeout(300);
      await expect(levels(page)).toHaveCount(0);
    } finally {
      await ctx.close();
      await server.kill();
    }
  });
});
