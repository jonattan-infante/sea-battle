import { AmmoId, FamilyChoice, IslandDef, Mooring, PirateSectorId, PlayerShipClass, PowerId, ShipFamily, ShipKind, StockId, UpgradeId } from './constants';
import { Vec2 } from './vec';

export type Upgrades = Record<UpgradeId, number>; // nivel 1..3
// Los barcos del jugador, cada uno con sus niveles (1.3; GDD §11, Q34): tener un barco es tener su clave
export type ShipLevels = Partial<Record<PlayerShipClass, Upgrades>>;
// Las cargas de cada pertrecho (1.4; GDD §7b y §13): las 4 del catálogo y, de una fila v: 4, las claves que este juego no
// conoce, que se conservan al escribir y no se enseñan (GDD §13, «Formato de la fila (1.4)»)
export type Stock = Record<StockId, number> & { [key: string]: number };
// Instante (s de mundo) de cada poder: en `pw`, cuándo acaba el efecto; en `cd`, cuándo termina el enfriamiento
export type PowerTimes = Partial<Record<PowerId, number>>;

export type ShipState = 'alive' | 'sinking' | 'dead';

export type NpcAiState = 'patrol' | 'combat' | 'return' | 'route' | 'flee';

export interface NpcAi {
  state: NpcAiState;
  origin: Vec2; // origen del pirata o primer waypoint del mercante
  sector: number; // índice de sector pirata (−1 en mercantes)
  wait: number; // s de espera en patrulla
  targetId: string | null;
  route: Vec2[];
  routeIndex: number;
  fleeUntil: number;
  threatId: string | null; // barco del que huye
  // Capitán: sentido de la órbita (1 o −1, por defecto 1). Se invierte cuando el punto adelantado cae en el margen de una
  // isla y el del otro sentido no (C3)
  orbitDir?: number;
  orbitFlipAt?: number; // s de mundo de su última inversión (CAPTAIN_FLIP_MIN_INTERVAL)
  // Sin arco libre en ningún sentido: se queda en el punto de la órbita a su altura, a tiro (producto, opción i). Se calcula
  // en cada tick de combate; fuera de ese caso, false
  orbitHold?: boolean;
}

export interface DamageEntry {
  playerId: string;
  shipId: string;
  amount: number;
  at: number;
  firstAt: number;
}

export interface Ship {
  id: string;
  kind: ShipKind;
  classId: string;
  name: string;
  ownerId: string | null;
  pos: Vec2;
  heading: number;
  speed: number;
  hp: number;
  maxHp: number;
  state: ShipState;
  stateTimer: number; // s restantes hundiéndose o hasta reaparecer (NPC)
  destination: Vec2 | null;
  path: Vec2[];
  attackTargetId: string | null;
  reload: number;
  repairing: boolean;
  repairClock: number;
  lastDamagedAt: number;
  damage: DamageEntry[];
  protectedUntil: number;
  underFireUntil: number; // instante en que caduca la marca de bajo fuego (§11, 1.3); −∞ sin marca. Solo la llevan los jugadores
  ai: NpcAi | null;
  disconnectedAt: number | null;
  accuracyOverride?: number; // solo escenarios de prueba (server/scenarios.ts): precisión fija de sus andanadas
  respawnPos?: Vec2; // solo escenarios de prueba (server/scenarios.ts): NPC que reaparece aquí, quieto y sin IA
  holdPosition?: boolean; // solo escenarios de prueba (server/scenarios.ts): pirata que no patrulla; tras un combate vuelve a su puesto y espera allí
  anchored?: boolean; // solo escenarios de prueba: tampoco se mueve en combate y dispara desde su puesto (AC-124, E13; el Galeón, AC-307)
}

export interface DeathInfo {
  by: string | null; // nombre de quien hundió al jugador
  goldLost: number;
  at: number; // tiempo de simulación
}

export interface Player {
  id: string;
  name: string;
  shipId: string;
  gold: number;
  ships: ShipLevels; // los barcos que tiene, con sus niveles; siempre con activeShip (1.3; GDD §11)
  activeShip: PlayerShipClass;
  families: ShipFamily[]; // las familias compradas, en el orden de SHIP_FAMILIES (1.3; GDD §6)
  family: FamilyChoice; // la que usa: una de families o «sin familia»
  kills: number;
  deaths: number;
  death: DeathInfo | null;
  xp: number; // experiencia total (§10b); el nivel se calcula de ella y no se guarda aparte
  // Pertrechos (1.4; GDD §7b): son del jugador, no del barco. Las cargas se guardan; la munición cargada, los poderes
  // activos y los enfriamientos son de la partida, como la vida y la posición (GDD §13)
  stock: Stock;
  ammo: AmmoId; // la munición cargada: vale para las andanadas siguientes
  powerEnd: PowerTimes; // fin del efecto de cada poder activado (activación + 15 s, o el instante del hundimiento)
  cooldownEnd: PowerTimes; // fin del enfriamiento de cada poder (activación + 45 s)
}

// Pareja atacante → víctima con hundimientos con XP en su ventana: desde cuándo y cuántos lleva (1 o 2)
export interface XpPair {
  since: number;
  kills: number;
}

// Un hundimiento entre jugadores, sin nombres ni ids: el nivel de la víctima y el de cada atacante con la XP que cobró
export interface PvpSinkRecord {
  victimLevel: number;
  attackers: { level: number; xp: number }[];
}

export interface Projectile {
  id: number;
  ownerShipId: string;
  targetShipId: string;
  hits: number;
  misses: number;
  damagePerBall: number;
  elapsed: number;
  duration: number;
}

export interface Wreck {
  id: string;
  pos: Vec2;
  gold: number;
  expiresAt: number;
}

export type Island = IslandDef;

export type GameEvent =
  // am: munición especial de la andanada (c: calibrada, l: ligera; sin campo, la rasa); pf: lanzada con la Pólvora fina (1.4)
  | { type: 'volley'; shipId: string; targetId: string; from: Vec2; to: Vec2; duration: number; hits: number; cannons: number; am?: 'c' | 'l'; pf?: true }
  | { type: 'impact'; shipId: string; byShipId: string; damage: number; hits: number; misses: number; pos: Vec2 }
  | { type: 'sunk'; shipId: string; byShipId: string | null; pos: Vec2 }
  | { type: 'loot'; playerId: string; gold: number; pos: Vec2; source: 'kill' | 'wreck' | 'pvp' }
  | { type: 'xp'; playerId: string; xp: number; pos: Vec2; source: 'kill' | 'pvp' } // solo al dueño, en el tick del oro
  | { type: 'respawn'; shipId: string }
  | { type: 'wreck'; wreckId: string; pos: Vec2; gold: number; expiresAt: number }
  | { type: 'wreckGone'; wreckId: string }
  // Capitán pirata (§9): se envían a todos los jugadores, estén donde estén (AC-111)
  | { type: 'captain'; shipId: string; sector: PirateSectorId; pos: Vec2 } // cuadrante y punto de la guarida (aviso de D49)
  | { type: 'captainDown'; shipId: string; names: string[]; more: number; pos: Vec2 } // hasta 3 nombres por daño y "y N más"
  // Galeón del tesoro (§9, 1.6): también para todos. Aparece, escapa al cerrar la vuelta o se hunde (AC-166)
  | { type: 'galleon'; shipId: string; sector: PirateSectorId; pos: Vec2 }
  | { type: 'galleonGone'; shipId: string }
  | { type: 'galleonDown'; shipId: string; names: string[]; more: number; pos: Vec2 };

// El reloj y el azar del Galeón (AC-306). Su azar es aparte del de `rng`: con él encendido, el resto del mundo sale igual
export interface GalleonClock {
  wait: number; // s entre uno y otro; ∞: solo sale a mano (tests, escenarios y el servidor sin NPC)
  nextAt: number; // s de mundo en que sale el siguiente; ∞ mientras hay uno
  rng: () => number;
}

export interface World {
  time: number;
  tick: number;
  ships: Map<string, Ship>;
  players: Map<string, Player>;
  projectiles: Projectile[];
  wrecks: Wreck[];
  islands: Island[]; // los círculos de las islas del mapa (cada isla, la unión de 1 a 5; AC-199)
  moorings: readonly Mooring[]; // los amarres del puerto en los que aparecen los jugadores (AC-176): los da el mapa; sin ellos, el anillo
  events: GameEvent[];
  rng: () => number;
  nextId: number;
  killsSinceBoss: number;
  galleon: GalleonClock | null; // Galeón del tesoro (1.6); null: apagado, y entonces no sale ni a mano
  i2: boolean; // I2 encendido (AC-187): sin él no aparece el Capitán pirata. Lo decide el servidor (SEA_BATTLE_I2)
  xpPairs: Map<string, Map<string, XpPair>>; // atacante → víctima (ids de jugador): ventana de repetición (§10b)
  pvpLog: PvpSinkRecord[]; // hundimientos entre jugadores para el log del servidor (AC-148); lo vacía el servidor
  startingGold?: number; // solo escenarios de prueba (server/scenarios.ts); por defecto STARTING_GOLD
  startingXp?: number; // solo escenarios de prueba (server/scenarios.ts); por defecto 0. La XP de la fila gana
  startingHull?: number; // solo escenarios de prueba: fracción de la vida máxima con la que entra un jugador; por defecto 1
  // solo escenarios de prueba (la tienda de la 1.3): los barcos con sus niveles, el activo y las familias de quien entra sin
  // progreso guardado. El oro, si lo trae, gana a startingGold
  startingProgress?: { gold?: number; ships: ShipLevels; activeShip: PlayerShipClass; families: ShipFamily[]; family: FamilyChoice; stock?: Record<StockId, number> };
}

// ---- Red (servidor → cliente) ----

export interface ShipSnapshot {
  id: string;
  k: ShipKind;
  c: string; // classId
  n: string; // nombre
  o: string | null; // ownerId
  x: number;
  z: number;
  h: number;
  s: number;
  hp: number;
  mhp: number;
  st: ShipState;
  t: string | null; // objetivo de ataque
  r: boolean; // reparando
  pu: number; // fin de la protección en tiempo de servidor (0 = sin protección); no cambia con el reloj
  lv?: number; // nivel del jugador (§10b), solo en barcos de jugador: cambia al subir de nivel
  uf?: number; // fin de la marca de bajo fuego en tiempo de servidor (0 = sin marca), solo en barcos de jugador (§11, 1.3): cambia como mucho una vez por andanada
  fa?: FamilyChoice; // familia del jugador (1.3; GDD §6), solo en barcos de jugador y también «none»: viaja al entrar y al cambiar
  // Poderes (1.4; GDD §7b y §13): el instante en que acaba cada poder activado (w: Viento, p: Pólvora), en tiempo de servidor.
  // Cambia al activarse y al cortarse (al hundirse), nunca al acabar solo: el cliente lo apaga con su reloj, como `uf`
  pw?: { w?: number; p?: number };
}

// Al entrar en el área de interés se envía el barco completo; después, solo los campos que cambiaron
export type ShipDelta = Partial<ShipSnapshot> & { id: string };

export interface WreckView {
  id: string;
  x: number;
  z: number;
  gold: number;
  expiresAt: number; // tiempo de servidor en que desaparece (parpadeo final, VFX §14)
}

export interface Notice {
  kind: 'info' | 'error';
  text: string;
}

// Un único mensaje por envío (≤ 10/s, AC-88). Si no hay nada que contar, no se envía (AC-87).
export interface ServerFrame {
  t: number; // tiempo del servidor (s)
  full?: true; // snapshot completo (al entrar)
  s?: ShipDelta[];
  r?: string[]; // barcos que salieron del área de interés o del mundo
  e?: GameEvent[];
  w?: WreckView[]; // restos activos (solo en el snapshot completo)
  me?: PlayerView; // vista privada, solo cuando cambia
  n?: Notice[];
}

export interface PlayerView {
  id: string;
  name: string;
  shipId: string;
  gold: number;
  ships: ShipLevels; // los barcos propios con sus niveles (1.3): viajan al entrar y al cambiar, nunca en reposo
  activeShip: PlayerShipClass;
  families: ShipFamily[];
  family: FamilyChoice;
  kills: number;
  deaths: number;
  death: { by: string | null; goldLost: number; respawnAt: number } | null; // respawnAt en tiempo de servidor
  xp: number; // el nivel y la insignia se calculan con levelOf y rankOf (src/game/xp.ts)
  // Pertrechos propios (1.4; GDD §13): las cargas de los 4 (sin las claves que el juego no conoce), el fin del enfriamiento
  // de cada poder y la munición cargada. Viajan al entrar y al cambiar: compra, activación, andanada especial y munición
  stock: Record<StockId, number>;
  cd: PowerTimes;
  am: AmmoId;
  unsaved?: boolean; // AC-132: la BD no guarda (solo jugadores con cuenta); al volver a false, la escritura está confirmada
}

export interface Welcome {
  playerId: string;
  shipId: string;
  time: number; // tiempo del servidor al dar la bienvenida (sincroniza el reloj)
  mapHalfSize: number;
  islands: Island[];
  tickRate: number;
  snapshotRate: number;
  interestRadius: number;
  npcClasses: string[]; // las clases de NPC que pueden salir (world.ts, npcClasses): el cliente solo precarga sus modelos
  // 1.4 (AC-261 f): entró con los pertrechos de bienvenida (jugador nuevo, fila v: 1 a v: 3 o invitado en una sesión nueva).
  // El cliente enseña el aviso de bienvenida de GDD §7b, punto 9, una vez por entrada
  starter?: true;
}
