// E21 con Postgres real (detrás de un proxy TCP que la corta), servidor de juego en este proceso y socket.io real (GDD §7b y
// §13; BACKLOG AC-260, AC-261, AC-266 c, AC-282 y AC-283): la compra de pertrechos se escribe antes de confirmarse y los
// rechazos no escriben; cada fila entra con sus pertrechos (los de bienvenida o su `stock`); la fila es v: 4 y guarda las
// cargas gastadas en ≤ 5 s y al desconectarse; y con la BD caída se siguen gastando y se escriben cuando vuelve. La
// simulación avanza con tick(); el guardado periódico y el sondeo de la BD usan sus temporizadores reales
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { Server } from 'socket.io';
import { Socket as ClientSocket } from 'socket.io-client';
import { AMMO_PRICE, POWER_PRICE, TICK_RATE, UNDER_FIRE_WINDOW } from '../../src/game/constants';
import { C2S } from '../../src/game/protocol';
import { NOT_AFLOAT_TEXT, stockFullText } from '../../src/game/pertrechos-texts';
import { shipOfPlayer, spawnMerchant } from '../../src/game/world';
import { migrate } from '../db/migrate';
import { createPool } from '../db/pool';
import { createGameServer, GameServer, GameServerOptions } from '../game-server';
import { createPgStore } from '../persistence';
import { joinGame, Joined, sleep, waitFor } from './fixtures/game-socket';
import { PgProxy, startPgProxy } from './fixtures/pg-proxy';
import { Played, rowV1, rowV2, rowV3, rowV4 } from './fixtures/progress-rows';
import { createTestDb, TestDb } from './pg/test-db';

jest.setTimeout(30_000);

const testAuth = async (auth: unknown) => {
  const token = (auth as { token?: unknown })?.token;
  if (typeof token !== 'string') throw new Error('unauthorized');
  return { userId: token, guest: token.startsWith('guest-') };
};

let db: TestDb;
let proxy: PgProxy;
let pool: Pool;
let httpServer: HttpServer;
let io: Server;
let game: GameServer | null = null;
let url: string;
const sockets: ClientSocket[] = [];
let writes: string[] = []; // las escrituras del servidor de juego (INSERT y UPDATE), en orden

beforeAll(async () => {
  db = await createTestDb();
  const direct = createPool(db.url);
  await migrate(direct);
  await direct.end();
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  await db.admin.query('TRUNCATE player_progress');
  proxy = await startPgProxy(db.url);
  pool = createPool(proxy.url);
  writes = [];
  const query = pool.query.bind(pool) as (...args: unknown[]) => unknown;
  pool.query = ((...args: unknown[]) => {
    const sql = String(args[0]);
    if (/^(INSERT|UPDATE)/.test(sql)) writes.push(sql.slice(0, 6));
    return query(...args);
  }) as unknown as Pool['query'];
});

afterEach(async () => {
  sockets.splice(0).forEach((c) => c.disconnect());
  proxy.restore();
  if (game) {
    const current = game;
    game = null;
    await sleep(50);
    await Promise.race([current.flushProgress(), new Promise((r) => setTimeout(r, 5000).unref())]);
    current.stop();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  }
  await pool.end();
  await proxy.close();
}, 20_000);

async function startServer(opts: Partial<GameServerOptions> = {}): Promise<void> {
  httpServer = createServer();
  io = new Server(httpServer);
  game = createGameServer(io, { authenticate: testAuth, seed: 11, spawnNpcs: false, autoStart: false, store: createPgStore(pool), ...opts });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}

const world = () => game!.world;
const join = (userId: string): Promise<Joined> => joinGame(url, { token: userId }, userId, sockets);
const texts = (j: Joined) => j.notices().map((n) => n.text);
const errors = (j: Joined) => j.notices().filter((n) => n.kind === 'error').map((n) => n.text);

async function advance(seconds: number): Promise<void> {
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    game!.tick();
    if (i % 2 === 1) await sleep(1);
  }
  await sleep(30);
}

// Espera con el servidor en marcha: tick() cada 50 ms, porque los avisos y la vista privada salen con el envío de un tick
async function waitTicking(cond: () => boolean | Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const timer = setInterval(() => game?.tick(), 50);
  try {
    await waitFor(cond, timeoutMs, what);
  } finally {
    clearInterval(timer);
  }
}

async function send(j: Joined, event: string, payload: unknown): Promise<void> {
  j.c.emit(event, payload);
  await sleep(30);
  await advance(0.1);
}

async function seed(userId: string, state: unknown): Promise<void> {
  await db.admin.query('INSERT INTO player_progress (user_id, state) VALUES ($1, $2)', [userId, state]);
}

async function rowOf(userId: string): Promise<{ state: Record<string, unknown>; revision: number } | null> {
  const { rows } = await db.admin.query('SELECT state, revision FROM player_progress WHERE user_id = $1', [userId]);
  return rows[0] ? { state: rows[0].state, revision: Number(rows[0].revision) } : null;
}
const stockOf = async (userId: string) => (await rowOf(userId))?.state.stock;
// El jsonb no conserva el orden de las claves de un objeto: se comparan ordenadas
const canon = (o: unknown) => JSON.stringify(Object.entries((o ?? {}) as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)));
const stockIs = (userId: string, want: Record<string, number>) => async () => canon(await stockOf(userId)) === canon(want);

const N1 = { cannons: 1, hull: 1, sails: 1 };
const BASE: Played = { gold: 1000, xp: 0, ships: { sloop: { ...N1 } }, activeShip: 'sloop', families: [], family: 'none' };
const STARTER = { wind: 1, powder: 1, calibrated: 20, light: 20 };

// En mar abierto, con un blanco inmóvil a 40 m
function atSea(userId: string) {
  const ship = shipOfPlayer(world(), userId)!;
  ship.pos = { x: 200, z: -380 };
  ship.protectedUntil = 0;
  const target = spawnMerchant(world());
  target.pos = { x: 200, z: -340 };
  target.ai = null;
  target.hp = target.maxHp = 1e9;
  return { ship, target };
}

describe('AC-260 con progreso guardado: la intención real', () => {
  test('(a) y (b) se escriben antes de confirmarse, en v: 4 (AC-282 a); de (c) a (h) se rechazan con su motivo, sin cambiar el oro ni el stock y con 0 escrituras', async () => {
    await seed('u-ana', rowV3(BASE));
    await startServer({ saveIntervalMs: 60_000 });
    const a = await join('u-ana');
    a.c.emit(C2S.buy, { itemId: 'power:wind' });
    await waitTicking(() => texts(a).includes('Compra realizada'), 3000, 'la compra del Viento');
    expect(await rowOf('u-ana')).toEqual({ state: rowV4({ ...BASE, gold: 1000 - POWER_PRICE }, { ...STARTER, wind: 2 }), revision: 2 });
    a.c.emit(C2S.buy, { itemId: 'ammo:calibrated' });
    await waitTicking(() => texts(a).filter((t) => t === 'Compra realizada').length === 2, 3000, 'la compra de la calibrada');
    const bought = rowV4({ ...BASE, gold: 1000 - POWER_PRICE - AMMO_PRICE }, { ...STARTER, wind: 2, calibrated: 40 });
    expect(await rowOf('u-ana')).toEqual({ state: bought, revision: 3 });
    await advance(0.2);
    expect([a.me().gold, a.me().stock]).toEqual([600, { wind: 2, powder: 1, calibrated: 40, light: 20 }]);

    writes = [];
    const player = world().players.get('u-ana')!;
    const ship = shipOfPlayer(world(), 'u-ana')!;
    const cases: [string, () => void, string, unknown][] = [
      ['(c) 5 de wind', () => (player.stock.wind = 5), stockFullText('wind'), { itemId: 'power:wind' }],
      ['(d) 81 de calibrated', () => ((player.stock.wind = 2), (player.stock.calibrated = 81)), stockFullText('calibrated'), { itemId: 'ammo:calibrated' }],
      ['(e) sin oro', () => ((player.stock.calibrated = 40), (player.gold = 99)), `Necesitas ${POWER_PRICE} de oro`, { itemId: 'power:powder' }],
      ['(f) fuera de la zona', () => ((player.gold = 600), (ship.pos = { x: 200, z: -380 })), 'El astillero solo abre en el puerto', { itemId: 'ammo:light' }],
      ['(g) bajo fuego en la zona', () => ((ship.pos = { x: 60, z: 40 }), (ship.underFireUntil = world().time + UNDER_FIRE_WINDOW)), 'Bajo fuego: el puerto abre tras 10 s sin disparos', { itemId: 'ammo:light' }],
      ['(h) hundido', () => ((ship.underFireUntil = -Infinity), (ship.state = 'sinking')), NOT_AFLOAT_TEXT, { itemId: 'power:wind' }]
    ];
    for (const [label, arrange, reason, payload] of cases) {
      arrange();
      const before = JSON.stringify([player.gold, player.stock]);
      const n = errors(a).length;
      await send(a, C2S.buy, payload);
      expect([label, errors(a).slice(n)]).toEqual([label, [reason]]);
      expect([label, JSON.stringify([player.gold, player.stock])]).toEqual([label, before]);
    }
    a.c.emit(C2S.buy, { itemId: 'power:wind', ship: 'sloop' }); // (i): lo rechaza el protocolo
    await sleep(50);
    expect(writes).toEqual([]);
    expect(await rowOf('u-ana')).toEqual({ state: bought, revision: 3 });
  });
});

describe('AC-261: con qué pertrechos entra cada uno (el stock del primer frame) y el aviso de bienvenida', () => {
  test('(a) un jugador nuevo con cuenta: los de bienvenida, la rasa cargada, ningún poder activo y la bienvenida con starter; su fila se escribe en v: 4 con ellos', async () => {
    await startServer();
    const n = await join('u-nuevo');
    expect(n.welcome.starter).toBe(true);
    expect([n.frames[0].me!.stock, n.frames[0].me!.am, n.frames[0].me!.cd]).toEqual([STARTER, 'normal', {}]);
    expect(n.frames[0].s!.find((s) => s.id === n.welcome.shipId)!.pw).toBeUndefined();
    await game!.flushProgress();
    expect(await stockOf('u-nuevo')).toEqual(STARTER);
    expect((await rowOf('u-nuevo'))!.state.v).toBe(4);
  });

  test.each([
    ['v: 1', rowV1({ gold: 10, upgrades: N1, ownedShips: ['sloop'], activeShip: 'sloop', xp: 0 })],
    ['v: 2', rowV2({ gold: 10, upgrades: N1, ownedShips: ['sloop'], activeShip: 'sloop', xp: 30 })],
    ['v: 3', rowV3(BASE)]
  ])('(c) una fila %s que entra por primera vez en la 1.4: los de bienvenida y la bienvenida con starter', async (_label, row) => {
    await seed('u-vieja', row);
    await startServer();
    const v = await join('u-vieja');
    expect([v.welcome.starter, v.frames[0].me!.stock, v.frames[0].me!.am]).toEqual([true, STARTER, 'normal']);
  });

  test.each([
    ['con su stock', { wind: 3, powder: 0, calibrated: 57, light: 20, shield: 2 }, { wind: 3, powder: 0, calibrated: 57, light: 20 }],
    ['todo a 0', { wind: 0, powder: 0, calibrated: 0, light: 0 }, { wind: 0, powder: 0, calibrated: 0, light: 0 }]
  ])('(e) una v: 4 %s entra con él, no con el de bienvenida, y sin aviso; la clave que no conoce no viaja al cliente', async (_label, stock, seen) => {
    await seed('u-v4', rowV4(BASE, stock));
    await startServer();
    const v = await join('u-v4');
    expect([v.welcome.starter, v.frames[0].me!.stock]).toEqual([undefined, seen]);
    expect(JSON.stringify([v.welcome, v.frames])).not.toContain('shield');
  });
});

describe('AC-282 (b), (d) y AC-266 (c): las cargas gastadas se escriben', () => {
  test('(b) 3 andanadas especiales y 1 Viento: la fila los tiene en ≤ 5 s sin hacer nada más', async () => {
    await seed('u-gasta', rowV4(BASE, { wind: 2, powder: 1, calibrated: 10, light: 5 }));
    await startServer(); // guardado periódico cada 2 s (por defecto)
    const g = await join('u-gasta');
    const { target } = atSea('u-gasta');
    await send(g, C2S.usePower, { power: 'wind' });
    await send(g, C2S.selectAmmo, { ammo: 'calibrated' });
    await send(g, C2S.attack, { targetId: target.id });
    await advance(8.1); // andanadas a 0, 4 y 8 s
    await send(g, C2S.cancelAttack, {});
    expect(g.me().stock).toEqual({ wind: 1, powder: 1, calibrated: 7, light: 5 });
    const t0 = Date.now();
    await waitTicking(stockIs('u-gasta', { wind: 1, powder: 1, calibrated: 7, light: 5 }), 5000, 'la fila con las cargas gastadas');
    console.log(`AC-282 (b): la fila tiene las cargas gastadas ${Date.now() - t0} ms después de la última andanada (guardado cada 2 s)`);
    expect((await rowOf('u-gasta'))!.state.v).toBe(4);
  });

  test('(b) y AC-266 (c): con la Pólvora activa y una andanada especial, desconectarse escribe la fila en ese momento, sin esperar al guardado periódico ni a los 10 s del barco', async () => {
    await seed('u-sale', rowV4(BASE, { wind: 1, powder: 2, calibrated: 0, light: 5 }));
    await startServer({ saveIntervalMs: 60_000 });
    const s = await join('u-sale');
    const { ship, target } = atSea('u-sale');
    await send(s, C2S.usePower, { power: 'powder' });
    await send(s, C2S.selectAmmo, { ammo: 'light' });
    await send(s, C2S.attack, { targetId: target.id });
    await advance(0.5);
    expect(s.me().stock).toEqual({ wind: 1, powder: 1, calibrated: 0, light: 4 });
    expect(await stockOf('u-sale')).toEqual({ wind: 1, powder: 2, calibrated: 0, light: 5 }); // aún sin escribir
    s.c.disconnect();
    await waitTicking(stockIs('u-sale', { wind: 1, powder: 1, calibrated: 0, light: 4 }), 3000, 'la fila al desconectarse');
    expect(world().ships.has(ship.id)).toBe(true); // el barco sigue sus 10 s (AC-96), con la Pólvora
    expect(world().players.get('u-sale')!.powerEnd.powder).toBeGreaterThan(world().time);
  });

  test('(d) una clave desconocida bien formada (shield: 3) se conserva al escribir una compra', async () => {
    await seed('u-shield', rowV4(BASE, { ...STARTER, shield: 3 }));
    await startServer();
    const s = await join('u-shield');
    s.c.emit(C2S.buy, { itemId: 'ammo:light' });
    await waitTicking(() => texts(s).includes('Compra realizada'), 3000, 'la compra');
    expect(await stockOf('u-shield')).toEqual({ ...STARTER, light: 40, shield: 3 });
  });

  // O-215 (QA-89, la sonda QA89-pg; AC-282 g): jsonb no conserva el orden de las claves y guarda primero las cortas, así que
  // «la última de la fila» que lee la 1.4 de Postgres es `aaa`, y en memoria sería otra. La regla quita la última en orden
  // ASCII de la clave, `zz`, venga de donde venga la fila
  test('(g) 16 desconocidas de 2 y 3 letras y la compra de una conocida: sale la última en orden ASCII (zz), no la última de jsonb (aaa)', async () => {
    const unknown: Record<string, number> = { aaa: 1, zz: 1 };
    for (const key of ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'c0', 'c1', 'c2', 'c3']) unknown[key] = 1;
    await seed('u-ascii', rowV4(BASE, unknown));
    // La premisa: con Postgres, el orden de la fila no es el ASCII (si lo fuera, la sonda no distinguiría las 2 reglas)
    expect(Object.keys((await stockOf('u-ascii')) as object).slice(-2)).toEqual(['zz', 'aaa']);
    await startServer();
    const s = await join('u-ascii');
    s.c.emit(C2S.buy, { itemId: 'ammo:calibrated' });
    await waitTicking(() => texts(s).includes('Compra realizada'), 3000, 'la compra');
    const { zz: _out, ...kept } = unknown;
    expect(await stockOf('u-ascii')).toEqual({ calibrated: 20, ...kept });
  });
});

describe('AC-283 — Con la BD caída', () => {
  test('la pestaña Pertrechos queda cerrada como el resto de la tienda, se siguen activando poderes y disparando munición especial, y al volver la BD la fila tiene las cargas que quedan', async () => {
    await seed('u-corte', rowV4(BASE, { wind: 2, powder: 1, calibrated: 10, light: 5 }));
    await startServer({ saveIntervalMs: 200, probeIntervalMs: 200 });
    const c = await join('u-corte');
    const { target } = atSea('u-corte');
    proxy.cut();
    await send(c, C2S.usePower, { power: 'wind' }); // cambia el stock: el guardado periódico descubre el corte
    await waitTicking(() => c.me().unsaved === true, 5000, 'el aviso de BD caída');
    shipOfPlayer(world(), 'u-corte')!.pos = { x: 60, z: 40 }; // en el puerto: la tienda cierra por la BD, no por la zona
    await send(c, C2S.buy, { itemId: 'ammo:calibrated' });
    expect(errors(c)).toContain('La tienda no está disponible: no podemos guardar');
    atSea('u-corte').ship.pos = { x: 200, z: -380 };
    await send(c, C2S.usePower, { power: 'powder' });
    await send(c, C2S.selectAmmo, { ammo: 'calibrated' });
    await send(c, C2S.attack, { targetId: target.id });
    await advance(4.1); // 2 andanadas con la calibrada
    await send(c, C2S.cancelAttack, {});
    const left = { wind: 1, powder: 0, calibrated: 8, light: 5 };
    expect([c.me().stock, c.me().gold]).toEqual([left, 1000]);
    expect(await stockOf('u-corte')).toEqual({ wind: 2, powder: 1, calibrated: 10, light: 5 });
    proxy.restore();
    await waitTicking(stockIs('u-corte', left), 5000, 'la fila con las cargas que quedan');
    await waitTicking(() => c.me().unsaved === undefined, 5000, 'que el aviso se vaya');
  });
});
