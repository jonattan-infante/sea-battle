// AC-96 por el camino de la CI (O-193, producto 2026-12-05): un invitado como en los e2e (auth { guest, guestId } con
// AUTH_BYPASS, server/auth.ts) y el GameClient real (src/client/game-client.ts: la reconexión de Socket.IO y el join en cada
// connect). Se corta el transporte (engine.close(), como una red que cae) y Socket.IO reconecta solo. Dentro de los 10 s
// de mundo recupera el mismo barco con la misma vida; pasado el margen, el barco ya no está y entra con otro (AC-96, AC-129)
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import { Server } from 'socket.io';
import { ConnectionState, GameClient } from '../../src/client/game-client';
import { DISCONNECT_GRACE, TICK_RATE } from '../../src/game/constants';
import { Welcome } from '../../src/game/types';
import { authenticateHandshake } from '../auth';
import { createGameServer, GameServer } from '../game-server';

let httpServer: HttpServer;
let io: Server;
let game: GameServer;
let url: string;
let clock = 0;
const players: GameClient[] = [];

beforeEach(async () => {
  httpServer = createServer();
  io = new Server(httpServer);
  clock = 0;
  game = createGameServer(io, {
    authenticate: (auth) => authenticateHandshake(auth, { AUTH_BYPASS: '1' }),
    seed: 11,
    spawnNpcs: false,
    autoStart: false,
    now: () => clock
  });
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
});

afterEach(async () => {
  players.splice(0).forEach((p) => p.dispose());
  game.stop();
  await new Promise<void>((resolve) => io.close(() => resolve()));
});

const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));

// Avanza el mundo (el margen de AC-96 cuenta en segundos de mundo)
async function advance(seconds: number): Promise<void> {
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    clock += 1000 / TICK_RATE;
    game.tick();
    if (i % 2 === 1) await flush(1);
  }
  await flush();
}

// Un invitado con el GameClient de la página: guestId de localStorage, como GameApp.tsx
function guest(guestId: string) {
  const client = new GameClient({ url, name: `Invitado ${guestId.slice(0, 4).toUpperCase()}`, auth: async () => ({ guest: true, guestId }) });
  players.push(client);
  const welcomes: Welcome[] = [];
  const states: ConnectionState[] = [];
  client.onWelcome((w) => welcomes.push(w));
  client.onState((s) => states.push(s));
  const nextWelcome = (n: number, timeoutMs = 8000) =>
    new Promise<Welcome>((resolve, reject) => {
      const t0 = Date.now();
      const poll = () => (welcomes.length >= n ? resolve(welcomes[n - 1]) : Date.now() - t0 > timeoutMs ? reject(new Error(`sin welcome ${n}`)) : setTimeout(poll, 10));
      poll();
    });
  client.connect();
  return { client, welcomes, states, nextWelcome };
}

// La red cae: se cierra el transporte sin que el cliente lo pida. Socket.IO lo ve como «transport close» y reconecta solo
const cutTransport = (client: GameClient) => client.socket.io.engine.close();

describe('AC-96: un invitado que pierde la red', () => {
  test('(a) reconecta solo antes de los 10 s de mundo: el mismo id de barco y la misma vida', async () => {
    const p = guest('o193-dentro');
    const first = await p.nextWelcome(1);
    expect(first.playerId).toBe('guest-o193-dentro');
    const ship = game.world.ships.get(first.shipId)!;
    ship.hp = 555;
    cutTransport(p.client);
    await flush();
    expect(game.world.ships.get(first.shipId)?.disconnectedAt).not.toBeNull(); // el servidor vio la caída
    await advance(5);
    const again = await p.nextWelcome(2); // reconexión automática a 1 s (reconnectionDelay)
    expect(again.playerId).toBe('guest-o193-dentro');
    expect(again.shipId).toBe(first.shipId);
    expect(game.world.ships.get(again.shipId)!.hp).toBe(555);
    expect(game.world.ships.get(again.shipId)!.disconnectedAt).toBeNull();
    expect(p.states).toEqual(['connecting', 'connected', 'reconnecting', 'connected']);
  });

  test('(b) control: si la reconexión llega pasados los 10 s de mundo, el barco ya no está y entra con otro', async () => {
    const p = guest('o193-fuera');
    const first = await p.nextWelcome(1);
    p.client.socket.io.reconnectionDelay(3000); // la reconexión llega cuando el mundo ya pasó el margen
    cutTransport(p.client);
    await flush();
    await advance(DISCONNECT_GRACE + 0.5);
    expect(game.world.ships.has(first.shipId)).toBe(false);
    const again = await p.nextWelcome(2);
    expect(again.playerId).toBe('guest-o193-fuera');
    expect(again.shipId).not.toBe(first.shipId);
  });

  // Diagnóstico de O-193: la orden que se da con «Sin conexión» se guarda en el búfer de Socket.IO y sale al reconectar
  // antes del join (socket.io-client onconnect: emitBuffered() antes de emitReserved('connect')); el servidor la descarta
  test('(c) diagnóstico: un moveTo dado durante la reconexión no llega al barco', async () => {
    const p = guest('o193-orden');
    const first = await p.nextWelcome(1);
    cutTransport(p.client);
    await flush();
    expect(p.client.state).toBe('reconnecting');
    const sent: string[] = [];
    p.client.socket.onAnyOutgoing((event: string) => sent.push(event));
    p.client.moveTo(40, 40);
    const again = await p.nextWelcome(2);
    expect(sent.slice(0, 2)).toEqual(['moveTo', 'join']); // el búfer sale antes del join del handler de connect
    expect(again.shipId).toBe(first.shipId);
    await advance(1);
    const ship = game.world.ships.get(again.shipId)!;
    expect({ destination: ship.destination, path: ship.path.length }).toEqual({ destination: null, path: 0 });
  });
});
