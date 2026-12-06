// Marca de peligro del panel del objetivo (AC-189; ART-DIRECTION §12.10, D77): con una Balandra N1, la cañonera sale
// marcada como «Demasiado fuerte para tu barco» y el pirata no; al comprar Cañones N2 la marca se apaga. Servidor propio
// con el I2 encendido y el escenario "danger" (server/scenarios.ts): la cañonera y el pirata quietos y sin IA, y el oro
// justo de los Cañones N2. En los 3 tamaños de §12
import { BrowserContextOptions, expect, Page, test } from '@playwright/test';
import { DANGER } from '../server/scenarios';
import { DebugShip, enterGame, me, openUpgrades, ships, waitFor } from './helpers';
import { sailTo } from './net';
import { startOwnServer } from './own-server';

type Size = 'desktop' | 'portrait' | 'landscape';
const SIZES: Record<Size, BrowserContextOptions> = {
  desktop: { viewport: { width: 1440, height: 900 } },
  portrait: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  landscape: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
};
// Panel del objetivo de §12: 320 × 72 en escritorio (no cambia con la marca), y en móvil 70 con la marca y 48 sin ella
const FRAME: Record<Size, { w: number; marked: number; plain: number }> = {
  desktop: { w: 320, marked: 72, plain: 72 },
  portrait: { w: 262, marked: 70, plain: 48 },
  landscape: { w: 252, marked: 70, plain: 48 }
};
const DANGER_COLOR = 'rgb(255, 122, 122)'; // --ui-danger
// Dentro de la zona segura (radio 110) y a 54 m de los dos, a tiro del N1 (60 m)
const POST = { x: 0, z: 100 };

type Box = { x: number; y: number; w: number; h: number };
const inside = (a: Box, b: Box) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
const cross = (a: Box, b: Box) => a.w > 0 && b.w > 0 && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Selecciona un barco tocándolo o haciendo clic en él, como el jugador
async function select(page: Page, id: string, touch: boolean) {
  const s = (await ships(page)).find((x) => x.id === id) as DebugShip;
  if (touch) await page.touchscreen.tap(s.screen!.sx, s.screen!.sy);
  else await page.mouse.click(s.screen!.sx, s.screen!.sy);
  await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', id);
}

// El panel del objetivo: su caja, la línea de tipo (con el icono, su estilo y si cabe) y las cajas de sus hijos visibles
async function targetPanel(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const frame = document.querySelector('[data-testid="target-frame"]')!;
    const type = document.querySelector('[data-testid="target-type"]') as HTMLElement;
    const span = type.querySelector('span');
    const svg = type.querySelector('svg');
    const style = getComputedStyle(type);
    const children = Array.from(frame.querySelectorAll('*')).filter((el) => (el as HTMLElement).offsetWidth > 0 || el instanceof SVGElement);
    const blocks = ['player-frame', 'toasts', 'minimap'].flatMap((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      return el ? (id === 'toasts' ? Array.from(el.children).map(box) : [box(el)]) : [];
    });
    return {
      frame: box(frame),
      shown: type.offsetWidth > 0,
      type: type.textContent,
      typeBox: box(type),
      typeFits: type.scrollWidth <= type.clientWidth,
      textFits: !span || span.scrollWidth <= span.clientWidth,
      text: span ? box(span) : null,
      icon: svg ? box(svg) : null,
      color: style.color,
      weight: style.fontWeight,
      size: style.fontSize,
      children: children.map(box),
      blocks
    };
  });
}

// El puesto de cada tamaño en el test del hundimiento: dentro de la zona segura y a ≤ 54 m de la cañonera, el mismo que
// cuando los 3 iban en el mismo servidor
const SINK_POSTS: Record<Size, { x: number; z: number }> = { desktop: POST, portrait: { x: -20, z: 100 }, landscape: { x: -40, z: 98 } };

type Stamped = { at: number; what: string };
type DebugClient = {
  state: string;
  welcome: { shipId: string; playerId: string } | null;
  onState: (l: (s: string) => void) => void;
  onWelcome: (l: (w: { shipId: string; playerId: string }) => void) => void;
};

// O-193: el registro de conexión de la página desde que GameApp crea el cliente (el gancho de depuración aparece en el efecto
// que sigue a crear el runtime, antes del welcome): cada ConnectionState y cada welcome, con la hora de pared. Va como script
// de inicio, así que no toca el juego
const recordConnection = () => {
  const w = window as unknown as { __conn?: Stamped[]; __SEA_BATTLE__?: { runtime: () => unknown } };
  w.__conn = [];
  const timer = setInterval(() => {
    const client = (w.__SEA_BATTLE__?.runtime() as { client?: DebugClient } | undefined)?.client;
    if (!client) return;
    clearInterval(timer);
    const log = (what: string) => w.__conn!.push({ at: Date.now(), what });
    log(`enganchado: ${client.state}${client.welcome ? `, welcome ${client.welcome.shipId}` : ''}`);
    client.onState((s) => log(`estado ${s}`));
    client.onWelcome((welcome) => log(`welcome ${welcome.shipId} (${welcome.playerId})`));
  }, 20);
};

// O-193 (producto, 2026-12-06): la sesión del test, comprobada donde puede fallar. Antes de la orden, la página está
// conectada; la orden llega al servidor (el barco deja su punto); y el id del barco propio no cambia desde ready() hasta el
// final. Si algo de eso falla, el test cae ahí con el motivo, y no 2 min después en otra espera. No repite la orden: una
// reentrada con barco nuevo es un hecho que el test tiene que enseñar
async function openSession(page: Page) {
  const start = await me(page);
  const state = await page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { client: { state: string } }).client.state);
  if (state !== 'connected' || !start) throw new Error(`O-193: la página no está conectada antes de la orden (${state}, barco ${start?.id ?? 'ninguno'})`);
  const ship = async () => {
    const s = await me(page);
    if (s && s.id !== start.id) throw new Error(`O-193: reentrada: ${start.id} → ${s.id}`);
    return s;
  };
  const orderReached = async () => {
    try {
      await waitFor(ship, (s) => !!s && Math.hypot(s.x - start.x, s.z - start.z) > 1, 15_000, 200);
    } catch (err) {
      if ((err as Error).message.startsWith('O-193')) throw err;
      throw new Error(`O-193: la orden no llegó al servidor: ${start.id} sigue en (${start.x.toFixed(1)}, ${start.z.toFixed(1)}) 15 s después del moveTo`);
    }
  };
  return { ship, orderReached };
}

// O-193: al fallar, el volcado de la conexión: los cambios de ConnectionState y los welcome de la página, y las entradas y
// salidas del servidor del test con sus avisos. Va al log y como adjunto (con las últimas 300 líneas del servidor). La página
// puede estar bloqueada: se espera su registro 10 s como mucho
async function dumpConnection(page: Page, serverLog: Stamped[], size: Size) {
  const client = await Promise.race([
    page.evaluate(() => (window as unknown as { __conn?: Stamped[] }).__conn ?? null).catch((e: Error) => `sin registro: ${e.message}`),
    new Promise<string>((resolve) => setTimeout(() => resolve('sin registro: la página no contestó en 10 s'), 10_000))
  ]);
  const server = serverLog.filter((l) => /se unió|salió|lleno|kick|⚠️|❌/i.test(l.what));
  console.log(`O-193 volcado de la conexión (${size}): ${JSON.stringify({ client, server })}`);
  await test.info().attach(`o193-conexion-${size}.json`, { body: JSON.stringify({ size, client, server, serverTail: serverLog.slice(-300) }, null, 1), contentType: 'application/json' });
}

test.describe('Marca de peligro en el objetivo (AC-189)', () => {
  for (const size of ['desktop', 'portrait', 'landscape'] as const) {
    test(`AC-189 en ${size}: con la Balandra N1, la cañonera dice «Demasiado fuerte para tu barco» con el triángulo, cabe y no se sale del panel; el pirata no; tras comprar Cañones N2 desaparece${size === 'desktop' ? '' : ' y el panel vuelve a 48'}`, async ({ browser }) => {
      test.setTimeout(150_000);
      const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_I2: '1', SEA_BATTLE_SCENARIO: 'danger' });
      const ctx = await browser.newContext(SIZES[size]);
      try {
        const page = await ctx.newPage();
        const touch = size !== 'desktop';
        await enterGame(page, server.url);
        await sailTo(page, POST.x, POST.z);
        await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - POST.x, s.z - POST.z) < 4, 45_000, 200);
        await page.waitForTimeout(500);
        const at = (p: { x: number; z: number }) => async () => (await ships(page)).find((s) => Math.hypot(s.x - p.x, s.z - p.z) < 1);
        const gunboat = (await waitFor(at(DANGER.gunboat), (s) => !!s?.screen, 10_000, 100))!;
        const pirate = (await waitFor(at(DANGER.pirate), (s) => !!s?.screen, 10_000, 100))!;
        expect([gunboat.classId, pirate.classId]).toEqual(['gunboat', 'pirate']);
        const frame = FRAME[size];

        await select(page, gunboat.id, touch);
        const marked = await targetPanel(page);
        console.log(`AC-189 marca ${size}: ${JSON.stringify(marked)}`);
        expect(marked).toMatchObject({ shown: true, type: 'Demasiado fuerte para tu barco', typeFits: true, textFits: true, color: DANGER_COLOR, weight: '600', size: touch ? '11px' : '12px' });
        // El triángulo de 12 px al principio de la línea y el texto 4 px después (§12.10). Lo que ocupa, para ux: 182 de 224 px
        // en escritorio y 169 de 206 y de 196 en móvil, medido con las Barlow del juego
        expect(marked.icon).toMatchObject({ w: 12, h: 12 });
        expect(Math.abs(marked.icon!.x - marked.typeBox.x)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(marked.text!.x - (marked.icon!.x + marked.icon!.w + 4))).toBeLessThanOrEqual(0.5);
        console.log(`AC-189 ancho ${size}: ${(marked.text!.x + marked.text!.w - marked.icon!.x).toFixed(1)} de ${marked.typeBox.w.toFixed(1)} px`);
        expect([marked.frame.w, marked.frame.h]).toEqual([frame.w, frame.marked]);
        for (const child of marked.children) expect(inside(child, marked.frame)).toBe(true);
        for (const block of marked.blocks) expect(cross(marked.frame, block)).toBe(false);
        if (touch) {
          // La última línea del panel, bajo la distancia, como el rango de un jugador (D75)
          const row = await page.getByTestId('target-distance').boundingBox();
          expect(marked.typeBox.y).toBeGreaterThan(row!.y);
        }

        await select(page, pirate.id, touch);
        const plain = await targetPanel(page);
        console.log(`AC-189 pirata ${size}: ${JSON.stringify(plain)}`);
        expect(plain.icon).toBeNull();
        expect([plain.frame.w, plain.frame.h]).toEqual([frame.w, frame.plain]);
        if (touch) expect(plain.shown).toBe(false);
        else expect(plain.type).toBe('Pirata · hostil');

        // Cañones N2 en el puerto, con la cañonera seleccionada: la marca se apaga con la mejora, sin cambiar de objetivo
        await select(page, gunboat.id, touch);
        if (touch) await page.getByTestId('m-port').tap();
        else await page.getByTestId('btn-port').click();
        await expect(page.getByTestId('shop')).toBeVisible();
        await openUpgrades(page, 'sloop', touch); // 1.3 (D103): las mejoras de la Balandra, desde su tarjeta
        if (touch) await page.getByTestId('buy-cannons-2').tap();
        else await page.getByTestId('buy-cannons-2').click();
        await expect(page.getByTestId('shop-cannons')).toContainText('Nivel 2/3');
        const boughtAt = Date.now();
        if (touch) await page.getByRole('button', { name: 'Cerrar (Esc)' }).tap();
        else await page.keyboard.press('Escape');
        await expect(page.getByTestId('shop')).toHaveCount(0);
        await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', gunboat.id);
        // O-51: la tienda ve la compra en el acto (client.onPlayer), pero la marca se recalcula en el sync del HUD, cada
        // HUD_SYNC_MS = 100 ms (GameApp.tsx): se espera a que se vaya en vez de leer el panel una vez, y los ms van al log
        await expect.poll(async () => (await targetPanel(page)).icon, { timeout: 2000, intervals: [10] }).toBeNull();
        console.log(`AC-189 la marca se va ${Date.now() - boughtAt} ms después de «Nivel 2/3» (${size})`);
        const after = await targetPanel(page);
        console.log(`AC-189 tras Cañones N2 ${size}: ${JSON.stringify(after)}`);
        expect(after.icon).toBeNull();
        expect([after.frame.w, after.frame.h]).toEqual([frame.w, frame.plain]);
        if (touch) expect(after.shown).toBe(false);
        else expect(after.type).toBe('Cañonera pirata · hostil');
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }

  // D77: la marca se quita al empezar el hundimiento, en el mismo commit en que la distancia pasa a «Hundido». Un test por
  // tamaño, cada uno con su servidor y 1 sola página (O-193, producto 2026-12-06): con las 3 páginas WebGL por CPU en el mismo
  // runner, el hilo de una se bloqueaba varios segundos, y o perdía el socket y volvía a entrar con otro barco, o se saltaba
  // el hundimiento entero (qa-artifacts/o193/DIAGNOSTICO.md). Con un solo atacante, la cañonera se hunde en ≈ 43 s
  for (const size of ['desktop', 'portrait', 'landscape'] as const) {
    test(`AC-189 al hundirse en ${size}: en el commit en que la fila dice «Hundido», la marca ya no está; ${size === 'desktop' ? 'vuelve «Cañonera pirata · hostil»' : 'el panel vuelve a 48'}`, async ({ browser }) => {
      test.setTimeout(360_000);
      const serverLog: Stamped[] = [];
      const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_I2: '1', SEA_BATTLE_SCENARIO: 'danger' }, (text) => {
        for (const line of text.split('\n')) if (line.trim()) serverLog.push({ at: Date.now(), what: line.trim() });
      });
      const ctx = await browser.newContext(SIZES[size]);
      const page = await ctx.newPage();
      await page.addInitScript(recordConnection);
      try {
        const post = SINK_POSTS[size];
        await enterGame(page, server.url);
        const session = await openSession(page);
        await sailTo(page, post.x, post.z);
        await session.orderReached();
        await waitFor(session.ship, (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 4, 45_000, 200);
        await page.waitForTimeout(300);
        const at = async () => (await ships(page)).find((s) => Math.hypot(s.x - DANGER.gunboat.x, s.z - DANGER.gunboat.z) < 1);
        const gunboat = (await waitFor(at, (s) => !!s?.screen, 10_000, 100))!;
        await select(page, gunboat.id, size !== 'desktop');
        await expect(page.locator('[data-testid="target-frame"].is-danger')).toHaveCount(1);
        // Cada commit del HUD (MutationObserver): si la fila dice «Hundido», si está la marca, la línea de tipo y el alto
        await page.evaluate(() => {
          type Rec = { sunk: boolean; danger: boolean; type: string | null; shown: boolean; h: number };
          const w = window as unknown as { __sink: { before: Rec | null; first: Rec | null } };
          w.__sink = { before: null, first: null };
          const read = (): Rec | null => {
            const frame = document.querySelector('[data-testid="target-frame"]');
            if (!frame) return null;
            const type = frame.querySelector<HTMLElement>('[data-testid="target-type"]');
            return {
              sunk: (frame.querySelector('.hud-target__row')?.textContent ?? '').includes('Hundido'),
              danger: frame.classList.contains('is-danger') || !!frame.querySelector('.is-danger'),
              type: type?.textContent ?? null,
              shown: !!type && type.offsetWidth > 0,
              h: frame.getBoundingClientRect().height
            };
          };
          new MutationObserver(() => {
            if (w.__sink.first) return;
            const r = read();
            if (!r) return;
            if (r.sunk) w.__sink.first = r;
            else w.__sink.before = r;
          }).observe(document.querySelector('[data-testid="hud"]')!, { childList: true, subtree: true, attributes: true, characterData: true });
        });
        if (size === 'desktop') await page.keyboard.press('Space');
        else await page.getByTestId('m-attack').tap();
        const sink = await waitFor(
          async () => {
            await session.ship(); // una reentrada durante la espera cae aquí, con su motivo
            return page.evaluate(() => (window as unknown as { __sink: { before: unknown; first: unknown } }).__sink);
          },
          (r) => !!r.first,
          120_000,
          250
        );
        console.log(`AC-189 al hundirse ${size}: ${JSON.stringify(sink)}`);
        const first = sink.first as { danger: boolean; type: string | null; shown: boolean; h: number };
        const before = sink.before as { danger: boolean } | null;
        expect(before?.danger, `${size}: con la cañonera a flote, la marca estaba`).toBe(true);
        expect(first.danger, `${size}: en el commit de «Hundido», sin marca`).toBe(false);
        if (size === 'desktop') expect(first).toMatchObject({ type: 'Cañonera pirata · hostil', shown: true, h: FRAME.desktop.plain });
        else expect(first).toMatchObject({ shown: false, h: FRAME[size].plain });
        expect((await ships(page)).find((s) => s.id === gunboat.id)?.state ?? 'dead').not.toBe('alive');
        await session.ship(); // el mismo barco propio hasta el final
      } catch (err) {
        await dumpConnection(page, serverLog, size);
        throw err;
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }
});
