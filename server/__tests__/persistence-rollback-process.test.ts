// La fila de la 1.3 con el apagado de verdad (AC-218, la verificación ampliada de AC-157): un redeploy llega como SIGTERM
// (AC-129) a un proceso hijo real, con el mismo arranque y el mismo apagado que server/index.ts, y Postgres real. Con una
// fila v: 2, lo que escribe el apagado es una v: 3 con la XP ganada y cada barco con sus niveles; con una v: 3, conserva las
// familias, la que usa y los niveles de cada barco; con una v: 4 (el puente 1.3.x, AC-284), escribe v: 4 con el mismo
// stock. Si el jugador no cambió nada, no escribe. persistence-rollback.test.ts
// prueba lo mismo en el proceso, sin señal.
// *Cambiado a propósito con la 1.3 (AC-226 a):* el Navío activo de la fila se juega; antes se jugaba la Fragata
// Lo que se aserta solo puede haberlo escrito el apagado, por dos cosas: el proceso no tiene guardado periódico (60 s en
// vez de 2), y la BD va detrás de un proxy que retrasa 400 ms lo que le llega. La fila se lee cuando el cliente ve la
// desconexión: el apagado escribe y solo después cierra las conexiones; sin él, la única otra escritura es la de la
// desconexión (saveNow), que sale cuando el cliente ya está desconectado y llega a la BD 400 ms después
import { STARTER_STOCK } from '../../src/game/constants';
import { Pool } from 'pg';
import { Socket as ClientSocket } from 'socket.io-client';
import { migrate } from '../db/migrate';
import { createPool } from '../db/pool';
import { GameChild, startGameChild } from './fixtures/game-child';
import { joinGame } from './fixtures/game-socket';
import { PgProxy, startPgProxy } from './fixtures/pg-proxy';
import { createTestDb, TestDb } from './pg/test-db';

jest.setTimeout(60_000);

let db: TestDb;
let proxy: PgProxy;
const children: GameChild[] = [];
const sockets: ClientSocket[] = [];

beforeAll(async () => {
  db = await createTestDb();
  const pool: Pool = createPool(db.url);
  await migrate(pool);
  await pool.end();
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  proxy = await startPgProxy(db.url);
});

afterEach(async () => {
  sockets.splice(0).forEach((c) => c.disconnect());
  await Promise.all(children.splice(0).map((c) => c.kill('SIGKILL')));
  await proxy.close();
});

async function start(): Promise<GameChild> {
  const child = await startGameChild({ DATABASE_URL: proxy.url, TEST_SAVE_INTERVAL_MS: '60000' });
  children.push(child);
  return child;
}

// Una fila de la 1.1 con XP, los dos barcos nuevos (fuera del orden de la tabla de ids) y el Navío como barco activo
const V2 = {
  v: 2,
  gold: 4321,
  upgrades: { cannons: 3, hull: 2, sails: 1 },
  ownedShips: ['sloop', 'frigate', 'schooner', 'line'],
  activeShip: 'line',
  xp: 1234
};

const seed = (userId: string, state: unknown) => db.admin.query('INSERT INTO player_progress (user_id, state) VALUES ($1, $2)', [userId, state]);

async function rowOf(userId: string): Promise<{ state: Record<string, unknown>; revision: number }> {
  const { rows } = await db.admin.query('SELECT state, revision FROM player_progress WHERE user_id = $1', [userId]);
  return { state: rows[0].state, revision: Number(rows[0].revision) };
}

// La fila tal cual está en la BD, para compararla byte a byte
async function rawRow(userId: string): Promise<string> {
  const { rows } = await db.admin.query('SELECT state::text AS s, revision::text AS r, updated_at::text AS u FROM player_progress WHERE user_id = $1', [userId]);
  return JSON.stringify(rows);
}

const L = V2.upgrades;
const SHIPS = { sloop: L, schooner: L, frigate: L, line: L };

describe('SIGTERM con una fila de la 1.2, de la 1.3 o de la 1.4: el apagado escribe la fila completa', () => {
  // *Cambiado a propósito con la 1.4 (AC-282 a):* el apagado escribe v: 4, con los pertrechos de bienvenida si la fila era v: 1
  // a v: 3 (AC-261 c)
  test('(a) v: 2: con oro y XP ganados, la fila queda antes de salir en v: 4 con la XP y el oro nuevos, cada barco con sus niveles, el Navío activo, sin familia y los pertrechos de bienvenida; sale con 0', async () => {
    await seed('test-nao', V2);
    const child = await start();
    const n = await joinGame(child.url, { testUser: 'nao' }, undefined, sockets);
    expect(n.me().activeShip).toBe('line');
    expect(await child.addGold('test-nao', 250)).toBe(true);
    expect(await child.addXp('test-nao', 66)).toBe(true);
    expect(await rowOf('test-nao')).toEqual({ state: V2, revision: 1 }); // aún sin escribir

    proxy.delay(400); // cada escritura tarda ≥ 400 ms en llegar a la BD
    const atDisconnect = new Promise<{ state: Record<string, unknown>; revision: number }>((resolve) => n.c.once('disconnect', async () => resolve(await rowOf('test-nao'))));
    const exited = child.kill('SIGTERM');
    const written = { state: { v: 4, gold: 4571, xp: 1300, ships: SHIPS, activeShip: 'line', families: [], family: 'none', stock: STARTER_STOCK }, revision: 2 };
    expect(await atDisconnect).toEqual(written);
    expect(await exited).toEqual({ code: 0, signal: null });
    expect(child.output()).toContain('💾 Progreso guardado');
    expect(await rowOf('test-nao')).toEqual(written);
  });

  test('(b) sin cambios, la fila queda igual byte a byte tras el SIGTERM, con la misma revision; sale con 0', async () => {
    await seed('test-ona', V2);
    const before = await rawRow('test-ona');
    const child = await start();
    const o = await joinGame(child.url, { testUser: 'ona' }, undefined, sockets);
    expect(o.me().activeShip).toBe('line');
    expect(await child.kill('SIGTERM')).toEqual({ code: 0, signal: null });
    expect(child.output()).toContain('💾 Progreso guardado');
    expect(await rawRow('test-ona')).toBe(before);
    expect((await rowOf('test-ona')).revision).toBe(1);
  });

  // Los mutantes que pide AC-220 en el árbol de la 1.3: un apagado que escribe v: 2, que pierde families o family, o que
  // pisa los niveles de un barco con el que no se jugó, cae por esta aserción
  test('(c) v: 3 con las 2 familias y la española en uso: el apagado escribe el oro nuevo y conserva families, family y los niveles de cada barco; sale con 0', async () => {
    const V3 = { v: 3, gold: 900, xp: 2500, ships: { sloop: { cannons: 3, hull: 1, sails: 2 }, brig: { cannons: 1, hull: 2, sails: 3 }, line: { cannons: 2, hull: 2, sails: 1 } }, activeShip: 'brig', families: ['gb', 'es'], family: 'es' };
    await seed('test-uma', V3);
    const child = await start();
    const u = await joinGame(child.url, { testUser: 'uma' }, undefined, sockets);
    expect([u.me().activeShip, u.me().family, u.me().families]).toEqual(['brig', 'es', ['gb', 'es']]);
    expect(await child.addGold('test-uma', 100)).toBe(true);

    proxy.delay(400);
    const atDisconnect = new Promise<{ state: Record<string, unknown>; revision: number }>((resolve) => u.c.once('disconnect', async () => resolve(await rowOf('test-uma'))));
    const exited = child.kill('SIGTERM');
    const written = { state: { ...V3, v: 4, gold: 1000, stock: STARTER_STOCK }, revision: 2 };
    expect(await atDisconnect).toEqual(written);
    expect(await exited).toEqual({ code: 0, signal: null });
    expect(await rowOf('test-uma')).toEqual(written);
  });

  // AC-282 (a) y (d): con una v: 4, el apagado escribe v: 4 con el stock tal como estaba, también la clave que la 1.4 no conoce
  // (shield). Un apagado que escribe v: 3 o que pierde una clave de stock cae por esta aserción
  test('(d) v: 4 con stock: el apagado escribe el oro nuevo en v: 4 y conserva el stock entero, con shield; sale con 0', async () => {
    const V4 = { ...V2_AS_V3, v: 4, stock: { wind: 3, powder: 0, calibrated: 57, light: 20, shield: 2 } };
    await seed('test-ivo', V4);
    const child = await start();
    const i = await joinGame(child.url, { testUser: 'ivo' }, undefined, sockets);
    expect([i.me().activeShip, i.me().family]).toEqual(['line', 'es']);
    expect(await child.addGold('test-ivo', 100)).toBe(true);

    proxy.delay(400);
    const atDisconnect = new Promise<{ state: Record<string, unknown>; revision: number }>((resolve) => i.c.once('disconnect', async () => resolve(await rowOf('test-ivo'))));
    const exited = child.kill('SIGTERM');
    const written = { state: { ...V4, gold: V4.gold + 100 }, revision: 2 };
    expect(await atDisconnect).toEqual(written);
    expect(await exited).toEqual({ code: 0, signal: null });
    expect(await rowOf('test-ivo')).toEqual(written);
  });
});

// La fila V2 tal como la escribe la 1.3, con la española comprada y en uso: la base de la v: 4 de (d)
const V2_AS_V3 = { v: 3, gold: 4321, xp: 1234, ships: SHIPS, activeShip: 'line', families: ['es'], family: 'es' };
