// AC-131 y AC-132 de punta a punta, con la BD de verdad (los «ganchos de la BD» de AD-34): el servidor propio habla con su
// Postgres temporal a través de un proxy TCP de este proceso, que corta la BD (parada) sin pararla. El cliente de D50 ya
// tiene su e2e simulando el servidor (e2e/progress-states.spec.ts); este comprueba que el servidor real lo dispara. Usuario
// de prueba (?testUser=), que solo existe con el modo invitado y se guarda como un usuario de Clerk
import { expect, Page, test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { Client } from 'pg';
import { startPgProxy, PgProxy } from '../server/__tests__/fixtures/pg-proxy';
import { startTempCluster, TempCluster } from '../server/__tests__/pg/cluster';
import { migrate } from '../server/db/migrate';
import { createPool } from '../server/db/pool';
import { LegacyProgress, migrated, rowV1, rowV4 } from '../server/__tests__/fixtures/progress-rows';
import { upgradePrice } from '../src/game/constants';
import { SavedProgress } from '../server/progress';
import { envNoise, openUpgrades, trackSocket, waitFor } from './helpers';
import { OwnServer, startOwnServer } from './own-server';

const SHOTS = path.join(__dirname, '..', 'qa-artifacts', 'persistence');
// Filas de la 1.2 que se siembran; lo que la 1.4 juega con ellas es migrated (AC-219 y AC-261 c)
const SLOOP_ONLY: LegacyProgress = { gold: 2000, upgrades: { cannons: 1, hull: 1, sails: 1 }, ownedShips: ['sloop'], activeShip: 'sloop', xp: 0 };
const FRIGATE: LegacyProgress = { gold: 1234, upgrades: { cannons: 2, hull: 3, sails: 1 }, ownedShips: ['sloop', 'brig', 'frigate'], activeShip: 'frigate', xp: 0 };

let cluster: TempCluster;
let proxy: PgProxy;
let server: OwnServer;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  cluster = await startTempCluster();
  const pool = createPool(cluster.url);
  await migrate(pool);
  await pool.end();
  proxy = await startPgProxy(cluster.url);
  server = await startOwnServer({ DATABASE_URL: proxy.url, SEA_BATTLE_NPCS: '0' });
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterEach(() => proxy.restore());

test.afterAll(async () => {
  await server?.kill();
  await proxy?.close();
  await cluster?.stop();
});

async function sql(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const client = new Client({ connectionString: cluster.url });
  await client.connect();
  try {
    return (await client.query(text, params)).rows;
  } finally {
    await client.end();
  }
}

const seed = (userId: string, state: unknown) => sql('INSERT INTO player_progress (user_id, state) VALUES ($1, $2)', [userId, state]);
const rawRow = async (userId: string) => JSON.stringify(await sql('SELECT state::text AS s, revision::text AS r, updated_at::text AS u FROM player_progress WHERE user_id = $1', [userId]));
// Todo SavedProgress, también el `stock` de la 1.4: el tipo de retorno hace que una clave nueva rompa el typecheck aquí,
// en vez de dejar fuera de la comparación lo que el cliente recibe
const progress = (page: Page) =>
  page.evaluate((): SavedProgress | null => {
    const p = window.__SEA_BATTLE__!.player() as SavedProgress | null;
    return p ? { gold: p.gold, xp: p.xp, ships: p.ships, activeShip: p.activeShip, families: p.families, family: p.family, stock: p.stock } : null;
  });
const joins = (sent: string[]) => sent.filter((m) => m.startsWith('42["join"')).length;

async function openLoadFailed(page: Page, user: string) {
  await page.goto(`${server.url}/game?testUser=${user}`);
  const overlay = page.getByTestId('connection-overlay');
  await expect(overlay).toHaveAttribute('data-state', 'load-failed', { timeout: 15_000 });
  return overlay;
}

test('AC-131: registro corrupto → «Progreso no disponible» sin entrar al mundo y la fila intacta aunque reintente; reparada la fila, entra con su progreso', async ({ page }) => {
  test.setTimeout(90_000);
  await seed('test-rota', rowV1({ ...FRIGATE, gold: -5 }));
  const before = await rawRow('test-rota');
  const overlay = await openLoadFailed(page, 'rota');
  await expect(overlay).toContainText('Progreso no disponible');
  await expect(overlay).toContainText('No podemos cargar tu progreso ahora mismo');
  await expect(page.getByTestId('offline-detail')).toHaveText('Lo que tenías guardado sigue intacto.');
  const retry = page.getByTestId('btn-retry');
  await expect(retry).toBeFocused();
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(await page.locator('[data-hud-block]').count()).toBe(0);
  await page.screenshot({ path: path.join(SHOTS, 'ac131-load-failed.png') });

  await retry.click();
  await expect(page.getByTestId('offline-detail')).toHaveText('Sigue sin responder. Prueba de nuevo en unos segundos.');
  expect(await rawRow('test-rota')).toBe(before); // byte a byte

  await sql('UPDATE player_progress SET state = $2 WHERE user_id = $1', ['test-rota', rowV1(FRIGATE)]);
  await retry.click();
  await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 15_000 });
  await expect(overlay).toHaveCount(0);
  expect(await progress(page)).toEqual(migrated(FRIGATE));
});

test('AC-131: con la BD colgada, 3 clics en Reintentar a 120 ms lanzan 1 intento («Reintentando…»); a los 3 s falla con el detalle nuevo; al volver la BD, entra', async ({ page }) => {
  test.setTimeout(90_000);
  await seed('test-cuelga', rowV1(FRIGATE));
  proxy.cut();
  const socket = trackSocket(page);
  await openLoadFailed(page, 'cuelga');
  const retry = page.getByTestId('btn-retry');
  proxy.hang();
  const before = joins(socket.sent);
  const t0 = Date.now();
  // Mientras espera, el botón lleva aria-disabled (D55) y Playwright no lo pulsaría: force simula los clics de más del
  // jugador, que sí llegan al botón y no deben lanzar otro intento
  await retry.click();
  await page.waitForTimeout(120);
  await retry.click({ force: true });
  await page.waitForTimeout(120);
  await retry.click({ force: true });
  await expect(retry).toHaveText('Reintentando…');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByTestId('offline-detail')).toHaveText('Sigue sin responder. Prueba de nuevo en unos segundos.', { timeout: 10_000 });
  console.log(`AC-131 (e2e): BD colgada, el reintento falla a los ${Date.now() - t0} ms`);
  expect(joins(socket.sent) - before).toBe(1);
  await expect(retry).toHaveText('Reintentar');

  proxy.restore();
  await retry.click();
  await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 15_000 });
  expect(await progress(page)).toEqual(migrated(FRIGATE));
});

test('AC-131: con la BD parada al entrar sale el mismo overlay; al volver la BD, Reintentar entra con su progreso', async ({ page }) => {
  test.setTimeout(90_000);
  await seed('test-bea', rowV1(FRIGATE));
  proxy.cut();
  await openLoadFailed(page, 'bea');
  proxy.restore();
  await page.getByTestId('btn-retry').click();
  await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 15_000 });
  expect(await progress(page)).toEqual(migrated(FRIGATE));
});

test('AC-132: con la BD caída en partida, el aviso es el primero de la columna, Puerto se deshabilita y P avisa; al volver la BD, «Progreso guardado»', async ({ page }) => {
  test.setTimeout(90_000);
  await seed('test-ana', rowV1(SLOOP_ONLY));
  await page.goto(`${server.url}/game?testUser=ana`);
  await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 30_000 });

  // Con la tienda abierta llega el corte: la compra no se confirma, la tienda no se cierra pero deja de vender
  await page.keyboard.press('KeyP');
  await expect(page.getByTestId('shop')).toBeVisible();
  await openUpgrades(page, 'sloop'); // 1.3 (D103): las mejoras de la Balandra, desde su tarjeta
  proxy.cut();
  await page.getByTestId('buy-cannons-2').click();
  const banner = page.getByTestId('save-warning');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toHaveText('Progreso sin guardar, reintentando…');
  // Con la tienda abierta, el rechazo del servidor no va a la columna del HUD (O-48), y la franja manda: su mismo texto no
  // sale además dentro del Astillero (ART-DIRECTION §14, «Avisos con el Astillero abierto»)
  await expect(page.getByTestId('shop-unsaved')).toBeVisible();
  await expect(page.getByTestId('toasts')).not.toContainText('La tienda no está disponible: no podemos guardar');
  await expect(page.getByTestId('shop-notice').filter({ hasText: 'La tienda no está disponible: no podemos guardar' })).toHaveCount(0);
  await expect(page.getByTestId('buy-hull-2')).toBeDisabled();
  expect((await progress(page))?.ships.sloop?.cannons).toBe(1);
  expect(await page.evaluate(() => document.querySelector('[data-testid="toasts"]')?.firstElementChild?.getAttribute('data-testid'))).toBe('save-warning');
  await page.screenshot({ path: path.join(SHOTS, 'ac132-unsaved-shop.png') });

  // Sin la tienda: Puerto deshabilitado con su motivo, y P no abre la tienda
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shop')).toHaveCount(0);
  const port = page.getByTestId('btn-port');
  await expect(port).toHaveAttribute('aria-disabled', 'true');
  await expect(port).toHaveAttribute('title', 'La tienda no está disponible: no podemos guardar');
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(300);
  await expect(page.getByTestId('shop')).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, 'ac132-unsaved.png') });

  // O-361 (D155): con los niveles abiertos, el motivo sale dentro de ellos, siguen abiertos y no va además a la columna, que
  // queda detrás. En los 5 tamaños de §12.11, a 16 px del borde de abajo y entero, en 1 línea o, donde no cabe, en 2
  await page.keyboard.press('KeyN');
  const notice = page.getByTestId('levels-notice');
  for (const [width, height, w, h] of [[1440, 900, 360, 36], [390, 844, 358, 36], [844, 390, 360, 36], [360, 640, 328, 54], [320, 568, 288, 54]]) {
    await page.setViewportSize({ width, height });
    await page.keyboard.press('KeyP');
    await expect(notice).toHaveText('La tienda no está disponible: no podemos guardar');
    const m = await notice.evaluate((el) => {
      const [b, p] = [el, el.parentElement!].map((e) => e.getBoundingClientRect());
      return { w: b.width, h: b.height, bottom: p.bottom - parseFloat(getComputedStyle(el.parentElement!).borderBottomWidth) - b.bottom, cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight, svgs: el.querySelectorAll('svg').length };
    });
    console.log(`O-361, guardado caído en ${width}×${height}: ${JSON.stringify(m)}`);
    expect([m.w - w, m.h - h, m.bottom - 16].every((d) => Math.abs(d) <= 1), `${width}×${height}: ${JSON.stringify(m)}`).toBe(true);
    expect([m.cut, m.svgs]).toEqual([false, 0]);
  }
  expect(await page.getByTestId('toasts').textContent()).not.toContain('La tienda no está disponible: no podemos guardar'); // una vez: con reintentos, uno de más caducaría solo
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('KeyN');
  await expect(notice).toHaveCount(0);

  // Vuelve la BD: el reintento escribe, el aviso se va y sale «Progreso guardado»
  const t0 = Date.now();
  proxy.restore();
  await expect(banner).toHaveCount(0, { timeout: 40_000 });
  console.log(`AC-132 (e2e): aviso fuera ${Date.now() - t0} ms después de volver la BD`);
  await expect(page.getByTestId('toasts')).toContainText('Progreso guardado');
  await expect(port).toHaveAttribute('aria-disabled', 'false');
  await waitFor(() => page.evaluate(() => (window.__SEA_BATTLE__!.hud() as { saveWarning: boolean }).saveWarning), (u) => u === false, 1000);
});

// *Cambiado a propósito con la 1.3 (AC-226 a):* hasta la 1.2, la Goleta y el Navío de la fila no entraban en el mundo ni
// viajaban, y se jugaba con la Fragata; ahora se juegan, y la mejora es del barco activo. *Cambiado a propósito con la 1.4
// (GDD §13, 1.4; AC-261 c):* entra también con los pertrechos de bienvenida, y la escritura deja la fila en v: 4, no en v: 3
test('AC-219 y AC-226 (a): una fila v: 2 (XP, Goleta y Navío como activo) entra con el Navío y los 5 barcos con sus niveles; la tienda enseña las 5 clases, y una mejora del Navío pasa la fila a v: 4', async ({ page }) => {
  test.setTimeout(90_000);
  const v2 = { v: 2, gold: 4321, upgrades: { cannons: 3, hull: 2, sails: 1 }, ownedShips: ['sloop', 'brig', 'schooner', 'frigate', 'line'], activeShip: 'line', xp: 1234 };
  await seed('test-navio', v2);
  const errors: string[] = [];
  page.on('pageerror', (e) => !envNoise(e.message) && errors.push(e.message)); // sin el ruido de Clerk (H-2, QA-78)
  await page.goto(`${server.url}/game?testUser=navio`);
  await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 30_000 });
  await expect(page.getByTestId('connection-overlay')).toHaveCount(0);
  const played = migrated({ gold: 4321, upgrades: v2.upgrades, ownedShips: ['sloop', 'brig', 'schooner', 'frigate', 'line'], activeShip: 'line', xp: 1234 });
  expect(await progress(page)).toEqual(played);

  await page.keyboard.press('KeyP');
  const shop = page.getByTestId('shop');
  await expect(shop).toBeVisible();
  await page.getByTestId('tab-ships').click();
  await expect(shop.locator('article[data-testid^="ship-"]')).toHaveCount(5); // las tarjetas, no sus vistas previas (ship-preview-*, D103)
  await expect(shop.getByTestId('ship-line')).toContainText('En uso');
  await page.screenshot({ path: path.join(SHOTS, 'ac226-v2-shop.png') });

  await openUpgrades(page, 'line'); // 1.3 (D103): las mejoras del Navío, desde su tarjeta
  await page.getByTestId('buy-hull-3').click();
  const hull3 = upgradePrice('line', 'hull', 3);
  await expect.poll(async () => (await sql('SELECT state FROM player_progress WHERE user_id = $1', ['test-navio']))[0].state, { timeout: 10_000 })
    .toEqual(rowV4({ ...played, gold: 4321 - hull3, ships: { ...played.ships, line: { cannons: 3, hull: 3, sails: 1 } } }, played.stock));
  expect(errors).toEqual([]);
});
