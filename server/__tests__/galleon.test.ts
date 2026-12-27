// Galeón del tesoro (1.6) en el servidor: el aviso a todos y su marca desde cualquier punto (AC-166 e y f), el interruptor de
// pruebas SEA_BATTLE_GALLEON y el arranque (AC-306 b, c y d) y la bienvenida (AC-307 f). La simulación, en
// src/game/__tests__/galleon.test.ts
import { createServer } from 'http';
import { AddressInfo } from 'net';
import { Server } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { galleonDownText, galleonSpawnText } from '../../src/client/hud-logic';
import { GALLEON_CLASS, GALLEON_PERIOD, GALLEON_ROUTE, INTEREST_RADIUS, SINKING_TIME, TICK_RATE } from '../../src/game/constants';
import { C2S, S2C } from '../../src/game/protocol';
import { GameEvent, ServerFrame, ShipDelta, Welcome } from '../../src/game/types';
import { distance } from '../../src/game/vec';
import { addPlayer, attack, drainEvents, shipOfPlayer, spawnGalleon, step } from '../../src/game/world';
import { startGame } from '../bootstrap';
import { galleonWait, unrecognizedSwitches } from '../features';
import { createGameServer, GameServer } from '../game-server';
import { GALLEON_ESCAPE, GALLEON_SCENE } from '../scenarios';
import { createTestDb } from './pg/test-db';

const testAuth = async (auth: unknown) => ({ userId: (auth as { token: string }).token, guest: false });
const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));

let io: Server | null = null;
let game: GameServer;
let url: string;
const sockets: ClientSocket[] = [];

afterEach(async () => {
  sockets.splice(0).forEach((c) => c.disconnect());
  if (!io) return;
  game.stop();
  const closing = io;
  io = null;
  await new Promise<void>((resolve) => closing.close(() => resolve()));
});

async function start(galleon?: number): Promise<void> {
  const httpServer = createServer();
  io = new Server(httpServer);
  game = createGameServer(io, { authenticate: testAuth, seed: 3, spawnNpcs: false, autoStart: false, galleon });
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
}

async function advance(seconds: number): Promise<void> {
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    game.tick();
    if (i % 2 === 1) await flush(1);
  }
  await flush();
}

async function join(token: string, name: string) {
  const c = ioClient(url, { transports: ['websocket'], reconnection: false, auth: { token } });
  sockets.push(c);
  const frames: ServerFrame[] = [];
  c.on(S2C.frame, (f: ServerFrame) => frames.push(f));
  const welcomeP = new Promise<Welcome>((resolve) => c.once(S2C.welcome, resolve));
  c.emit(C2S.join, { name });
  const welcome = await welcomeP;
  await flush();
  return { c, welcome, frames, ship: () => shipOfPlayer(game.world, token)! };
}

const galleon = () => [...game.world.ships.values()].find((s) => s.classId === GALLEON_CLASS);
const eventsOf = <T extends GameEvent['type']>(frames: ServerFrame[], type: T) => frames.flatMap((f) => f.e ?? []).filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
const deltasOf = (frames: ServerFrame[], id: string): ShipDelta[] => frames.flatMap((f) => (f.s ?? []).filter((s) => s.id === id));

describe('AC-166 (e) y (f) — Aviso a todos y marca desde cualquier punto', () => {
  test('al aparecer, un cliente a > 300 m recibe el aviso y el barco, y lo sigue recibiendo; quien entra tarde lo tiene en su primer frame, sin aviso; al escapar, el aviso a los dos', async () => {
    await start(1);
    const a = await join('a', 'Ana');
    a.ship().pos = { ...GALLEON_ROUTE[0] };
    await advance(1.1);
    const g = galleon()!;
    expect(distance(a.ship().pos, g.pos)).toBeGreaterThan(INTEREST_RADIUS + 60);
    const [spawn] = eventsOf(a.frames, 'galleon');
    expect(eventsOf(a.frames, 'galleon')).toHaveLength(1);
    // Enfrente del punto 0 (22,5°, al sureste) está el 4: x −95,7 y z −231,0, en el noroeste y en la celda E3
    expect(galleonSpawnText(spawn.sector, spawn.pos)).toBe('¡Galeón del tesoro en el noroeste, sector E3!');
    expect(deltasOf(a.frames, g.id)[0]).toMatchObject({ k: 'merchant', c: GALLEON_CLASS, n: 'Galeón del tesoro', hp: 2400, mhp: 2400, o: null });
    const seen = a.frames.length;
    await advance(3);
    expect(deltasOf(a.frames.slice(seen), g.id).filter((d) => d.x !== undefined || d.z !== undefined).length).toBeGreaterThan(5);

    const b = await join('b', 'Bea');
    b.ship().pos = { ...GALLEON_ROUTE[1] };
    expect(b.frames[0].full).toBe(true);
    expect(deltasOf([b.frames[0]], g.id)[0]).toMatchObject({ c: GALLEON_CLASS, st: 'alive' });
    await advance(1);
    expect(eventsOf(b.frames, 'galleon')).toEqual([]);

    // Cierra la vuelta
    g.ai!.routeIndex = 8;
    g.pos = { ...g.ai!.route[0] };
    await advance(0.2);
    for (const j of [a, b]) {
      expect(distance(j.ship().pos, g.pos)).toBeGreaterThan(INTEREST_RADIUS); // lejos de los dos
      expect(eventsOf(j.frames, 'galleonGone')).toEqual([{ type: 'galleonGone', shipId: g.id }]);
      expect(j.frames.some((f) => f.r?.includes(g.id))).toBe(true);
    }
  });

  test('al hundirse, todos reciben «El Galeón del tesoro ha caído: …» con quienes cobran, por daño', async () => {
    await start(Infinity);
    const a = await join('a', 'Ana');
    const b = await join('b', 'Bea');
    const c = await join('c', 'Caro');
    const g = spawnGalleon(game.world, GALLEON_ROUTE[4])!;
    a.ship().pos = { x: g.pos.x, z: g.pos.z - 40 };
    b.ship().pos = { ...GALLEON_ROUTE[0] };
    c.ship().pos = { ...GALLEON_ROUTE[1] };
    for (const j of [a, b, c]) j.ship().protectedUntil = 0;
    const at = game.world.time;
    g.damage = [
      { playerId: 'b', shipId: b.ship().id, amount: 1500, at, firstAt: at },
      { playerId: 'c', shipId: c.ship().id, amount: 1, at, firstAt: at } // su parte redondea a 0: no cobra y no sale
    ];
    g.hp = 1;
    a.ship().accuracyOverride = 1;
    a.c.emit(C2S.attack, { targetId: g.id });
    await flush();
    await advance(1);
    for (const j of [a, b, c]) {
      expect(eventsOf(j.frames, 'galleonDown').map((e) => galleonDownText(e.names, e.more))).toEqual(['El Galeón del tesoro ha caído: Bea y Ana']);
    }
    await advance(SINKING_TIME);
    expect(game.world.ships.has(g.id)).toBe(false);
    expect(c.frames.some((f) => f.r?.includes(g.id))).toBe(true);
  });

  test('AC-307 (f): la bienvenida lista el Galeón solo si está encendido', async () => {
    await start(600);
    expect((await join('a', 'Ana')).welcome.npcClasses).toContain(GALLEON_CLASS);
    sockets.splice(0).forEach((s) => s.disconnect());
    game.stop();
    await new Promise<void>((resolve) => io!.close(() => resolve()));
    await start();
    expect((await join('a', 'Ana')).welcome.npcClasses).not.toContain(GALLEON_CLASS);
  });
});

describe('AC-306 — SEA_BATTLE_GALLEON y el arranque', () => {
  const RAILWAY = { RAILWAY_ENVIRONMENT_NAME: 'production' };

  test('0 lo apaga y un entero de 1 a 600 es la espera; con otro valor, o sin él, 600', () => {
    expect(GALLEON_PERIOD).toBe(600);
    for (const [v, wait] of [['0', 0], ['1', 1], ['60', 60], ['600', 600]] as const) expect({ v, wait: galleonWait({ SEA_BATTLE_GALLEON: v }) }).toEqual({ v, wait });
    for (const v of [undefined, '', '601', '-1', '1.5', '00', '060', ' 60', 'no', '1e2']) expect({ v, wait: galleonWait({ SEA_BATTLE_GALLEON: v }) }).toEqual({ v, wait: 600 });
  });

  test('en Railway no hace nada, tenga el valor que tenga', () => {
    for (const v of [undefined, '0', '60', 'no']) expect({ v, wait: galleonWait({ ...RAILWAY, SEA_BATTLE_GALLEON: v }) }).toEqual({ v, wait: 600 });
  });

  test('el arranque avisa de un valor que no se reconoce, y en Railway de que la variable no hace nada', () => {
    for (const v of [undefined, '', '0', '60', '600']) expect({ v, warn: unrecognizedSwitches({ SEA_BATTLE_GALLEON: v }) }).toEqual({ v, warn: [] });
    expect(unrecognizedSwitches({ SEA_BATTLE_GALLEON: 'no' })).toEqual(['Aviso: SEA_BATTLE_GALLEON=«no» no se reconoce (0 lo apaga; de 1 a 600, la espera en segundos): cada 600 s']);
    expect(unrecognizedSwitches({ ...RAILWAY, SEA_BATTLE_GALLEON: '0' })).toEqual(['Aviso: SEA_BATTLE_GALLEON no hace nada en Railway: es solo para pruebas']);
    expect(unrecognizedSwitches(RAILWAY)).toEqual([]);
  });

  const EVERY = (s: number) => `Galeón del tesoro encendido: sale cada ${s} s`;
  test.each([
    [{}, 600, [EVERY(600)]],
    [{ SEA_BATTLE_GALLEON: '0' }, null, ['Galeón del tesoro apagado (SEA_BATTLE_GALLEON=0, solo pruebas)']],
    [{ SEA_BATTLE_GALLEON: '60' }, 60, [EVERY(60)]],
    [{ SEA_BATTLE_GALLEON: 'sí' }, 600, ['Aviso: SEA_BATTLE_GALLEON=«sí» no se reconoce (0 lo apaga; de 1 a 600, la espera en segundos): cada 600 s', EVERY(600)]],
    [{ SEA_BATTLE_NPCS: '0' }, Infinity, ['Galeón del tesoro encendido, pero sin NPC (SEA_BATTLE_NPCS=0) no sale solo']],
    [{ SEA_BATTLE_NPCS: '0', SEA_BATTLE_GALLEON: '0' }, null, ['Galeón del tesoro apagado (SEA_BATTLE_GALLEON=0, solo pruebas)']]
  ])('con %j el mundo arranca con una espera de %s y lo dice el log', async (env, wait, lines) => {
    const logs: string[] = [];
    io = new Server(createServer());
    ({ game } = await startGame(io, env, (m) => logs.push(m), { autoStart: false }));
    expect(game.world.galleon?.wait ?? null).toBe(wait);
    expect(game.world.galleon?.nextAt ?? null).toBe(wait);
    expect(logs.filter((l) => /^(Galeón|Aviso: SEA_BATTLE_GALLEON)/.test(l))).toEqual(lines);
  });

  // En Railway el arranque pide una BD: la de los tests, un Postgres local y temporal
  test('con el entorno de Railway y la variable a 0, el mundo arranca con uno cada 600 s y lo avisa', async () => {
    const db = await createTestDb();
    const logs: string[] = [];
    io = new Server(createServer());
    const stack = await startGame(io, { ...RAILWAY, DATABASE_URL: db.url, SEA_BATTLE_GALLEON: '0' }, (m) => logs.push(m), { autoStart: false });
    game = stack.game;
    expect(game.world.galleon).toMatchObject({ wait: 600, nextAt: 600 });
    expect(logs.filter((l) => /^(Galeón|Aviso: SEA_BATTLE_GALLEON)/.test(l))).toEqual(['Aviso: SEA_BATTLE_GALLEON no hace nada en Railway: es solo para pruebas', EVERY(600)]);
    await stack.pool!.end();
    await db.drop();
  });

  test('el escenario "galleon" no arranca con SEA_BATTLE_GALLEON=0; con él encendido, el Galeón no se mueve ni escapa, y responde a quien le da', async () => {
    const env = { SEA_BATTLE_NPCS: '0', AUTH_BYPASS: '1', SEA_BATTLE_SCENARIO: 'galleon' };
    io = new Server(createServer());
    await expect(startGame(io, { ...env, SEA_BATTLE_GALLEON: '0' })).rejects.toThrow(/necesita el Galeón encendido \(sin SEA_BATTLE_GALLEON=0/);
    ({ game } = await startGame(io, env, () => {}, { autoStart: false }));
    const g = galleon()!;
    addPlayer(game.world, 'a', 'Ana');
    const me = shipOfPlayer(game.world, 'a')!;
    me.pos = { ...GALLEON_SCENE.post };
    me.protectedUntil = 0;
    me.accuracyOverride = 1;
    const volleys: string[] = [];
    for (let i = 0; i < 400 * TICK_RATE; i++) {
      if (i === 20 * TICK_RATE) attack(game.world, 'a', g.id);
      if (i === 21 * TICK_RATE) me.attackTargetId = null;
      step(game.world, 1 / TICK_RATE);
      for (const e of drainEvents(game.world)) if (e.type === 'volley') volleys.push(e.shipId === g.id ? 'galeón' : 'Ana');
    }
    expect(galleon()!.pos).toEqual(GALLEON_SCENE.galleon);
    expect(volleys).toEqual(['Ana', 'galeón', 'galeón', 'galeón']);
  });

  test('el escenario "galleon-escape": con la Fragata a N3, escapa a 45 m del puesto a los 150-165 s', async () => {
    io = new Server(createServer());
    ({ game } = await startGame(io, { SEA_BATTLE_NPCS: '0', AUTH_BYPASS: '1', SEA_BATTLE_SCENARIO: 'galleon-escape' }, () => {}, { autoStart: false }));
    expect(addPlayer(game.world, 'a', 'Ana').activeShip).toBe('frigate');
    let last = galleon()!.pos;
    let gone = 0;
    while (!gone && game.world.time < 200) {
      last = { ...galleon()!.pos };
      step(game.world, 1 / TICK_RATE);
      if (drainEvents(game.world).some((e) => e.type === 'galleonGone')) gone = game.world.time;
    }
    expect(gone).toBeGreaterThan(150);
    expect(gone).toBeLessThan(165);
    expect(Math.hypot(last.x - GALLEON_ESCAPE.end.x, last.z - GALLEON_ESCAPE.end.z)).toBeLessThan(20);
    expect(Math.hypot(GALLEON_ESCAPE.post.x - GALLEON_ESCAPE.end.x, GALLEON_ESCAPE.post.z - GALLEON_ESCAPE.end.z)).toBeCloseTo(45, 0);
  });

  test('sin NPC no sale solo en 700 s, y a mano sí (los escenarios); apagado, ni a mano', async () => {
    io = new Server(createServer());
    ({ game } = await startGame(io, { SEA_BATTLE_NPCS: '0' }, () => {}, { autoStart: false }));
    for (let i = 0; i < 700 * TICK_RATE; i++) game.tick();
    expect(galleon()).toBeUndefined();
    expect(spawnGalleon(game.world, GALLEON_ROUTE[0])).not.toBeNull();
    game.stop();
    ({ game } = await startGame(io, { SEA_BATTLE_GALLEON: '0' }, () => {}, { autoStart: false }));
    expect(spawnGalleon(game.world, GALLEON_ROUTE[0])).toBeNull();
  });
});
