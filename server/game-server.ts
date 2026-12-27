// Servidor de juego autoritativo sobre Socket.IO (GDD §13): valida intenciones, simula a 20 Hz y envía a cada
// cliente solo lo que cambió dentro de su área de interés, a 10 Hz y en un único mensaje por envío.
import type { Server, Socket } from 'socket.io';
import {
  CAPTAIN_CLASS,
  GALLEON_CLASS,
  INTENT_BURST,
  INTENT_RATE_PER_SECOND,
  INTEREST_RADIUS,
  MAP_HALF_SIZE,
  MapDef,
  MAX_PLAYERS,
  SNAPSHOT_RATE,
  TICK_RATE
} from '../src/game/constants';
import {
  C2S,
  S2C,
  parseAttack,
  parseBuy,
  parseEmpty,
  parseJoin,
  parseMoveTo,
  parseRepair,
  parseSelectAmmo,
  parseSelectFamily,
  parseSelectShip,
  parseUsePower,
  parseViewAt
} from '../src/game/protocol';
import { GameEvent, Notice, ServerFrame, ShipDelta, ShipSnapshot, Welcome, World } from '../src/game/types';
import { distance } from '../src/game/vec';
import {
  ActionResult,
  addPlayer,
  applyBuy,
  applyPurchase,
  applySelectFamily,
  applySelectShip,
  attack,
  buy,
  cancelAttack,
  createWorld,
  disconnectPlayer,
  drainEvents,
  moveTo,
  npcClasses,
  planBuy,
  planSelectFamily,
  planSelectShip,
  playerView,
  removePlayer,
  respawn,
  selectAmmo,
  selectFamily,
  selectShip,
  setRepair,
  shipOfPlayer,
  shipSnapshot,
  step,
  stop,
  usePower
} from '../src/game/world';
import { drainPvpLog } from '../src/game/xp';
import type { Identity } from './auth';
import { createServerMetrics } from './metrics';
import { createPersistence, FlushResult, InvalidProgressError, ProgressStore, StoredProgress } from './persistence';
import { progressOf, SavedProgress } from './progress';

// MUTANTE de AC-142 (rama desechable, nunca se fusiona): lo que se envía no se libera nunca
const AC142_LEAK: Buffer[] = [];

export interface GameServerOptions {
  authenticate: (auth: unknown) => Promise<Identity>;
  seed?: number;
  spawnNpcs?: boolean;
  tickRate?: number;
  snapshotRate?: number;
  autoStart?: boolean; // false: los tests avanzan la simulación con tick()
  setup?: (world: World) => void; // preparar el mundo antes de aceptar jugadores (escenarios de captura)
  now?: () => number; // reloj en ms para el límite de intenciones
  log?: (msg: string) => void;
  store?: ProgressStore; // progreso guardado de los usuarios de Clerk (AC-97); sin él, todo vive en memoria
  saveIntervalMs?: number; // guardado periódico del oro (por defecto 2 s)
  probeIntervalMs?: number; // con la BD caída, cada cuánto se comprueba si volvió (por defecto 1 s)
  metrics?: boolean; // AC-142: el proceso registra sus métricas cada minuto con jugadores (server/metrics.ts)
  metricsIntervalMs?: number; // por defecto 60 s (los tests lo acortan)
  i2?: boolean; // AC-187: I2 encendido. Sin la opción, apagado (createWorld, la base de los tests); el arranque (bootstrap.ts) lo
  // pasa siempre, encendido salvo con SEA_BATTLE_I2=0 (server/features.ts, AC-210)
  galleon?: number; // AC-306: s entre un Galeón del tesoro y el siguiente (createWorld). Sin la opción, apagado; el arranque lo pasa siempre
  map?: MapDef; // mapa del mundo. Sin la opción, el de la 1.0 (createWorld, la base de los tests); el arranque lo pasa siempre, el de
  // la 1.1 salvo con SEA_BATTLE_MAP=1.0 (server/features.ts, AC-210)
}

export interface GameServer {
  world: World;
  onlinePlayers: () => number;
  // O-326, para /healthz: las lecturas de progreso al entrar que la fila no pasó la validación (InvalidProgressError), desde el
  // arranque. Solo el número. Lecturas, no jugadores (cada Reintentar suma otra); la BD caída no cuenta
  progressReadsRejected: () => number;
  tick: () => void;
  stop: () => void;
  flushProgress: () => Promise<FlushResult>; // escribe ya todo el progreso que cambió y espera: cuántas fallaron y cuántas chocaron
  unsavedProgress: () => number; // jugadores con cuenta cuyo progreso aún no está confirmado en la BD
}

const KICKED_TEXT = 'Has abierto el juego en otra pestaña'; // AC-133
const PROGRESS_ERROR_TEXT = 'No podemos cargar tu progreso ahora mismo';
const SHOP_UNAVAILABLE_TEXT = 'La tienda no está disponible: no podemos guardar';

// Estado de red por cliente: qué barcos conoce y con qué valores
interface ClientState {
  socket: Socket;
  userId: string;
  known: Map<string, ShipSnapshot>;
  lastView: string;
  notices: Notice[];
  needsFull: boolean;
  viewCenter: Point | null; // vista libre (E13): el centro de la vista, que suma su propia área de interés
}

type Point = { x: number; z: number };

// Margen para que un evento en el borde del área (p. ej. una andanada desde fuera) llegue a quien lo ve
const EVENT_MARGIN = 60;
// `uf` (la marca de bajo fuego, §11) es un instante: solo cambia con una andanada que afecta al barco o al zarpar.
// `fa` (1.3): sin él, cambiar de familia no viajaría en el delta (GDD §6, AC-195). `pw` (1.4): el fin de cada poder activado,
// que cambia al activarse y al cortarse, nunca al acabar solo (GDD §13, AC-266 a y AC-280 b)
export const SNAPSHOT_KEYS: (keyof ShipSnapshot)[] = ['k', 'c', 'n', 'o', 'x', 'z', 'h', 's', 'hp', 'mhp', 'st', 't', 'r', 'pu', 'lv', 'uf', 'fa', 'pw'];

// Igualdad de un campo del snapshot: los valores simples por identidad y `pw`, un objeto que se crea en cada snapshot, por
// sus claves; si no, viajaría en todos los deltas
function sameField(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

export function createGameServer(io: Server, options: GameServerOptions): GameServer {
  const tickRate = options.tickRate ?? TICK_RATE;
  const snapshotEvery = Math.max(1, Math.round(tickRate / (options.snapshotRate ?? SNAPSHOT_RATE)));
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  const world = createWorld({ seed: options.seed, spawnNpcs: options.spawnNpcs, i2: options.i2, galleon: options.galleon, map: options.map });
  options.setup?.(world);
  const clients = new Map<string, ClientState>(); // por userId: una sola pestaña por usuario
  let progressReadsRejected = 0; // O-326
  let ticks = 0;
  let pendingEvents: GameEvent[] = [];
  const purchasing = new Set<string>(); // usuarios con una compra o un cambio de barco o de familia esperando a la BD
  const departing = new Set<string>(); // desconectados que salen de la memoria al retirar su barco (AC-129)
  let stopped = false; // apagado (SIGTERM): no entra nadie más
  const metrics = options.metrics ? createServerMetrics({ players: () => clients.size, tickRate, log, intervalMs: options.metricsIntervalMs }) : null;

  const persistence = options.store
    ? createPersistence({
        store: options.store,
        read: (userId) => {
          const player = world.players.get(userId);
          return player ? progressOf(player) : null;
        },
        // Otro proceso escribió un progreso más nuevo: este suelta al jugador para no pisarlo; al volver, se carga de la BD
        onConflict: (userId) => {
          const c = clients.get(userId);
          if (c) {
            clients.delete(userId);
            c.socket.emit(S2C.kicked, { text: KICKED_TEXT });
            c.socket.disconnect(true);
          }
          removePlayer(world, userId);
          persistence?.forget(userId);
        },
        saveIntervalMs: options.saveIntervalMs,
        probeIntervalMs: options.probeIntervalMs,
        log
      })
    : null;
  // Con la BD caída, la tienda y el cambio de barco y de familia se cierran para todos los jugadores con cuenta (AC-132, AC-224 b)
  const shopClosed = (userId: string) => !!persistence?.isDegraded() && persistence.isTracked(userId);

  io.use(async (socket, next) => {
    try {
      socket.data.identity = await options.authenticate(socket.handshake.auth);
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  // Plazas: clientes conectados más barcos que esperan una reconexión (§13)
  const occupiedSlots = (exceptUser: string) => {
    let n = 0;
    for (const id of clients.keys()) if (id !== exceptUser) n++;
    for (const s of world.ships.values()) if (s.kind === 'player' && s.disconnectedAt !== null && s.ownerId !== exceptUser) n++;
    return n;
  };

  io.on('connection', (socket) => {
    const { userId, guest } = socket.data.identity as Identity;
    let client: ClientState | null = null;
    let joining = false;
    let joinAttempts = 0;
    let tokens = INTENT_BURST;
    let lastRefill = now();

    // Cubeta de fichas: ráfaga de 20 y 10/s sostenidas; el exceso se descarta (AC-06)
    const takeToken = () => {
      const t = now();
      tokens = Math.min(INTENT_BURST, tokens + ((t - lastRefill) / 1000) * INTENT_RATE_PER_SECOND);
      lastRefill = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    };

    // Solo llegan al handler payloads válidos; un error en uno no afecta a los demás (AC-05)
    const on = <T>(event: string, parse: (raw: unknown) => T | null, handler: (data: T, c: ClientState) => ActionResult | void) => {
      socket.on(event, (raw: unknown) => {
        if (!takeToken() || !client) return;
        const data = parse(raw);
        if (data === null) return;
        try {
          const result = handler(data, client);
          if (result && !result.ok) client.notices.push({ kind: 'error', text: result.reason });
        } catch (err) {
          log(`❌ Error en '${event}' (${socket.id}): ${String(err)}`);
        }
      });
    };

    const rejectIfFull = () => {
      if (occupiedSlots(userId) < MAX_PLAYERS) return false;
      socket.emit(S2C.full, { text: 'Servidor lleno' });
      socket.disconnect(true);
      return true;
    };

    // Entra al mundo con el progreso recién cargado de la BD (stored) o con el que ya está en memoria (undefined)
    const enter = (name: string | null, stored?: StoredProgress | null) => {
      if (rejectIfFull()) return;
      const previous = clients.get(userId);
      if (previous && previous.socket.id !== socket.id) {
        previous.socket.emit(S2C.kicked, { text: KICKED_TEXT });
        previous.socket.disconnect(true);
      }
      const existing = world.players.get(userId);
      // Entra con los pertrechos de bienvenida (AC-261): un jugador que no estaba en memoria y no trae una fila v: 4 (nuevo,
      // invitado o con una fila v: 1 a v: 3). Una reconexión con el jugador en memoria conserva lo que tenía
      const starter = !existing && (!stored || stored.starter === true);
      const player = addPlayer(world, userId, name ?? existing?.name ?? defaultName(userId), stored?.progress);
      if (stored !== undefined) persistence?.track(userId, stored);
      departing.delete(userId);
      client = { socket, userId, known: new Map(), lastView: '', notices: [], needsFull: true, viewCenter: null };
      clients.set(userId, client);
      const welcome: Welcome = {
        playerId: userId,
        shipId: player.shipId,
        time: world.time,
        mapHalfSize: MAP_HALF_SIZE,
        islands: world.islands,
        tickRate,
        snapshotRate: tickRate / snapshotEvery,
        interestRadius: INTEREST_RADIUS,
        npcClasses: npcClasses(world)
      };
      if (starter) welcome.starter = true;
      socket.emit(S2C.welcome, welcome);
      sendFrame(client, []); // snapshot completo inmediato
      log(`🎮 ${player.name} se unió (${clients.size} en línea)`);
    };

    // join se procesa una vez por socket y no gasta fichas; solo los reintentos tras un fallo de carga las gastan
    socket.on(C2S.join, (raw: unknown) => {
      if (client || joining || stopped) return;
      if (joinAttempts++ > 0 && !takeToken()) return;
      const data = parseJoin(raw);
      if (!data || rejectIfFull()) return;
      // Invitado, sin BD o con el jugador aún en memoria (reconexión, otra pestaña): la memoria es lo más fresco
      if (!persistence || guest || world.players.has(userId)) {
        enter(data.name);
        return;
      }
      joining = true;
      persistence.load(userId).then(
        (stored) => {
          joining = false;
          if (!socket.connected || client) return;
          enter(data.name, world.players.has(userId) ? undefined : stored); // otra pestaña pudo cargarlo mientras tanto
        },
        (err: Error) => {
          joining = false;
          // Nunca se entra con un estado por defecto: podría sobrescribir el progreso real (AC-131)
          if (err instanceof InvalidProgressError) progressReadsRejected++; // O-326: la fila no es de un formato que entienda
          log(`⚠️  No se pudo cargar el progreso de ${userId}: ${err.message}`);
          if (socket.connected) socket.emit(S2C.progressError, { text: PROGRESS_ERROR_TEXT });
        }
      );
    });

    on(C2S.moveTo, parseMoveTo, (target) => moveTo(world, userId, target));
    on(C2S.stop, parseEmpty, () => stop(world, userId));
    on(C2S.attack, parseAttack, ({ targetId }) => attack(world, userId, targetId));
    on(C2S.cancelAttack, parseEmpty, () => cancelAttack(world, userId));
    on(C2S.repair, parseRepair, ({ on: enabled }) => setRepair(world, userId, enabled));
    // Con progreso guardado, la compra o el cambio de barco se escribe en la BD y solo entonces se aplica y se confirma
    // (AC-130 a); si la escritura falla, se rechaza y el mundo no cambia. Una a la vez por usuario
    const persisted = () => !!persistence?.isTracked(userId);
    const commit = (c: ClientState, next: SavedProgress, apply: () => void, okText: string | null): ActionResult => {
      purchasing.add(userId);
      persistence!
        .commit(userId, next, apply)
        .then((saved) => {
          if (!saved) c.notices.push({ kind: 'error', text: SHOP_UNAVAILABLE_TEXT });
          else if (okText) c.notices.push({ kind: 'info', text: okText });
        })
        .catch((err: Error) => log(`❌ Error al aplicar una compra de ${userId}: ${err.message}`))
        .finally(() => purchasing.delete(userId));
      return { ok: true };
    };

    on(C2S.buy, parseBuy, ({ item }, c) => {
      if (!persisted()) {
        const result = buy(world, userId, item);
        if (result.ok) c.notices.push({ kind: 'info', text: 'Compra realizada' });
        return result;
      }
      if (shopClosed(userId)) return { ok: false, reason: SHOP_UNAVAILABLE_TEXT };
      if (purchasing.has(userId)) return { ok: false, reason: 'Compra en curso' };
      const plan = planBuy(world, userId, item);
      if (!plan.ok) return plan;
      const next = progressOf(world.players.get(userId)!);
      applyPurchase(next, item, plan.price);
      return commit(c, next, () => applyBuy(world, userId, item, plan.price), 'Compra realizada');
    });
    on(C2S.selectShip, parseSelectShip, ({ classId }, c) => {
      if (!persisted()) return selectShip(world, userId, classId);
      if (shopClosed(userId)) return { ok: false, reason: SHOP_UNAVAILABLE_TEXT };
      if (purchasing.has(userId)) return { ok: false, reason: 'Compra en curso' };
      const plan = planSelectShip(world, userId, classId);
      if (!plan.ok) return plan;
      const player = world.players.get(userId)!;
      if (player.activeShip === classId) return { ok: true };
      return commit(c, { ...progressOf(player), activeShip: classId }, () => applySelectShip(world, userId, classId), null);
    });
    // Cambiar de familia (1.3): como el cambio de barco, se escribe antes de aplicarse (AC-224 a). Elegir la que ya usa no
    // escribe nada
    on(C2S.selectFamily, parseSelectFamily, ({ family }, c) => {
      if (!persisted()) return selectFamily(world, userId, family);
      if (shopClosed(userId)) return { ok: false, reason: SHOP_UNAVAILABLE_TEXT };
      if (purchasing.has(userId)) return { ok: false, reason: 'Compra en curso' };
      const plan = planSelectFamily(world, userId, family);
      if (!plan.ok) return plan;
      const player = world.players.get(userId)!;
      if (player.family === family) return { ok: true };
      return commit(c, { ...progressOf(player), family }, () => applySelectFamily(world, userId, family), null);
    });
    // Pertrechos (1.4; GDD §7b): activar un poder y cargar una munición no pasan por la BD ni por la tienda; valen dentro y
    // fuera de la zona y bajo fuego (AC-267 d). Las cargas gastadas se escriben como el oro (AC-282 b), también con la BD caída
    // cuando vuelve (AC-283)
    on(C2S.usePower, parseUsePower, ({ power }) => usePower(world, userId, power));
    on(C2S.selectAmmo, parseSelectAmmo, ({ ammo }) => selectAmmo(world, userId, ammo));
    on(C2S.respawn, parseEmpty, () => respawn(world, userId));
    on(C2S.viewAt, parseViewAt, ({ center }, c) => void (c.viewCenter = center)); // manda el último (≤ 2/s desde el cliente)

    socket.on('disconnect', () => {
      if (!client || clients.get(userId) !== client) return;
      clients.delete(userId);
      disconnectPlayer(world, userId); // el barco sigue 10 s en el mundo (AC-96)
      persistence?.saveNow(userId); // el progreso se escribe ya, sin esperar al guardado periódico (AC-130 c)
      departing.add(userId);
      log(`👋 ${userId} salió (${clients.size} en línea)`);
    });
  });

  // Área de interés de un cliente (§13): 300 m alrededor de cada uno de sus centros (su barco y, en la vista libre de E13,
  // también el centro de la vista) y, además, lo que se envía siempre: su barco, el Capitán pirata vivo (AC-111) y el Galeón
  // del tesoro (AC-166 f)
  function inInterest(snap: ShipSnapshot, centers: Point[], ownShipId: string | null): boolean {
    if (snap.id === ownShipId || snap.c === CAPTAIN_CLASS || snap.c === GALLEON_CLASS) return true;
    return centers.some((c) => Math.hypot(snap.x - c.x, snap.z - c.z) <= INTEREST_RADIUS);
  }

  // Delta de un cliente: barcos que entran (completos), campos que cambiaron y barcos que salen
  function diffShips(client: ClientState, current: Map<string, ShipSnapshot>, centers: Point[], ownShipId: string | null) {
    const s: ShipDelta[] = [];
    const r: string[] = [];
    const visible = new Set<string>();
    for (const snap of current.values()) {
      if (!inInterest(snap, centers, ownShipId)) continue;
      visible.add(snap.id);
      const prev = client.known.get(snap.id);
      if (!prev || client.needsFull) {
        s.push(snap);
        client.known.set(snap.id, snap);
        continue;
      }
      let delta: ShipDelta | null = null;
      for (const key of SNAPSHOT_KEYS) {
        if (!sameField(prev[key], snap[key])) {
          delta ??= { id: snap.id };
          (delta as Record<string, unknown>)[key] = snap[key];
        }
      }
      if (delta) {
        s.push(delta);
        client.known.set(snap.id, snap);
      }
    }
    for (const id of [...client.known.keys()]) {
      if (!visible.has(id)) {
        client.known.delete(id);
        if (!client.needsFull) r.push(id);
      }
    }
    return { s, r };
  }

  function eventVisible(e: GameEvent, client: ClientState, centers: Point[]): boolean {
    const radius = INTEREST_RADIUS + EVENT_MARGIN;
    const near = (p: Point) => centers.some((c) => distance(p, c) <= radius);
    switch (e.type) {
      case 'loot':
      case 'xp':
        return e.playerId === client.userId;
      case 'wreck':
      case 'wreckGone':
        return true; // raros y pequeños: todos mantienen la lista de restos al día
      case 'captain':
      case 'captainDown':
      case 'galleon':
      case 'galleonGone':
      case 'galleonDown':
        return true; // avisos y feed del Capitán pirata (AC-111) y del Galeón (AC-166 e) para todos, estén donde estén
      case 'volley':
        return near(e.from) || near(e.to);
      case 'respawn': {
        const ship = world.ships.get(e.shipId);
        return !!ship && (ship.ownerId === client.userId || near(ship.pos));
      }
      default:
        return near(e.pos);
    }
  }

  function sendFrame(client: ClientState, events: GameEvent[], current = snapshotAll()) {
    const own = shipOfPlayer(world, client.userId);
    const centers: Point[] = own ? [own.pos] : [];
    if (client.viewCenter) centers.push(client.viewCenter);
    const full = client.needsFull;
    const { s, r } = diffShips(client, current, centers, own && own.state !== 'dead' ? own.id : null);
    client.needsFull = false;
    const frame: ServerFrame = { t: world.time };
    if (full) frame.full = true;
    if (s.length) frame.s = s;
    if (r.length) frame.r = r;
    const visibleEvents = full ? [] : events.filter((e) => eventVisible(e, client, centers));
    if (visibleEvents.length) frame.e = visibleEvents;
    if (full) frame.w = world.wrecks.map((w) => ({ id: w.id, x: w.pos.x, z: w.pos.z, gold: w.gold, expiresAt: w.expiresAt }));
    const view = playerView(world, client.userId);
    if (view && shopClosed(client.userId)) view.unsaved = true; // aviso persistente (AC-132)
    const viewKey = view ? JSON.stringify(view) : '';
    if (view && viewKey !== client.lastView) {
      frame.me = view;
      client.lastView = viewKey;
    }
    if (client.notices.length) {
      frame.n = client.notices;
      client.notices = [];
    }
    // Sin cambios no se envía nada (AC-87)
    if (!full && !frame.s && !frame.r && !frame.e && !frame.me && !frame.n) return;
    AC142_LEAK.push(Buffer.alloc(256)); // MUTANTE de AC-142 (control del entorno): fuga de 256 B por frame enviado
    client.socket.emit(S2C.frame, frame);
  }

  // Los barcos hundidos del todo no se envían; los que se están hundiendo sí (para la animación)
  function snapshotAll(): Map<string, ShipSnapshot> {
    const current = new Map<string, ShipSnapshot>();
    for (const ship of world.ships.values()) if (ship.state !== 'dead') current.set(ship.id, shipSnapshot(world, ship));
    return current;
  }

  function broadcast() {
    const events = pendingEvents;
    pendingEvents = [];
    if (clients.size === 0) return;
    const current = snapshotAll();
    for (const client of clients.values()) sendFrame(client, events, current);
  }

  // Pasado el margen de reconexión, el barco ya no está (AC-96) y el jugador sale de la memoria: al volver, su progreso se
  // lee de la BD (AC-129) y el invitado empieza de cero. Con progreso guardado, solo cuando ya está escrito; si la
  // escritura falla, sigue en memoria hasta que se escriba, para no perder el oro
  function releaseDeparted() {
    for (const userId of departing) {
      const player = world.players.get(userId);
      if (!player) {
        departing.delete(userId);
        continue;
      }
      if (world.ships.has(player.shipId) || clients.has(userId) || purchasing.has(userId)) continue;
      if (persistence?.isTracked(userId)) {
        if (persistence.saveState(userId) !== 'saved') continue; // lo escribe el guardado periódico (o el reintento)
        persistence.forget(userId);
      }
      world.players.delete(userId);
      departing.delete(userId);
    }
  }

  function tick() {
    const stepStart = metrics ? performance.now() : 0;
    step(world, 1 / tickRate);
    metrics?.step(performance.now() - stepStart);
    if (departing.size) releaseDeparted();
    pendingEvents.push(...drainEvents(world));
    // Hundimientos entre jugadores con la hora, sus niveles y la XP dada, sin nombres ni userId: producto revisa con ellos
    // Q30 (AC-148). La hora es la del proceso: los sellos de los logs de Railway llegan en lote
    for (const sink of drainPvpLog(world)) {
      log(`⚔️  PvP ${JSON.stringify({ at: new Date(now()).toISOString(), victim: sink.victimLevel, attackers: sink.attackers })}`);
    }
    ticks++;
    if (ticks % snapshotEvery === 0) broadcast();
  }

  // Bucle de paso fijo: recupera ticks atrasados sin superar 5 por intervalo
  let interval: ReturnType<typeof setInterval> | null = null;
  if (options.autoStart !== false) {
    const dt = 1 / tickRate;
    let accumulator = 0;
    let last = Date.now();
    interval = setInterval(() => {
      const t = Date.now();
      const due = accumulator + (t - last) / 1000;
      accumulator = Math.min(due, dt * 5);
      last = t;
      let executed = 0;
      while (accumulator >= dt) {
        tick();
        accumulator -= dt;
        executed++;
      }
      metrics?.loop(executed, due - Math.min(due, dt * 5)); // lo que pasa del tope se pierde: ticks perdidos (AC-142)
    }, 1000 / tickRate);
  }

  return {
    world,
    onlinePlayers: () => clients.size,
    progressReadsRejected: () => progressReadsRejected,
    tick,
    stop: () => {
      stopped = true;
      if (interval) clearInterval(interval);
      metrics?.stop();
      persistence?.close();
    },
    flushProgress: () => persistence?.flush() ?? Promise.resolve({ failed: 0, conflicts: 0 }),
    unsavedProgress: () => persistence?.unsaved() ?? 0
  };
}

function defaultName(userId: string): string {
  return `Capitán ${userId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}`;
}
