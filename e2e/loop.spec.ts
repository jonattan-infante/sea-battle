// Bucle principal (plan de AC-108, bloque 1): seleccionar → atacar → hundir → oro → mejorar → morir. Cada test hace la
// interacción real del jugador (clic, tecla) y aserta el observable del AC (frames de WebSocket, DOM o contadores);
// la API del cliente solo se usa para navegar hasta el punto de partida.
// O-240 (QA-91) y O-254 (QA-94): las cotas en ms de este spec que se comparan con una medida por frame (AC-58 y la superior de
// AC-127) se asertan en la CI con la regla en frames de O-157 y O-158 (e2e/frame-rule.ts). Sus ms van al log y se asertan
// solo con la escena a ≥ 30 fps. Con E2E_MIN_FRAME_MS, esos 2 tests frenan los frames de la página para comprobarlo
import { expect, Page, test } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { TARGET_FAN, TARGETS_POINT } from '../server/scenarios';
import { TOAST_MS } from '../src/client/hud-store';
import { CANNON_LEVELS, SHIP_CLASSES } from '../src/game/constants';
import { cadence, msBound, REACT_COMMIT_FRAMES, syncDue } from './frame-rule';
import { clerkSettled, commits, DebugShip, enterGame, hud, installCommitCounter, me, MIN_FRAME_MS, openUpgrades, ships, slowFrames, trackSocket, waitFor } from './helpers';
import { events, intentNames, intents, sailTo, shipName, volleysBy } from './net';
import { OwnServer, startOwnServer } from './own-server';

const SHIPYARD = `http://localhost:${PORTS.empty}`; // escenario "shipyard": 2 000 de oro y sin NPC
const PORT_NOTICE = 'El puerto solo abre en la zona segura';

const goldOf = async (page: Page, testId: string) => Number(((await page.getByTestId(testId).textContent()) ?? '').replace(/\D/g, ''));

async function arrive(page: Page, x: number, z: number, tolerance = 3, timeout = 45_000) {
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - x, s.z - z) < tolerance, timeout, 250);
}

// Servidor propio con el escenario "targets" (4 mercantes quietos y sin IA a 40, 90, 140 y 170 m de TARGETS_POINT):
// estos tests disparan, hunden y hacen PvP, y así no alteran los servidores compartidos
let own: OwnServer;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  own = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'targets' });
});
test.afterAll(async () => {
  await own?.kill();
});

type FanDistance = (typeof TARGET_FAN)[number]['d'];

// Navega a TARGETS_POINT, espera a que el barco quede quieto y devuelve los mercantes del abanico por distancia
async function atTargets(page: Page): Promise<Record<FanDistance, DebugShip>> {
  await sailTo(page, TARGETS_POINT.x, TARGETS_POINT.z);
  await arrive(page, TARGETS_POINT.x, TARGETS_POINT.z, 2.5);
  let last = (await me(page))!;
  const moved = async () => {
    await page.waitForTimeout(250);
    const now = (await me(page))!;
    const d = Math.hypot(now.x - last.x, now.z - last.z);
    last = now;
    return d;
  };
  await waitFor(moved, (d) => d < 0.02, 10_000, 0);
  await page.mouse.move(5, 450); // sin hover sobre barcos
  const list = await ships(page);
  const fan = {} as Record<FanDistance, DebugShip>;
  for (const t of TARGET_FAN) {
    const s = list.find((x) => x.kind === 'merchant' && x.state === 'alive' && Math.hypot(x.x - t.x, x.z - t.z) < 1);
    expect(s, `mercante del abanico a ${t.d} m`).toBeTruthy();
    fan[t.d] = s!;
  }
  return fan;
}

// Selecciona un barco con un clic real sobre él
async function clickShip(page: Page, id: string) {
  const s = (await ships(page)).find((x) => x.id === id);
  expect(s?.screen, `${id} en pantalla`).toBeTruthy();
  await page.mouse.click(s!.screen!.sx, s!.screen!.sy);
  await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', id);
}

// Ataque aceptado por el servidor: el snapshot propio trae el objetivo
const attacking = (page: Page, id: string | null, timeout = 3000) => waitFor(() => me(page), (s) => !!s && s.targetId === id, timeout, 50);

// Punto de pantalla de un punto del agua, comprobando que no cae sobre un barco ni sobre el HUD
async function waterPoint(page: Page, x: number, z: number) {
  const p = await page.evaluate(([wx, wz]) => {
    const rt = window.__SEA_BATTLE__!.runtime();
    const sp = rt.project(wx, wz)!;
    const hit = document.elementFromPoint(sp.sx, sp.sy);
    return { ...sp, ship: rt.pick(sp.sx, sp.sy, false), onCanvas: !!hit?.closest('[data-testid="game-canvas"]') };
  }, [x, z]);
  expect(p.ship, 'el punto no cae sobre un barco').toBeNull();
  expect(p.onCanvas, 'el punto cae sobre el canvas').toBe(true);
  return p;
}

test.describe('Selección y ataque', () => {
  test('AC-27: con NPC atacables a 40, 90, 140 y 170 m, Tab ×4 recorre 40 → 90 → 140 → 40 m sin enviar nada', async ({ page }) => {
    test.setTimeout(90_000);
    const net = trackSocket(page);
    await enterGame(page, own.url);
    const fan = await atTargets(page);
    // Solo el abanico: los barcos de jugadores de otros tests salen a los 10 s y podrían ser atacables
    await waitFor(() => ships(page), (l) => l.filter((s) => s.kind === 'player').length === 1, 15_000, 250);
    const mine = (await me(page))!;
    console.log(`AC-27: distancias reales ${TARGET_FAN.map((t) => Math.hypot(fan[t.d].x - mine.x, fan[t.d].z - mine.z).toFixed(1)).join(' / ')} m`);
    net.reset();
    const expected = [fan[40], fan[90], fan[140], fan[40]];
    for (const target of expected) {
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', target.id);
    }
    await page.waitForTimeout(500);
    expect(net.sent).toEqual([]);
  });

  test('AC-28: Esc ×2 con un objetivo atacado: la 1.ª cancela el ataque (1 cancelAttack, la selección sigue) y la 2.ª deselecciona sin tráfico', async ({ page }) => {
    test.setTimeout(90_000);
    const net = trackSocket(page);
    await enterGame(page, own.url);
    const target = (await atTargets(page))[90]; // fuera de alcance: el ataque queda activo sin dañar al mercante
    await clickShip(page, target.id);
    await page.keyboard.press('Space');
    await attacking(page, target.id);

    net.reset();
    await page.keyboard.press('Escape');
    await attacking(page, null);
    await expect(page.getByTestId('action-state')).toHaveAttribute('data-state', 'idle');
    expect(intentNames(net)).toEqual(['cancelAttack']);
    await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', target.id);

    net.reset();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('target-frame')).toHaveCount(0);
    expect((await hud(page)).selectedId).toBeNull();
    await page.waitForTimeout(500);
    expect(net.sent).toEqual([]);
  });

  test('AC-37: con un ataque activo contra el objetivo seleccionado, Espacio lo cancela con 1 cancelAttack y la selección sigue', async ({ page }) => {
    test.setTimeout(90_000);
    const net = trackSocket(page);
    await enterGame(page, own.url);
    const target = (await atTargets(page))[90];
    await clickShip(page, target.id);
    net.reset();
    await page.keyboard.press('Space');
    await attacking(page, target.id);
    expect(intents(net)).toEqual([{ name: 'attack', data: { targetId: target.id } }]);

    net.reset();
    await page.keyboard.press('Space');
    await attacking(page, null);
    await page.waitForTimeout(300);
    expect(intentNames(net)).toEqual(['cancelAttack']);
    expect((await hud(page)).selectedId).toBe(target.id);
    await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', target.id);
    await expect(page.getByTestId('action-state')).toHaveAttribute('data-state', 'idle');
  });

  test('AC-17: navegando y atacando, un clic en el agua reemplaza el destino (1 moveTo, 0 cancelAttack) y la selección y el ataque siguen activos', async ({ page }) => {
    test.setTimeout(90_000);
    const net = trackSocket(page);
    await enterGame(page, own.url);
    const myId = (await me(page))!.id;
    const target = (await atTargets(page))[40]; // en alcance (60 m)
    await clickShip(page, target.id);
    await page.keyboard.press('Space');
    await waitFor(async () => volleysBy(net, myId).length, (n) => n > 0, 6000, 100);
    // Los dos destinos quedan a < 60 m del objetivo: el ataque puede seguir disparando
    const first = { x: 0, z: 180 };
    const second = { x: 10, z: 120 };
    const p1 = await waterPoint(page, first.x, first.z);
    await page.mouse.click(p1.sx, p1.sy);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - TARGETS_POINT.x, s.z - TARGETS_POINT.z) > 3, 5000, 50); // navegando

    const p2 = await waterPoint(page, second.x, second.z);
    net.reset();
    await page.mouse.click(p2.sx, p2.sy);
    await page.waitForTimeout(300);
    expect(intentNames(net)).toEqual(['moveTo']);
    const sent = intents(net)[0].data as { x: number; z: number };
    expect(Math.hypot(sent.x - second.x, sent.z - second.z)).toBeLessThan(1.5);
    // El barco va al destino nuevo, y durante el trayecto el ataque y la selección siguen
    const after = volleysBy(net, myId).length;
    await arrive(page, second.x, second.z, 3, 20_000);
    expect((await me(page))!.targetId).toBe(target.id);
    expect((await hud(page)).selectedId).toBe(target.id);
    await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', target.id);
    await waitFor(async () => volleysBy(net, myId).length, (n) => n > after, 6000, 100);
    console.log(`AC-17: intenciones tras el clic ${JSON.stringify(intentNames(net))} · andanadas después del clic ${volleysBy(net, myId).length - after}`);
    expect(intentNames(net).filter((n) => n !== 'moveTo')).toEqual([]);
    await page.keyboard.press('Escape'); // que el barco no siga disparando cuando se cierre la pestaña
  });

  test('AC-31: con el objetivo fuera de alcance, Espacio no dispara y el HUD dice "Fuera de alcance"; al entrar en alcance dispara sin otra orden de ataque', async ({ page }) => {
    test.setTimeout(90_000);
    const net = trackSocket(page);
    await enterGame(page, own.url);
    const myId = (await me(page))!.id;
    const target = (await atTargets(page))[90];
    await clickShip(page, target.id);
    net.reset();
    await page.keyboard.press('Space');
    await attacking(page, target.id);
    await expect(page.getByTestId('action-state')).toHaveAttribute('data-state', 'armed');
    await expect(page.getByTestId('action-state')).toContainText('Fuera de alcance');
    await expect(page.getByTestId('target-range')).toHaveText('· ✕ Fuera de alcance');
    // Más de una recarga (4 s) sin disparar
    await page.waitForTimeout(CANNON_LEVELS[0].reload * 1000 + 500);
    expect(volleysBy(net, myId)).toEqual([]);

    // Se acerca hasta quedar a 45 m (preparación: la navegación no es una orden de ataque)
    await sailTo(page, target.x + 45, target.z);
    await waitFor(async () => volleysBy(net, myId).length, (n) => n > 0, 20_000, 100);
    const volley = volleysBy(net, myId)[0];
    const range = volley.type === 'volley' ? Math.hypot(volley.to.x - volley.from.x, volley.to.z - volley.from.z) : Infinity;
    console.log(`AC-31: primera andanada a ${range.toFixed(1)} m · intenciones desde Espacio ${JSON.stringify(intentNames(net))}`);
    expect(volley.type === 'volley' && volley.targetId).toBe(target.id);
    expect(range).toBeLessThanOrEqual(CANNON_LEVELS[0].range + 1);
    expect(intentNames(net).filter((n) => n === 'attack')).toHaveLength(1);
    expect(intentNames(net).filter((n) => n !== 'attack' && n !== 'moveTo')).toEqual([]);
    await expect(page.getByTestId('action-state')).toHaveAttribute('data-state', 'firing');
    // En el DOM, con un objetivo atacable: desde la 1.1 es el único e2e que ve «✓ En alcance», porque AC-67 usa un jugador
    // en la zona segura, que dice «✕ No atacable» (AC-153)
    await expect(page.getByTestId('target-range')).toHaveText('· ✓ En alcance');
    await page.keyboard.press('Escape');
  });
});

test.describe('Botín', () => {
  test('AC-58: al hundir un NPC, el HUD muestra "+N oro" y el contador actualizado ≤ 200 ms después de llegar el frame con el botín', async ({ page }) => {
    test.setTimeout(120_000);
    if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS);
    await enterGame(page, own.url);
    const gold0 = await goldOf(page, 'player-gold');
    // El mercante de 140 m, que ningún otro test daña: el botín es la recompensa entera, sin repartir (GDD §10)
    const target = (await atTargets(page))[140];
    await sailTo(page, target.x, target.z - 45);
    await arrive(page, target.x, target.z - 45, 2.5);
    // Reloj de la página: llegada del frame con el botín propio, cambios del panel de oro (en ms, para el log y la cota a
    // ≥ 30 fps) y lo que enseña el panel en cada frame (para la regla en frames de O-157 y O-158, O-240). `frame` es el
    // índice del primer frame que ve el botín: el primero cuyo requestAnimationFrame corre después de llegar el frame
    await page.evaluate(() => {
      const w = window as unknown as { __LOOT__: Loot[]; __GOLD__: GoldChange[]; __GOLD_FRAMES__: GoldFrame[]; __GOLD_DONE__: boolean };
      w.__LOOT__ = [];
      w.__GOLD__ = [];
      w.__GOLD_FRAMES__ = [];
      w.__GOLD_DONE__ = false;
      const rt = window.__SEA_BATTLE__!.runtime();
      const client = rt.client;
      const panel = document.querySelector('[data-testid="player-gold-panel"]')!;
      const read = () => ({ counter: panel.querySelector('[data-testid="player-gold"]')?.textContent ?? '', gain: panel.querySelector('.hud-gold__gain')?.textContent ?? null });
      client.onFrame((f) => {
        const mine = client.player?.id ?? client.welcome?.playerId;
        for (const e of f.e ?? []) if (e.type === 'loot' && e.playerId === mine) w.__LOOT__.push({ t: performance.now(), gold: e.gold, frame: w.__GOLD_FRAMES__.length });
      });
      new MutationObserver(() => {
        w.__GOLD__.push({ t: performance.now(), ...read() });
      }).observe(panel, { subtree: true, childList: true, characterData: true });
      // Hasta 6 frames y 1 s después del primer frame que ve el botín: la regla pide como mucho 2 frames tras el primero
      const frame = (p: number) => {
        w.__GOLD_FRAMES__.push({ p, ...read() });
        const loot = w.__LOOT__[0];
        if (loot && w.__GOLD_FRAMES__.length >= loot.frame + 6 && p - loot.t > 1000) w.__GOLD_DONE__ = true;
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    // O-295: el botín y el segundo anterior (la ventana de la cadencia), con Clerk fuera de `loading`
    await clerkSettled(page, 'AC-58');
    await clickShip(page, target.id);
    await page.keyboard.press('Space');
    await waitFor(() => page.evaluate(() => (window as unknown as { __GOLD_DONE__: boolean }).__GOLD_DONE__), (done) => done, 60_000, 200);
    const { loot, changes, frames } = await page.evaluate(() => {
      const w = window as unknown as { __LOOT__: Loot[]; __GOLD__: GoldChange[]; __GOLD_FRAMES__: GoldFrame[] };
      return { loot: w.__LOOT__, changes: w.__GOLD__, frames: w.__GOLD_FRAMES__ };
    });
    const { t, gold, frame: seenAt } = loot[0];
    expect(gold).toBe(SHIP_CLASSES.merchant.reward);
    const expectedCounter = gold0 + gold;
    const counterAt = changes.find((c) => c.t >= t && Number(c.counter.replace(/\D/g, '')) === expectedCounter)?.t;
    const gainAt = changes.find((c) => c.t >= t && c.gain === `+${gold}`)?.t;
    console.log(`AC-58: botín +${gold} · contador ${gold0} → ${expectedCounter} a ${counterAt !== undefined ? (counterAt - t).toFixed(0) : '—'} ms · "+${gold}" a ${gainAt !== undefined ? (gainAt - t).toFixed(0) : '—'} ms del frame`);
    expect(counterAt).toBeDefined();
    expect(gainAt).toBeDefined();
    // En frames (O-157 b con el margen de O-158): el contador y "+N oro" salen, como mucho, en el frame siguiente al primero
    // que empieza más de 100 ms después del primer frame que ve el botín. "+N oro" sale del evento loot, que el cliente
    // reproduce en el frame (EVENT_LEAD_S, game-client.ts)
    const due = syncDue(frames, seenAt);
    const counterFrame = frames.findIndex((f, i) => i >= seenAt && Number(f.counter.replace(/\D/g, '')) === expectedCounter);
    const gainFrame = frames.findIndex((f, i) => i >= seenAt && f.gain === `+${gold}`);
    const at = (i: number) => (i >= 0 && i < frames.length ? `${(frames[i].p - t).toFixed(0)} ms` : '—');
    console.log(`AC-58: el primer frame que ve el botín es el ${seenAt} (${at(seenAt)}) · contador en el frame ${counterFrame} (${at(counterFrame)}) · "+${gold}" en el ${gainFrame} (${at(gainFrame)}) · debido ≤ ${due} (${at(due)}, ${REACT_COMMIT_FRAMES} de margen tras el primero > 100 ms después)`);
    expect(counterFrame, 'el contador, en un frame tras el botín').toBeGreaterThanOrEqual(0);
    expect(gainFrame, `"+${gold}", en un frame tras el botín`).toBeGreaterThanOrEqual(0);
    expect(counterFrame, `el contador en el frame ${counterFrame}; el debido es el ${due}`).toBeLessThanOrEqual(due);
    expect(gainFrame, `"+${gold}" en el frame ${gainFrame}; el debido es el ${due}`).toBeLessThanOrEqual(due);
    // Los ≤ 200 ms de AC-58, con la cadencia del segundo anterior al botín y lo que sigue: solo se asertan a ≥ 30 fps
    const c = cadence(frames.filter((f) => f.p >= t - 1000));
    msBound('AC-58: el contador tras el frame con el botín', counterAt! - t, 200, c);
    msBound(`AC-58: "+${gold}" tras el frame con el botín`, gainAt! - t, 200, c);
  });
});

// AC-58: lo que apunta la página (performance.now(), en ms)
type Loot = { t: number; gold: number; frame: number };
type GoldChange = { t: number; counter: string; gain: string | null };
type GoldFrame = { p: number; counter: string; gain: string | null };

// PvP en el servidor propio, fuera de la zona segura, a 40 m (alcance 60 m)
const PVP = { a: { x: -60, z: -160 }, b: { x: -60, z: -200 } };

// Lleva a los dos jugadores a sus puestos y espera a que acabe la protección (15 s desde que zarpan): PvP solo sin ella
async function pvpReady(a: Page, b: Page) {
  await sailTo(a, PVP.a.x, PVP.a.z);
  await sailTo(b, PVP.b.x, PVP.b.z);
  await arrive(a, PVP.a.x, PVP.a.z);
  await arrive(b, PVP.b.x, PVP.b.z);
  for (const p of [a, b]) {
    await waitFor(() => p.evaluate(() => ({ me: window.__SEA_BATTLE__!.me() as { protectedUntil: number }, now: window.__SEA_BATTLE__!.serverTime() })), (v) => v.me.protectedUntil <= v.now, 20_000, 250);
  }
}

test.describe('Muerte', () => {
  test('AC-62: hundido por otro jugador, la tarjeta dice "por <su nombre>" y "−N oro" con el 10 % exacto del oro que tenía', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const a = await ctxA.newPage();
      const b = await ctxB.newPage();
      const netA = trackSocket(a);
      await enterGame(a, own.url);
      await enterGame(b, own.url);
      const idA = (await me(a))!.id;
      const idB = (await me(b))!.id;
      const gold0 = await goldOf(a, 'player-gold');
      // Un jugador como verdugo: su nombre ("Invitado XXXX") cambia en cada corrida, así que la tarjeta no puede acertarlo de casualidad
      await pvpReady(a, b);
      await clickShip(b, idA);
      await b.keyboard.press('Space');
      await expect(a.getByTestId('death-card')).toBeVisible({ timeout: 120_000 });

      const sunk = events(netA).find((e) => e.type === 'sunk' && e.shipId === idA);
      expect(sunk && sunk.type === 'sunk' && sunk.byShipId, 'el evento de hundimiento propio nombra al verdugo').toBe(idB);
      const killer = shipName(netA, idB);
      expect(killer).toBe((await me(b))!.name);
      const lost = Math.floor(gold0 / 10); // 10 % (GDD §12), redondeado hacia abajo como en el ejemplo de 455 → 45
      const by = (await a.getByTestId('death-by').textContent())!.replace(/\s+/g, ' ').trim();
      const goldLine = (await a.getByTestId('death-gold').textContent())!.trim();
      console.log(`AC-62: oro antes ${gold0} · tarjeta "${by}" · "${goldLine}" · hundido por ${idB} (${killer})`);
      expect(by).toBe(`por ${killer}`);
      expect(goldLine).toBe(`−${lost} oro`);
      // El contador del HUD baja lo mismo
      await waitFor(() => goldOf(a, 'player-gold'), (g) => g === gold0 - lost, 3000, 50);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});

test.describe('Puerto', () => {
  // Cambiado para la 1.3 (E19): con la Balandra, Cañones N2 cuesta 250 y la intención lleva el barco
  test('AC-67 (1.3): con oro, comprar Cañones N2 de la Balandra por la UI resta 250 y da alcance 70 m y recarga 3,5 s; sin oro para el nivel siguiente el botón está desactivado y no envía nada', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const a = await ctxA.newPage();
      const b = await ctxB.newPage();
      const netA = trackSocket(a);
      const netB = trackSocket(b);
      await enterGame(a, SHIPYARD);
      await enterGame(b, SHIPYARD);
      const meB = (await me(b))!;
      expect(await goldOf(a, 'player-gold')).toBe(2000);

      // B se coloca a 65 m de A, los 2 en la zona segura: fuera del alcance N1 (60 m) y dentro del N2 (70 m). Así el alcance
      // nuevo se ve en el panel del objetivo de A. 1.1 (AC-153): B, en la zona segura, no es atacable, y su fila dice «✕ No
      // atacable» con cualquier alcance; el alcance se lee del objetivo del HUD (inRange). Antes B iba a 65 m de A en su mismo
      // anillo de aparición; con el mapa por defecto (AC-210) los 2 aparecen en amarres del puerto de D92, y ese punto caía a
      // menudo dentro del puerto (auditoría de AC-210). Ahora A y B van a 2 puntos de agua abierta al norte del puerto (su
      // unión llega a z = 30), a 86 m del centro, dentro de la zona segura (110 m)
      const spotA = { x: -32, z: 80 };
      const spot = { x: 33, z: 80 };
      await sailTo(a, spotA.x, spotA.z);
      await sailTo(b, spot.x, spot.z);
      await arrive(a, spotA.x, spotA.z, 2.5);
      await arrive(b, spot.x, spot.z, 2.5);
      const meA = (await me(a))!;
      await a.waitForTimeout(500);
      const seen = (await ships(a)).find((s) => s.id === meB.id)!;
      const gap = Math.hypot(seen.x - meA.x, seen.z - meA.z);
      expect(gap).toBeGreaterThan(61);
      expect(gap).toBeLessThan(69);
      await a.mouse.click(seen.screen!.sx, seen.screen!.sy);
      await expect(a.getByTestId('target-frame')).toHaveAttribute('data-target-id', meB.id);
      await expect(a.getByTestId('target-range')).toHaveText('· ✕ No atacable');
      expect(((await hud(a)).target as { inRange: boolean }).inRange).toBe(false);

      // Compra con clic real en el botón Puerto y en Mejorar
      await a.getByTestId('btn-port').click();
      await expect(a.getByTestId('shop')).toBeVisible();
      await openUpgrades(a, 'sloop'); // 1.3 (D103): las mejoras de la Balandra, desde su tarjeta (no envía nada)
      const buy = a.getByTestId('buy-cannons-2');
      await expect(buy).toBeEnabled();
      netA.reset();
      await buy.click();
      await waitFor(() => goldOf(a, 'shop-gold'), (g) => g === 1750, 3000, 50);
      expect(await goldOf(a, 'player-gold')).toBe(1750);
      const card = a.getByTestId('shop-cannons');
      await expect(card).toContainText('Nivel 2/3');
      await expect(card).toContainText('Alcance 70 →');
      await expect(card).toContainText('Recarga 3,5 →');
      expect(intents(netA)).toEqual([{ name: 'buy', data: { itemId: 'cannons:2', ship: 'sloop' } }]);
      await a.keyboard.press('Escape');
      await expect(a.getByTestId('shop')).toHaveCount(0);
      await waitFor(() => hud(a), (h) => (h.target as { inRange: boolean }).inRange, 3000, 50);
      await expect(a.getByTestId('target-range')).toHaveText('· ✕ No atacable');
      console.log(`AC-67: B a ${gap.toFixed(1)} m de A · oro 2000 → 1750 · intenciones ${JSON.stringify(intents(netA))}`);

      // B se queda con 350 (Casco N2 + N3, Velas N2 + N3 y Cañones N2 de la Balandra = 200 + 600 + 150 + 450 + 250 = 1 650):
      // Cañones N3 cuesta 750
      await b.getByTestId('btn-port').click();
      await openUpgrades(b, 'sloop');
      for (const [id, left] of [['buy-hull-2', 1800], ['buy-hull-3', 1200], ['buy-sails-2', 1050], ['buy-sails-3', 600], ['buy-cannons-2', 350]] as const) {
        await b.getByTestId(id).click();
        await waitFor(() => goldOf(b, 'shop-gold'), (g) => g === left, 3000, 50);
      }
      const blocked = b.getByTestId('buy-cannons-3');
      await expect(blocked).toBeDisabled();
      await expect(b.getByTestId('shop-cannons')).toContainText('Te faltan 400');
      netB.reset();
      await blocked.click({ force: true });
      await b.waitForTimeout(700);
      expect(intents(netB).filter((i) => i.name === 'buy')).toEqual([]);
      expect(await goldOf(b, 'shop-gold')).toBe(350);
      await expect(b.getByTestId('shop-cannons')).toContainText('Nivel 2/3');
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('AC-66: el botón Puerto está activo en la zona segura y fuera está desactivado, con su explicación', async ({ page }) => {
    test.setTimeout(120_000);
    await enterGame(page, SHIPYARD);
    const port = page.getByTestId('btn-port');
    await expect(port).toBeEnabled();

    await sailTo(page, 0, 170);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x, s.z) > 125, 45_000, 250);
    await expect(port).toBeDisabled(); // aria-disabled (DT-02): se ve desactivado, pero el clic llega al manejador
    await expect(port).toHaveAttribute('title', 'Solo en la zona segura');
    // O-333: en escritorio los botones táctiles no se montan (MobileButtons solo con TOUCH_BUTTONS_QUERY). El title de m-port
    // se comprueba donde existe, en «AC-66 @mobile»
    await expect(page.getByTestId('m-port')).toHaveCount(0);
    // El clic por sí solo explica por qué no abre (DT-02: el title no basta) y P da el mismo aviso. Dos avisos iguales
    // no se apilan (AC-127), así que P se prueba cuando el del clic ya ha caducado
    const notice = page.getByTestId('toasts').locator('.toast:visible', { hasText: PORT_NOTICE });
    await port.click({ force: true });
    await expect(notice).toHaveCount(1);
    await expect(notice).toHaveCount(0, { timeout: TOAST_MS + 2_000 });
    await page.keyboard.press('KeyP');
    await expect(notice).toHaveCount(1);
    await expect(page.getByTestId('shop')).toHaveCount(0);

    // De vuelta en la zona se activa y un clic abre la tienda
    await sailTo(page, 0, 75);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x, s.z) < 100, 45_000, 250);
    await expect(port).toBeEnabled();
    await expect(port).toHaveAttribute('title', 'Puerto (P)');
    await port.click();
    await expect(page.getByTestId('shop')).toBeVisible();
  });

  test('AC-66 @mobile: en 390×844, tocar Puerto fuera de la zona muestra el aviso y no abre la tienda; dentro la abre', async ({ page }) => {
    test.setTimeout(120_000);
    await enterGame(page, SHIPYARD);
    const port = page.getByTestId('m-port');
    await expect(port).toBeEnabled();

    await sailTo(page, 0, 170);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x, s.z) > 125, 45_000, 250);
    await expect(port).toBeDisabled();
    // El botón lleva la misma explicación en su title que el de escritorio (se comprobaba en «AC-66», con m-port montado y
    // oculto, hasta O-333)
    await expect(port).toHaveAttribute('title', 'Solo en la zona segura');
    // En táctil no hay title visible: el toque es lo único que puede explicarlo (DT-02)
    await port.tap({ force: true });
    await expect(page.getByTestId('toasts').locator('.toast:visible', { hasText: PORT_NOTICE })).toHaveCount(1);
    await expect(page.getByTestId('shop')).toHaveCount(0);

    await sailTo(page, 0, 75);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x, s.z) < 100, 45_000, 250);
    await expect(port).toBeEnabled();
    await port.tap();
    await expect(page.getByTestId('shop')).toBeVisible();
  });

  test('AC-127 @mobile: en 390×844, 4 toques en Puerto fuera de la zona dejan un solo aviso, que caduca a TOAST_MS del último toque', async ({ page }) => {
    test.setTimeout(120_000);
    if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS);
    await enterGame(page, SHIPYARD);
    const port = page.getByTestId('m-port');
    await sailTo(page, 0, 170);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x, s.z) > 125, 45_000, 250);
    await expect(port).toBeDisabled();
    // O-295: los toques y la vida del aviso, con Clerk ya fuera de `loading`. Su timeout con la clave ficticia (+15 s) caía dentro
    // de la vida del aviso, y su frame largo dejaba la retirada 2 frames tarde (QA-104 §7)
    await clerkSettled(page, 'AC-127');
    // Hora del último toque y, desde ahí, el instante en que el aviso sale del DOM visible (MutationObserver: no depende
    // del ritmo de frames del render por software)
    await page.evaluate(() => {
      document.addEventListener('click', (e) => {
        if (!(e.target as Element).closest('[data-testid="m-port"]')) return;
        const w = window as unknown as { firstPortTap?: number; lastPortTap: number };
        w.lastPortTap = performance.now();
        w.firstPortTap ??= w.lastPortTap;
      }, true);
    });
    const notice = page.getByTestId('toasts').locator('.toast:visible', { hasText: PORT_NOTICE });
    for (let i = 0; i < 4; i++) {
      await port.tap({ force: true });
      await expect(notice, `toque ${i + 1}`).toHaveCount(1);
      await expect(page.getByTestId('toasts').locator('.toast:visible'), `toque ${i + 1}: sin otros avisos`).toHaveCount(1);
      await page.waitForTimeout(400);
    }
    // Desde ahí, 2 medidas: el instante en que el aviso sale del DOM visible (MutationObserver, en ms) y lo que enseña cada
    // frame (requestAnimationFrame), hasta el primer frame sin el aviso
    const { lifeMs, frames, lastTap } = await page.evaluate(
      (text) =>
        new Promise<{ lifeMs: number; frames: { p: number; shown: boolean }[]; lastTap: number }>((resolve) => {
          const lastTap = (window as unknown as { lastPortTap: number }).lastPortTap;
          const box = document.querySelector('[data-testid="toasts"]')!;
          const shown = () => Array.from(box.querySelectorAll<HTMLElement>('.toast')).some((t) => t.offsetParent !== null && t.textContent?.includes(text));
          const frames: { p: number; shown: boolean }[] = [];
          let lifeMs: number | null = null;
          const observer = new MutationObserver(() => {
            if (lifeMs === null && !shown()) {
              lifeMs = performance.now() - lastTap;
              observer.disconnect();
            }
          });
          observer.observe(box, { childList: true, subtree: true });
          if (!shown()) lifeMs = performance.now() - lastTap;
          const frame = (p: number) => {
            const visible = shown();
            frames.push({ p, shown: visible });
            if (!visible && lifeMs !== null) resolve({ lifeMs, frames, lastTap });
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }),
      PORT_NOTICE
    );
    // O-295 (el control de GameApp, condición 3 de producto): el instante en que Clerk sale de `loading`, el inicio de la
    // ventana (el 1.er toque) y la vida del aviso desde el 4.º toque, en el reloj de la página (desde la carga). Va antes de las
    // aserciones, para que salga también en un rojo
    const { clerk, firstTap } = await page.evaluate(() => {
      const w = window as unknown as { __clerkOut?: { at: number; how: string }; firstPortTap?: number };
      return { clerk: w.__clerkOut ?? null, firstTap: w.firstPortTap ?? NaN };
    });
    const s = (ms: number) => `+${(ms / 1000).toFixed(2)} s`;
    const clerkInLife = !!clerk && clerk.at >= lastTap && clerk.at <= lastTap + TOAST_MS;
    console.log(`AC-127: Clerk ${clerk ? `sale de loading a ${s(clerk.at)} (${clerk.how})` : 'sigue en loading'} · la ventana empieza en el 1.er toque, a ${s(firstTap)} · el aviso vive desde el 4.º toque, a ${s(lastTap)}, hasta ${s(lastTap + lifeMs)} (con TOAST_MS acabaría a ${s(lastTap + TOAST_MS)}) · Clerk dentro de esa vida: ${clerkInLife}`);
    console.log(`AC-127: el aviso del Puerto caduca a ${Math.round(lifeMs)} ms del 4.º toque (TOAST_MS ${TOAST_MS})`);
    // La cota inferior se queda en ms (O-254): es la que prueba que la vida se reinicia con cada toque, y un frame lento no
    // la infla
    expect(lifeMs).toBeGreaterThanOrEqual(TOAST_MS - 100);
    // La superior, en frames (O-254, regla de O-157 con el margen de O-158): el aviso ya no se ve, como mucho, en el frame
    // siguiente al primero que empieza TOAST_MS después del último toque. Lo quita un setTimeout (hud-store.ts,
    // scheduleDismiss), no un ticker del frame, y en llvmpipe esa tarea puede caer detrás del rAF siguiente: de ahí el margen
    const expiry = frames.findIndex((f) => f.p >= lastTap + TOAST_MS);
    const due = expiry < 0 ? frames.length : Math.min(frames.length, expiry + REACT_COMMIT_FRAMES);
    const goneAt = frames.findIndex((f) => !f.shown);
    const at = (i: number) => (i >= 0 && i < frames.length ? `${Math.round(frames[i].p - lastTap)} ms` : '—');
    console.log(`AC-127: sin el aviso desde el frame ${goneAt} (${at(goneAt)} del toque); el primero tras TOAST_MS es el ${expiry} (${at(expiry)}) y el debido, el ${due}`);
    expect(goneAt, 'un frame sin el aviso').toBeGreaterThanOrEqual(0);
    expect(goneAt, `sin el aviso en el frame ${goneAt}; el debido es el ${due}`).toBeLessThanOrEqual(due);
    msBound(`AC-127: la vida del aviso desde el 4.º toque (TOAST_MS ${TOAST_MS} + 100)`, lifeMs, TOAST_MS + 100, cadence(frames));
  });
});

test.describe('Rendimiento en combate @perf', () => {
  test('AC-85: 20 s de combate continuo (dos jugadores disparándose) con ≤ 10 commits/s de media', async ({ browser }) => {
    test.setTimeout(150_000);
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const a = await ctxA.newPage();
      const b = await ctxB.newPage();
      await installCommitCounter(a);
      const netA = trackSocket(a);
      await enterGame(a, own.url);
      await enterGame(b, own.url);
      const idA = (await me(a))!.id;
      const idB = (await me(b))!.id;
      // O-295: los 20 s de commits de A, con Clerk fuera de `loading`
      await clerkSettled(a, 'AC-85');
      await pvpReady(a, b);
      // Cada uno selecciona al otro con un clic y ataca con Espacio
      for (const [p, target] of [[a, idB], [b, idA]] as const) {
        await clickShip(p, target);
        await p.keyboard.press('Space');
      }
      await waitFor(async () => volleysBy(netA, idA).length > 0 && volleysBy(netA, idB).length > 0, (ok) => ok, 10_000, 100);
      await a.mouse.move(5, 450); // fuera del HUD y de los barcos

      const c0 = await commits(a);
      const v0 = { mine: volleysBy(netA, idA).length, theirs: volleysBy(netA, idB).length };
      await a.waitForTimeout(20_000);
      const total = (await commits(a)) - c0;
      const rate = total / 20;
      const shot = volleysBy(netA, idA).length - v0.mine;
      const received = volleysBy(netA, idB).length - v0.theirs;
      const [hpA, hpB] = [(await me(a))!, (await me(b))!];
      console.log(`AC-85: ${rate.toFixed(2)} commits/s · andanadas en 20 s: A ${shot}, B ${received} · vida A ${hpA.hp}/${hpA.maxHp}, B ${hpB.hp}/${hpB.maxHp}`);
      // Combate continuo: los dos dispararon cada recarga (4 s) durante toda la ventana
      expect(shot).toBeGreaterThanOrEqual(4);
      expect(received).toBeGreaterThanOrEqual(4);
      expect(hpA.state).toBe('alive');
      expect(total, 'el contador está vivo: la vida de los dos paneles cambió').toBeGreaterThan(0);
      expect(rate).toBeLessThanOrEqual(10);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
