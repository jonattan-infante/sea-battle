// #151 (producto, 2026-12-06; BACKLOG, «El #151 con la reserva de H1 (74a2fc8)…», punto 6 a): los 20 bots de AC-142 entran
// con la munición especial en su tope (100 de calibrada y 100 de ligera) y la bienvenida de poderes, 1 de cada; el oro y los
// barcos, los de un jugador nuevo. run.ts escribe la fila de cada testUser en el Postgres temporal antes de que entren los
// bots. El servidor no cambia: el servidor de juego de producción, con su store de Postgres, la lee como cualquier v: 4
// (AC-282), y un usuario sin fila sigue entrando con los pertrechos de bienvenida (STARTER_STOCK). Postgres real y
// socket.io real; el bot es el del arnés, quieto (no envía nada)
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { Server } from 'socket.io';
import { STARTER_STOCK } from '../../../src/game/constants';
import { createPool } from '../../../server/db/pool';
import { createGameServer, GameServer } from '../../../server/game-server';
import { createPgStore } from '../../../server/persistence';
import { parseRow } from '../../../server/progress';
import { createTestDb, TestDb } from '../../../server/__tests__/pg/test-db';
import type { PlayerView } from '../../../src/game/types';
import { Bot } from '../bot';
import { seedStressRows, stressStartRow } from '../seed';

jest.setTimeout(30_000);

// La fila esperada, con los números a la vista
const WANT = { v: 4, gold: 100, xp: 0, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none', stock: { wind: 1, powder: 1, calibrated: 100, light: 100 } };

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  await db.migrate();
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  await db.admin.query('TRUNCATE player_progress');
});

test('la fila inicial es una v: 4 con 100 de calibrada y 100 de ligera, 1 de cada poder, 100 de oro y la Balandra', () => {
  expect(stressStartRow()).toEqual(WANT);
  expect(parseRow(stressStartRow())).toEqual(expect.objectContaining({ starter: false })); // la 1.4 la acepta, sin bienvenida
});

test('seedStressRows escribe esa fila para cada usuario, y para nadie más', async () => {
  await seedStressRows(db.url, ['test-stress-01', 'test-stress-02']);
  const { rows } = await db.admin.query('SELECT user_id, state FROM player_progress ORDER BY user_id');
  expect(rows).toEqual([
    { user_id: 'test-stress-01', state: WANT },
    { user_id: 'test-stress-02', state: WANT }
  ]);
});

describe('con el servidor de juego de producción y su store de Postgres', () => {
  let pool: Pool;
  let httpServer: HttpServer;
  let io: Server;
  let game: GameServer;
  let url: string;
  const bots: Bot[] = [];

  beforeEach(async () => {
    pool = createPool(db.url);
    httpServer = createServer();
    io = new Server(httpServer);
    // Como server/auth.ts con AUTH_BYPASS: testUser «x» es el usuario «test-x»
    const authenticate = async (auth: unknown) => ({ userId: `test-${(auth as { testUser: string }).testUser}`, guest: false });
    game = createGameServer(io, { authenticate, seed: 11, spawnNpcs: false, autoStart: false, store: createPgStore(pool) });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    bots.splice(0).forEach((b) => b.stop());
    await Promise.race([game.flushProgress(), new Promise((r) => setTimeout(r, 5000).unref())]);
    game.stop();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await pool.end();
  });

  // El primer frame con la vista privada que recibe el bot (quieto: no manda nada que la cambie), con el servidor avanzando
  // un tick cada 50 ms
  async function firstMe(testUser: string): Promise<PlayerView> {
    const bot = new Bot({ index: 1, url, name: `Bot ${testUser}`, userId: `test-${testUser}`, auth: { testUser }, role: 'pve', seed: 1, t0: 0 });
    bot.quiet = true;
    bots.push(bot);
    bot.start();
    const until = Date.now() + 10_000;
    while (!bot.firstMe && Date.now() < until) {
      game.tick();
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!bot.firstMe) throw new Error(`${testUser} no recibió ningún frame con su vista privada`);
    return { ...bot.firstMe };
  }

  test('el bot de un usuario con la fila inicial enseña en su primer frame 100 de calibrada, 100 de ligera, 1 de cada poder y 100 de oro', async () => {
    await seedStressRows(db.url, ['test-stress-01']);
    const me = await firstMe('stress-01');
    expect([me.stock, me.gold, me.activeShip, me.ships]).toEqual([WANT.stock, 100, 'sloop', WANT.ships]);
  });

  test('el servidor no cambia: un usuario sin fila entra con los pertrechos de bienvenida (STARTER_STOCK)', async () => {
    const me = await firstMe('stress-02');
    expect(me.stock).toEqual({ ...STARTER_STOCK });
    expect(me.stock).toEqual({ wind: 1, powder: 1, calibrated: 20, light: 20 });
  });
});
