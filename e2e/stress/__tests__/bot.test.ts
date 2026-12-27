// Bot del arnés (AC-142). Socket falso: los frames se le dan a mano y las decisiones se piden una a una.
// - Contra un jugador persigue desde fuera de la zona segura: desde dentro no se puede atacar y, con el objetivo pegado al
//   borde, el punto a 35 m caía dentro y el bot se quedaba parado allí (un 25 % del tiempo de los bots en la corrida de
//   diagnóstico).
// - O1: un attack sin reflejo solo queda anulado si el primer frame tras el envío ya muestra la condición con la que el
//   servidor lo termina sin aviso; si no, es perdido.
// - Caso (b2), O-27: el barco propio hundido anula un moveTo o un repair, pero no un respawn, que sale con el barco
//   hundido; si no, un respawn perdido se contaba como anulado.
// - E20 (QA-80 H-1): el aviso del puerto cerrado bajo fuego responde a un buy; si no, la compra se daba por perdida.
import { performance } from 'perf_hooks'; // el reloj del bot: el de los temporizadores falsos de Jest es otro
import { io } from 'socket.io-client';
import { UNDER_FIRE_WINDOW } from '../../../src/game/constants';
import { C2S, S2C } from '../../../src/game/protocol';
import type { PlayerView, ServerFrame, ShipSnapshot } from '../../../src/game/types';
import { POWER_IDS, STOCK_IDS } from '../../../src/game/constants';
import { cooldownPrefix, noChargesText, NOT_AFLOAT_TEXT, powerActiveText, powerCooldownText, stockFullText } from '../../../src/game/pertrechos-texts';
import { PORT_UNDER_FIRE_TEXT } from '../../../src/game/world';
import { Bot, knownRejection, rejectedKinds, REPAIR_GAP_MS, repairGaps } from '../bot';

jest.mock('socket.io-client', () => ({ io: jest.fn() }));

class FakeSocket {
  connected = true;
  readonly sent: [string, unknown][] = [];
  private readonly handlers = new Map<string, (...args: unknown[]) => void>();
  on(event: string, fn: (...args: unknown[]) => void) {
    this.handlers.set(event, fn);
    return this;
  }
  emit(event: string, payload?: unknown) {
    this.sent.push([event, payload]);
    return this;
  }
  connect() {
    return this;
  }
  disconnect() {
    this.connected = false;
    return this;
  }
  fire(event: string, payload: unknown) {
    this.handlers.get(event)!(payload);
  }
  lastMoveTo(): { x: number; z: number } | undefined {
    return this.sent.filter(([e]) => e === C2S.moveTo).map(([, p]) => p as { x: number; z: number }).pop();
  }
}

const ship = (o: Partial<ShipSnapshot> & { id: string }): ShipSnapshot => ({
  k: 'player',
  c: 'sloop',
  n: o.id,
  o: null,
  x: 0,
  z: 0,
  h: 0,
  s: 0,
  hp: 100,
  mhp: 100,
  st: 'alive',
  t: null,
  r: false,
  pu: 0,
  ...o
});

// El bot decide cada 250 ms con sus temporizadores; aquí se le pide cada decisión sin esperar el moveTo de 1 ± 0,5 s
const decideNow = (bot: Bot) => {
  const internals = bot as unknown as { nextMoveAt: number; decide: () => void };
  internals.nextMoveAt = 0;
  internals.decide();
};
// Pasado el segundo sin reflejo
const expireNow = (bot: Bot) => (bot as unknown as { expire: (now: number) => void }).expire(performance.now() + 1500);

const WELCOME = { playerId: 'u1', shipId: 'me', time: 100, mapHalfSize: 600, islands: [], tickRate: 20, snapshotRate: 10, interestRadius: 300 };

// Un bot de PvP fuera de la zona (200 m) con un rival a 100 m de él, también fuera: le manda un attack medido
function botAttacking(): { bot: Bot; socket: FakeSocket } {
  const socket = new FakeSocket();
  (io as unknown as jest.Mock).mockReturnValue(socket);
  const b = new Bot({ index: 1, url: 'http://localhost:1', name: 'Bot 01', userId: 'u1', auth: {}, role: 'pvp', seed: 1, t0: 0 });
  b.start();
  socket.fire(S2C.welcome, WELCOME);
  socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 200 }), ship({ id: 'p2', o: 'u2', x: 0, z: 300 })] });
  decideNow(b);
  expect(socket.sent.filter(([e]) => e === C2S.attack)).toEqual([[C2S.attack, { targetId: 'p2' }]]);
  return { bot: b, socket };
}

let bot: Bot | null = null;

beforeEach(() => jest.useFakeTimers());

afterEach(() => {
  bot?.stop();
  bot = null;
  jest.useRealTimers();
});

test('el de PvP persigue a un jugador desde fuera de la zona segura (110 m), y solo lo saca si el punto cae dentro', () => {
  const socket = new FakeSocket();
  (io as unknown as jest.Mock).mockReturnValue(socket);
  bot = new Bot({ index: 1, url: 'http://localhost:1', name: 'Bot 01', userId: 'u1', auth: {}, role: 'pvp', seed: 1, t0: 0 });
  bot.start();
  socket.fire(S2C.welcome, WELCOME);

  // Dentro de la zona (90 m del puerto) con un rival a 115 m: a 35 m de él, el punto caería a 80 m, dentro de la zona
  const frame: ServerFrame = { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 90 }), ship({ id: 'p2', o: 'u2', x: 0, z: 115 })] };
  socket.fire(S2C.frame, frame);
  decideNow(bot);
  expect(socket.lastMoveTo()).toEqual({ x: 0, z: 125 }); // sacado a 110 + 15 m, sobre la misma recta del puerto

  // Con el rival lejos del borde, el punto a 35 m ya está fuera: se usa tal cual
  socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'p2', z: 300 }] });
  decideNow(bot);
  expect(socket.lastMoveTo()).toEqual({ x: 0, z: 265 });
});

test('O1: sin condición visible en el primer frame tras el envío, el attack sin reflejo es perdido aunque luego el objetivo desaparezca', () => {
  const r = botAttacking();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', x: 0, z: 201 }] }); // primer frame: nada que lo anule
  r.socket.fire(S2C.frame, { t: 100.2, r: ['p2'] }); // después, el objetivo sale del área de interés
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome])).toEqual([['attack', 'perdida']]);
});

test.each<[string, Partial<ServerFrame>, string]>([
  ['el objetivo ya en la zona segura (109 m)', { s: [{ id: 'p2', z: 109 }] }, 'el objetivo está en la zona segura'],
  ['el objetivo fuera del mundo o del área de interés', { r: ['p2'] }, 'el objetivo salió del mundo o del área de interés'],
  ['el objetivo hundiéndose', { s: [{ id: 'p2', st: 'sinking' }] }, 'el objetivo está hundido o hundiéndose'],
  ['el atacante hundiéndose', { s: [{ id: 'me', st: 'sinking' }] }, 'el atacante está hundido'],
  ['el objetivo protegido (pu > t)', { s: [{ id: 'p2', pu: 115 }] }, 'el objetivo está protegido'],
  ['el atacante en la zona segura (105 m) frente a un jugador', { s: [{ id: 'me', z: 105 }] }, 'el atacante está en la zona segura'],
  ['los dos a más de 200 m (220 m)', { s: [{ id: 'p2', z: 420 }] }, 'están a más de 200 m']
])('O1: con %s en el primer frame tras el envío, el attack sin reflejo queda anulado, con su motivo', (_, first, reason) => {
  const r = botAttacking();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100.1, ...first });
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome, o.reason])).toEqual([['attack', 'anulada', reason]]);
});

// E20 (GDD §11, 1.3): dentro de la zona y bajo fuego (`uf` > t) no hay protección de la zona, así que no anula nada
test.each<[string, Partial<ServerFrame>]>([
  ['el objetivo en la zona segura bajo fuego (109 m, uf > t)', { s: [{ id: 'p2', z: 109, uf: 110 }] }],
  ['el atacante en la zona segura bajo fuego (105 m, uf > t)', { s: [{ id: 'me', z: 105, uf: 110 }] }]
])('O1 con E20: con %s en el primer frame tras el envío, el attack sin reflejo es perdido, no anulado', (_, first) => {
  const r = botAttacking();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100.1, ...first });
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome])).toEqual([['attack', 'perdida']]);
});

// O-304 (b1), producto 2026-11-30: (b1) lee el primer frame con f.t ≥ la hora del envío en el reloj del servidor + 1 tick
// (50 ms). Un frame construido antes no pudo reflejar la orden: no cuenta, ni para anularla ni para darla por perdida
test('O-304 (b1): un frame anterior al envío + 1 tick no se lee; el siguiente, con el objetivo hundiéndose, la anula', () => {
  const r = botAttacking(); // el attack sale con el reloj del servidor en ~100 s
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100.02, s: [{ id: 'me', x: 0, z: 201 }] }); // anterior a 100 + 0,05: nada que lo anule, pero no cuenta
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'p2', st: 'sinking' }] });
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome, o.reason])).toEqual([['attack', 'anulada', 'el objetivo está hundido o hundiéndose']]);
});

test('O-304 (b1): una pérdida real se sigue viendo: sin reflejo y sin nada que la anule en el 1.er frame que cuenta, perdida', () => {
  const r = botAttacking();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100.02, s: [{ id: 'p2', st: 'sinking' }] }); // anterior: no cuenta, aunque traiga un motivo
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'p2', st: 'alive' }] });
  r.socket.fire(S2C.frame, { t: 100.2, s: [{ id: 'me', x: 0, z: 202 }] });
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome])).toEqual([['attack', 'perdida']]);
});

test('O-304 (a): la orden medida guarda el objetivo del attack, la f.t del frame que se lee y su cancelReason', () => {
  const r = botAttacking();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100.02, s: [{ id: 'me', x: 0, z: 201 }] });
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'p2', z: 109 }] });
  expireNow(bot);
  expect(bot.orders).toEqual([expect.objectContaining({ kind: 'attack', outcome: 'anulada', targetId: 'p2', frameT: 100.1, cancelReason: 'el objetivo está en la zona segura' })]);
  // Perdida: cancelReason null en el frame que se lee; respondida: sin frame leído
  const p = botAttacking();
  bot.stop();
  bot = p.bot;
  p.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', x: 0, z: 201 }] });
  expireNow(bot);
  expect(bot.orders).toEqual([expect.objectContaining({ outcome: 'perdida', targetId: 'p2', frameT: 100.1, cancelReason: null })]);
  const q = botAttacking();
  bot.stop();
  bot = q.bot;
  q.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }] });
  expect(bot.orders).toEqual([expect.objectContaining({ outcome: 'respondida', targetId: 'p2', frameT: null, cancelReason: null })]);
});

// El mutante del 20 % (O-304): un servidor que pierde 1 de cada 5 attack. Con (b1), esas siguen saliendo perdidas
test('O-304: con 1 de cada 5 attack perdido por el servidor, salen exactamente esas perdidas', () => {
  const outcomes: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = botAttacking();
    const lost = i % 5 === 4;
    r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', ...(lost ? { x: 0, z: 201 } : { t: 'p2' }) }] });
    r.socket.fire(S2C.frame, { t: 100.2, s: [{ id: 'me', x: 0, z: 202 }] });
    expireNow(r.bot);
    outcomes.push(...r.bot.orders.map((o) => o.outcome));
    r.bot.stop();
  }
  expect(outcomes.filter((o) => o === 'perdida')).toHaveLength(2);
  expect(outcomes.filter((o) => o === 'respondida')).toHaveLength(8);
});

function botPve(): { bot: Bot; socket: FakeSocket } {
  const socket = new FakeSocket();
  (io as unknown as jest.Mock).mockReturnValue(socket);
  const b = new Bot({ index: 1, url: 'http://localhost:1', name: 'Bot 01', userId: 'u1', auth: {}, role: 'pve', seed: 1, t0: 0 });
  b.start();
  socket.fire(S2C.welcome, WELCOME);
  return { bot: b, socket };
}

test.each<['moveTo' | 'repair', Partial<ShipSnapshot>, (b: Bot) => void]>([
  [
    'moveTo',
    {},
    (b) => {
      (b as unknown as { nextStopAt: number }).nextStopAt = 0; // la parada medida: stop y, ya a 0 nudos, el moveTo
      decideNow(b);
      decideNow(b);
    }
  ],
  ['repair', { hp: 30 }, (b) => decideNow(b)] // por debajo del 40 %
])('(b2): un %s medido que sale a flote queda anulado si el barco se hunde antes de reflejarlo', (kind, own, send) => {
  const r = botPve();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300, ...own })] });
  send(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S[kind])).toHaveLength(1);
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', st: 'sinking' }] });
  expect(bot.orders.map((o) => [o.kind, o.outcome, o.reason])).toEqual([[kind, 'anulada', 'barco hundido']]);
});

test('(b2) no vale para respawn: con el barco propio hundido en los frames, un respawn sin reflejo en ≤ 1 s es perdido', () => {
  const r = botPve();
  bot = r.bot;
  // Hundido y con la cuenta atrás cumplida (zarpa a los 99 s; el frame es de los 100 s), con su barco aún en el mapa
  const me = { death: { by: null, goldLost: 0, respawnAt: 99 } };
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300, st: 'sinking' })], me });
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.respawn)).toHaveLength(1);
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', st: 'dead' }] }); // sigue hundido y sin zarpar
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome])).toEqual([['respawn', 'perdida']]);
});

// E20 (QA-80 H-1): el servidor rechaza el buy bajo fuego con PORT_UNDER_FIRE_TEXT (world.ts). El bot lo sigue con el
// número de segundos que sea, y solo como respuesta a un buy: el resto de órdenes medidas no lo reciben nunca
const otherSeconds = PORT_UNDER_FIRE_TEXT.replace(String(UNDER_FIRE_WINDOW), '7');

test('E20: el aviso del puerto bajo fuego, con los segundos del servidor y con otros, responde a buy y a nada más', () => {
  expect(otherSeconds).not.toBe(PORT_UNDER_FIRE_TEXT);
  expect(rejectedKinds(PORT_UNDER_FIRE_TEXT)).toEqual(['buy']);
  expect(rejectedKinds(otherSeconds)).toEqual(['buy']);
  expect(rejectedKinds(`Aviso: ${PORT_UNDER_FIRE_TEXT}`)).toEqual([]); // anclado: solo el aviso entero
  expect(rejectedKinds(PORT_UNDER_FIRE_TEXT.replace(String(UNDER_FIRE_WINDOW), 'N'))).toEqual([]);
});

// *Cambiado a propósito con O-259:* el bot ya no manda el buy mientras ve su propia marca (espera a que abra el puerto), así
// que aquí el frame no la trae y el aviso llega igual: la marca de un disparo que el bot aún no ha visto
test('E20: un buy medido en el puerto que recibe el aviso de bajo fuego queda rechazado con él, no perdido', () => {
  const r = botPve();
  bot = r.bot;
  const me = { id: 'u1', name: 'Bot 01', shipId: 'me', gold: 500, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none', kills: 0, deaths: 0, death: null, xp: 0, stock: { wind: 1, powder: 1, calibrated: 20, light: 20 }, cd: {}, am: 'normal' } as PlayerView;
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 50 })], me });
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.buy)).toHaveLength(1);
  r.socket.fire(S2C.frame, { t: 100.1, n: [{ kind: 'error', text: PORT_UNDER_FIRE_TEXT }] });
  expireNow(bot);
  expect(bot.orders.map((o) => [o.kind, o.outcome, o.reason])).toEqual([['buy', 'rechazada', PORT_UNDER_FIRE_TEXT]]);
  expect(bot.ruleRejections).toEqual({});
});

// AC-280 (d), 1.4, D146: los avisos de los pertrechos salen de las funciones de src/game/pertrechos-texts.ts y el bot los
// reconoce con su inversa, refusalOf (importada, no copiada: la lección de AC-233), con cualquier pertrecho y cualquier número
test('E21: los avisos de los pertrechos se reconocen; el tope de la tienda responde a buy, y los de usePower y selectAmmo a ninguna orden medida', () => {
  for (const id of STOCK_IDS) {
    expect([id, rejectedKinds(stockFullText(id))]).toEqual([id, ['buy']]);
    expect([id, rejectedKinds(noChargesText(id)), knownRejection(noChargesText(id))]).toEqual([id, [], true]);
  }
  expect(rejectedKinds(NOT_AFLOAT_TEXT)).toEqual(['attack', 'repair', 'buy', 'moveTo']);
  for (const p of POWER_IDS) {
    for (const text of [powerActiveText(p), powerCooldownText(p, 1), powerCooldownText(p, 27), powerCooldownText(p, 45)]) {
      expect([text, rejectedKinds(text)]).toEqual([text, []]);
      expect([text, knownRejection(text)]).toEqual([text, true]);
    }
    expect(knownRejection(`${cooldownPrefix(p)}0 s`)).toBe(false); // el número es un entero ≥ 1
  }
  expect(knownRejection(`Aviso: ${powerActiveText('wind')}`)).toBe(false); // anclado: solo el aviso entero
  expect(knownRejection('Un aviso que el servidor no daba')).toBe(false);
});

// *Cambiado a propósito con O-259 (opción A de producto):* al empezar el combate, el bot carga primero la especial y después
// usa los poderes; antes era al revés (los poderes y, sin ellos, la calibrada)
test('E21: atacando, el bot carga la calibrada y usa un poder con cargas y sin enfriamiento, uno cada 5 s; un rechazo de poder no cuenta como desconocido', () => {
  const r = botAttacking();
  bot = r.bot;
  const me = (over: Partial<PlayerView>) => ({ id: 'u1', name: 'Bot 01', shipId: 'me', gold: 0, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none', kills: 0, deaths: 0, death: null, xp: 0, stock: { wind: 1, powder: 1, calibrated: 20, light: 20 }, cd: {}, am: 'normal', ...over }) as PlayerView;
  const stores = () => r.socket.sent.filter(([e]) => e === C2S.usePower || e === C2S.selectAmmo);
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }], me: me({}) });
  decideNow(bot);
  expect(stores()).toEqual([[C2S.selectAmmo, { ammo: 'calibrated' }]]);
  r.socket.fire(S2C.frame, { t: 100.15, me: me({ am: 'calibrated' }) });
  decideNow(bot);
  expect(stores()).toEqual([[C2S.selectAmmo, { ammo: 'calibrated' }], [C2S.usePower, { power: 'powder' }]]);
  decideNow(bot); // como mucho un poder cada 5 s
  expect(stores()).toHaveLength(2);
  (bot as unknown as { nextStoresAt: number }).nextStoresAt = 0;
  r.socket.fire(S2C.frame, { t: 100.2, me: me({ am: 'calibrated', stock: { wind: 1, powder: 0, calibrated: 20, light: 20 }, cd: { powder: 145 } }) });
  decideNow(bot);
  (bot as unknown as { nextStoresAt: number }).nextStoresAt = 0;
  r.socket.fire(S2C.frame, { t: 100.3, me: me({ am: 'calibrated', stock: { wind: 0, powder: 0, calibrated: 20, light: 20 }, cd: { powder: 145, wind: 145 } }) });
  decideNow(bot);
  expect(stores()).toEqual([[C2S.selectAmmo, { ammo: 'calibrated' }], [C2S.usePower, { power: 'powder' }], [C2S.usePower, { power: 'wind' }]]);
  const cooldown = powerCooldownText('powder', 44);
  r.socket.fire(S2C.frame, { t: 100.4, n: [{ kind: 'error', text: cooldown }] });
  expect(bot.ruleRejections).toEqual({ [cooldown]: 1 });
  expect(bot.unknownRejections).toEqual({});
});

// AC-280 (d), O-217 (QA-89): la cadena entera desde el aviso. knownRejection solo es el clasificador; aquí el bot recibe un
// aviso de rechazo que no conoce y lo cuenta con su texto, y el conocido del mismo frame no cuenta
test('E21: un aviso de rechazo que el bot no conoce cuenta 1 vez en unknownRejections, con su texto; uno conocido, no', () => {
  const r = botAttacking();
  bot = r.bot;
  const text = 'Un aviso que el servidor no daba';
  expect(knownRejection(text)).toBe(false);
  const cooldown = powerCooldownText('wind', 12);
  r.socket.fire(S2C.frame, { t: 100.1, n: [{ kind: 'error', text }, { kind: 'error', text: cooldown }] });
  expect(bot.unknownRejections).toEqual({ [text]: 1 });
  expect(bot.ruleRejections).toEqual({ [text]: 1, [cooldown]: 1 });
});

// ---- O-257 (QA-95): la salida del bot ----
// El arnés compara la fila de la BD con el último frame (AC-142), y el barco sigue 10 s en el mundo tras desconectarse
// (AC-96). Desde E20, la zona no protege a quien está bajo fuego: con marca o con objetivo, el estado final aún puede cambiar
// en ese margen. Antes de guardar lastMe, el bot está en la zona, parado, sin objetivo y sin marca (producto, opción a)

const meView = (over: Partial<PlayerView> = {}) =>
  ({ id: 'u1', name: 'Bot 01', shipId: 'me', gold: 146, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none', kills: 0, deaths: 0, death: null, xp: 0, stock: { wind: 1, powder: 1, calibrated: 20, light: 20 }, cd: {}, am: 'normal', ...over }) as PlayerView;

// Sin el usePower rechazado a propósito (O-259, C), para los tests que no van de él: sin cargas de un poder saldría primero
const noForced = (b: Bot) => ((b as unknown as { nextForcedAt: number }).nextForcedAt = Infinity);

// Pasado el segundo seguido listo que pide lastMe
const holdReady = (b: Bot) => {
  const internals = b as unknown as { readySince: number | null };
  if (internals.readySince !== null) internals.readySince -= 1500;
};

function botHoming(own: Partial<ShipSnapshot>, t = 100): { bot: Bot; socket: FakeSocket } {
  const r = botPve();
  r.socket.fire(S2C.frame, { t, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 80, ...own }), ship({ id: 'p2', o: 'u2', x: 0, z: 140 })], me: meView() });
  r.bot.homing = true;
  return r;
}

test('O-257: con objetivo, en la zona y parado, el bot suelta el objetivo (cancelAttack) y no guarda lastMe', () => {
  const r = botHoming({ t: 'p2' });
  bot = r.bot;
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.cancelAttack)).toHaveLength(1);
  (bot as unknown as { readySince: number | null }).readySince = performance.now() - 5000;
  expect(bot.ready).toBe(false);
  expect(bot.lastMe()).toBeNull();
  expect(bot.exitState()).toMatchObject({ target: 'p2', ready: false });
  // Con el objetivo ya suelto, y un segundo seguido así, sí
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: null }] });
  decideNow(bot);
  expect(bot.lastMe()).toBeNull(); // aún no lleva el segundo seguido
  holdReady(bot);
  expect(bot.lastMe()).toEqual(meView());
  expect(bot.exitState()).toMatchObject({ target: null, uf: 0, ready: true, speed: 0, distance: 80 });
});

test('O-257: con la marca de bajo fuego, aunque esté en la zona, parado y sin objetivo, no guarda lastMe hasta que caduca', () => {
  const r = botHoming({ uf: 110 });
  bot = r.bot;
  decideNow(bot);
  (bot as unknown as { readySince: number | null }).readySince = performance.now() - 5000;
  expect(bot.ready).toBe(false);
  expect(bot.lastMe()).toBeNull();
  expect(bot.exitState()).toMatchObject({ uf: 110, target: null, ready: false });
  // Un frame del servidor a los 110,5 s: la marca ya caducó
  r.socket.fire(S2C.frame, { t: 110.5, s: [{ id: 'p2', x: 1 }] });
  decideNow(bot);
  holdReady(bot);
  expect(bot.lastMe()).toEqual(meView());
});

test.each<[string, Partial<ShipSnapshot>]>([
  ['en marcha (velocidad > 0)', { s: 3 }],
  ['fuera del puerto (a 95 m: el borde de la zona menos 15 m)', { z: 95 }],
  ['hundiéndose', { st: 'sinking' }]
])('O-257: %s, no guarda lastMe', (_, own) => {
  const r = botHoming(own);
  bot = r.bot;
  decideNow(bot);
  (bot as unknown as { readySince: number | null }).readySince = performance.now() - 5000;
  expect(bot.lastMe()).toBeNull();
});

// ---- O-259 (QA-95): el bot usa los pertrechos como en la 1.4 ----

test('O-259: un usePower en enfriamiento a propósito, como mucho 1 por minuto, y su rechazo de D146 se reconoce y se cuenta', () => {
  const r = botAttacking();
  bot = r.bot;
  // La Pólvora se activó a los 75 s: activa hasta los 90 y en enfriamiento hasta los 120. Sin cargas de nada
  const none = { wind: 0, powder: 0, calibrated: 0, light: 0 };
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }], me: meView({ gold: 0, stock: none, cd: { powder: 120 } }) });
  const powers = () => r.socket.sent.filter(([e]) => e === C2S.usePower);
  decideNow(bot);
  expect(powers()).toEqual([[C2S.usePower, { power: 'powder' }]]);
  (bot as unknown as { nextStoresAt: number }).nextStoresAt = 0;
  decideNow(bot);
  expect(powers()).toHaveLength(1); // el siguiente, pasado un minuto
  (bot as unknown as { nextForcedAt: number }).nextForcedAt = 0;
  decideNow(bot);
  expect(powers()).toHaveLength(2);
  expect(bot.storesSent.map((s) => [s.kind, s.id, s.forced])).toEqual([
    ['usePower', 'powder', true],
    ['usePower', 'powder', true]
  ]);
  // El rechazo llega como aviso: es de D146, se reconoce y se cuenta; «Tu barco no está a flote» no es de los pertrechos
  r.socket.fire(S2C.frame, { t: 100.2, n: [{ kind: 'error', text: powerCooldownText('powder', 20) }, { kind: 'error', text: NOT_AFLOAT_TEXT }] });
  expect(bot.storesRefusals.map((x) => x.key)).toEqual(['power-cooldown']);
  expect(bot.unknownRejections).toEqual({});
});

test('O-259: mientras el poder está activo o le quedan menos de 2 s de enfriamiento, no fuerza el rechazo', () => {
  const r = botAttacking();
  bot = r.bot;
  const none = { wind: 0, powder: 0, calibrated: 0, light: 0 };
  for (const cd of [{ powder: 140 }, { powder: 101 }]) {
    r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }], me: meView({ gold: 0, stock: none, cd }) });
    (bot as unknown as { nextStoresAt: number }).nextStoresAt = 0;
    decideNow(bot);
  }
  expect(r.socket.sent.filter(([e]) => e === C2S.usePower)).toEqual([]);
});

test('O-259: sin calibrada y con la ligera, carga la ligera', () => {
  const r = botAttacking();
  bot = r.bot;
  noForced(bot);
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }], me: meView({ gold: 0, stock: { wind: 0, powder: 0, calibrated: 0, light: 20 } }) });
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.selectAmmo)).toEqual([[C2S.selectAmmo, { ammo: 'light' }]]);
  expect(bot.storesSent.map((s) => [s.kind, s.id])).toEqual([['selectAmmo', 'light']]);
});

test('O-259: en el puerto y sin cargas de un poder, compra un lote de lo que gastó con el oro que tenga; la compra se mide y cuenta', () => {
  const r = botPve();
  bot = r.bot;
  noForced(bot);
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 70 })], me: meView({ gold: 150, stock: { wind: 1, powder: 0, calibrated: 20, light: 20 } }) });
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.buy)).toEqual([[C2S.buy, { itemId: 'power:powder' }]]);
  r.socket.fire(S2C.frame, { t: 100.1, me: meView({ gold: 50, stock: { wind: 1, powder: 1, calibrated: 20, light: 20 } }) });
  expect(bot.orders.map((o) => [o.kind, o.outcome])).toEqual([['buy', 'respondida']]);
  expect(bot.purchasesAt).toHaveLength(1);
  expect(bot.storesSent.map((s) => [s.kind, s.id])).toEqual([['buy', 'powder']]);
});

test.each([150, 500])('E20 con O-259: en el puerto bajo fuego (puerto cerrado) y %i de oro, no manda el buy hasta que caduca la marca', (gold) => {
  const r = botPve();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 70, uf: 108 })], me: meView({ gold, stock: { wind: 1, powder: 0, calibrated: 20, light: 20 } }) });
  decideNow(bot);
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.buy)).toEqual([]);
  r.socket.fire(S2C.frame, { t: 108.5, s: [{ id: 'me', h: 0.1 }] }); // a los 108,5 s del servidor, la marca ya caducó
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.buy)).toEqual([[C2S.buy, { itemId: 'power:powder' }]]);
});

test('O-259: el usePower a propósito sale también reparando', () => {
  const r = botPve();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300, r: true, hp: 50 })], me: meView({ gold: 0, stock: { wind: 0, powder: 0, calibrated: 0, light: 0 }, cd: { wind: 115 } }) });
  decideNow(bot);
  expect(r.socket.sent.filter(([e]) => e === C2S.usePower)).toEqual([[C2S.usePower, { power: 'wind' }]]);
});

test('O-259: fuera del puerto y sin cargas de Pólvora, va a comprar si le sobra oro para los 2 lotes (≥ 200), y antes el lote que una mejora', () => {
  const r = botPve();
  bot = r.bot;
  const buying = () => (bot as unknown as { buying: { itemId: string } | null }).buying?.itemId ?? null;
  const spent = { wind: 1, powder: 0, calibrated: 20, light: 20 };
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300 })], me: meView({ gold: 150, stock: spent }) });
  decideNow(bot);
  expect(buying()).toBeNull(); // con 150 no va al puerto
  r.socket.fire(S2C.frame, { t: 100.1, me: meView({ gold: 200, stock: spent }) });
  decideNow(bot);
  expect(buying()).toBe('power:powder');
  // Con cargas de los 2 poderes y sin la calibrada, solo va con ≥ 300 (como antes de O-259), y entonces a por el lote
  (bot as unknown as { buying: null }).buying = null;
  const ammo = { wind: 1, powder: 1, calibrated: 0, light: 20 };
  r.socket.fire(S2C.frame, { t: 100.2, me: meView({ gold: 250, stock: ammo }) });
  decideNow(bot);
  expect(buying()).toBeNull();
  r.socket.fire(S2C.frame, { t: 100.3, me: meView({ gold: 400, stock: ammo }) });
  decideNow(bot);
  expect(buying()).toBe('ammo:calibrated');
});

// O-259, opción A de producto: la especial, al empezar cada combate; la rasa, al acabarlo. Sin oro: reparte las andanadas
// especiales entre más combates y ejercita `am` en el servidor. *Cambiado a propósito con el #151 (H2):* como mucho 1
// selectAmmo cada 10 s, también la rasa al acabar (antes, el frame con el cambio de am dejaba mandar el siguiente en seguida)
test('O-259 (A): al acabar el combate vuelve a la rasa, y en el siguiente vuelve a cargar la especial; como mucho 1 selectAmmo cada 10 s', () => {
  const r = botAttacking();
  bot = r.bot;
  noForced(bot);
  const ammo = () => r.socket.sent.filter(([e]) => e === C2S.selectAmmo).map(([, p]) => (p as { ammo: string }).ammo);
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }], me: meView({ gold: 0, stock: { wind: 0, powder: 0, calibrated: 3, light: 20 }, cd: { wind: 10, powder: 10 } }) });
  decideNow(bot);
  decideNow(bot); // el frame con am aún no llegó: no la repite
  expect(ammo()).toEqual(['calibrated']);
  r.socket.fire(S2C.frame, { t: 100.2, me: meView({ gold: 0, stock: { wind: 0, powder: 0, calibrated: 3, light: 20 }, cd: { wind: 10, powder: 10 }, am: 'calibrated' }) });
  r.socket.fire(S2C.frame, { t: 100.3, s: [{ id: 'me', t: null }, { id: 'p2', st: 'sinking' }] }); // el objetivo se hunde
  decideNow(bot);
  expect(ammo()).toEqual(['calibrated']); // aún no han pasado 10 s, aunque el frame ya trajo el cambio de am
  (bot as unknown as { nextAmmoAt: number }).nextAmmoAt = 0; // pasados los 10 s
  decideNow(bot);
  expect(ammo()).toEqual(['calibrated', 'normal']);
  r.socket.fire(S2C.frame, { t: 100.4, me: meView({ gold: 0, stock: { wind: 0, powder: 0, calibrated: 0, light: 20 }, cd: { wind: 10, powder: 10 } }) });
  (bot as unknown as { nextAmmoAt: number }).nextAmmoAt = 0;
  r.socket.fire(S2C.frame, { t: 100.5, s: [{ id: 'me', t: 'n1' }] }); // otro combate, ya sin calibrada
  decideNow(bot);
  expect(ammo()).toEqual(['calibrated', 'normal', 'light']);
  expect(bot.storesSent.map((x) => [x.kind, x.id, x.forced])).toEqual([
    ['selectAmmo', 'calibrated', false],
    ['selectAmmo', 'normal', false],
    ['selectAmmo', 'light', false]
  ]);
});

// O-259, opción C de producto: sin ningún poder en enfriamiento (ni activo), el usePower a propósito va a uno sin cargas
test('O-259 (C): sin ningún poder en enfriamiento, el usePower a propósito va a uno sin cargas («Sin cargas de…», D146); con uno en marcha, espera', () => {
  const r = botAttacking();
  bot = r.bot;
  const powers = () => r.socket.sent.filter(([e]) => e === C2S.usePower);
  const stock = { wind: 1, powder: 0, calibrated: 0, light: 0 };
  // El Viento está activo (hasta los 110 s): hay un poder en marcha y la Pólvora sin cargas no se fuerza
  r.socket.fire(S2C.frame, { t: 100.1, s: [{ id: 'me', t: 'p2' }], me: meView({ gold: 0, stock, cd: { wind: 140 } }) });
  decideNow(bot);
  expect(powers()).toEqual([]);
  // Ya sin nada en marcha: la Pólvora, sin cargas
  r.socket.fire(S2C.frame, { t: 141, me: meView({ gold: 0, stock, cd: { wind: 140 } }) });
  (bot as unknown as { nextStoresAt: number }).nextStoresAt = 0;
  decideNow(bot);
  expect(powers()).toEqual([[C2S.usePower, { power: 'powder' }]]);
  expect(bot.storesSent.map((x) => [x.kind, x.id, x.forced])).toEqual([['usePower', 'powder', true]]);
  r.socket.fire(S2C.frame, { t: 141.1, n: [{ kind: 'error', text: noChargesText('powder') }] });
  expect(bot.storesRefusals.map((x) => x.key)).toEqual(['no-charges']);
  expect(bot.unknownRejections).toEqual({});
});

test('O-259: cuenta sus andanadas especiales (am en el evento volley), y no las de otro barco', () => {
  const r = botAttacking();
  bot = r.bot;
  const volley = (shipId: string, am?: 'c' | 'l') => ({ type: 'volley', shipId, targetId: 'x', from: { x: 0, z: 0 }, to: { x: 0, z: 1 }, duration: 1, hits: 1, cannons: 4, ...(am ? { am } : {}) });
  r.socket.fire(S2C.frame, { t: 100.1, e: [volley('me', 'c'), volley('me'), volley('p2', 'l'), volley('me', 'l')] });
  expect(bot.volleysAt).toHaveLength(3);
  expect(bot.specialVolleysAt).toHaveLength(2);
});

// ---- O-265 (QA-97): el de PvE que repara bajo fuego ----
// Producto (adenda de QA-97, §2): si repara con un atacante (vivo, que lo tiene como objetivo y al que puede atacar ya) y en
// los últimos 10 s de reparación la vida subió menos de 10 puntos de la máxima, deja de reparar y ataca a ese atacante (al
// más cercano). Y no vuelve a reparar mientras dure ese combate: hasta que uno de los dos se hunda, el atacante deje de
// tenerlo como objetivo o se separen a más de 200 m. El reloj del bot (performance.now de perf_hooks) va a mano
describe('O-265: el de PvE que repara bajo fuego responde a su atacante', () => {
  let clock = 0;
  let spy: jest.SpyInstance | null = null;
  beforeEach(() => {
    clock = 5_000_000;
    spy = jest.spyOn(performance, 'now').mockImplementation(() => clock);
  });
  afterEach(() => spy?.mockRestore());

  const pirate = (o: Partial<ShipSnapshot> = {}) => ship({ id: 'n1', k: 'pirate', o: null, x: 0, z: 340, t: 'me', ...o });
  const attacks = (s: FakeSocket) => s.sent.filter(([e]) => e === C2S.attack);
  const repairs = (s: FakeSocket) => s.sent.filter(([e]) => e === C2S.repair);

  // Al 30 % y a 300 m del puerto, con el atacante dado: manda el repair y el frame siguiente lo refleja (r). Da la hora del
  // reflejo, desde la que cuentan los 10 s
  function repairing(attacker: ShipSnapshot = pirate()): { socket: FakeSocket; t0: number } {
    const r = botPve();
    bot = r.bot;
    r.socket.fire(S2C.frame, { t: clock / 1000, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300, hp: 30 }), attacker] });
    decideNow(bot);
    expect(repairs(r.socket)).toHaveLength(1);
    clock += 100;
    r.socket.fire(S2C.frame, { t: clock / 1000, s: [{ id: 'me', r: true }] });
    return { socket: r.socket, t0: clock };
  }

  // Una decisión cada 250 ms hasta `until`; hpAt da la vida en cada momento (un frame cuando cambia). Un attack enviado se
  // refleja en el frame siguiente, como en el servidor (deja de reparar y fija el objetivo). Da la hora del primer attack
  function run(s: FakeSocket, until: number, hpAt?: (t: number) => number): number | null {
    let first: number | null = null;
    let lastHp: number | undefined;
    while (clock < until) {
      clock += 250;
      if (hpAt && hpAt(clock) !== lastHp) {
        lastHp = hpAt(clock);
        s.fire(S2C.frame, { t: clock / 1000, s: [{ id: 'me', hp: lastHp }] });
      }
      const before = attacks(s).length;
      decideNow(bot!);
      const sent = attacks(s).slice(before);
      if (sent.length) {
        first ??= clock;
        s.fire(S2C.frame, { t: (clock + 50) / 1000, s: [{ id: 'me', r: false, t: (sent[0][1] as { targetId: string }).targetId }] });
      }
    }
    return first;
  }

  test('(a) con un pirata que lo tiene como objetivo y la vida quieta, envía attack a ese pirata a los 10 s del repair reflejado (≤ 10,25 s)', () => {
    const { socket, t0 } = repairing();
    const at = run(socket, t0 + 12_000);
    expect(attacks(socket)).toEqual([[C2S.attack, { targetId: 'n1' }]]);
    expect(at! - t0).toBeGreaterThanOrEqual(10_000);
    expect(at! - t0).toBeLessThanOrEqual(10_250);
  });

  test('(b) con la vida subiendo ≥ 10 puntos en 10 s sigue reparando; cuando se queda quieta, envía attack en ≤ 10,25 s desde ese momento', () => {
    const { socket, t0 } = repairing();
    const still = t0 + 15_000; // +1,2 puntos por segundo (12 en cada 10 s) durante 15 s: del 30 al 48 %; después, quieta
    const hp = (t: number) => 30 + Math.floor(((Math.min(t, still) - t0) / 1000) * 1.2);
    expect(run(socket, still, hp)).toBeNull();
    expect(repairs(socket)).toHaveLength(1);
    const at = run(socket, still + 12_000, hp);
    expect(attacks(socket)).toEqual([[C2S.attack, { targetId: 'n1' }]]);
    expect(at! - still).toBeLessThanOrEqual(10_250);
  });

  test('(c) tras ese attack, con el pirata aún atacándole y la vida por debajo del 40 %, no envía repair en los 10 s siguientes', () => {
    const { socket, t0 } = repairing();
    expect(run(socket, t0 + 10_500)).not.toBeNull();
    run(socket, clock + 10_000); // al 30 %, con el pirata a 40 m y aún con él de objetivo
    expect(repairs(socket)).toHaveLength(1); // solo el primero
  });

  test('(d) con el atacante protegido por la zona segura (un jugador dentro, sin marca), no envía attack', () => {
    const { socket, t0 } = repairing(ship({ id: 'p2', o: 'u2', x: 0, z: 100, t: 'me' }));
    run(socket, t0 + 15_000);
    expect(attacks(socket)).toEqual([]);
  });

  test('el combate acaba si el atacante deja de tenerlo como objetivo, se separan a más de 200 m o uno se hunde: entonces vuelve a reparar', () => {
    for (const end of [{ t: null }, { z: 520 }, { st: 'sinking' as const }]) {
      const { socket, t0 } = repairing();
      expect(run(socket, t0 + 10_500)).not.toBeNull();
      run(socket, clock + 1000);
      expect(repairs(socket)).toHaveLength(1);
      socket.fire(S2C.frame, { t: clock / 1000, s: [{ id: 'n1', ...end }, { id: 'me', t: null }] });
      run(socket, clock + 1000);
      expect([end, repairs(socket).length]).toEqual([end, 2]);
      bot!.stop();
    }
  });
});

// O-265, criterio 3: los huecos de ≥ 90 s sin órdenes medidas que empiezan con un repair (lo que mide huecos.py de QA-97)
test('O-265: los huecos de ≥ 90 s que empiezan con un repair, hasta la orden medida siguiente o el final de la ventana', () => {
  const orders = [
    { kind: 'attack' as const, at: 1_000 },
    { kind: 'repair' as const, at: 10_000 },
    { kind: 'respawn' as const, at: 189_000 }, // 179 s tras el repair: el de QA-97
    { kind: 'repair' as const, at: 200_000 },
    { kind: 'moveTo' as const, at: 289_000 }, // 89 s: no llega
    { kind: 'moveTo' as const, at: 300_000 },
    { kind: 'repair' as const, at: 520_000 } // sin otra orden: hasta el final (610 s), 90 s justos
  ];
  expect(REPAIR_GAP_MS).toBe(90_000);
  expect(repairGaps(orders, 0, 610_000)).toEqual([
    { at: 10_000, ms: 179_000, next: 'respawn' },
    { at: 520_000, ms: 90_000, next: 'fin' }
  ]);
  expect(repairGaps(orders, 15_000, 610_000)).toEqual([{ at: 520_000, ms: 90_000, next: 'fin' }]); // el repair de antes de la ventana no cuenta
});

// O-303 retirado (#151; producto, 2026-12-05): el de PvE ya no va al puerto a por 1 lote de Viento con 100 de oro. Con 0
// cargas de Viento va, como el de PvP, con los 200 de los 2 lotes (RESTOCK_FROM_GOLD): la medida contradijo la premisa de
// O-303 (BACKLOG, «La oficial del #151»). *Invertido a propósito:* antes, de 100 a 199 iba a por el Viento
describe('O-303 retirado: el de PvE repone el Viento con los 200 de los 2 lotes, no con 100', () => {
  const buying = () => (bot as unknown as { buying: { itemId: string } | null }).buying?.itemId ?? null;
  const noWind = { wind: 0, powder: 1, calibrated: 20, light: 20 };

  test.each<[number, string | null]>([
    [99, null],
    [100, null],
    [150, null],
    [199, null],
    [200, 'power:wind']
  ])('fuera del puerto, con 0 cargas de Viento y %i de oro: %s', (gold, want) => {
    const r = botPve();
    bot = r.bot;
    noForced(bot);
    r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300 })], me: meView({ gold, stock: noWind }) });
    decideNow(bot);
    expect(buying()).toBe(want);
  });

  test('ya en el puerto compra el lote de Viento con el oro que tenga (O-259), y la compra cuenta como compra de Viento', () => {
    const r = botPve();
    bot = r.bot;
    noForced(bot);
    r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 70 })], me: meView({ gold: 120, stock: noWind }) });
    decideNow(bot);
    expect(r.socket.sent.filter(([e]) => e === C2S.buy)).toEqual([[C2S.buy, { itemId: 'power:wind' }]]);
    r.socket.fire(S2C.frame, { t: 100.1, me: meView({ gold: 20, stock: { ...noWind, wind: 1 } }) });
    expect(bot.windPurchasesAt).toHaveLength(1);
  });

  test('el de PvP, con 0 cargas de Viento y 150 de oro, tampoco va', () => {
    const socket = new FakeSocket();
    (io as unknown as jest.Mock).mockReturnValue(socket);
    bot = new Bot({ index: 11, url: 'http://localhost:1', name: 'Bot 11', userId: 'u1', auth: {}, role: 'pvp', seed: 1, t0: 0 });
    bot.start();
    socket.fire(S2C.welcome, WELCOME);
    noForced(bot);
    socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300 })], me: meView({ gold: 150, stock: noWind }) });
    decideNow(bot);
    expect(buying()).toBeNull();
  });
});

// Producto (oficial del #137, 2026-11-30): el de PvE usa también el Viento al navegar sin objetivo atacado a más de 150 m de
// su destino (un objetivo o el puerto), si tiene cargas y no está en enfriamiento. Ningún usePower sin cargas o en
// enfriamiento, aparte del forzado
describe('el de PvE usa el Viento al navegar a más de 150 m de su destino', () => {
  const me = (over: Partial<PlayerView> = {}) =>
    ({ id: 'u1', name: 'Bot 01', shipId: 'me', gold: 0, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none', kills: 0, deaths: 0, death: null, xp: 0, stock: { wind: 1, powder: 1, calibrated: 20, light: 20 }, cd: {}, am: 'normal', ...over }) as PlayerView;
  const winds = (s: FakeSocket) => s.sent.filter(([e, p]) => e === C2S.usePower && (p as { power: string }).power === 'wind');
  // Un bot de PvE a 400 m del puerto, sin objetivo atacado, con un pirata a `away` m (el más cercano: su destino)
  function sailing(away: number, over: Partial<PlayerView> = {}, own: Partial<ShipSnapshot> = {}): FakeSocket {
    const r = botPve();
    bot = r.bot;
    noForced(bot);
    (bot as unknown as { nextStopAt: number }).nextStopAt = Infinity;
    r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 400, ...own }), ship({ id: 'n1', k: 'pirate', o: null, x: 0, z: 400 + away })], me: me(over) });
    return r.socket;
  }

  test('a 300 m de su objetivo, con 1 carga y fuera de enfriamiento, lo envía en la 1.ª decisión (y cuenta como uso fuera de combate)', () => {
    const s = sailing(300);
    decideNow(bot!);
    expect(winds(s)).toEqual([[C2S.usePower, { power: 'wind' }]]);
    expect(bot!.storesSent.filter((x) => x.kind === 'usePower')).toEqual([expect.objectContaining({ id: 'wind', forced: false, combat: false })]);
    decideNow(bot!); // un poder cada 5 s, como en combate: no lo repite antes de que llegue su enfriamiento
    expect(winds(s)).toHaveLength(1);
    expect(s.lastMoveTo()).toBeDefined(); // y en la decisión siguiente navega
  });

  test('a 100 m de su objetivo no lo envía', () => {
    const s = sailing(100);
    decideNow(bot!);
    expect(winds(s)).toEqual([]);
  });

  test('con 0 cargas o en enfriamiento, tampoco (ningún usePower sin cargas o en enfriamiento)', () => {
    for (const over of [{ stock: { wind: 0, powder: 1, calibrated: 20, light: 20 } }, { cd: { wind: 145 } }]) {
      const s = sailing(300, over);
      decideNow(bot!);
      expect([over, s.sent.filter(([e]) => e === C2S.usePower)]).toEqual([over, []]);
      bot!.stop();
    }
  });

  test('también hacia el puerto (a 400 m), a comprar con ≥ 300 de oro, aunque tenga un pirata a 50 m', () => {
    const s = sailing(50, { gold: 400 });
    decideNow(bot!);
    expect(winds(s)).toEqual([[C2S.usePower, { power: 'wind' }]]);
  });

  test('atacando (en combate) no es el Viento de navegar: los poderes los da useStores, que cuenta como uso en combate', () => {
    const s = sailing(300, {}, { t: 'n1' });
    decideNow(bot!);
    expect(bot!.storesSent.filter((x) => x.kind === 'usePower' && x.combat === false)).toEqual([]);
    expect(s.sent.some(([e]) => e === C2S.selectAmmo)).toBe(true); // la especial al empezar el combate (opción A)
  });

  // O-300 (QA-105): hacia un objetivo atacable el ataque va antes; hacia el puerto, el umbral de 150 m es el que decide
  test('O-300: hacia el puerto a 130 m (fuera del puerto, por debajo de 150 m) no lo envía, y navega', () => {
    const s = sailing(500, { gold: 400 }, { z: 130 });
    decideNow(bot!);
    expect(winds(s)).toEqual([]);
    expect(s.lastMoveTo()).toBeDefined();
  });

  test('O-303: sin cargas, cuenta el intento de Viento al navegar, como mucho 1 cada 5 s, sin enviar nada', () => {
    const s = sailing(300, { stock: { wind: 0, powder: 1, calibrated: 20, light: 20 } });
    decideNow(bot!);
    decideNow(bot!);
    expect(winds(s)).toEqual([]);
    expect(bot!.windWithoutChargesAt).toHaveLength(1);
    (bot as unknown as { nextWindMissAt: number }).nextWindMissAt = 0; // pasados los 5 s
    decideNow(bot!);
    expect(bot!.windWithoutChargesAt).toHaveLength(2);
  });

  test('el de PvP no lo usa al navegar', () => {
    const socket = new FakeSocket();
    (io as unknown as jest.Mock).mockReturnValue(socket);
    bot = new Bot({ index: 11, url: 'http://localhost:1', name: 'Bot 11', userId: 'u1', auth: {}, role: 'pvp', seed: 1, t0: 0 });
    bot.start();
    socket.fire(S2C.welcome, WELCOME);
    noForced(bot);
    (bot as unknown as { nextStopAt: number }).nextStopAt = Infinity;
    socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 200 }), ship({ id: 'p2', o: 'u2', x: 0, z: 500 })], me: me() });
    decideNow(bot);
    expect(winds(socket)).toEqual([]);
  });
});

// ---- #151 (producto, 2026-12-05; BACKLOG, «La oficial del #151») ----
// Diagnóstico (qa-artifacts/o151/diagnostico.md): en 6 corridas, 0 de 120 bots compraron munición, y el grupo que empieza en
// PvP gastaba de 2,5 a 9,5 andanadas especiales por cada especial cargada. Salen H1 y H2, y se aplican los 2 cambios

// H1: spentLot miraba antes los poderes, que con 1 carga se gastan en cada combate, y la munición no llegaba nunca. Sin
// calibrada ni ligera y con ≥ 300 de oro, la siguiente compra es un lote de la última especial que gastó, antes que los
// poderes: la regla de O-259, «compra en el puerto un lote de lo que gastó»
describe('#151 (H1): sin calibrada ni ligera y con ≥ 300 de oro, compra antes un lote de la última especial que gastó', () => {
  const buying = () => (bot as unknown as { buying: { itemId: string } | null }).buying?.itemId ?? null;
  const empty = { wind: 1, powder: 0, calibrated: 0, light: 0 }; // la Pólvora gastada y las 2 especiales a 0

  // Un bot de PvE a `z` m del puerto, sin objetivo, que en el frame anterior aún tenía 1 andanada de `last`
  function outOfAmmo(gold: number, last: 'calibrated' | 'light' = 'light', z = 300): FakeSocket {
    const r = botPve();
    bot = r.bot;
    noForced(bot);
    (bot as unknown as { nextStopAt: number }).nextStopAt = Infinity;
    r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z })], me: meView({ gold, stock: { ...empty, [last]: 1 } }) });
    r.socket.fire(S2C.frame, { t: 100.1, me: meView({ gold, stock: empty }) });
    return r.socket;
  }

  test('con 300 de oro, sin objetivo y con un poder gastado, va al puerto a por un lote de la ligera, la última que gastó', () => {
    outOfAmmo(300);
    decideNow(bot!);
    expect(buying()).toBe('ammo:light');
  });

  test('si la última que gastó fue la calibrada, a por la calibrada', () => {
    outOfAmmo(500, 'calibrated');
    decideNow(bot!);
    expect(buying()).toBe('ammo:calibrated');
  });

  test('con 299 de oro no va a por ella: va a por la Pólvora, con los 200 de los 2 lotes', () => {
    outOfAmmo(299);
    decideNow(bot!);
    expect(buying()).toBe('power:powder');
  });

  test('con especiales en stock sigue el orden de hoy: antes la Pólvora gastada', () => {
    const r = botPve();
    bot = r.bot;
    noForced(bot);
    r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300 })], me: meView({ gold: 300, stock: { ...empty, light: 20 } }) });
    decideNow(bot);
    expect(buying()).toBe('power:powder');
  });

  test('ya en el puerto manda el buy del lote, y la compra se mide y cuenta como compra de munición', () => {
    const s = outOfAmmo(300, 'light', 70);
    decideNow(bot!);
    expect(s.sent.filter(([e]) => e === C2S.buy)).toEqual([[C2S.buy, { itemId: 'ammo:light' }]]);
    s.fire(S2C.frame, { t: 100.2, me: meView({ gold: 0, stock: { ...empty, light: 20 } }) });
    expect(bot!.orders.map((o) => [o.kind, o.outcome])).toEqual([['buy', 'respondida']]);
    expect(bot!.ammoPurchasesAt).toHaveLength(1);
  });
});

// H2: la munición según la distancia (autorizada en O-259 y por la letra del #151). La ligera, con el blanco entre el alcance
// de sus cañones y 15 m más (GDD §7b); la calibrada, dentro del alcance. Como mucho 1 selectAmmo cada 10 s por bot. Con el
// balandro y los cañones de nivel 1, el alcance es 60 m y la ligera llega a 75
describe('#151 (H2): en combate, la munición según la distancia, como mucho 1 selectAmmo cada 10 s', () => {
  let clock = 0;
  let spy: jest.SpyInstance | null = null;
  beforeEach(() => {
    clock = 5_000_000;
    spy = jest.spyOn(performance, 'now').mockImplementation(() => clock);
  });
  afterEach(() => spy?.mockRestore());

  const ammo = (s: FakeSocket) => s.sent.filter(([e]) => e === C2S.selectAmmo).map(([, p]) => (p as { ammo: string }).ammo);
  const stock = { wind: 0, powder: 0, calibrated: 20, light: 20 };
  // Un bot de PvP a 200 m del puerto atacando a p2, a `d` m de él, con `am` cargada (el frame la trae)
  function fighting(d: number, am: PlayerView['am'] = 'calibrated'): FakeSocket {
    const socket = new FakeSocket();
    (io as unknown as jest.Mock).mockReturnValue(socket);
    bot = new Bot({ index: 1, url: 'http://localhost:1', name: 'Bot 01', userId: 'u1', auth: {}, role: 'pvp', seed: 1, t0: 0 });
    bot.start();
    socket.fire(S2C.welcome, WELCOME);
    noForced(bot);
    socket.fire(S2C.frame, { t: clock / 1000, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 200, t: 'p2' }), ship({ id: 'p2', o: 'u2', x: 0, z: 200 + d })], me: meView({ gold: 0, stock, cd: { wind: 1, powder: 1 }, am }) });
    return socket;
  }
  const at = (s: FakeSocket, d: number, am?: PlayerView['am']) => s.fire(S2C.frame, { t: clock / 1000, s: [{ id: 'p2', z: 200 + d }], ...(am ? { me: meView({ gold: 0, stock, cd: { wind: 1, powder: 1 }, am }) } : {}) });

  test('con la calibrada cargada, ligera en stock y el blanco a su alcance + 5 m (65 m), carga la ligera; dentro del alcance vuelve a la calibrada, pasados 10 s', () => {
    const s = fighting(65);
    decideNow(bot!);
    expect(ammo(s)).toEqual(['light']);
    expect(bot!.storesSent.map((x) => [x.kind, x.id, x.forced])).toEqual([['selectAmmo', 'light', false]]);
    clock += 100;
    at(s, 50, 'light'); // el frame trae la ligera, y el blanco ya está dentro del alcance
    decideNow(bot!);
    expect(ammo(s)).toEqual(['light']); // aún no han pasado 10 s
    clock += 9_850; // 9,95 s desde el selectAmmo
    decideNow(bot!);
    expect(ammo(s)).toEqual(['light']);
    clock += 50; // 10 s
    decideNow(bot!);
    expect(ammo(s)).toEqual(['light', 'calibrated']);
  });

  test('más allá de la ligera (a 80 m) no cambia la calibrada; dentro del alcance, con la ligera cargada y sin calibrada, sigue con la ligera', () => {
    const s = fighting(80);
    decideNow(bot!);
    expect(ammo(s)).toEqual([]);
    const t = fighting(40, 'light');
    t.fire(S2C.frame, { t: clock / 1000, me: meView({ gold: 0, stock: { ...stock, calibrated: 0 }, cd: { wind: 1, powder: 1 }, am: 'light' }) });
    decideNow(bot!);
    expect(ammo(t)).toEqual([]);
  });

  test('nunca envía 2 en menos de 10 s, aunque el blanco entre y salga del alcance en cada frame durante 60 s', () => {
    const s = fighting(65);
    const sentAt: number[] = [];
    for (let i = 0; i < 240; i++) {
      const before = ammo(s).length;
      decideNow(bot!);
      if (ammo(s).length > before) sentAt.push(clock);
      clock += 250;
      // El frame siguiente refleja el último selectAmmo, y el blanco pasa de 65 a 50 m y vuelve
      at(s, i % 2 ? 65 : 50, (ammo(s).at(-1) as PlayerView['am'] | undefined) ?? 'calibrated');
    }
    const gaps = sentAt.slice(1).map((t, k) => t - sentAt[k]);
    expect(sentAt.length).toBeGreaterThanOrEqual(5);
    expect(gaps.filter((g) => g < 10_000)).toEqual([]);
  });
});

// #151 (producto, 2026-12-06): el informe da el oro ganado por mitad (las subidas de oro entre frames; una compra lo baja y no
// cuenta), y run.ts comprueba la fila inicial en el primer frame de cada bot (firstMe)
test('#151: guarda la vista privada de su primer frame y cada subida de oro, sin contar las bajadas', () => {
  const r = botPve();
  bot = r.bot;
  r.socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 300 })], me: meView({ gold: 100, stock: { wind: 1, powder: 1, calibrated: 100, light: 100 } }) });
  r.socket.fire(S2C.frame, { t: 100.1, me: meView({ gold: 205, stock: { wind: 1, powder: 1, calibrated: 99, light: 100 } }) });
  r.socket.fire(S2C.frame, { t: 100.2, me: meView({ gold: 105, stock: { wind: 1, powder: 2, calibrated: 99, light: 100 } }) }); // una compra
  r.socket.fire(S2C.frame, { t: 100.3, me: meView({ gold: 315, stock: { wind: 1, powder: 2, calibrated: 99, light: 100 } }) });
  expect(bot.firstMe?.stock).toEqual({ wind: 1, powder: 1, calibrated: 100, light: 100 });
  expect(bot.firstMe?.gold).toBe(100);
  expect(bot.goldEarned.map((g) => g.gold)).toEqual([105, 210]);
});

// AC-306 (f): el de PvE ataca al Galeón y la orden se cruza con su huida (el servidor la acepta y en el tick siguiente el Galeón
// sale del mundo): anulada, no perdida. Y los tramos con él a flote que ve en sus frames
test('una orden de ataque que se cruza con la huida del Galeón del tesoro queda anulada, y el bot anota cuándo estuvo a flote', () => {
  const socket = new FakeSocket();
  (io as unknown as jest.Mock).mockReturnValue(socket);
  bot = new Bot({ index: 1, url: 'http://localhost:1', name: 'Bot 01', userId: 'u1', auth: {}, role: 'pve', seed: 1, t0: 0 });
  bot.start();
  socket.fire(S2C.welcome, WELCOME);
  const galleon = ship({ id: 'g1', k: 'merchant', c: 'galleon', x: 0, z: 250 });
  socket.fire(S2C.frame, { t: 100, full: true, s: [ship({ id: 'me', o: 'u1', x: 0, z: 200 }), galleon] });
  decideNow(bot);
  expect(socket.sent.filter(([e]) => e === C2S.attack)).toEqual([[C2S.attack, { targetId: 'g1' }]]);
  socket.fire(S2C.frame, { t: 101, r: ['g1'], e: [{ type: 'galleonGone', shipId: 'g1' }] });
  expireNow(bot);
  expect(bot.orders).toEqual([expect.objectContaining({ kind: 'attack', outcome: 'anulada', reason: 'el objetivo salió del mundo o del área de interés' })]);
  // El siguiente, a flote en 2 frames y hundiéndose en el 3.º
  socket.fire(S2C.frame, { t: 102, s: [{ ...galleon, id: 'g2' }] });
  socket.fire(S2C.frame, { t: 103, s: [{ id: 'g2', x: 5 }] });
  const { to } = bot.galleons[1];
  socket.fire(S2C.frame, { t: 104, s: [{ id: 'g2', st: 'sinking' }] });
  expect(bot.galleons.map((g) => g.id)).toEqual(['g1', 'g2']);
  expect(bot.galleons[1].to).toBe(to);
  expect(to).toBeGreaterThanOrEqual(bot.galleons[1].from);
});
