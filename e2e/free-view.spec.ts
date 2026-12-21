// Vista libre (E13, GDD §5): AC-116 arrastre y clic (ratón y un dedo), AC-117 minimapa, AC-118 flechas, AC-119 vuelta al
// seguimiento (C, daño, muerte y reaparición), AC-120 clic lejos y límite del mapa, AC-122 lo que se mira está vivo y
// AC-123 envíos del cliente. La máquina de estados la cubre src/client/__tests__/free-view.test.ts; aquí, la sesión real
import { expect, Page } from '@playwright/test';
import { io, Socket } from 'socket.io-client';
import { MAP_HALF_SIZE } from '../src/game/constants';
import { C2S, S2C } from '../src/game/protocol';
import type { ServerFrame, ShipSnapshot } from '../src/game/types';
import { EDGE_ATTACK, VIEW_RETURN } from '../server/scenarios';
import { PORTS } from '../playwright.config';
import { cadence, msBound } from './frame-rule';
import { clerkSettled, enterGame, hud, me, MIN_FRAME_MS, presetOptions, ships, slowFrames, trackSocket, waitFor } from './helpers';
import { intents } from './net';
import { startOwnServer } from './own-server';
import { test } from './gpu-cadence'; // AC-235 (d): la cadencia de los @gpu en el runner macOS

type Point = { x: number; z: number };

// Servidor sin NPC (SEA_BATTLE_NPCS=0; el escenario shipyard solo da el oro del Bergantín, server/scenarios.ts): AC-116 mide
// el umbral de 12 px entre arrastrar y hacer clic, y un barco bajo el punto del clic lo convertiría en una selección (O-155)
const EMPTY = `http://localhost:${PORTS.empty}`;
const POLL = { timeout: 10_000 }; // el tope de las esperas a un frame (QA-75 O-9, QA-76 O-156)

const camera = (page: Page) =>
  page.evaluate(() => {
    const rt = window.__SEA_BATTLE__!.runtime();
    return { mode: rt.freeView.mode, x: rt.focusX, z: rt.focusZ, ppm: rt.ppm, sinT: rt.sinT, w: rt.viewW, h: rt.viewH };
  });
const sentOf = (net: ReturnType<typeof trackSocket>, name: string) => intents(net).filter((i) => i.name === name);

// O-155. El barco propio es el único del servidor: el de un test anterior sigue 10 s en su amarre tras desconectarse
// (DISCONNECT_GRACE) y podría quedar bajo el punto del clic. Se espera a que salga (≤ 15 s) antes de medir nada
async function othersAround(page: Page): Promise<string[]> {
  const mine = await me(page);
  return (await ships(page)).filter((s) => s.id !== mine?.id).map((s) => `${s.kind} ${s.id}`);
}
const aloneInPort = (page: Page) =>
  expect.poll(() => othersAround(page), { message: 'O-155: en el servidor sin NPC, ningún barco más que el propio', timeout: 15_000 }).toEqual([]);
// El barco que seleccionaría un clic (touch = false) o un toque (true) en ese punto: null es agua (runtime.ts, pick)
const pickAt = (page: Page, x: number, y: number, touch: boolean) =>
  page.evaluate(([px, py, t]) => window.__SEA_BATTLE__!.runtime().pick(px, py, t), [x, y, touch] as const);

// El foco de la cámara solo cambia en un frame (runtime.ts, updateCamera): la distancia del foco a un punto, para sondearla
const focusDistance = async (page: Page, p: Point) => {
  const c = await camera(page);
  return Math.hypot(c.x - p.x, c.z - p.z);
};

// AC-123: no queda ningún centro de la vista por enviar (FreeView.dirty) y el último viewAt que salió es el centro de la vista
// (redondeado a 0,01 m, game-client.ts). El pendiente sale en un frame (FreeView.update), y el del clic en el minimapa, en el
// manejador, que espera a que termine el frame en curso
async function viewAtSettled(page: Page, net: ReturnType<typeof trackSocket>): Promise<boolean> {
  const fv = await page.evaluate(() => {
    const v = window.__SEA_BATTLE__!.runtime().freeView as unknown as { dirty: boolean; center: { x: number; z: number } };
    return { dirty: v.dirty, center: { ...v.center } };
  });
  const last = sentOf(net, C2S.viewAt).at(-1)?.data as Point | null | undefined;
  return !fv.dirty && !!last && Math.abs(last.x - fv.center.x) <= 0.006 && Math.abs(last.z - fv.center.z) <= 0.006;
}

// Un punto de agua lejos del barco y del HUD: a la derecha y un poco abajo del centro (la mitad derecha no tiene paneles
// entre y = 280 y la barra de acciones)
const waterPoint = async (page: Page) => {
  const c = await camera(page);
  return { x: c.w / 2 + 220, y: c.h / 2 + 60 };
};

// Centra la vista con el minimapa en un punto del mundo (AC-117), en coordenadas del canvas del minimapa
async function minimapCenter(page: Page, p: Point): Promise<void> {
  const box = (await page.getByTestId('minimap').locator('canvas').boundingBox())!;
  await page.mouse.click(box.x + ((p.x + MAP_HALF_SIZE) / (2 * MAP_HALF_SIZE)) * box.width, box.y + ((p.z + MAP_HALF_SIZE) / (2 * MAP_HALF_SIZE)) * box.height);
}

// Un frame de la vuelta al seguimiento (AC-119): ms desde t0 con la marca de requestAnimationFrame, que es el inicio del frame y no lo que tarda en pintarse (O-64), si el barco propio está en el 10 % central (AC-23) y el modo de la vista
type CentredFrame = { t: number; inside: boolean; mode: string };
const offFrames = (frames: CentredFrame[]) => frames.filter((f) => f.t >= 300 && (!f.inside || f.mode !== 'follow')); // lo que promete AC-119, sin margen en ms
const describeFrames = (fs: CentredFrame[]) => `${fs.length} frames en ${fs.at(-1)!.t.toFixed(0)} ms, cada ${Math.min(...fs.slice(1).map((f, i) => f.t - fs[i].t)).toFixed(0)}–${Math.max(...fs.slice(1).map((f, i) => f.t - fs[i].t)).toFixed(0)} ms; ${fs.filter((f) => f.t >= 300).length} desde los 300 ms; dentro desde los ${fs.find((f) => f.inside)?.t.toFixed(0) ?? '—'} ms`;
// Pulsa una tecla desde la página y apunta cada frame de los `ms` siguientes. t0 va justo después del keydown, cuyo manejador ya empezó la vuelta (GameApp.tsx): t0 ≥ returnAt
const pressAndWatchCentred = (page: Page, code: string, ms: number) =>
  page.evaluate(
    ([key, windowMs]) =>
      new Promise<CentredFrame[]>((resolve) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: key }));
        const t0 = performance.now();
        const frames: CentredFrame[] = [];
        const tick = (ts: number) => {
          const dbg = window.__SEA_BATTLE__!;
          const s = dbg.me() as { x: number; z: number } | null;
          const p = s && dbg.runtime().project(s.x, s.z);
          const inside = !!p && Math.abs(p.sx - innerWidth / 2) <= 0.05 * innerWidth && Math.abs(p.sy - innerHeight / 2) <= 0.05 * innerHeight;
          frames.push({ t: ts - t0, inside, mode: dbg.runtime().freeView.mode });
          if (ts - t0 < windowMs) requestAnimationFrame(tick);
          else resolve(frames);
        };
        requestAnimationFrame(tick);
      }),
    [code, ms] as const
  );

test.describe('Vista libre (E13)', () => {
  test.beforeEach(({ page }) => presetOptions(page, 'free')); // E18: la vista libre es la cámara «Libre» (AC-207)

  test('AC-116: arrastrar más de 12 px desplaza la vista con el puntero y no envía ningún moveTo; soltar antes navega con 1', async ({ page }) => {
    const net = trackSocket(page); // antes de entrar: el WebSocket se abre al conectar y no se ve el que ya existe
    await enterGame(page, EMPTY);
    await aloneInPort(page);
    const start = await camera(page);
    const p = await waterPoint(page);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x - 124, p.y - 62, { steps: 12 });
    await page.mouse.up();
    const want = { x: start.x + 124 / start.ppm, z: start.z + 62 / (start.ppm * start.sinT) };
    // O-156: el foco sigue al arrastre en el siguiente frame; se sondea con las mismas cotas que se afirman después
    await expect
      .poll(async () => { const c = await camera(page); return c.mode === 'free' && Math.abs(c.x - want.x) <= 1 && Math.abs(c.z - want.z) <= 1; }, { message: 'AC-116: el foco a ±1 m del arrastre', ...POLL })
      .toBe(true);
    const dragged = await camera(page);
    console.log(`AC-116 ratón: foco ${start.x.toFixed(1)}, ${start.z.toFixed(1)} → ${dragged.x.toFixed(1)}, ${dragged.z.toFixed(1)} (esperado ${want.x.toFixed(1)}, ${want.z.toFixed(1)}) · modo ${dragged.mode}`);
    expect(dragged.mode).toBe('free');
    expect(Math.abs(dragged.x - want.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(dragged.z - want.z)).toBeLessThanOrEqual(1);
    expect(sentOf(net, C2S.moveTo)).toHaveLength(0);

    // Un clic con 8 px de temblor sigue siendo un clic: exactamente 1 moveTo. Antes, ningún barco bajo el punto del clic, ni
    // al bajar ni al soltar (O-155)
    expect(await pickAt(page, p.x, p.y, false), 'O-155: un barco bajo el punto del clic').toBeNull();
    expect(await pickAt(page, p.x + 8, p.y, false), 'O-155: un barco bajo el punto donde se suelta').toBeNull();
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 8, p.y, { steps: 2 });
    await page.mouse.up();
    await waitFor(async () => sentOf(net, C2S.moveTo).length, (n) => n >= 1, 3000, 50);
    await page.waitForTimeout(200);
    expect(sentOf(net, C2S.moveTo)).toHaveLength(1);
  });

  test('AC-117: un clic en el minimapa centra la vista en ese punto (±5 m) sin enviar ningún moveTo', async ({ page }) => {
    const net = trackSocket(page); // antes de entrar: el WebSocket se abre al conectar y no se ve el que ya existe
    await enterGame(page);
    await minimapCenter(page, { x: 250, z: -250 });
    await expect.poll(async () => { const f = await camera(page); return Math.hypot(f.x - 250, f.z + 250); }, { message: 'AC-117 no pone tiempo: el foco a ≤ 5 m de (250, −250), con un tope de holgura (QA-75 O-9)', timeout: 10_000 }).toBeLessThanOrEqual(5);
    const c = await camera(page);
    console.log(`AC-117: foco tras el clic en el minimapa ${c.x.toFixed(1)}, ${c.z.toFixed(1)} (punto 250, −250) · modo ${c.mode}`);
    expect(c.mode).toBe('free');
    expect(Math.hypot(c.x - 250, c.z + 250)).toBeLessThanOrEqual(5);
    expect(sentOf(net, C2S.moveTo)).toHaveLength(0);
  });

  test('AC-118: 2 s con una flecha pulsada mueven la vista 300 ±30 m; S detiene el barco y no mueve la vista @gpu', async ({ page }) => {
    const net = trackSocket(page); // antes de entrar: el WebSocket se abre al conectar y no se ve el que ya existe
    await enterGame(page);
    // O-295: los 2 s de flecha (distancia por tiempo de pared), con Clerk fuera de `loading`
    await clerkSettled(page, 'AC-118');
    const start = await camera(page);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(2000);
    await page.keyboard.up('ArrowUp');
    await page.waitForTimeout(100);
    const moved = await camera(page);
    const d = start.z - moved.z; // arriba en pantalla es −Z
    console.log(`AC-118: ${d.toFixed(1)} m hacia arriba en 2 s (en X ${(moved.x - start.x).toFixed(2)} m)`);
    expect(Math.abs(d - 300)).toBeLessThanOrEqual(30);
    expect(Math.abs(moved.x - start.x)).toBeLessThanOrEqual(1);
    await page.keyboard.press('KeyS');
    await page.waitForTimeout(300);
    const after = await camera(page);
    expect(sentOf(net, C2S.stop)).toHaveLength(1);
    expect(Math.hypot(after.x - moved.x, after.z - moved.z)).toBeLessThanOrEqual(0.5);
  });

  test('AC-119 (C): con C la cámara vuelve al barco en ≤ 300 ms y el barco queda en el 10 % central', async ({ page }) => {
    await enterGame(page);
    // O-295: la vuelta con C (frames desde los 300 ms), con Clerk fuera de `loading`
    await clerkSettled(page, 'AC-119 (C)');
    const ship = (await me(page))!;
    await minimapCenter(page, { x: -300, z: 300 });
    // O-156: el foco salta al punto del minimapa en el siguiente frame; sin esperarlo, la C podría salir con la vista aún
    // sobre el barco y la vuelta no mediría nada
    await expect.poll(() => focusDistance(page, { x: -300, z: 300 }), { message: 'AC-119 (C): el foco en el punto del minimapa (±5 m)', ...POLL }).toBeLessThanOrEqual(5);
    expect(Math.hypot(-300 - ship.x, 300 - ship.z)).toBeGreaterThan(300);
    expect((await camera(page)).mode).toBe('free');
    const frames = await pressAndWatchCentred(page, 'KeyC', 800);
    console.log(`AC-119 (C): ${describeFrames(frames)}`);
    const late = frames.filter((f) => f.t >= 300);
    expect(offFrames(frames), 'desde los 300 ms de la C, frames con el barco fuera del 10 % central o sin seguirlo').toEqual([]);
    expect(late.length, 'frames desde los 300 ms').toBeGreaterThan(0);
    expect(frames.at(-1)!.mode).toBe('follow');
  });

  test('AC-120: a 400 m del barco, un clic en el agua navega hasta allí (1 moveTo) y el centro de la vista no sale de ±500 m', async ({ page }) => {
    const net = trackSocket(page); // antes de entrar: el WebSocket se abre al conectar y no se ve el que ya existe
    await enterGame(page);
    const ship = (await me(page))!;
    const far = { x: Math.max(-450, Math.min(450, ship.x + 400)), z: ship.z };
    await minimapCenter(page, far);
    // O-156 (QA-76 §13.2): la vista solo se mueve en un frame, y en la CI hubo huecos de 508 y 766 ms entre frames
    await expect.poll(() => focusDistance(page, ship), { message: 'AC-120: el foco a ≥ 350 m del barco', ...POLL }).toBeGreaterThanOrEqual(350);
    const c = await camera(page);
    const p = { x: c.w / 2 + 40, y: c.h / 2 + 40 };
    const target = await page.evaluate(([sx, sy]) => window.__SEA_BATTLE__!.runtime().screenToWorld(sx, sy)!, [p.x, p.y]);
    await page.mouse.click(p.x, p.y);
    await waitFor(async () => sentOf(net, C2S.moveTo).length, (n) => n >= 1, 3000, 50);
    await page.waitForTimeout(200);
    const sent = sentOf(net, C2S.moveTo);
    console.log(`AC-120: vista en ${c.x.toFixed(0)}, ${c.z.toFixed(0)} (barco en ${ship.x.toFixed(0)}, ${ship.z.toFixed(0)}) · moveTo ${JSON.stringify(sent.map((s) => s.data))} · punto ${target.x.toFixed(1)}, ${target.z.toFixed(1)}`);
    expect(Math.hypot(c.x - ship.x, c.z - ship.z)).toBeGreaterThanOrEqual(350);
    expect(sent).toHaveLength(1);
    const m = sent[0].data as Point;
    expect(Math.hypot(m.x - target.x, m.z - target.z)).toBeLessThanOrEqual(1);

    // Arrastrar más allá del borde: el centro se queda en ±MAP_HALF_SIZE
    await minimapCenter(page, { x: 480, z: 0 });
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1200); // como mínimo, 1,2 s empujando hacia el borde
    // O-156: el foco avanza en cada frame; se sigue pulsando hasta ver el centro en el borde (≤ 10 s), y después se afirma
    await expect.poll(async () => (await camera(page)).x, { message: 'AC-120: el centro llega al borde con la flecha pulsada', ...POLL }).toBeGreaterThan(MAP_HALF_SIZE - 1);
    await page.keyboard.up('ArrowRight');
    const edge = await camera(page);
    console.log(`AC-120: con la flecha hacia el borde, el centro queda en ${edge.x.toFixed(1)}, ${edge.z.toFixed(1)}`);
    expect(edge.x).toBeLessThanOrEqual(MAP_HALF_SIZE);
    expect(edge.x).toBeGreaterThan(MAP_HALF_SIZE - 1);
  });

  test('AC-123: con la vista libre quieta, 10 s sin mensajes; arrastrando, ≤ 2 viewAt/s; al volver, 1 viewAt(null)', async ({ page }) => {
    test.setTimeout(60_000);
    const net = trackSocket(page); // antes de entrar: el WebSocket se abre al conectar y no se ve el que ya existe
    await enterGame(page);
    await minimapCenter(page, { x: 200, z: 200 });
    // Sale el viewAt del clic (O-156: el manejador espera a que termine el frame en curso, que en la CI llegó a 766 ms)
    await expect.poll(() => viewAtSettled(page, net), { message: 'AC-123: el viewAt del clic en el minimapa', ...POLL }).toBe(true);
    net.reset();
    await page.waitForTimeout(10_000);
    const still = intents(net);
    const p = await waterPoint(page);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    const t0 = Date.now();
    for (let i = 1; i <= 40; i++) {
      await page.mouse.move(p.x - i * 5, p.y - i * 2);
      await page.waitForTimeout(50);
    }
    await page.mouse.up();
    const dragMs = Date.now() - t0;
    // El último centro pendiente sale en un frame (O-156): se espera a verlo en la red en lugar de 700 ms fijos
    await expect.poll(() => viewAtSettled(page, net), { message: 'AC-123: el último centro pendiente del arrastre', ...POLL }).toBe(true);
    const dragging = sentOf(net, C2S.viewAt);
    net.reset();
    await page.keyboard.press('KeyC');
    // El viewAt(null) sale en el manejador de la C, tras el frame en curso (O-156); después, la misma ventana de 600 ms en la
    // que no puede salir ningún otro mensaje
    await expect.poll(() => intents(net).length, { message: 'AC-123: el viewAt(null) al volver', ...POLL }).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(600);
    const back = intents(net);
    console.log(`AC-123: quieta ${still.length} mensajes en 10 s · arrastrando ${dragging.length} viewAt en ${dragMs} ms · al volver ${JSON.stringify(back)}`);
    expect(still).toEqual([]);
    expect(dragging.length).toBeGreaterThanOrEqual(2);
    expect(dragging.length).toBeLessThanOrEqual(Math.ceil(dragMs / 500) + 1);
    expect(back).toEqual([{ name: C2S.viewAt, data: null }]);
  });

  test('AC-119 (daño, muerte y reaparición): cada uno devuelve la cámara al barco en ≤ 300 ms @gpu', async ({ page }) => {
    test.setTimeout(120_000);
    if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS); // el control de O-357 (1): frames largos, como el runner
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'view-return' });
    try {
      await enterGame(page, server.url);
      // Al borde de la zona segura, frente al pirata del escenario (32 m), y a por él: atacar quita la protección. Llegan
      // andanadas cada ~4,6 s: la 1.ª enseguida, la 2.ª daña y la 3.ª hunde (server/__tests__/scenarios.test.ts)
      const post = { x: 0, z: VIEW_RETURN.pirate.z - 32 };
      await page.evaluate(([x, z]) => window.__SEA_BATTLE__!.runtime().client.moveTo(x, z), [post.x, post.z]);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 4, 30_000, 200);
      const hp0 = (await me(page))!.hp;
      // O-295: las 3 vueltas en ≤ 300 ms, con Clerk fuera de `loading`. Va antes del ataque: con el combate en marcha, la 3.ª
      // andanada hundía el barco durante la espera y la vuelta por daño no llegaba nunca (run 47743440802). Y después de hp0: la
      // protección de aparición (15 s) puede caducar mientras espera, y entonces el pirata dispara ya; esa es la 1.ª andanada
      await clerkSettled(page, 'AC-119 (daño, muerte y reaparición)');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await waitFor(() => me(page), (s) => !!s && s.hp < hp0, 10_000, 50); // la 1.ª andanada, todavía en seguimiento

      // Entra en vista libre: con el minimapa si está a flote; hundido, el HUD no recibe el puntero y van las flechas
      const goFree = async () => {
        for (let i = 0; i < 5; i++) {
          const s = await me(page);
          if (s && s.state === 'alive') await minimapCenter(page, { x: -300, z: -300 });
          else {
            await page.keyboard.down('ArrowLeft');
            await page.waitForTimeout(300);
            await page.keyboard.up('ArrowLeft');
          }
          if ((await camera(page)).mode === 'free') return;
        }
        throw new Error('no entró en vista libre');
      };
      // Cada frame de los 800 ms desde el suceso, como en pressAndWatchCentred. O-357 (1): t0 es el mensaje del servidor que lo
      // trae (este listener corre después del de runtime.ts, que ya empezó la vuelta: t0 ≥ returnAt), y no el primer frame en que
      // se ve: el daño y la muerte se ven 100 ms después (INTERPOLATION_DELAY_MS); la reaparición, en el frame siguiente, porque
      // el barco vuelve con una sola muestra. Se aserta siempre la regla en frames (O-64); los ≤ 300 ms, solo si la ventana pasa
      // la vara de O-280, y si no, van a una anotación «NO VERIFICADA en ms»
      type Cause = 'daño' | 'muerte' | 'reaparición';
      const measure = async (cause: Cause) => {
        const frames = await page.evaluate(
          (what: Cause) =>
            new Promise<CentredFrame[]>((resolve) => {
              const dbg = window.__SEA_BATTLE__!;
              const { client } = dbg.runtime();
              const hp = client.ownSample()?.hp ?? 0;
              const stop = client.onFrame(() => {
                const own = client.ownSample();
                if (!own || (what === 'muerte') === (own.state === 'alive') || (what === 'daño' && own.hp >= hp)) return;
                stop();
                const t0 = performance.now();
                const seen: CentredFrame[] = [];
                const tick = (ts: number) => {
                  const s = dbg.me() as { x: number; z: number } | null;
                  const p = s && dbg.runtime().project(s.x, s.z);
                  const inside = !!p && Math.abs(p.sx - innerWidth / 2) <= 0.05 * innerWidth && Math.abs(p.sy - innerHeight / 2) <= 0.05 * innerHeight;
                  seen.push({ t: ts - t0, inside, mode: dbg.runtime().freeView.mode });
                  if (ts - t0 < 800) requestAnimationFrame(tick);
                  else resolve(seen);
                };
                requestAnimationFrame(tick);
              });
            }),
          cause
        );
        console.log(`AC-119 (${cause}): ${describeFrames(frames)}`);
        expect(offFrames(frames), `${cause}: desde los 300 ms, frames con el barco fuera del 10 % central o sin seguirlo`).toEqual([]);
        expect(frames.filter((f) => f.t >= 300).length, `${cause}: frames desde los 300 ms`).toBeGreaterThan(0);
        expect(frames.at(-1)!.mode).toBe('follow');
        // Los ms, hasta el primer frame desde el que el barco ya no sale del 10 % central. La ventana cuenta también lo que tarda
        // el primer frame: una parada justo tras el suceso deja la medida sin la vara
        const back = frames[frames.map((f) => f.inside).lastIndexOf(false) + 1].t;
        msBound(`AC-119 (${cause}), de vuelta en el 10 % central`, back, 300, cadence([{ p: 0 }, ...frames.map((f) => ({ p: f.t }))]));
      };

      await goFree();
      await measure('daño');
      await goFree();
      await measure('muerte');
      await waitFor(async () => ((await hud(page)).me as { state: string } | null)?.state, (st) => st === 'dead', 15_000, 100);
      await goFree();
      await page.waitForTimeout(8500); // la cuenta atrás de la reaparición (DEATH_COUNTDOWN, 8 s)
      expect((await camera(page)).mode).toBe('free');
      const respawned = measure('reaparición');
      await page.keyboard.press('Space');
      await respawned;
    } finally {
      await server.kill();
    }
  });

  // Producto (2026-10-18): una andanada contra el barco propio devuelve la cámara aunque falle, como el daño. El pirata del
  // escenario tiene puntería 0: ninguna daña, así que solo la andanada puede devolverla (un mutante que solo mire el daño
  // deja la cámara en vista libre y cae por las aserciones del modo y del 10 % central)
  test('AC-119 (andanada sin daño): una andanada contra ti, aunque falle, devuelve la cámara al barco en ≤ 300 ms', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'volley-miss' });
    try {
      await enterGame(page, server.url);
      const post = { x: EDGE_ATTACK.pirate.x, z: EDGE_ATTACK.pirate.z - EDGE_ATTACK.standoff };
      await page.evaluate(([x, z]) => window.__SEA_BATTLE__!.runtime().client.moveTo(x, z), [post.x, post.z]);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3, 40_000, 200);
      await page.evaluate(() => {
        const rt = window.__SEA_BATTLE__!.runtime();
        const w = window as unknown as { __volleys: number[] };
        w.__volleys = [];
        rt.client.onEvent((e) => {
          if (e.type === 'volley' && e.targetId === rt.client.myShipId) w.__volleys.push(performance.now());
        });
      });
      const volleys = () => page.evaluate(() => (window as unknown as { __volleys: number[] }).__volleys.length);
      // O-295: la vuelta tras la andanada (frames desde los 300 ms), con Clerk fuera de `loading`. Va antes del ataque
      await clerkSettled(page, 'AC-119 (andanada sin daño)');
      // Atacarlo le quita la protección; tras la 1.ª andanada se deja de atacar (Esc) y él sigue disparando desde su puesto
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await waitFor(volleys, (n) => n >= 1, 15_000, 100);
      await page.keyboard.press('Escape');
      const hp0 = (await me(page))!.hp;
      await minimapCenter(page, { x: -300, z: -300 });
      await waitFor(() => camera(page), (c) => c.mode === 'free', 2000, 50);
      // Desde la llegada de la siguiente andanada, cada frame de los 800 ms siguientes, como en pressAndWatchCentred
      const r = await page.evaluate(
        () =>
          new Promise<{ frames: CentredFrame[]; freeAtVolley: boolean }>((resolve) => {
            const dbg = window.__SEA_BATTLE__!;
            const w = window as unknown as { __volleys: number[] };
            const n0 = w.__volleys.length;
            const wait = () => {
              if (w.__volleys.length === n0) return void requestAnimationFrame(wait);
              // La hora de la andanada: este listener corre después del de runtime.ts, que ya empezó la vuelta (t0 ≥ returnAt)
              const t0 = w.__volleys[w.__volleys.length - 1];
              const freeAtVolley = dbg.runtime().freeView.mode !== 'follow';
              const frames: CentredFrame[] = [];
              // O-64: el tiempo de cada frame es la marca que requestAnimationFrame pasa al callback (el inicio del frame), no
              // performance.now() dentro de él, que llega después del render
              const tick = (ts: number) => {
                const s = dbg.me() as { x: number; z: number } | null;
                const p = s && dbg.runtime().project(s.x, s.z);
                const inside = !!p && Math.abs(p.sx - innerWidth / 2) <= 0.05 * innerWidth && Math.abs(p.sy - innerHeight / 2) <= 0.05 * innerHeight;
                frames.push({ t: ts - t0, inside, mode: dbg.runtime().freeView.mode });
                if (ts - t0 < 800) requestAnimationFrame(tick);
                else resolve({ frames, freeAtVolley });
              };
              requestAnimationFrame(tick);
            };
            wait();
          })
      );
      const hp1 = (await me(page))!.hp;
      console.log(`AC-119 (andanada sin daño): vida ${hp0} → ${hp1}; desde la andanada, ${describeFrames(r.frames)}`);
      expect(r.freeAtVolley).toBe(true); // la andanada llegó con la vista libre (o ya volviendo por ella)
      expect(hp1).toBe(hp0); // ninguna dañó: la vuelta es por la andanada
      const late = r.frames.filter((f) => f.t >= 300);
      expect(offFrames(r.frames), 'desde los 300 ms de la andanada, frames con el barco fuera del 10 % central o sin seguirlo').toEqual([]);
      expect(late.length, 'frames desde los 300 ms').toBeGreaterThan(0);
      expect(r.frames.at(-1)!.mode).toBe('follow');
    } finally {
      await server.kill();
    }
  });

  test('AC-122: con la vista libre sobre un sector pirata a más de 400 m, a los 500 ms se dibujan los NPC que el servidor tiene en la zona visible', async ({ page }) => {
    test.setTimeout(90_000);
    const server = await startOwnServer({});
    let observer: Socket | null = null;
    try {
      await enterGame(page, server.url);
      // O-295: los 500 ms tras cada centro, con Clerk fuera de `loading`
      await clerkSettled(page, 'AC-122');
      const ship = (await me(page))!;
      // Observador: otro cliente del mismo servidor con la vista en el mismo centro; lo que recibe es lo que el servidor
      // tiene en esos 300 m
      const known = new Map<string, ShipSnapshot>();
      observer = io(server.url, { transports: ['websocket'], reconnection: false, auth: { guest: true, guestId: `free-view-obs-${Date.now()}` } });
      observer.on(S2C.frame, (f: ServerFrame) => {
        if (f.full) known.clear();
        for (const d of f.s ?? []) known.set(d.id, { ...(known.get(d.id) ?? {}), ...d } as ShipSnapshot);
        for (const id of f.r ?? []) known.delete(id);
      });
      await new Promise<void>((resolve) => observer!.once('connect', () => resolve()));
      observer.emit(C2S.join, { name: 'Observador' });
      await new Promise<void>((resolve) => observer!.once(S2C.welcome, () => resolve()));
      // Candidatos en los cuatro sectores piratas (anillo de 300–460 m del puerto, constants.ts PIRATE_RING) a más de
      // 400 m del barco. Con un centro fijo (350, 350) el sector podía estar vacío en ese momento (patrullas, muertes):
      // se mide en el primero donde el servidor tiene NPC en la zona visible; elegirlo solo mira al observador, nunca lo
      // que dibuja el cliente
      const candidates: Point[] = [];
      for (const deg of [45, 135, 225, 315]) for (const r of [400, 340, 440]) {
        const a = (deg * Math.PI) / 180;
        candidates.push({ x: r * Math.cos(a), z: r * Math.sin(a) });
      }
      // Margen de 15 m dentro del borde: un barco que cruza el borde entre las dos lecturas no cuenta
      type Rect = { minX: number; maxX: number; minZ: number; maxZ: number };
      const inner = (rect: Rect, p: Point) => p.x > rect.minX + 15 && p.x < rect.maxX - 15 && p.z > rect.minZ + 15 && p.z < rect.maxZ - 15;
      let measured: { center: Point; rect: Rect; serverIds: string[]; drawn: string[] } | null = null;
      for (const center of candidates.filter((c) => Math.hypot(c.x - ship.x, c.z - ship.z) > 400)) {
        observer.emit(C2S.viewAt, center);
        await minimapCenter(page, center);
        await page.waitForTimeout(500); // 5 frames del servidor (SNAPSHOT_RATE 10) para los dos clientes
        const seen = await page.evaluate(() => {
          const rt = window.__SEA_BATTLE__!.runtime();
          return { rect: rt.viewRect()!, drawn: [...rt.views.keys()] };
        });
        const serverIds = [...known.values()].filter((s) => s.k !== 'player' && s.st === 'alive' && inner(seen.rect, s)).map((s) => s.id).sort();
        console.log(`AC-122: centro ${center.x.toFixed(0)}, ${center.z.toFixed(0)} a ${Math.hypot(center.x - ship.x, center.z - ship.z).toFixed(0)} m del barco · NPC del servidor en la zona ${serverIds.join(', ') || '(ninguno)'}`);
        if (serverIds.length > 0) {
          measured = { center, rect: seen.rect, serverIds, drawn: seen.drawn.filter((id) => serverIds.includes(id)).sort() };
          break;
        }
      }
      expect(measured).not.toBeNull(); // hay NPC que ver en algún sector
      console.log(`AC-122: vista ${JSON.stringify(measured!.rect)} · NPC del servidor ${measured!.serverIds.join(', ')} · dibujados ${measured!.drawn.join(', ') || '(ninguno)'}`);
      expect(measured!.drawn).toEqual(measured!.serverIds);
    } finally {
      observer?.disconnect();
      await server.kill();
    }
  });

  test('AC-116 @mobile: un dedo que se mueve más de 12 px desplaza la vista sin moveTo; un toque navega; dos dedos solo hacen zoom', async ({ page }) => {
    const net = trackSocket(page); // antes de entrar: el WebSocket se abre al conectar y no se ve el que ya existe
    await enterGame(page, EMPTY); // O-155, como en el ratón: ningún NPC bajo el toque
    await aloneInPort(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    const start = await camera(page);
    const scroll0 = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    const [x, y] = [start.w / 2 + 60, start.h / 2 + 120];
    await touch('touchStart', [[x, y]]);
    for (let i = 1; i <= 10; i++) await touch('touchMove', [[x - i * 6, y - i * 4]]);
    await touch('touchEnd', []);
    const want = { x: start.x + 60 / start.ppm, z: start.z + 40 / (start.ppm * start.sinT) };
    // O-156: el foco sigue al dedo en el siguiente frame; se sondea con las mismas cotas que se afirman después
    await expect
      .poll(async () => { const c = await camera(page); return c.mode === 'free' && Math.abs(c.x - want.x) <= 1 && Math.abs(c.z - want.z) <= 1; }, { message: 'AC-116 móvil: el foco a ±1 m del arrastre', ...POLL })
      .toBe(true);
    const dragged = await camera(page);
    console.log(`AC-116 móvil: foco ${start.x.toFixed(1)}, ${start.z.toFixed(1)} → ${dragged.x.toFixed(1)}, ${dragged.z.toFixed(1)} (esperado ${want.x.toFixed(1)}, ${want.z.toFixed(1)})`);
    expect(dragged.mode).toBe('free');
    expect(Math.abs(dragged.x - want.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(dragged.z - want.z)).toBeLessThanOrEqual(1);
    expect(sentOf(net, C2S.moveTo)).toHaveLength(0);

    // Dos dedos: zoom, sin desplazar la vista
    const zoom0 = (await camera(page)).ppm;
    await touch('touchStart', [[x - 40, y], [x + 40, y]]);
    for (let i = 1; i <= 12; i++) await touch('touchMove', [[x - 40 - i * 8, y], [x + 40 + i * 8, y]]);
    await touch('touchEnd', []);
    // O-156: el zoom (ppm) se aplica en un frame; se sondea hasta que cambie (|Δ| ≥ 0,005, lo que no es toBeCloseTo(…, 2))
    await expect.poll(async () => Math.abs((await camera(page)).ppm - zoom0), { message: 'AC-116 móvil: el pellizco cambia el zoom', ...POLL }).toBeGreaterThanOrEqual(0.005);
    const pinched = await camera(page);
    console.log(`AC-116 móvil: pellizco ppm ${zoom0.toFixed(2)} → ${pinched.ppm.toFixed(2)} · foco ${pinched.x.toFixed(1)}, ${pinched.z.toFixed(1)}`);
    expect(pinched.ppm).not.toBeCloseTo(zoom0, 2);
    expect(Math.hypot(pinched.x - dragged.x, pinched.z - dragged.z)).toBeLessThanOrEqual(0.5);
    expect(sentOf(net, C2S.moveTo)).toHaveLength(0);

    // Un toque: exactamente 1 moveTo. Antes, ningún barco bajo el toque (O-155)
    expect(await pickAt(page, x, y, true), 'O-155: un barco bajo el punto del toque').toBeNull();
    await touch('touchStart', [[x, y]]);
    await touch('touchEnd', []);
    await waitFor(async () => sentOf(net, C2S.moveTo).length, (n) => n >= 1, 3000, 50);
    await page.waitForTimeout(200);
    expect(sentOf(net, C2S.moveTo)).toHaveLength(1);
    expect(await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }))).toEqual(scroll0); // AC-81
  });
});
