// El puente 1.3.x con Postgres real, servidor de juego en este proceso y socket.io real (GDD §13, «Lectura y escritura de la
// fila en la 1.4 y en la 1.3.x puente»; BACKLOG AC-284 y AC-282 c). Con una v: 4, el jugador entra y juega como en la 1.3,
// sin que el `stock` llegue al cliente, y cada escritura de la sesión (la compra, el cambio de barco, el guardado periódico
// y la desconexión) deja "v": 4 y el mismo `stock`, también la clave que ni la 1.4 conoce hoy. Con una v: 3 escribe v: 3, y
// con una v: 1 o v: 2, v: 3, como la 1.3.0. Rechaza lo mismo que la 1.4, sin tocar la fila. La lógica del lector y el
// escritor, en progress-v4-bridge.test.ts; el apagado con SIGTERM, en persistence-rollback-process.test.ts
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { Server } from 'socket.io';
import { Socket as ClientSocket } from 'socket.io-client';
import { upgradePrice } from '../../src/game/constants';
import { C2S, S2C } from '../../src/game/protocol';
import { Notice, PlayerView, Welcome } from '../../src/game/types';
import { shipOfPlayer } from '../../src/game/world';
import { createPool } from '../db/pool';
import { createGameServer, GameServer, GameServerOptions } from '../game-server';
import { createPersistence, createPgStore, ProgressStore, StoredProgress } from '../persistence';
import { parseRow, SavedProgress } from '../progress';
import { connectGame, joinGame, Joined, sleep, waitFor } from './fixtures/game-socket';
import { LegacyProgress, rowV1, rowV2, rowV3 } from './fixtures/progress-rows';
import { AC282C_LITERAL, lv, PLAYED, STOCK, V3, V4 } from './fixtures/progress-v4-rows';
import { createTestDb, TestDb } from './pg/test-db';

jest.setTimeout(30_000);

const testAuth = async (auth: unknown) => {
  const token = (auth as { token?: unknown })?.token;
  if (typeof token !== 'string') throw new Error('unauthorized');
  return { userId: token, guest: token.startsWith('guest-') };
};

let db: TestDb;
let pool: Pool;
let httpServer: HttpServer;
let io: Server;
let game: GameServer | null = null;
let url: string;
const sockets: ClientSocket[] = [];

beforeAll(async () => {
  db = await createTestDb();
  await db.migrate(); // O-195: con su propio plazo, no el de 3 s del pool de producción
  pool = createPool(db.url);
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

beforeEach(async () => {
  await db.admin.query('TRUNCATE player_progress');
});

afterEach(async () => {
  await stopServer();
}, 15_000);

async function startServer(opts: Partial<GameServerOptions> = {}): Promise<void> {
  httpServer = createServer();
  io = new Server(httpServer);
  game = createGameServer(io, { authenticate: testAuth, seed: 11, spawnNpcs: false, store: createPgStore(pool), ...opts });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}

async function stopServer(): Promise<void> {
  sockets.splice(0).forEach((c) => c.disconnect());
  if (!game) return;
  const current = game;
  game = null;
  try {
    await sleep(50);
    await Promise.race([current.flushProgress(), new Promise((r) => setTimeout(r, 5000).unref())]);
  } finally {
    current.stop();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  }
}

const join = (userId: string): Promise<Joined> => joinGame(url, { token: userId }, userId, sockets);
const world = () => game!.world;
const fields = (v: PlayerView): SavedProgress => ({ gold: v.gold, xp: v.xp, ships: v.ships, activeShip: v.activeShip, families: v.families, family: v.family });
const texts = (j: Joined) => j.notices().map((n) => n.text);

async function seed(userId: string, state: unknown): Promise<void> {
  await db.admin.query('INSERT INTO player_progress (user_id, state) VALUES ($1, $2)', [userId, state]);
}

async function rowOf(userId: string): Promise<{ state: Record<string, unknown>; revision: number }> {
  const { rows } = await db.admin.query('SELECT state, revision FROM player_progress WHERE user_id = $1', [userId]);
  return { state: rows[0].state, revision: Number(rows[0].revision) };
}

// La fila tal cual está en la BD, para compararla byte a byte
async function rawRow(userId: string): Promise<string> {
  const { rows } = await db.admin.query('SELECT state::text AS s, revision::text AS r, updated_at::text AS u FROM player_progress WHERE user_id = $1', [userId]);
  return JSON.stringify(rows);
}

// Todo lo que el cliente recibe en la sesión (bienvenida y frames), como texto: el `stock` no tiene que aparecer
const received = (j: Joined) => JSON.stringify([j.welcome, j.frames]);

describe('AC-284 (a): con una v: 4 se entra y se juega como en la 1.3, y cada escritura deja v: 4 y el mismo stock', () => {
  test('compra una mejora (1.ª escritura) y cambia de barco (2.ª): las 2 dejan "v": 4 y el stock con shield; también el guardado periódico, la desconexión y la vuelta tras reiniciar', async () => {
    await seed('u-ana', V4);
    await startServer();
    const a = await join('u-ana');
    // entra con lo mismo que la 1.3.0 jugaría con la misma fila en v: 3: oro, XP, barcos, niveles, el activo y la familia
    expect(fields(a.me())).toEqual(PLAYED);
    expect(shipOfPlayer(world(), 'u-ana')!.classId).toBe('frigate');

    // 1.ª escritura: Cañones N3 de la Fragata, escrita antes de confirmarse (AC-130 a)
    a.c.emit(C2S.buy, { itemId: 'cannons:3', ship: 'frigate' });
    await waitFor(() => texts(a).includes('Compra realizada'), 3000, 'la compra de Cañones N3');
    const gold = PLAYED.gold - upgradePrice('frigate', 'cannons', 3);
    const bought = { ...V4, gold, ships: { sloop: lv(3, 1, 2), frigate: lv(3, 2, 1) } };
    expect(await rowOf('u-ana')).toEqual({ state: bought, revision: 2 });

    // 2.ª escritura: cambia a la Balandra en el puerto
    a.c.emit(C2S.selectShip, { classId: 'sloop' });
    await waitFor(() => a.me().activeShip === 'sloop', 3000, 'el cambio a la Balandra');
    expect(await rowOf('u-ana')).toEqual({ state: { ...bought, activeShip: 'sloop' }, revision: 3 });

    // 3.ª, el oro que se gana: el guardado periódico
    world().players.get('u-ana')!.gold += 40;
    await game!.flushProgress();
    const last = { ...bought, activeShip: 'sloop', gold: gold + 40 };
    expect(await rowOf('u-ana')).toEqual({ state: last, revision: 4 });

    // 4.ª, la de la desconexión (AC-130 c), con otro cambio
    world().players.get('u-ana')!.xp += 10;
    a.c.disconnect();
    await waitFor(async () => (await rowOf('u-ana')).revision === 5, 3000, 'la escritura de la desconexión');
    expect((await rowOf('u-ana')).state).toEqual({ ...last, xp: PLAYED.xp + 10 });

    // el stock nunca llegó al cliente: ni la clave ni ninguno de sus pertrechos
    for (const word of ['stock', 'shield', 'calibrated', 'powder']) expect(received(a)).not.toContain(word);

    // tras reiniciar, la misma fila v: 4 se vuelve a leer con lo escrito
    await stopServer();
    await startServer();
    const again = await join('u-ana');
    expect(fields(again.me())).toEqual({ ...PLAYED, gold: gold + 40, xp: PLAYED.xp + 10, ships: { sloop: lv(3, 1, 2), frigate: lv(3, 2, 1) }, activeShip: 'sloop' });
    expect((await rowOf('u-ana')).state.stock).toEqual(STOCK);
  });

  test('lo que ve el jugador es lo mismo con la v: 4 que con la misma fila en v: 3 (AC-284 d): la misma vista y la misma bienvenida', async () => {
    await seed('u-cuatro', V4);
    await seed('u-tres', V3);
    await startServer({ autoStart: false });
    const four = await join('u-cuatro');
    const three = await join('u-tres');
    // sin lo que es de cada jugador (sus ids y su nombre) y la hora de la bienvenida
    const omit = <T extends object>(o: T, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    expect(omit(four.me(), ['id', 'name', 'shipId'])).toEqual(omit(three.me(), ['id', 'name', 'shipId']));
    expect(omit(four.welcome, ['playerId', 'shipId', 'time'])).toEqual(omit(three.welcome, ['playerId', 'shipId', 'time']));
    expect(received(four)).not.toContain('stock');
  });

  test('en reposo no se escribe nada (AC-130): la fila v: 4 queda igual byte a byte', async () => {
    await seed('u-rep', V4);
    const before = await rawRow('u-rep');
    await startServer({ saveIntervalMs: 50 });
    const r = await join('u-rep');
    await sleep(400); // varios guardados periódicos sin cambios
    r.c.disconnect();
    await sleep(100);
    await game!.flushProgress();
    expect(await rawRow('u-rep')).toBe(before);
  });
});

describe('AC-284 (b): una v: 3 se escribe en v: 3, y una v: 1 o v: 2, en v: 3, como la 1.3.0', () => {
  const FRIGATE: LegacyProgress = { gold: 1234, upgrades: lv(2, 3, 1), ownedShips: ['sloop', 'brig', 'frigate'], activeShip: 'frigate', xp: 0 };
  const L = FRIGATE.upgrades;
  const MIGRATED: SavedProgress = { gold: 1234, xp: 0, ships: { sloop: L, brig: L, frigate: L }, activeShip: 'frigate', families: [], family: 'none' };
  test.each([
    ['v: 3', V3, rowV3({ ...PLAYED, gold: PLAYED.gold + 10 })],
    ['v: 2', rowV2(FRIGATE), rowV3({ ...MIGRATED, gold: 1244 })],
    ['v: 1', rowV1(FRIGATE), rowV3({ ...MIGRATED, gold: 1244 })]
  ])('%s: con 10 de oro ganados, la fila queda en v: 3, sin stock', async (_label, row, written) => {
    await seed('u-bea', row);
    await startServer();
    await join('u-bea');
    world().players.get('u-bea')!.gold += 10;
    await game!.flushProgress();
    expect(await rowOf('u-bea')).toEqual({ state: written, revision: 2 });
  });

  test('un usuario nuevo se escribe en v: 3', async () => {
    await startServer();
    await join('u-nuevo');
    await game!.flushProgress();
    expect((await rowOf('u-nuevo')).state).toMatchObject({ v: 3 });
    expect('stock' in (await rowOf('u-nuevo')).state).toBe(false);
  });
});

// Pide entrar por un socket ya conectado y espera la respuesta: bienvenida o «No podemos cargar tu progreso»
function tryJoin(c: ClientSocket): Promise<{ welcome?: Welcome; error?: Notice }> {
  return new Promise((resolve) => {
    c.once(S2C.welcome, (welcome: Welcome) => resolve({ welcome }));
    c.once(S2C.progressError, (error: Notice) => resolve({ error }));
    c.emit(C2S.join, {});
  });
}

describe('AC-284 (c) y AC-282 (c): rechaza lo mismo que la 1.4, como registro corrupto y sin tocar la fila (AC-131)', () => {
  test.each(AC282C_LITERAL)('%s: «No podemos cargar tu progreso ahora mismo», no entra y la fila queda igual byte a byte', async (_label, corrupt) => {
    await seed('u-lia', corrupt);
    const before = await rawRow('u-lia');
    await startServer();
    const c = connectGame(url, { token: 'u-lia' });
    sockets.push(c);
    await new Promise<void>((resolve) => c.once('connect', () => resolve()));
    expect((await tryJoin(c)).error?.text).toBe('No podemos cargar tu progreso ahora mismo');
    await game!.flushProgress();
    expect(world().players.has('u-lia')).toBe(false);
    expect(await rawRow('u-lia')).toBe(before);
  });
});

describe('O-42 con una v: 4: la huella de un intento fallido es la de la fila escrita, con su stock', () => {
  const SLOOP: SavedProgress = { gold: 100, xp: 0, ships: { sloop: lv(1, 1, 1) }, activeShip: 'sloop', families: [], family: 'none' };
  const CARRY = parseRow({ ...rowV3(SLOOP), v: 4, stock: STOCK })!.carry;

  // Un almacén en memoria que guarda la fila escrita (con su carry) y deja vencer en el cliente la primera escritura que
  // sí se aplicó; `tamper` simula lo que escribe otro proceso entre medias
  function flakyStore(tamper?: (row: StoredProgress) => StoredProgress) {
    let row: StoredProgress = { progress: SLOOP, carry: CARRY, revision: 1 };
    let timeoutNext = true;
    const store: ProgressStore = {
      load: async () => row,
      save: async (_userId, progress, revision, carry) => {
        if (revision !== row.revision) return null;
        row = { progress, carry, revision: row.revision + 1 };
        if (timeoutNext) {
          timeoutNext = false;
          if (tamper) row = tamper(row);
          throw new Error('Query read timeout'); // se aplicó, pero el plazo venció en el cliente
        }
        return row.revision;
      },
      ping: async () => {}
    };
    return { store, row: () => row };
  }

  test('el intento que llegó a la BD con el mismo stock se adopta: sin conflicto, y la fila sigue en v: 4 con su stock', async () => {
    const flaky = flakyStore();
    const conflicts: string[] = [];
    const p = createPersistence({ store: flaky.store, read: () => ({ ...SLOOP, gold: 150 }), onConflict: (userId) => conflicts.push(userId), saveIntervalMs: 20, probeIntervalMs: 50 });
    p.track('u', { progress: SLOOP, carry: CARRY, revision: 1 });
    await waitFor(() => p.isDegraded(), 1000, 'el estado degradado');
    await waitFor(() => !p.isDegraded(), 2000, 'la vuelta de la BD');
    expect(conflicts).toEqual([]);
    expect(flaky.row()).toEqual({ progress: { ...SLOOP, gold: 150 }, carry: CARRY, revision: 2 });
    p.close();
  });

  test('en r+1 con el mismo progreso pero otro stock (lo escribió otra versión) no se adopta: conflicto, y no se pisa', async () => {
    const other = parseRow({ ...rowV3(SLOOP), v: 4, stock: { ...STOCK, calibrated: 37 } })!.carry;
    const flaky = flakyStore((row) => ({ ...row, carry: other }));
    const conflicts: string[] = [];
    const p = createPersistence({ store: flaky.store, read: () => ({ ...SLOOP, gold: 150 }), onConflict: (userId) => conflicts.push(userId), saveIntervalMs: 20, probeIntervalMs: 50 });
    p.track('u', { progress: SLOOP, carry: CARRY, revision: 1 });
    await waitFor(() => conflicts.length > 0, 2000, 'el conflicto');
    expect(conflicts).toEqual(['u']);
    expect(flaky.row()).toEqual({ progress: { ...SLOOP, gold: 150 }, carry: other, revision: 2 });
    p.close();
  });
});
