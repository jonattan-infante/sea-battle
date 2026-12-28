// Números de juego. Fuente única de verdad: docs/game/GDD.md (las secciones se citan como §N).
// Cambiar el balance = cambiar este archivo; la lógica no lleva números mágicos.

const deg = Math.PI / 180;

// ---- Red y simulación (§13) ----
export const TICK_RATE = 20;
export const SNAPSHOT_RATE = 10;
export const INTERPOLATION_DELAY_MS = 100;
export const INTEREST_RADIUS = 300;
export const MAX_PLAYERS = 20;
export const INTENT_RATE_PER_SECOND = 10;
export const INTENT_BURST = 20;
export const DISCONNECT_GRACE = 10; // s que el barco sigue en el mundo tras desconectarse (P1)

// ---- Mundo (§4) ----
export const MAP_HALF_SIZE = 500;
export const NAV_LIMIT = 490;
export const PORT_POSITION = { x: 0, z: 0 };
export const PORT_RADIUS = 30;
export const SAFE_ZONE_RADIUS = 110;
// Zona segura bajo fuego (§11, 1.3): s que dura la marca desde la última andanada que un jugador dispara o le disparan.
// Mientras dura, la zona no le protege y el puerto no le abre. No es REPAIR_UNDER_FIRE_WINDOW (§8), que sigue aparte
export const UNDER_FIRE_WINDOW = 10;
export const RESPAWN_RING = { min: 60, max: 90 };
// Punto de último recurso de la aparición, si los 50 intentos en el anillo fallan: navegable para las 5 clases del jugador
// con el puerto de D92 (GDD §4, «Aparición de respaldo»; AC-176 iii, O-58)
export const RESPAWN_FALLBACK = { x: 0, z: 75 };
export const MERCHANT_RING = { min: 150, max: 330 };
export const PIRATE_RING = { min: 300, max: 460 };
export const GUNBOAT_RING = { min: 400, max: 470 }; // cañoneras de I2 (§9)
export const PIRATE_PORT_EXCLUSION = 130; // un pirata nunca entra en este radio (§9)

export interface IslandDef {
  id: string;
  x: number;
  z: number;
  radius: number;
}

export const ISLANDS: IslandDef[] = [
  { id: 'PORT', x: 0, z: 0, radius: 30 },
  { id: 'I1', x: 260, z: 200, radius: 45 },
  { id: 'I2', x: -300, z: 170, radius: 35 },
  { id: 'I3', x: -220, z: -280, radius: 55 },
  { id: 'I4', x: 250, z: -260, radius: 40 },
  { id: 'I5', x: 20, z: 360, radius: 30 },
  { id: 'I6', x: -410, z: -30, radius: 28 }
];

// Cada isla es la unión de 1 a 5 círculos (AC-199, opción B). La navegación y la colisión trabajan con la lista plana de
// los círculos de todas las formas (`islands`, un IslandDef por círculo), así que una isla de varios círculos no cambia
// el código: solo los datos
export type IslandArchetype = 'port' | 'tropical' | 'rocky' | 'reef' | 'cove';
export interface IslandShape {
  id: string;
  archetype: IslandArchetype;
  circles: { x: number; z: number; radius: number }[];
}
// Un amarre del puerto (GDD §4; AC-176): Q = (x, z), el punto del muelle en el borde de la unión, y ψ, el rumbo hacia
// fuera en grados (0 = +Z, 90 = +X). El barco atracado tiene el centro a L/2 + 2 m (su margen) de Q en el rumbo ψ, con la
// popa hacia el muelle y la proa hacia fuera
export interface Mooring {
  x: number;
  z: number;
  psiDeg: number;
}
export interface MapDef {
  id: string;
  shapes: IslandShape[];
  islands: IslandDef[]; // los círculos de todas las formas: con uno, el id de la forma; con varios, «id.k»
  moorings: readonly Mooring[]; // los jugadores aparecen en un amarre libre del puerto (AC-176); sin amarres, en el anillo de la 1.0
}

export function mapOf(id: string, shapes: IslandShape[], moorings: readonly Mooring[]): MapDef {
  const islands = shapes.flatMap((s) => s.circles.map((c, k) => ({ id: s.circles.length > 1 ? `${s.id}.${k}` : s.id, ...c })));
  return { id, shapes, islands, moorings };
}

// El mapa de la 1.0 (con los arquetipos que la 1.1 da a sus 7 formas): el de createWorld por defecto, la base de los tests,
// y la palanca de emergencia del servidor (SEA_BATTLE_MAP=1.0; E-1 de AC-210). Comparte la lista ISLANDS, y con ella el
// navegador y sus grafos (world.ts)
const ARCHETYPES_1_0: Record<string, IslandArchetype> = { PORT: 'port', I1: 'tropical', I2: 'rocky', I3: 'rocky', I4: 'rocky', I5: 'tropical', I6: 'tropical' };
export const MAP_1_0: MapDef = {
  ...mapOf('1.0', ISLANDS.map((i) => ({ id: i.id, archetype: ARCHETYPES_1_0[i.id], circles: [{ x: i.x, z: i.z, radius: i.radius }] })), []),
  islands: ISLANDS
};

// ---- Mapa de la 1.1 ----
// Puerto con forma de isla (D92, aprobado por Jonattan el 2026-10-19; GDD §4, tabla de círculos): 7 círculos, la ciudad
// este, la ciudad oeste, el fuerte, el muelle este, el palmar, la roca y el islote. Sus 12 amarres, en MOORINGS_1_1
export const PORT_SHAPE_1_1: IslandShape = {
  id: 'PORT',
  archetype: 'port',
  circles: [
    { x: 14, z: 8, radius: 22 },
    { x: -12, z: 8, radius: 22 },
    { x: 0, z: -22, radius: 15 },
    { x: 31, z: -6, radius: 17 },
    { x: -31, z: -4, radius: 17 },
    { x: -16, z: -30, radius: 9 },
    { x: -39, z: -31, radius: 4.5 }
  ]
};

// Islas de la 1.1 (D83, aprobada por Jonattan el 2026-10-18; GDD §4, ASSET-SPEC §9.7): uniones de círculos (AC-199,
// opción B). Las 6 islas de la 1.0 conservan su círculo o crecen alrededor de él, T1 y T2 son nuevas, E1 son los 3
// escollos y G1–G4 las 4 calas: con el puerto de D92, 50 círculos en 16 formas, la tabla de scripts/ux/mapa/circulos.py. Es el mapa
// del juego desde la 1.2: el servidor lo pone sin variables (server/features.ts, AC-210 a)
export const ISLAND_SHAPES_1_1: IslandShape[] = [
  PORT_SHAPE_1_1,
  { id: 'I1', archetype: 'tropical', circles: [{ x: 260, z: 200, radius: 45 }, { x: 212, z: 214, radius: 30 }, { x: 305, z: 182, radius: 28 }, { x: 225, z: 150, radius: 8 }, { x: 275, z: 255, radius: 7 }] },
  { id: 'I2', archetype: 'rocky', circles: [{ x: -305, z: 160, radius: 28 }, { x: -282, z: 188, radius: 18 }, { x: -318, z: 186, radius: 13 }, { x: -336, z: 138, radius: 6 }] },
  { id: 'I3', archetype: 'rocky', circles: [{ x: -220, z: -280, radius: 55 }, { x: -175, z: -250, radius: 30 }, { x: -158, z: -312, radius: 9 }] },
  { id: 'I4', archetype: 'rocky', circles: [{ x: 250, z: -260, radius: 40 }, { x: 212, z: -232, radius: 24 }, { x: 262, z: -218, radius: 18 }, { x: 205, z: -282, radius: 8 }] },
  { id: 'I5', archetype: 'tropical', circles: [{ x: 20, z: 360, radius: 30 }, { x: -14, z: 340, radius: 18 }, { x: 56, z: 338, radius: 8 }] },
  { id: 'I6', archetype: 'tropical', circles: [{ x: -413, z: -36, radius: 21 }, { x: -400, z: -18, radius: 12 }, { x: -368, z: -62, radius: 9 }] },
  { id: 'T1', archetype: 'tropical', circles: [{ x: 150, z: -150, radius: 22 }, { x: 128, z: -168, radius: 14 }, { x: 170, z: -132, radius: 12 }] },
  { id: 'T2', archetype: 'tropical', circles: [{ x: -170, z: 150, radius: 22 }, { x: -190, z: 132, radius: 14 }, { x: -150, z: 168, radius: 12 }] },
  { id: 'E1a', archetype: 'reef', circles: [{ x: 140, z: 260, radius: 7 }] },
  { id: 'E1b', archetype: 'reef', circles: [{ x: 117.5, z: 299, radius: 7 }] },
  { id: 'E1c', archetype: 'reef', circles: [{ x: 162.5, z: 299, radius: 7 }] },
  { id: 'G1', archetype: 'cove', circles: [{ x: 373.66, z: -373.66, radius: 13 }, { x: 355.27, z: -375.07, radius: 9 }, { x: 375.07, z: -355.27, radius: 9 }] },
  { id: 'G2', archetype: 'cove', circles: [{ x: -373.66, z: -373.66, radius: 13 }, { x: -375.07, z: -355.27, radius: 9 }, { x: -355.27, z: -375.07, radius: 9 }] },
  { id: 'G3', archetype: 'cove', circles: [{ x: -373.66, z: 373.66, radius: 13 }, { x: -355.27, z: 375.07, radius: 9 }, { x: -375.07, z: 355.27, radius: 9 }] },
  { id: 'G4', archetype: 'cove', circles: [{ x: 373.66, z: 373.66, radius: 13 }, { x: 375.07, z: 355.27, radius: 9 }, { x: 355.27, z: 375.07, radius: 9 }] }
];
// Los 12 amarres de D92 (GDD §4, «Amarres de D92»: los de puerto-forma-v3.json, la variante de la lámina aprobada), con Q
// 2 cm más fuera en ψ que en la lámina y a 2 decimales. La lámina los pone a su margen con 0,00 m de sobra, y al redondear
// Q a 2 decimales los amarres 4, 5 y 9 quedaban 2–5 mm dentro de su círculo; con los 2 cm, el centro atracado de cada
// clase queda ≥ 14 mm fuera de su margen (dev-npc, 2026-10-19)
export const MOORINGS_1_1: readonly Mooring[] = [
  { x: 14.0, z: 30.02, psiDeg: 0 },
  { x: 25.67, z: 26.68, psiDeg: 32 },
  { x: 34.12, z: 16.96, psiDeg: 66 },
  { x: 45.74, z: 2.51, psiDeg: 60 },
  { x: 47.85, z: -8.37, psiDeg: 98 },
  { x: 42.82, z: -18.24, psiDeg: 136 },
  { x: 32.78, z: -22.93, psiDeg: 174 },
  { x: -45.89, z: -12.25, psiDeg: 241 },
  { x: -47.58, z: -0.18, psiDeg: 283 },
  { x: -39.77, z: 10.59, psiDeg: 329 },
  { x: -24.94, z: 25.82, psiDeg: 324 },
  { x: -12.0, z: 30.02, psiDeg: 0 }
];
export const MAP_1_1: MapDef = mapOf('1.1', ISLAND_SHAPES_1_1, MOORINGS_1_1);

// El mapa del juego: el que pone el servidor sin variables, como en staging y prod (server/features.ts, AC-210 a). Lo leen
// también los tests que miden «el mapa del juego» (AC-20, AC-22 y AC-03 de AC-171, AC-210 c), así que siguen al valor por
// defecto sin nombrar un mapa. createWorld sigue con MAP_1_0 por defecto: la base de los tests (E-1)
export const GAME_MAP: MapDef = MAP_1_1;

// Un amarre está libre (AC-176) si ningún barco vivo, de cualquier clase, tiene el centro a < freeRadius m de su eje: el
// segmento de Q a Q + length m en el rumbo ψ (46 = 2 + 42 + 2: el Navío entero, con 2 m de holgura a cada lado)
export const MOORING_AXIS = { length: 46, freeRadius: 12 } as const;

// Sectores piratas en pantalla: NE = (x+, z−), NO = (x−, z−), SO = (x−, z+), SE = (x+, z+)
export const PIRATE_SECTORS = [
  { id: 'NE', sx: 1, sz: -1 },
  { id: 'NO', sx: -1, sz: -1 },
  { id: 'SO', sx: -1, sz: 1 },
  { id: 'SE', sx: 1, sz: 1 }
] as const;
export type PirateSectorId = (typeof PIRATE_SECTORS)[number]['id'];

// ---- Navegación (§6) ----
export const ARRIVE_DISTANCE = 2;
// Margen de navegación (§6): media eslora + 2 m desde el borde de la isla, para que el casco visible
// nunca entre en una isla. El radio de colisión sigue siendo el límite físico de último recurso.
export const NAV_CLEARANCE_EXTRA = 2;
export const NAV_NODE_SLACK = 1; // holgura de los nodos del grafo de rutas sobre el margen
// Giro casi en el sitio junto a una isla: con un error de rumbo > 45° el barco avanzaría mientras gira y el
// arco metería el casco en la costa. A ≤ 1 m/s el radio de giro es ~1 m y cabe en los 2 m extra del margen.
export const PIVOT_MIN_ANGLE = Math.PI / 4;
export const PIVOT_SPEED = 1;
export const PIVOT_ZONE = 8; // m por encima del margen de navegación
// Mercantes NPC (C3): cada NAV_REPLAN_TICKS comprueban que la recta desde donde están hasta su siguiente waypoint no pasa a
// menos de su radio + NAV_REPLAN_HULL_SLACK de la costa; si pasa, re-planifican desde ahí. La ruta se calcula una vez, y el
// arco de giro del mercante que volvía de la huida a 8,8 m/s junto a T2 lo sacaba de la recta: la nueva pasaba a 6,38 m de
// la costa (radio 7) y metía el casco 13,7 s. Con el margen entero en vez del casco, y para todos los barcos, cambiaban 201
// de 900 rutas del jugador sin evitar ningún contacto y una ruta de AC-20 entraba en un ciclo (producto, 2026-11-03)
export const NAV_REPLAN_TICKS = 10;
export const NAV_REPLAN_HULL_SLACK = 1; // m sobre el radio del casco
export const TURN_FACTORS = [
  { maxAngle: 45 * deg, factor: 1 },
  { maxAngle: 90 * deg, factor: 0.6 },
  { maxAngle: Infinity, factor: 0.4 }
];

// ---- Barcos (§6, §9) ----
export type ShipKind = 'player' | 'pirate' | 'merchant';

export interface ShipClassStats {
  id: string;
  label: string;
  kind: ShipKind;
  length: number;
  radius: number;
  maxHp: number;
  patrolSpeed: number; // NPC
  maxSpeed: number;
  accel: number;
  brake: number;
  turnRate: number; // rad/s
  cannonsPerSide: number;
  price: number; // oro (0 = inicial o no comprable)
  // Artillería propia (NPC); los jugadores usan CANNON_LEVELS
  cannon: CannonStats | null;
  reward: number;
  wreck: number;
  respawnTime: number;
}

export interface CannonStats {
  damage: number; // por bala
  accuracy: number;
  range: number;
  reload: number;
}

export const SHIP_CLASSES: Record<string, ShipClassStats> = {
  sloop: {
    id: 'sloop', label: 'Balandra', kind: 'player', length: 16, radius: 5, maxHp: 800,
    patrolSpeed: 14, maxSpeed: 14, accel: 4, brake: 6, turnRate: 90 * deg, cannonsPerSide: 4, price: 0,
    cannon: null, reward: 0, wreck: 0, respawnTime: 0
  },
  brig: {
    id: 'brig', label: 'Bergantín', kind: 'player', length: 24, radius: 7, maxHp: 1400,
    patrolSpeed: 12, maxSpeed: 12, accel: 3, brake: 5, turnRate: 70 * deg, cannonsPerSide: 6, price: 2000,
    cannon: null, reward: 0, wreck: 0, respawnTime: 0
  },
  // La Goleta y el Navío de línea (GDD §6): clases de la 1.1 que salen en la 1.3, sin interruptor (Q37, AC-226), con nivel
  // mínimo para comprarlas (SHIP_MIN_LEVEL)
  schooner: {
    id: 'schooner', label: 'Goleta', kind: 'player', length: 22, radius: 6, maxHp: 1100,
    patrolSpeed: 15, maxSpeed: 15, accel: 4.5, brake: 6, turnRate: 80 * deg, cannonsPerSide: 4, price: 3000,
    cannon: null, reward: 0, wreck: 0, respawnTime: 0
  },
  frigate: {
    id: 'frigate', label: 'Fragata', kind: 'player', length: 34, radius: 9, maxHp: 2200,
    patrolSpeed: 10, maxSpeed: 10, accel: 2.5, brake: 4, turnRate: 55 * deg, cannonsPerSide: 8, price: 6000,
    cannon: null, reward: 0, wreck: 0, respawnTime: 0
  },
  line: {
    id: 'line', label: 'Navío de línea', kind: 'player', length: 42, radius: 11, maxHp: 3200,
    patrolSpeed: 8.5, maxSpeed: 8.5, accel: 2, brake: 3.5, turnRate: 45 * deg, cannonsPerSide: 10, price: 12000,
    cannon: null, reward: 0, wreck: 0, respawnTime: 0
  },
  pirate: {
    id: 'pirate', label: 'Pirata', kind: 'pirate', length: 20, radius: 6, maxHp: 450,
    patrolSpeed: 6, maxSpeed: 11, accel: 3, brake: 5, turnRate: 70 * deg, cannonsPerSide: 4, price: 0,
    cannon: { damage: 22, accuracy: 0.6, range: 55, reload: 4.5 }, reward: 105, wreck: 25, respawnTime: 30
  },
  merchant: {
    id: 'merchant', label: 'Mercante', kind: 'merchant', length: 22, radius: 7, maxHp: 300,
    patrolSpeed: 7, maxSpeed: 9, accel: 2.5, brake: 4, turnRate: 50 * deg, cannonsPerSide: 0, price: 0,
    cannon: null, reward: 60, wreck: 15, respawnTime: 20
  },
  // Jefe de I2 (§9): facción pirata (mismas reglas de hostilidad); no reaparece por tiempo, sino tras CAPTAIN_KILLS_TO_SPAWN.
  // Aceleración y frenado no figuran en el GDD: los del Mercante, el otro NPC pesado
  captain: {
    id: 'captain', label: 'Capitán pirata', kind: 'pirate', length: 30, radius: 9, maxHp: 1800,
    patrolSpeed: 6, maxSpeed: 10, accel: 2.5, brake: 4, turnRate: 60 * deg, cannonsPerSide: 6, price: 0,
    cannon: { damage: 28, accuracy: 0.65, range: 65, reload: 4.0 }, reward: 600, wreck: 150, respawnTime: 0
  },
  // Cañonera pirata de I2 (§9): facción pirata, con su IA propia (mantener la distancia, HOSTILE_AI.gunboat.keepAway)
  gunboat: {
    id: 'gunboat', label: 'Cañonera pirata', kind: 'pirate', length: 28, radius: 8, maxHp: 900,
    patrolSpeed: 5, maxSpeed: 8, accel: 2.5, brake: 4, turnRate: 50 * deg, cannonsPerSide: 6, price: 0,
    cannon: { damage: 20, accuracy: 0.55, range: 65, reload: 5.0 }, reward: 210, wreck: 50, respawnTime: 45
  },
  // Galeón del tesoro (§9, 1.6): pasivo, así que su kind es el del mercante, pero responde a quien le hace daño (AC-167). No
  // reaparece por tiempo como un mercante: lo saca GALLEON_PERIOD
  galleon: {
    id: 'galleon', label: 'Galeón del tesoro', kind: 'merchant', length: 36, radius: 10, maxHp: 2400,
    patrolSpeed: 5, maxSpeed: 7, accel: 2, brake: 3.5, turnRate: 40 * deg, cannonsPerSide: 8, price: 0,
    cannon: { damage: 24, accuracy: 0.6, range: 60, reload: 5.0 }, reward: 600, wreck: 150, respawnTime: 0
  }
};

// El Capitán pirata se identifica por su clase: su kind es 'pirate' porque es de la facción hostil
export const CAPTAIN_CLASS = 'captain';
export const GUNBOAT_CLASS = 'gunboat';
export const GALLEON_CLASS = 'galleon';

export function navClearance(classId: string): number {
  return SHIP_CLASSES[classId].length / 2 + NAV_CLEARANCE_EXTRA;
}

// El astillero, por precio: el orden de la tabla «Ids de clase de la fila» (GDD §13)
export const PLAYER_SHIP_ORDER = ['sloop', 'brig', 'schooner', 'frigate', 'line'] as const;
export type PlayerShipClass = (typeof PLAYER_SHIP_ORDER)[number];
export const STARTING_SHIP: PlayerShipClass = 'sloop';
// Nivel mínimo para comprar (GDD §6, Q27; AC-162): solo la Goleta y el Navío
export const SHIP_MIN_LEVEL: Partial<Record<PlayerShipClass, number>> = { schooner: 5, line: 9 };

export const NPC_POPULATION = { pirate: 12, merchant: 8 } as const;
export const PIRATES_PER_SECTOR = 3;
// Con el I2 encendido (AC-51), 4 cañoneras sustituyen a 4 piratas y la población sigue en 20. Apagado, la de arriba
export const NPC_POPULATION_I2 = { pirate: 8, gunboat: 4, merchant: 8 } as const;
export const PIRATES_PER_SECTOR_I2 = 2;
export const GUNBOATS_PER_SECTOR = 1;

// ---- Combate (§7) ----
export const CANNONBALL_SPEED = 120; // m/s
export const ATTACK_MAX_DISTANCE = 200; // el ataque termina más allá
export const CANNON_LEVELS: (CannonStats & { label: string; price: number })[] = [
  { label: 'Cañón de 8 libras', damage: 30, accuracy: 0.7, range: 60, reload: 4.0, price: 0 },
  { label: 'Cañón de 12 libras', damage: 38, accuracy: 0.75, range: 70, reload: 3.5, price: 500 },
  { label: 'Cañón de 18 libras', damage: 48, accuracy: 0.8, range: 80, reload: 3.0, price: 1500 }
];
export const MAX_CANNON_RANGE = CANNON_LEVELS[CANNON_LEVELS.length - 1].range;
export const TAB_TARGET_RADIUS = 150;
export const PVP_ENABLED = true; // GDD Q1 (por defecto: PvP fuera de la zona segura)

// ---- Reparación (§8) ----
export const REPAIR_RATE = 0.04; // fracción de vida máx. por segundo
export const REPAIR_RATE_UNDER_FIRE = 0.015;
export const REPAIR_TICK = 0.5; // s entre incrementos
export const REPAIR_UNDER_FIRE_WINDOW = 3; // s desde el último daño
export const REPAIR_MAX_SPEED = 1; // m/s para empezar a reparar
export const LOW_HP_WARNING = 0.3;

// ---- NPC (§9) ----
export const PIRATE_AGGRO_RADIUS = 70;
export const PIRATE_DISENGAGE_TARGET = 110;
export const PIRATE_LEASH = 200;
export const PIRATE_ORBIT_RADIUS = 45;
export const PIRATE_ORBIT_SPEED = 8;
// La órbita apunta a un punto adelantado este ángulo sobre el círculo (rad). Perseguirlo recorta la cuerda: el radio de
// ese círculo se compensa con 1 / cos(ORBIT_LEAD) para que la órbita real sea la nominal (GDD §9, «Órbita real = nominal»)
export const ORBIT_LEAD = 0.45;
// Órbita del Capitán junto a la costa (C3, variante d): mira el arco de su órbita por delante en CAPTAIN_ARC_SAMPLES pasos de
// CAPTAIN_ARC_STEP rad (3 pasos = ORBIT_LEAD) y cuenta los puntos navegables seguidos, el «arco libre». Invierte el sentido
// solo si el suyo no llega a ORBIT_LEAD, el otro tiene al menos CAPTAIN_ARC_FLIP_GAIN pasos más y han pasado
// CAPTAIN_FLIP_MIN_INTERVAL s desde la última inversión. Con el arco corto apunta al último punto libre, y sin arco se queda
// en el punto de la órbita a su altura. Producto (2026-11-03): ninguna ventana de 16 s con ≥ 270° y < 10 m, ≥ 15 s entre
// inversiones, nunca más cerca de la costa que la base y 15 andanadas a ≤ 65 m
export const CAPTAIN_ARC_STEP = 0.15;
export const CAPTAIN_ARC_SAMPLES = 8;
export const CAPTAIN_ARC_FLIP_GAIN = 2;
export const CAPTAIN_FLIP_MIN_INTERVAL = 15;
export const PIRATE_PATROL_RADIUS = 120;
export const PIRATE_PATROL_WAIT = { min: 2, max: 5 };
export const PIRATE_RETURN_ARRIVE = 10;
export const THREAT_WINDOW = 10; // s para elegir al que más daño hizo
export const MERCHANT_FLEE_TIME = 12;
export const MERCHANT_ROUTE_POINTS = { min: 4, max: 6 };
export const NPC_RESPAWN_MIN_PLAYER_DISTANCE = 100;

// IA de los hostiles por clase (§9): detección, objetivo perdido, correa alrededor del origen, órbita y patrulla
export interface HostileAiStats {
  aggro: number; // m: entra en combate con un jugador atacable a esta distancia
  disengage: number; // m: objetivo perdido más allá
  leash: number; // m alrededor del origen (la guarida del capitán)
  orbitRadius: number;
  orbitSpeed: number;
  patrolRadius: number;
  // Mantener la distancia (cañonera): por encima de `approach` se acerca a velocidad máxima, por debajo de `flee` se aleja a
  // velocidad máxima sin dejar de disparar y entre los dos orbita. Sin él, se acerca por encima de orbitRadius + 6 y orbita
  keepAway?: { approach: number; flee: number };
}
export const HOSTILE_AI: Record<string, HostileAiStats> = {
  pirate: { aggro: PIRATE_AGGRO_RADIUS, disengage: PIRATE_DISENGAGE_TARGET, leash: PIRATE_LEASH, orbitRadius: PIRATE_ORBIT_RADIUS, orbitSpeed: PIRATE_ORBIT_SPEED, patrolRadius: PIRATE_PATROL_RADIUS },
  // El GDD fija detección, órbita y correa; objetivo perdido, velocidad de órbita y patrulla son "como el pirata"
  captain: { aggro: 90, disengage: PIRATE_DISENGAGE_TARGET, leash: 150, orbitRadius: 50, orbitSpeed: PIRATE_ORBIT_SPEED, patrolRadius: PIRATE_PATROL_RADIUS },
  // Detección (80 m), órbita (62 m a 6 m/s), correa (200 m) y bandas (64 / 55 m) del GDD; objetivo perdido (110 m) y
  // patrulla, "igual que el pirata"
  gunboat: {
    aggro: 80, disengage: PIRATE_DISENGAGE_TARGET, leash: PIRATE_LEASH, orbitRadius: 62, orbitSpeed: 6, patrolRadius: PIRATE_PATROL_RADIUS,
    keepAway: { approach: 64, flee: 55 }
  }
};

// ---- Capitán pirata (§9, I2) ----
export const CAPTAIN_KILLS_TO_SPAWN = 10; // piratas o cañoneras hundidos desde su última muerte o desde el arranque
export const CAPTAIN_LAIR_RADIUS = 440; // punto exterior del sector: su guarida
export const CAPTAIN_SPAWN_MIN_PLAYER_DISTANCE = 150;

// ---- Galeón del tesoro (§9, 1.6) ----
export const GALLEON_PERIOD = 600; // s desde el arranque, o desde que el anterior se hundió o escapó
export const GALLEON_SPAWN_MIN_PLAYER_DISTANCE = 150;
export const AGGRESSOR_WINDOW = 15; // s desde su último daño en los que un jugador es agresor (AC-167)
// Su ruta: 8 puntos a 250 m del puerto, a 22,5° + 45° × k, siempre en este sentido. En los múltiplos de 45°, los del NE y el
// SO caen en el margen de T1 y T2
export const GALLEON_ROUTE: readonly { x: number; z: number }[] = Array.from({ length: 8 }, (_, k) => {
  const a = (22.5 + 45 * k) * deg;
  return { x: PORT_POSITION.x + Math.sin(a) * 250, z: PORT_POSITION.z + Math.cos(a) * 250 };
});

// ---- Botín y economía (§10) ----
export const STARTING_GOLD = 100;
export const LOOT_DAMAGE_WINDOW = 60;
export const DEATH_GOLD_PENALTY = 0.1;
export const GOLD_CAP = 999_999;
export const WRECK_PICKUP_RADIUS = 8;
export const WRECK_LIFETIME = 30;

// ---- Mejoras y barcos (§11) ----
export type UpgradeId = 'cannons' | 'hull' | 'sails';
export const UPGRADE_LEVELS: Record<UpgradeId, { label: string; multipliers: number[]; prices: number[] }> = {
  cannons: { label: 'Cañones', multipliers: [1, 1, 1], prices: [0, 500, 1500] },
  hull: { label: 'Casco', multipliers: [1, 1.2, 1.4], prices: [0, 400, 1200] },
  sails: { label: 'Velas', multipliers: [1, 1.1, 1.2], prices: [0, 300, 900] }
};
export const MAX_UPGRADE_LEVEL = 3;
// Mejoras por barco (1.3; GDD §11, Q34): cada barco tiene sus niveles, y el precio es la base (los precios de
// UPGRADE_LEVELS, los de la Fragata) × cañones por banda / UPGRADE_PRICE_BASE_CANNONS. Cada precio sale entero
export const UPGRADE_PRICE_BASE_CANNONS = 8;
export function upgradePrice(classId: PlayerShipClass, upgrade: UpgradeId, level: number): number {
  const base = UPGRADE_LEVELS[upgrade].prices[level - 1];
  return base === undefined ? Infinity : (base * SHIP_CLASSES[classId].cannonsPerSide) / UPGRADE_PRICE_BASE_CANNONS;
}

// ---- Familias de barcos (1.3; GDD §6, Q33, Q38 y Q39) ----
// Solo aspecto. Las dos se compran, una vez cada una y para todos los barcos del jugador; sin familia («none»), los barcos
// se ven con el modelo procedural. SHIP_FAMILIES va en el orden de §6, el de `families` en la fila (GDD §13)
export const SHIP_FAMILIES = ['gb', 'es'] as const;
export type ShipFamily = (typeof SHIP_FAMILIES)[number];
export const NO_FAMILY = 'none';
export type FamilyChoice = ShipFamily | typeof NO_FAMILY; // la que usa el jugador: una familia que tiene o «sin familia»
export const FAMILY_PRICE = 4000;

// ---- Pertrechos: poderes y munición especial (1.4; GDD §7b, Q41 a Q45) ----
// 2 poderes de 15 s y 2 municiones especiales, que se compran con oro en el puerto y se gastan al usarlos; la bala rasa
// sigue infinita. Las cifras las decidió Jonattan el 2026-11-28 (Q41 a Q45): se cambian con producto, no aquí
export const POWER_IDS = ['wind', 'powder'] as const; // Viento a favor (velocidad) y Pólvora fina (daño)
export type PowerId = (typeof POWER_IDS)[number];
export const SPECIAL_AMMO_IDS = ['calibrated', 'light'] as const; // Bala calibrada (precisión) y Bala ligera (alcance)
export type SpecialAmmoId = (typeof SPECIAL_AMMO_IDS)[number];
export const NORMAL_AMMO = 'normal'; // la bala rasa, infinita
export type AmmoId = typeof NORMAL_AMMO | SpecialAmmoId;
// Los ids de la fila (GDD §13, `stock`), en el orden del catálogo de §7b
export const STOCK_IDS = [...POWER_IDS, ...SPECIAL_AMMO_IDS] as const;
export type StockId = PowerId | SpecialAmmoId;
export const POWER_DURATION = 15; // s: el efecto vale mientras world.time < activación + 15
export const POWER_COOLDOWN = 45; // s desde la activación hasta poder activar ese mismo poder otra vez
export const WIND_SPEED_FACTOR = 1.25; // sobre la velocidad máxima con Velas; giro, aceleración y frenado no cambian
export const POWDER_DAMAGE_FACTOR = 1.25; // sobre el daño por bala, con un solo redondeo al final
export const CALIBRATED_ACCURACY_BONUS = 0.15;
export const ACCURACY_CAP = 0.95; // siempre un 5 % de fallo por bala con la Bala calibrada
export const LIGHT_RANGE_BONUS = 15; // m
export const LIGHT_DAMAGE_FACTOR = 0.8;
export const POWER_PRICE = 100; // oro por lote
export const POWER_LOT = 1; // cargas por lote
export const POWER_STOCK_MAX = 5;
export const AMMO_PRICE = 300;
export const AMMO_LOT = 20; // andanadas por lote
export const AMMO_STOCK_MAX = 100;
// Pertrechos de bienvenida: los jugadores nuevos, el invitado en cada sesión y las filas v: 1 a v: 3 al entrar en la 1.4
export const STARTER_STOCK: Readonly<Record<StockId, number>> = Object.freeze({ wind: 1, powder: 1, calibrated: 20, light: 20 });

// ---- Muerte y reaparición (§12) ----
export const SINKING_TIME = 3;
export const DEATH_COUNTDOWN = 8;
// El servidor procesa "Zarpar" con el world.time del último tick, que va hasta 1 tick por detrás del reloj real con el
// que el cliente habilita el botón (QA H-10). Se acepta si la cuenta atrás acaba antes del próximo tick, con 1 tick
// más de margen por el retraso del setInterval: ≤ 0,1 s antes de los 8 s, imperceptible para el jugador.
export const RESPAWN_CLOCK_TOLERANCE = 2 / TICK_RATE;
export const SPAWN_PROTECTION = 15;

// ---- Validación de entradas ----
export const MAX_NAME_LENGTH = 16;

// ---- Experiencia, niveles e insignias (§10b, 1.1) ----
// XP de cada NPC por id de clase: vida / 15 si es hostil y vida / 30 si es pasivo, ×2 si es de evento (Capitán, Galeón).
// Toda clase NPC de SHIP_CLASSES necesita su fila (lo exige xp.test.ts)
export const NPC_XP: Record<string, number> = { merchant: 10, pirate: 30, gunboat: 60, captain: 240, galleon: 160 };
export const PVP_XP = 100; // por hundir a un jugador, repartida por daño como la de un NPC
// Factor de nivel en % (Δ = nivel de la víctima − nivel del atacante): +10 por nivel de más hasta +5 niveles (×1,5);
// −25 por nivel de menos, con suelo 0 (a −4 o menos no da nada)
export const XP_LEVEL_FACTOR = { upPercentPerLevel: 10, upMaxLevels: 5, downPercentPerLevel: 25 };
// Factor de repetición por pareja atacante → víctima: en los 30 min que siguen al primer hundimiento con XP, el 1.º al
// 100 %, el 2.º al 50 % y los siguientes a 0; pasada la ventana, la pareja vuelve a empezar
export const XP_REPEAT_WINDOW = 30 * 60; // s
export const XP_REPEAT_PERCENT = [100, 50];
export const XP_CAP = 9_999_999;
// XP total para llegar a cada nivel: LEVEL_XP[n − 1] es la del nivel n (1 a 20)
export const LEVEL_XP = [0, 60, 150, 300, 500, 800, 1200, 1700, 2400, 3300, 4500, 6000, 8000, 10500, 13500, 17000, 21000, 25500, 30500, 36000];
export const MAX_LEVEL = LEVEL_XP.length;
// Insignias en orden (rango 1 a 5) con el primer nivel de cada una
export const RANKS = [
  { label: 'Grumete', fromLevel: 1 },
  { label: 'Marinero', fromLevel: 5 },
  { label: 'Contramaestre', fromLevel: 9 },
  { label: 'Teniente', fromLevel: 13 },
  { label: 'Almirante', fromLevel: 17 }
] as const;
