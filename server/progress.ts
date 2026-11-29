// Progreso que se guarda por usuario (AC-97, la XP de AC-155 y, desde la 1.3, las mejoras de cada barco y las familias de
// AC-218): oro, XP, barcos con sus niveles, barco activo, familias compradas y la que usa. La vida y la posición no se
// guardan (AC-129), y el nivel se calcula de la XP (AC-150). El parser es estricto, como protocol.ts: un registro que no
// pasa no se usa ni se sobrescribe (AC-131).
// Formato de la fila (GDD §13, «Formato de la fila (1.3)»): la 1.3 lee v: 1 (la de la 1.0, con 0 de XP), v: 2 (la de la
// 1.1) y v: 3, y siempre escribe v: 3. Una v: 1 o v: 2 entra con los niveles de su `upgrades` en cada barco de
// `ownedShips` y sin familia (Q35 y Q39; AC-219). Con las 5 clases jugables, ningún barco de la fila queda aparte.
// 1.4 (GDD §13, «Formato de la fila (1.4)» y «Lectura y escritura de la fila en la 1.4 y en la 1.3.x puente»; AC-282): lee
// v: 1 a v: 4 y siempre escribe v: 4, que es una v: 3 con `stock`, las cargas de los pertrechos. Una v: 1 a v: 3 entra con
// los pertrechos de bienvenida (STARTER_STOCK, AC-261 c) y pasa a v: 4 cuando su jugador escribe, sin migración SQL. Una v: 4
// entra con su `stock`: una clave conocida que falta cuenta como 0, y las que este juego no conoce se conservan al escribir
// y no se juegan (AC-282 d y e). Los rechazos son los del puente 1.3.x (PR #100), que tiene que estar en prod antes que la
// 1.4: los dos aceptan y rechazan las mismas filas (AC-282 c y AC-284 c; fixtures/progress-1.3.x.ts)
import {
  FamilyChoice,
  GOLD_CAP,
  MAX_UPGRADE_LEVEL,
  NO_FAMILY,
  PLAYER_SHIP_ORDER,
  PlayerShipClass,
  SHIP_FAMILIES,
  ShipFamily,
  STARTER_STOCK,
  STOCK_IDS,
  UPGRADE_LEVELS,
  UpgradeId,
  XP_CAP
} from '../src/game/constants';
import { ShipLevels, Stock, Upgrades } from '../src/game/types';

export interface SavedProgress {
  gold: number;
  xp: number;
  ships: ShipLevels; // al menos un barco; siempre con activeShip
  activeShip: PlayerShipClass;
  families: ShipFamily[]; // en el orden de SHIP_FAMILIES, sin repetidos
  family: FamilyChoice; // «none» o una de families
  stock: Stock; // las cargas de los 4 pertrechos y, de una v: 4, las claves que este juego no conoce (1.4)
}

// Ids de clase de la fila (GDD §13, «Ids de clase de la fila»), en el orden de esa tabla. Son los de la fila, no los de la
// simulación: una v: 1 solo admite los 3 de la 1.0 (AC-156)
const ROW_SHIPS: readonly PlayerShipClass[] = PLAYER_SHIP_ORDER;
const V1_SHIPS: readonly PlayerShipClass[] = ['sloop', 'brig', 'frigate'];

export interface ProgressRowV3 {
  v: 3;
  gold: number;
  xp: number;
  ships: Record<string, Upgrades>;
  activeShip: PlayerShipClass;
  families: ShipFamily[];
  family: FamilyChoice;
}
// La de la 1.4 (GDD §13, «Formato de la fila (1.4)»): las 7 claves de la v: 3 y `stock`, en ese orden
export interface ProgressRowV4 extends Omit<ProgressRowV3, 'v'> {
  v: 4;
  stock: RowStock;
}
export type ProgressRow = ProgressRowV3 | ProgressRowV4;

// Las cargas de cada pertrecho, tal como están en la fila: una clave por pertrecho, conocido o no (GDD §13, (a) a (c))
export type RowStock = Record<string, number>;

export interface ParsedRow {
  progress: SavedProgress;
  starter: boolean; // una v: 1 a v: 3: entra con los pertrechos de bienvenida (AC-261 c y f)
}

const V1_KEYS = ['v', 'gold', 'upgrades', 'ownedShips', 'activeShip'];
const V2_KEYS = [...V1_KEYS, 'xp'];
const V3_KEYS = ['v', 'gold', 'xp', 'ships', 'activeShip', 'families', 'family'];
const V4_KEYS = [...V3_KEYS, 'stock'];
// El formato de `stock` (GDD §13, «Formato de la fila (1.4)»), que no fija el catálogo: un id con esta forma, como mucho 16
// claves y en cada una un entero de 0 a 9 999. Los topes del juego (5 y 100) no son del formato: los aplica la compra de la 1.4
const STOCK_KEY = /^[a-z][a-z0-9]{1,15}$/;
const STOCK_MAX_KEYS = 16;
const STOCK_MAX = 9999;
const UPGRADE_IDS = Object.keys(UPGRADE_LEVELS) as UpgradeId[];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((k) => own.includes(k));
}

const isLevel = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_UPGRADE_LEVEL;
const isGold = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= GOLD_CAP;
const isXp = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= XP_CAP;
const isFamily = (f: unknown): f is ShipFamily => typeof f === 'string' && (SHIP_FAMILIES as readonly string[]).includes(f);
const hasOwn = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

// Exactamente { cannons, hull, sails }, enteros de 1 a 3
function parseLevels(raw: unknown): Upgrades | null {
  if (!isPlainObject(raw) || !hasExactKeys(raw, UPGRADE_IDS) || !UPGRADE_IDS.every((id) => isLevel(raw[id]))) return null;
  return Object.fromEntries(UPGRADE_IDS.map((id) => [id, raw[id]])) as Upgrades;
}

// Los barcos en el orden de la tabla de ids, cada uno con una copia de sus niveles
function orderedShips(ships: ShipLevels): ShipLevels {
  const out: ShipLevels = {};
  for (const classId of ROW_SHIPS) {
    const levels = ships[classId];
    if (levels) out[classId] = { cannons: levels.cannons, hull: levels.hull, sails: levels.sails };
  }
  return out;
}

// Las 4 del catálogo, en su orden y con las que falten a 0 (AC-282 e), y detrás las que este juego no conoce, tal cual
function orderedStock(stock: Partial<RowStock>): Stock {
  const out = {} as Stock;
  for (const id of STOCK_IDS) out[id] = stock[id] ?? 0;
  for (const [key, n] of Object.entries(stock)) if (!(STOCK_IDS as readonly string[]).includes(key) && n !== undefined) out[key] = n;
  return out;
}

// El `stock` que se escribe (O-199 y O-215): el de orderedStock mientras quepa en las 16 claves del formato (GDD §13, (b)). No
// cabe con una v: 4 de 13 o más claves que este juego no conoce y sin alguna de las 4. Entonces se omiten todas las claves a 0,
// conocidas o no, que no pierden nada porque una clave que falta cuenta como 0 (GDD §13, (c)). Si aun así no cabe, salen las
// que no conoce, desde la última en orden ASCII de la clave (por bytes: p0, p1, p10 … p15, p2 … p9), no desde la última de la
// fila: jsonb no conserva el orden de las claves, y así la fila escrita depende solo de las claves y sus valores (GDD §13, (d)).
// Eso solo pasa con más de 16 cargas distintas de 0: 16 en la fila y la compra de una conocida que faltaba. Las 4 conocidas
// nunca salen. Así, lo que escribe la 1.4 lo vuelven a leer la 1.4 y el puente
function rowStock(stock: Partial<RowStock>): RowStock {
  const all = orderedStock(stock);
  const keys = Object.keys(all);
  if (keys.length <= STOCK_MAX_KEYS) return all;
  const known = STOCK_IDS.filter((id) => all[id] > 0);
  // sort() sin comparador ordena por unidades UTF-16, que para estas claves (ASCII, STOCK_KEY) es el orden por bytes
  const unknown = keys.filter((key) => !(STOCK_IDS as readonly string[]).includes(key) && all[key] > 0).sort().slice(0, STOCK_MAX_KEYS - known.length);
  return Object.fromEntries([...known, ...unknown].map((key) => [key, all[key]]));
}

// Copia del progreso de un jugador (Player o PlayerView), sin referencias compartidas
export function progressOf(p: SavedProgress): SavedProgress {
  return { gold: p.gold, xp: p.xp, ships: orderedShips(p.ships), activeShip: p.activeShip, families: [...p.families], family: p.family, stock: orderedStock(p.stock) };
}

// Lo que se escribe en la columna state (jsonb): siempre v: 4 (AC-282 a), con `families` en el orden de §6 y el `stock` con
// las 4 del catálogo y las claves que no conoce (AC-282 d), en como mucho 16 claves (rowStock, O-199). Las claves de `ships`
// van en el orden de la tabla de ids, aunque Postgres guarde las de un objeto en el suyo (GDD §13)
export function serializeProgress(p: SavedProgress): ProgressRowV4 {
  const ships: Record<string, Upgrades> = {};
  for (const [classId, levels] of Object.entries(orderedShips(p.ships))) ships[classId] = levels;
  return { v: 4, gold: p.gold, xp: p.xp, ships, activeShip: p.activeShip, families: SHIP_FAMILIES.filter((f) => p.families.includes(f)), family: p.family, stock: rowStock(p.stock) };
}

// Huella para saber si cambió algo desde la última escritura (cero escrituras en reposo). No depende del orden de las
// claves; lleva la XP (la de un coatacante que gana XP sin oro también se escribe), los niveles de cada barco, las familias y,
// desde la 1.4, las cargas (gastarlas se escribe como el oro, en ≤ 5 s y al desconectarse: AC-282 b)
export function progressKey(p: SavedProgress): string {
  const ships = ROW_SHIPS.map((c) => {
    const levels = p.ships[c];
    return levels ? UPGRADE_IDS.map((id) => levels[id]) : null;
  });
  const stock = Object.entries(orderedStock(p.stock)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([p.gold, p.xp, ships, p.activeShip, SHIP_FAMILIES.map((f) => p.families.includes(f)), p.family, stock]);
}

// La huella de la fila tal como se escribe (O-42 b y O-216): la de progressKey con el `stock` que deja rowStock. Con el
// `stock` recortado, la fila no lleva las claves omitidas y la fila releída no da la progressKey de la memoria, pero sí esta:
// releída, vuelve a dar el mismo `stock` escrito (las conocidas que faltan cuentan como 0)
export function writtenKey(p: SavedProgress): string {
  return progressKey({ ...p, stock: orderedStock(rowStock(p.stock)) });
}

// Acepta exactamente las filas v: 1 de la 1.0, las v: 2 de la 1.1, las v: 3 de la 1.3 y las v: 4 de la 1.4, y rechaza las
// demás como registro corrupto (AC-131, AC-156, AC-282 c y GDD §13, «Se rechazan»). Una v: 1 a v: 3 entra con los pertrechos
// de bienvenida (AC-261 c); una v: 4, con su `stock` (AC-261 e), también si está todo a 0
export function parseRow(raw: unknown): ParsedRow | null {
  if (!isPlainObject(raw)) return null;
  if (raw.v === 4) return parseV4(raw);
  const progress = raw.v === 3 ? parseV3(raw) : parseLegacy(raw);
  return progress && { progress: { ...progress, stock: { ...STARTER_STOCK } }, starter: true };
}

// Solo el progreso que se juega
export function parseProgress(raw: unknown): SavedProgress | null {
  return parseRow(raw)?.progress ?? null;
}

// Una v: 4 (GDD §13, «Formato de la fila (1.4)»): las 7 claves de la v: 3 con sus reglas, y `stock`, un objeto con como
// mucho 16 claves, cada una con la forma de un id y un entero de 0 a 9 999. Se acepta una clave que este juego no conoce, y
// una conocida que falta cuenta como 0 (AC-282 d y e). Los topes del juego (5 y 100) no son del formato (AC-282 f)
function parseV4(raw: Record<string, unknown>): ParsedRow | null {
  if (!hasExactKeys(raw, V4_KEYS)) return null;
  const { stock: rawStock, ...rest } = raw;
  const progress = parseV3({ ...rest, v: 3 });
  const stock = parseStock(rawStock);
  return progress && stock && { progress: { ...progress, stock: orderedStock(stock) }, starter: false };
}

// Una copia, con las claves en el orden de la fila
function parseStock(raw: unknown): RowStock | null {
  if (!isPlainObject(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length > STOCK_MAX_KEYS) return null;
  for (const key of keys) {
    const n = raw[key];
    if (!STOCK_KEY.test(key) || !Number.isInteger(n) || (n as number) < 0 || (n as number) > STOCK_MAX) return null;
  }
  return Object.fromEntries(keys.map((key) => [key, raw[key] as number]));
}

// Una v: 1 de la 1.0 o una v: 2 de la 1.1
function parseLegacy(raw: Record<string, unknown>): Omit<SavedProgress, 'stock'> | null {
  if (raw.v !== 1 && raw.v !== 2) return null;
  const v2 = raw.v === 2;
  if (!hasExactKeys(raw, v2 ? V2_KEYS : V1_KEYS)) return null;
  const rowShips: readonly string[] = v2 ? ROW_SHIPS : V1_SHIPS;
  const isShip = (s: unknown): s is PlayerShipClass => typeof s === 'string' && rowShips.includes(s);
  const { gold, upgrades, ownedShips, activeShip, xp } = raw;
  if (!isGold(gold)) return null;
  const levels = parseLevels(upgrades);
  if (!levels) return null;
  if (!Array.isArray(ownedShips) || ownedShips.length === 0 || !ownedShips.every(isShip)) return null;
  if (new Set(ownedShips).size !== ownedShips.length) return null;
  if (!isShip(activeShip) || !ownedShips.includes(activeShip)) return null;
  if (v2 && !isXp(xp)) return null;
  // Cada barco de la fila recibe los 3 niveles de `upgrades` (Q35), sin familia (Q39). El activo se conserva: con las 5
  // clases jugables, también la Goleta y el Navío (AC-226 a)
  const ships: ShipLevels = {};
  for (const classId of ownedShips) ships[classId] = { ...levels };
  return { gold: gold as number, xp: v2 ? (xp as number) : 0, ships: orderedShips(ships), activeShip, families: [], family: NO_FAMILY };
}

function parseV3(raw: Record<string, unknown>): Omit<SavedProgress, 'stock'> | null {
  if (!hasExactKeys(raw, V3_KEYS)) return null;
  const { gold, xp, ships: rawShips, activeShip, families, family } = raw;
  if (!isGold(gold) || !isXp(xp)) return null;
  if (!isPlainObject(rawShips)) return null;
  const keys = Object.keys(rawShips);
  if (keys.length === 0) return null;
  const ships: ShipLevels = {};
  for (const key of keys) {
    if (!(ROW_SHIPS as readonly string[]).includes(key)) return null;
    const levels = parseLevels(rawShips[key]);
    if (!levels) return null;
    ships[key as PlayerShipClass] = levels;
  }
  if (typeof activeShip !== 'string' || !hasOwn(ships, activeShip)) return null;
  if (!Array.isArray(families) || !families.every(isFamily) || new Set(families).size !== families.length) return null;
  if (family !== NO_FAMILY && !(isFamily(family) && families.includes(family))) return null;
  return {
    gold: gold as number,
    xp: xp as number,
    ships: orderedShips(ships),
    activeShip: activeShip as PlayerShipClass,
    families: SHIP_FAMILIES.filter((f) => families.includes(f)),
    family: family as FamilyChoice
  };
}
