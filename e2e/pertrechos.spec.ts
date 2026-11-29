// E21 en el navegador (BACKLOG AC-271, AC-273 a AC-276 y AC-279; ART-DIRECTION «Pertrechos (1.4)», D136 a D141 y las reglas
// PT-1 a PT-3, PT-6 y PT-7; VFX-SPEC §17.6, VFX-32). Servidor propio con el escenario "pertrechos" (la Fragata con todo a N3, las
// cargas de la lámina C y un mercante quieto a 90 m del puesto) o "pertrechos-out" (Viento y Bala ligera a 0 y 1 andanada de
// calibrada). Las pistas de primera sesión van vistas, como en las capturas; la bienvenida (D143), si sale, se cierra.
// Lo que controla el HUD se cuenta en frames (la regla de O-157 y O-158): los ms van al log y solo se asertan a ≥ 30 fps
import { expect, Page, test } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { PERTRECHOS } from '../server/scenarios';
import { pwCards } from '../src/client/pertrechos';
import type { PlayerView } from '../src/game/types';
import { DebugShip, enterGame, installCommitCounter, commits, me, ships, trackSocket, waitFor } from './helpers';
import { intents, intentNames, Net, sailTo, volleysBy } from './net';
import { OwnServer, startOwnServer } from './own-server';

const PW_INTENTS = new Set(['usePower', 'selectAmmo']);
const pwIntents = (net: Net) => intents(net).filter((i) => PW_INTENTS.has(i.name));
const FPS30_MS = 34;

// Lo que lee el test del cliente: el estado privado, el fin de los poderes propios, el reloj del servidor y el alcance del círculo
type Probe = { am: string; stock: Record<string, number>; cd: Record<string, number>; pw: { w?: number; p?: number } | null; t: number; range: number; target: string | null };
const probe = (page: Page) =>
  page.evaluate((): Probe => {
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
      client: { player: { am: string; stock: Record<string, number>; cd: Record<string, number> }; ownPowers(): { w?: number; p?: number } | undefined; serverTime(): number; myTargetId(): string | null };
      effectiveRangeM(): number;
    };
    const p = rt.client.player;
    return { am: p.am, stock: { ...p.stock }, cd: { ...p.cd }, pw: rt.client.ownPowers() ?? null, t: rt.client.serverTime(), range: rt.effectiveRangeM(), target: rt.client.myTargetId() };
  });

async function enter(page: Page, server: OwnServer): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // pistas vistas
  await enterGame(page, server.url);
  await closeWelcome(page);
}

// La bienvenida de los pertrechos (D143) sale en cada entrada del invitado; aquí estorbaría las cajas y los clics
async function closeWelcome(page: Page): Promise<void> {
  const welcome = page.getByTestId('pw-welcome');
  try {
    await welcome.waitFor({ state: 'visible', timeout: 1500 });
  } catch {
    return;
  }
  await welcome.getByRole('button', { name: 'Cerrar' }).click();
  await expect(welcome).toBeHidden();
}

const merchantOf = async (page: Page): Promise<DebugShip> => (await ships(page)).find((s) => s.kind === 'merchant')!;

async function sailToPost(page: Page, post: { x: number; z: number }): Promise<void> {
  await sailTo(page, post.x, post.z);
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3 && Math.abs((s as unknown as { speed?: number }).speed ?? 0) < 0.5, 60_000, 250);
}

async function pressAndSettle(page: Page, key: string, ms = 250): Promise<void> {
  await page.keyboard.press(key);
  await page.waitForTimeout(ms);
}

test.describe('Pertrechos, escritorio ("pertrechos")', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  test('AC-273 (a) a (e) y AC-279: teclas, clics, el ataque sigue y el círculo con la Bala ligera', async ({ page }) => {
    test.setTimeout(150_000);
    const net = trackSocket(page);
    await enter(page, server);
    await sailToPost(page, PERTRECHOS.post);
    const merchant = await merchantOf(page);
    await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
    const range = page.getByTestId('target-range');

    // AC-279 con la rasa: el círculo en 80 m y «Fuera de alcance» a 90 m
    await expect(range).toContainText('Fuera de alcance');
    expect((await probe(page)).range).toBe(80);
    await expect(page.getByTestId('range-ammo')).toHaveCount(0);

    // AC-273 (b): 3 con la rasa → calibrated; 3 otra vez → normal; 3 → calibrated; 4 con la calibrada → light
    net.reset();
    for (const k of ['3', '3', '3', '4']) await pressAndSettle(page, k, 150);
    await waitFor(() => probe(page), (p) => p.am === 'light');
    expect(pwIntents(net).map((i) => (i.data as { ammo: string }).ammo)).toEqual(['calibrated', 'normal', 'calibrated', 'light']);

    // AC-279 con la ligera: 95 m, «En alcance», su icono tras la distancia (D140) y la pastilla junto al barco (D138, PT-6)
    await expect(range).toContainText('En alcance');
    expect((await probe(page)).range).toBe(95);
    await expect(page.getByTestId('range-ammo')).toBeVisible();
    const chip = page.locator('[data-plate][data-relation="self"] [data-testid="ammo-chip"]');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('data-ammo', 'light');
    await expect(chip).toHaveText('20');
    await expect(page.getByTestId('btn-light')).toHaveAttribute('aria-pressed', 'true');
    console.log(`AC-279: ligera → círculo ${(await probe(page)).range} m y «${(await range.innerText()).trim()}»`);

    // Atacar con la ligera; AC-273 (e): ninguna pulsación cancela el ataque
    await page.keyboard.press('Space');
    await waitFor(() => probe(page), (p) => p.target === merchant.id);
    net.reset();

    // AC-273 (a): 1 envía 1 usePower, y mantenerla no lo repite
    await page.keyboard.down('1');
    await page.keyboard.down('1');
    await page.keyboard.down('1');
    await page.keyboard.up('1');
    await page.waitForTimeout(400);
    expect(pwIntents(net)).toEqual([{ name: 'usePower', data: { power: 'wind' } }]);
    const wind = page.getByTestId('btn-wind');
    await expect(wind).toHaveAttribute('data-power-state', 'active');

    // AC-273 (c): el Viento ya activo no envía nada y la ranura y el aviso dicen por qué
    net.reset();
    await pressAndSettle(page, '1', 400);
    expect(pwIntents(net)).toEqual([]);
    expect(await wind.getAttribute('title')).toMatch(/^Viento a favor: quedan \d+ s$/);
    await expect(page.locator('[data-toast-key="pertrechos"]')).toHaveText('Viento a favor ya está activo');

    // AC-273 (d): un clic en cada ranura hace lo que su tecla: la Pólvora y la calibrada
    net.reset();
    await page.getByTestId('btn-powder').click();
    await page.getByTestId('btn-calibrated').click();
    await page.waitForTimeout(400);
    expect(pwIntents(net)).toEqual([
      { name: 'usePower', data: { power: 'powder' } },
      { name: 'selectAmmo', data: { ammo: 'calibrated' } }
    ]);
    // (e): sigue atacando el mismo objetivo, sin cancelAttack, stop ni moveTo
    expect(intentNames(net).filter((n) => !PW_INTENTS.has(n))).toEqual([]);
    expect((await probe(page)).target).toBe(merchant.id);
    // VFX-31 (§17.4): con la Pólvora activa, el número de daño lleva el barril delante; sin ella, oculto
    const barrels = page.locator('.wo-float [data-testid="float-powder"]');
    await expect.poll(async () => barrels.evaluateAll((els) => els.filter((e) => (e as HTMLElement).style.display !== 'none' && (e.closest('.wo-float') as HTMLElement).style.display !== 'none').length), { timeout: 15_000 }).toBeGreaterThan(0);
  });

  test('AC-276: Viento activo, Pólvora en enfriamiento y la calibrada cargada con 13; la ranura cambia en el frame del fin', async ({ page }) => {
    test.setTimeout(150_000);
    await installCommitCounter(page);
    await enter(page, server);
    // La Pólvora primero: 15 s después queda en enfriamiento (hasta los 45 s de su activación)
    await page.keyboard.press('2');
    await expect(page.getByTestId('btn-powder')).toHaveAttribute('data-power-state', 'active');
    await expect(page.getByTestId('btn-powder')).toHaveAttribute('data-power-block', 'cooldown', { timeout: 20_000 });
    await page.keyboard.press('1');
    await page.keyboard.press('3');
    const wind = page.getByTestId('btn-wind');
    await expect(wind).toHaveAttribute('data-power-state', 'active');
    await expect(page.getByTestId('btn-calibrated')).toHaveAttribute('aria-pressed', 'true');

    // Lo que ve, frente al servidor (PT-3): cargas, segundos ± 1 s, enfriamiento y munición con sus 13 andanadas
    const snap = await page.evaluate(() => {
      const attr = (id: string, a: string) => document.querySelector(`[data-testid="${id}"]`)!.getAttribute(a);
      const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { ownPowers(): { w?: number }; player: { cd: Record<string, number> }; serverTime(): number } };
      const t = rt.client.serverTime();
      return {
        windSeconds: Number(attr('btn-wind', 'data-power-seconds')),
        windStock: attr('btn-wind', 'data-stock'),
        windServer: Math.ceil(rt.client.ownPowers().w! - t),
        powderBlock: attr('btn-powder', 'data-power-block'),
        powderDisabled: attr('btn-powder', 'aria-disabled'),
        powderSeconds: Number(attr('btn-powder', 'data-power-seconds')),
        powderServer: Math.ceil(rt.client.player.cd.powder - t),
        calibrated: attr('btn-calibrated', 'data-stock'),
        loaded: attr('btn-calibrated', 'data-ammo-loaded')
      };
    });
    console.log(`AC-276: ${JSON.stringify(snap)}`);
    expect(Math.abs(snap.windSeconds - snap.windServer)).toBeLessThanOrEqual(1);
    expect(snap.windStock).toBe('2');
    expect(snap).toMatchObject({ powderBlock: 'cooldown', powderDisabled: 'true', calibrated: '13', loaded: '' });
    expect(Math.abs(snap.powderSeconds - snap.powderServer)).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-plate][data-relation="self"] [data-testid="ammo-chip"]')).toHaveText('13');
    await expect(page.locator('[data-plate][data-relation="self"] .wo-pw[data-power="wind"]')).toHaveText('Viento');

    // Los segundos bajan de 1 en 1 y la cuenta no pasa por React (AC-281 b: ≤ 1 commit/s)
    const before = await commits(page);
    const rec = await page.evaluate(
      () =>
        new Promise<{ seconds: number[]; frames: { p: number; t: number; state: string | null }[]; end: number; ms: number }>((resolve) => {
          const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { ownPowers(): { w?: number }; serverTime(): number } };
          const end = rt.client.ownPowers().w!;
          const el = document.querySelector('[data-testid="btn-wind"]')!;
          const seconds: number[] = [];
          const frames: { p: number; t: number; state: string | null }[] = [];
          const start = performance.now();
          const loop = (p: number) => {
            const t = rt.client.serverTime();
            const s = el.getAttribute('data-power-seconds');
            const state = el.getAttribute('data-power-state');
            if (state === 'active' && s && Number(s) !== seconds[seconds.length - 1]) seconds.push(Number(s));
            if (t > end - 1.5) frames.push({ p, t, state });
            if (t > end + 0.6) resolve({ seconds, frames, end, ms: performance.now() - start });
            else requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
        })
    );
    const after = await commits(page);
    // ≈ 15 s de cuenta y el cambio de estado al acabar; el sync del HUD no cambia nada en reposo (AC-281 b: ≤ 1 commit/s)
    const span = Math.ceil(rec.ms / 1000);
    console.log(`AC-276: segundos ${rec.seconds.join(' ')} · commits durante la cuenta ${after - before}`);
    expect(after - before).toBeLessThanOrEqual(span);
    for (let i = 1; i < rec.seconds.length; i++) expect(rec.seconds[i]).toBe(rec.seconds[i - 1] - 1);
    // El fin (O-157 a): la ranura deja de estar activa en el primer frame con serverTime ≥ fin, o en el siguiente
    const first = rec.frames.findIndex((f) => f.t >= rec.end);
    const changed = rec.frames.findIndex((f) => f.state !== 'active');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(changed - first).toBeLessThanOrEqual(1);
    expect(changed).toBeGreaterThanOrEqual(first);
    const gaps = rec.frames.slice(1).map((f, i) => f.p - rec.frames[i].p).sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)] ?? Infinity;
    const ms = (rec.frames[changed].t - rec.end) * 1000;
    console.log(`AC-276: la ranura cambió ${ms.toFixed(0)} ms después del fin (frames ${first} → ${changed}, mediana entre frames ${median.toFixed(0)} ms)`);
    if (median <= FPS30_MS) expect(ms).toBeLessThanOrEqual(200);
    await expect(wind).toHaveAttribute('data-power-block', 'cooldown');
  });

  test('AC-273 (f): con el Astillero abierto, 1 activa el Viento y la tienda sigue abierta (activar no pone bajo fuego)', async ({ page }) => {
    const net = trackSocket(page);
    await enter(page, server);
    await page.keyboard.press('p');
    await expect(page.getByTestId('shop')).toBeVisible();
    net.reset();
    await pressAndSettle(page, '1', 500);
    expect(pwIntents(net)).toEqual([{ name: 'usePower', data: { power: 'wind' } }]);
    await expect(page.getByTestId('btn-wind')).toHaveAttribute('data-power-state', 'active');
    await expect(page.getByTestId('shop')).toBeVisible();
  });

  test('AC-275: el bucle sin pertrechos envía 0 usePower y 0 selectAmmo', async ({ page }) => {
    test.setTimeout(120_000);
    const net = trackSocket(page);
    await enter(page, server);
    const self = (await me(page))!;
    await page.mouse.click(self.screen!.sx, self.screen!.sy - 120); // navegar
    await page.waitForTimeout(300);
    await sailToPost(page, { x: PERTRECHOS.post.x + 20, z: PERTRECHOS.post.z });
    await page.keyboard.press('Tab'); // seleccionar
    await expect(page.getByTestId('target-frame')).toBeVisible();
    await page.keyboard.press('Space'); // atacar
    await page.waitForTimeout(500);
    await page.keyboard.press('r'); // reparar
    await page.keyboard.press('s');
    await page.keyboard.press('p'); // puerto (fuera de la zona: el aviso)
    await page.waitForTimeout(500);
    console.log(`AC-275: intenciones ${[...new Set(intentNames(net))].join(', ')}`);
    expect(intentNames(net).length).toBeGreaterThan(0);
    expect(pwIntents(net)).toEqual([]);
  });
});

test.describe('Pertrechos sin cargas ("pertrechos-out")', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos-out' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  test('AC-273 (c) sin cargas y AC-271: la última calibrada vuelve a la rasa sin cortar el ataque, con su aviso', async ({ page }) => {
    test.setTimeout(150_000);
    const net = trackSocket(page);
    await enter(page, server);
    const wind = page.getByTestId('btn-wind');
    const light = page.getByTestId('btn-light');
    await expect(wind).toHaveAttribute('data-power-block', 'empty');
    await expect(wind).toHaveAttribute('aria-disabled', 'true');
    await expect(wind).toHaveAttribute('title', 'Sin cargas de Viento: cómpralas en el puerto');
    await expect(light).toHaveAttribute('data-power-block', 'empty');
    await expect(light).toHaveAttribute('title', 'Sin Bala ligera: cómprala en el puerto');
    net.reset();
    await pressAndSettle(page, '1');
    await pressAndSettle(page, '4');
    await light.click({ force: true }); // aria-disabled (como Puerto, AC-66): el clic llega y dice por qué
    await page.waitForTimeout(300);
    expect(pwIntents(net)).toEqual([]);
    await expect(page.locator('[data-toast-key="pertrechos"]')).toHaveText('Sin Bala ligera: cómprala en el puerto');

    // AC-271: a 70 m (dentro de los 80 de la rasa y la calibrada), la calibrada con 1 andanada y al ataque
    await sailToPost(page, { x: PERTRECHOS.merchant.x + 70, z: PERTRECHOS.merchant.z });
    const merchant = await merchantOf(page);
    await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
    await page.keyboard.press('3');
    await waitFor(() => probe(page), (p) => p.am === 'calibrated');
    // El instante en que llega el estado con la rasa y 0 cargas, y el del aviso en el DOM, contados en frames
    await page.evaluate(() => {
      const w = window as unknown as { __frame: number; __out?: { t: number; f: number }; __toast?: { t: number; f: number } };
      w.__frame = 0;
      const tick = () => {
        w.__frame++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { onPlayer(l: (p: { am: string; stock: Record<string, number> }) => void): () => void } };
      rt.client.onPlayer((p) => {
        if (!w.__out && p.am === 'normal' && p.stock.calibrated === 0) w.__out = { t: performance.now(), f: w.__frame };
      });
      new MutationObserver(() => {
        if (!w.__toast && document.querySelector('[data-toast-key="ammo-out"]')) w.__toast = { t: performance.now(), f: w.__frame };
      }).observe(document.querySelector('[data-testid="toasts"]')!, { childList: true, subtree: true });
    });
    net.reset();
    await page.keyboard.press('Space');
    const out = await waitFor(() => probe(page), (p) => p.stock.calibrated === 0 && p.am === 'normal', 20_000);
    expect(out.target).toBe(merchant.id); // el ataque sigue
    await expect(page.locator('[data-toast-key="ammo-out"]')).toHaveText('Se acabó la Bala calibrada: vuelve la bala rasa');
    await expect(page.getByTestId('btn-calibrated')).toHaveAttribute('data-power-block', 'empty');
    await expect(page.locator('[data-plate][data-relation="self"] [data-testid="ammo-chip"]')).toBeHidden();
    const t = await page.evaluate(() => {
      const w = window as unknown as { __out: { t: number; f: number }; __toast: { t: number; f: number } };
      return { ms: w.__toast.t - w.__out.t, frames: w.__toast.f - w.__out.f };
    });
    console.log(`AC-271: aviso ${t.ms.toFixed(0)} ms y ${t.frames} frames después del estado con la rasa`);
    expect(t.frames).toBeLessThanOrEqual(1);
    // La andanada siguiente sale con la rasa (sin `am`) y no hubo selectAmmo
    const myId = (await me(page))!.id;
    await waitFor(async () => volleysBy(net, myId), (v) => v.length >= 2, 20_000, 250);
    const volleys = volleysBy(net, myId) as { am?: string }[];
    expect(volleys[0].am).toBe('c');
    expect(volleys[1].am).toBeUndefined();
    expect(pwIntents(net)).toEqual([]);
  });

  test('AC-274 (c) @mobile: el botón Munición salta la ligera sin cargas', async ({ page }) => {
    const net = trackSocket(page);
    await enter(page, server);
    const ammo = page.getByTestId('m-ammo');
    await expect(ammo).toHaveAttribute('aria-label', 'Munición: Rasa');
    net.reset();
    await ammo.tap();
    await expect(ammo).toHaveAttribute('aria-label', 'Munición: Calibrada, 1');
    await ammo.tap();
    await expect(ammo).toHaveAttribute('aria-label', 'Munición: Rasa');
    await page.waitForTimeout(300);
    expect(pwIntents(net).map((i) => (i.data as { ammo: string }).ammo)).toEqual(['calibrated', 'normal']);
  });
});

test.describe('Pertrechos, móvil @mobile ("pertrechos")', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  type Box = { x: number; y: number; width: number; height: number };
  const PT2 = {
    '390x844': { 'm-wind': [80, 704], 'm-powder': [140, 704], 'm-ammo': [200, 704] },
    '844x390': { 'm-wind': [76, 326], 'm-powder': [136, 326], 'm-ammo': [196, 326] }
  } as const;

  async function checkBoxes(page: Page, size: keyof typeof PT2): Promise<void> {
    const others = ['m-attack', 'm-target', 'm-repair', 'm-port', 'options-button', 'player-frame', 'minimap'];
    const boxes: Record<string, Box> = {};
    for (const id of [...Object.keys(PT2[size]), ...others]) {
      const b = await page.getByTestId(id).boundingBox();
      if (b) boxes[id] = b;
    }
    console.log(`AC-274 (${size}): ${Object.entries(boxes).map(([id, b]) => `${id} ${Math.round(b.width)}×${Math.round(b.height)}@${Math.round(b.x)},${Math.round(b.y)}`).join(' · ')}`);
    for (const [id, [x, y]] of Object.entries(PT2[size])) {
      const b = boxes[id];
      expect(b, id).toBeTruthy();
      // PT-2: en su sitio, de 52 × 52 (± 1 px)
      expect(Math.abs(b.x - x), `${id} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(b.y - y), `${id} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(b.width - 52)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.height - 52)).toBeLessThanOrEqual(1);
      if (size === '844x390') expect(b.x + b.width <= 264 || b.x >= 580, `${id} fuera del centro libre`).toBe(true);
      // AC-274 (a): a ≥ 8 px de cualquier otra caja del HUD y sin solapes
      for (const [other, o] of Object.entries(boxes)) {
        if (other === id) continue;
        const gapX = Math.max(o.x - (b.x + b.width), b.x - (o.x + o.width));
        const gapY = Math.max(o.y - (b.y + b.height), b.y - (o.y + o.height));
        expect(Math.max(gapX, gapY), `${id} a ${other}`).toBeGreaterThanOrEqual(8 - 0.5);
      }
    }
  }

  test('AC-274 (a) y PT-2: los 3 botones en 390×844 y en 844×390', async ({ page }) => {
    await enter(page, server);
    await checkBoxes(page, '390x844');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    await checkBoxes(page, '844x390');
  });

  test('AC-274 (b) a (d) y AC-276: cada toque, 1 intención; Munición pasa a la siguiente; no navega ni selecciona', async ({ page }) => {
    const net = trackSocket(page);
    await enter(page, server);
    net.reset();
    await page.getByTestId('m-wind').tap();
    const wind = page.getByTestId('m-wind');
    await expect(wind).toHaveAttribute('data-power-state', 'active');
    const seconds = Number(await wind.getAttribute('data-power-seconds'));
    expect(seconds).toBeGreaterThanOrEqual(13);
    expect(seconds).toBeLessThanOrEqual(15);
    await expect(wind).toHaveAttribute('data-stock', '2');
    const ammo = page.getByTestId('m-ammo');
    for (const label of ['Munición: Calibrada, 13', 'Munición: Ligera, 20', 'Munición: Rasa']) {
      await ammo.tap();
      await expect(ammo).toHaveAttribute('aria-label', label);
    }
    await page.waitForTimeout(400);
    expect(pwIntents(net)).toEqual([
      { name: 'usePower', data: { power: 'wind' } },
      { name: 'selectAmmo', data: { ammo: 'calibrated' } },
      { name: 'selectAmmo', data: { ammo: 'light' } },
      { name: 'selectAmmo', data: { ammo: 'normal' } }
    ]);
    // (d): ni moveTo ni objetivo
    expect(intentNames(net).filter((n) => !PW_INTENTS.has(n))).toEqual([]);
    expect(await page.evaluate(() => (window.__SEA_BATTLE__!.hud() as { selectedId: string | null }).selectedId)).toBeNull();
  });
});

// AC-262 (D142, PT-9): la pestaña Pertrechos en los 3 tamaños, con las cifras del barco activo frente a las constantes (pwCards,
// la misma función que pinta la tienda, con los niveles y el oro que da el servidor), con 2 barcos distintos: la Fragata con
// todo a N3 ("pertrechos") y la Balandra a nivel 1 (el servidor "shipyard" del harness)
async function checkShopTab(page: Page, label: string): Promise<void> {
  await page.keyboard.press('p').catch(() => {});
  if (!(await page.getByTestId('shop').isVisible())) await page.getByTestId(label.startsWith('1440') ? 'btn-port' : 'm-port').click();
  await expect(page.getByTestId('shop')).toBeVisible();
  await page.getByTestId('tab-pertrechos').click();
  await expect(page.getByTestId('pw-tab')).toBeVisible();
  const player = (await page.evaluate(() => window.__SEA_BATTLE__!.player())) as PlayerView;
  const want = pwCards(player);
  for (const c of want) {
    const effect = c.effects.map((e) => `${e.label} ${e.from} → ${e.to}`).join(' · ');
    await expect(page.getByTestId(`pw-effect-${c.id}`)).toHaveText(effect);
    await expect(page.getByTestId(`pw-stock-${c.id}`)).toHaveText(`${c.have.toLocaleString('es-ES')} / ${c.max.toLocaleString('es-ES')} ${c.unit}`);
    if (c.full) await expect(page.getByTestId(`pw-full-${c.id}`)).toHaveText('Lleno');
    else {
      const card = page.getByTestId(`pw-card-${c.id}`);
      await expect(card.locator('.card__price')).toHaveText(String(c.price));
      await expect(card.locator('.pw-lot')).toHaveText(`· ${c.lotText}`);
      if (c.missing > 0) {
        await expect(card.locator('.card__why')).toHaveText(`Te faltan ${c.missing}`);
        await expect(page.getByTestId(`buy-${c.id}`)).toBeDisabled();
      }
    }
  }
  await expect(page.locator('.pw-intro')).toContainText('Opcionales:');
  // Ningún texto recortado y, en escritorio, el panel dentro de 880 × 672 (D85)
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="pw-tab"] .card__stats, [data-testid="pw-tab"] .card__title, [data-testid="pw-tab"] .card__foot, .pw-intro, .pw-section')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.textContent)
  );
  expect(clipped, `${label}: textos recortados`).toEqual([]);
  const panel = (await page.locator('.shop').boundingBox())!;
  console.log(`AC-262 (${label}, ${player.activeShip}): panel ${Math.round(panel.width)} × ${Math.round(panel.height)} · ${want.map((c) => `${c.id} ${c.effects.map((e) => `${e.from}→${e.to}`).join('/')}`).join(' · ')}`);
  if (label.startsWith('1440')) {
    expect(panel.width).toBeLessThanOrEqual(880);
    expect(panel.height).toBeLessThanOrEqual(672);
  }
}

test.describe('AC-262: la pestaña Pertrechos', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  test('1440×900: la Fragata y la Balandra; comprar sube las cargas sin cerrar la tienda', async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, server);
    await checkShopTab(page, '1440×900');
    await page.getByTestId('buy-wind').click();
    await expect(page.getByTestId('pw-stock-wind')).toHaveText('4 / 5 cargas');
    await expect(page.getByTestId('shop-gold')).toContainText('150');
    await expect(page.getByTestId('shop')).toBeVisible();
    await expect(page.getByTestId('pw-card-calibrated').locator('.card__why')).toHaveText('Te faltan 150');
    // El otro barco: la Balandra a nivel 1 del servidor "shipyard"
    await page.keyboard.press('Escape');
    await page.addInitScript(() => localStorage.setItem('sea-battle-guest-id', `pw${Math.random().toString(36).slice(2, 10)}`));
    await enterGame(page, `http://localhost:${PORTS.empty}`);
    await closeWelcome(page);
    await checkShopTab(page, '1440×900');
  });

  test('390×844 y 844×390 @mobile', async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, server);
    await checkShopTab(page, '390×844');
    await page.getByTestId('shop').locator('.shop__close').tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    await checkShopTab(page, '844×390');
  });
});
