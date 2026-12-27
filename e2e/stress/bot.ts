// Bot del arnés de estrés (AC-142): un jugador por Socket.IO, con las mismas opciones de conexión que el navegador
// (src/client/game-client.ts), que solo usa el protocolo: elige objetivo con lo que recibe en los frames.
// - PvP: ataca al jugador atacable más cercano (los dos fuera de la zona segura y sin protección, GDD §7).
//   PvE: ataca al NPC vivo más cercano. Los dos navegan hacia su objetivo con un moveTo cada 1 ± 0,5 s.
// - Reparan por debajo del 40 % de vida hasta el 80 % (el de PvP, nunca mientras pelea contra un jugador). Hundidos,
//   zarpan al acabar la cuenta atrás. Con ≥ 300 de oro vuelven al puerto y compran lo más barato que puedan pagar.
// - Una parada medida por minuto: stop, espera a velocidad 0 y moveTo (el único moveTo con observable, AC-14 b).
// - Pertrechos (1.4, O-259): al empezar cada combate cargan la calibrada o la ligera y, al acabarlo, vuelven a la rasa; en
//   combate, la munición según la distancia (#151, H2): la ligera con el blanco entre su alcance y 15 m más, la calibrada
//   dentro; como mucho 1 selectAmmo cada 10 s. En combate usan un poder en cuanto tienen una carga y no está en
//   enfriamiento; el de PvE, además, el Viento al navegar sin objetivo atacado a más de 150 m de su destino (un objetivo o
//   el puerto). Compran un lote de lo que gastaron: sin calibrada ni ligera y con ≥ 300 de oro, antes la última especial
//   que gastaron (#151, H1). Y como mucho 1 vez por minuto mandan a propósito un usePower que el servidor rechaza con un
//   texto de D146 (en enfriamiento o, sin ningún poder en marcha, sin cargas).
// - Fin (O-257): sueltan el objetivo y esperan en la zona, parados, a que caduque su marca de bajo fuego; solo entonces dan
//   su último frame (lastMe), porque el barco sigue 10 s en el mundo tras desconectarse (AC-96).
// Cada orden medida (attack, repair, respawn, buy y el moveTo de la parada) va sola en vuelo y se cierra con el primer
// frame que la refleja (respondida), con un aviso del servidor (rechazada por una regla) o, pasado 1 s, como perdida. Un
// attack sin reflejo queda anulado solo si el frame que se lee, el primero construido ≥ 1 tick después del envío en el reloj
// del servidor (O-304 b1), ya muestra una condición con la que una regla lo termina sin aviso (O1 de AC-142, `cancelReason`); un moveTo o un repair, si el barco se hunde antes (caso b2, O-27), y
// un respawn o un buy, nunca. Una cubeta local igual a la del servidor (AC-06) marca las órdenes que la excederían:
// serían culpa del bot, no del servidor
import { performance } from 'perf_hooks';
import { io, Socket } from 'socket.io-client';
import { ATTACK_MAX_DISTANCE, CANNON_LEVELS, GALLEON_CLASS, INTENT_BURST, INTENT_RATE_PER_SECOND, LIGHT_RANGE_BONUS, MAX_UPGRADE_LEVEL, NORMAL_AMMO, AmmoId, PIRATE_SECTORS, PlayerShipClass, PORT_POSITION, POWER_COOLDOWN, POWER_DURATION, POWER_IDS, POWER_PRICE, SAFE_ZONE_RADIUS, SHIP_CLASSES, SPECIAL_AMMO_IDS, SpecialAmmoId, StockId, TICK_RATE, UPGRADE_LEVELS, UpgradeId, upgradePrice } from '../../src/game/constants';
import { activeLevels, levelsOf, stockPrice } from '../../src/game/stats';
import { C2S, S2C, shopItemId } from '../../src/game/protocol';
import type { Notice, PlayerView, ServerFrame, ShipSnapshot, Welcome } from '../../src/game/types';
import { createRng, distance, headingTo, Vec2 } from '../../src/game/vec';
import { RefusalKey, refusalOf } from '../../src/game/pertrechos-texts';
import { PORT_UNDER_FIRE_TEXT } from '../../src/game/world';
import type { GalleonSpan } from './stats';

export type Role = 'pvp' | 'pve';
export type MeasuredKind = 'attack' | 'repair' | 'respawn' | 'buy' | 'moveTo';
export type Outcome = 'respondida' | 'rechazada' | 'perdida' | 'anulada' | 'excede-cubeta';

export interface OrderRecord {
  kind: MeasuredKind;
  at: number; // ms desde el inicio de la corrida (performance.now() − t0)
  outcome: Outcome;
  latencyMs?: number;
  reason?: string;
  // O-304 (a), solo en un attack: su objetivo, la f.t del frame que leyó (b1) (null si ninguno contó antes del cierre) y lo
  // que dio cancelReason en él (null: nada que lo anulase, o ningún frame leído)
  targetId?: string;
  frameT?: number | null;
  cancelReason?: string | null;
}

export interface BotConfig {
  index: number;
  url: string;
  name: string;
  userId: string; // el ownerId con el que el servidor lo identifica (server/auth.ts)
  auth: Record<string, unknown>;
  role: Role;
  seed: number;
  t0: number;
}

const DECIDE_MS = 250;
const LOST_AFTER_MS = 1000; // AC-142: sin reflejo en ≤ 1 s, perdida
const MOVE_EVERY_MS = 1000;
const MOVE_JITTER_MS = 500; // 1 ± 0,5 s
const STOP_EVERY_MS = 60_000;
const STOP_TIMEOUT_MS = 6000;
const ATTACK_RANGE = 180; // el ataque termina a más de 200 m (AC-34): solo se ordena por debajo
const CHASE_DISTANCE = 35; // dentro del alcance de los cañones de 8 libras (60 m)
const CHASE_OUTSIDE_ZONE = SAFE_ZONE_RADIUS + 15; // contra un jugador se persigue desde fuera de la zona segura, con margen
const REPAIR_BELOW = 0.4;
const REPAIR_UNTIL = 0.8;
// O-265 (QA-97; producto): el de PvE que repara con un atacante y en los últimos 10 s de reparación subió menos de 10 puntos
// de su vida máxima deja de reparar y le ataca (sin fuego, la reparación da 40 puntos en 10 s; bajo fuego, como mucho 15)
const STALL_WINDOW_MS = 10_000;
const STALL_MIN_GAIN = 0.1;
const BUY_FROM_GOLD = 300;
// O-259: sin cargas de un poder, al puerto si le alcanza para los 2 lotes. Vale para el Viento del de PvE: O-303 (ir a por él
// con 100) se retiró en el #151, porque la medida contradijo su premisa (BACKLOG, «La oficial del #151»)
const RESTOCK_FROM_GOLD = POWER_IDS.length * POWER_PRICE;
// O-304 (b1), producto 2026-11-30: un frame cuenta si se construyó ≥ 1 tick después del envío en el reloj del servidor
const READ_AFTER_S = 1 / TICK_RATE;
const STORES_EVERY_MS = 5000; // 1.4: en combate, un poder cada 5 s si le quedan cargas (AC-280 c y d)
// Producto (oficial del #137, 2026-11-30): el de PvE usa también el Viento al navegar a más de 150 m de su destino
const WIND_FROM_M = 150;
// #151 (H2; producto, 2026-12-05): como mucho 1 selectAmmo cada 10 s por bot, sea cual sea el motivo (empezar o acabar un
// combate, o la distancia). También cubre el frame que aún no trae el cambio de am
const AMMO_EVERY_MS = 10_000;
const FORCED_EVERY_MS = 60_000; // O-259: como mucho un usePower rechazado a propósito por minuto
// O-259: el usePower a propósito sale con el poder ya inactivo y en enfriamiento, con margen para la hora estimada del servidor
// (serverNow va detrás de la del servidor por la latencia mínima): desde 1 s tras acabar el efecto hasta 2 s antes del final
const FORCED_AFTER_ACTIVE_S = 1;
const FORCED_BEFORE_READY_S = 2;
const HOME_RADIUS = SAFE_ZONE_RADIUS - 20; // en el puerto, a ≥ 20 m del borde de la zona
const READY_HOLD_MS = 1000; // O-257: listo un segundo seguido antes de dar lastMe (cubre un frame en vuelo)
// O-259: lo que compra cuando lo gasta, en este orden (los poderes, más baratos, antes que las municiones), salvo sin ninguna
// especial (#151, H1, en spentLot)
const SPENT_ORDER: readonly StockId[] = ['powder', 'wind', 'calibrated', 'light'];
const PORT: Vec2 = PORT_POSITION;
// Protegido por la zona segura: dentro y sin la marca de bajo fuego (`uf`), como isZoneProtected en world.ts (GDD §11, 1.3)
const zoneProtected = (s: ShipSnapshot, t: number) => distance(s, PORT) <= SAFE_ZONE_RADIUS && (s.uf ?? 0) <= t;

// El rechazo de buy con el puerto cerrado bajo fuego (E20, 1.3; QA-80 H-1): sale del texto del servidor con cualquier
// número de segundos, para que el bot siga el texto si cambia
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PORT_UNDER_FIRE = new RegExp(`^${escapeRegExp(PORT_UNDER_FIRE_TEXT).replace(/\d+/, '\\d+')}$`);

// Avisos de error del servidor (src/game/world.ts, server/game-server.ts) y a qué órdenes medidas responden
const REJECTIONS: [RegExp, MeasuredKind[]][] = [
  [/^No puedes atacar ese objetivo$/, ['attack']],
  [/^El casco ya está intacto$/, ['repair']],
  [/^Aún no puedes zarpar$|^Tu barco está a flote$|^Jugador desconocido$/, ['respawn']],
  [/^El astillero solo abre en el puerto$|^Primero necesitas el nivel anterior$|^Ya tienes ese barco$|^Necesitas \d+ de oro$|^Compra en curso$|^La tienda no está disponible/, ['buy']],
  [PORT_UNDER_FIRE, ['buy']]
];

// Los de los pertrechos (1.4) y «Tu barco no está a flote» se reconocen con la inversa de sus textos, que vive junto a ellos en
// src/game/pertrechos-texts.ts (D146): el bot no copia ninguna cadena (AC-280 d, la lección de AC-233). usePower y selectAmmo
// son órdenes de carga, sin medir, así que sus rechazos no responden a ninguna; el tope de la tienda responde a buy
const REFUSAL_KINDS: Record<RefusalKey, MeasuredKind[]> = {
  'not-afloat': ['attack', 'repair', 'buy', 'moveTo'],
  'stock-full': ['buy'],
  'power-active': [],
  'power-cooldown': [],
  'no-charges': []
};

// ¿Es un aviso que el bot conoce? Uno que no conoce es un texto nuevo del servidor que el arnés no sabe leer
export function knownRejection(text: string): boolean {
  return refusalOf(text) !== null || REJECTIONS.some(([re]) => re.test(text));
}

// Las órdenes medidas a las que responde un aviso de error; [] si a ninguna (es de una orden de carga)
export function rejectedKinds(text: string): MeasuredKind[] {
  const refusal = refusalOf(text);
  if (refusal) return REFUSAL_KINDS[refusal.key];
  return REJECTIONS.find(([re]) => re.test(text))?.[1] ?? [];
}

interface Pending {
  kind: MeasuredKind;
  at: number;
  targetId?: string;
  repairWas?: boolean;
  item?: ShopChoice;
  cancelReason?: string | null; // attack: lo que mostró el frame que se lee (undefined: aún no llegó ninguno que cuente)
  sentT?: number; // O-304 (b1): la hora del envío en el reloj del servidor (serverNow)
  frameT?: number; // O-304 (a): la f.t del frame que se leyó
}

// Una mejora lleva su barco (1.3; GDD §13): el bot mejora el que navega. Un lote de pertrechos lleva sus cargas de antes, para
// ver en el frame que llegó
type ShopChoice = { itemId: string; price: number; ship?: PlayerShipClass; stock?: { id: StockId; before: number } };

// O-259: una intención de pertrechos enviada (usePower, a propósito o no; selectAmmo; buy de un lote) y un rechazo de los
// pertrechos reconocido con refusalOf (D146), sin «Tu barco no está a flote», que no es solo de los pertrechos
export interface StoreIntent {
  at: number;
  kind: 'usePower' | 'selectAmmo' | 'buy';
  id: AmmoId | StockId; // selectAmmo también a la rasa (O-259, A)
  forced: boolean; // el usePower rechazado a propósito: no cuenta como uso
  combat?: boolean; // usePower de uso: true en combate (useStores), false navegando (el Viento del de PvE)
}
export interface StoreRefusal {
  at: number;
  key: Exclude<RefusalKey, 'not-afloat'>;
  text: string;
}

// O-257: lo que el bot tenía al guardar su último frame, para el log (la hora la pone el orquestador)
export interface ExitState {
  ready: boolean;
  serverT: number; // la hora estimada del servidor (s)
  uf: number | null; // la marca de bajo fuego (s, hora del servidor); null sin barco
  target: string | null;
  distance: number | null; // al puerto (m)
  speed: number | null;
  state: ShipSnapshot['st'] | null;
}

// O-259: el lote del primer pertrecho que gastó (0 cargas) y puede pagar; null si ninguno. Los 4 empiezan con cargas
// (STARTER_STOCK), así que 0 es que las gastó. #151 (H1; producto, 2026-12-05): sin calibrada ni ligera y con oro para su
// lote (300), antes que los poderes, la última especial que gastó (`lastAmmo`): en 6 corridas, 0 de 120 bots compraron
// munición, porque los poderes, con 1 carga, siempre estaban a 0 antes
export function spentLot(me: Pick<PlayerView, 'gold' | 'stock'>, lastAmmo: SpecialAmmoId = 'light'): ShopChoice | null {
  if (SPECIAL_AMMO_IDS.every((a) => (me.stock[a] ?? 0) === 0) && stockPrice(lastAmmo) <= me.gold) return stockLot(lastAmmo);
  for (const id of SPENT_ORDER) {
    if ((me.stock[id] ?? 0) === 0 && stockPrice(id) <= me.gold) return stockLot(id);
  }
  return null;
}

// El lote de un pertrecho que se tiene a 0
function stockLot(id: StockId): ShopChoice {
  return { itemId: shopItemId({ kind: 'stock', id }), price: stockPrice(id), stock: { id, before: 0 } };
}

// Lo más barato que puede pagar (mejoras del barco activo al nivel siguiente, con su precio por barco, y barcos que no tiene)
export function cheapestAffordable(me: Pick<PlayerView, 'gold' | 'ships' | 'activeShip'>): ShopChoice | null {
  const options: ShopChoice[] = [];
  const levels = activeLevels(me);
  for (const up of Object.keys(UPGRADE_LEVELS) as UpgradeId[]) {
    const next = levels[up] + 1;
    if (next <= MAX_UPGRADE_LEVEL) options.push({ itemId: `${up}:${next}`, price: upgradePrice(me.activeShip, up, next), ship: me.activeShip });
  }
  for (const cls of ['brig', 'frigate'] as const) if (!me.ships[cls]) options.push({ itemId: `ship:${cls}`, price: SHIP_CLASSES[cls].price });
  const affordable = options.filter((o) => o.price <= me.gold).sort((a, b) => a.price - b.price);
  return affordable[0] ?? null;
}

// O-265, criterio 3: los huecos de ≥ 90 s sin órdenes medidas que empiezan con un repair (lo que mide huecos.py de QA-97)
// en la ventana [start, end): del repair a la orden medida siguiente o, sin ella, al final de la ventana ('fin')
export const REPAIR_GAP_MS = 90_000;
export interface RepairGap {
  at: number;
  ms: number;
  next: MeasuredKind | 'fin';
}
export function repairGaps(orders: readonly Pick<OrderRecord, 'kind' | 'at'>[], start: number, end: number, minMs = REPAIR_GAP_MS): RepairGap[] {
  const inRun = orders.filter((o) => o.at >= start && o.at < end).sort((a, b) => a.at - b.at);
  const gaps: RepairGap[] = [];
  inRun.forEach((o, i) => {
    if (o.kind !== 'repair') return;
    const next = inRun[i + 1];
    const ms = (next ? next.at : end) - o.at;
    if (ms >= minMs) gaps.push({ at: o.at, ms, next: next ? next.kind : 'fin' });
  });
  return gaps;
}

export function hasItem(me: Pick<PlayerView, 'ships' | 'stock'>, choice: ShopChoice): boolean {
  if (choice.stock) return (me.stock[choice.stock.id] ?? 0) > choice.stock.before;
  const [kind, value] = choice.itemId.split(':');
  if (kind === 'ship') return !!me.ships[value as PlayerShipClass];
  return !!choice.ship && !!me.ships[choice.ship] && levelsOf(me, choice.ship)[kind as UpgradeId] >= Number(value);
}

export class Bot {
  role: Role;
  private socket: Socket | null = null;
  private welcome: Welcome | null = null;
  private shipId: string | null = null;
  private readonly ships = new Map<string, ShipSnapshot>();
  me: PlayerView | null = null;
  firstMe: PlayerView | null = null; // #151: la vista privada de su primer frame (la fila inicial de run.ts, con 100/100)
  private minOffset: number | null = null;
  private pending: Pending | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopping = false;
  private readonly rng: () => number;
  private nextMoveAt = 0;
  private nextStopAt = Infinity;
  private stopPhase: 'braking' | 'moving' | null = null;
  private stopStartedAt = 0;
  private roamTarget: Vec2 | null = null;
  private nextStoresAt = 0;
  private nextForcedAt = 0;
  private nextAmmoAt = 0;
  private nextCancelAt = 0;
  private readySince: number | null = null;
  private repairHp: { at: number; hp: number }[] = []; // O-265: la vida durante la reparación en curso
  private combatFoe: string | null = null; // O-265: a quien respondió al reparar; mientras dure ese combate no repara
  private buying: ShopChoice | null = null;
  private lastSpentAmmo: SpecialAmmoId = 'light'; // #151 (H1): la última especial que vio pasar a 0 (sin ver ninguna, la ligera, la que carga después)
  homing = false;
  quiet = false; // control de ruido (AC-142): conectado y quieto en el puerto, sin enviar nada
  private tokens = INTENT_BURST;
  private tokensAt = 0;

  // Medidas, con su instante en ms desde t0 para que el orquestador las reparta por minuto
  readonly orders: OrderRecord[] = [];
  readonly framesAt: number[] = []; // llegada de cada frame
  readonly frameBytes: number[] = []; // bytes de cada frame, como AC-88: JSON.stringify([evento, frame]) + 2
  readonly volleysAt: number[] = [];
  readonly specialVolleysAt: number[] = []; // O-259: las suyas con munición especial (am en el evento volley)
  readonly pvpDeathsAt: number[] = []; // hundido por un jugador (lo cuenta la víctima)
  readonly npcKillsAt: number[] = []; // NPC hundido por este bot (lo cuenta quien hunde)
  readonly purchasesAt: number[] = [];
  readonly windPurchasesAt: number[] = []; // O-303: compras de Viento respondidas
  readonly windWithoutChargesAt: number[] = []; // O-303: el Viento al navegar que no salió por no tener cargas (≤ 1 cada 5 s)
  readonly ammoPurchasesAt: number[] = []; // #151 (H1): compras de munición especial respondidas
  readonly combatsAt: number[] = []; // #151 (d): cada combate empezado (su objetivo pasa de ninguno a uno), en los frames
  readonly goldEarned: { at: number; gold: number }[] = []; // #151: cada subida de su oro entre 2 frames (lo ganado; las compras bajan)
  readonly galleons: GalleonSpan[] = []; // AC-306 (f): los tramos en que sus frames traen un Galeón del tesoro a flote (se envía a todos)
  private nextWindMissAt = 0;
  readonly unsavedAt: number[] = [];
  readonly disconnects: { at: number; reason: string }[] = [];
  readonly ruleRejections: Record<string, number> = {}; // avisos de órdenes de carga (objetivo protegido, etc.)
  readonly unknownRejections: Record<string, number> = {}; // avisos que el bot no sabe leer (AC-280 d): tienen que ser 0
  readonly connectErrors: string[] = [];
  readonly storesSent: StoreIntent[] = []; // O-259
  readonly storesRefusals: StoreRefusal[] = []; // O-259
  overBucket = 0;
  readonly sentAt: number[] = []; // cada orden emitida, medida o de carga
  joinMs: number | null = null;
  welcomes = 0;
  private connectAt = 0;

  constructor(private readonly cfg: BotConfig) {
    this.role = cfg.role;
    this.rng = createRng(cfg.seed);
  }

  get name(): string {
    return this.cfg.name;
  }

  get userId(): string {
    return this.cfg.userId;
  }

  get joined(): boolean {
    return this.welcome !== null;
  }

  // O-257: listo para dar su último frame. En el puerto, parado, sin objetivo y sin marca de bajo fuego, un segundo seguido:
  // así está protegido por la zona (E20) y los NPC no entran (H-2003), y su estado no puede cambiar en los 10 s de AC-96
  get ready(): boolean {
    this.checkReady(performance.now());
    return this.readySince !== null && performance.now() - this.readySince >= READY_HOLD_MS;
  }

  // O-257: el último frame que se compara con la BD (AC-142), solo si está listo; si no, null
  lastMe(): PlayerView | null {
    return this.ready && this.me ? { ...this.me } : null;
  }

  exitState(): ExitState {
    const own = this.own();
    return {
      ready: this.ready,
      serverT: this.serverNow(),
      uf: own ? (own.uf ?? 0) : null,
      target: own?.t ?? null,
      distance: own ? Math.round(distance(own, PORT) * 10) / 10 : null,
      speed: own ? own.s : null,
      state: own?.st ?? null
    };
  }

  private settledNow(now: number): boolean {
    const own = this.own();
    return !!own && own.st === 'alive' && distance(own, PORT) <= HOME_RADIUS && own.s === 0 && !own.t && (own.uf ?? 0) <= this.serverNow(now);
  }

  private checkReady(now: number): void {
    if (!this.settledNow(now)) this.readySince = null;
    else this.readySince ??= now;
  }

  private since(now = performance.now()): number {
    return now - this.cfg.t0;
  }

  private serverNow(now = performance.now()): number {
    return this.minOffset === null ? 0 : (now - this.minOffset) / 1000;
  }

  start(): void {
    this.connectAt = performance.now();
    this.tokensAt = this.connectAt;
    const socket = io(this.cfg.url, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 3,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 4000,
      randomizationFactor: 0,
      auth: this.cfg.auth
    });
    this.socket = socket;
    socket.on('connect', () => socket.emit(C2S.join, { name: this.cfg.name }));
    socket.on('disconnect', (reason) => {
      if (this.stopping) return;
      this.disconnects.push({ at: this.since(), reason });
      if (this.pending) this.settle('anulada', undefined, 'desconectado');
      if (reason === 'io server disconnect') socket.connect(); // como el navegador: Socket.IO no reintenta solo
    });
    socket.on('connect_error', (err) => this.connectErrors.push(err.message));
    socket.on(S2C.welcome, (w: Welcome) => {
      this.welcomes++;
      this.welcome = w;
      this.shipId = w.shipId;
      this.joinMs ??= performance.now() - this.connectAt;
    });
    socket.on(S2C.frame, (f: ServerFrame) => this.onFrame(f));
    socket.on(S2C.kicked, () => this.disconnects.push({ at: this.since(), reason: 'kicked' }));
    socket.on(S2C.full, () => this.disconnects.push({ at: this.since(), reason: 'servidor lleno' }));
    socket.on(S2C.progressError, () => this.disconnects.push({ at: this.since(), reason: 'progressError' }));
    socket.connect();
    this.timer = setInterval(() => this.decide(), DECIDE_MS);
  }

  // La parada medida de cada minuto empieza en un instante al azar del primer minuto
  armStops(): void {
    this.nextStopAt = performance.now() + this.rng() * STOP_EVERY_MS;
  }

  setRole(role: Role): void {
    this.role = role;
    this.roamTarget = null;
  }

  stop(): void {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.pending) this.settle('anulada', undefined, 'fin de la corrida');
    this.socket?.disconnect();
  }

  // ---- Frames ----

  private onFrame(f: ServerFrame): void {
    const now = performance.now();
    const at = this.since(now);
    this.framesAt.push(at);
    this.frameBytes.push(JSON.stringify([S2C.frame, f]).length + 2);
    const offset = now - f.t * 1000;
    this.minOffset = this.minOffset === null ? offset : Math.min(this.minOffset, offset);

    const prevOwn = this.own();
    const prev = prevOwn ? { ...prevOwn } : undefined;
    // Los eventos se leen con los barcos del frame anterior: el que se hunde sigue en el mapa
    for (const e of f.e ?? []) {
      if (e.type === 'volley' && e.shipId === this.shipId) {
        this.volleysAt.push(at);
        if (e.am) this.specialVolleysAt.push(at);
      }
      if (e.type !== 'sunk') continue;
      const victim = this.ships.get(e.shipId);
      const killer = e.byShipId ? this.ships.get(e.byShipId) : undefined;
      if (e.shipId === this.shipId && killer?.k === 'player') this.pvpDeathsAt.push(at);
      if (e.byShipId === this.shipId && victim && victim.k !== 'player') this.npcKillsAt.push(at);
    }
    if (f.full) this.ships.clear();
    for (const d of f.s ?? []) {
      const known = this.ships.get(d.id);
      this.ships.set(d.id, known ? { ...known, ...d } : (d as ShipSnapshot));
    }
    for (const id of f.r ?? []) this.ships.delete(id);
    this.sampleGalleon(at);
    if (f.me) {
      for (const a of SPECIAL_AMMO_IDS) if (this.me && this.me.stock[a] >= 1 && f.me.stock[a] === 0) this.lastSpentAmmo = a;
      if (this.me && f.me.gold > this.me.gold) this.goldEarned.push({ at, gold: f.me.gold - this.me.gold });
      this.firstMe ??= f.me;
      this.me = f.me;
      if (f.me.unsaved) this.unsavedAt.push(at);
    }
    const own = this.own();
    if (own) this.sampleRepair(own, now);
    if (own?.t && !prev?.t) this.combatsAt.push(at);
    this.resolve(now, prev, own, f);
    this.checkReady(now);
    for (const n of f.n ?? []) if (n.kind === 'error') this.onError(n);
  }

  private sampleGalleon(at: number): void {
    const last = this.galleons[this.galleons.length - 1];
    for (const s of this.ships.values()) {
      if (s.c !== GALLEON_CLASS || s.st !== 'alive') continue;
      if (last?.id === s.id) last.to = at;
      else this.galleons.push({ id: s.id, from: at, to: at });
      return; // nunca hay 2
    }
  }

  private own(): ShipSnapshot | undefined {
    return this.shipId ? this.ships.get(this.shipId) : undefined;
  }

  private resolve(now: number, prev: ShipSnapshot | undefined, next: ShipSnapshot | undefined, f: ServerFrame): void {
    const p = this.pending;
    if (!p) return;
    const ms = now - p.at;
    switch (p.kind) {
      case 'attack':
        if (next?.t === p.targetId) this.settle('respondida', ms);
        else if (p.cancelReason === undefined && f.t >= (p.sentT ?? 0) + READ_AFTER_S) {
          // O-304 (b1): el primer frame construido ≥ 1 tick después del envío; uno anterior no pudo reflejarlo
          p.cancelReason = this.cancelReason(p.targetId!, next, f.t);
          p.frameT = f.t;
        }
        return; // sin reflejo, se decide pasado 1 s (expire)
      case 'repair':
        if (next && next.r !== p.repairWas) this.settle('respondida', ms);
        break;
      case 'moveTo':
        if (next && next.s > 0) this.settle('respondida', ms);
        break;
      case 'respawn':
        if ((f.me && f.me.death === null) || (next?.st === 'alive' && prev?.st !== 'alive')) this.settle('respondida', ms);
        break;
      case 'buy':
        if (f.me && hasItem(f.me, p.item!)) {
          this.settle('respondida', ms);
          this.purchasesAt.push(this.since(now));
          if (p.item!.stock?.id === 'wind') this.windPurchasesAt.push(this.since(now));
          if (p.item!.stock && (SPECIAL_AMMO_IDS as readonly string[]).includes(p.item!.stock.id)) this.ammoPurchasesAt.push(this.since(now));
          this.buying = null;
        }
        return; // la compra se aplica aunque el barco se esté hundiendo
    }
    // Caso (b2) de AC-142 (O-27): un barco hundido no navega ni repara. No vale para respawn, que sale con el barco
    // hundido: sin reflejo es perdido
    const sinkable = p.kind === 'moveTo' || p.kind === 'repair';
    if (sinkable && this.pending && next && next.st !== 'alive') this.settle('anulada', undefined, 'barco hundido');
  }

  // Con una sola orden medida en vuelo, el aviso es suyo si es de su tipo; si no, es de una orden de carga
  private onError(n: Notice): void {
    const refusal = refusalOf(n.text);
    if (refusal && refusal.key !== 'not-afloat') this.storesRefusals.push({ at: this.since(), key: refusal.key, text: n.text });
    const kinds = rejectedKinds(n.text);
    if (this.pending && kinds.includes(this.pending.kind)) {
      const kind = this.pending.kind;
      this.settle('rechazada', performance.now() - this.pending.at, n.text);
      if (kind === 'buy') this.buying = null;
      return;
    }
    this.ruleRejections[n.text] = (this.ruleRejections[n.text] ?? 0) + 1;
    if (!knownRejection(n.text)) this.unknownRejections[n.text] = (this.unknownRejections[n.text] ?? 0) + 1;
  }

  private settle(outcome: Outcome, latencyMs?: number, reason?: string): void {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    const attack = p.kind === 'attack' ? { targetId: p.targetId, frameT: p.frameT ?? null, cancelReason: p.cancelReason ?? null } : {};
    this.orders.push({ kind: p.kind, at: this.since(p.at), outcome, latencyMs, reason, ...attack });
  }

  // ---- Órdenes ----

  // Cubeta local, la misma que la del servidor (server/game-server.ts): false si la orden la excedería
  private takeToken(now: number): boolean {
    this.tokens = Math.min(INTENT_BURST, this.tokens + ((now - this.tokensAt) / 1000) * INTENT_RATE_PER_SECOND);
    this.tokensAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  private emit(event: string, payload: unknown, measured: Omit<Pending, 'at'> | null): void {
    const now = performance.now();
    const ok = this.takeToken(now);
    if (!ok) this.overBucket++;
    this.sentAt.push(this.since(now));
    if (payload === undefined) this.socket!.emit(event);
    else this.socket!.emit(event, payload);
    if (!measured) return;
    if (!ok) {
      this.orders.push({ kind: measured.kind, at: this.since(now), outcome: 'excede-cubeta' });
      return;
    }
    this.pending = { ...measured, at: now, sentT: this.serverNow(now) };
  }

  private moveTo(target: Vec2, measured = false): void {
    const payload = { x: Math.round(target.x * 100) / 100, z: Math.round(target.z * 100) / 100 };
    this.emit(C2S.moveTo, payload, measured ? { kind: 'moveTo' } : null);
    this.nextMoveAt = performance.now() + MOVE_EVERY_MS + (this.rng() * 2 - 1) * MOVE_JITTER_MS;
  }

  private expire(now: number): void {
    if (!this.pending || now - this.pending.at <= LOST_AFTER_MS) return;
    if (this.pending.cancelReason) this.settle('anulada', undefined, this.pending.cancelReason);
    else this.settle('perdida');
  }

  // O1 (AC-142): condiciones, comprobables con el frame que se lee (O-304 b1: el primero construido ≥ 1 tick tras el envío), con las que el servidor acepta el attack y
  // una regla de AC-34 o AC-93 lo termina en el tick siguiente sin aviso (world.ts:685; O-26). null: ninguna, y entonces
  // un attack sin reflejo es perdido
  private cancelReason(targetId: string, own: ShipSnapshot | undefined, t: number): string | null {
    const target = this.ships.get(targetId);
    if (!target) return 'el objetivo salió del mundo o del área de interés';
    if (target.st !== 'alive') return 'el objetivo está hundido o hundiéndose';
    if (!own || own.st !== 'alive') return 'el atacante está hundido';
    if (target.k === 'player' && zoneProtected(target, t)) return 'el objetivo está en la zona segura';
    if (target.k === 'player' && target.pu > t) return 'el objetivo está protegido';
    if (target.k === 'player' && zoneProtected(own, t)) return 'el atacante está en la zona segura';
    if (distance(own, target) > ATTACK_MAX_DISTANCE) return 'están a más de 200 m';
    return null;
  }

  // ---- Comportamiento (como mucho una orden por decisión: ≤ 4/s, y en la práctica 1–2/s) ----

  private decide(): void {
    if (!this.welcome || this.stopping || this.quiet || !this.socket?.connected) return;
    const now = performance.now();
    this.expire(now);
    if (this.me?.death) {
      this.combatFoe = null; // hundido: el combate de O-265 acaba
      if (!this.pending && this.serverNow(now) >= this.me.death.respawnAt + 0.1) this.emit(C2S.respawn, undefined, { kind: 'respawn' });
      return;
    }
    const own = this.own();
    if (!own || own.st !== 'alive') {
      this.combatFoe = null;
      return;
    }
    if (this.homing) return this.goHome(own, now);
    if (this.measuredStop(own, now)) return;
    if (this.forceRefusal(now)) return; // también reparando o de camino al puerto: la ventana del enfriamiento dura 29 s
    if (this.manageAmmo(own, now)) return;

    const hp = own.hp / own.mhp;
    const foe = this.combatFoeShip(own);
    const target = foe ?? this.pickTarget(own, now); // O-265: mientras dure ese combate, el objetivo es su atacante
    const fightingPlayer = this.role === 'pvp' && !!own.t && this.ships.get(own.t)?.k === 'player';
    if (own.r) {
      // Reparando hasta el 80 %. El de PvP responde si un jugador le ataca (atacar cancela la reparación)
      const attacker = this.role === 'pvp' ? [...this.ships.values()].find((s) => s.k === 'player' && s.t === own.id && s.st === 'alive') : undefined;
      if (attacker && this.canAttackNow(own, attacker, now)) return this.attack(attacker);
      // O-265: el de PvE, si la reparación no avanza bajo fuego, responde al atacante más cercano
      const stalledFoe = this.role === 'pve' && this.repairStalled(own, now) ? this.closestAttacker(own, now) : undefined;
      if (stalledFoe) {
        this.combatFoe = stalledFoe.id;
        return this.attack(stalledFoe);
      }
      if (hp >= REPAIR_UNTIL && this.pending?.kind !== 'repair' && now >= this.nextMoveAt) this.moveTo(this.roam(own)); // navegar deja de reparar
      return;
    }
    if (hp < REPAIR_BELOW && !fightingPlayer && !foe) {
      if (!this.pending) this.emit(C2S.repair, { on: true }, { kind: 'repair', repairWas: own.r });
      return;
    }
    // Compras, sin un objetivo atacado: con ≥ 300 de oro, al puerto, a por el lote de lo que gastó (O-259; sin ninguna
    // especial, antes la última que gastó, #151 H1) o, si no, lo más barato. Sin cargas de un poder (O-259), al puerto si le
    // sobra oro para los 2 lotes de poderes; y ya en el puerto (al zarpar o tras otra compra), el lote de lo que gastó con el
    // oro que tenga. Compra con el puerto abierto: con la marca de bajo fuego (E20) espera a que caduque, en vez de repetir un
    // buy que el servidor rechaza
    const inPort = distance(own, PORT) <= SAFE_ZONE_RADIUS - 10;
    if (!this.buying && this.me && !own.t) {
      const lot = spentLot(this.me, this.lastSpentAmmo);
      const powerSpent = POWER_IDS.some((p) => this.me!.stock[p] === 0);
      if (this.me.gold >= BUY_FROM_GOLD) this.buying = lot ?? cheapestAffordable(this.me);
      else if (lot && (inPort || (powerSpent && this.me.gold >= RESTOCK_FROM_GOLD))) this.buying = lot;
    }
    if (this.buying) {
      if (inPort) {
        if (!this.pending && zoneProtected(own, this.serverNow(now))) {
          const b = this.buying;
          this.emit(C2S.buy, b.ship ? { itemId: b.itemId, ship: b.ship } : { itemId: b.itemId }, { kind: 'buy', item: b });
          if (b.stock) this.storeIntent('buy', b.stock.id, false);
        }
        return;
      }
      if (this.windTowards(own, PORT, now)) return;
      if (now >= this.nextMoveAt) this.moveTo(towards(PORT, own, 60));
      return;
    }
    if (own.t && this.useStores(now)) return;
    if (target) {
      if (own.t !== target.id && distance(own, target) <= ATTACK_RANGE && this.canAttackNow(own, target, now)) return this.attack(target);
      if (this.windTowards(own, target, now)) return;
      if (now >= this.nextMoveAt) this.moveTo(chasePoint(own, target));
      return;
    }
    if (now >= this.nextMoveAt) this.moveTo(this.roam(own));
  }

  // Pertrechos (1.4; GDD §7b): en combate, cada 5 s, un poder que tenga cargas y no esté en enfriamiento. Órdenes de carga, sin
  // medir: true si envió una
  private useStores(now: number): boolean {
    if (!this.me || now < this.nextStoresAt) return false;
    this.nextStoresAt = now + STORES_EVERY_MS;
    const t = this.serverNow(now);
    for (const power of ['powder', 'wind'] as const) {
      if (this.me.stock[power] >= 1 && (this.me.cd[power] ?? 0) <= t) {
        this.emit(C2S.usePower, { power }, null);
        this.storeIntent('usePower', power, false, true);
        return true;
      }
    }
    return false;
  }

  // Producto (oficial del #137, 2026-11-30): el de PvE usa también el Viento al navegar sin objetivo atacado a más de 150 m de
  // su destino (un objetivo o el puerto), si tiene cargas y no está en enfriamiento: lo que hace un jugador para llegar antes
  // (GDD §7b). Ningún usePower sin cargas o en enfriamiento. Comparte con useStores el ritmo de un poder cada 5 s, para no
  // repetirlo antes de que un frame traiga su enfriamiento. true si lo envió
  private windTowards(own: ShipSnapshot, dest: Vec2, now: number): boolean {
    if (this.role !== 'pve' || own.t || !this.me || now < this.nextStoresAt || distance(own, dest) <= WIND_FROM_M) return false;
    if (this.me.stock.wind < 1) {
      // O-303: el intento sin cargas va al informe, como mucho 1 cada 5 s; no se envía nada
      if (now >= this.nextWindMissAt) {
        this.nextWindMissAt = now + STORES_EVERY_MS;
        this.windWithoutChargesAt.push(this.since(now));
      }
      return false;
    }
    if ((this.me.cd.wind ?? 0) > this.serverNow(now)) return false;
    this.nextStoresAt = now + STORES_EVERY_MS;
    this.emit(C2S.usePower, { power: 'wind' }, null);
    this.storeIntent('usePower', 'wind', false, false);
    return true;
  }

  // O-259, opción A de producto: al empezar cada combate (con objetivo y la rasa cargada) carga la calibrada o, sin ella, la
  // ligera; al acabarlo (sin objetivo y con una especial cargada) vuelve a la rasa, que no gasta. #151 (H2): en combate, la
  // munición según la distancia al blanco. Como mucho 1 selectAmmo cada 10 s. true si envió uno
  private manageAmmo(own: ShipSnapshot, now: number): boolean {
    if (!this.me || now < this.nextAmmoAt) return false;
    const ammo = this.wantedAmmo(own, this.me);
    if (!ammo || ammo === this.me.am) return false;
    this.nextAmmoAt = now + AMMO_EVERY_MS;
    this.emit(C2S.selectAmmo, { ammo }, null);
    this.storeIntent('selectAmmo', ammo, false);
    return true;
  }

  // #151 (H2; GDD §7b): la ligera con el blanco entre el alcance de sus cañones y 15 m más; la calibrada, dentro del alcance;
  // cada una solo con cargas. Si ninguna toca y lleva la rasa, la de la opción A; si no, sigue con la que lleva. null: nada
  private wantedAmmo(own: ShipSnapshot, me: PlayerView): AmmoId | null {
    if (!own.t) return me.am !== NORMAL_AMMO ? NORMAL_AMMO : null;
    const target = this.ships.get(own.t);
    if (target) {
      const range = CANNON_LEVELS[activeLevels(me).cannons - 1].range;
      const d = distance(own, target);
      if (d <= range && me.stock.calibrated >= 1) return 'calibrated';
      if (d > range && d <= range + LIGHT_RANGE_BONUS && me.stock.light >= 1) return 'light';
    }
    return me.am === NORMAL_AMMO ? (SPECIAL_AMMO_IDS.find((a) => me.stock[a] >= 1) ?? null) : null;
  }

  // O-259: como mucho 1 vez por minuto, un usePower que el servidor rechaza a propósito con un texto de D146, que el bot tiene
  // que reconocer: el de un poder ya inactivo y en enfriamiento (powerCooldownText) o, si ningún poder está activo ni en
  // enfriamiento (opción C de producto), el de uno sin cargas (noChargesText). No cuenta como uso. true si envió uno
  private forceRefusal(now: number): boolean {
    if (!this.me || now < this.nextForcedAt) return false;
    const t = this.serverNow(now);
    const cd = this.me.cd;
    const cooling = POWER_IDS.find((p) => {
      const end = cd[p];
      return end !== undefined && t >= end - (POWER_COOLDOWN - POWER_DURATION) + FORCED_AFTER_ACTIVE_S && t <= end - FORCED_BEFORE_READY_S;
    });
    // serverNow va detrás de la hora del servidor, así que t ≥ fin del enfriamiento también lo es allí
    const idle = POWER_IDS.every((p) => cd[p] === undefined || t >= cd[p]!);
    const power = cooling ?? (idle ? POWER_IDS.find((p) => this.me!.stock[p] === 0) : undefined);
    if (!power) return false;
    this.nextForcedAt = now + FORCED_EVERY_MS;
    this.emit(C2S.usePower, { power }, null);
    this.storeIntent('usePower', power, true);
    return true;
  }

  private storeIntent(kind: StoreIntent['kind'], id: AmmoId | StockId, forced: boolean, combat?: boolean): void {
    this.storesSent.push({ at: this.since(), kind, id, forced, ...(combat === undefined ? {} : { combat }) });
  }

  // Con un attack medido en vuelo no se repite: un duplicado que llegase taparía la pérdida del primero (el mutante M2 del
  // arnés lo enseñó: con el 20 % de las órdenes descartadas salían 0 perdidas y respuestas de 285 ms). Con una reparación
  // medida en vuelo tampoco: atacar la desharía antes de verla
  private attack(target: ShipSnapshot): void {
    if (this.pending?.kind === 'repair' || this.pending?.kind === 'attack') return;
    this.emit(C2S.attack, { targetId: target.id }, this.pending ? null : { kind: 'attack', targetId: target.id });
  }

  // O-265: la vida en cada frame y cada decisión mientras repara (sin reparar, se vacía), con lo justo para mirar 10 s atrás
  private sampleRepair(own: ShipSnapshot, now: number): void {
    if (!own.r) {
      this.repairHp = [];
      return;
    }
    this.repairHp.push({ at: now, hp: own.hp });
    while (this.repairHp.length >= 2 && this.repairHp[1].at <= now - STALL_WINDOW_MS) this.repairHp.shift();
  }

  // O-265: ya lleva 10 s reparando y en los últimos 10 s la vida subió menos de 10 puntos de la máxima. Ventana móvil: se mira
  // en cada decisión, no solo a los 10 s del repair
  private repairStalled(own: ShipSnapshot, now: number): boolean {
    this.sampleRepair(own, now);
    const from = this.repairHp[0];
    return !!from && from.at <= now - STALL_WINDOW_MS && (own.hp - from.hp) / own.mhp < STALL_MIN_GAIN;
  }

  // O-265: un barco vivo, NPC o jugador, que lo tiene como objetivo y al que puede atacar ya; si hay varios, el más cercano
  private closestAttacker(own: ShipSnapshot, now: number): ShipSnapshot | undefined {
    let best: ShipSnapshot | undefined;
    for (const s of this.ships.values()) {
      if (s.id === own.id || s.st !== 'alive' || s.t !== own.id || !this.canAttackNow(own, s, now)) continue;
      if (!best || distance(own, s) < distance(own, best)) best = s;
    }
    return best;
  }

  // O-265: el combate con quien respondió al reparar dura hasta que uno de los dos se hunda, el atacante deje de tenerlo como
  // objetivo o se separen a más de 200 m (ATTACK_MAX_DISTANCE, AC-34)
  private combatFoeShip(own: ShipSnapshot): ShipSnapshot | undefined {
    if (!this.combatFoe) return undefined;
    const foe = this.ships.get(this.combatFoe);
    if (foe && foe.st === 'alive' && foe.t === own.id && distance(own, foe) <= ATTACK_MAX_DISTANCE) return foe;
    this.combatFoe = null;
    return undefined;
  }

  // El servidor solo deja atacar a un jugador si ninguno de los dos está protegido por la zona segura (fuera o bajo fuego)
  // ni por la reaparición (canAttack)
  private canAttackNow(own: ShipSnapshot, target: ShipSnapshot, now: number): boolean {
    if (target.k !== 'player') return true;
    const t = this.serverNow(now);
    return !zoneProtected(own, t) && !zoneProtected(target, t) && own.pu <= t && target.pu <= t;
  }

  private pickTarget(own: ShipSnapshot, now: number): ShipSnapshot | undefined {
    const t = this.serverNow(now);
    const alive = [...this.ships.values()].filter((s) => s.st === 'alive' && s.id !== own.id);
    const candidates =
      this.role === 'pvp'
        ? alive.filter((s) => s.k === 'player' && s.o !== this.cfg.userId && distance(s, PORT) > SAFE_ZONE_RADIUS && s.pu <= t)
        : alive.filter((s) => s.k === 'pirate' || s.k === 'merchant');
    let best: ShipSnapshot | undefined;
    for (const s of candidates) if (!best || distance(own, s) < distance(own, best)) best = s;
    return best;
  }

  // Sin objetivo: el de PvP recorre el anillo de fuera de la zona segura; el de PvE, su sector pirata
  private roam(own: ShipSnapshot): Vec2 {
    if (!this.roamTarget || distance(own, this.roamTarget) < 20) {
      const a = this.rng() * Math.PI * 2;
      if (this.role === 'pvp') {
        const r = SAFE_ZONE_RADIUS + 25 + this.rng() * 80;
        this.roamTarget = { x: Math.sin(a) * r, z: Math.cos(a) * r };
      } else {
        const s = PIRATE_SECTORS[(this.cfg.index - 1) % PIRATE_SECTORS.length];
        const q = (Math.PI / 2) * (0.15 + this.rng() * 0.7);
        const r = 260 + this.rng() * 120;
        this.roamTarget = { x: s.sx * Math.sin(q) * r, z: s.sz * Math.cos(q) * r };
      }
    }
    return this.roamTarget;
  }

  // Parada medida: stop, espera a velocidad 0 y moveTo; el primer frame con velocidad > 0 la refleja (AC-14 b)
  private measuredStop(own: ShipSnapshot, now: number): boolean {
    if (this.stopPhase === 'braking') {
      if (own.s === 0) {
        if (!this.pending) {
          this.moveTo(this.roam(own), true);
          this.stopPhase = 'moving';
        }
      } else if (now - this.stopStartedAt > STOP_TIMEOUT_MS) this.stopPhase = null;
      return true;
    }
    if (this.stopPhase === 'moving') {
      if (this.pending?.kind === 'moveTo') return true;
      this.stopPhase = null;
      return false;
    }
    if (now >= this.nextStopAt && !this.pending && !own.r && !this.buying) {
      this.emit(C2S.stop, undefined, null);
      this.stopPhase = 'braking';
      this.stopStartedAt = now;
      this.nextStopAt += STOP_EVERY_MS;
      return true;
    }
    return false;
  }

  // Fin de la corrida (O-257): todos al puerto, sin objetivo y parados, para comparar la BD con el último frame. La zona solo
  // protege a quien no está bajo fuego (E20): el bot suelta su objetivo (un ataque en curso sigue disparando, también desde
  // la zona) y espera a que caduque su marca; hasta entonces, a él le pueden seguir disparando y él puede hundirse
  private goHome(own: ShipSnapshot, now: number): void {
    this.checkReady(now);
    if (own.t && now >= this.nextCancelAt) {
      this.emit(C2S.cancelAttack, undefined, null);
      this.nextCancelAt = now + 1000;
      return;
    }
    if (distance(own, PORT) <= HOME_RADIUS) {
      if (own.s > 0 && now >= this.nextMoveAt) {
        this.emit(C2S.stop, undefined, null);
        this.nextMoveAt = now + 2000;
      }
      return;
    }
    if (now >= this.nextMoveAt) this.moveTo(towards(PORT, own, 50));
  }
}

// A 35 m del objetivo, en la recta hacia el bot. Contra un jugador, nunca dentro de la zona segura: desde dentro no se
// puede atacar y, con el objetivo pegado al borde, ese punto caía dentro y el bot se quedaba parado allí minutos enteros
// (AC-142: un 25 % del tiempo de los bots en la corrida de diagnóstico). Si cae dentro, se saca sobre la recta del puerto
function chasePoint(own: Vec2, target: ShipSnapshot): Vec2 {
  const p = towards(target, own, CHASE_DISTANCE);
  if (target.k !== 'player' || distance(p, PORT) >= CHASE_OUTSIDE_ZONE) return p;
  const from = distance(p, PORT) > 1 ? p : target;
  const k = CHASE_OUTSIDE_ZONE / distance(from, PORT);
  return { x: PORT.x + (from.x - PORT.x) * k, z: PORT.z + (from.z - PORT.z) * k };
}

// Punto a `gap` m de `to`, en la recta hacia `from`
function towards(to: Vec2, from: Vec2, gap: number): Vec2 {
  const a = headingTo(to, from);
  return { x: to.x + Math.sin(a) * gap, z: to.z + Math.cos(a) * gap };
}
