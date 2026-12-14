// La fila de la 1.3 (GDD §13, «Formato de la fila (1.3)»; AC-218, AC-219 y AC-226 a) con Postgres real, servidor de juego
// en este proceso y socket.io real. Las filas v: 1 y v: 2 de la 1.2 entran con los niveles de su `upgrades` en cada barco y
// sin familia, y pasan a v: 3 cuando su jugador escribe, sin migración en bloque; una v: 3 entra con sus niveles y sus
// familias. Reiniciar es un servidor nuevo, con el mundo vacío, sobre la misma BD.
// *Cambiado a propósito con la 1.3 (AC-226 a):* hasta la 1.2, la Goleta y el Navío de la fila no entraban en el mundo y se
// jugaba con el mejor barco de la 1.0; ahora se juegan. La vuelta atrás a la 1.0.3 (AC-157) deja de aplicar: la 1.3 escribe
// v: 3, que solo lee la 1.2.1, el puente de AC-220 que está en prod (progress.test.ts prueba que la 1.2.0, la 1.0.3 y la
// 1.0.2 la rechazan). Al final, la ida y vuelta con la 1.2.1, con su lector y su escritor congelados
// (fixtures/progress-1.2.1.ts) y la misma guarda de revision: la base del ensayo de AC-229
// *Cambiado a propósito con la 1.4 (AC-282 a y AC-284):* la 1.4 escribe siempre v: 4, con `stock`, así que la ida y vuelta
// es con el puente 1.3.x (fixtures/progress-1.3.x.ts), la base del ensayo de AC-285; la 1.2.1 solo queda para las filas v: 3
// que escribió ella
// O-326 (1.4.1): el servidor del test sirve el mismo /healthz que server/index.ts (healthOf y requestHandler), y cada fila
// rechazada comprueba por HTTP que progressReadsRejected sube en 1
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { Server } from 'socket.io';
import { Socket as ClientSocket } from 'socket.io-client';
import { DISCONNECT_GRACE, TICK_RATE } from '../../src/game/constants';
import { C2S, S2C } from '../../src/game/protocol';
import { Notice, PlayerView, ShipSnapshot, Welcome } from '../../src/game/types';
import { shipOfPlayer } from '../../src/game/world';
import { AMMO_PRICE, FAMILY_PRICE, upgradePrice } from '../../src/game/constants';
import { healthOf } from '../bootstrap';
import { createPool } from '../db/pool';
import { createGameServer, GameServer, GameServerOptions } from '../game-server';
import type { Health } from '../health';
import { createPgStore } from '../persistence';
import { SavedProgress } from '../progress';
import { requestHandler } from '../request-handler';
import { connectGame, joinGame, Joined, sleep, waitFor } from './fixtures/game-socket';
import { parseRow as parseBridge, SavedProgress as BridgeProgress, serializeProgress as serializeBridge } from './fixtures/progress-1.3.x';
import { carryAfterWrite, parseProgress as parse121, progressKey as key121, RowCarry, SavedProgress as Saved121, serializeProgress as serialize121 } from './fixtures/progress-1.2.1';
import { LegacyProgress, migrated, rowV1, rowV3, Played, rowV4, STARTER } from './fixtures/progress-rows';
import { AC282C } from './fixtures/progress-v4-rows';
import { createTestDb, TestDb } from './pg/test-db';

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
let health: (() => Health) | null = null;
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
  // O-326: el /healthz de server/index.ts; el resto de rutas que no son de Socket.IO da 404
  httpServer = createServer(requestHandler({ health: () => health!(), redirect: () => null, next: (_req, res) => void res.writeHead(404).end() }));
  io = new Server(httpServer);
  const started = createGameServer(io, { authenticate: testAuth, seed: 11, spawnNpcs: false, store: createPgStore(pool), ...opts });
  game = started;
  health = healthOf({ game: started, pool, migrationsApplied: [], schemaVersion: null }, Date.now(), {}); // lo del arranque no es de estos tests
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

async function restart(): Promise<void> {
  await stopServer();
  await startServer();
}

const join = (userId: string): Promise<Joined> => joinGame(url, { token: userId }, userId, sockets);
const world = () => game!.world;
const fields = (v: PlayerView): SavedProgress => ({ gold: v.gold, xp: v.xp, ships: v.ships, activeShip: v.activeShip, families: v.families, family: v.family, stock: v.stock });
// La fila que escribe la 1.4: siempre v: 4, con las cargas del progreso (AC-282 a)
const written = (p: SavedProgress) => rowV4(p, p.stock);
const texts = (j: Joined) => j.notices().map((n) => n.text);
// O-326: GET /healthz como el curl del job (200 y JSON, en ≤ 2 s) y su recuento de lecturas rechazadas
async function rejectedReads(): Promise<number> {
  const res = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) });
  expect(res.status).toBe(200);
  return ((await res.json()) as Health).progressReadsRejected;
}

// Una fila de la 1.1 con todo: XP, los dos barcos nuevos y el Navío como barco activo
const V2 = {
  v: 2,
  gold: 4321,
  upgrades: { cannons: 3, hull: 2, sails: 1 },
  ownedShips: ['sloop', 'brig', 'schooner', 'frigate', 'line'],
  activeShip: 'line',
  xp: 1234
};
const L = V2.upgrades;
// Con lo que se juega esa fila en la 1.3 (AC-219 y AC-226 a): los 5 barcos con sus niveles, el Navío activo y sin familia
// y, desde la 1.4, con los pertrechos de bienvenida (AC-261 c)
const PLAYED: SavedProgress = { gold: 4321, xp: 1234, ships: { sloop: L, brig: L, schooner: L, frigate: L, line: L }, activeShip: 'line', families: [], family: 'none', stock: STARTER() };
const FRIGATE: LegacyProgress = { gold: 1234, upgrades: { cannons: 2, hull: 3, sails: 1 }, ownedShips: ['sloop', 'brig', 'frigate'], activeShip: 'frigate', xp: 0 };
const N1 = { cannons: 1, hull: 1, sails: 1 };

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

const ownSnapshot = (j: Joined): ShipSnapshot | undefined =>
  j.frames.flatMap((f) => f.s ?? []).find((s): s is ShipSnapshot => s.id === j.welcome.shipId && 'c' in s);

describe('AC-219 y AC-226 (a): una v: 2 con la Goleta y el Navío entra con ellos, cada barco con sus niveles y sin familia', () => {
  test('con el Navío como barco activo entra con el Navío, su XP y los 5 barcos a (3, 2, 1); viajan al cliente con «sin familia»', async () => {
    await seed('u-ana', V2);
    await startServer();
    const a = await join('u-ana');
    expect(fields(a.me())).toEqual(PLAYED);
    expect(shipOfPlayer(world(), 'u-ana')!.classId).toBe('line');
    expect(ownSnapshot(a)).toMatchObject({ c: 'line', mhp: Math.round(3200 * 1.2), fa: 'none' });
    expect(world().players.get('u-ana')!.xp).toBe(1234);
  });

  test.each([
    ['la Goleta, con Balandra y Bergantín', ['sloop', 'brig', 'schooner'], 'schooner'],
    ['el Navío, solo con la Balandra', ['sloop', 'line'], 'line']
  ])('con %s como barco activo entra con él', async (_label, ownedShips, activeShip) => {
    await seed('u-bea', { ...V2, ownedShips, activeShip });
    await startServer();
    const b = await join('u-bea');
    expect(b.me().activeShip).toBe(activeShip);
    expect(Object.keys(b.me().ships)).toEqual(ownedShips);
    expect(shipOfPlayer(world(), 'u-bea')!.classId).toBe(activeShip);
  });
});

// *Cambiado a propósito con la 1.4 (AC-282 a):* la 1.3 escribía v: 3; la 1.4 escribe siempre v: 4, con los pertrechos de
// bienvenida si la fila era v: 1 a v: 3
describe('AC-218 y AC-282 (a): la 1.4 siempre escribe v: 4', () => {
  test('v: 2: el oro y la XP ganados se escriben en v: 4, con los 5 barcos, el Navío activo y sin familia', async () => {
    await seed('u-cai', V2);
    await startServer();
    await join('u-cai');
    world().players.get('u-cai')!.gold += 40;
    world().players.get('u-cai')!.xp += 66;
    await game!.flushProgress();
    expect(await rowOf('u-cai')).toEqual({ state: written({ ...PLAYED, gold: 4361, xp: 1300 }), revision: 2 });
  });

  test('v: 2: una mejora de un barco que no se navega se confirma después de escribirse (AC-130 a, AC-213 b): solo cambia ese barco', async () => {
    await seed('u-dan', { ...V2, gold: 2000, ownedShips: ['sloop', 'line'], activeShip: 'line' });
    await startServer();
    const d = await join('u-dan');
    d.c.emit(C2S.buy, { itemId: 'hull:3', ship: 'sloop' });
    await waitFor(() => texts(d).includes('Compra realizada'), 3000, 'la compra del Casco N3 de la Balandra');
    const after: SavedProgress = { ...PLAYED, gold: 2000 - upgradePrice('sloop', 'hull', 3), ships: { sloop: { ...L, hull: 3 }, line: L } };
    expect((await rowOf('u-dan')).state).toEqual(written(after));
    await waitFor(() => d.me().ships.sloop?.hull === 3, 3000, 'la vista con el Casco N3');
    expect(fields(d.me())).toEqual(after);
  });

  test('v: 2: el cambio de barco en el puerto guarda el elegido', async () => {
    await seed('u-eva', V2);
    await startServer();
    const e = await join('u-eva');
    e.c.emit(C2S.selectShip, { classId: 'brig' });
    await waitFor(() => e.me().activeShip === 'brig', 3000, 'el cambio al Bergantín');
    expect((await rowOf('u-eva')).state).toEqual(written({ ...PLAYED, activeShip: 'brig' }));
  });

  test('v: 2 con solo el Navío: entra con el Navío y, al escribir, la fila queda con el Navío solo y la misma XP', async () => {
    await seed('u-flor', { ...V2, ownedShips: ['line'], activeShip: 'line', xp: 500 });
    await startServer();
    const f = await join('u-flor');
    expect(fields(f.me())).toEqual({ ...PLAYED, xp: 500, ships: { line: L } });
    world().players.get('u-flor')!.gold += 1;
    await game!.flushProgress();
    expect((await rowOf('u-flor')).state).toEqual(written({ ...PLAYED, gold: 4322, xp: 500, ships: { line: L } }));
  });

  test('v: 1: entra con 0 de XP y sus niveles en cada barco y, al escribir, pasa a v: 4 con una revisión más (AC-219)', async () => {
    await seed('u-gal', rowV1(FRIGATE));
    await startServer();
    const g = await join('u-gal');
    expect(fields(g.me())).toEqual(migrated(FRIGATE));
    world().players.get('u-gal')!.gold += 10;
    await game!.flushProgress();
    const { state, revision } = await rowOf('u-gal');
    expect(revision).toBe(2);
    expect(state).toEqual(written({ ...migrated(FRIGATE), gold: 1244 }));
  });

  test('un usuario nuevo se escribe en v: 4: la Balandra a nivel 1 y activa, families [] y family «none», y los pertrechos de bienvenida', async () => {
    await startServer();
    await join('u-hugo');
    await game!.flushProgress();
    const { state } = await rowOf('u-hugo');
    expect(state).toEqual({ v: 4, gold: 100, xp: 0, ships: { sloop: N1 }, activeShip: 'sloop', families: [], family: 'none', stock: { wind: 1, powder: 1, calibrated: 20, light: 20 } });
  });

  // La fila exacta de AC-218, leída con un SELECT y comparada como JSON (sin depender del orden de las claves de un objeto)
  test('la fila de AC-218: Balandra (3, 1, 2), Bergantín N1 y activo, 1 234 de oro, 2 500 de XP y las 2 familias con la española en uso; vuelve igual tras reiniciar', async () => {
    await startServer();
    const j = await join('u-ac218');
    const player = world().players.get('u-ac218')!;
    const saved: SavedProgress = { gold: 1234, xp: 2500, ships: { sloop: { cannons: 3, hull: 1, sails: 2 }, brig: { ...N1 } }, activeShip: 'brig', families: ['gb', 'es'], family: 'es', stock: STARTER() };
    Object.assign(player, { ...saved, families: ['es', 'gb'] }); // el escritor las ordena
    await game!.flushProgress();
    const { rows } = await db.admin.query("SELECT state, state->'families' AS families FROM player_progress WHERE user_id = $1", ['u-ac218']);
    expect(rows[0].state).toEqual({ v: 4, gold: 1234, xp: 2500, ships: { sloop: { cannons: 3, hull: 1, sails: 2 }, brig: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'brig', families: ['gb', 'es'], family: 'es', stock: { wind: 1, powder: 1, calibrated: 20, light: 20 } });
    expect(rows[0].families).toEqual(['gb', 'es']); // una lista conserva su orden en el jsonb
    j.c.disconnect();

    await restart();
    const again = await join('u-ac218');
    expect(fields(again.me())).toEqual(saved);
    expect(ownSnapshot(again)?.fa).toBe('es');
  });

  test('en reposo no se escribe nada (AC-130): la fila v: 3 queda igual byte a byte', async () => {
    await seed('u-rep', rowV3({ ...PLAYED, families: ['gb'], family: 'gb' }));
    const before = await rawRow('u-rep');
    await startServer({ saveIntervalMs: 50 });
    await join('u-rep');
    await sleep(400); // varios guardados periódicos sin cambios
    await game!.flushProgress();
    expect(await rawRow('u-rep')).toBe(before);
  });
});

describe('AC-219: no hay migración en bloque', () => {
  test('si la 1.3 no escribe la fila, queda igual byte a byte, en v: 2 y con el Navío como barco activo', async () => {
    await seed('u-ines', V2);
    const before = await rawRow('u-ines');
    await startServer();
    const i = await join('u-ines');
    await sleep(300);
    i.c.disconnect();
    await sleep(100);
    await game!.flushProgress();
    expect(await rawRow('u-ines')).toBe(before);
    expect((await rowOf('u-ines')).state).toMatchObject({ v: 2, activeShip: 'line' });
  });

  test('reconectar antes de 10 s (el progreso sigue en memoria) no pierde nada al escribir', async () => {
    await seed('u-kai', V2);
    await startServer({ autoStart: false });
    const k = await join('u-kai');
    k.c.disconnect();
    for (let n = 0; n < Math.round((DISCONNECT_GRACE - 2) * TICK_RATE); n++) game!.tick();
    const again = await join('u-kai');
    expect(again.welcome.shipId).toBe(k.welcome.shipId);
    world().players.get('u-kai')!.gold += 5;
    await game!.flushProgress();
    expect((await rowOf('u-kai')).state).toEqual(written({ ...PLAYED, gold: 4326 }));
  });
});

describe('AC-224: una v: 3 entra con sus familias y la que usa', () => {
  test('con la española comprada y en uso entra con ella, y la ve en su barco (fa); con «sin familia», la española sigue comprada', async () => {
    await seed('u-es', rowV3({ ...PLAYED, families: ['es'], family: 'es' }));
    await seed('u-none', rowV3({ ...PLAYED, families: ['es'], family: 'none' }));
    await startServer();
    const es = await join('u-es');
    expect([es.me().families, es.me().family, ownSnapshot(es)?.fa]).toEqual([['es'], 'es', 'es']);
    const none = await join('u-none');
    expect([none.me().families, none.me().family, ownSnapshot(none)?.fa]).toEqual([['es'], 'none', 'none']);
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

describe('AC-156 y AC-219: se rechazan las demás filas, sin tocarlas', () => {
  const V3 = rowV3({ ...PLAYED, families: ['gb'], family: 'gb' });
  // AC-291 (b): 3 de los casos de AC-282 (c), que hasta ahora solo pasaban por el lector
  const ac282c = (label: string): [string, unknown] => {
    const found = AC282C.find(([l]) => l === label);
    if (!found) throw new Error(`AC282C no tiene «${label}»`);
    return [`${label} (AC-282 c)`, found[1]];
  };
  test.each([
    ['una v: 4 sin stock (AC-282 c)', { ...V3, v: 4 }],
    ['una v: 2 con ships', { ...V2, ships: V3.ships }],
    ['una v: 3 con upgrades', { ...V3, upgrades: L }],
    ['una v: 3 sin families', { ...V3, families: undefined }],
    ['una v: 3 con ships vacío', { ...V3, ships: {} }],
    ['una v: 3 con el barco activo fuera de ships', { ...V3, ships: { sloop: L }, activeShip: 'line' }],
    ['una v: 3 con un nivel 4', { ...V3, ships: { line: { ...L, hull: 4 } } }],
    ['una v: 3 con family que no está en families', { ...V3, family: 'es' }],
    ['una v: 3 con «none» en families', { ...V3, families: ['none'], family: 'none' }],
    ['una v: 3 con una familia repetida', { ...V3, families: ['gb', 'gb'] }],
    ['una v: 2 sin xp', { ...rowV1(FRIGATE), v: 2 }],
    ['una v: 1 con xp', { ...rowV1(FRIGATE), xp: 10 }],
    ['una v: 1 con el Navío', { ...rowV1(FRIGATE), ownedShips: ['sloop', 'line'], activeShip: 'sloop' }],
    ['xp negativa', { ...V2, xp: -1 }],
    ['xp por encima del tope', { ...V2, xp: 10_000_000 }],
    ['un barco fuera de los 5 ids', { ...V2, ownedShips: ['sloop', 'brigantine'], activeShip: 'sloop' }],
    ['oro negativo en una v: 2 (AC-131)', { ...V2, gold: -5 }],
    ac282c('una v: 3 con stock'),
    ac282c('un stock con 17 claves'),
    ac282c('un stock con un valor −1')
  ])('%s: «No podemos cargar tu progreso ahora mismo», no entra, la fila queda igual byte a byte y /healthz cuenta 1 lectura rechazada (O-326)', async (_label, corrupt) => {
    await seed('u-lia', corrupt);
    const before = await rawRow('u-lia');
    await startServer();
    expect(await rejectedReads()).toBe(0);
    const c = connectGame(url, { token: 'u-lia' });
    sockets.push(c);
    await new Promise<void>((resolve) => c.once('connect', () => resolve()));
    expect((await tryJoin(c)).error?.text).toBe('No podemos cargar tu progreso ahora mismo');
    expect(await rejectedReads()).toBe(1);
    await game!.flushProgress();
    expect(world().players.has('u-lia')).toBe(false);
    expect(await rawRow('u-lia')).toBe(before);
  });
});

describe('O-326: /healthz cuenta las lecturas de progreso rechazadas desde el arranque, solo el número', () => {
  test('una fila aceptada de cada formato, sin fila o de invitado no lo sube; una rechazada lo sube en 1, y cada Reintentar con ella, en 1 más', async () => {
    const accepted: [string, unknown][] = [
      ['u-v1', rowV1(FRIGATE)],
      ['u-v2', V2],
      ['u-v3', rowV3({ ...PLAYED, families: ['gb'], family: 'gb' })],
      ['u-v4', written(PLAYED)]
    ];
    for (const [userId, row] of accepted) await seed(userId, row);
    const rejected = AC282C.find(([label]) => label === 'un stock con un valor −1')![1]; // uno de los casos de la tabla de arriba
    await seed('u-lia', rejected);
    await startServer();
    expect(await rejectedReads()).toBe(0);
    for (const userId of [...accepted.map(([id]) => id), 'u-nueva', 'guest-ola']) {
      await join(userId);
      expect({ userId, rejected: await rejectedReads() }).toEqual({ userId, rejected: 0 });
    }

    const c = connectGame(url, { token: 'u-lia' });
    sockets.push(c);
    await new Promise<void>((resolve) => c.once('connect', () => resolve()));
    expect((await tryJoin(c)).error?.text).toBe('No podemos cargar tu progreso ahora mismo');
    expect(await rejectedReads()).toBe(1);
    expect((await tryJoin(c)).error?.text).toBe('No podemos cargar tu progreso ahora mismo');
    expect(await rejectedReads()).toBe(2);

    // Después, una aceptada sigue sin sumar
    await seed('u-tarde', V2);
    await join('u-tarde');
    expect(await rejectedReads()).toBe(2);
  });
});

describe('revisión (AC-130): la guarda sigue igual con las filas de la 1.3', () => {
  test('si otro proceso escribe la fila por detrás, no se pisa: el jugador sale con el aviso', async () => {
    await seed('u-max', V2);
    await startServer({ saveIntervalMs: 60_000 });
    const m = await join('u-max');
    const kicked = new Promise<Notice>((resolve) => m.c.once(S2C.kicked, resolve));
    const newer = rowV3({ ...PLAYED, xp: 2000 });
    await db.admin.query('UPDATE player_progress SET state = $2, revision = revision + 1 WHERE user_id = $1', ['u-max', newer]);
    world().players.get('u-max')!.gold += 5;
    await game!.flushProgress();
    expect(await rowOf('u-max')).toEqual({ state: newer, revision: 2 });
    expect((await kicked).text).toBe('Has abierto el juego en otra pestaña');
  });
});

// ---- La vuelta atrás (GDD §13; AC-220 y AC-229 hasta la 1.3, AC-284 y AC-285 desde la 1.4) ----

const lv = (cannons: number, hull: number, sails: number) => ({ cannons, hull, sails });

// La 1.2.1 sobre la BD, como su persistencia (6b9d8f8): lee la fila, guarda su `carry` y escribe con la guarda de revision;
// tras cada escritura, el `carry` pasa a ser el de la fila escrita
async function as121(userId: string) {
  const { state, revision } = await rowOf(userId);
  const read = parse121(state);
  if (!read) throw new Error(`la 1.2.1 rechaza ${JSON.stringify(state)}`);
  const live: Saved121 = read.progress;
  let carry: RowCarry = read.carry;
  let rev = revision;
  let savedKey = key121(live);
  const write = async () => {
    if (key121(live) === savedKey) return;
    const { rowCount } = await db.admin.query('UPDATE player_progress SET state = $2, revision = revision + 1 WHERE user_id = $1 AND revision = $3', [userId, serialize121(live, carry), rev]);
    expect(rowCount).toBe(1);
    carry = carryAfterWrite(live, carry);
    savedKey = key121(live);
    rev++;
  };
  return { live, write };
}

// El puente 1.3.x sobre la BD, como su persistencia (PR #100): lee la fila con su `carry` (en una v: 4, el `stock`) y escribe
// con la guarda de revision y el mismo `carry` toda la sesión
async function asBridge(userId: string) {
  const { state, revision } = await rowOf(userId);
  const read = parseBridge(state);
  if (!read) throw new Error(`el puente rechaza ${JSON.stringify(state)}`);
  const live: BridgeProgress = read.progress;
  let rev = revision;
  const write = async () => {
    const { rowCount } = await db.admin.query('UPDATE player_progress SET state = $2, revision = revision + 1 WHERE user_id = $1 AND revision = $3', [userId, serializeBridge(live, read.carry), rev]);
    expect(rowCount).toBe(1);
    rev++;
  };
  return { live, carry: read.carry, write };
}

describe('AC-284 y AC-285: una partida de la 1.4 va al puente 1.3.x y vuelve sin perder pertrechos, familias, compras ni niveles por barco', () => {
  // *Cambiado a propósito con la 1.4 (AC-282 a):* hasta la 1.3 este caso iba a la 1.2.1 (AC-220); la 1.2.1 rechaza la v: 4,
  // así que la vuelta atrás de la 1.4 es el puente (GDD §13, «Lectura de las filas anteriores y vuelta atrás (1.4)»)
  test('la 1.4 compra la española, una mejora para un barco que no navega y un lote de calibrada; el puente compra Cañones N3 y cambia a la Balandra; la 1.4 vuelve con todo y su stock', async () => {
    const start: Played = { gold: 9000, xp: 1500, ships: { sloop: N1, frigate: lv(2, 2, 2), line: lv(2, 1, 1) }, activeShip: 'line', families: [], family: 'none' };
    await seed('u-ida', rowV3(start));

    // La 1.4: la española (la pone en uso), Cañones N2 para la Balandra (AC-213 b) y un lote de calibrada
    await startServer();
    const a = await join('u-ida');
    a.c.emit(C2S.buy, { itemId: 'family:es' });
    await waitFor(() => a.me().family === 'es', 3000, 'la compra de la española');
    a.c.emit(C2S.buy, { itemId: 'cannons:2', ship: 'sloop' });
    await waitFor(() => a.me().ships.sloop?.cannons === 2, 3000, 'Cañones N2 de la Balandra');
    a.c.emit(C2S.buy, { itemId: 'ammo:calibrated' });
    await waitFor(() => a.me().stock.calibrated === 40, 3000, 'el lote de calibrada');
    await stopServer();
    const gold14 = 9000 - FAMILY_PRICE - upgradePrice('sloop', 'cannons', 2) - AMMO_PRICE;
    const stock14 = { wind: 1, powder: 1, calibrated: 40, light: 20 };
    const by14: SavedProgress = { ...start, gold: gold14, ships: { ...start.ships, sloop: lv(2, 1, 1) }, families: ['es'], family: 'es', stock: stock14 };
    expect(await rowOf('u-ida')).toEqual({ state: written(by14), revision: 4 });

    // El puente: juega como la 1.3 (el Navío también), compra Cañones N3 de la Fragata y cambia a la Balandra
    const bridge = await asBridge('u-ida');
    expect(bridge.carry).toEqual({ v: 4, stock: stock14 });
    bridge.live.gold -= upgradePrice('frigate', 'cannons', 3);
    bridge.live.ships = { ...bridge.live.ships, frigate: lv(3, 2, 2) };
    await bridge.write();
    bridge.live.activeShip = 'sloop';
    await bridge.write();
    expect(await rowOf('u-ida')).toMatchObject({ state: { v: 4, stock: stock14 }, revision: 6 });

    // Vuelve la 1.4: lo comprado allí, lo de antes y el stock como lo dejó
    await startServer();
    const back = await join('u-ida');
    const expected: SavedProgress = { ...by14, gold: gold14 - upgradePrice('frigate', 'cannons', 3), ships: { sloop: lv(2, 1, 1), frigate: lv(3, 2, 2), line: lv(2, 1, 1) }, activeShip: 'sloop' };
    expect(back.welcome.starter).toBeUndefined(); // una v: 4: sin el aviso de bienvenida (AC-261 f)
    expect(fields(back.me())).toEqual(expected);
    expect(ownSnapshot(back)?.fa).toBe('es');
    world().players.get('u-ida')!.gold += 1;
    await game!.flushProgress();
    expect(await rowOf('u-ida')).toEqual({ state: written({ ...expected, gold: expected.gold + 1 }), revision: 7 });
  });

});

describe('AC-220: una fila v: 3 escrita por la 1.2.1 sigue entrando en la 1.4', () => {
  test('una fila v: 3 escrita por la 1.2.1 (con un Bergantín comprado allí) la lee la 1.4 con todo y los pertrechos de bienvenida, y en reposo no la reescribe', async () => {
    const start: Played = { gold: 4321, xp: 2500, ships: { sloop: lv(3, 1, 2), schooner: lv(1, 2, 3), frigate: lv(2, 2, 1), line: lv(3, 3, 2) }, activeShip: 'line', families: ['gb', 'es'], family: 'gb' };
    await seed('u-vuelta', rowV3(start));
    const old = await as121('u-vuelta');
    old.live.gold -= 2000;
    old.live.ownedShips = ['sloop', 'brig', 'frigate'];
    old.live.activeShip = 'brig';
    await old.write();
    const before = await rawRow('u-vuelta');

    await startServer();
    const v = await join('u-vuelta');
    expect(fields(v.me())).toEqual({ ...start, gold: 2321, ships: { ...start.ships, brig: lv(2, 2, 1) }, activeShip: 'brig', stock: STARTER() });
    expect(ownSnapshot(v)?.fa).toBe('gb');
    await sleep(300);
    v.c.disconnect();
    await sleep(100);
    await game!.flushProgress();
    expect(await rawRow('u-vuelta')).toBe(before);
  });
});
