// Escena sintética sin servidor para QA y capturas (dueño: capa de render). Barcos que navegan solos,
// andanadas programadas y eventos con el mismo formato que el servidor (src/game/types.ts), para que el
// runtime los dibuje exactamente igual que una partida. Tres escenas: la portada de la landing
// (ART-DIRECTION §16.1), la escena estándar de AC-89 (20 jugadores + 20 NPC + 1, con ≥ 6 duelos) y un
// escaparate para capturas antes/después (barco propio protegido, objetivo fuera de alcance, estela, placas).
// Islas (AC-210, producto, BACKLOG :1936): las escenas de prueba (la estándar, la galería, la de daño y el escaparate) van con
// las del mapa del juego, las de la bienvenida del cliente conectado o GAME_MAP sin ella (sceneIslands): la estándar es la de
// AC-89 y AC-200 (b), y sus capturas no pueden enseñar barcos sobre los lóbulos de la 1.1. La portada (hero) va siempre con las
// de GAME_MAP desde la 1.5 (D152): su encuadre se compone sobre ellas. islandsForScene las reparte; el runtime las pinta
import { AmmoId, CANNON_LEVELS, CANNONBALL_SPEED, FamilyChoice, GAME_MAP, IslandDef, navClearance, NORMAL_AMMO, PLAYER_SHIP_ORDER, SHIP_CLASSES, ShipKind } from '../game/constants';
import { volleyAccuracy, volleyDamage } from '../game/stats';
import { GameEvent, PlayerView, Welcome, WreckView } from '../game/types';
import { createRng } from '../game/vec';
import { DAMAGE_TEXT } from './art';
import type { RenderShip } from './game-client';
import type { RenderSource } from './runtime';

// 1.4: los poderes de la escena estándar con pertrechos, en ciclos de 15 s activos y 5 s sin poder (AC-281 a y e)
const POWER_CYCLE = 20;

export type SceneName = 'hero' | 'standard' | 'showcase' | 'damage' | 'gallery';

export interface SceneShip {
  id: string;
  kind: ShipKind;
  classId: string;
  name: string;
  x: number;
  z: number;
  heading: number;
  hp: number; // fracción de la vida máxima
  speed: number; // m/s
  orbit: number; // radio del círculo que describe (0 = línea recta)
  targetId?: string; // objetivo fijo (si no, el del duelo)
  protectedFor?: number; // s de protección desde el inicio de la escena
  level?: number; // nivel de un jugador (1.1, la insignia de su placa); por defecto, el 1
  family?: FamilyChoice; // familia de un jugador (1.3, el modelo de AC-227); por defecto, sin familia
  // Poderes (1.4, `pw`): los que lleva. `fixed`: activos desde el principio y sin acabar (las capturas de las láminas A y C);
  // si no, en ciclos de 15 s activos y 5 s sin poder, desfasados por barco (AC-281 a y e: poderes que empiezan y acaban)
  powers?: { w?: boolean; p?: boolean; fixed?: boolean; endAt?: number };
}

export interface SceneDuel {
  shooter: string;
  target: string;
  period: number; // s entre andanadas
  offset: number; // s hasta la primera
  accuracy: number;
  am?: 'c' | 'l'; // 1.4 (§17.5): munición especial de sus andanadas
  pf?: true; // con la Pólvora (§17.4)
}

export interface SceneSpec {
  name: SceneName;
  focus: { x: number; z: number };
  ships: SceneShip[];
  duels: SceneDuel[];
  seed: number;
  captureAt?: number; // s de escena en los que la composición queda como se diseñó (capturas)
  myShipId?: string; // barco "propio" (anillo propio, placa propia, alcance del objetivo)
}

// Cámara para la que se compone la escena (px CSS y ppm del preset activo)
export interface SceneView {
  w: number;
  h: number;
  ppm: number;
  sinT: number;
}

interface Motion {
  ship: RenderShip;
  x0: number;
  z0: number;
  heading0: number;
  speed: number;
  orbit: number;
}

interface Duel extends SceneDuel {
  next: number;
  instant?: number; // O-275: el índice del instante de la andanada forzada que viene (fire)
}

// Las islas de una escena: las de la bienvenida del cliente conectado, que son las que manda el servidor (con el mapa por
// defecto, las de la 1.1; con la palanca de E-1, las de la 1.0, como pide el A/B de AC-90), o las del mapa del juego si no
// hay bienvenida. Las escenas se abren desde la partida (runtime.startScene, por el puente de pruebas), así que en la
// práctica siempre hay bienvenida
export function sceneIslands(welcome: Pick<Welcome, 'islands'> | null | undefined): readonly IslandDef[] {
  return welcome?.islands?.length ? welcome.islands : GAME_MAP.islands;
}

// Las islas que pinta y usa cada escena: las de la bienvenida en las de prueba; en la portada (hero), las de GAME_MAP, con las
// que se compone (D152), aunque el servidor lleve la palanca de la 1.0
export function islandsForScene(name: SceneName, welcome: Pick<Welcome, 'islands'> | null | undefined): readonly IslandDef[] {
  return name === 'hero' ? GAME_MAP.islands : sceneIslands(welcome);
}

// O-311 (aceptación de QA-109 y QA-110, punto 3): el dado del jitter del número de daño (VFX-SPEC §9) es otro que el de la
// escena, para que sus tiradas no muevan las de las andanadas (las cifras de la captura B)
const NUMBER_JITTER_SALT = 0x5f3759df;
// O-311: lo que deja frameShip entre el barco y el borde: la mitad del número más ancho de la captura B (el de la Pólvora con
// el barril, 74 px CSS en QA-110; 40 con holgura para la fuente de otro sistema), el peor jitter y 8 px de margen
export const NUMBER_ROOM_PX = 40 + DAMAGE_TEXT.jitterPx + 8;

export class SyntheticSource implements RenderSource {
  readonly myShipId: string | null;
  readonly player: PlayerView | null = null;
  readonly welcome: Welcome | null = null;
  readonly islands: readonly IslandDef[]; // las que pinta el runtime con esta fuente (no tiene bienvenida)
  focus: { x: number; z: number }; // fijo salvo con frameShip (O-311)
  readonly spec: SceneSpec;
  private readonly ships: RenderShip[] = [];
  private readonly byId = new Map<string, RenderShip>();
  private readonly motions: Motion[] = [];
  private readonly duels: Duel[];
  private readonly pending: { at: number; event: GameEvent }[] = [];
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private readonly rng: () => number;
  private readonly jitterRng: () => number; // O-311: el del número de daño
  // O-275: los dados de cada instante de las andanadas forzadas, por barco (1 número por cañón). Salen del dado de la escena
  // una sola vez, en el orden de los índices, y valen para todas las municiones de ese instante
  private readonly instantDice = new Map<string, number[][]>();
  private readonly powered: { ship: RenderShip; spec: NonNullable<SceneShip['powers']>; phase: number }[] = [];
  private readonly t0 = performance.now();
  private time = 0;

  constructor(spec: SceneSpec, islands: readonly IslandDef[]) {
    this.spec = spec;
    this.islands = islands;
    this.focus = { ...spec.focus };
    this.myShipId = spec.myShipId ?? null;
    this.rng = createRng(spec.seed);
    this.jitterRng = createRng(spec.seed ^ NUMBER_JITTER_SALT);
    const targets = new Map(spec.duels.map((d) => [d.shooter, d.target]));
    for (const s of spec.ships) {
      const maxHp = SHIP_CLASSES[s.classId]?.maxHp ?? 500;
      const ship: RenderShip = {
        id: s.id, kind: s.kind, classId: s.classId, name: s.name, ownerId: s.kind === 'player' ? `owner-${s.id}` : null,
        x: s.x, z: s.z, heading: s.heading, speed: s.speed, hp: Math.round(maxHp * s.hp), maxHp, state: 'alive',
        targetId: s.targetId ?? targets.get(s.id) ?? null, repairing: false, protectedUntil: s.protectedFor ?? 0, underFireUntil: 0, sinkingSince: 0,
        level: s.kind === 'player' ? s.level ?? 1 : null,
        family: s.kind === 'player' ? s.family ?? 'none' : null,
        powers: null
      };
      if (s.powers) this.powered.push({ ship, spec: s.powers, phase: (this.powered.length * 3.7) % POWER_CYCLE });
      this.ships.push(ship);
      this.byId.set(s.id, ship);
      this.motions.push({ ship, x0: s.x, z0: s.z, heading0: s.heading, speed: s.speed, orbit: s.orbit });
    }
    this.duels = spec.duels.map((d) => ({ ...d, next: d.offset }));
  }

  update(nowMs: number): void {
    const t = (nowMs - this.t0) / 1000;
    this.time = t;
    for (const m of this.motions) {
      const s = m.ship;
      if (m.orbit > 0) {
        // Círculo con centro fijo: la posición inicial está en el círculo y el rumbo es la tangente
        const omega = m.speed / m.orbit;
        const cx = m.x0 + Math.cos(m.heading0) * m.orbit;
        const cz = m.z0 - Math.sin(m.heading0) * m.orbit;
        const a = Math.atan2(m.x0 - cx, m.z0 - cz) + omega * t;
        s.x = cx + Math.sin(a) * m.orbit;
        s.z = cz + Math.cos(a) * m.orbit;
        s.heading = a + Math.PI / 2;
      } else {
        s.x = m.x0 + Math.sin(m.heading0) * m.speed * t;
        s.z = m.z0 + Math.cos(m.heading0) * m.speed * t;
      }
    }
    // Los poderes de la escena (1.4): fijos, o en ciclos que se activan y acaban. Un objeto nuevo solo al cambiar, como `pw`
    for (const p of this.powered) {
      const end = p.spec.fixed ? (p.spec.endAt ?? 1e6) : Math.floor((t + p.phase) / POWER_CYCLE) * POWER_CYCLE - p.phase + 15;
      const cur = p.ship.powers;
      const w = p.spec.w ? end : undefined;
      const pp = p.spec.p ? end : undefined;
      if (!cur || cur.w !== w || cur.p !== pp) p.ship.powers = { ...(w !== undefined ? { w } : {}), ...(pp !== undefined ? { p: pp } : {}) };
    }
    for (const d of this.duels) {
      if (t >= d.next) {
        this.volley(d, t);
        d.next += d.period;
      }
    }
    if (this.pending.length > 0) {
      let i = 0;
      while (i < this.pending.length && this.pending[i].at <= t) this.emit(this.pending[i++].event);
      if (i > 0) this.pending.splice(0, i);
    }
  }

  // Fuerza la andanada de un barco en el próximo frame (capturas deterministas). Con `instant` (un entero ≥ 0), la andanada
  // tira con los dados de ese instante, los mismos para todas las municiones (O-275, la captura B): como la calibrada tiene
  // más precisión que la rasa, nunca da menos impactos en el mismo instante, con cualquier semilla y en cualquier orden. Sin
  // `instant`, con el dado de la escena, como antes
  fire(shooterId: string, instant?: number): void {
    for (const d of this.duels) {
      if (d.shooter !== shooterId) continue;
      d.next = this.time;
      if (instant !== undefined && Number.isInteger(instant) && instant >= 0) d.instant = instant;
      else delete d.instant;
    }
  }

  private diceOf(shooterId: string, instant: number, cannons: number): number[] {
    let dice = this.instantDice.get(shooterId);
    if (!dice) this.instantDice.set(shooterId, (dice = []));
    while (dice.length <= instant) dice.push(Array.from({ length: cannons }, () => this.rng()));
    return dice[instant];
  }

  // O-311: el jitter horizontal del número de daño (VFX-SPEC §9, ±10 px), con la semilla de la escena: la misma escena saca los
  // mismos números en el mismo sitio en cada corrida. El runtime lo usa con esta fuente; en partida, Math.random
  numberJitter(): number {
    return (this.jitterRng() * 2 - 1) * DAMAGE_TEXT.jitterPx;
  }

  // O-311: corre el foco en horizontal lo justo para que un barco quede a ≥ roomPx de los 2 bordes de una vista de w px CSS
  // con ppm px/m (la cámara no tiene guiñada: la x de pantalla es la x del mundo). Lo usa la captura B, para que en 390×844
  // el número del pirata salga entero con cualquier jitter; en escritorio no lo mueve
  frameShip(id: string, view: { w: number; ppm: number }, roomPx = NUMBER_ROOM_PX): void {
    const ship = this.byId.get(id);
    if (!ship) return;
    const half = (view.w / 2 - roomPx) / view.ppm; // lo más lejos del foco que puede quedar el barco, en m
    const dx = ship.x - this.focus.x;
    if (dx > half) this.focus = { x: ship.x - half, z: this.focus.z };
    else if (dx < -half) this.focus = { x: ship.x + half, z: this.focus.z };
  }

  // La munición y la Pólvora de las andanadas de un barco (1.4; las capturas de la lámina B, D135)
  setVolley(shooterId: string, am?: 'c' | 'l', pf = false): void {
    for (const d of this.duels) {
      if (d.shooter !== shooterId) continue;
      if (am) d.am = am;
      else delete d.am;
      if (pf) d.pf = true;
      else delete d.pf;
    }
  }

  private volley(d: Duel, t: number): void {
    const instant = d.instant;
    delete d.instant; // solo la andanada forzada
    const shooter = this.byId.get(d.shooter);
    const target = this.byId.get(d.target);
    if (!shooter || !target) return;
    const stats = SHIP_CLASSES[shooter.classId];
    const cannons = stats?.cannonsPerSide ?? 0;
    if (cannons === 0) return;
    // La precisión y el daño por bala con la munición y la Pólvora, como el servidor: volleyAccuracy con la precisión del
    // duelo como la de los cañones (O-260: la calibrada acierta más, lámina B) y volleyDamage (O-228)
    const ammo: AmmoId = d.am === 'c' ? 'calibrated' : d.am === 'l' ? 'light' : NORMAL_AMMO;
    const accuracy = volleyAccuracy(d.accuracy, ammo);
    const dice = instant !== undefined ? this.diceOf(d.shooter, instant, cannons) : null;
    let hits = 0;
    for (let i = 0; i < cannons; i++) if ((dice ? dice[i] : this.rng()) < accuracy) hits++;
    const distance = Math.hypot(target.x - shooter.x, target.z - shooter.z);
    const duration = distance / CANNONBALL_SPEED;
    const damage = volleyDamage((stats.cannon ?? CANNON_LEVELS[CANNON_LEVELS.length - 1]).damage, ammo, d.pf === true);
    const volley: GameEvent = { type: 'volley', shipId: shooter.id, targetId: target.id, from: { x: shooter.x, z: shooter.z }, to: { x: target.x, z: target.z }, duration, hits, cannons };
    if (d.am) volley.am = d.am;
    if (d.pf) volley.pf = true;
    this.emit(volley);
    const impact: GameEvent = { type: 'impact', shipId: target.id, byShipId: shooter.id, damage: hits * damage, hits, misses: cannons - hits, pos: { x: target.x, z: target.z } };
    this.pending.push({ at: t + duration, event: impact });
    this.pending.sort((a, b) => a.at - b.at);
  }

  private emit(event: GameEvent): void {
    this.listeners.forEach((l) => l(event));
  }

  serverTime(): number {
    return this.time;
  }

  getShip(id: string | null | undefined): RenderShip | undefined {
    return id ? this.byId.get(id) : undefined;
  }

  // QA: deja un barco quieto en (x, z) con un rumbo; la escena recalcula la posición desde su origen en cada tick
  setPose(id: string, x: number, z: number, heading: number): void {
    const m = this.motions.find((q) => q.ship.id === id);
    if (!m) return;
    m.x0 = m.ship.x = x;
    m.z0 = m.ship.z = z;
    m.heading0 = m.ship.heading = heading;
  }

  onMembership(l: (list: RenderShip[]) => void): () => void {
    l(this.ships);
    return () => undefined;
  }

  onWrecks(l: (list: WreckView[]) => void): () => void {
    l([]);
    return () => undefined;
  }

  onEvent(l: (e: GameEvent) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

// El círculo principal de una isla: el de su id con un solo círculo (la 1.0) o el primero de su forma, «<id>.0» (la 1.1, donde
// es el mismo círculo que en la 1.0 para I1, I4 e I5)
function island(id: string, islands: readonly IslandDef[]): IslandDef {
  return islands.find((i) => i.id === id || i.id === `${id}.0`) ?? islands.find((i) => !i.id.startsWith('PORT')) ?? islands[0];
}

// Punto del agua en una fracción de la pantalla para una cámara con foco `focus`
function at(view: SceneView, focus: { x: number; z: number }, fx: number, fy: number): { x: number; z: number } {
  return { x: focus.x + ((fx - 0.5) * view.w) / view.ppm, z: focus.z + ((fy - 0.5) * view.h) / (view.ppm * view.sinT) };
}

// Foco que deja el centro de la isla en la fracción (fx, fy) de la pantalla
function focusFor(view: SceneView, isle: IslandDef, fx: number, fy: number): { x: number; z: number } {
  return { x: isle.x - ((fx - 0.5) * view.w) / view.ppm, z: isle.z - ((fy - 0.5) * view.h) / (view.ppm * view.sinT) };
}

// ART-DIRECTION §16.1 (D14; D152, con el mapa y los barcos de la 1.5): una Fragata española y un pirata
// intercambiando andanadas con humo, con una isla en una esquina. La Fragata navega al oeste-suroeste con la banda de babor
// (sur) hacia el pirata, que navega al este-nordeste más abajo: con ±18–20° de rumbo se ven las velas de los dos.
// La acción queda a la derecha en escritorio (el logo y el lema van a la izquierda, x = 120…680) y en la mitad
// inferior en móvil (texto en y = 30 % y botones fijos abajo). Las posiciones son las del instante de captura.
// Coreografía para T = 7,3 s: andanada de la Fragata en T − 1,05 (su humo ya creció), la del pirata en T − 0,85
// (salpicaduras junto a la Fragata) y otra de la Fragata en T − 0,34 (sus 8 cañones ya han disparado: humo en toda la banda,
// los últimos fogonazos y balas en vuelo). Con 45 ms entre cañones, las dos primeras terminan de impactar antes de T − 0,12 y
// la tercera no llega hasta después de T: ningún casco sale con el destello de impacto (120 ms).
export const HERO_CAPTURE_S = 7.3;

export function heroScene(view: SceneView): SceneSpec {
  const portrait = view.h > view.w;
  // El volcán, I3, arriba: al sur y al oeste solo hay mar, donde van el texto y la acción. En escritorio, en la esquina
  // derecha, con la lava asomando por el borde; en vertical, con el cráter en cuadro y la costa por encima del logo de la
  // portada, y selva y roca, no espuma, detrás del logo del inicio de sesión, que lleva el mismo fondo (§16.3). El pirata es
  // uno que puede estar ahí en una partida (AC-305 b): el Capitán en escritorio, a 133 m del arco de su guarida (su correa,
  // 150), y la Cañonera en móvil, a 169 m de su anillo (200), donde el Capitán no llega
  const layout = portrait
    ? { at: [0.62, 0.115], frigate: [0.44, 0.57], pirate: [0.6, 0.72], foe: 'gunboat' }
    : { at: [0.88, 0.125], frigate: [0.6, 0.455], pirate: [0.81, 0.615], foe: 'captain' };
  const isle = island('I3', GAME_MAP.islands);
  const focus = focusFor(view, isle, layout.at[0], layout.at[1]);
  const speed = 3;
  const ship = (id: string, kind: ShipKind, classId: string, name: string, fx: number, fy: number, headingDeg: number, hp: number, family?: FamilyChoice): SceneShip => {
    const p = at(view, focus, fx, fy);
    const heading = (headingDeg * Math.PI) / 180;
    return { id, kind, classId, name, x: p.x - Math.sin(heading) * speed * HERO_CAPTURE_S, z: p.z - Math.cos(heading) * speed * HERO_CAPTURE_S, heading, hp, speed, orbit: 0, family };
  };
  return {
    name: 'hero',
    focus,
    seed: 7,
    captureAt: HERO_CAPTURE_S,
    ships: [
      ship('hero-frigate', 'player', 'frigate', 'Fragata', layout.frigate[0], layout.frigate[1], 290, 0.62, 'es'),
      ship('hero-pirate', 'pirate', layout.foe, SHIP_CLASSES[layout.foe].label, layout.pirate[0], layout.pirate[1], 108, 0.22)
    ],
    duels: [
      { shooter: 'hero-frigate', target: 'hero-pirate', period: 2.6, offset: HERO_CAPTURE_S - 1.05 - 2 * 2.6, accuracy: 0.75 },
      { shooter: 'hero-frigate', target: 'hero-pirate', period: 60, offset: HERO_CAPTURE_S - 0.34, accuracy: 0.75 },
      { shooter: 'hero-pirate', target: 'hero-frigate', period: 3.1, offset: HERO_CAPTURE_S - 0.85 - 2 * 3.1, accuracy: 0.6 }
    ]
  };
}

// AC-89: 20 barcos de jugadores + 20 NPC (12 piratas y 8 mercantes) + 1 Fragata en lugar del jefe (P2), todos en
// pantalla con el zoom por defecto, una isla en una esquina, 8 duelos simultáneos y daño variado (humo y fuego).
// Encuadre (AC-210, opción B de producto, BACKLOG :1936): I1 arriba a la izquierda, con la cala G4 también en pantalla. Con I1
// arriba a la derecha, como hasta la 1.1, los escollos de E1 caían en el centro y los 41 no cabían fuera de su margen
// i2: la población del juego (8 piratas, 4 Cañoneras y 8 mercantes) con el Capitán en el sitio de la Fragata, en las
// mismas posiciones, rumbos, vidas y duelos (producto, P2 del punto 3 de dev-render). islands: las del mapa del juego
// (sceneIslands). Con i2 va además el Galeón del tesoro, el 42.º (AC-168 c), en un hueco de la rejilla. standard-scene.test.ts
// comprueba que ningún punto de la órbita de ningún barco queda a menos de su margen (radio + navClearance) de un círculo, con
// las islas de la 1.0 y con las de la 1.1 (AC-210). families: el peor caso de
// AC-197 (AC-227 b), con los 20 jugadores en Navío, la mitad de cada familia (alternas); el 21.º, el del jefe, no cambia
// powers (1.4; AC-281 a, VFX-33): el peor caso de los pertrechos, con los 20 jugadores con los 2 poderes (en ciclos que empiezan y
// acaban) y sus andanadas con munición especial y la Pólvora
export function standardScene(view: SceneView, options: { i2?: boolean; islands?: readonly IslandDef[]; families?: boolean; powers?: boolean } = {}): SceneSpec {
  const rng = createRng(89);
  const islands = options.islands ?? GAME_MAP.islands;
  const isle = island('I1', islands);
  const focus = focusFor(view, isle, 0.06, 0.1);
  // Se colocan fuera de las islas pintadas y de las del juego: con la palanca de E-1 (la 1.0) los barcos quedan donde con el
  // mapa por defecto, así que el A/B de AC-89 y AC-90 entre los dos mapas solo cambia las islas
  const avoid = [...islands, ...GAME_MAP.islands];
  const players = ['sloop', 'brig', 'frigate'];
  const roster: { kind: ShipKind; classId: string; name: string; family?: FamilyChoice }[] = [];
  for (let i = 0; i < 20; i++) {
    roster.push(options.families ? { kind: 'player', classId: 'line', name: `Capitán ${i + 1}`, family: i % 2 ? 'es' : 'gb' } : { kind: 'player', classId: players[i % 3], name: `Capitán ${i + 1}` });
  }
  const npc = (classId: string) => ({ kind: 'pirate' as const, classId, name: SHIP_CLASSES[classId].label });
  for (let i = 0; i < 12; i++) roster.push(options.i2 && i >= 8 ? npc('gunboat') : { kind: 'pirate', classId: 'pirate', name: 'Pirata' });
  for (let i = 0; i < 8; i++) roster.push({ kind: 'merchant', classId: 'merchant', name: 'Mercante' });
  roster.push(options.i2 ? npc('captain') : { kind: 'player', classId: 'frigate', name: 'Capitán 21' });

  // Rejilla que salta las celdas pegadas a cualquier isla visible; con más columnas si no caben los 41
  // Con el peor caso de las familias, la cota que garantiza el margen del Navío en cualquier rumbo: su navClearance, más 2
  // órbitas (el centro de la órbita está a una de la salida) y el desplazamiento de ±2 m en cada eje. La base no cambia
  const margin = options.families ? Math.ceil(navClearance('line') + 2 * 5 + 2 * Math.SQRT2) : 26;
  const clear = (p: { x: number; z: number }) => avoid.every((i) => Math.hypot(p.x - i.x, p.z - i.z) >= i.radius + margin);
  let cells: { x: number; z: number }[] = [];
  for (let cols = 7; cols <= 10 && cells.length < roster.length; cols++) {
    cells = [];
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < cols; col++) {
        const p = at(view, focus, 0.08 + (col + 0.5) * (0.84 / cols), 0.14 + (row + 0.5) * (0.74 / 6));
        if (clear(p)) cells.push(p);
      }
    }
  }
  if (cells.length < roster.length) throw new Error(`La escena estándar no cabe en ${view.w}×${view.h} (está pensada para 1440×900)`);
  // El Galeón va al final, en el hueco más despejado: los otros 41 y sus duelos quedan igual que sin él
  const galleonAt = () => {
    const nearest = (p: { x: number; z: number }) => Math.min(...cells.slice(0, roster.length).map((c) => Math.hypot(c.x - p.x, c.z - p.z)));
    const reach = navClearance('galleon') + 2 * 5;
    const free: { x: number; z: number }[] = [];
    for (let u = 0.1; u <= 0.9; u += 0.02) for (let v = 0.16; v <= 0.86; v += 0.02) free.push(at(view, focus, u, v));
    const fits = free.filter((p) => avoid.every((i) => Math.hypot(p.x - i.x, p.z - i.z) >= i.radius + reach));
    return fits.reduce((a, b) => (nearest(b) > nearest(a) ? b : a));
  };
  const hpFor = (i: number) => (i % 7 === 0 ? 0.2 : i % 5 === 0 ? 0.4 : 0.7 + 0.3 * rng());
  const ships: SceneShip[] = roster.map((r, i) => ({
    id: `s${i + 1}`, kind: r.kind, classId: r.classId, name: r.name, ...(r.family ? { family: r.family } : {}), x: cells[i].x + (rng() - 0.5) * 4, z: cells[i].z + (rng() - 0.5) * 4,
    heading: rng() * Math.PI * 2, hp: hpFor(i), speed: r.kind === 'merchant' ? 2 : 3, orbit: 5,
    ...(options.powers && r.kind === 'player' ? { powers: { w: true, p: true } } : {})
  }));
  if (options.i2) ships.push({ id: 's42', kind: 'merchant', classId: 'galleon', name: SHIP_CLASSES.galleon.label, ...galleonAt(), heading: Math.PI / 3, hp: 0.6, speed: 2, orbit: 5 });
  // 8 duelos jugador ↔ pirata (en los dos sentidos) entre barcos cercanos
  const duels: SceneDuel[] = [];
  for (let k = 0; k < 8; k++) {
    const a = ships[k * 2];
    const b = ships[20 + (k % 12)];
    duels.push({ shooter: a.id, target: b.id, period: 3 + rng(), offset: rng() * 2, accuracy: 0.75, ...(options.powers ? { am: k % 2 ? 'l' : 'c', pf: true } as const : {}) });
    duels.push({ shooter: b.id, target: a.id, period: 4.5, offset: 1 + rng() * 2, accuracy: 0.6 });
  }
  return { name: 'standard', focus, seed: 89, ships, duels };
}

// Escaparate para capturas antes/después (1440×900 con el zoom más cercano, o 390×844): barco propio protegido
// (anillos de protección, borde luminoso y "🛡" en la placa), otro jugador protegido con un nombre de 16
// caracteres, un pirata seleccionado fuera de alcance (anillo de objetivo al 40 % sin giro), un mercante
// navegando (estela) y una balandra. El encuadre (x de −220 a −20) contiene las líneas x = −150 y x = −50, donde
// la rejilla de sectores dibujaba líneas falsas.
// powers (1.4; las capturas de las láminas A y B, D130 y D135): el propio con los 2 poderes, la Capitana Morgana con el Viento
// en ciclos (la captura espera a su fase apagada de los últimos 3 s, D133), la Balandra con la Pólvora, y una andanada del propio
// al pirata que solo sale cuando la prueba la fuerza (fire y setVolley)
export function showcaseScene(options: { powers?: boolean } = {}): SceneSpec {
  const fx = -120;
  const fz = 260;
  const pw = (powers: NonNullable<SceneShip['powers']>) => (options.powers ? { powers } : {});
  return {
    name: 'showcase',
    focus: { x: fx, z: fz },
    // La semilla solo tira la andanada del propio (sin los poderes no hay duelos). La 3, por la aceptación de QA-103: en la
    // captura B, la calibrada da más impactos que la rasa en los 3 instantes (8, 8, 8 frente a 7, 6, 7), como la lámina B
    // (9 frente a 7). Con la 11, las 2 daban 8 en «3-impacto»
    seed: 3,
    myShipId: 'me',
    ships: [
      { id: 'me', kind: 'player', classId: 'frigate', name: 'Invitado', x: fx - 10, z: fz + 12, heading: Math.PI / 2, hp: 1, speed: 0, orbit: 0, targetId: 'pirate', protectedFor: 600, ...pw({ w: true, p: true, fixed: true }) },
      { id: 'ally', kind: 'player', classId: 'brig', name: 'Capitana Morgana', x: fx - 55, z: fz - 25, heading: -Math.PI / 2, hp: 0.8, speed: 0, orbit: 0, protectedFor: 600, ...pw({ w: true }) },
      { id: 'pirate', kind: 'pirate', classId: 'pirate', name: 'Pirata', x: fx + 70, z: fz - 40, heading: Math.PI, hp: 0.45, speed: 0, orbit: 0 },
      // Con los poderes, el mercante quieto: la captura espera hasta 20 s a la fase de la Capitana Morgana y navegando acabaría
      // bajo el barco propio
      { id: 'merchant', kind: 'merchant', classId: 'merchant', name: 'Mercante', x: fx - 60, z: fz + 45, heading: Math.PI / 2 + 0.25, hp: 1, speed: options.powers ? 0 : 6, orbit: 0 },
      { id: 'sloop', kind: 'player', classId: 'sloop', name: 'Balandra', x: fx + 45, z: fz + 40, heading: 0, hp: 0.25, speed: 0, orbit: 0, ...pw({ p: true, fixed: true }) }
    ],
    duels: options.powers ? [{ shooter: 'me', target: 'pirate', period: 1e6, offset: 1e6, accuracy: 0.75 }] : []
  };
}

// AS-V18–V20 y AD-26 (D23 c): las 5 clases quietas, con la vida entera y sin efectos, en el mar abierto de la escena
// de daño. La prueba pone una en el foco con setPose (con su rumbo) y deja las otras a 2 km. families (AC-227, capturas
// frente a D91, D95, D102 y D104): además, las 5 clases del jugador sin familia y en las 2 familias, «g-<clase>-<familia>»
export function galleryScene(options: { families?: boolean } = {}): SceneSpec {
  const fx = -120;
  const fz = 260;
  const classes: [string, ShipKind][] = [['sloop', 'player'], ['brig', 'player'], ['frigate', 'player'], ['pirate', 'pirate'], ['merchant', 'merchant'], ['captain', 'pirate'], ['gunboat', 'pirate']];
  return {
    name: 'gallery',
    focus: { x: fx, z: fz },
    seed: 23,
    ships: [
      ...classes.map(([classId, kind], i): SceneShip => ({
        id: `g-${classId}`, kind, classId, name: classId, x: fx + (i === 0 ? 0 : 2000 * i), z: fz, heading: Math.PI / 2, hp: 1, speed: 0, orbit: 0
      })),
      ...(options.families ? PLAYER_SHIP_ORDER.flatMap((classId) => (['none', 'gb', 'es'] as const).map((family) => ({ classId, family }))) : []).map(
        ({ classId, family }, i): SceneShip => ({
          id: `g-${classId}-${family}`, kind: 'player', classId, family, name: `${classId} ${family}`, x: fx + 2000 * (classes.length + i), z: fz, heading: Math.PI / 2, hp: 1, speed: 0, orbit: 0
        })
      )
    ],
    duels: []
  };
}

// VFX-09b (D19): Balandra, Mercante y Fragata quietas, de costado (rumbo E) y separadas 90 m en mar abierto, para
// medir el área del humo y el fuego de vida baja con 1440×900 y zoom 1,0× sin que se solapen sus ROI. La vida la
// fija la prueba (getShip(id).hp)
export function damageScene(): SceneSpec {
  const fx = -120;
  const fz = 260;
  const ship = (id: string, classId: string, name: string, dx: number): SceneShip => ({
    id, kind: classId === 'merchant' ? 'merchant' : 'player', classId, name, x: fx + dx, z: fz, heading: Math.PI / 2, hp: 1, speed: 0, orbit: 0
  });
  return {
    name: 'damage',
    focus: { x: fx, z: fz },
    seed: 19,
    ships: [ship('d-sloop', 'sloop', 'Balandra', -90), ship('d-merchant', 'merchant', 'Mercante', 0), ship('d-frigate', 'frigate', 'Fragata', 90)],
    duels: []
  };
}
