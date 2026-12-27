// E21 con el servidor de juego y socket.io real, sin BD (GDD §7b y §13; BACKLOG H-2101 a H-2103, H-2106): las intenciones
// usePower, selectAmmo y buy de pertrechos, lo que viaja (`pw` en el snapshot, `stock`/`cd`/`am` en la vista privada, `am` y
// `pf` en el evento volley) y que en reposo no viaja nada. La simulación avanza con tick(), como en game-server.test.ts. Lo
// que pasa por la BD, en e21-persistence.test.ts
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Server } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { MAX_PLAYERS, POWER_COOLDOWN, POWER_DURATION, STOCK_IDS, TICK_RATE, UNDER_FIRE_WINDOW } from '../../src/game/constants';
import { C2S, S2C } from '../../src/game/protocol';
import { GameEvent, Notice, PlayerView, ServerFrame, ShipDelta, Welcome } from '../../src/game/types';
import { noChargesText, NOT_AFLOAT_TEXT, stockFullText } from '../../src/game/pertrechos-texts';
import { PORT_UNDER_FIRE_TEXT, shipOfPlayer, spawnCaptain, spawnGalleon, spawnMerchant } from '../../src/game/world';
import { createGameServer, GameServer, GameServerOptions } from '../game-server';

const testAuth = async (auth: unknown) => {
  const token = (auth as { token?: unknown })?.token;
  if (typeof token !== 'string') throw new Error('unauthorized');
  return { userId: token, guest: token.startsWith('guest-') };
};

let httpServer: HttpServer;
let io: Server;
let game: GameServer;
let url: string;
let clock = 0;
const clients: ClientSocket[] = [];

async function start(opts: Partial<GameServerOptions> = {}): Promise<void> {
  httpServer = createServer();
  io = new Server(httpServer);
  clock = 0;
  game = createGameServer(io, { authenticate: testAuth, seed: 11, spawnNpcs: false, autoStart: false, now: () => clock, ...opts });
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
}

afterEach(async () => {
  clients.splice(0).forEach((c) => c.disconnect());
  game?.stop();
  await new Promise<void>((resolve) => io.close(() => resolve()));
});

const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function advance(seconds: number, everyTick?: (tick: number) => void): Promise<void> {
  const n = Math.round(seconds * TICK_RATE);
  for (let i = 0; i < n; i++) {
    everyTick?.(i);
    game.tick();
    if (i % 2 === 1) await flush(1);
  }
  await flush();
}

interface Joined {
  c: ClientSocket;
  welcome: Welcome;
  frames: ServerFrame[];
  bytes: () => number;
  me: () => PlayerView;
}

async function join(token: string): Promise<Joined> {
  const c = ioClient(url, { transports: ['websocket'], reconnection: false, auth: { token } });
  clients.push(c);
  await new Promise<void>((resolve) => c.once('connect', () => resolve()));
  const frames: ServerFrame[] = [];
  let bytes = 0;
  c.on(S2C.frame, (f: ServerFrame) => {
    frames.push(f);
    bytes += JSON.stringify([S2C.frame, f]).length + 2;
  });
  const welcome = await new Promise<Welcome>((resolve) => {
    c.once(S2C.welcome, resolve);
    c.emit(C2S.join, { name: token });
  });
  await flush();
  const me = () => {
    for (let i = frames.length - 1; i >= 0; i--) if (frames[i].me) return frames[i].me!;
    throw new Error('sin vista privada');
  };
  return { c, welcome, frames, bytes: () => bytes, me };
}

// Envía una intención y espera a que llegue al servidor antes del siguiente tick
async function send(j: Joined, event: string, payload: unknown): Promise<void> {
  j.c.emit(event, payload);
  await flush();
}

const eventsOf = (frames: ServerFrame[]): GameEvent[] => frames.flatMap((f) => f.e ?? []);
const noticesOf = (frames: ServerFrame[]): Notice[] => frames.flatMap((f) => f.n ?? []);
const errorsOf = (j: Joined) => noticesOf(j.frames).filter((n) => n.kind === 'error').map((n) => n.text);
const views = (j: Joined) => j.frames.filter((f) => f.me).map((f) => f.me!);
const deltasOf = (j: Joined, shipId: string): ShipDelta[] => j.frames.flatMap((f) => f.s ?? []).filter((s) => s.id === shipId);

// Saca al jugador a mar abierto, sin protección y quieto
function openSea(token: string, x = 200, z = -380) {
  const ship = shipOfPlayer(game.world, token)!;
  ship.pos = { x, z };
  ship.protectedUntil = 0;
  return ship;
}

describe('AC-261 (b) y (d): el invitado y la bienvenida', () => {
  test('el invitado entra con los pertrechos de bienvenida, la rasa cargada y ningún poder activo, y la bienvenida lo dice; al recargar pasada la reconexión, vuelve a tenerlos', async () => {
    await start();
    const g = await join('guest-abc12345');
    expect(g.welcome.starter).toBe(true);
    expect([g.me().stock, g.me().am, g.me().cd]).toEqual([{ wind: 1, powder: 1, calibrated: 20, light: 20 }, 'normal', {}]);
    const own = g.frames[0].s!.find((s) => s.id === g.welcome.shipId)!;
    expect(own.pw).toBeUndefined();
    await send(g, C2S.usePower, { power: 'wind' });
    await advance(0.2);
    expect(g.me().stock.wind).toBe(0);
    // reconectar dentro de los 10 s conserva lo que tenía, sin aviso de bienvenida
    g.c.disconnect();
    await advance(1);
    const again = await join('guest-abc12345');
    expect(again.welcome.starter).toBeUndefined();
    expect(again.me().stock.wind).toBe(0);
    // pasados los 10 s sale de la memoria: vuelve a empezar, como su oro (AC-97)
    again.c.disconnect();
    await advance(11);
    const fresh = await join('guest-abc12345');
    expect(fresh.welcome.starter).toBe(true);
    expect(fresh.me().stock).toEqual({ wind: 1, powder: 1, calibrated: 20, light: 20 });
  });
});

describe('AC-260 sin progreso guardado: la intención real', () => {
  test('en el puerto con 1 000: power:wind y ammo:calibrated cambian el oro y el stock de la vista; con wind a 5, lleno; fuera del puerto, el motivo del astillero', async () => {
    await start({ setup: (w) => (w.startingGold = 1000) });
    const a = await join('a');
    shipOfPlayer(game.world, 'a')!.pos = { x: 60, z: 40 };
    await send(a, C2S.buy, { itemId: 'power:wind' });
    await advance(0.2);
    await send(a, C2S.buy, { itemId: 'ammo:calibrated' });
    await advance(0.2);
    expect([a.me().gold, a.me().stock]).toEqual([600, { wind: 2, powder: 1, calibrated: 40, light: 20 }]);
    game.world.players.get('a')!.stock.wind = 5;
    await advance(0.2);
    await send(a, C2S.buy, { itemId: 'power:wind' });
    await send(a, C2S.buy, { itemId: 'power:wind', ship: 'sloop' }); // AC-05: no llega al servidor
    await advance(0.2);
    openSea('a');
    await send(a, C2S.buy, { itemId: 'ammo:light' });
    await advance(0.2);
    expect(errorsOf(a)).toEqual([stockFullText('wind'), 'El astillero solo abre en el puerto']);
    expect([a.me().gold, a.me().stock.light]).toEqual([600, 20]);
  });
});

describe('AC-265 (a) y (c) por el socket: los rechazos no cambian el stock ni el cd de la vista', () => {
  test('wind en t0; otra vez en t0 + 10 (activo) y en t0 + 44 (enfriamiento), rechazado con su motivo; en t0 + 45, aceptado; sin cargas y hundido, rechazado', async () => {
    await start();
    const a = await join('a');
    const player = game.world.players.get('a')!;
    player.stock.wind = 5;
    openSea('a');
    await advance(0.5);
    await send(a, C2S.usePower, { power: 'wind' }); // la intención llega entre 2 ticks
    const t0 = game.world.time;
    await advance(0.1);
    expect([a.me().stock.wind, a.me().cd]).toEqual([4, { wind: t0 + POWER_COOLDOWN }]);
    const view = JSON.stringify([a.me().stock, a.me().cd]);
    await advance(10);
    await send(a, C2S.usePower, { power: 'wind' });
    await advance(34);
    await send(a, C2S.usePower, { power: 'wind' });
    await advance(0.5);
    expect(JSON.stringify([a.me().stock, a.me().cd])).toBe(view);
    await advance(0.6); // t0 + 45,1
    await send(a, C2S.usePower, { power: 'wind' });
    await advance(0.1);
    expect(a.me().stock.wind).toBe(3);
    player.stock.powder = 0;
    await send(a, C2S.usePower, { power: 'powder' });
    await advance(0.1);
    shipOfPlayer(game.world, 'a')!.state = 'sinking';
    await send(a, C2S.usePower, { power: 'wind' });
    await send(a, C2S.selectAmmo, { ammo: 'light' });
    await send(a, C2S.usePower, { power: 'shield' }); // AC-05: no llega al servidor
    await advance(0.1);
    // D146: el texto final con su pertrecho y, el del enfriamiento, con los segundos del servidor (t0 + 44,1: falta 0,9 s)
    expect(errorsOf(a)).toEqual(['Viento a favor ya está activo', 'Viento a favor: listo en 1 s', noChargesText('powder'), NOT_AFLOAT_TEXT, NOT_AFLOAT_TEXT]);
    expect(a.me().stock).toEqual({ wind: 3, powder: 0, calibrated: 20, light: 20 });
  });
});

describe('AC-267 (d) y AC-268 por el socket', () => {
  test('bajo fuego dentro de la zona: usePower y selectAmmo se aceptan, y buy de un pertrecho se rechaza con el motivo de bajo fuego', async () => {
    await start({ setup: (w) => (w.startingGold = 5000) });
    const a = await join('a');
    const ship = shipOfPlayer(game.world, 'a')!;
    ship.pos = { x: 60, z: 40 };
    ship.underFireUntil = game.world.time + UNDER_FIRE_WINDOW;
    await send(a, C2S.usePower, { power: 'powder' });
    await send(a, C2S.selectAmmo, { ammo: 'calibrated' });
    await send(a, C2S.buy, { itemId: 'ammo:calibrated' });
    await advance(0.2);
    expect(errorsOf(a)).toEqual([PORT_UNDER_FIRE_TEXT]);
    expect([a.me().gold, a.me().stock, a.me().am]).toEqual([5000, { wind: 1, powder: 0, calibrated: 20, light: 20 }, 'calibrated']);
  });

  test('selectAmmo: calibrated queda cargada (am), light sin cargas se rechaza, normal vuelve; un valor desconocido no llega', async () => {
    await start();
    const a = await join('a');
    game.world.players.get('a')!.stock.light = 0;
    await send(a, C2S.selectAmmo, { ammo: 'calibrated' });
    await advance(0.1);
    expect(a.me().am).toBe('calibrated');
    await send(a, C2S.selectAmmo, { ammo: 'light' });
    await send(a, C2S.selectAmmo, { ammo: 'chain' });
    await send(a, C2S.selectAmmo, { ammo: 'normal', extra: 1 });
    await advance(0.1);
    expect([a.me().am, errorsOf(a)]).toEqual(['calibrated', ['Sin Bala ligera: cómprala en el puerto']]);
    await send(a, C2S.selectAmmo, { ammo: 'normal' });
    await advance(0.1);
    expect(a.me().am).toBe('normal');
  });
});

describe('AC-266 (a) y AC-280 (b): pw viaja al activarse y al cortarse, nunca al acabar solo', () => {
  test('wind activo, a otro jugador le llega pw una vez al activarse; acabar solo no envía nada; hundido en t0 + 5, pw pasa al instante del hundimiento en ese delta y las cargas no cambian', async () => {
    await start();
    const a = await join('a');
    const b = await join('b');
    const shipA = openSea('a', 200, -380);
    openSea('b', 200, -340);
    game.world.players.get('a')!.stock.wind = 3;
    await advance(1);
    a.frames.length = 0;
    b.frames.length = 0;
    await send(a, C2S.usePower, { power: 'wind' });
    const t0 = game.world.time;
    await advance(POWER_DURATION + 2); // acaba a t0 + 15
    const pws = deltasOf(b, shipA.id).filter((d) => d.pw !== undefined).map((d) => d.pw);
    expect(pws).toEqual([{ w: t0 + POWER_DURATION }]);
    expect(views(a).map((v) => v.stock.wind)).toEqual([2]); // la vista propia, una vez por activación
    // Otra activación y el hundimiento a los 5 s: pw salta al instante del hundimiento
    await advance(POWER_COOLDOWN - POWER_DURATION - 2);
    b.frames.length = 0;
    await send(a, C2S.usePower, { power: 'wind' });
    await advance(5);
    shipA.hp = 1;
    const killer = shipOfPlayer(game.world, 'b')!;
    killer.accuracyOverride = 1;
    await send(b, C2S.attack, { targetId: shipA.id });
    let sunkAt = -1;
    await advance(1, () => {
      if (sunkAt < 0 && shipA.state === 'sinking') sunkAt = game.world.time;
    });
    const after = deltasOf(b, shipA.id).filter((d) => d.pw !== undefined).map((d) => d.pw);
    expect(sunkAt).toBeGreaterThan(0);
    expect(after).toHaveLength(2);
    expect(after[1]!.w).toBeCloseTo(sunkAt, 6);
    expect(a.me().stock.wind).toBe(1);
  });
});

describe('AC-278: la andanada especial lleva am y pf en el tirador, el blanco y un tercero', () => {
  test('rasa, calibrada, ligera y con Pólvora: el evento volley llega a los 3 clientes con sus campos', async () => {
    await start();
    const a = await join('a');
    const b = await join('b');
    const c = await join('c');
    const shooter = openSea('a', 200, -380);
    const target = openSea('b', 200, -340);
    openSea('c', 260, -360);
    target.hp = target.maxHp = 1e9;
    shooter.accuracyOverride = 1;
    await send(a, C2S.attack, { targetId: target.id });
    await advance(0.2); // rasa
    await send(a, C2S.selectAmmo, { ammo: 'calibrated' });
    await advance(4);
    await send(a, C2S.selectAmmo, { ammo: 'light' });
    await advance(4);
    await send(a, C2S.selectAmmo, { ammo: 'normal' });
    await send(a, C2S.usePower, { power: 'powder' });
    await advance(4);
    const kinds = (j: Joined) => eventsOf(j.frames).filter((e): e is Extract<GameEvent, { type: 'volley' }> => e.type === 'volley' && e.shipId === shooter.id).map((e) => [e.am ?? null, e.pf ?? null]);
    const expected = [[null, null], ['c', null], ['l', null], [null, true]];
    expect(kinds(a)).toEqual(expected);
    expect(kinds(b)).toEqual(expected);
    expect(kinds(c)).toEqual(expected);
  });
});

// O-201 (QA-87; GDD §13: el stock, el cd y la am propios viajan en la vista privada, «los de los demás no viajan»). El snapshot
// de entrada lleva el barco entero, también una clave que no esté en SNAPSHOT_KEYS; los deltas, solo esas claves
describe('O-201 (AC-280 b): el stock, el cd y la am de un jugador no llegan al cliente de otro', () => {
  // Fuera de la vista privada (`me`): un id de pertrecho como clave (el stock o el cd, con cualquier nombre), `stock` o `cd`
  // por su nombre en cualquier parte, y `am` en un barco (el evento volley sí la lleva, AC-278)
  function leaks(frame: ServerFrame): string[] {
    const found: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) value.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (value && typeof value === 'object')
        for (const [key, x] of Object.entries(value)) {
          if ((STOCK_IDS as readonly string[]).includes(key) || key === 'stock' || key === 'cd') found.push(`${path}.${key}`);
          walk(x, `${path}.${key}`);
        }
    };
    const { me: _own, ...rest } = frame;
    walk(rest, 'frame');
    (frame.s ?? []).forEach((ship, i) => 'am' in ship && found.push(`frame.s[${i}].am`));
    return found;
  }

  // O-218 (QA-89; AC-280 b): leaks() busca por nombre de clave, y el mismo dato con otro nombre (el total de cargas como `ch`)
  // pasaba. Las claves que recibe B del barco de A y de sus volley son exactamente las públicas: las de ShipSnapshot, de `id` a
  // `pw`, y las del evento volley de AC-278. Un campo nuevo obliga a tocar estas listas a propósito; cambiar el significado de
  // uno que ya es público pasa por producto
  const PUBLIC_SHIP_KEYS = ['id', 'k', 'c', 'n', 'o', 'x', 'z', 'h', 's', 'hp', 'mhp', 'st', 't', 'r', 'pu', 'lv', 'uf', 'fa', 'pw'];
  const PUBLIC_VOLLEY_KEYS = ['type', 'shipId', 'targetId', 'from', 'to', 'duration', 'hits', 'cannons', 'am', 'pf'];
  const sorted = (keys: Iterable<string>) => [...new Set(keys)].sort();

  test('B recibe el barco de A en el snapshot de entrada y en los deltas, sin sus pertrechos; comprar y elegir munición en A no le envía nada', async () => {
    await start({ setup: (w) => (w.startingGold = 1000) });
    const a = await join('a');
    const shipA = shipOfPlayer(game.world, 'a')!;
    shipA.pos = { x: 60, z: 40 }; // en el puerto
    Object.assign(game.world.players.get('a')!.stock, { wind: 4, powder: 3, calibrated: 77, light: 63 });
    await advance(0.5);
    const b = await join('b');
    shipOfPlayer(game.world, 'b')!.pos = { x: 60, z: 60 };
    await advance(0.5);
    expect(deltasOf(b, shipA.id).some((ship) => ship.k !== undefined)).toBe(true); // el barco de A, completo

    // En el puerto, A compra un lote y elige la calibrada: su vista cambia, y a B no le llega ningún frame
    const before = b.frames.splice(0);
    await send(a, C2S.buy, { itemId: 'ammo:light' });
    await advance(0.5);
    await send(a, C2S.selectAmmo, { ammo: 'calibrated' });
    await advance(0.5);
    expect([a.me().stock.light, a.me().am]).toEqual([63 + 20, 'calibrated']);
    expect(b.frames).toHaveLength(0);

    // En mar abierto, A activa Viento y dispara calibradas: B ve `pw` y los volley, y A gasta cargas
    openSea('a', 200, -380);
    openSea('b', 200, -340);
    const merchant = spawnMerchant(game.world);
    merchant.pos = { x: 200, z: -350 };
    merchant.ai = null;
    merchant.hp = merchant.maxHp = 1e9;
    await send(a, C2S.usePower, { power: 'wind' });
    await send(a, C2S.attack, { targetId: merchant.id });
    await advance(9);
    expect(a.me().stock.calibrated).toBeLessThan(77);
    expect(a.me().cd.wind).toBeGreaterThan(0);
    expect(deltasOf(b, shipA.id).some((ship) => ship.pw?.w !== undefined)).toBe(true);
    expect(eventsOf(b.frames).some((e) => e.type === 'volley' && e.shipId === shipA.id && e.am === 'c')).toBe(true);

    const all = [...before, ...b.frames];
    expect(all.filter((f) => f.me).every((f) => f.me!.id === b.welcome.playerId)).toBe(true);
    expect(all.flatMap(leaks)).toEqual([]);

    // O-218: el barco de A completo lleva exactamente las públicas (`pw` solo con un poder activado, que en la entrada no hay);
    // juntando el completo y los deltas salen todas, y ninguna más
    const seenA = all.flatMap((f) => f.s ?? []).filter((ship) => ship.id === shipA.id);
    const fullA = seenA.filter((ship) => ship.k !== undefined);
    expect(fullA.length).toBeGreaterThan(0);
    for (const ship of fullA) expect(sorted(Object.keys(ship))).toEqual(sorted(PUBLIC_SHIP_KEYS.filter((key) => key !== 'pw' || ship.pw !== undefined)));
    expect(sorted(seenA.flatMap((ship) => Object.keys(ship)))).toEqual(sorted(PUBLIC_SHIP_KEYS));
    // Sus volley, con la calibrada y sin la Pólvora: las de AC-278 con `am` y sin `pf`
    const volleysA = eventsOf(all).filter((e) => e.type === 'volley' && e.shipId === shipA.id);
    expect(volleysA.length).toBeGreaterThan(0);
    for (const volley of volleysA) expect(sorted(Object.keys(volley))).toEqual(sorted(PUBLIC_VOLLEY_KEYS.filter((key) => key !== 'pf')));
  });
});

describe('AC-280 — Red', () => {
  test('(a) 2 jugadores quietos con pertrechos: 0 frames en 10 s, también si en ese tiempo acaba un poder activo', async () => {
    await start();
    const a = await join('a');
    const b = await join('b');
    openSea('a', 200, -380);
    openSea('b', 200, -340);
    await send(a, C2S.usePower, { power: 'wind' });
    await send(a, C2S.usePower, { power: 'powder' });
    await advance(6);
    a.frames.length = 0;
    b.frames.length = 0;
    await advance(10); // los 2 poderes acaban a los 15 s, dentro de esta ventana
    expect(a.frames).toHaveLength(0);
    expect(b.frames).toHaveLength(0);
  });

  test('(b) el stock propio viaja como mucho una vez por compra, activación o andanada especial', async () => {
    await start({ setup: (w) => (w.startingGold = 1000) });
    const a = await join('a');
    const ship = shipOfPlayer(game.world, 'a')!;
    ship.pos = { x: 60, z: 40 };
    a.frames.length = 0;
    await send(a, C2S.buy, { itemId: 'ammo:light' });
    await advance(0.5);
    await send(a, C2S.usePower, { power: 'wind' });
    await advance(0.5);
    openSea('a');
    const merchant = spawnMerchant(game.world);
    merchant.pos = { x: 200, z: -350 };
    merchant.ai = null;
    merchant.hp = merchant.maxHp = 1e9;
    await send(a, C2S.selectAmmo, { ammo: 'calibrated' });
    await send(a, C2S.attack, { targetId: merchant.id });
    await advance(12.5); // 4 andanadas con recarga de 4 s
    const stocks = views(a).map((v) => JSON.stringify(v.stock));
    const changes = stocks.filter((s, i) => i === 0 || s !== stocks[i - 1]).length;
    console.log(`AC-280 (b): ${views(a).length} vistas privadas, ${changes} con el stock cambiado (1 compra + 1 activación + 4 andanadas especiales)`);
    expect(views(a).length).toBeLessThanOrEqual(1 + 1 + 1 + 4 + 2); // + la munición cargada y el ataque
    expect(changes).toBe(6);
  });

  // El servidor lleno de AC-88 (20 clientes, 20 NPC, el jefe y el Galeón) con los bots usando poderes y munición especial cada 2 s
  test('(c) con 20 clientes usando poderes y munición especial en combate: cada cliente recibe ≤ 10 mensajes/s y ≤ 12 KB/s (30 s)', async () => {
    await start({ spawnNpcs: true, i2: true, galleon: Infinity });
    expect(spawnCaptain(game.world)).not.toBeNull();
    expect(spawnGalleon(game.world)).not.toBeNull();
    const bots: Joined[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) bots.push(await join(`bot${i}`));
    for (let i = 0; i < MAX_PLAYERS; i++) Object.assign(game.world.players.get(`bot${i}`)!.stock, { wind: 5, powder: 5, calibrated: 100, light: 100 });
    await flush();
    const baseline = bots.map((b) => ({ frames: b.frames.length, bytes: b.bytes() }));
    let round = 0;
    await advance(30, (tick) => {
      if (tick % (2 * TICK_RATE) !== 0) return;
      clock += 2000;
      round++;
      for (let i = 0; i < bots.length; i++) {
        const me = shipOfPlayer(game.world, `bot${i}`);
        if (!me) continue;
        if (me.state === 'dead') {
          bots[i].c.emit(C2S.respawn, {});
          continue;
        }
        bots[i].c.emit(C2S.usePower, { power: round % 2 ? 'wind' : 'powder' }); // a veces en enfriamiento: rechazo con aviso
        bots[i].c.emit(C2S.selectAmmo, { ammo: round % 3 === 0 ? 'light' : 'calibrated' });
        let best = null;
        for (const s of game.world.ships.values()) {
          if (s.kind === 'player' || s.state !== 'alive') continue;
          if (!best || Math.hypot(s.pos.x - me.pos.x, s.pos.z - me.pos.z) < Math.hypot(best.pos.x - me.pos.x, best.pos.z - me.pos.z)) best = s;
        }
        if (best) {
          bots[i].c.emit(C2S.attack, { targetId: best.id });
          bots[i].c.emit(C2S.moveTo, { x: best.pos.x, z: best.pos.z });
        }
      }
    });
    const rates = bots.map((b, i) => ({ msgs: (b.frames.length - baseline[i].frames) / 30, kbps: (b.bytes() - baseline[i].bytes) / 30 / 1024 }));
    const worst = { msgs: Math.max(...rates.map((r) => r.msgs)), kbps: Math.max(...rates.map((r) => r.kbps)) };
    const special = bots.reduce((n, b) => n + eventsOf(b.frames).filter((e) => e.type === 'volley' && (e.am || e.pf)).length, 0);
    const mean = rates.reduce((s, r) => s + r.kbps, 0) / rates.length;
    console.log(`AC-280 (c): peor cliente ${worst.msgs.toFixed(2)} msg/s, ${worst.kbps.toFixed(2)} KB/s; media ${mean.toFixed(2)} KB/s; andanadas especiales vistas ${special}`);
    expect(special).toBeGreaterThan(50); // hubo combate con pertrechos de verdad
    expect(worst.msgs).toBeLessThanOrEqual(10);
    expect(worst.kbps).toBeLessThanOrEqual(12);
  }, 60_000);
});
