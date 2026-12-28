// AC-89 (producto, P2 del punto 3 de dev-render; BACKLOG :421): la escena estándar tal cual y una variante con la población
// del I2 de GDD §0 (8 piratas, 4 Cañoneras y 8 mercantes, con el Capitán en el sitio de la Fragata que hace de jefe), en las
// mismas posiciones, rumbos, vidas y duelos, para que la diferencia entre las dos sea solo la de las clases
import { CAMERA, computePpm0 } from '../art';
import {
  CAPTAIN_CLASS, CAPTAIN_LAIR_RADIUS, GAME_MAP, GUNBOAT_CLASS, GUNBOAT_RING, HOSTILE_AI, IslandDef, MAP_1_0, MAP_1_1, MAP_HALF_SIZE, MAX_CANNON_RANGE,
  navClearance, PIRATE_SECTORS, PORT_POSITION, SAFE_ZONE_RADIUS, SHIP_CLASSES
} from '../../game/constants';
import { distance, Vec2 } from '../../game/vec';
import { createWorld, navigatorOf } from '../../game/world';
import { glbKey, SHIP_GLB } from '../models/ship-glb';
import { damageScene, galleryScene, HERO_CAPTURE_S, heroScene, islandsForScene, SceneName, sceneIslands, SceneSpec, showcaseScene, standardScene } from '../synthetic-scene';

const VIEW = { w: 1440, h: 900, ppm: computePpm0(1440, 900, MAX_CANNON_RANGE), sinT: Math.sin(CAMERA.elevation) };
// Lo que le falta al punto de la órbita más cercano a cada círculo para estar a su margen (radio + navClearance de su clase),
// en el peor barco: la órbita es un círculo de radio orbit con el centro a orbit de la salida (SyntheticSource.update), así que
// su punto más cercano a un círculo está a la distancia entre centros menos orbit. Negativo = dentro del margen
const worstGap = (spec: SceneSpec, islands: readonly IslandDef[]) => {
  let worst = { gap: Infinity, ship: '', island: '' };
  for (const s of spec.ships) {
    const cx = s.x + Math.cos(s.heading) * s.orbit;
    const cz = s.z - Math.sin(s.heading) * s.orbit;
    for (const i of islands) {
      const gap = Math.hypot(cx - i.x, cz - i.z) - s.orbit - (i.radius + navClearance(s.classId));
      if (gap < worst.gap) worst = { gap, ship: s.id, island: i.id };
    }
  }
  return worst;
};
const census = (ships: { kind: string; classId: string }[]) =>
  ships.reduce<Record<string, number>>((n, s) => ({ ...n, [`${s.kind}:${s.classId}`]: (n[`${s.kind}:${s.classId}`] ?? 0) + 1 }), {});

describe('La escena estándar de AC-89', () => {
  test('tal cual: 20 jugadores, 12 piratas, 8 mercantes y la Fragata «Capitán 21» en lugar del jefe', () => {
    const spec = standardScene(VIEW);
    expect(census(spec.ships)).toEqual({ 'player:sloop': 7, 'player:brig': 7, 'player:frigate': 7, 'pirate:pirate': 12, 'merchant:merchant': 8 });
    expect([spec.ships.length, spec.ships[40].classId, spec.ships[40].name, spec.duels.length]).toEqual([41, 'frigate', 'Capitán 21', 16]);
  });

  test('con la población del I2: 8 piratas, 4 Cañoneras, 8 mercantes, el Capitán en el sitio de la Fragata y el Galeón aparte (42; AC-168 c), con todo lo demás igual', () => {
    const base = standardScene(VIEW);
    const i2 = standardScene(VIEW, { i2: true });
    expect(census(i2.ships)).toEqual({ 'player:sloop': 7, 'player:brig': 7, 'player:frigate': 6, 'pirate:pirate': 8, 'pirate:gunboat': 4, 'merchant:merchant': 8, 'pirate:captain': 1, 'merchant:galleon': 1 });
    expect([i2.ships[40].classId, i2.ships[40].kind, i2.ships[40].name]).toEqual(['captain', 'pirate', 'Capitán pirata']);
    expect(i2.ships.filter((s) => s.classId === 'gunboat').map((s) => s.name)).toEqual(Array(4).fill('Cañonera pirata'));
    const pose = (s: (typeof base.ships)[number]) => [s.id, s.x, s.z, s.heading, s.hp, s.speed, s.orbit];
    expect(i2.ships.slice(0, 41).map(pose)).toEqual(base.ships.map(pose));
    expect([i2.ships.length, i2.ships[41].classId, i2.ships[41].kind, i2.ships[41].name]).toEqual([42, 'galleon', 'merchant', 'Galeón del tesoro']);
    expect(Math.min(...base.ships.map((s) => distance(s, i2.ships[41])))).toBeGreaterThan(20); // ningún barco encima
    expect(i2.duels).toEqual(base.duels);
    expect([i2.focus, i2.seed]).toEqual([base.focus, base.seed]);
  });

  // AC-197 y AC-227 (b): el peor caso de las familias, con los 20 jugadores en Navío, la mitad de cada familia, y sin que
  // ninguna órbita pise el margen de un Navío (su navClearance es 4 m mayor que el de la Fragata, así que la rejilla se aparta
  // más de las islas y las poses no son las de la base); la base no cambia
  test('el peor caso de AC-197: los 20 jugadores en Navío, 10 británicos y 10 españoles, fuera del margen de las islas; la base, igual', () => {
    const base = standardScene(VIEW);
    const worst = standardScene(VIEW, { families: true });
    expect(census(worst.ships)).toEqual({ 'player:line': 20, 'player:frigate': 1, 'pirate:pirate': 12, 'merchant:merchant': 8 });
    expect(worst.ships.slice(0, 20).map((s) => s.family)).toEqual(Array.from({ length: 20 }, (_, i) => (i % 2 ? 'es' : 'gb')));
    expect(worst.ships.slice(20).every((s) => s.family === undefined)).toBe(true);
    expect([worst.ships.length, worst.duels.length, worst.focus]).toEqual([41, base.duels.length, base.focus]);
    expect(worstGap(worst, MAP_1_1.islands).gap).toBeGreaterThanOrEqual(0);
    expect(worstGap(standardScene(VIEW, { families: true, islands: MAP_1_0.islands }), MAP_1_0.islands).gap).toBeGreaterThanOrEqual(0);
  });

  test('el peor caso con el I2 y el Galeón (42; AC-168 c): los 20 Navíos, los mismos en su sitio, y todos fuera del margen de las islas', () => {
    const [worst, i2] = [false, true].map((on) => standardScene(VIEW, { families: true, i2: on }));
    expect(census(i2.ships)).toEqual({ 'player:line': 20, 'pirate:captain': 1, 'pirate:pirate': 8, 'pirate:gunboat': 4, 'merchant:merchant': 8, 'merchant:galleon': 1 });
    expect(i2.ships.slice(0, 41).map((s) => [s.id, s.x, s.z])).toEqual(worst.ships.map((s) => [s.id, s.x, s.z]));
    expect(worstGap(i2, MAP_1_1.islands).gap).toBeGreaterThanOrEqual(0);
  });

  // AC-210: la escena va con las islas del mapa del juego. Antes se colocaba con las de la 1.0 (ISLANDS) y, con las de la 1.1,
  // 9 barcos quedaban dentro de su margen de los lóbulos de I1 y de los escollos de E1 (el peor, a −24,6 m)
  test('AC-210: sin islas, las del juego (la 1.1), y ningún punto de la órbita de ningún barco a menos de su margen de un círculo', () => {
    expect(GAME_MAP).toBe(MAP_1_1);
    for (const i2 of [false, true]) expect(worstGap(standardScene(VIEW, { i2 }), MAP_1_1.islands).gap).toBeGreaterThanOrEqual(0);
  });

  test('AC-210: con las islas de cada mapa (las de la bienvenida), fuera del margen de las suyas, con los 41 barcos y las mismas poses', () => {
    const pose = (s: SceneSpec['ships'][number]) => [s.id, s.classId, s.x, s.z, s.heading, s.hp, s.speed, s.orbit];
    const [a, b] = [MAP_1_0, MAP_1_1].map((map) => standardScene(VIEW, { islands: map.islands }));
    expect([a.ships.length, worstGap(a, MAP_1_0.islands).gap >= 0, b.ships.length, worstGap(b, MAP_1_1.islands).gap >= 0]).toEqual([41, true, 41, true]);
    expect([a.ships.map(pose), a.duels, a.focus]).toEqual([b.ships.map(pose), b.duels, b.focus]);
  });

  test('AC-210: las islas de la escena son las de la bienvenida y, sin ella, las del mapa del juego', () => {
    expect(sceneIslands({ islands: MAP_1_0.islands })).toBe(MAP_1_0.islands);
    expect(sceneIslands(null)).toBe(GAME_MAP.islands);
    expect(sceneIslands({ islands: [] })).toBe(GAME_MAP.islands);
  });

  // AC-210: la galería, la de daño y el escaparate pasan a pintar las islas del juego. Sus barcos siguen en mar abierto, fuera
  // del margen de los círculos de los 2 mapas (en su posición de salida; solo se mueve el mercante del escaparate), y su cámara
  // no mira a tierra
  test('AC-210: la galería, la de daño y el escaparate, sin barcos dentro de su margen ni la cámara sobre tierra, en la 1.0 y en la 1.1', () => {
    for (const spec of [galleryScene(), damageScene(), showcaseScene()]) {
      for (const map of [MAP_1_0, MAP_1_1]) {
        const onLand = map.islands.filter((i) => Math.hypot(spec.focus.x - i.x, spec.focus.z - i.z) < i.radius).map((i) => i.id);
        expect([spec.name, map.id, worstGap(spec, map.islands).gap >= 0, onLand]).toEqual([spec.name, map.id, true, []]);
      }
    }
  });

  // D152 (ART-DIRECTION §16.1): la portada (hero) va con las islas de GAME_MAP, con las que se compone, traiga lo que traiga la
  // bienvenida; hasta la 1.4 iba con los círculos de la 1.0 (AC-210, BACKLOG :1936). Las escenas de prueba siguen la bienvenida
  test('D152: la portada va con las islas del mapa del juego; las escenas de prueba, con las de la bienvenida', () => {
    const testScenes: SceneName[] = ['standard', 'gallery', 'damage', 'showcase'];
    for (const welcome of [{ islands: MAP_1_1.islands }, { islands: MAP_1_0.islands }, null]) {
      expect(islandsForScene('hero', welcome)).toBe(GAME_MAP.islands);
      for (const name of testScenes) expect(islandsForScene(name, welcome)).toBe(sceneIslands(welcome));
    }
  });

  // Los 2 encuadres de scripts/qa-hero.mjs, con la cámara de presentación (40° y 1,6 · ppm₀), en el instante de la captura
  const HERO_VIEWS = [
    ['escritorio', 1920, 1080],
    ['móvil', 414, 896]
  ] as const;
  const heroShot = (w: number, h: number) => {
    const view = { w, h, ppm: 1.6 * computePpm0(w, h, MAX_CANNON_RANGE), sinT: Math.sin((40 * Math.PI) / 180) };
    const spec = heroScene(view);
    const [dx, dz] = [Math.sin, Math.cos].map((f) => (a: number) => f(a) * HERO_CAPTURE_S);
    const ships = spec.ships.map((s) => ({ ...s, x: s.x + dx(s.heading) * s.speed, z: s.z + dz(s.heading) * s.speed }));
    return { spec, ships, hw: w / (2 * view.ppm), hh: h / (2 * view.ppm * view.sinT) };
  };

  // Los barcos están fuera del margen de las islas y se ven la isla del encuadre y ninguna otra (sin contar el resplandor de la costa)
  test.each(HERO_VIEWS)('D152: la portada de %s, con los barcos en el agua y solo el volcán (I3) en cuadro', (_, w, h) => {
    const { spec, ships, hw, hh } = heroShot(w, h);
    expect(worstGap({ ...spec, ships }, GAME_MAP.islands).gap).toBeGreaterThanOrEqual(0);
    const inFrame = GAME_MAP.islands.filter((i) => Math.hypot(Math.max(0, Math.abs(i.x - spec.focus.x) - hw), Math.max(0, Math.abs(i.z - spec.focus.z) - hh)) < i.radius);
    expect([...new Set(inFrame.map((i) => i.id.split('.')[0]))]).toEqual(['I3']);
    for (const s of ships) expect([s.id, Math.abs(s.x - spec.focus.x) < hw, Math.abs(s.z - spec.focus.z) < hh]).toEqual([s.id, true, true]);
  });

  // AC-305 (a): cada barco de la portada se ve en partida con su modelo, no con el procedural
  test.each(HERO_VIEWS)('AC-305 (a): en la portada de %s, cada barco tiene su modelo en SHIP_GLB', (_, w, h) => {
    for (const s of heroShot(w, h).ships) {
      const key = glbKey(s.classId, s.family);
      expect([key, SHIP_GLB[key]]).toEqual([key, expect.stringMatching(/^\/models\/.+\.glb$/)]);
    }
  });

  // AC-305 (b): la escena podría pasar en una partida
  test.each(HERO_VIEWS)('AC-305 (b): en la portada de %s, los barcos no se pisan', (_, w, h) => {
    const { ships } = heroShot(w, h);
    expect(ships).toHaveLength(2);
    const [a, b] = ships;
    expect(distance(a, b)).toBeGreaterThan(SHIP_CLASSES[a.classId].radius + SHIP_CLASSES[b.classId].radius);
  });

  test.each(HERO_VIEWS)('AC-305 (b): en la portada de %s, los barcos combaten fuera de la zona segura', (_, w, h) => {
    for (const s of heroShot(w, h).ships) expect(distance(s, PORT_POSITION)).toBeGreaterThan(SAFE_ZONE_RADIUS);
  });

  test.each(HERO_VIEWS)('AC-305 (b): en la portada de %s, no se ve el borde del mapa', (_, w, h) => {
    const { spec, hw, hh } = heroShot(w, h);
    expect(Math.abs(spec.focus.x) + hw).toBeLessThanOrEqual(MAP_HALF_SIZE);
    expect(Math.abs(spec.focus.z) + hh).toBeLessThanOrEqual(MAP_HALF_SIZE);
  });

  // La correa va desde el origen del pirata, que en una partida es donde aparece: el Capitán, en el arco de guaridas
  // (LAIR_OFFSETS, world.ts: cada 2,5° desde el centro del sector), y la Cañonera, en su anillo (pirateSpot). Los dos, a
  // 0,12 rad o más de los ejes y en puntos navegables para su clase
  const FAN = 0.12;
  const LAIR_STEP = (2.5 * Math.PI) / 180;
  const LAIR_STEPS = Math.floor((Math.PI / 4 - FAN) / LAIR_STEP);
  const polar = (a: number, r: number): Vec2[] => PIRATE_SECTORS.map(({ sx, sz }) => ({ x: Math.cos(a) * r * sx, z: Math.sin(a) * r * sz }));
  const origins: Record<string, () => Vec2[]> = {
    [CAPTAIN_CLASS]: () => Array.from({ length: 2 * LAIR_STEPS + 1 }, (_, i) => polar(Math.PI / 4 + (i - LAIR_STEPS) * LAIR_STEP, CAPTAIN_LAIR_RADIUS)).flat(),
    [GUNBOAT_CLASS]: () => {
      const out: Vec2[] = [];
      for (let a = FAN; a <= Math.PI / 2 - FAN; a += Math.PI / 360) for (let r = GUNBOAT_RING.min; r <= GUNBOAT_RING.max; r += 5) out.push(...polar(a, r));
      return out;
    }
  };
  test.each(HERO_VIEWS)('AC-305 (b): en la portada de %s, el pirata está dentro de su correa', (_, w, h) => {
    const pirate = heroShot(w, h).ships.find((s) => s.kind === 'pirate')!;
    const nav = navigatorOf(createWorld({ seed: 1, spawnNpcs: false, map: GAME_MAP }));
    const home = origins[pirate.classId]().filter((p) => nav.navigable(p, navClearance(pirate.classId)));
    expect(Math.min(...home.map((p) => distance(p, pirate)))).toBeLessThan(HOSTILE_AI[pirate.classId].leash);
  });
});
