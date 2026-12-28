// Simulación autoritativa del mundo (GDD §4–§12). TypeScript puro y determinista: sin React, three.js,
// sockets, Date ni Math.random (todo el azar sale de world.rng y, el del Galeón del tesoro, de world.galleon.rng).
import {
  AGGRESSOR_WINDOW,
  AmmoId,
  ARRIVE_DISTANCE,
  ATTACK_MAX_DISTANCE,
  CANNONBALL_SPEED,
  CANNON_LEVELS,
  CAPTAIN_ARC_FLIP_GAIN,
  CAPTAIN_ARC_SAMPLES,
  CAPTAIN_ARC_STEP,
  CAPTAIN_CLASS,
  CAPTAIN_FLIP_MIN_INTERVAL,
  CAPTAIN_KILLS_TO_SPAWN,
  CAPTAIN_LAIR_RADIUS,
  CAPTAIN_SPAWN_MIN_PLAYER_DISTANCE,
  CannonStats,
  DEATH_COUNTDOWN,
  RESPAWN_CLOCK_TOLERANCE,
  DEATH_GOLD_PENALTY,
  DISCONNECT_GRACE,
  FAMILY_PRICE,
  FamilyChoice,
  NO_FAMILY,
  NORMAL_AMMO,
  GALLEON_CLASS,
  GALLEON_ROUTE,
  GALLEON_SPAWN_MIN_PLAYER_DISTANCE,
  GOLD_CAP,
  GUNBOATS_PER_SECTOR,
  GUNBOAT_CLASS,
  GUNBOAT_RING,
  HOSTILE_AI,
  ORBIT_LEAD,
  HostileAiStats,
  IslandDef,
  MAP_1_0,
  MOORING_AXIS,
  MapDef,
  Mooring,
  LOOT_DAMAGE_WINDOW,
  MAX_UPGRADE_LEVEL,
  MERCHANT_FLEE_TIME,
  MERCHANT_RING,
  navClearance,
  PIVOT_MIN_ANGLE,
  PIVOT_SPEED,
  PIVOT_ZONE,
  NAV_REPLAN_TICKS,
  NAV_REPLAN_HULL_SLACK,
  MERCHANT_ROUTE_POINTS,
  NAV_LIMIT,
  NPC_POPULATION,
  NPC_POPULATION_I2,
  NPC_RESPAWN_MIN_PLAYER_DISTANCE,
  PIRATES_PER_SECTOR,
  PIRATES_PER_SECTOR_I2,
  PIRATE_PATROL_WAIT,
  PIRATE_PORT_EXCLUSION,
  PIRATE_RETURN_ARRIVE,
  PIRATE_RING,
  PIRATE_SECTORS,
  PLAYER_SHIP_ORDER,
  PORT_POSITION,
  POWER_COOLDOWN,
  POWER_DURATION,
  POWER_IDS,
  PowerId,
  PVP_ENABLED,
  PVP_XP,
  PlayerShipClass,
  REPAIR_MAX_SPEED,
  REPAIR_RATE,
  REPAIR_RATE_UNDER_FIRE,
  REPAIR_TICK,
  REPAIR_UNDER_FIRE_WINDOW,
  RESPAWN_FALLBACK,
  RESPAWN_RING,
  SAFE_ZONE_RADIUS,
  SHIP_CLASSES,
  SHIP_FAMILIES,
  SHIP_MIN_LEVEL,
  ShipFamily,
  SINKING_TIME,
  SPAWN_PROTECTION,
  STARTING_GOLD,
  STARTING_SHIP,
  STARTER_STOCK,
  STOCK_IDS,
  StockId,
  ShipClassStats,
  THREAT_WINDOW,
  TURN_FACTORS,
  UNDER_FIRE_WINDOW,
  UPGRADE_LEVELS,
  UpgradeId,
  upgradePrice,
  WIND_SPEED_FACTOR,
  WRECK_LIFETIME,
  WRECK_PICKUP_RADIUS
} from './constants';
import { Navigator, routeTo, segmentPointDistance } from './nav';
import { DamageEntry, GameEvent, NpcAi, Player, PlayerView, Ship, ShipSnapshot, Stock, World } from './types';
import { Vec2, angleDelta, createRng, distance, forward, headingTo, normalizeAngle } from './vec';
import { BASE_LEVELS, effectiveRange, levelsOf, maxHpFor, stockLot, stockMax, stockPrice, volleyAccuracy, volleyDamage } from './stats';
import { creditNpcXp, creditPvpXp, levelOf, levelRequirement, npcXp } from './xp';
import { noChargesText, NOT_AFLOAT_TEXT, powerActiveText, powerCooldownText, powerSeconds, stockFullText } from './pertrechos-texts';

export const navigator = new Navigator(MAP_1_0.islands);
const navigators = new WeakMap<IslandDef[], Navigator>([[MAP_1_0.islands, navigator]]);
// Márgenes y radios de colisión de todas las clases: sus grafos y cruces se preparan al crear el mundo, no en el tick de la
// primera ruta o del primer contacto con la costa (AC-171)
const NAV_CLEARANCES = [...new Set(Object.keys(SHIP_CLASSES).map(navClearance))];
const COLLISION_RADII = [...new Set(Object.values(SHIP_CLASSES).map((c) => c.radius))];

// El navegador del mapa del mundo: uno por lista de islas, así los mundos del mismo mapa comparten grafos y cruces
export function navigatorOf(world: World): Navigator {
  let nav = navigators.get(world.islands);
  if (!nav) {
    nav = new Navigator(world.islands);
    navigators.set(world.islands, nav);
  }
  return nav;
}
const EPS = 1e-6;

export interface CreateWorldOptions {
  seed?: number;
  spawnNpcs?: boolean;
  i2?: boolean; // AC-187: apagado por defecto, la base de los tests (E-1); el servidor lo enciende salvo SEA_BATTLE_I2=0 (AC-210)
  // Galeón del tesoro (AC-306): s de espera entre uno y otro, o ∞ para que solo salga a mano. Sin la opción o con 0, apagado: la
  // base de los tests. El servidor lo enciende con GALLEON_PERIOD (server/features.ts)
  galleon?: number;
  map?: MapDef; // por defecto, el de la 1.0, la base de los tests (E-1); el servidor pone el de la 1.1 (MAP_1_1) salvo SEA_BATTLE_MAP=1.0
}

// Separa el azar del Galeón del del mundo, que sale de la misma semilla
const GALLEON_SEED_SALT = 0x6a1e0;

export function createWorld(options: CreateWorldOptions = {}): World {
  const map = options.map ?? MAP_1_0;
  const seed = options.seed ?? 1;
  const world: World = {
    time: 0,
    tick: 0,
    ships: new Map(),
    players: new Map(),
    projectiles: [],
    wrecks: [],
    islands: map.islands,
    moorings: map.moorings,
    events: [],
    rng: createRng(seed),
    nextId: 1,
    killsSinceBoss: 0,
    galleon: options.galleon ? { wait: options.galleon, nextAt: options.galleon, rng: createRng(seed ^ GALLEON_SEED_SALT) } : null,
    i2: options.i2 ?? false,
    xpPairs: new Map(),
    pvpLog: []
  };
  navigatorOf(world).prepare(NAV_CLEARANCES, COLLISION_RADII);
  if (options.spawnNpcs !== false) {
    // AC-51: con el I2 encendido, 1 cañonera por sector en lugar de 1 de sus piratas; apagado, la población de la 1.0
    const pirates = world.i2 ? PIRATES_PER_SECTOR_I2 : PIRATES_PER_SECTOR;
    PIRATE_SECTORS.forEach((_, sector) => {
      for (let i = 0; i < pirates; i++) spawnPirate(world, sector);
    });
    if (world.i2) {
      PIRATE_SECTORS.forEach((_, sector) => {
        for (let i = 0; i < GUNBOATS_PER_SECTOR; i++) spawnGunboat(world, sector);
      });
    }
    const merchants = world.i2 ? NPC_POPULATION_I2.merchant : NPC_POPULATION.merchant;
    for (let i = 0; i < merchants; i++) spawnMerchant(world);
  }
  return world;
}

// Las clases de NPC que pueden salir en este mundo, para la bienvenida (BACKLOG :425-:427): el cliente solo baja en segundo
// plano los modelos de los barcos que puede ver. La Cañonera y el Capitán, solo con el I2, que es la única compuerta de
// spawnGunboat y spawnCaptain (AC-187); el Galeón, solo si está encendido (AC-307 f)
export function npcClasses(world: World): string[] {
  return ['pirate', 'merchant', ...(world.i2 ? [GUNBOAT_CLASS, CAPTAIN_CLASS] : []), ...(world.galleon ? [GALLEON_CLASS] : [])];
}

// ---------- Utilidades de reglas ----------

const rand = (world: World, min: number, max: number) => min + world.rng() * (max - min);

export function classOf(ship: Ship): ShipClassStats {
  return SHIP_CLASSES[ship.classId];
}

export function playerOf(world: World, ship: Ship): Player | undefined {
  return ship.ownerId ? world.players.get(ship.ownerId) : undefined;
}

export function cannonOf(world: World, ship: Ship): CannonStats | null {
  const player = playerOf(world, ship);
  if (player) return CANNON_LEVELS[levelsOf(player, ship.classId).cannons - 1]; // los niveles de ese barco (1.3; §11)
  return classOf(ship).cannon;
}

// La velocidad máxima con las Velas del barco y, con el Viento a favor activo, × 1,25 (1.4; GDD §7b). Giro, aceleración y
// frenado no cambian
export function maxSpeedOf(world: World, ship: Ship): number {
  const player = playerOf(world, ship);
  if (!player) return classOf(ship).maxSpeed;
  const mult = UPGRADE_LEVELS.sails.multipliers[levelsOf(player, ship.classId).sails - 1] * (isPowerActive(world, player, 'wind') ? WIND_SPEED_FACTOR : 1);
  return classOf(ship).maxSpeed * mult;
}

// ---------- Pertrechos (1.4; GDD §7b) ----------

// Un poder vale mientras world.time < activación + 15 s. Con épsilon, como la recarga: world.time se acumula en pasos de dt y
// el tick nominal de t0 + 15 puede caer a una millonésima por debajo
export function isPowerActive(world: World, player: Player, power: PowerId): boolean {
  return world.time < (player.powerEnd[power] ?? -Infinity) - EPS;
}

// La munición con la que sale la próxima andanada: la cargada, si le quedan cargas; si no, la rasa (GDD §7b, «Gasto»)
export function loadedAmmo(player: Player | undefined): AmmoId {
  if (!player || player.ammo === NORMAL_AMMO) return NORMAL_AMMO;
  return (player.stock[player.ammo] ?? 0) >= 1 ? player.ammo : NORMAL_AMMO;
}

// Las cargas de los 4 pertrechos, con las claves que falten a 0 y las que el juego no conoce aparte (se conservan)
export function stockWith(stock: Partial<Record<string, number>>): Stock {
  const out = { ...stock } as Stock;
  for (const id of STOCK_IDS) out[id] = stock[id] ?? 0;
  return out;
}

// El punto más cercano de una lista; en un empate, el primero
function nearestIndex(points: readonly Vec2[], pos: Vec2): number {
  let nearest = 0;
  points.forEach((p, i) => {
    if (distance(p, pos) < distance(points[nearest], pos)) nearest = i;
  });
  return nearest;
}

// La vida máxima con el casco vive en stats.ts, que el cliente puede importar sin el grafo de rutas (AC-189)
export { maxHpFor };

export function isInSafeZone(pos: Vec2): boolean {
  return distance(pos, PORT_POSITION) <= SAFE_ZONE_RADIUS;
}

export function isProtected(world: World, ship: Ship): boolean {
  return ship.protectedUntil > world.time;
}

// Bajo fuego (§11, 1.3): durante UNDER_FIRE_WINDOW s desde la última andanada que disparó o que le dispararon
export function isUnderFire(world: World, ship: Ship): boolean {
  return ship.underFireUntil > world.time;
}

// Protegido por la zona segura (§11, 1.3): dentro de los 110 m y sin estar bajo fuego. Es la zona de las reglas de combate;
// isInSafeZone queda para lo que solo mira el lugar
export function isZoneProtected(world: World, ship: Ship): boolean {
  return isInSafeZone(ship.pos) && !isUnderFire(world, ship);
}

// El astillero y el cambio de barco (§11, AC-252): solo donde la zona protege
export function canUsePort(world: World, ship: Ship): boolean {
  return isZoneProtected(world, ship);
}

// Motivo del rechazo con el puerto cerrado: dentro de la zona solo puede ser por estar bajo fuego; fuera, el de siempre de
// cada intención. Texto provisional del GDD §11 (el final es de game-ux)
export const PORT_UNDER_FIRE_TEXT = `Bajo fuego: el puerto abre tras ${UNDER_FIRE_WINDOW} s sin disparos`;
export function portClosedReason(ship: Ship, outside: string): string {
  return isInSafeZone(ship.pos) ? PORT_UNDER_FIRE_TEXT : outside;
}

// Una andanada lanzada marca al tirador y al blanco, si son jugadores: nunca acorta la marca (§11, AC-240)
function markUnderFire(world: World, ship: Ship): void {
  if (ship.kind === 'player') ship.underFireUntil = Math.max(ship.underFireUntil, world.time + UNDER_FIRE_WINDOW);
}

export function isAlive(ship: Ship | undefined): ship is Ship {
  return !!ship && ship.state === 'alive';
}

// Un jugador al que un pirata o PvP puede atacar: a flote, sin la protección de la zona segura (fuera o bajo fuego, §11) y
// sin protección. Un barco desconectado sigue siendo atacable durante el margen de reconexión (AC-96).
export function isAttackablePlayer(world: World, ship: Ship): boolean {
  return ship.kind === 'player' && isAlive(ship) && !isZoneProtected(world, ship) && !isProtected(world, ship);
}

export function canAttack(world: World, attacker: Ship, target: Ship): boolean {
  if (!isAlive(attacker) || !isAlive(target) || attacker.id === target.id) return false;
  if (!cannonOf(world, attacker)) return false;
  // El Galeón, el único pasivo con cañones, elige entre sus agresores (galleonTarget); aquí, la regla de todos
  if (attacker.kind !== 'player') return isAttackablePlayer(world, target);
  if (target.kind === 'player') {
    return PVP_ENABLED && isAttackablePlayer(world, target) && !isZoneProtected(world, attacker) && !isProtected(world, attacker);
  }
  return true;
}

// Oro que pierde un jugador al hundirse (§10)
export function deathPenalty(gold: number): number {
  return Math.floor(gold * DEATH_GOLD_PENALTY);
}

function addGold(player: Player, amount: number): void {
  player.gold = Math.max(0, Math.min(GOLD_CAP, player.gold + amount));
}

// ---------- Generación de NPC ----------

function farFromPlayers(world: World, pos: Vec2): boolean {
  for (const s of world.ships.values()) {
    if (s.kind === 'player' && s.state !== 'dead' && distance(s.pos, pos) < NPC_RESPAWN_MIN_PLAYER_DISTANCE) return false;
  }
  return true;
}

// Punto válido para aparecer o planificar: dentro del límite y fuera del margen de navegación (§6)
function navigableFor(world: World, pos: Vec2, clearance: number): boolean {
  return navigatorOf(world).navigable(pos, clearance);
}

// Punto de aparición de un hostil en su sector: el anillo pirata o, la cañonera, el suyo (§9)
function pirateSpot(world: World, sector: number, checkPlayers: boolean, classId = 'pirate'): Vec2 {
  const { sx, sz } = PIRATE_SECTORS[sector];
  const radius = navClearance(classId);
  const ring = classId === GUNBOAT_CLASS ? GUNBOAT_RING : PIRATE_RING;
  let fallback: Vec2 | null = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    const a = rand(world, 0.12, Math.PI / 2 - 0.12);
    const r = rand(world, ring.min, ring.max);
    const p = { x: Math.cos(a) * r * sx, z: Math.sin(a) * r * sz };
    if (!navigableFor(world, p, radius)) continue;
    fallback ??= p;
    if (!checkPlayers || farFromPlayers(world, p)) return p;
  }
  // Último recurso: el agua más cercana a (±380, ±380). En la 1.0 ese punto ya es navegable y sale tal cual; en la 1.1 cae
  // dentro de la cala de su sector (G1–G4), y sin esto el barco aparecería en la roca (C3)
  return fallback ?? navigatorOf(world).nearestNavigable({ x: sx * 380, z: sz * 380 }, radius);
}

function newShip(world: World, classId: string, name: string, ownerId: string | null, pos: Vec2, heading: number): Ship {
  const stats = SHIP_CLASSES[classId];
  return {
    id: `ship-${world.nextId++}`,
    kind: stats.kind,
    classId,
    name,
    ownerId,
    pos: { ...pos },
    heading,
    speed: 0,
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    state: 'alive',
    stateTimer: 0,
    destination: null,
    path: [],
    attackTargetId: null,
    reload: 0,
    repairing: false,
    repairClock: 0,
    lastDamagedAt: -Infinity,
    damage: [],
    protectedUntil: 0,
    underFireUntil: -Infinity,
    ai: null,
    disconnectedAt: null
  };
}

function spawnHostile(world: World, classId: string, sector: number): Ship {
  const pos = pirateSpot(world, sector, true, classId);
  const ship = newShip(world, classId, SHIP_CLASSES[classId].label, null, pos, rand(world, 0, Math.PI * 2));
  ship.ai = { state: 'patrol', origin: { ...pos }, sector, wait: rand(world, 0, 2), targetId: null, route: [], routeIndex: 0, fleeUntil: 0, threatId: null };
  world.ships.set(ship.id, ship);
  return ship;
}

export function spawnPirate(world: World, sector: number): Ship {
  return spawnHostile(world, 'pirate', sector);
}

// Cañonera pirata (§9, I2) en su anillo del sector. null con el I2 apagado (AC-187: nada del I2 en el mundo, como el Capitán)
export function spawnGunboat(world: World, sector: number): Ship | null {
  return world.i2 ? spawnHostile(world, GUNBOAT_CLASS, sector) : null;
}

// ---------- Capitán pirata (§9, I2) ----------

function isCaptain(ship: Ship): boolean {
  return ship.classId === CAPTAIN_CLASS;
}

// Capitán en el mundo (vivo o hundiéndose): nunca hay más de uno. Al terminar de hundirse sale del mundo
function captainOf(world: World): Ship | undefined {
  for (const s of world.ships.values()) if (isCaptain(s)) return s;
  return undefined;
}

// Sector pirata de un punto (§4): NE = (x+, z−), NO = (x−, z−), SO = (x−, z+), SE = (x+, z+)
function sectorAt(p: Vec2): number {
  return p.x > 0 ? (p.z < 0 ? 0 : 3) : p.z < 0 ? 1 : 2;
}

// Puntos del arco exterior (440 m) de un sector: primero el centro y luego hacia los lados, a pasos de 2,5°, sin salir del
// abanico de pirateSpot (0,12 rad de margen con los ejes)
const LAIR_OFFSETS = (() => {
  const step = (2.5 * Math.PI) / 180;
  const out = [0];
  for (let k = 1; k * step <= Math.PI / 4 - 0.12; k++) out.push(k * step, -k * step);
  return out;
})();

// Guarida (§9): sector pirata con menos jugadores (empate al azar, con la semilla), su punto exterior y, si está a menos
// de 150 m de un jugador, el punto libre más cercano del mismo arco; si el arco entero está ocupado, el siguiente sector
function captainLair(world: World): { pos: Vec2; sector: number } | null {
  const players = [...world.ships.values()].filter((s) => s.kind === 'player' && s.state !== 'dead');
  const counts = [0, 0, 0, 0];
  for (const p of players) counts[sectorAt(p.pos)]++;
  const order = counts.map((n, i) => ({ i, n, r: world.rng() })).sort((a, b) => a.n - b.n || a.r - b.r);
  const clearance = navClearance(CAPTAIN_CLASS);
  for (const { i } of order) {
    const { sx, sz } = PIRATE_SECTORS[i];
    for (const offset of LAIR_OFFSETS) {
      const a = Math.PI / 4 + offset;
      const pos = { x: Math.cos(a) * CAPTAIN_LAIR_RADIUS * sx, z: Math.sin(a) * CAPTAIN_LAIR_RADIUS * sz };
      if (!navigableFor(world, pos, clearance)) continue;
      if (players.every((p) => distance(p.pos, pos) >= CAPTAIN_SPAWN_MIN_PLAYER_DISTANCE)) return { pos, sector: i };
    }
  }
  return null;
}

// Hace aparecer al capitán en su guarida (o en `at`, solo escenarios y tests) y avisa a todos (AC-111). null con el I2
// apagado (AC-187: es la única compuerta, también para los escenarios), si ya hay uno o si ningún punto del arco exterior
// está a ≥ 150 m de todos los jugadores (se reintenta en el siguiente tick)
export function spawnCaptain(world: World, at?: Vec2): Ship | null {
  if (!world.i2 || captainOf(world)) return null;
  const lair = at ? { pos: { ...at }, sector: sectorAt(at) } : captainLair(world);
  if (!lair) return null;
  const ship = newShip(world, CAPTAIN_CLASS, SHIP_CLASSES[CAPTAIN_CLASS].label, null, lair.pos, rand(world, 0, Math.PI * 2));
  ship.ai = { state: 'patrol', origin: { ...lair.pos }, sector: lair.sector, wait: rand(world, 0, 2), targetId: null, route: [], routeIndex: 0, fleeUntil: 0, threatId: null };
  world.ships.set(ship.id, ship);
  world.events.push({ type: 'captain', shipId: ship.id, sector: PIRATE_SECTORS[lair.sector].id, pos: { ...lair.pos } });
  return ship;
}

// Aparición (AC-54): con 10 piratas o cañoneras hundidos desde su última muerte, si no hay ninguno
function updateCaptain(world: World): void {
  if (world.killsSinceBoss >= CAPTAIN_KILLS_TO_SPAWN) spawnCaptain(world);
}

// ---------- Galeón del tesoro (§9, 1.6) ----------

function isGalleon(ship: Ship): boolean {
  return ship.classId === GALLEON_CLASS;
}

// De los 8 puntos de su ruta, el que tiene más lejos a su jugador más cercano; en un empate o sin jugadores, al azar con su
// propio generador. null si ninguno está a ≥ 150 m de todos (se reintenta en el siguiente tick)
function galleonStart(world: World, rng: () => number): number | null {
  const players = [...world.ships.values()].filter((s) => s.kind === 'player' && s.state !== 'dead');
  const nearest = GALLEON_ROUTE.map((p) => Math.min(...players.map((s) => distance(s.pos, p)))); // sin jugadores, ∞
  const best = Math.max(...nearest);
  if (best < GALLEON_SPAWN_MIN_PLAYER_DISTANCE) return null;
  const tied = nearest.flatMap((d, k) => (d >= best - EPS ? [k] : []));
  return tied[Math.floor(rng() * tied.length)];
}

// Hace aparecer al Galeón en un punto de su ruta (o en `at`, solo escenarios y tests: la vuelta empieza en el punto más
// cercano) y avisa a todos (AC-166). null si está apagado, si ya hay uno, también hundiéndose, o si no hay punto libre
export function spawnGalleon(world: World, at?: Vec2): Ship | null {
  const clock = world.galleon;
  if (!clock || [...world.ships.values()].some(isGalleon)) return null;
  const first = at ? nearestIndex(GALLEON_ROUTE, at) : galleonStart(world, clock.rng);
  if (first === null) return null;
  const route = GALLEON_ROUTE.map((_, i) => ({ ...GALLEON_ROUTE[(first + i) % GALLEON_ROUTE.length] }));
  const pos = at ?? route[0];
  const ship = newShip(world, GALLEON_CLASS, SHIP_CLASSES[GALLEON_CLASS].label, null, pos, headingTo(pos, route[1]));
  ship.ai = { state: 'route', origin: { ...pos }, sector: -1, wait: 0, targetId: null, route, routeIndex: 1, fleeUntil: 0, threatId: null };
  world.ships.set(ship.id, ship);
  clock.nextAt = Infinity;
  world.events.push({ type: 'galleon', shipId: ship.id, sector: PIRATE_SECTORS[sectorAt(pos)].id, pos: { ...pos } });
  return ship;
}

function updateGalleonClock(world: World): void {
  if (world.galleon && world.time >= world.galleon.nextAt - EPS) spawnGalleon(world);
}

// Se hundió o escapó: el siguiente sale al cabo de la espera, contada desde ahora
function restartGalleonClock(world: World): void {
  if (world.galleon) world.galleon.nextAt = world.time + world.galleon.wait;
}

// Agresor (AC-167): el jugador que le hizo daño en los últimos 15 s
function aggressors(world: World, ship: Ship): DamageEntry[] {
  return ship.damage.filter((d) => world.time - d.at <= AGGRESSOR_WINDOW + EPS);
}

// A quién dispara: de los agresores atacables a tiro, el que más daño acumula de los que le dieron en los últimos 10 s, como el
// pirata; si no hay, el más cercano. No conserva el objetivo de antes
function galleonTarget(world: World, ship: Ship): Ship | null {
  const range = cannonOf(world, ship)!.range;
  const inRange = aggressors(world, ship).flatMap((d) => {
    const s = world.ships.get(d.shipId);
    return s && isAttackablePlayer(world, s) && distance(s.pos, ship.pos) <= range ? [{ d, s }] : [];
  });
  const recent = inRange.filter(({ d }) => world.time - d.at <= THREAT_WINDOW + EPS).sort((a, b) => b.d.amount - a.d.amount);
  if (recent.length > 0) return recent[0].s;
  return inRange.sort((a, b) => distance(a.s.pos, ship.pos) - distance(b.s.pos, ship.pos))[0]?.s ?? null;
}

// Recorre los 8 puntos y vuelve al primero sin parar en ninguno: pasa al siguiente a su radio de colisión, la distancia a la que
// moveShip salta los waypoints. Al cerrar la vuelta escapa, también en combate: sale del mundo sin dar nada (AC-166 d). Las
// andanadas en vuelo se pierden solas, porque updateProjectiles no encuentra al blanco o al tirador
function updateGalleon(world: World, ship: Ship): void {
  const ai = ship.ai!;
  const waypoint = () => ai.route[ai.routeIndex % ai.route.length];
  if (ship.anchored) {
    // escenarios de prueba: no navega ni escapa, y responde desde su puesto
  } else if (distance(ship.pos, waypoint()) <= classOf(ship).radius) {
    if (ai.routeIndex >= ai.route.length) {
      removeShip(world, ship);
      restartGalleonClock(world);
      world.events.push({ type: 'galleonGone', shipId: ship.id });
      return;
    }
    ai.routeIndex += 1;
    setDestination(world, ship, waypoint());
  } else if (!ship.destination) setDestination(world, ship, waypoint());
  ship.attackTargetId = galleonTarget(world, ship)?.id ?? null;
}

function merchantRoute(world: World): Vec2[] {
  const radius = navClearance('merchant');
  for (let attempt = 0; attempt < 60; attempt++) {
    const count = MERCHANT_ROUTE_POINTS.min + Math.floor(world.rng() * (MERCHANT_ROUTE_POINTS.max - MERCHANT_ROUTE_POINTS.min + 1));
    const base = rand(world, 0, Math.PI * 2);
    const span = rand(world, Math.PI * 0.35, Math.PI * 0.6);
    const out: Vec2[] = [];
    for (let i = 0; i < count; i++) {
      // Lazo cerrado: ida por un radio y vuelta por otro
      const t = i < count / 2 ? i / Math.max(1, count / 2 - 1) : (count - 1 - i) / Math.max(1, count / 2 - 1);
      const a = base + span * Math.min(1, t);
      const r = i < count / 2 ? rand(world, MERCHANT_RING.min + 10, 230) : rand(world, 250, MERCHANT_RING.max - 10);
      out.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
    }
    if (out.every((p) => navigableFor(world, p, radius))) return out;
  }
  return [{ x: 200, z: 0 }, { x: 0, z: 200 }, { x: -200, z: 0 }, { x: 0, z: -200 }];
}

export function spawnMerchant(world: World): Ship {
  let route = merchantRoute(world);
  for (let i = 0; i < 20 && !farFromPlayers(world, route[0]); i++) route = merchantRoute(world);
  const ship = newShip(world, 'merchant', 'Mercante', null, route[0], headingTo(route[0], route[1]));
  ship.ai = { state: 'route', origin: { ...route[0] }, sector: -1, wait: 0, targetId: null, route, routeIndex: 1, fleeUntil: 0, threatId: null };
  world.ships.set(ship.id, ship);
  return ship;
}

// ---------- Jugadores ----------

// Un amarre libre del mapa (ningún barco vivo con el centro a < 12 m de su eje), al azar con la semilla entre los libres,
// con el barco atracado de popa: el centro a su margen de Q en el rumbo ψ y la proa hacia fuera (AC-176). null si están
// todos ocupados o el mapa no tiene amarres
function mooringSpot(world: World, classId: string): { pos: Vec2; heading: number } | null {
  const alive = [...world.ships.values()].filter((s) => s.state === 'alive');
  const along = (m: Mooring, d: number) => {
    const f = forward((m.psiDeg * Math.PI) / 180);
    return { x: m.x + f.x * d, z: m.z + f.z * d };
  };
  const free = world.moorings.filter((m) => alive.every((s) => segmentPointDistance(along(m, 0), along(m, MOORING_AXIS.length), s.pos) >= MOORING_AXIS.freeRadius));
  if (free.length === 0) return null;
  const m = free[Math.floor(world.rng() * free.length)];
  return { pos: along(m, navClearance(classId)), heading: (m.psiDeg * Math.PI) / 180 };
}

// Aparición de un jugador: en un amarre libre si el mapa los tiene (AC-176); si no, o con todos ocupados, en el anillo
// del puerto (AC-63)
function respawnPoint(world: World, classId: string): { pos: Vec2; heading: number } {
  const moored = mooringSpot(world, classId);
  if (moored) return moored;
  const clearance = navClearance(classId);
  for (let attempt = 0; attempt < 50; attempt++) {
    const a = rand(world, 0, Math.PI * 2);
    const r = rand(world, RESPAWN_RING.min, RESPAWN_RING.max);
    const pos = { x: PORT_POSITION.x + Math.sin(a) * r, z: PORT_POSITION.z + Math.cos(a) * r };
    if (navigableFor(world, pos, clearance)) return { pos, heading: a };
  }
  return { pos: { ...RESPAWN_FALLBACK }, heading: 0 };
}

// Lo que se guarda de un jugador, sin la XP (server/progress.ts): oro, barcos con sus niveles, barco activo, familias y,
// desde la 1.4, las cargas de los pertrechos
export type PlayerProgress = Pick<Player, 'gold' | 'ships' | 'activeShip' | 'families' | 'family' | 'stock'>;
// Con lo que entra un jugador: sin `stock`, con los pertrechos de bienvenida (GDD §7b; AC-261)
export type PlayerSeed = Omit<PlayerProgress, 'stock'> & { stock?: Partial<Record<string, number>>; xp?: number };

// Copia sin referencias compartidas: una compra se aplica primero sobre la copia que se escribe en la BD (AC-130 a)
export function copyShips(ships: Player['ships']): Player['ships'] {
  const out: Player['ships'] = {};
  for (const classId of PLAYER_SHIP_ORDER) {
    const levels = ships[classId];
    if (levels) out[classId] = { ...levels };
  }
  return out;
}

// initial: el progreso guardado de un usuario de Clerk (server/persistence.ts); sin él, el inicial (100 de oro, la
// Balandra a nivel 1, sin familia, 0 de XP y los pertrechos de bienvenida)
export function addPlayer(world: World, id: string, name: string, initial?: PlayerSeed): Player {
  const existing = world.players.get(id);
  if (existing) {
    const ship = world.ships.get(existing.shipId);
    if (ship) {
      ship.disconnectedAt = null; // reconexión dentro del margen: recupera el mismo barco
      existing.name = name;
      ship.name = name;
      return existing;
    }
  }
  const seed = initial ?? world.startingProgress; // el de un escenario de prueba, sin progreso guardado
  const player: Player = existing ?? {
    id,
    name,
    shipId: '',
    gold: seed?.gold ?? world.startingGold ?? STARTING_GOLD,
    ships: seed ? copyShips(seed.ships) : { [STARTING_SHIP]: { ...BASE_LEVELS } },
    activeShip: seed?.activeShip ?? STARTING_SHIP,
    families: seed ? [...seed.families] : [],
    family: seed?.family ?? NO_FAMILY,
    kills: 0,
    deaths: 0,
    death: null,
    xp: initial?.xp ?? world.startingXp ?? 0,
    stock: stockWith(seed?.stock ?? STARTER_STOCK),
    ammo: NORMAL_AMMO,
    powerEnd: {},
    cooldownEnd: {}
  };
  player.name = name;
  player.death = null;
  world.players.set(id, player);
  const spot = respawnPoint(world, player.activeShip);
  const ship = newShip(world, player.activeShip, name, id, spot.pos, spot.heading);
  ship.maxHp = maxHpFor(player.activeShip, player);
  ship.hp = Math.round(ship.maxHp * (world.startingHull ?? 1));
  ship.protectedUntil = world.time + SPAWN_PROTECTION;
  player.shipId = ship.id;
  world.ships.set(ship.id, ship);
  return player;
}

// El barco queda DISCONNECT_GRACE s en el mundo; después el servidor saca al jugador de la memoria (AC-129)
export function disconnectPlayer(world: World, playerId: string): void {
  const ship = shipOfPlayer(world, playerId);
  if (ship) {
    ship.disconnectedAt = world.time;
    ship.destination = null;
    ship.path = [];
    ship.attackTargetId = null;
    ship.repairing = false;
  }
}

// Saca al jugador y su barco del mundo (otro proceso escribió un progreso más nuevo: server/persistence.ts)
export function removePlayer(world: World, playerId: string): void {
  const ship = shipOfPlayer(world, playerId);
  if (ship) removeShip(world, ship);
  world.players.delete(playerId);
}

function removeShip(world: World, ship: Ship): void {
  world.ships.delete(ship.id);
  for (const s of world.ships.values()) {
    if (s.attackTargetId === ship.id) s.attackTargetId = null;
    if (s.ai?.targetId === ship.id) s.ai.targetId = null;
    if (s.ai?.threatId === ship.id) s.ai.threatId = null;
  }
}

export function shipOfPlayer(world: World, playerId: string): Ship | undefined {
  const player = world.players.get(playerId);
  return player ? world.ships.get(player.shipId) : undefined;
}

// ---------- Intenciones del jugador ----------

export type ActionResult = { ok: true } | { ok: false; reason: string };
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

// El destino es el punto navegable más cercano al pedido y, si la clase no llega a él, el alcanzable más cercano: el
// último waypoint de la ruta (§6, punto 1b; AC-172)
function setDestination(world: World, ship: Ship, target: Vec2): void {
  ship.path = routeTo(navigatorOf(world), ship.pos, target, ship.classId);
  ship.destination = { ...ship.path[ship.path.length - 1] };
}

export function moveTo(world: World, playerId: string, target: Vec2): ActionResult {
  const ship = shipOfPlayer(world, playerId);
  if (!isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  ship.repairing = false;
  setDestination(world, ship, target);
  return { ok: true };
}

export function stop(world: World, playerId: string): ActionResult {
  const ship = shipOfPlayer(world, playerId);
  if (!isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  ship.destination = null;
  ship.path = [];
  return { ok: true };
}

export function attack(world: World, playerId: string, targetId: string): ActionResult {
  const ship = shipOfPlayer(world, playerId);
  const target = world.ships.get(targetId);
  if (!isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (!target || !canAttack(world, ship, target)) return fail('No puedes atacar ese objetivo');
  ship.attackTargetId = targetId;
  ship.repairing = false;
  ship.protectedUntil = 0; // atacar termina la protección (§12)
  return { ok: true };
}

export function cancelAttack(world: World, playerId: string): ActionResult {
  const ship = shipOfPlayer(world, playerId);
  if (!ship) return fail('Jugador desconocido');
  ship.attackTargetId = null;
  return { ok: true };
}

export function setRepair(world: World, playerId: string, on: boolean): ActionResult {
  const ship = shipOfPlayer(world, playerId);
  if (!isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (!on) {
    ship.repairing = false;
    return { ok: true };
  }
  if (ship.hp >= ship.maxHp) return fail('El casco ya está intacto');
  ship.repairing = true;
  ship.repairClock = 0;
  ship.destination = null;
  ship.path = [];
  ship.attackTargetId = null; // reparar cancela el ataque (§8)
  return { ok: true };
}

export function respawn(world: World, playerId: string): ActionResult {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || !ship) return fail('Jugador desconocido');
  if (ship.state === 'alive') return fail('Tu barco está a flote');
  if (!player.death || world.time - player.death.at < DEATH_COUNTDOWN - RESPAWN_CLOCK_TOLERANCE - EPS) return fail('Aún no puedes zarpar');
  const spot = respawnPoint(world, ship.classId);
  ship.state = 'alive';
  ship.stateTimer = 0;
  ship.pos = spot.pos;
  ship.heading = spot.heading;
  ship.speed = 0;
  ship.maxHp = maxHpFor(ship.classId, player);
  ship.hp = ship.maxHp;
  ship.reload = 0;
  ship.damage = [];
  ship.lastDamagedAt = -Infinity;
  ship.protectedUntil = world.time + SPAWN_PROTECTION;
  ship.underFireUntil = -Infinity; // zarpa sin marca (AC-242)
  player.death = null;
  world.events.push({ type: 'respawn', shipId: ship.id });
  return { ok: true };
}

// Activar un poder (GDD §7b, «Reglas»): con el barco a flote, ≥ 1 carga, el poder no activo y su enfriamiento terminado.
// Gasta 1 carga y el efecto vale 15 s desde world.time; el enfriamiento, 45 s. En cualquier punto del mapa, también en la
// zona segura y con la protección: activar no ataca a nadie, así que no pone bajo fuego ni quita la protección (AC-267). Los
// motivos de rechazo son los textos finales de D146 (pertrechos-texts.ts), que el cliente y el bot comparten
export function usePower(world: World, playerId: string, power: PowerId): ActionResult {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || !isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (isPowerActive(world, player, power)) return fail(powerActiveText(power)); // el mismo poder no se apila ni se alarga
  const cooldownEnd = player.cooldownEnd[power] ?? -Infinity;
  // Los segundos, con la regla de PT-3 sobre world.time: el mismo texto que pinta el cliente antes de enviar (D146)
  if (world.time < cooldownEnd - EPS) return fail(powerCooldownText(power, powerSeconds(cooldownEnd, world.time, POWER_COOLDOWN)));
  if ((player.stock[power] ?? 0) < 1) return fail(noChargesText(power));
  player.stock[power] -= 1;
  player.powerEnd[power] = world.time + POWER_DURATION;
  player.cooldownEnd[power] = world.time + POWER_COOLDOWN;
  return { ok: true };
}

// Cargar una munición (GDD §7b): la rasa siempre; una especial, con ≥ 1 carga. Vale desde la siguiente andanada lanzada, sin
// tocar la recarga en curso, y no pone bajo fuego (AC-267 a)
export function selectAmmo(world: World, playerId: string, ammo: AmmoId): ActionResult {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || !isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (ammo !== NORMAL_AMMO && (player.stock[ammo] ?? 0) < 1) return fail(noChargesText(ammo));
  player.ammo = ammo;
  return { ok: true };
}

// Una mejora nombra el barco para el que se compra, el activo o cualquier otro del jugador (1.3; §11, Q34); un barco, una
// familia y un pertrecho (1.4) van sin él (§13)
export type ShopItem =
  | { kind: 'upgrade'; upgrade: UpgradeId; level: number; ship: PlayerShipClass }
  | { kind: 'ship'; classId: PlayerShipClass }
  | { kind: 'family'; family: ShipFamily }
  | { kind: 'stock'; id: StockId };

export function itemPrice(item: ShopItem): number {
  if (item.kind === 'upgrade') return upgradePrice(item.ship, item.upgrade, item.level);
  if (item.kind === 'stock') return stockPrice(item.id);
  return item.kind === 'ship' ? SHIP_CLASSES[item.classId].price : FAMILY_PRICE;
}

function switchClass(world: World, ship: Ship, player: Player, classId: PlayerShipClass, keepRatio: boolean): void {
  const ratio = ship.hp / ship.maxHp;
  ship.classId = classId;
  player.activeShip = classId;
  ship.maxHp = maxHpFor(classId, player);
  ship.hp = keepRatio ? Math.round(ship.maxHp * ratio) : ship.maxHp;
  ship.pos = navigatorOf(world).nearestNavigable(ship.pos, navClearance(classId));
  ship.destination = null;
  ship.path = [];
}

// La tienda va en dos pasos para que el servidor pueda escribir la compra en la BD antes de confirmarla (AC-130 a):
// planBuy valida sin tocar el mundo y applyBuy aplica. buy() hace las dos cosas en el acto (invitados y tests)
export type BuyPlan = { ok: true; price: number } | { ok: false; reason: string };

export function planBuy(world: World, playerId: string, item: ShopItem): BuyPlan {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || !isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (!canUsePort(world, ship)) return fail(portClosedReason(ship, 'El astillero solo abre en el puerto'));
  const price = itemPrice(item);
  const reason = itemRefusal(player, item);
  if (reason) return fail(reason);
  if (player.gold < price) return fail(`Necesitas ${price} de oro`);
  return { ok: true, price };
}

// Lo que el artículo pide además del puerto y el oro. El nivel de la Goleta y del Navío se dice antes que el oro (AC-162)
function itemRefusal(player: Player, item: ShopItem): string | null {
  if (item.kind === 'upgrade') {
    const levels = player.ships[item.ship];
    if (!levels) return 'No tienes ese barco';
    if (item.level !== levels[item.upgrade] + 1 || item.level > MAX_UPGRADE_LEVEL) return 'Primero necesitas el nivel anterior';
    return null;
  }
  if (item.kind === 'family') return player.families.includes(item.family) ? 'Ya tienes esa familia' : null;
  // El tope lo aplica la compra, no el formato de la fila: con más del tope (una fila con wind: 7) tampoco se compra (AC-282 f)
  if (item.kind === 'stock') return (player.stock[item.id] ?? 0) + stockLot(item.id) > stockMax(item.id) ? stockFullText(item.id) : null;
  if (player.ships[item.classId]) return 'Ya tienes ese barco';
  const minLevel = SHIP_MIN_LEVEL[item.classId];
  if (minLevel !== undefined && levelOf(player.xp) < minLevel) return levelRequirement(minLevel);
  return null;
}

// La compra sobre el progreso (el jugador o una copia que se escribe en la BD). Limitación conocida (P3): entre planBuy
// y applyBuy pasa la escritura (~20 ms); si en ese rato el jugador pierde oro (muerte), el precio se descuenta con suelo
// 0 y puede pagar de menos. La compra ya está escrita y confirmada, así que se entrega igualmente
export function applyPurchase(progress: PlayerProgress, item: ShopItem, price: number): void {
  progress.gold = Math.max(0, progress.gold - price);
  if (item.kind === 'upgrade') {
    // La mejora queda en el barco elegido; el barco activo no cambia (§11, «Mejorar el barco que no se navega»)
    const levels = progress.ships[item.ship];
    if (levels) progress.ships = { ...progress.ships, [item.ship]: { ...levels, [item.upgrade]: item.level } };
    return;
  }
  if (item.kind === 'stock') {
    // Un lote más de cargas (GDD §7b); las claves que el juego no conoce se conservan
    progress.stock = { ...progress.stock, [item.id]: (progress.stock[item.id] ?? 0) + stockLot(item.id) };
    return;
  }
  if (item.kind === 'family') {
    // Comprar una familia la pone en uso, y vale para todos los barcos (§6, Q33)
    if (!progress.families.includes(item.family)) progress.families = SHIP_FAMILIES.filter((f) => f === item.family || progress.families.includes(f));
    progress.family = item.family;
    return;
  }
  // Un barco nuevo llega con los 3 ejes a nivel 1 (AC-215) y pasa a ser el activo (AC-70)
  if (!progress.ships[item.classId]) progress.ships = copyShips({ ...progress.ships, [item.classId]: { ...BASE_LEVELS } });
  progress.activeShip = item.classId;
}

export function applyBuy(world: World, playerId: string, item: ShopItem, price: number): void {
  const player = world.players.get(playerId);
  if (!player) return;
  const ship = shipOfPlayer(world, playerId);
  applyPurchase(player, item, price);
  if (!ship) return;
  const afloat = ship.state === 'alive';
  if (item.kind === 'ship') {
    if (afloat) switchClass(world, ship, player, item.classId, false);
    else ship.classId = item.classId; // hundiéndose: Zarpar lo saca con la clase nueva y la vida llena
  } else if (item.kind === 'upgrade' && item.upgrade === 'hull' && item.ship === ship.classId && afloat) {
    // Solo el Casco del barco que se navega cambia su vida, que conserva el porcentaje (AC-69); el de otro barco, no (AC-213 c)
    const ratio = ship.hp / ship.maxHp;
    ship.maxHp = maxHpFor(ship.classId, player);
    ship.hp = Math.round(ship.maxHp * ratio);
  }
}

export function buy(world: World, playerId: string, item: ShopItem): ActionResult {
  const plan = planBuy(world, playerId, item);
  if (!plan.ok) return plan;
  applyBuy(world, playerId, item, plan.price);
  return { ok: true };
}

export function planSelectShip(world: World, playerId: string, classId: PlayerShipClass): ActionResult {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || !isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (!player.ships[classId]) return fail('No tienes ese barco');
  if (!canUsePort(world, ship)) return fail(portClosedReason(ship, 'Solo puedes cambiar de barco en el puerto'));
  return { ok: true };
}

export function applySelectShip(world: World, playerId: string, classId: PlayerShipClass): void {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || player.activeShip === classId) return;
  if (ship?.state === 'alive') {
    switchClass(world, ship, player, classId, true);
    return;
  }
  player.activeShip = classId;
  if (ship) ship.classId = classId;
}

export function selectShip(world: World, playerId: string, classId: PlayerShipClass): ActionResult {
  const plan = planSelectShip(world, playerId, classId);
  if (!plan.ok) return plan;
  applySelectShip(world, playerId, classId);
  return { ok: true };
}

// Cambiar de aspecto (1.3; GDD §13, AC-223): «sin familia» siempre vale, y una familia, solo si la tiene. Gratis, en el
// puerto y con el barco a flote, como el resto del Astillero. Como planBuy, valida sin tocar el mundo, para que el servidor
// escriba el cambio en la BD antes de aplicarlo
export function planSelectFamily(world: World, playerId: string, family: FamilyChoice): ActionResult {
  const player = world.players.get(playerId);
  const ship = shipOfPlayer(world, playerId);
  if (!player || !isAlive(ship)) return fail(NOT_AFLOAT_TEXT);
  if (family !== NO_FAMILY && !player.families.includes(family)) return fail('No tienes esa familia');
  // E20 (zona segura bajo fuego) cambia esta comprobación, como la de planBuy y planSelectShip, por la suya del puerto
  if (!canUsePort(world, ship)) return fail(portClosedReason(ship, 'Solo puedes cambiar de familia en el puerto'));
  return { ok: true };
}

// Solo el aspecto: la vida, el destino, el ataque y las mejoras no cambian (AC-222 y AC-223)
export function applySelectFamily(world: World, playerId: string, family: FamilyChoice): void {
  const player = world.players.get(playerId);
  if (player) player.family = family;
}

export function selectFamily(world: World, playerId: string, family: FamilyChoice): ActionResult {
  const plan = planSelectFamily(world, playerId, family);
  if (!plan.ok) return plan;
  applySelectFamily(world, playerId, family);
  return { ok: true };
}

// ---------- Paso de simulación ----------

export function step(world: World, dt: number): void {
  world.time += dt;
  world.tick += 1;
  for (const ship of world.ships.values()) {
    if (ship.state === 'alive' && ship.ai) updateAi(world, ship, dt);
  }
  for (const ship of world.ships.values()) {
    if (ship.state === 'alive') moveShip(world, ship, dt);
  }
  for (const ship of world.ships.values()) {
    if (ship.state === 'alive') {
      updateCombat(world, ship, dt);
      updateRepair(world, ship, dt);
    }
  }
  updateProjectiles(world, dt);
  updateLifecycle(world, dt);
  updateWrecks(world);
  updateCaptain(world);
  updateGalleonClock(world);
}

export function drainEvents(world: World) {
  const events = world.events;
  world.events = [];
  return events;
}

// ---------- Movimiento (§6) ----------

function turnFactor(angle: number): number {
  for (const t of TURN_FACTORS) if (angle <= t.maxAngle) return t.factor;
  return TURN_FACTORS[TURN_FACTORS.length - 1].factor;
}

function speedCapOf(world: World, ship: Ship): number {
  const max = maxSpeedOf(world, ship);
  const ai = ship.ai;
  if (!ai) return max;
  const stats = classOf(ship);
  if (isGalleon(ship)) return aggressors(world, ship).length > 0 ? max : stats.patrolSpeed; // ni persigue ni huye (AC-167 d)
  switch (ai.state) {
    case 'patrol':
    case 'route':
      return stats.patrolSpeed;
    case 'combat': {
      // Orbita a su velocidad de órbita; para acercarse o, la cañonera, para alejarse, va a la máxima (§9)
      const hostile = hostileAiOf(ship);
      const target = ship.attackTargetId ? world.ships.get(ship.attackTargetId) : undefined;
      return target && distance(ship.pos, target.pos) <= approachDistance(hostile) && !fleePoint(world, ship, target, hostile) ? hostile.orbitSpeed : max;
    }
    default:
      return max;
  }
}

// Desfase de un barco en los ciclos de NAV_REPLAN_TICKS: el número de su id (ship-N), para no comprobar todos en el mismo tick
const shipPhase = (ship: Ship) => Number(ship.id.slice(5)) || 0;

function moveShip(world: World, ship: Ship, dt: number): void {
  const stats = classOf(ship);
  let desired = 0;
  let arrived = false;

  const nav = navigatorOf(world);
  if (ship.destination) {
    if (ship.path.length === 0) ship.path = nav.findPath(ship.pos, ship.destination, navClearance(ship.classId));
    // Waypoints intermedios: pasar al siguiente al acercarse
    const skipRadius = Math.max(4, stats.radius);
    while (ship.path.length > 1 && distance(ship.pos, ship.path[0]) < skipRadius) ship.path.shift();
    // Mercantes NPC, cada NAV_REPLAN_TICKS y desfasados por barco: si la recta hasta el siguiente waypoint pasa a menos del
    // casco + NAV_REPLAN_HULL_SLACK de la costa, re-planifica desde donde está (C3)
    if (
      ship.kind === 'merchant' &&
      ship.ai !== null &&
      (world.tick + shipPhase(ship)) % NAV_REPLAN_TICKS === 0 &&
      !nav.segmentClearFrom(ship.pos, ship.path[0], stats.radius + NAV_REPLAN_HULL_SLACK)
    ) {
      ship.path = nav.findPath(ship.pos, ship.destination, navClearance(ship.classId));
    }
    const wp = ship.path[0];
    const dist = distance(ship.pos, wp);
    const final = ship.path.length === 1;
    // Distancia que queda por recorrer en toda la ruta: el frenado la usa para no pasarse del destino
    // cuando el último waypoint intermedio queda pegado a él (AC-20)
    let remaining = dist;
    for (let i = 1; i < ship.path.length; i++) remaining += distance(ship.path[i - 1], ship.path[i]);
    // Con el Viento a favor (1.4), el barco va hasta un 25 % más rápido que con sus Velas, y cada waypoint intermedio que se
    // salta a skipRadius acorta de golpe la distancia que queda: a 18 m/s, el Bergantín con Velas N3 llegaba al destino a
    // 4,7 m/s, se pasaba ~3 m y pivotaba con el casco 0,13 m dentro de I1 (AC-263 c, ruta 684 de AC-20). Con el poder activo,
    // la curva de frenado descuenta ese salto por cada waypoint intermedio. Sin el poder, nada cambia (AC-287 b)
    const owner = ship.kind === 'player' ? playerOf(world, ship) : undefined;
    if (owner && isPowerActive(world, owner, 'wind')) remaining = Math.max(dist, remaining - skipRadius * (ship.path.length - 1));

    // Llegada: frena dentro de los 2 m; el destino se cumple cuando la velocidad llega a 0 (AC-15)
    arrived = final && dist <= ARRIVE_DISTANCE;
    if (!arrived) {
      const desiredHeading = headingTo(ship.pos, wp);
      const delta = angleDelta(ship.heading, desiredHeading);
      const maxTurn = stats.turnRate * dt;
      ship.heading = normalizeAngle(ship.heading + Math.max(-maxTurn, Math.min(maxTurn, delta)));
      desired = speedCapOf(world, ship) * turnFactor(Math.abs(delta));
      // Frena a tiempo para detenerse en el destino (v² = 2·frenado·d), con la distancia restante de la ruta
      desired = Math.min(desired, Math.sqrt(2 * stats.brake * Math.max(0, remaining - 0.5)));
      // Esquina cerrada en el siguiente waypoint: llegar al punto de salto a velocidad de pivote
      if (!final) {
        const corner = Math.abs(angleDelta(headingTo(ship.pos, wp), headingTo(wp, ship.path[1])));
        if (corner > PIVOT_MIN_ANGLE) {
          desired = Math.min(desired, Math.sqrt(PIVOT_SPEED * PIVOT_SPEED + 2 * stats.brake * Math.max(0, dist - skipRadius)));
        }
      }
      // Junto a una isla, los giros grandes se hacen casi en el sitio para que el casco no barra la costa (AC-20)
      if (Math.abs(delta) > PIVOT_MIN_ANGLE && nav.edgeClearance(ship.pos) < navClearance(ship.classId) + PIVOT_ZONE) {
        desired = Math.min(desired, PIVOT_SPEED);
      }
      if (final) {
        // Destino muy cerca y de lado o a la espalda: girar casi en el sitio en vez de orbitarlo. El radio de giro
        // (v / giro) tiene que caber en el círculo tangente al rumbo que pasa por el destino, de radio d / (2·sen δ), y
        // d / 2 con el destino a la espalda. Con solo 1,5 m/s fijos a la espalda no cabía en los barcos de giro lento, que
        // orbitaban el punto en el borde de los 2 m sin entrar nunca (O-70: la Cañonera, el mercante, el Capitán y la
        // Fragata); sin el tramo de 45° a 90°, el barco acelera al bajar de 90° y vuelve a salirse
        const turnRadius = ship.speed / stats.turnRate;
        if (Math.abs(delta) > PIVOT_MIN_ANGLE && dist < turnRadius * 2 + ARRIVE_DISTANCE) {
          if (Math.abs(delta) > Math.PI / 2) desired = Math.min(desired, 1.5);
          desired = Math.min(desired, (stats.turnRate * dist) / (2 * Math.sin(Math.min(Math.abs(delta), Math.PI / 2))));
        }
      }
    }
  }

  if (desired > ship.speed) ship.speed = Math.min(desired, ship.speed + stats.accel * dt);
  else ship.speed = Math.max(desired, ship.speed - stats.brake * dt);
  if (arrived && ship.speed === 0) {
    ship.destination = null;
    ship.path = [];
  }

  const f = forward(ship.heading);
  ship.pos.x += f.x * ship.speed * dt;
  ship.pos.z += f.z * ship.speed * dt;

  // Islas y borde sólidos: el casco sale por el punto más cercano del borde de la unión de las islas, también donde dos se
  // solapan (AC-199); los piratas además no entran en el radio de exclusión del puerto
  const out = nav.pushOut(ship.pos, stats.radius);
  if (out) {
    ship.pos.x = out.x;
    ship.pos.z = out.z;
    ship.speed *= 0.6;
  }
  if (ship.kind === 'pirate') {
    const d = distance(ship.pos, PORT_POSITION);
    if (d < PIRATE_PORT_EXCLUSION) {
      const h = headingTo(PORT_POSITION, ship.pos);
      const o = forward(h);
      ship.pos.x = PORT_POSITION.x + o.x * PIRATE_PORT_EXCLUSION;
      ship.pos.z = PORT_POSITION.z + o.z * PIRATE_PORT_EXCLUSION;
    }
  }
  if (Math.abs(ship.pos.x) > NAV_LIMIT || Math.abs(ship.pos.z) > NAV_LIMIT) {
    ship.pos.x = Math.max(-NAV_LIMIT, Math.min(NAV_LIMIT, ship.pos.x));
    ship.pos.z = Math.max(-NAV_LIMIT, Math.min(NAV_LIMIT, ship.pos.z));
    ship.speed *= 0.6;
  }
}

// ---------- Combate (§7) ----------

// Una tirada por cañón de la banda: impacto si rng() < precisión
export function rollHits(rng: () => number, cannons: number, accuracy: number): number {
  let hits = 0;
  for (let i = 0; i < cannons; i++) if (rng() < accuracy) hits++;
  return hits;
}

function updateCombat(world: World, ship: Ship, dt: number): void {
  ship.reload = Math.max(0, ship.reload - dt);
  if (!ship.attackTargetId) return;
  const target = world.ships.get(ship.attackTargetId);
  // AC-34: el ataque termina en el mismo tick si el objetivo ya no es válido o está a más de 200 m
  if (!target || !canAttack(world, ship, target) || distance(ship.pos, target.pos) > ATTACK_MAX_DISTANCE) {
    ship.attackTargetId = null;
    return;
  }
  const cannon = cannonOf(world, ship)!;
  const dist = distance(ship.pos, target.pos);
  // Los pertrechos (1.4; GDD §7b) cuentan en el instante del lanzamiento: con qué munición sale, si la Pólvora la potencia y
  // si está a tiro con el alcance efectivo. Los NPC no los usan
  const player = ship.kind === 'player' ? playerOf(world, ship) : undefined;
  const ammo = loadedAmmo(player);
  // Épsilon: restar dt en coma flotante deja residuos que alargarían la recarga un tick
  if (ship.reload > EPS || dist > effectiveRange(cannon.range, ammo)) return;

  const powder = !!player && isPowerActive(world, player, 'powder');
  const cannons = classOf(ship).cannonsPerSide;
  const rng = isGalleon(ship) && world.galleon ? world.galleon.rng : world.rng; // el Galeón, con su propio azar (AC-306 a)
  const hits = rollHits(rng, cannons, ship.accuracyOverride ?? volleyAccuracy(cannon.accuracy, ammo));
  const duration = dist / CANNONBALL_SPEED;
  world.projectiles.push({
    id: world.nextId++,
    ownerShipId: ship.id,
    targetShipId: target.id,
    hits,
    misses: cannons - hits,
    damagePerBall: volleyDamage(cannon.damage, ammo, powder), // la andanada en vuelo llega como salió
    elapsed: 0,
    duration
  });
  // 1 carga por andanada lanzada, acierte o no; con la última, la rasa vuelve sola y el ataque sigue (AC-269 y AC-271)
  if (player && ammo !== NORMAL_AMMO) {
    player.stock[ammo] -= 1;
    if (player.stock[ammo] < 1) player.ammo = NORMAL_AMMO;
  }
  ship.reload = cannon.reload;
  if (ship.kind === 'player') ship.protectedUntil = 0;
  // Bajo fuego desde el lanzamiento, no desde el impacto: la andanada en vuelo siempre llega (§11, AC-240 y AC-244)
  markUnderFire(world, ship);
  markUnderFire(world, target);
  const volley: GameEvent = { type: 'volley', shipId: ship.id, targetId: target.id, from: { ...ship.pos }, to: { ...target.pos }, duration, hits, cannons };
  if (ammo !== NORMAL_AMMO) volley.am = ammo === 'calibrated' ? 'c' : 'l';
  if (powder) volley.pf = true;
  world.events.push(volley);
}

function updateProjectiles(world: World, dt: number): void {
  const remaining = [];
  for (const p of world.projectiles) {
    p.elapsed += dt;
    if (p.elapsed < p.duration - EPS) {
      remaining.push(p);
      continue;
    }
    const target = world.ships.get(p.targetShipId);
    const owner = world.ships.get(p.ownerShipId);
    // AC-33: si el objetivo se hundió antes del impacto, el daño se ignora
    if (!isAlive(target) || !owner) continue;
    if (target.kind === 'player' && (isZoneProtected(world, target) || isProtected(world, target))) continue;
    const damage = p.hits * p.damagePerBall;
    world.events.push({ type: 'impact', shipId: target.id, byShipId: owner.id, damage, hits: p.hits, misses: p.misses, pos: { ...target.pos } });
    if (damage > 0) applyDamage(world, target, damage, owner);
  }
  world.projectiles = remaining;
}

function applyDamage(world: World, target: Ship, damage: number, attacker: Ship): void {
  target.hp = Math.max(0, target.hp - damage);
  target.lastDamagedAt = world.time;
  const attackerPlayer = playerOf(world, attacker);
  if (attackerPlayer) {
    const entry = target.damage.find((d) => d.playerId === attackerPlayer.id);
    if (entry) {
      entry.amount += damage;
      entry.at = world.time;
      entry.shipId = attacker.id;
    } else {
      target.damage.push({ playerId: attackerPlayer.id, shipId: attacker.id, amount: damage, at: world.time, firstAt: world.time });
    }
  }
  if (target.hp <= 0) {
    sinkShip(world, target, attacker);
    return;
  }
  const ai = target.ai;
  if (!ai || attacker.kind !== 'player') return;
  if (target.kind === 'pirate' && ai.state !== 'combat' && huntable(world, target, attacker)) {
    ai.state = 'combat'; // represalia (§9), salvo contra quien no puede alcanzar en la zona (AC-251 b)
    ai.targetId = attacker.id;
  } else if (target.kind === 'merchant' && !isGalleon(target)) {
    ai.state = 'flee';
    ai.threatId = attacker.id;
    ai.fleeUntil = world.time + MERCHANT_FLEE_TIME;
  }
}

// Reparto proporcional al daño de los últimos 60 s; el resto, a quien más daño hizo (empate: quien dañó antes)
export function splitReward(entries: { playerId: string; amount: number; firstAt: number }[], reward: number): Map<string, number> {
  const shares = new Map<string, number>();
  const total = entries.reduce((sum, e) => sum + e.amount, 0);
  if (total <= 0 || reward <= 0) return shares;
  let given = 0;
  for (const e of entries) {
    const share = Math.floor((reward * e.amount) / total);
    shares.set(e.playerId, (shares.get(e.playerId) ?? 0) + share);
    given += share;
  }
  const top = [...entries].sort((a, b) => b.amount - a.amount || a.firstAt - b.firstAt)[0];
  shares.set(top.playerId, (shares.get(top.playerId) ?? 0) + (reward - given));
  return shares;
}

function sinkShip(world: World, ship: Ship, killer: Ship | null): void {
  ship.state = 'sinking';
  ship.stateTimer = SINKING_TIME;
  ship.speed = 0;
  ship.destination = null;
  ship.path = [];
  ship.attackTargetId = null;
  ship.repairing = false;
  world.events.push({ type: 'sunk', shipId: ship.id, byShipId: killer?.id ?? null, pos: { ...ship.pos } });
  for (const s of world.ships.values()) {
    if (s.attackTargetId === ship.id) s.attackTargetId = null; // AC-61
  }

  const killerPlayer = killer ? playerOf(world, killer) : undefined;
  if (killerPlayer) killerPlayer.kills += 1;

  if (ship.kind !== 'player') {
    const stats = classOf(ship);
    const recent = ship.damage.filter((d) => world.time - d.at <= LOOT_DAMAGE_WINDOW);
    const paid = new Set<string>();
    for (const [playerId, gold] of splitReward(recent, stats.reward)) {
      const p = world.players.get(playerId);
      if (!p || gold <= 0) continue;
      addGold(p, gold);
      paid.add(playerId);
      world.events.push({ type: 'loot', playerId, gold, pos: { ...ship.pos }, source: 'kill' });
    }
    creditNpcXp(world, splitReward(recent, npcXp(ship.classId)), ship.pos); // la XP, con el reparto del oro (§10b)
    if (stats.wreck > 0) {
      const wreck = { id: `wreck-${world.nextId++}`, pos: { ...ship.pos }, gold: stats.wreck, expiresAt: world.time + WRECK_LIFETIME };
      world.wrecks.push(wreck);
      world.events.push({ type: 'wreck', wreckId: wreck.id, pos: wreck.pos, gold: wreck.gold, expiresAt: wreck.expiresAt });
    }
    if (isCaptain(ship) || isGalleon(ship)) {
      // Feed para todos: hasta 3 nombres por daño y "y N más", y solo los de quienes cobran del reparto de arriba (AC-111, AC-166 e)
      const names = recent
        .filter((d) => paid.has(d.playerId))
        .sort((a, b) => b.amount - a.amount || a.firstAt - b.firstAt)
        .map((d) => world.players.get(d.playerId)!.name);
      const type = isCaptain(ship) ? 'captainDown' : 'galleonDown';
      world.events.push({ type, shipId: ship.id, names: names.slice(0, 3), more: Math.max(0, names.length - 3), pos: { ...ship.pos } });
      if (isCaptain(ship)) world.killsSinceBoss = 0; // su muerte reinicia la cuenta y no suma (§9)
      else restartGalleonClock(world);
    } else if (ship.kind === 'pirate') {
      world.killsSinceBoss += 1; // piratas y cañoneras; los mercantes no cuentan
    }
    return;
  }

  const victim = playerOf(world, ship);
  if (victim) {
    // El poder activo termina al hundirse (`pw` viaja en ese delta); las cargas se conservan y los enfriamientos siguen
    // corriendo (GDD §7b, AC-266 a)
    for (const power of POWER_IDS) if (isPowerActive(world, victim, power)) victim.powerEnd[power] = world.time;
    const goldLost = deathPenalty(victim.gold);
    victim.gold -= goldLost;
    victim.deaths += 1;
    victim.death = { by: killer ? killer.name : null, goldLost, at: world.time };
    if (killerPlayer && goldLost > 0) {
      addGold(killerPlayer, goldLost); // PvP: la penalización la recibe quien hundió (§10)
      world.events.push({ type: 'loot', playerId: killerPlayer.id, gold: goldLost, pos: { ...ship.pos }, source: 'pvp' });
    }
    // La XP, en cambio, se reparte por daño, con el mismo filtro que el oro de un NPC (§10b)
    const recent = ship.damage.filter((d) => world.time - d.at <= LOOT_DAMAGE_WINDOW);
    creditPvpXp(world, victim, splitReward(recent, PVP_XP), ship.pos);
  }
}

function updateLifecycle(world: World, dt: number): void {
  for (const ship of [...world.ships.values()]) {
    if (ship.disconnectedAt !== null && world.time - ship.disconnectedAt >= DISCONNECT_GRACE) {
      removeShip(world, ship);
      continue;
    }
    if (ship.state === 'alive') continue;
    ship.stateTimer -= dt;
    if (ship.state === 'sinking' && ship.stateTimer <= EPS) {
      if (isCaptain(ship) || isGalleon(ship)) {
        removeShip(world, ship); // no reaparecen: el siguiente es otro barco, tras otros 10 hundidos o tras la espera (§9)
        continue;
      }
      ship.state = 'dead';
      // NPC: el temporizador de reaparición cuenta desde el hundimiento (§9)
      ship.stateTimer = ship.kind === 'player' ? 0 : classOf(ship).respawnTime - SINKING_TIME;
      continue;
    }
    if (ship.state === 'dead' && ship.kind !== 'player' && ship.stateTimer <= EPS) respawnNpc(world, ship);
  }
}

function respawnNpc(world: World, ship: Ship): void {
  const stats = classOf(ship);
  let ai: NpcAi | null = null;
  if (ship.respawnPos) {
    ship.pos = { ...ship.respawnPos };
  } else if (ship.kind === 'pirate') {
    const sector = ship.ai?.sector ?? 0;
    const pos = pirateSpot(world, sector, true, ship.classId);
    ship.pos = pos;
    ai = { state: 'patrol', origin: { ...pos }, sector, wait: 0, targetId: null, route: [], routeIndex: 0, fleeUntil: 0, threatId: null };
  } else {
    let route = merchantRoute(world);
    for (let i = 0; i < 20 && !farFromPlayers(world, route[0]); i++) route = merchantRoute(world);
    ship.pos = { ...route[0] };
    ai = { state: 'route', origin: { ...route[0] }, sector: -1, wait: 0, targetId: null, route, routeIndex: 1, fleeUntil: 0, threatId: null };
  }
  ship.ai = ai;
  ship.state = 'alive';
  ship.stateTimer = 0;
  ship.hp = stats.maxHp;
  ship.maxHp = stats.maxHp;
  ship.speed = 0;
  ship.reload = 0;
  ship.damage = [];
  ship.destination = null;
  ship.path = [];
  ship.lastDamagedAt = -Infinity;
  world.events.push({ type: 'respawn', shipId: ship.id });
}

// ---------- Reparación (§8) ----------

function updateRepair(world: World, ship: Ship, dt: number): void {
  if (!ship.repairing) return;
  if (ship.hp >= ship.maxHp) {
    ship.repairing = false;
    return;
  }
  if (ship.speed > REPAIR_MAX_SPEED) return; // primero frena
  ship.repairClock += dt;
  while (ship.repairClock >= REPAIR_TICK - EPS && ship.hp < ship.maxHp) {
    ship.repairClock -= REPAIR_TICK;
    const underFire = world.time - ship.lastDamagedAt < REPAIR_UNDER_FIRE_WINDOW;
    const rate = underFire ? REPAIR_RATE_UNDER_FIRE : REPAIR_RATE;
    ship.hp = Math.min(ship.maxHp, ship.hp + ship.maxHp * rate * REPAIR_TICK);
  }
  if (ship.hp >= ship.maxHp) ship.repairing = false;
}

// ---------- Restos flotantes (§10, P1) ----------

function updateWrecks(world: World): void {
  if (world.wrecks.length === 0) return;
  const keep = [];
  for (const wreck of world.wrecks) {
    if (world.time >= wreck.expiresAt) {
      world.events.push({ type: 'wreckGone', wreckId: wreck.id });
      continue;
    }
    let best: Ship | null = null;
    let bestD = WRECK_PICKUP_RADIUS;
    for (const s of world.ships.values()) {
      if (s.kind !== 'player' || !isAlive(s) || s.disconnectedAt !== null) continue;
      const d = distance(s.pos, wreck.pos);
      if (d <= bestD) {
        best = s;
        bestD = d;
      }
    }
    const player = best ? playerOf(world, best) : undefined;
    if (player) {
      addGold(player, wreck.gold);
      world.events.push({ type: 'loot', playerId: player.id, gold: wreck.gold, pos: wreck.pos, source: 'wreck' });
      world.events.push({ type: 'wreckGone', wreckId: wreck.id });
      continue;
    }
    keep.push(wreck);
  }
  world.wrecks = keep;
}

// ---------- IA de NPC (§9) ----------

// Perfil de IA hostil de la clase: el capitán detecta, orbita y se ata a su guarida con sus propios radios (§9)
function hostileAiOf(ship: Ship): HostileAiStats {
  return HOSTILE_AI[ship.classId] ?? HOSTILE_AI.pirate;
}

function updateAi(world: World, ship: Ship, dt: number): void {
  if (ship.kind === 'pirate') updatePirate(world, ship, dt);
  else if (isGalleon(ship)) updateGalleon(world, ship);
  else updateMerchant(world, ship);
}

function pirateDestination(p: Vec2): Vec2 {
  const d = distance(p, PORT_POSITION);
  if (d >= PIRATE_PORT_EXCLUSION + 5) return p;
  const o = forward(headingTo(PORT_POSITION, p));
  return { x: o.x * (PIRATE_PORT_EXCLUSION + 5), z: o.z * (PIRATE_PORT_EXCLUSION + 5) };
}

// Un jugador al que un hostil puede perseguir: atacable y, si está dentro de la zona segura (bajo fuego), a su alcance. Los
// hostiles no entran en los 130 m (§9), así que al que está dentro y fuera de su alcance lo sueltan (§11, AC-251): sin esto,
// un jugador bajo fuego en la zona le dispararía con más alcance sin recibir nada
function huntable(world: World, hunter: Ship, s: Ship): boolean {
  if (!isAttackablePlayer(world, s)) return false;
  return !isInSafeZone(s.pos) || distance(hunter.pos, s.pos) <= (cannonOf(world, hunter)?.range ?? 0);
}

function pickPirateTarget(world: World, ship: Ship): Ship | null {
  // El que más daño le hizo en los últimos 10 s y sigue a su caza; si no, el actual; si no, el más cercano a ≤70 m
  const recent = ship.damage
    .filter((d) => world.time - d.at <= THREAT_WINDOW)
    .sort((a, b) => b.amount - a.amount);
  for (const entry of recent) {
    const s = world.ships.get(entry.shipId);
    if (s && huntable(world, ship, s)) return s;
  }
  const current = ship.ai!.targetId ? world.ships.get(ship.ai!.targetId) : undefined;
  if (current && huntable(world, ship, current)) return current;
  let best: Ship | null = null;
  let bestD = hostileAiOf(ship).aggro;
  for (const s of world.ships.values()) {
    if (!huntable(world, ship, s)) continue;
    const d = distance(s.pos, ship.pos);
    if (d <= bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

// Por encima de esta distancia al objetivo, el hostil se acerca a velocidad máxima (§9)
function approachDistance(hostile: HostileAiStats): number {
  return hostile.keepAway?.approach ?? hostile.orbitRadius + 6;
}

// Cañonera por debajo de su banda (§9): punto al que se aleja, en línea recta desde el objetivo y a la distancia del punto
// de órbita. null si no le toca alejarse o si ese punto no es navegable (acorralada contra una isla o el borde): entonces
// orbita, como dice el GDD
function fleePoint(world: World, ship: Ship, target: Ship, hostile: HostileAiStats): Vec2 | null {
  if (!hostile.keepAway || distance(ship.pos, target.pos) >= hostile.keepAway.flee) return null;
  const away = forward(headingTo(target.pos, ship.pos));
  const reach = hostile.orbitRadius / Math.cos(ORBIT_LEAD);
  const p = pirateDestination({ x: target.pos.x + away.x * reach, z: target.pos.z + away.z * reach });
  return navigableFor(world, p, navClearance(ship.classId)) ? p : null;
}

/**
 * Punto de la órbita del Capitán (C3, variante d; constants.ts, CAPTAIN_ARC_*): el arco libre en su sentido decide si sigue,
 * acorta el paso o invierte; sin arco en ninguno de los 2, se queda en el punto de la órbita a su altura (ai.orbitHold).
 */
function captainOrbitPoint(world: World, ship: Ship, bearing: number, onOrbit: (angle: number) => Vec2): Vec2 {
  const ai = ship.ai!;
  const clearance = navClearance(ship.classId);
  const freeArc = (dir: number) => {
    let n = 0;
    while (n < CAPTAIN_ARC_SAMPLES && navigableFor(world, onOrbit(bearing + dir * (n + 1) * CAPTAIN_ARC_STEP), clearance)) n++;
    return n;
  };
  const leadSteps = Math.round(ORBIT_LEAD / CAPTAIN_ARC_STEP);
  let dir = ai.orbitDir ?? 1;
  let free = freeArc(dir);
  let other = CAPTAIN_ARC_SAMPLES;
  if (free < leadSteps) {
    other = freeArc(-dir);
    if (other >= free + CAPTAIN_ARC_FLIP_GAIN && world.time - (ai.orbitFlipAt ?? -Infinity) >= CAPTAIN_FLIP_MIN_INTERVAL) {
      dir = -dir;
      [free, other] = [other, free];
      ai.orbitFlipAt = world.time;
    }
  }
  ai.orbitDir = dir;
  ai.orbitHold = free === 0 && other === 0;
  if (free >= leadSteps) return onOrbit(bearing + dir * ORBIT_LEAD);
  if (free > 0) return onOrbit(bearing + dir * free * CAPTAIN_ARC_STEP);
  return onOrbit(bearing);
}

/**
 * IA de los barcos hostiles (pirata, Capitán y cañonera) en un tick, según ai.state:
 * - combat: se acerca, orbita o se aleja de su objetivo; si lo pierde, se aleja demasiado o sale de su correa, pasa a return.
 * - return: vuelve a ai.origin y, al llegar, recupera la vida, vacía el registro de daño y pasa a patrol (§9).
 * - patrol: entra en combat si ve un objetivo a tiro de aggro; si no, espera y elige un punto navegable cerca de su origen.
 */
function updatePirate(world: World, ship: Ship, dt: number): void {
  const ai = ship.ai!;
  const hostile = hostileAiOf(ship);

  if (ai.state === 'combat') {
    const target = pickPirateTarget(world, ship);
    const tooFar = target ? distance(ship.pos, target.pos) > hostile.disengage : true;
    if (!target || tooFar || distance(ship.pos, ai.origin) > hostile.leash) {
      ai.state = 'return';
      ai.targetId = null;
      if (ai.orbitHold) ai.orbitHold = false;
      ship.attackTargetId = null;
      setDestination(world, ship, ai.origin);
      return;
    }
    ai.targetId = target.id;
    ship.attackTargetId = target.id;
    if (ship.anchored) {
      // escenarios de prueba: dispara desde su puesto, sin acercarse ni orbitar (updateCombat mira el alcance)
      ship.destination = null;
      ship.path = [];
      return;
    }
    const d = distance(ship.pos, target.pos);
    const orbit = hostile.orbitRadius;
    const away = fleePoint(world, ship, target, hostile);
    const captain = ship.classId === CAPTAIN_CLASS;
    if (captain) ai.orbitHold = false; // lo vuelve a poner captainOrbitPoint si sigue sin arco
    const back = forward(headingTo(target.pos, ship.pos));
    const approachPoint = pirateDestination({ x: target.pos.x + back.x * orbit, z: target.pos.z + back.z * orbit });
    // El Capitán no se acerca a un punto que cae en el margen de una isla: nearestNavigable lo recortaba a pocos metros y,
    // alternando con la órbita, giraba en el sitio (C3). Sigue con la órbita, que mira el arco libre
    if (d > approachDistance(hostile) && !(captain && !navigableFor(world, approachPoint, navClearance(ship.classId)))) {
      setDestination(world, ship, approachPoint);
    } else if (away) {
      setDestination(world, ship, away); // la cañonera se aleja sin dejar de disparar: updateCombat sigue con su objetivo (§9)
    } else {
      // Órbita (pirata 45 m, capitán 50 m, cañonera 62 m): apunta a un punto adelantado ORBIT_LEAD sobre un círculo de radio
      // orbit / cos(ORBIT_LEAD). Sobre el círculo nominal, la cuerda hasta ese punto deja la órbita en orbit · cos(ORBIT_LEAD),
      // un 10 % por dentro (40,7 m para 45); con el radio compensado, la órbita real es la nominal (AC-188)
      const aim = orbit / Math.cos(ORBIT_LEAD);
      const center = target.pos;
      const bearing = headingTo(center, ship.pos);
      const onOrbit = (angle: number) => {
        const o = forward(angle);
        return pirateDestination({ x: center.x + o.x * aim, z: center.z + o.z * aim });
      };
      // Piratas y cañonera, como siempre; el Capitán, con el arco libre (C3, CAPTAIN_ARC_*)
      setDestination(world, ship, captain ? captainOrbitPoint(world, ship, bearing, onOrbit) : onOrbit(bearing + ORBIT_LEAD));
    }
    return;
  }

  if (ai.state === 'return') {
    if (!ship.destination) setDestination(world, ship, ai.origin);
    if (distance(ship.pos, ai.origin) <= PIRATE_RETURN_ARRIVE) {
      ship.hp = ship.maxHp; // al volver recupera toda la vida (§9)
      ship.damage = [];
      ai.state = 'patrol';
      ai.wait = rand(world, PIRATE_PATROL_WAIT.min, PIRATE_PATROL_WAIT.max);
      ship.destination = null;
      ship.path = [];
    }
    return;
  }

  // Patrulla
  const spotted = pickPirateTarget(world, ship);
  if (spotted && distance(spotted.pos, ship.pos) <= hostile.aggro) {
    ai.state = 'combat';
    ai.targetId = spotted.id;
    ship.attackTargetId = spotted.id;
    return;
  }
  if (ship.destination) return;
  if (ship.holdPosition) return; // escenarios de prueba: espera en su puesto en vez de patrullar
  if (ai.wait > 0) {
    ai.wait -= dt;
    if (ai.wait <= 0) {
      for (let i = 0; i < 12; i++) {
        const a = rand(world, 0, Math.PI * 2);
        const r = rand(world, 15, hostile.patrolRadius);
        const p = pirateDestination({ x: ai.origin.x + Math.cos(a) * r, z: ai.origin.z + Math.sin(a) * r });
        if (navigableFor(world, p, navClearance(ship.classId))) {
          setDestination(world, ship, p);
          break;
        }
      }
    }
    return;
  }
  ai.wait = rand(world, PIRATE_PATROL_WAIT.min, PIRATE_PATROL_WAIT.max);
}

function updateMerchant(world: World, ship: Ship): void {
  const ai = ship.ai!;
  if (ai.state === 'flee') {
    const threat = ai.threatId ? world.ships.get(ai.threatId) : undefined;
    if (world.time >= ai.fleeUntil || !threat) {
      // Vuelve a la ruta por el waypoint más cercano
      const nearest = nearestIndex(ai.route, ship.pos);
      ai.state = 'route';
      ai.threatId = null;
      ai.routeIndex = nearest;
      setDestination(world, ship, ai.route[nearest]);
      return;
    }
    const away = forward(headingTo(threat.pos, ship.pos));
    setDestination(world, ship, { x: ship.pos.x + away.x * 60, z: ship.pos.z + away.z * 60 });
    return;
  }
  if (!ship.destination) {
    ai.routeIndex = (ai.routeIndex + 1) % ai.route.length;
    setDestination(world, ship, ai.route[ai.routeIndex]);
  }
}

// ---------- Vistas para la red ----------

const round1 = (n: number) => Math.round(n * 10) / 10;

export function shipSnapshot(world: World, s: Ship): ShipSnapshot {
  const player = playerOf(world, s);
  const snap: ShipSnapshot = {
    id: s.id,
    k: s.kind,
    c: s.classId,
    n: s.name,
    o: s.ownerId,
    x: round1(s.pos.x),
    z: round1(s.pos.z),
    h: Math.round(s.heading * 100) / 100,
    s: round1(s.speed),
    hp: Math.ceil(s.hp),
    mhp: s.maxHp,
    st: s.state,
    t: s.attackTargetId,
    r: s.repairing,
    pu: s.protectedUntil
  };
  if (player) {
    snap.lv = levelOf(player.xp); // la placa lleva la insignia del jugador; los NPC no (§10b, §14)
    snap.uf = Math.max(0, s.underFireUntil); // la marca de bajo fuego (§11, 1.3); −∞ viaja como 0
    snap.fa = player.family; // también «none», explícito (GDD §6): los NPC no tienen familia
    // Los poderes activados (1.4): el instante en que acaba cada uno. Se queda con su valor al acabar, así que acabar solo no
    // cambia el snapshot ni envía nada (AC-280 a)
    const { wind, powder } = player.powerEnd;
    if (wind !== undefined || powder !== undefined) {
      snap.pw = {};
      if (wind !== undefined) snap.pw.w = wind;
      if (powder !== undefined) snap.pw.p = powder;
    }
  }
  return snap;
}

export function playerView(world: World, playerId: string): PlayerView | null {
  const p = world.players.get(playerId);
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    shipId: p.shipId,
    gold: p.gold,
    ships: copyShips(p.ships),
    activeShip: p.activeShip,
    families: [...p.families],
    family: p.family,
    kills: p.kills,
    deaths: p.deaths,
    death: p.death ? { by: p.death.by, goldLost: p.death.goldLost, respawnAt: p.death.at + DEATH_COUNTDOWN } : null,
    xp: p.xp,
    stock: Object.fromEntries(STOCK_IDS.map((id) => [id, p.stock[id]])) as Record<StockId, number>, // sin las claves que no conoce
    cd: { ...p.cooldownEnd },
    am: p.ammo
  };
}
