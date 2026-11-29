// El lector y el escritor del puente 1.3.x (`server/progress.ts` de la rama feat/ac-284-row-v4-bridge, d9c64e8, el PR #100),
// congelados para la 1.4: la vuelta atrás desde la 1.4 va al puente (GDD §13, «Lectura de las filas anteriores y vuelta
// atrás (1.4)»; BACKLOG AC-284 y AC-285), que lee la v: 4 y la vuelve a escribir con el mismo `stock`. Con este código, los
// tests prueban que el puente acepta y rechaza las mismas filas que la 1.4 (AC-282 c y AC-284 c) y que una partida va de la
// 1.4 al puente y vuelve sin perder nada. Desde `export interface SavedProgress` el código es el del puente sin cambios; las
// constantes, que allí venían de src/game/constants.ts y src/game/types.ts, van escritas aquí con sus valores para que este
// lector no cambie cuando la 1.4 toque esas listas
const GOLD_CAP = 999_999;
const MAX_UPGRADE_LEVEL = 3;
const XP_CAP = 9_999_999;
const PLAYER_SHIP_ORDER = ['sloop', 'brig', 'schooner', 'frigate', 'line'] as const;
type PlayerShipClass = (typeof PLAYER_SHIP_ORDER)[number];
const SHIP_FAMILIES = ['gb', 'es'] as const;
type ShipFamily = (typeof SHIP_FAMILIES)[number];
const NO_FAMILY = 'none';
type FamilyChoice = ShipFamily | typeof NO_FAMILY;
type UpgradeId = 'cannons' | 'hull' | 'sails';
type Upgrades = Record<UpgradeId, number>;
type ShipLevels = Partial<Record<PlayerShipClass, Upgrades>>;
const UPGRADE_LEVELS: Record<UpgradeId, unknown> = { cannons: null, hull: null, sails: null };

export interface SavedProgress {
  gold: number;
  xp: number;
  ships: ShipLevels; // al menos un barco; siempre con activeShip
  activeShip: PlayerShipClass;
  families: ShipFamily[]; // en el orden de SHIP_FAMILIES, sin repetidos
  family: FamilyChoice; // «none» o una de families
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

// Lo que trae la fila y el puente no juega, para volver a escribirlo tal cual: con qué versión se escribe y, en una v: 4,
// su `stock`. Una v: 1, v: 2 o v: 3, y un usuario nuevo, se escriben en v: 3 (NEW_ROW)
export type RowCarry = { v: 3 } | { v: 4; stock: RowStock };
export const NEW_ROW: RowCarry = Object.freeze({ v: 3 });

export interface ParsedRow {
  progress: SavedProgress;
  carry: RowCarry;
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

// Copia del progreso de un jugador (Player o PlayerView), sin referencias compartidas
export function progressOf(p: SavedProgress): SavedProgress {
  return { gold: p.gold, xp: p.xp, ships: orderedShips(p.ships), activeShip: p.activeShip, families: [...p.families], family: p.family };
}

// Lo que se escribe en la columna state (jsonb), con `families` en el orden de §6. Las claves de `ships` van en el orden de
// la tabla de ids, aunque Postgres guarde las de un objeto en el suyo (GDD §13). Con la versión que se leyó (AC-284 a y b):
// una v: 4 sigue en v: 4, con una copia del `stock` de la fila, sin quitar ni añadir claves; lo demás (y un usuario nuevo),
// en v: 3, como en la 1.3.0 (AC-218)
export function serializeProgress(p: SavedProgress, carry: RowCarry = NEW_ROW): ProgressRow {
  const ships: Record<string, Upgrades> = {};
  for (const [classId, levels] of Object.entries(orderedShips(p.ships))) ships[classId] = levels;
  const row: ProgressRowV3 = { v: 3, gold: p.gold, xp: p.xp, ships, activeShip: p.activeShip, families: SHIP_FAMILIES.filter((f) => p.families.includes(f)), family: p.family };
  return carry.v === 4 ? { ...row, v: 4, stock: { ...carry.stock } } : row;
}

// Huella de la fila que escribe `p` con `carry`, sin depender del orden de las claves de un objeto. persistence.ts reconoce
// con ella en la BD un intento suyo que venció en el cliente (O-42 b): con una v: 4, el `stock` también tiene que ser el
// suyo, porque otra versión pudo escribir el mismo progreso con otro
export function rowKey(p: SavedProgress, carry: RowCarry = NEW_ROW): string {
  return JSON.stringify(serializeProgress(p, carry), (_key, value: unknown) =>
    isPlainObject(value) ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]])) : value
  );
}

// Huella para saber si cambió algo desde la última escritura (cero escrituras en reposo). No depende del orden de las
// claves; lleva la XP (la de un coatacante que gana XP sin oro también se escribe), los niveles de cada barco y las familias
export function progressKey(p: SavedProgress): string {
  const ships = ROW_SHIPS.map((c) => {
    const levels = p.ships[c];
    return levels ? UPGRADE_IDS.map((id) => levels[id]) : null;
  });
  return JSON.stringify([p.gold, p.xp, ships, p.activeShip, SHIP_FAMILIES.map((f) => p.families.includes(f)), p.family]);
}

// Acepta exactamente las filas v: 1 de la 1.0, las v: 2 de la 1.1, las v: 3 de la 1.3 y las v: 4 de la 1.4, y rechaza las
// demás como registro corrupto (AC-131, AC-156, AC-282 c y GDD §13, «Se rechazan»). Una v: 1 o v: 2 pasa a v: 3 con la
// primera escritura de su jugador; una v: 4 sigue en v: 4, con su `stock` (AC-284)
export function parseRow(raw: unknown): ParsedRow | null {
  if (!isPlainObject(raw)) return null;
  if (raw.v === 4) return parseV4(raw);
  const progress = raw.v === 3 ? parseV3(raw) : parseLegacy(raw);
  return progress && { progress, carry: NEW_ROW };
}

// Solo el progreso que se juega
export function parseProgress(raw: unknown): SavedProgress | null {
  return parseRow(raw)?.progress ?? null;
}

// Una v: 4 (GDD §13, «Formato de la fila (1.4)»): las 7 claves de la v: 3 con sus reglas, y `stock`, un objeto con como
// mucho 16 claves, cada una con la forma de un id y un entero de 0 a 9 999. Se acepta una clave que este juego no conoce y
// no se rellenan las que faltan: el puente no juega pertrechos, solo los conserva (AC-282 d y e)
function parseV4(raw: Record<string, unknown>): ParsedRow | null {
  if (!hasExactKeys(raw, V4_KEYS)) return null;
  const { stock: rawStock, ...rest } = raw;
  const progress = parseV3({ ...rest, v: 3 });
  const stock = parseStock(rawStock);
  return progress && stock && { progress, carry: { v: 4, stock } };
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
function parseLegacy(raw: Record<string, unknown>): SavedProgress | null {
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

function parseV3(raw: Record<string, unknown>): SavedProgress | null {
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
