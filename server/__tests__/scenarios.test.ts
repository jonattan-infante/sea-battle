import fs from 'fs';
import path from 'path';
import { CAMERA, computePpm0, HUD_RESERVE, ZOOM } from '../../src/client/art';
import {
  CANNON_LEVELS,
  upgradePrice,
  CAPTAIN_CLASS,
  GAME_MAP,
  GUNBOAT_CLASS,
  INTEREST_RADIUS,
  LEVEL_XP,
  ISLANDS,
  MAX_CANNON_RANGE,
  NAV_LIMIT,
  PIRATE_AGGRO_RADIUS,
  navClearance,
  PIRATE_PORT_EXCLUSION,
  PIRATE_RETURN_ARRIVE,
  RESPAWN_RING,
  SAFE_ZONE_RADIUS,
  SHIP_CLASSES,
  STARTING_GOLD,
  TAB_TARGET_RADIUS,
  TICK_RATE
} from '../../src/game/constants';
import { addPlayer, attack, buy, cancelAttack, createWorld, drainEvents, isUnderFire, navigatorOf, selectFamily, selectShip, setRepair, shipOfPlayer, step } from '../../src/game/world';
import { levelOf, rankOf } from '../../src/game/xp';
import {
  AMBUSH_POINT,
  applyScenario,
  CAPTAIN_BAIT_POINT,
  CAPTAIN_DOWN_POINT,
  COMBAT_I2,
  DANGER,
  BLIND_GUNNER_POINT,
  EDGE_ATTACK,
  ENDURANCE_MERCHANT_RADIUS,
  FAMILY_13,
  ENDURANCE_MERCHANTS,
  ENDURANCE_PIRATE_OFFSET,
  ENDURANCE_POINT,
  ENDURANCE_VISITORS,
  I2_SCENARIOS,
  LEGIBILITY,
  LEGIBILITY_165,
  LEGIBILITY_165_390,
  LEGIBILITY_165_HARBOR,
  LEGIBILITY_I2,
  LEGIBILITY_I2_90,
  parseScenario,
  REPAIR_START_HULL,
  ScenarioName,
  UNDER_FIRE,
  strandedShips,
  SCENARIOS,
  SHOP_13,
  SHOWCASE_POINT,
  TARGET_FAN,
  TARGETS_POINT,
  VIEW_RETURN,
  XP_BAIT_POINT
} from '../scenarios';

describe('escenario "showcase" para capturas', () => {
  const world = createWorld({ seed: 1, spawnNpcs: false });
  applyScenario(world, 'showcase');
  const npcs = [...world.ships.values()];
  const near = (p: { x: number; z: number }, r: number) => npcs.filter((s) => Math.hypot(s.pos.x - p.x, s.pos.z - p.z) <= r);

  test('coloca 2 piratas, 1 mercante y unos restos cerca de los puntos de captura, 5 piratas en la emboscada y el artillero ciego', () => {
    expect(npcs.filter((s) => s.kind === 'pirate')).toHaveLength(8);
    const blind = near(BLIND_GUNNER_POINT, 1);
    expect(blind).toHaveLength(1);
    expect(blind[0].accuracyOverride).toBe(0);
    expect(npcs.filter((s) => s.accuracyOverride !== undefined)).toHaveLength(1);
    expect(npcs.filter((s) => s.kind === 'merchant')).toHaveLength(1);
    expect(world.wrecks).toHaveLength(1);
    expect(near(SHOWCASE_POINT, 50).some((s) => s.kind === 'pirate')).toBe(true);
    expect(near(AMBUSH_POINT, 31).filter((s) => s.kind === 'pirate')).toHaveLength(5);
  });

  test('el punto de captura está fuera de la zona segura y ninguna entidad toca una isla ni la exclusión de piratas', () => {
    expect(Math.hypot(SHOWCASE_POINT.x, SHOWCASE_POINT.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    for (const s of npcs) {
      for (const isl of ISLANDS) expect(Math.hypot(s.pos.x - isl.x, s.pos.z - isl.z)).toBeGreaterThan(isl.radius + SHIP_CLASSES[s.classId].radius);
      if (s.kind === 'pirate') expect(Math.hypot(s.pos.x, s.pos.z)).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
      expect(Math.max(Math.abs(s.pos.x), Math.abs(s.pos.z))).toBeLessThan(NAV_LIMIT);
    }
  });

  test('la emboscada y el artillero ciego quedan fuera del radio de interés desde el anillo de reaparición y el punto de captura', () => {
    // Así no aparecen en las capturas estándar ni en su minimapa
    for (const s of [...near(AMBUSH_POINT, 31), ...near(BLIND_GUNNER_POINT, 1)]) {
      expect(Math.hypot(s.pos.x, s.pos.z) - RESPAWN_RING.max).toBeGreaterThan(INTEREST_RADIUS);
      expect(Math.hypot(s.pos.x - SHOWCASE_POINT.x, s.pos.z - SHOWCASE_POINT.z)).toBeGreaterThan(INTEREST_RADIUS);
    }
  });
});

// DT-04 (QA-5 H-13, QA-6 H-20): tras un combate, los piratas de los escenarios volvían a su origen y se ponían a patrullar
// a ≤ 120 m (world.ts sobrescribía su espera de 1e9), así que el estado del servidor dependía de lo que pasó antes
describe('piratas fijos de los escenarios (DT-04)', () => {
  test.each(SCENARIOS)('en "%s", todos los piratas esperan en su puesto (holdPosition)', (name) => {
    const world = createWorld({ seed: 1, spawnNpcs: false, i2: I2_SCENARIOS.includes(name), galleon: Infinity });
    applyScenario(world, name);
    const roaming = [...world.ships.values()].filter((s) => s.kind === 'pirate' && s.holdPosition !== true);
    expect(roaming.map((s) => `${s.id} en (${s.pos.x.toFixed(0)}, ${s.pos.z.toFixed(0)})`)).toEqual([]);
  });

  test.each<[string, ScenarioName, { x: number; z: number }, number]>([
    ['el pirata del punto de captura', 'showcase', SHOWCASE_POINT, 50],
    ['el artillero ciego', 'showcase', BLIND_GUNNER_POINT, 1],
    ['el pirata de endurance', 'endurance', { x: ENDURANCE_POINT.x, z: ENDURANCE_POINT.z - ENDURANCE_PIRATE_OFFSET }, 1]
  ])('%s vuelve a su puesto tras un combate y se queda quieto en él', (label, scenario, point, radius) => {
    const w = createWorld({ seed: 3, spawnNpcs: false });
    applyScenario(w, scenario);
    const pirate = [...w.ships.values()].find((s) => s.kind === 'pirate' && Math.hypot(s.pos.x - point.x, s.pos.z - point.z) <= radius)!;
    const post = { ...pirate.pos };
    addPlayer(w, 'u1', 'Ana');
    const ship = shipOfPlayer(w, 'u1')!;
    const run = (seconds: number, x: number, z: number) => {
      for (let i = 0; i < seconds * TICK_RATE; i++) {
        ship.pos = { x, z };
        ship.speed = 0;
        ship.destination = null;
        step(w, 1 / TICK_RATE);
        drainEvents(w);
      }
    };
    ship.protectedUntil = 0;
    run(20, post.x, post.z - 45); // combate contra un jugador a 45 m
    expect(pirate.ai!.state).toBe('combat');
    run(80, post.x, post.z - 200); // el jugador se aleja: el pirata vuelve a su origen
    const drift = Math.hypot(pirate.pos.x - post.x, pirate.pos.z - post.z);
    console.log(`DT-04: ${label}, tras el combate, en ${pirate.ai!.state} a ${drift.toFixed(1)} m de su puesto`);
    expect(drift).toBeLessThanOrEqual(PIRATE_RETURN_ARRIVE);
  });
});

// AC-72 (D57): la captura de legibilidad necesita los 4 barcos quietos. El pirata solo se mueve si un jugador sin
// protección entra en su radio de agresión, así que los puestos de los jugadores, y el camino recto desde el puerto
// hasta ellos, quedan fuera de ese radio
// AC-165 (relación; ART-DIRECTION §18.2 y §21) con las familias (AC-194 b): la pose de AC-72 con 3 otros jugadores, uno por aspecto,
// en una Goleta o en un Navío. D107 («Lejos de las líneas», §18.1): cada tamaño tiene su escenario y sus puestos ("legibility-165"
// en 1440×900 y "legibility-165-390" en 390×844), elegidos sobre la rejilla del origen fijo de e2e/capture.spec.ts, que comprueba
// rejilla.py en la captura. Aquí, lo del mundo: los mismos 2 NPC con los rumbos de AC-72, el pirata sin IA, el progreso de salida,
// los jugadores fuera de la zona segura y todo navegable para el Navío
describe.each([
  ['legibility-165', LEGIBILITY_165],
  ['legibility-165-390', LEGIBILITY_165_390]
] as const)('escenario "%s" (AC-165 relación, con las familias)', (name, spec) => {
  test('el pirata (sin IA, quieto) y el mercante (sin IA) en sus puestos, con los rumbos de "legibility"; cada jugador entra con la Balandra sin familia, el oro y la XP de siempre', () => {
    const [a, b] = (['legibility', name] as const).map((n) => {
      const w = createWorld({ seed: 1, spawnNpcs: false });
      applyScenario(w, n);
      return { w, npcs: [...w.ships.values()].map((s) => ({ kind: s.kind, pos: s.pos, heading: s.heading, hold: s.holdPosition ?? false, noAi: s.ai === null })) };
    });
    expect(b.npcs.map((n) => [n.kind, n.heading, n.hold])).toEqual(a.npcs.map((n) => [n.kind, n.heading, n.hold]));
    expect(b.npcs.map((n) => [n.kind, n.pos, n.noAi])).toEqual([['pirate', spec.pirate, true], ['merchant', spec.merchant, true]]);
    const [pa, pb] = [addPlayer(a.w, 'u1', 'Ana'), addPlayer(b.w, 'u1', 'Ana')];
    expect([pb.gold, pb.xp, pb.activeShip, pb.family]).toEqual([pa.gold, pa.xp, pa.activeShip, pa.family]);
  });

  test('los 3 otros jugadores (D106): uno por aspecto; su puerto, en la zona segura; su puesto, fuera de ella con holgura (pierden la protección); el último tramo fija el rumbo (de norte a sur, o hacia el este la británica); navegables para el Navío en el mapa del juego', () => {
    expect(spec.posts.map((p) => p.family)).toEqual(['none', 'gb', 'es']);
    expect(Math.hypot(LEGIBILITY_165_HARBOR.x, LEGIBILITY_165_HARBOR.z)).toBeLessThanOrEqual(SAFE_ZONE_RADIUS - 20);
    const w = createWorld({ seed: 1, spawnNpcs: false, map: GAME_MAP });
    applyScenario(w, name, { requireNavigable: true });
    const nav = navigatorOf(w);
    for (const { family, via, post } of spec.posts) {
      expect(Math.hypot(post.x, post.z)).toBeGreaterThanOrEqual(SAFE_ZONE_RADIUS + 15);
      expect([post.x - via.x, post.z - via.z]).toEqual(family === 'gb' ? [32, 0] : [0, 36]);
      for (const p of [LEGIBILITY_165_HARBOR, via, post, spec.pirate, spec.merchant]) expect([p, nav.navigable(p, navClearance('line'))]).toEqual([p, true]);
    }
  });

  test.each(['schooner', 'line'] as const)('el otro jugador cambia en el puerto a %s y a cada familia', (classId) => {
    const w = createWorld({ seed: 2, spawnNpcs: false });
    applyScenario(w, name);
    addPlayer(w, 'u2', 'Bea');
    shipOfPlayer(w, 'u2')!.pos = { x: 0, z: -60 };
    expect(selectShip(w, 'u2', classId)).toEqual({ ok: true });
    for (const f of ['gb', 'es', 'none'] as const) expect(selectFamily(w, 'u2', f)).toEqual({ ok: true });
  });
});

describe('escenario "legibility" (AC-72)', () => {
  const world = createWorld({ seed: 1, spawnNpcs: false });
  applyScenario(world, 'legibility');
  const npcs = [...world.ships.values()];
  const at = (p: { x: number; z: number }) => npcs.filter((s) => Math.hypot(s.pos.x - p.x, s.pos.z - p.z) < 0.01);

  test('un pirata quieto y un mercante sin IA en sus puestos, y nada más', () => {
    expect(npcs).toHaveLength(2);
    expect(at(LEGIBILITY.pirate).map((s) => [s.kind, s.holdPosition])).toEqual([['pirate', true]]);
    expect(at(LEGIBILITY.merchant).map((s) => [s.kind, s.ai])).toEqual([['merchant', null]]);
  });

  test.each([['el jugador', LEGIBILITY.self], ['el otro jugador', LEGIBILITY.other]] as const)('%s, en su puesto y en el camino desde el puerto, queda fuera del radio de agresión del pirata', (_who, p) => {
    // Distancia del pirata al segmento puerto → puesto
    const t = Math.max(0, Math.min(1, (LEGIBILITY.pirate.x * p.x + LEGIBILITY.pirate.z * p.z) / (p.x * p.x + p.z * p.z)));
    expect(Math.hypot(LEGIBILITY.pirate.x - t * p.x, LEGIBILITY.pirate.z - t * p.z)).toBeGreaterThan(PIRATE_AGGRO_RADIUS + 5);
    expect(Math.hypot(p.x, p.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
  });

  test('con los dos jugadores en sus puestos y sin protección, nadie se mueve en 30 s', () => {
    const w = createWorld({ seed: 2, spawnNpcs: false });
    applyScenario(w, 'legibility');
    addPlayer(w, 'u1', 'Ana');
    addPlayer(w, 'u2', 'Bea');
    const players = [shipOfPlayer(w, 'u1')!, shipOfPlayer(w, 'u2')!];
    const posts = [LEGIBILITY.self, LEGIBILITY.other];
    const before = [...w.ships.values()].filter((s) => s.kind !== 'player').map((s) => ({ ...s.pos }));
    for (let i = 0; i < 30 * TICK_RATE; i++) {
      players.forEach((s, k) => {
        s.pos = { ...posts[k] };
        s.speed = 0;
        s.destination = null;
        s.protectedUntil = 0;
      });
      step(w, 1 / TICK_RATE);
      drainEvents(w);
    }
    const after = [...w.ships.values()].filter((s) => s.kind !== 'player').map((s) => ({ ...s.pos }));
    expect(after).toEqual(before);
  });
});

// AC-115 (ART-DIRECTION §18.2): la escena de los evaluadores-agente del I2, en sus 2 variantes: "legibility-i2" (1440×900, el
// Capitán a 225°) y "legibility-i2-90" (390×844, el Capitán a 90° y los demás en otros puestos, BACKLOG :1149). Los puestos en
// pantalla (≥ 16 px CSS entre cajas, dentro del viewport y fuera de los paneles, D57) los comprueba la captura de
// e2e/capture.spec.ts, y las celdas, rejilla.py; aquí, lo que es del mundo
describe.each([
  ['legibility-i2', LEGIBILITY_I2, [45, 135, 225, 315]],
  ['legibility-i2-90', LEGIBILITY_I2_90, [45, 90, 135, 315]]
] as const)('escenario "%s" (AC-115), con el I2 encendido', (name, scene, headings) => {
  const world = createWorld({ seed: 1, spawnNpcs: false, i2: true });
  applyScenario(world, name);
  const npcs = [...world.ships.values()];
  const deg = (h: number) => Math.round((h * 180) / Math.PI);

  test(`un pirata, una cañonera, el Capitán y un mercante en sus puestos, sin IA, con los rumbos ${headings.join(', ')}, y nada más`, () => {
    expect(npcs.map((s) => s.classId).sort()).toEqual([CAPTAIN_CLASS, GUNBOAT_CLASS, 'merchant', 'pirate']);
    for (const p of scene.ships) {
      const s = npcs.find((n) => n.classId === p.classId)!;
      expect({ classId: s.classId, pos: s.pos, deg: deg(s.heading), ai: s.ai }).toEqual({ classId: p.classId, pos: { x: p.x, z: p.z }, deg: p.headingDeg, ai: null });
    }
    expect(npcs.map((s) => deg(s.heading)).sort((a, b) => a - b)).toEqual([...headings]);
    expect(npcs.filter((s) => s.kind === 'pirate').map((s) => s.holdPosition)).toEqual([true, true, true]); // DT-04
  });

  test('los puestos de los jugadores quedan fuera de la zona segura, y los NPC fuera de las islas y de la exclusión del puerto', () => {
    for (const p of [scene.self, scene.other]) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    for (const s of npcs) {
      for (const isl of ISLANDS) expect(Math.hypot(s.pos.x - isl.x, s.pos.z - isl.z)).toBeGreaterThan(isl.radius + navClearance(s.classId));
      expect(Math.hypot(s.pos.x, s.pos.z)).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
    }
  });

  test('con los dos jugadores en sus puestos y sin protección, nadie se mueve ni dispara en 30 s (la cañonera detecta a 80 m y el Capitán a 90 m)', () => {
    const w = createWorld({ seed: 2, spawnNpcs: false, i2: true });
    applyScenario(w, name);
    addPlayer(w, 'u1', 'Ana');
    addPlayer(w, 'u2', 'Bea');
    const players = [shipOfPlayer(w, 'u1')!, shipOfPlayer(w, 'u2')!];
    const posts = [scene.self, scene.other];
    const before = [...w.ships.values()].filter((s) => s.kind !== 'player').map((s) => ({ ...s.pos, h: s.heading }));
    const volleys: string[] = [];
    for (let i = 0; i < 30 * TICK_RATE; i++) {
      players.forEach((s, k) => {
        s.pos = { ...posts[k] };
        s.speed = 0;
        s.destination = null;
        s.protectedUntil = 0;
      });
      step(w, 1 / TICK_RATE);
      for (const e of drainEvents(w)) if (e.type === 'volley') volleys.push(e.shipId);
    }
    const after = [...w.ships.values()].filter((s) => s.kind !== 'player').map((s) => ({ ...s.pos, h: s.heading }));
    expect(after).toEqual(before);
    expect(volleys).toEqual([]);
  });
});

// AC-115 en 390×844 (producto, 2026-11-02, O-69, y BACKLOG :1149): el Capitán, en el mismo puesto que en "legibility-i2" y a
// 90°, su rumbo de menos vela de cara; el pirata, la cañonera y el mercante, con los rumbos de "legibility-i2"
test('"legibility-i2-90": el Capitán en el puesto de "legibility-i2" y a 90°, y los otros 3 NPC con sus rumbos', () => {
  const of = (scene: typeof LEGIBILITY_I2 | typeof LEGIBILITY_I2_90, classId: string) => scene.ships.find((p) => p.classId === classId)!;
  const c90 = of(LEGIBILITY_I2_90, CAPTAIN_CLASS);
  const c225 = of(LEGIBILITY_I2, CAPTAIN_CLASS);
  expect([c90.x, c90.z, c90.headingDeg]).toEqual([c225.x, c225.z, 90]);
  expect(c225.headingDeg).toBe(225);
  for (const id of ['pirate', GUNBOAT_CLASS, 'merchant']) expect(of(LEGIBILITY_I2_90, id).headingDeg).toBe(of(LEGIBILITY_I2, id).headingDeg);
});

// AC-189: el e2e de la marca de peligro. Con la Balandra N1 sale con la cañonera y no con el pirata; al comprar Cañones N2
// en el puerto desaparece. La forma y su e2e son de game-ux y dev-render; aquí, lo que es del mundo
describe('escenario "danger" (AC-189), con el I2 encendido', () => {
  const world = createWorld({ seed: 1, spawnNpcs: false, i2: true });
  applyScenario(world, 'danger');
  const npcs = [...world.ships.values()];
  const at = (p: { x: number; z: number }) => npcs.filter((s) => Math.hypot(s.pos.x - p.x, s.pos.z - p.z) < 0.01);

  test('una cañonera y un pirata quietos y sin IA en sus puestos, y nada más', () => {
    expect(npcs).toHaveLength(2);
    expect(at(DANGER.gunboat).map((s) => [s.classId, s.ai, s.holdPosition])).toEqual([[GUNBOAT_CLASS, null, true]]);
    expect(at(DANGER.pirate).map((s) => [s.classId, s.ai, s.holdPosition])).toEqual([['pirate', null, true]]);
  });

  test('los dos, fuera de la exclusión del puerto y a tiro del cañón N1 desde el borde de la zona segura', () => {
    for (const p of [DANGER.gunboat, DANGER.pirate]) {
      const r = Math.hypot(p.x, p.z);
      expect(r).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
      expect(r - SAFE_ZONE_RADIUS).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
    }
  });

  test('cada jugador entra con el oro justo de los Cañones N2 y los compra en el puerto', () => {
    const w = createWorld({ seed: 1, spawnNpcs: false, i2: true });
    applyScenario(w, 'danger');
    const p = addPlayer(w, 'u1', 'Ana');
    expect([p.gold, p.activeShip, p.ships.sloop!.cannons]).toEqual([upgradePrice('sloop', 'cannons', 2), 'sloop', 1]);
    shipOfPlayer(w, 'u1')!.pos = { x: 0, z: 60 };
    expect(buy(w, 'u1', { kind: 'upgrade', upgrade: 'cannons', level: 2, ship: 'sloop' }).ok).toBe(true);
    expect([p.gold, p.ships.sloop!.cannons]).toEqual([0, 2]);
  });

  test('con un jugador sin protección en el borde de la zona segura, frente a los dos, nadie se mueve ni dispara en 30 s', () => {
    const w = createWorld({ seed: 2, spawnNpcs: false, i2: true });
    applyScenario(w, 'danger');
    addPlayer(w, 'u1', 'Ana');
    const ship = shipOfPlayer(w, 'u1')!;
    const before = [...w.ships.values()].filter((s) => s.kind !== 'player').map((s) => ({ ...s.pos, h: s.heading }));
    const volleys: string[] = [];
    for (let i = 0; i < 30 * TICK_RATE; i++) {
      ship.pos = { x: 0, z: SAFE_ZONE_RADIUS + 5 };
      ship.speed = 0;
      ship.destination = null;
      ship.protectedUntil = 0;
      step(w, 1 / TICK_RATE);
      for (const e of drainEvents(w)) if (e.type === 'volley') volleys.push(e.shipId);
    }
    expect([...w.ships.values()].filter((s) => s.kind !== 'player').map((s) => ({ ...s.pos, h: s.heading }))).toEqual(before);
    expect(volleys).toEqual([]);
  });
});

describe('escenario "view-return" (AC-119, E13)', () => {
  test('un pirata quieto con puntería entera, fuera de la exclusión del puerto y a tiro desde el borde de la zona segura; el jugador entra al 30 %', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'view-return');
    const npcs = [...world.ships.values()];
    expect(npcs.map((s) => [s.classId, s.holdPosition, s.accuracyOverride, s.pos])).toEqual([['pirate', true, 1, VIEW_RETURN.pirate]]);
    const r = Math.hypot(VIEW_RETURN.pirate.x, VIEW_RETURN.pirate.z);
    expect(r).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
    expect(r - SAFE_ZONE_RADIUS).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
    for (const isl of ISLANDS) expect(Math.hypot(VIEW_RETURN.pirate.x - isl.x, VIEW_RETURN.pirate.z - isl.z)).toBeGreaterThan(isl.radius + navClearance('pirate'));
    const ship = shipOfPlayer(world, addPlayer(world, 'u1', 'Ana').id)!;
    expect(ship.hp).toBe(Math.round(ship.maxHp * VIEW_RETURN.hull));
  });

  // Lo que el e2e de AC-119 necesita tras atacarlo desde el borde de la zona segura: dos impactos que no hunden, con
  // ≥ 3 s entre la 1.ª andanada y la 2.ª y entre la 2.ª y la que hunde, para entrar en vista libre antes de cada una
  test.each([1, 2, 3])('semilla %i: dos impactos sin hundir y luego la muerte, con ≥ 3 s entre andanadas y todo en < 30 s', (seed) => {
    const world = createWorld({ seed, spawnNpcs: false });
    applyScenario(world, 'view-return');
    const pirate = [...world.ships.values()][0];
    addPlayer(world, 'u1', 'Ana');
    const ship = shipOfPlayer(world, 'u1')!;
    ship.pos = { x: 0, z: SAFE_ZONE_RADIUS + 8 };
    ship.destination = null;
    ship.path = [];
    expect(attack(world, 'u1', pirate.id).ok).toBe(true);
    const drops: { t: number; hp: number }[] = [];
    let last = ship.hp;
    for (let i = 0; i < 30 * TICK_RATE && ship.state === 'alive'; i++) {
      step(world, 1 / TICK_RATE);
      drainEvents(world);
      if (ship.hp < last) drops.push({ t: world.time, hp: ship.hp });
      last = ship.hp;
    }
    console.log(`view-return, semilla ${seed}: ${drops.map((d) => `${d.t.toFixed(2)} s → ${d.hp}`).join(' · ')} · ${ship.state}`);
    expect(ship.state).not.toBe('alive');
    expect(drops.map((d) => d.hp > 0)).toEqual([true, true, false]);
    expect(drops[1].t - drops[0].t).toBeGreaterThanOrEqual(3);
    expect(drops[2].t - drops[1].t).toBeGreaterThanOrEqual(3);
  });
});

describe('escenario "edge-attack" (AC-124, E13)', () => {
  const post = { x: EDGE_ATTACK.pirate.x, z: EDGE_ATTACK.pirate.z - EDGE_ATTACK.standoff };

  test('un pirata quieto fuera de la exclusión del puerto y de las islas; el puesto, fuera de la zona segura y a tiro de los dos', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'edge-attack');
    const npcs = [...world.ships.values()];
    expect(npcs.map((s) => [s.classId, s.holdPosition, s.accuracyOverride, s.pos])).toEqual([['pirate', true, EDGE_ATTACK.accuracy, EDGE_ATTACK.pirate]]);
    expect(Math.hypot(EDGE_ATTACK.pirate.x, EDGE_ATTACK.pirate.z)).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
    for (const isl of ISLANDS) expect(Math.hypot(EDGE_ATTACK.pirate.x - isl.x, EDGE_ATTACK.pirate.z - isl.z)).toBeGreaterThan(isl.radius + navClearance('pirate'));
    expect(Math.hypot(post.x, post.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    expect(EDGE_ATTACK.standoff).toBeLessThan(Math.min(SHIP_CLASSES.pirate.cannon!.range, CANNON_LEVELS[0].range));
  });

  // Lo que necesitan los e2e (edge-indicators AC-124 y free-view AC-119): el jugador lo ataca, que le quita la protección,
  // y deja de atacar tras la 1.ª andanada (si no, lo hunde hacia los 14 s). El pirata sigue en su puesto y disparando cada
  // ≤ 5 s durante 30 s: con 0,25, alguna con daño (el latido) y sin hundir al jugador; con 0, ninguna daña
  test.each([
    ['edge-attack', 1],
    ['edge-attack', 2],
    ['edge-attack', 3],
    ['volley-miss', 1],
    ['volley-miss', 2]
  ] as const)('%s, semilla %i: anclado en su puesto, dispara cada ≤ 5 s durante 30 s aunque el jugador deje de atacar', (name, seed) => {
    const world = createWorld({ seed, spawnNpcs: false });
    applyScenario(world, name);
    const pirate = [...world.ships.values()][0];
    addPlayer(world, 'u1', 'Ana');
    const ship = shipOfPlayer(world, 'u1')!;
    ship.pos = { ...post };
    ship.destination = null;
    ship.path = [];
    const hp0 = ship.hp;
    expect(attack(world, 'u1', pirate.id).ok).toBe(true);
    const volleys: number[] = [];
    let damaged = 0;
    let drift = 0;
    for (let i = 0; i < 30 * TICK_RATE; i++) {
      step(world, 1 / TICK_RATE);
      for (const e of drainEvents(world)) {
        if (e.type === 'volley' && e.shipId === pirate.id && e.targetId === ship.id) {
          volleys.push(world.time);
          if (volleys.length === 1) expect(cancelAttack(world, 'u1').ok).toBe(true);
        }
        if (e.type === 'impact' && e.shipId === ship.id && e.byShipId === pirate.id && e.damage > 0) damaged++;
      }
      drift = Math.max(drift, Math.hypot(pirate.pos.x - EDGE_ATTACK.pirate.x, pirate.pos.z - EDGE_ATTACK.pirate.z));
    }
    const gaps = [...volleys.slice(1).map((t, i) => t - volleys[i]), 30 - volleys[volleys.length - 1]];
    console.log(`${name}, semilla ${seed}: ${volleys.length} andanadas (1.ª a ${volleys[0]?.toFixed(2)} s, hueco máx. ${Math.max(...gaps).toFixed(2)} s, contando hasta los 30 s), ${damaged} con daño · vida ${ship.hp}/${ship.maxHp} · pirata ${pirate.state}, ${pirate.hp}/${pirate.maxHp}, a ${drift.toFixed(2)} m de su puesto como mucho`);
    expect(volleys[0]).toBeLessThan(5);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(5);
    expect(drift).toBeLessThan(1);
    expect(pirate.state).toBe('alive');
    expect(ship.state).toBe('alive');
    if (name === 'edge-attack') expect(damaged).toBeGreaterThan(0);
    else {
      expect(damaged).toBe(0);
      expect(ship.hp).toBe(hp0);
    }
  });
});

// El ancla (Ship.anchored) está en la simulación compartida, pero solo la ponen los escenarios de prueba, y los escenarios
// solo se aplican con AUTH_BYPASS fuera de Railway (server/bootstrap.ts, isAuthBypassAllowed). Ningún barco del mundo real
// puede tenerla
describe('Ship.anchored solo en escenarios de prueba (AC-124, E13)', () => {
  const ROOT = path.join(__dirname, '../..');
  const sources = (dir: string): string[] =>
    fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : sources(rel);
      return /\.tsx?$/.test(e.name) ? [rel] : [];
    });

  test('el único que la escribe es server/scenarios.ts', () => {
    const writers = [...sources('src'), ...sources('server')].filter((f) => /\.anchored\s*=(?!=)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    expect(writers).toEqual(['server/scenarios.ts']);
  });

  test('sin escenario, ningún barco del mundo está anclado, ni al crearse ni tras 60 s de reapariciones', () => {
    const world = createWorld({ seed: 7, spawnNpcs: true });
    addPlayer(world, 'u1', 'Ana');
    expect([...world.ships.values()].filter((s) => s.anchored)).toEqual([]);
    for (let i = 0; i < 60 * TICK_RATE; i++) {
      step(world, 1 / TICK_RATE);
      drainEvents(world);
    }
    expect(world.ships.size).toBeGreaterThan(1);
    expect([...world.ships.values()].filter((s) => s.anchored)).toEqual([]);
  });
});

describe('escenarios de la tienda de la 1.3 (D103 y D101; e2e/shop-13.spec.ts)', () => {
  test('"shop-13": nivel 4, 2 000 de oro y la británica; navega el Bergantín sin mejorar y tiene la Balandra 3/1/2 y la Fragata 2/3/1', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'shop-13', { requireNavigable: true });
    const p = addPlayer(world, 'u1', 'Ana');
    expect([levelOf(p.xp), p.gold, p.activeShip, p.families, p.family]).toEqual([4, 2000, 'brig', ['gb'], 'gb']);
    expect(p.ships).toEqual({ sloop: { cannons: 3, hull: 1, sails: 2 }, brig: { cannons: 1, hull: 1, sails: 1 }, frigate: { cannons: 2, hull: 3, sails: 1 } });
    expect(shipOfPlayer(world, 'u1')!.classId).toBe('brig');
    expect(world.ships.size).toBe(1); // no añade NPC
    // cada jugador, su copia: una compra de uno no toca al siguiente ni al escenario
    p.ships.sloop!.hull = 3;
    expect(addPlayer(world, 'u2', 'Bea').ships.sloop).toEqual({ cannons: 3, hull: 1, sails: 2 });
    expect(SHOP_13.progress.ships.sloop.hull).toBe(1);
  });

  test('"family-13": navega la Fragata, sin familia, con 5 500 de oro y la Balandra, las 2 a nivel 1; la XP de siempre', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'family-13', { requireNavigable: true });
    const p = addPlayer(world, 'u1', 'Ana');
    expect([p.xp, p.gold, p.activeShip, p.families, p.family]).toEqual([0, 5500, 'frigate', [], 'none']);
    expect(p.ships).toEqual(FAMILY_13.progress.ships);
    expect(shipOfPlayer(world, 'u1')!.classId).toBe('frigate');
  });

  // AC-227 (c): la medida de la entrada con el barco propio con familia y el GLB más pesado de las 10 combinaciones (el Navío
  // español, e2e/entry-download.spec.ts)
  test('"navio-13": nivel 9, navega el Navío de la familia española, sin mejorar', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'navio-13', { requireNavigable: true });
    const p = addPlayer(world, 'u1', 'Ana');
    expect([levelOf(p.xp), p.activeShip, p.families, p.family, p.ships]).toEqual([9, 'line', ['es'], 'es', { line: { cannons: 1, hull: 1, sails: 1 } }]);
    expect(shipOfPlayer(world, 'u1')!.classId).toBe('line');
  });

  test('el progreso guardado gana al del escenario', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'shop-13');
    const p = addPlayer(world, 'u1', 'Ana', { gold: 7, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none' });
    expect([p.gold, p.activeShip, Object.keys(p.ships), p.family]).toEqual([7, 'sloop', ['sloop'], 'none']);
  });
});

describe('escenario "shipyard" (AC-70)', () => {
  test('cada jugador entra con el precio del Bergantín; sin escenario, con el oro inicial del GDD', () => {
    const rich = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(rich, 'shipyard');
    expect(addPlayer(rich, 'u1', 'Ana').gold).toBe(SHIP_CLASSES.brig.price);
    expect(rich.ships.size).toBe(1); // solo el barco del jugador: no añade NPC
    expect(addPlayer(createWorld({ seed: 1, spawnNpcs: false }), 'u1', 'Ana').gold).toBe(STARTING_GOLD);
  });

  test('parseScenario solo acepta los escenarios conocidos', () => {
    expect(parseScenario('showcase')).toBe('showcase');
    expect(parseScenario('shipyard')).toBe('shipyard');
    expect(parseScenario('targets')).toBe('targets');
    expect(parseScenario('endurance')).toBe('endurance');
    expect(parseScenario('repair')).toBe('repair');
    expect(parseScenario('captain')).toBe('captain');
    expect(parseScenario('captain-down')).toBe('captain-down');
    expect(parseScenario('legibility-i2')).toBe('legibility-i2');
    expect(parseScenario('legibility-i2-90')).toBe('legibility-i2-90');
    expect(parseScenario('danger')).toBe('danger');
    expect(parseScenario('rich')).toBeNull();
    expect(parseScenario(undefined)).toBeNull();
  });
});

describe('escenario "targets" (AC-27, AC-31)', () => {
  const world = createWorld({ seed: 1, spawnNpcs: false });
  applyScenario(world, 'targets');
  const npcs = [...world.ships.values()];
  const dist = (p: { x: number; z: number }) => Math.hypot(p.x - TARGETS_POINT.x, p.z - TARGETS_POINT.z);
  const sorted = npcs.slice().sort((a, b) => dist(a.pos) - dist(b.pos));

  test('4 mercantes quietos y sin IA (no huyen ni disparan) a 40, 90, 140 y 170 m del punto', () => {
    expect(npcs).toHaveLength(4);
    expect(npcs.every((s) => s.kind === 'merchant' && s.ai === null && s.destination === null && s.path.length === 0)).toBe(true);
    TARGET_FAN.forEach((t, i) => expect(dist(sorted[i].pos)).toBeCloseTo(t.d, 1));
  });

  test('el punto queda fuera de la zona segura y el de 170 m fuera del radio de Tab; el de 40 m a tiro del cañón inicial y el de 90 m no', () => {
    expect(Math.hypot(TARGETS_POINT.x, TARGETS_POINT.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    const [d40, d90, d140, d170] = sorted.map((s) => dist(s.pos));
    expect(d140).toBeLessThanOrEqual(TAB_TARGET_RADIUS);
    expect(d170).toBeGreaterThan(TAB_TARGET_RADIUS);
    expect(d40).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
    expect(d90).toBeGreaterThan(CANNON_LEVELS[0].range);
  });

  test('ningún mercante ni el punto tocan una isla ni salen del límite navegable', () => {
    for (const p of [...npcs.map((s) => s.pos), TARGETS_POINT]) {
      for (const isl of ISLANDS) expect(Math.hypot(p.x - isl.x, p.z - isl.z)).toBeGreaterThan(isl.radius + navClearance('merchant'));
      expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(NAV_LIMIT);
    }
  });
});

// O-337 (#184, opción (ii-b) del lead): con 700 ms por frame, cada ronda de input-toggle gasta sus 3 intentos y el abanico de
// "targets" se agotaba. "targets-toggle" es el mismo abanico con 100 000 de vida, como los mercantes de "under-fire" y
// "pertrechos", y "repair" (que solo usa input-toggle) también. "targets" sigue igual: AC-58 (loop.spec.ts) hunde su
// mercante de 140 m y aserta la recompensa entera
describe('escenarios "targets-toggle" y "repair" (O-337): el abanico de "targets" con 100 000 de vida', () => {
  const fan = (name: ScenarioName) => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, name);
    const dist = (p: { x: number; z: number }) => Math.hypot(p.x - TARGETS_POINT.x, p.z - TARGETS_POINT.z);
    return { world, npcs: [...world.ships.values()].sort((a, b) => dist(a.pos) - dist(b.pos)) };
  };

  test.each<ScenarioName>(['targets-toggle', 'repair'])('"%s": 4 mercantes en las posiciones del abanico, quietos y sin IA, con hp === maxHp === 100 000', (name) => {
    const { npcs } = fan(name);
    expect(npcs).toHaveLength(TARGET_FAN.length);
    TARGET_FAN.forEach((t, i) => expect(npcs[i].pos).toEqual({ x: t.x, z: t.z }));
    expect(npcs.every((s) => s.kind === 'merchant' && s.ai === null && s.destination === null && s.path.length === 0)).toBe(true);
    expect(npcs.map((s) => [s.hp, s.maxHp])).toEqual(TARGET_FAN.map(() => [100_000, 100_000]));
  });

  test('"targets" sigue con la vida de un mercante, para que AC-58 lo hunda y cobre la recompensa entera', () => {
    expect(fan('targets').npcs.map((s) => [s.hp, s.maxHp])).toEqual(TARGET_FAN.map(() => [SHIP_CLASSES.merchant.maxHp, SHIP_CLASSES.merchant.maxHp]));
  });

  test('"targets-toggle" no toca el casco del jugador y "repair" lo deja al 10 %, como antes', () => {
    expect(fan('targets-toggle').world.startingHull).toBe(fan('targets').world.startingHull);
    expect(fan('repair').world.startingHull).toBe(REPAIR_START_HULL);
  });

  test('"targets-toggle" es un escenario de prueba (parseScenario), detrás del modo invitado como todos', () => {
    expect(parseScenario('targets-toggle')).toBe('targets-toggle');
  });
});

describe('escenario "repair" (AC-128)', () => {
  test('el abanico de "targets" y cada jugador entra con el casco al 10 %; sin escenario, entero', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'repair');
    const npcs = [...world.ships.values()];
    expect(npcs).toHaveLength(4);
    expect(npcs.every((s) => s.kind === 'merchant' && s.ai === null && s.destination === null)).toBe(true);
    const ship = shipOfPlayer(world, addPlayer(world, 'u1', 'Ana').id)!;
    expect(ship.hp).toBe(Math.round(ship.maxHp * REPAIR_START_HULL));
    const plain = createWorld({ seed: 1, spawnNpcs: false });
    const full = shipOfPlayer(plain, addPlayer(plain, 'u1', 'Ana').id)!;
    expect(full.hp).toBe(full.maxHp);
  });

  test('sin nadie que dispare, 18 s reparando dejan el casco por debajo del 90 % que pide AC-128', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    applyScenario(world, 'repair');
    const player = addPlayer(world, 'u1', 'Ana');
    const ship = shipOfPlayer(world, player.id)!;
    expect(setRepair(world, player.id, true).ok).toBe(true);
    for (let i = 0; i < 18 * TICK_RATE; i++) step(world, 1 / TICK_RATE);
    expect(ship.repairing).toBe(true);
    expect(ship.hp).toBeGreaterThan(Math.round(ship.maxHp * REPAIR_START_HULL));
    expect(ship.hp / ship.maxHp).toBeLessThanOrEqual(0.9);
  });
});

describe('escenario "endurance" (AC-91)', () => {
  const world = createWorld({ seed: 1, spawnNpcs: false });
  applyScenario(world, 'endurance');
  const npcs = [...world.ships.values()];
  const merchants = npcs.filter((s) => s.kind === 'merchant');
  const pirates = npcs.filter((s) => s.kind === 'pirate');
  const dist = (p: { x: number; z: number }) => Math.hypot(p.x - ENDURANCE_POINT.x, p.z - ENDURANCE_POINT.z);

  test('mercantes quietos y sin IA en corro, que reaparecen en su sitio, y un pirata de puntería baja; oro para N2 + N3', () => {
    expect(merchants).toHaveLength(ENDURANCE_MERCHANTS);
    for (const m of merchants) {
      expect(m.ai).toBeNull();
      expect(m.respawnPos).toEqual(m.pos);
      expect(dist(m.pos)).toBeCloseTo(ENDURANCE_MERCHANT_RADIUS, 6);
    }
    expect(pirates).toHaveLength(1);
    expect(pirates[0].accuracyOverride).toBeLessThan(SHIP_CLASSES.pirate.cannon!.accuracy);
    expect(addPlayer(world, 'u1', 'Ana').gold).toBe(upgradePrice('sloop', 'cannons', 2) + upgradePrice('sloop', 'cannons', 3));
  });

  test('el punto queda fuera de la zona segura y nada toca una isla, la exclusión de piratas ni el límite navegable', () => {
    expect(Math.hypot(ENDURANCE_POINT.x, ENDURANCE_POINT.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    for (const s of npcs) {
      for (const isl of ISLANDS) expect(Math.hypot(s.pos.x - isl.x, s.pos.z - isl.z)).toBeGreaterThan(isl.radius + navClearance(s.classId));
      if (s.kind === 'pirate') expect(Math.hypot(s.pos.x, s.pos.z)).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
      expect(Math.max(Math.abs(s.pos.x), Math.abs(s.pos.z))).toBeLessThan(NAV_LIMIT);
    }
  });

  // La carga que exige AC-91, con la misma política que e2e/endurance.spec.ts (reacción cada 0,5 s): ataca al mercante
  // vivo más cercano, repara al bajar del 45 % y vuelve a atacar al pasar del 55 %. Se mide desde la primera reparación
  // completa (el calentamiento del e2e)
  test('en 10 min tras el calentamiento, un jugador con cañones N3 hunde ≥ 40 mercantes que reaparecen, recibe daño, repara y no se hunde', () => {
    const w = createWorld({ seed: 7, spawnNpcs: false });
    applyScenario(w, 'endurance');
    const player = addPlayer(w, 'bot', 'Bot');
    player.ships.sloop!.cannons = 3;
    const ship = shipOfPlayer(w, 'bot')!;
    ship.pos = { ...ENDURANCE_POINT };
    ship.protectedUntil = 0;
    const merchantIds = new Set([...w.ships.values()].filter((s) => s.kind === 'merchant').map((s) => s.id));
    const sunk = new Set<string>();
    const load = { cycles: 0, damageTaken: 0, repairs: 0, deaths: 0 };
    let repairsDone = 0;
    let wasRepairing = false;
    let measuredTicks = 0;
    for (let i = 0; measuredTicks < 600 * TICK_RATE; i++) {
      if (repairsDone === 0 && i > 300 * TICK_RATE) throw new Error('sin una reparación completa en 5 min simulados de calentamiento');
      if (wasRepairing && !ship.repairing) repairsDone++;
      wasRepairing = ship.repairing;
      const measuring = repairsDone > 0;
      if (measuring) measuredTicks++;
      step(w, 1 / TICK_RATE);
      for (const e of drainEvents(w)) {
        if (e.type === 'sunk' && merchantIds.has(e.shipId)) sunk.add(e.shipId);
        if (e.type === 'sunk' && e.shipId === ship.id && measuring) load.deaths++;
        if (e.type === 'respawn' && sunk.delete(e.shipId) && measuring) load.cycles++;
        if (e.type === 'impact' && e.shipId === ship.id && measuring) load.damageTaken += e.damage;
      }
      if (i % (TICK_RATE / 2) !== 0 || ship.state !== 'alive') continue;
      if (!ship.repairing && ship.hp <= ship.maxHp * 0.45) {
        setRepair(w, 'bot', true);
        if (measuring) load.repairs++;
      } else if ((ship.repairing && ship.hp >= ship.maxHp * 0.55) || (!ship.repairing && !ship.attackTargetId)) {
        const next = [...w.ships.values()]
          .filter((s) => merchantIds.has(s.id) && s.state === 'alive')
          .sort((a, b) => Math.hypot(a.pos.x - ship.pos.x, a.pos.z - ship.pos.z) - Math.hypot(b.pos.x - ship.pos.x, b.pos.z - ship.pos.z))[0];
        if (next) attack(w, 'bot', next.id);
      }
    }
    console.log(`AC-91 (simulación): ${load.cycles} ciclos · ${load.damageTaken} de daño recibido · ${load.repairs} reparaciones · ${load.deaths} hundimientos propios`);
    expect(load.cycles).toBeGreaterThanOrEqual(40);
    expect(load.damageTaken).toBeGreaterThan(0);
    expect(load.repairs).toBeGreaterThanOrEqual(3);
    expect(load.deaths).toBe(0);
  });
});

// Los barcos con familia del soak (AC-197 c; O-2 de QA-78): 3 jugadores-bot (e2e/family-visitors.ts) que cambian de familia
// en la zona segura, navegan a su puesto a la vista del jugador del soak y vuelven; una vuelta de cada dos, a su punto lejano,
// fuera del área de interés del jugador, para que su barco salga y vuelva a entrar. Sus puestos no deben tocar la carga de
// AC-91: fuera del radio de agresión del pirata, lejos del corro de mercantes y del camino del jugador desde el puerto
describe('escenario "endurance": los barcos con familia del soak (AC-197 c)', () => {
  const world = createWorld({ seed: 1, spawnNpcs: false, map: GAME_MAP });
  applyScenario(world, 'endurance', { requireNavigable: true });
  const pirate = [...world.ships.values()].find((s) => s.kind === 'pirate')!;
  const merchants = [...world.ships.values()].filter((s) => s.kind === 'merchant');
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
  // La cámara del soak (1440×900, N3, zoom 1,0×) centrada en el punto: el marco útil, sin los 12 px de los lados ni las
  // reservas del HUD, con el barco entero dentro
  const s = Math.sin(CAMERA.elevation);
  const { top, bottom } = HUD_RESERVE.desktop;
  const inUseful = (p: { x: number; z: number }, r: number) => {
    const ppm = computePpm0(1440, 900, MAX_CANNON_RANGE);
    const [sx, sy] = [720 + (p.x - ENDURANCE_POINT.x) * ppm, 450 + (p.z - ENDURANCE_POINT.z) * ppm * s];
    return sx - r * ppm >= ZOOM.sideMarginPx && sx + r * ppm <= 1440 - ZOOM.sideMarginPx && sy - r * ppm * s >= top && sy + r * ppm * s <= 900 - bottom;
  };

  test('3 barcos de clases distintas, que empiezan con la británica, la española y sin familia', () => {
    expect(ENDURANCE_VISITORS.map((v) => v.classId)).toEqual(['sloop', 'brig', 'frigate']);
    expect(ENDURANCE_VISITORS.map((v) => v.start)).toEqual(['gb', 'es', 'none']);
  });

  test.each(ENDURANCE_VISITORS.map((v) => [v.classId, v] as const))('%s: su puesto, a la vista y fuera del alcance del pirata y del corro; su punto del puerto, en la zona segura; el lejano, además fuera del área de interés; los 3, navegables', (classId, v) => {
    const nav = navigatorOf(world);
    const r = SHIP_CLASSES[classId].length / 2;
    expect(inUseful(v.post, r)).toBe(true);
    expect(dist(v.post, pirate.pos)).toBeGreaterThan(PIRATE_AGGRO_RADIUS + 15);
    for (const m of merchants) expect(dist(v.post, m.pos)).toBeGreaterThan(30);
    expect(Math.abs(v.post.x - ENDURANCE_POINT.x)).toBeGreaterThan(40); // fuera del camino del jugador desde el puerto (x = 0)
    expect(Math.hypot(v.port.x, v.port.z)).toBeLessThanOrEqual(SAFE_ZONE_RADIUS - 5);
    expect(inUseful(v.port, 0)).toBe(false); // fuera de pantalla: el cambio de familia llega al cliente sin verse
    expect(dist(v.port, ENDURANCE_POINT)).toBeLessThanOrEqual(INTEREST_RADIUS - 20);
    expect(Math.hypot(v.far.x, v.far.z)).toBeLessThanOrEqual(SAFE_ZONE_RADIUS - 2);
    expect(dist(v.far, ENDURANCE_POINT)).toBeGreaterThan(INTEREST_RADIUS + 4);
    for (const p of [v.post, v.port, v.far]) expect([p, nav.navigable(p, navClearance(classId))]).toEqual([p, true]);
  });

  test('cada bot entra con el oro del jugador del soak, cambia a su barco y a su familia en el puerto, y el jugador del soak sigue con la Balandra sin familia', () => {
    const w = createWorld({ seed: 3, spawnNpcs: false, map: GAME_MAP });
    applyScenario(w, 'endurance', { requireNavigable: true });
    const main = addPlayer(w, 'u0', 'Ana');
    expect([main.gold, main.activeShip, main.family]).toEqual([upgradePrice('sloop', 'cannons', 2) + upgradePrice('sloop', 'cannons', 3), 'sloop', 'none']);
    ENDURANCE_VISITORS.forEach((v, i) => {
      addPlayer(w, `v${i}`, `Visita ${i + 1}`);
      const ship = shipOfPlayer(w, `v${i}`)!;
      ship.pos = { ...v.port };
      expect(selectShip(w, `v${i}`, v.classId)).toEqual({ ok: true });
      for (const f of ['gb', 'es', 'none'] as const) expect(selectFamily(w, `v${i}`, f)).toEqual({ ok: true });
      expect(shipOfPlayer(w, `v${i}`)!.classId).toBe(v.classId);
    });
  });
});

// Combate del I2 (AC-90, bloque B-I2 de QA; producto, BACKLOG :1943; E-2), con el mapa del juego y el I2 encendido
describe('escenario "combat-i2" (AC-90, bloque B-I2), con el I2 encendido', () => {
  const setup = (seed: number) => {
    const w = createWorld({ seed, spawnNpcs: false, map: GAME_MAP, i2: true });
    applyScenario(w, 'combat-i2', { requireNavigable: true });
    const ships = [...w.ships.values()];
    return {
      w,
      ships,
      captain: ships.find((s) => s.classId === CAPTAIN_CLASS)!,
      gunboat: ships.find((s) => s.classId === GUNBOAT_CLASS)!,
      merchants: ships.filter((s) => s.kind === 'merchant')
    };
  };
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

  test('con el mapa del juego y requireNavigable arranca, con todos sus barcos en sitio navegable', () => {
    const { w, ships } = setup(1);
    expect(w.islands).toBe(GAME_MAP.islands);
    expect(strandedShips(w, new Set())).toEqual([]);
    expect(ships.map((s) => s.classId).sort()).toEqual([CAPTAIN_CLASS, GUNBOAT_CLASS, ...Array(COMBAT_I2.merchants).fill('merchant')]);
  });

  test('el Capitán y la cañonera con su IA, anclados en su puesto y con puntería baja; 5 mercantes quietos que reaparecen en su sitio; oro para N2 + N3', () => {
    const { w, captain, gunboat, merchants } = setup(1);
    for (const [ship, at] of [[captain, COMBAT_I2.captain], [gunboat, COMBAT_I2.gunboat]] as const) {
      expect([ship.classId, ship.ai?.state, ship.ai?.origin, ship.pos, ship.anchored, ship.holdPosition]).toEqual([ship.classId, 'patrol', at, at, true, true]);
      expect(ship.accuracyOverride).toBe(COMBAT_I2.accuracy);
      expect(ship.accuracyOverride).toBeLessThan(SHIP_CLASSES[ship.classId].cannon!.accuracy);
    }
    expect(merchants).toHaveLength(COMBAT_I2.merchants);
    for (const m of merchants) expect([m.ai, m.respawnPos, dist(m.pos, COMBAT_I2.self)]).toEqual([null, m.pos, expect.closeTo(COMBAT_I2.merchantRadius, 6)]);
    expect(addPlayer(w, 'u1', 'Ana').gold).toBe(upgradePrice('sloop', 'cannons', 2) + upgradePrice('sloop', 'cannons', 3));
  });

  test('el puesto, fuera de la zona segura y a tiro de los dos; los mercantes, a tiro del N3; los del I2, fuera de la exclusión del puerto; en el marco útil de 1440×900, los dos del I2 a 1,0× y 1,5×, e I5 entera a 1,5×', () => {
    const { captain, gunboat, merchants } = setup(1);
    expect(Math.hypot(COMBAT_I2.self.x, COMBAT_I2.self.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    for (const s of [captain, gunboat]) {
      expect(dist(s.pos, COMBAT_I2.self)).toBeLessThanOrEqual(SHIP_CLASSES[s.classId].cannon!.range);
      expect(Math.hypot(s.pos.x, s.pos.z)).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
    }
    for (const m of merchants) expect(dist(m.pos, COMBAT_I2.self)).toBeLessThanOrEqual(CANNON_LEVELS[2].range);
    // La cámara del juego con N3 centrada en el puesto (src/client/art.ts): el marco útil de 1440×900 deja fuera los 12 px
    // de los lados y las reservas del HUD de arriba y de abajo. A 1,0× (por defecto) y a 1,5× (la del arnés de AC-90, B-I2)
    const s = Math.sin(CAMERA.elevation);
    const { top, bottom } = HUD_RESERVE.desktop;
    const inUseful = (zoom: number, p: { x: number; z: number }, r = 0) => {
      const ppm = computePpm0(1440, 900, MAX_CANNON_RANGE) / zoom;
      const [sx, sy] = [720 + (p.x - COMBAT_I2.self.x) * ppm, 450 + (p.z - COMBAT_I2.self.z) * ppm * s];
      return sx - r * ppm >= ZOOM.sideMarginPx && sx + r * ppm <= 1440 - ZOOM.sideMarginPx && sy - r * ppm * s >= top && sy + r * ppm * s <= 900 - bottom;
    };
    for (const zoom of [1, 1.5]) expect([zoom, inUseful(zoom, captain.pos), inUseful(zoom, gunboat.pos)]).toEqual([zoom, true, true]);
    const i5 = GAME_MAP.islands.filter((i) => i.id.startsWith('I5.'));
    expect([i5.length, i5.every((i) => inUseful(1.5, i, i.radius))]).toEqual([3, true]);
  });

  // Lo que mide el bloque B-I2, sin cliente: un jugador con cañones N3 quieto en el puesto ataca al mercante vivo más
  // cercano durante 60 s y después repara 60 s. Con 3 semillas: ≥ 18 andanadas propias en los 60 s de ataque (el umbral del
  // bloque, BACKLOG :1943; 20 es el máximo con la recarga de 3 s, y con él un tick de retraso lo rompía: O-6 de QA-74), los
  // dos del I2 disparan en cada tercio, siguen vivos y en su puesto, y el barco propio no se hunde ni atacando ni reparando
  test.each([1, 2, 3])('semilla %i: 60 s atacando con N3 (≥ 18 andanadas) y 60 s reparando; los dos del I2 disparan en cada tercio, siguen vivos y en su puesto, y el barco propio no se hunde', (seed) => {
    const { w, captain, gunboat, merchants } = setup(seed);
    const player = addPlayer(w, 'bot', 'Bot');
    player.ships.sloop!.cannons = 3;
    const ship = shipOfPlayer(w, 'bot')!;
    ship.pos = { ...COMBAT_I2.self };
    ship.protectedUntil = 0;
    const merchantIds = new Set(merchants.map((m) => m.id));
    const thirds = { [captain.id]: [0, 0, 0], [gunboat.id]: [0, 0, 0] };
    let own = 0;
    let sunk = 0;
    const run = (seconds: number, act: () => void, t0: number) => {
      for (let i = 0; i < seconds * TICK_RATE; i++) {
        act();
        step(w, 1 / TICK_RATE);
        for (const e of drainEvents(w)) {
          if (e.type === 'volley' && e.shipId === ship.id) own++;
          if (e.type === 'volley' && thirds[e.shipId] && t0 === 0) thirds[e.shipId][Math.min(2, Math.floor(i / (20 * TICK_RATE)))]++;
          if (e.type === 'sunk' && e.shipId === ship.id) sunk++;
        }
      }
    };
    run(60, () => {
      if (ship.state !== 'alive' || ship.attackTargetId) return;
      const next = [...w.ships.values()].filter((s) => merchantIds.has(s.id) && s.state === 'alive').sort((a, b) => dist(a.pos, ship.pos) - dist(b.pos, ship.pos))[0];
      if (next) attack(w, 'bot', next.id);
    }, 0);
    const volleys = own;
    const hpAfterAttack = ship.hp;
    run(60, () => {
      if (ship.state === 'alive' && !ship.repairing && ship.hp < ship.maxHp) setRepair(w, 'bot', true);
    }, 60);
    console.log(`combat-i2, semilla ${seed}: ${volleys} andanadas propias en 60 s · Capitán ${thirds[captain.id].join('/')} y cañonera ${thirds[gunboat.id].join('/')} por tercio · vida ${hpAfterAttack} tras atacar y ${ship.hp} tras reparar`);
    expect(volleys).toBeGreaterThanOrEqual(18);
    expect({ captain: thirds[captain.id].every((n) => n >= 1), gunboat: thirds[gunboat.id].every((n) => n >= 1) }).toEqual({ captain: true, gunboat: true });
    for (const [s, at] of [[captain, COMBAT_I2.captain], [gunboat, COMBAT_I2.gunboat]] as const) {
      expect([s.classId, s.state, dist(s.pos, at) <= 0.5]).toEqual([s.classId, 'alive', true]);
    }
    expect([sunk, ship.state]).toEqual([0, 'alive']);
    expect(ship.hp).toBeGreaterThan(hpAfterAttack);
  });
});

describe('escenarios del Capitán pirata (AC-111), con el I2 encendido (AC-187)', () => {
  test('"captain": 9 piratas ya hundidos y un cebo quieto con 1 de vida a tiro desde el borde de la zona; al hundirlo aparece el capitán fuera del radio de interés del puerto', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false, i2: true });
    applyScenario(world, 'captain');
    const [bait] = [...world.ships.values()];
    expect(world.ships.size).toBe(1);
    expect(world.killsSinceBoss).toBe(9);
    expect(bait).toMatchObject({ kind: 'pirate', classId: 'pirate', hp: 1, ai: null, holdPosition: true, pos: CAPTAIN_BAIT_POINT });
    // A tiro del cañón inicial desde el borde de la zona segura
    expect(Math.hypot(CAPTAIN_BAIT_POINT.x, CAPTAIN_BAIT_POINT.z) - SAFE_ZONE_RADIUS).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
    addPlayer(world, 'u1', 'Ana');
    addPlayer(world, 'u2', 'Bea');
    const a = shipOfPlayer(world, 'u1')!;
    a.pos = { x: CAPTAIN_BAIT_POINT.x, z: CAPTAIN_BAIT_POINT.z - 45 };
    world.rng = () => 0;
    attack(world, 'u1', bait.id);
    for (let i = 0; i < 2 * TICK_RATE; i++) {
      step(world, 1 / TICK_RATE);
      drainEvents(world);
    }
    const captain = [...world.ships.values()].find((s) => s.classId === CAPTAIN_CLASS)!;
    expect(captain).toBeDefined();
    // Lejos de todo el anillo de reaparición, de la zona segura y del cebo
    expect(Math.hypot(captain.pos.x, captain.pos.z) - SAFE_ZONE_RADIUS).toBeGreaterThan(INTEREST_RADIUS);
    expect(Math.hypot(captain.pos.x - CAPTAIN_BAIT_POINT.x, captain.pos.z - CAPTAIN_BAIT_POINT.z)).toBeGreaterThan(INTEREST_RADIUS);
  });

  test('"captain-down": un capitán quieto, con 1 de vida y que nunca acierta, a tiro desde el borde de la zona y fuera de la exclusión del puerto', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false, i2: true });
    applyScenario(world, 'captain-down');
    const ships = [...world.ships.values()];
    expect(ships).toHaveLength(1);
    expect(ships[0]).toMatchObject({ classId: CAPTAIN_CLASS, hp: 1, accuracyOverride: 0, holdPosition: true, pos: CAPTAIN_DOWN_POINT });
    const r = Math.hypot(CAPTAIN_DOWN_POINT.x, CAPTAIN_DOWN_POINT.z);
    expect(r).toBeGreaterThan(PIRATE_PORT_EXCLUSION);
    expect(r - SAFE_ZONE_RADIUS).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
  });
});

// Experiencia (1.1; AC-151 y AC-153, e2e/xp-hud.spec.ts): cada jugador entra con la XP del escenario, salvo que traiga la
// suya de la fila, que gana, como con el oro (así AC-155 no choca)
describe('escenarios de la XP (AC-151, AC-153)', () => {
  // Progreso guardado de un usuario con cuenta, con la XP de su fila
  const row = (xp: number): Parameters<typeof addPlayer>[3] => ({ gold: 500, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none', xp });
  const enter = (name: ScenarioName | null, initial?: Parameters<typeof addPlayer>[3]) => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    if (name) applyScenario(world, name);
    return { world, player: addPlayer(world, 'u1', 'Ana', initial) };
  };

  test('"xp": sin progreso guardado, a 10 XP del nivel 9; con la XP de la fila, la de la fila; sin escenario, 0', () => {
    expect(enter('xp').player.xp).toBe(LEVEL_XP[8] - 10);
    expect(levelOf(enter('xp').player.xp)).toBe(8);
    expect(enter('xp', row(1234)).player.xp).toBe(1234);
    expect(enter('xp', row(0)).player.xp).toBe(0);
    expect(enter(null).player.xp).toBe(0);
    expect(enter(null, row(1234)).player.xp).toBe(1234);
  });

  test('"xp": un cebo quieto con 1 de vida a tiro desde el borde de la zona; hundirlo da 30 XP y el nivel 9, Contramaestre', () => {
    const { world, player } = enter('xp');
    const bait = [...world.ships.values()].find((s) => s.kind === 'pirate')!;
    expect(bait).toMatchObject({ classId: 'pirate', hp: 1, ai: null, holdPosition: true, pos: XP_BAIT_POINT });
    expect(Math.hypot(XP_BAIT_POINT.x, XP_BAIT_POINT.z) - SAFE_ZONE_RADIUS).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
    const ship = shipOfPlayer(world, 'u1')!;
    ship.pos = { x: XP_BAIT_POINT.x, z: XP_BAIT_POINT.z - 45 };
    world.rng = () => 0;
    attack(world, 'u1', bait.id);
    for (let i = 0; i < 2 * TICK_RATE; i++) {
      step(world, 1 / TICK_RATE);
      drainEvents(world);
    }
    expect(player.xp).toBe(LEVEL_XP[8] + 20);
    expect([levelOf(player.xp), rankOf(levelOf(player.xp))]).toEqual([9, 3]);
  });

  test('"xp-13": nivel 13 (Teniente); "xp-12": nivel 12 (Contramaestre) con el oro del Bergantín; ninguno añade NPC', () => {
    const t = enter('xp-13');
    expect([levelOf(t.player.xp), rankOf(levelOf(t.player.xp))]).toEqual([13, 4]);
    expect(t.player.gold).toBe(STARTING_GOLD);
    const c = enter('xp-12');
    expect([levelOf(c.player.xp), rankOf(levelOf(c.player.xp))]).toEqual([12, 3]);
    expect(c.player.gold).toBe(SHIP_CLASSES.brig.price);
    expect([t.world.ships.size, c.world.ships.size]).toEqual([1, 1]);
    expect([parseScenario('xp'), parseScenario('xp-13'), parseScenario('xp-12')]).toEqual(['xp', 'xp-13', 'xp-12']);
  });

  test.each([
    ['xp-5', 500, 5],
    ['xp-7', 1240, 7],
    ['xp-9', 2400, 9],
    ['xp-20', 36_000, 20]
  ] as const)('"%s", de la pantalla de niveles (AC-190): entra con %i de XP, nivel %i, sin NPC', (name, xp, level) => {
    const { world, player } = enter(name);
    expect({ xp: player.xp, level: levelOf(player.xp), ships: world.ships.size, name: parseScenario(name) }).toEqual({ xp, level, ships: 1, name });
  });
});

describe('escenario "under-fire" (E20, H-2005)', () => {
  const setup = () => {
    const w = createWorld({ seed: 1, spawnNpcs: false, map: GAME_MAP, i2: true });
    applyScenario(w, 'under-fire', { requireNavigable: true });
    return { w, merchant: [...w.ships.values()][0] };
  };

  test('con el mapa del juego arranca: un mercante quieto, sin IA y que no se hunde, dentro de la zona; un puesto dentro y otro fuera, navegables y a tiro del cañón inicial', () => {
    const { w, merchant } = setup();
    expect([...w.ships.values()].map((s) => [s.classId, s.ai, s.hp, s.pos])).toEqual([['merchant', null, UNDER_FIRE.hp, UNDER_FIRE.merchant]]);
    expect(Math.hypot(UNDER_FIRE.merchant.x, UNDER_FIRE.merchant.z)).toBeLessThan(SAFE_ZONE_RADIUS);
    expect(Math.hypot(UNDER_FIRE.inside.x, UNDER_FIRE.inside.z)).toBeLessThan(SAFE_ZONE_RADIUS);
    expect(Math.hypot(UNDER_FIRE.outside.x, UNDER_FIRE.outside.z)).toBeGreaterThan(SAFE_ZONE_RADIUS);
    for (const post of [UNDER_FIRE.inside, UNDER_FIRE.outside]) {
      expect(Math.hypot(post.x - merchant.pos.x, post.z - merchant.pos.z)).toBeLessThanOrEqual(CANNON_LEVELS[0].range);
      expect(navigatorOf(w).navigable(post, navClearance('sloop'))).toBe(true);
    }
  });

  test('disparar al mercante desde el puesto de dentro pone bajo fuego, y 30 s de andanadas no lo hunden', () => {
    const { w, merchant } = setup();
    addPlayer(w, 'u1', 'Ana');
    const ship = shipOfPlayer(w, 'u1')!;
    ship.pos = { ...UNDER_FIRE.inside };
    expect(attack(w, 'u1', merchant.id).ok).toBe(true);
    for (let i = 0; i < 30 * TICK_RATE; i++) {
      step(w, 1 / TICK_RATE);
      drainEvents(w);
    }
    expect(isUnderFire(w, ship)).toBe(true);
    expect(merchant.state).toBe('alive');
  });
});
