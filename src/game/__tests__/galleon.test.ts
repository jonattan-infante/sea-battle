// Galeón del tesoro (1.6; GDD §9): aparición, ruta y huida (AC-166 a–d y g), respuesta al fuego (AC-167), recompensa
// (AC-168 a) y azar propio (AC-306 a y b). El aviso a todos y la marca van con sockets (server/__tests__/galleon.test.ts), la
// curva de AC-60 en ac60-pinned-curve.test.ts y los duelos en galleon-duels.test.ts. Los números van escritos a mano, del GDD
import {
  AGGRESSOR_WINDOW,
  CAPTAIN_CLASS,
  GALLEON_CLASS,
  GALLEON_PERIOD,
  GALLEON_ROUTE,
  MAP_1_0,
  MAP_1_1,
  MapDef,
  PORT_POSITION,
  SHIP_CLASSES,
  SINKING_TIME,
  TICK_RATE,
  navClearance
} from '../constants';
import { GameEvent, Ship, World } from '../types';
import { angleDelta, distance, forward, headingTo } from '../vec';
import { attack, createWorld, maxSpeedOf, navigatorOf, npcClasses, shipOfPlayer, spawnGalleon, step } from '../world';
import { hullTouchesIsland } from './ac20-routes';
import { DT, galleonWorld, onlyShip, placeGalleon, placePlayer, run } from './helpers';

const galleons = (world: World) => [...world.ships.values()].filter((s) => s.classId === GALLEON_CLASS);
const ofType = <T extends GameEvent['type']>(events: GameEvent[], type: T) => events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
const POINTS = Array.from({ length: 8 }, (_, k) => {
  const f = forward(((22.5 + 45 * k) * Math.PI) / 180);
  return { x: f.x * 250, z: f.z * 250 };
});
const pointOf = (p: { x: number; z: number }) => POINTS.findIndex((q) => distance(p, q) < 1e-6);

// Un jugador que no se hunde y cuyas andanadas siempre aciertan: solo hace daño cuando el test se lo pide
function hit(world: World, playerId: string, target: Ship): GameEvent[] {
  const ship = shipOfPlayer(world, playerId)!;
  ship.accuracyOverride = 1;
  ship.reload = 0;
  expect(attack(world, playerId, target.id).ok).toBe(true);
  const events: GameEvent[] = [];
  for (let i = 0; i < 2 * TICK_RATE; i++) {
    const tick = run(world, DT);
    events.push(...tick);
    if (tick.some((e) => e.type === 'volley' && e.shipId === ship.id)) ship.attackTargetId = null; // una sola andanada
    if (ofType(tick, 'impact').some((e) => e.byShipId === ship.id)) return events;
  }
  throw new Error(`${playerId} no le dio al Galeón`);
}

// El jugador, clavado junto al Galeón: a `d` m por el lado de fuera de su ruta, en cada tick
function shadow(ship: Ship, galleon: Ship, d: number, side = 1): void {
  const out = forward(headingTo(PORT_POSITION, galleon.pos));
  ship.pos = { x: galleon.pos.x + out.x * d * side, z: galleon.pos.z + out.z * d * side };
  ship.destination = null;
  ship.path = [];
  ship.speed = 0;
}

describe('AC-166 — El Galeón aparece y escapa', () => {
  test('(a) aparece 1 a los 600 s del arranque, y otro a los 600 s de que el anterior escape o se hunda; nunca hay 2', () => {
    expect(GALLEON_PERIOD).toBe(600);
    const world = createWorld({ seed: 5, spawnNpcs: false, map: MAP_1_1, galleon: GALLEON_PERIOD });
    const at: { spawn: number[]; end: number[] } = { spawn: [], end: [] };
    let most = 0;
    const tick = () => {
      if (world.time > 3000) throw new Error(`el Galeón no sale o no acaba: ${JSON.stringify(at)}`);
      step(world, DT);
      for (const e of world.events.splice(0)) {
        if (e.type === 'galleon') at.spawn.push(world.tick);
        if (e.type === 'galleonGone' || e.type === 'galleonDown') at.end.push(world.tick);
      }
      most = Math.max(most, galleons(world).length);
    };
    while (at.end.length < 1) tick(); // el primero escapa
    while (at.spawn.length < 2) tick();
    const second = galleons(world)[0];
    placePlayer(world, 'a', second.pos.x + 30, second.pos.z);
    second.hp = 1;
    shipOfPlayer(world, 'a')!.accuracyOverride = 1;
    attack(world, 'a', second.id);
    while (at.end.length < 2) tick(); // el segundo se hunde
    shipOfPlayer(world, 'a')!.pos = { x: 0, z: 0 };
    while (at.spawn.length < 3) tick();
    console.log(`AC-166 (a): aparece en los ticks ${at.spawn.join(', ')} y acaba en ${at.end.join(', ')} (${TICK_RATE} ticks/s)`);
    expect(at.spawn[0]).toBe(600 * TICK_RATE);
    expect(at.spawn[1] - at.end[0]).toBe(600 * TICK_RATE);
    expect(at.spawn[2] - at.end[1]).toBe(600 * TICK_RATE);
    expect(most).toBe(1);
  });

  test('(a) con una espera más corta que su hundimiento tampoco hay 2: el siguiente espera a que el primero salga del mundo', () => {
    const world = galleonWorld(3, 1);
    run(world, 1);
    const first = galleons(world)[0];
    placePlayer(world, 'a', first.pos.x + 30, first.pos.z);
    first.hp = 1;
    hit(world, 'a', first);
    expect(first.state).toBe('sinking');
    run(world, SINKING_TIME + 1, (w) => expect(galleons(w).length).toBeLessThanOrEqual(1));
    expect(galleons(world)).toHaveLength(1);
    expect(galleons(world)[0].id).not.toBe(first.id);
    expect(spawnGalleon(world)).toBeNull(); // tampoco a mano
  });

  test.each([MAP_1_0, MAP_1_1])('(b) los 8 puntos, a 250 m y a 22,5° + 45° × k, son navegables con su margen de 20 m en el mapa $id', (map: MapDef) => {
    expect(GALLEON_ROUTE).toHaveLength(8);
    GALLEON_ROUTE.forEach((p, k) => expect(distance(p, POINTS[k])).toBeLessThan(1e-6));
    expect(navClearance(GALLEON_CLASS)).toBe(20);
    const nav = navigatorOf(createWorld({ spawnNpcs: false, map }));
    expect(GALLEON_ROUTE.filter((p) => !nav.navigable(p, 20))).toEqual([]);
  });

  test('(b) sale en el punto que tiene más lejos a su jugador más cercano', () => {
    const world = galleonWorld(9, 1);
    placePlayer(world, 'a', POINTS[0].x, POINTS[0].z);
    placePlayer(world, 'b', POINTS[2].x, POINTS[2].z);
    placePlayer(world, 'c', 1.2 * POINTS[6].x, 1.2 * POINTS[6].z);
    const near = POINTS.map((p) => Math.min(...[...world.ships.values()].map((s) => distance(s.pos, p))));
    const best = near.indexOf(Math.max(...near));
    const events = run(world, 1);
    expect(galleons(world)).toHaveLength(1);
    const g = galleons(world)[0];
    console.log(`AC-166 (b): distancia al jugador más cercano, por punto: ${near.map((d) => d.toFixed(0)).join(', ')} m → punto ${pointOf(g.pos)}`);
    expect(pointOf(g.pos)).toBe(best);
    expect(near[best]).toBeGreaterThanOrEqual(150);
    expect(ofType(events, 'galleon')).toEqual([{ type: 'galleon', shipId: g.id, sector: expect.stringMatching(/^(NE|NO|SO|SE)$/), pos: GALLEON_ROUTE[best] }]);
  });

  test('(b) sin jugadores y en un empate, al azar: con 60 semillas salen los 8 puntos, y en el empate, solo los empatados', () => {
    const free = new Set<number>();
    const tied = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const w = galleonWorld(seed, 1);
      run(w, 1);
      free.add(pointOf(galleons(w)[0].pos));
      // Un jugador en el eje +X empata los 2 puntos de enfrente, los que tiene más lejos
      const t = galleonWorld(seed, 1);
      placePlayer(t, 'a', 200, 0);
      run(t, 1);
      tied.add(pointOf(galleons(t)[0].pos));
    }
    expect([...free].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const far = POINTS.map((p, k) => ({ k, d: distance(p, { x: 200, z: 0 }) })).sort((a, b) => b.d - a.d);
    expect([...tied].sort()).toEqual([far[0].k, far[1].k].sort());
  });

  test('(b) si ningún punto está a ≥ 150 m de todos los jugadores, espera; en el tick siguiente a que uno quede libre, sale ahí', () => {
    const world = galleonWorld(4, 1);
    POINTS.forEach((p, k) => placePlayer(world, `p${k}`, p.x, p.z));
    run(world, 5);
    expect(galleons(world)).toHaveLength(0);
    shipOfPlayer(world, 'p5')!.pos = { x: 0, z: 0 };
    run(world, DT);
    expect(pointOf(galleons(world)[0].pos)).toBe(5);
  });

  test('(c) sin que nadie lo ataque recorre los 8 puntos, siempre en el mismo sentido, y vuelve al primero en 290–360 s en el mapa 1.1; el casco no toca ninguna isla', () => {
    const laps: Record<string, number[]> = {};
    for (const map of [MAP_1_1, MAP_1_0]) {
      laps[map.id] = GALLEON_ROUTE.map((start, first) => {
        const world = galleonWorld(1, Infinity, map);
        const g = spawnGalleon(world, start)!;
        const visited: number[] = [];
        let touched = false;
        let gone = false;
        while (!gone && world.time < 600) {
          const near = POINTS.findIndex((p) => distance(p, g.pos) <= SHIP_CLASSES[GALLEON_CLASS].radius);
          if (near >= 0 && visited[visited.length - 1] !== near) visited.push(near);
          touched ||= hullTouchesIsland(g.pos.x, g.pos.z, g.heading, SHIP_CLASSES[GALLEON_CLASS].length, map.islands);
          expect(g.speed).toBeLessThanOrEqual(5 + 1e-9);
          gone = run(world, DT).some((e) => e.type === 'galleonGone');
        }
        // El punto de salida, los otros 7 en orden y otra vez el primero, donde escapa
        expect({ map: map.id, first, gone, touched, visited }).toEqual({ map: map.id, first, gone: true, touched: false, visited: Array.from({ length: 9 }, (_, i) => (first + i) % 8) });
        expect(distance(g.pos, start)).toBeLessThanOrEqual(SHIP_CLASSES[GALLEON_CLASS].radius);
        return world.time;
      });
    }
    for (const [id, l] of Object.entries(laps)) console.log(`AC-166 (c), mapa ${id}: vuelta de ${l.map((t) => t.toFixed(1)).join(' / ')} s, una por punto de salida`);
    expect(Math.min(...laps['1.1'])).toBeGreaterThanOrEqual(290);
    expect(Math.max(...laps['1.1'])).toBeLessThanOrEqual(360);
  });

  test('(d) al cerrar la vuelta escapa, también en combate: sin oro, XP ni restos, quien lo atacaba deja de atacar y las andanadas en vuelo se pierden', () => {
    const world = galleonWorld(6);
    const g = placeGalleon(world, 0);
    const me = placePlayer(world, 'a', 0, 0);
    shadow(me, g, 50);
    hit(world, 'a', g);
    // A punto de cerrar la vuelta: le quedan 2 m para entrar en el punto de salida
    const back = forward(headingTo(POINTS[0], POINTS[7]));
    g.ai!.routeIndex = 8;
    g.pos = { x: POINTS[0].x + back.x * 11, z: POINTS[0].z + back.z * 11 };
    g.heading = headingTo(g.pos, POINTS[0]);
    g.speed = 5;
    g.destination = { ...POINTS[0] };
    g.path = [{ ...POINTS[0] }];
    g.reload = 0;
    me.reload = 0;
    shadow(me, g, 55);
    attack(world, 'a', g.id);
    const p = world.players.get('a')!;
    const before = { gold: p.gold, xp: p.xp, hp: me.hp };
    const events: GameEvent[] = [];
    let inFlight = { mine: 0, his: 0 };
    while (galleons(world).length > 0 && world.time < 60) {
      inFlight = { mine: world.projectiles.filter((x) => x.targetShipId === g.id).length, his: world.projectiles.filter((x) => x.ownerShipId === g.id).length };
      events.push(...run(world, DT));
    }
    expect(inFlight).toEqual({ mine: 1, his: 1 }); // había una de cada uno en el aire
    expect(ofType(events, 'galleonGone')).toEqual([{ type: 'galleonGone', shipId: g.id }]);
    expect(me.attackTargetId).toBeNull();
    const after = run(world, 3);
    expect([...events, ...after].filter((e) => ['loot', 'xp', 'wreck', 'sunk', 'galleonDown'].includes(e.type))).toEqual([]);
    expect(ofType([...events, ...after], 'impact')).toEqual([]);
    expect({ gold: p.gold, xp: p.xp, hp: me.hp, wrecks: world.wrecks.length }).toEqual({ ...before, wrecks: 0 });
  });

  test('(g) al terminar de hundirse sale del mundo y no cuenta para los 10 hundidos del Capitán', () => {
    const world = createWorld({ seed: 2, spawnNpcs: false, i2: true, galleon: Infinity });
    const g = placeGalleon(world, 3);
    shadow(placePlayer(world, 'a', 0, 0), g, 40);
    world.killsSinceBoss = 9;
    g.hp = 1;
    const down = ofType(hit(world, 'a', g), 'galleonDown');
    expect(down).toEqual([{ type: 'galleonDown', shipId: g.id, names: ['a'], more: 0, pos: expect.anything() }]);
    expect(g.state).toBe('sinking');
    run(world, SINKING_TIME + DT);
    expect(world.ships.has(g.id)).toBe(false);
    expect(world.killsSinceBoss).toBe(9);
    expect([...world.ships.values()].filter((s) => s.classId === CAPTAIN_CLASS)).toEqual([]);
    run(world, 60);
    expect(galleons(world)).toEqual([]); // no reaparece por tiempo como un mercante
  });
});

describe('AC-167 — Solo responde a quien le hace daño', () => {
  const volleysOf = (events: GameEvent[], g: Ship) => ofType(events, 'volley').filter((e) => e.shipId === g.id);

  // Galeón en su ruta y jugadores que no se hunden, cada uno a su distancia
  function scene(players: Record<string, number>, seed = 11) {
    const world = galleonWorld(seed);
    const g = placeGalleon(world, 0);
    g.hp = g.maxHp = 1e9;
    const ships: Record<string, Ship> = {};
    let side = 1;
    for (const [id, d] of Object.entries(players)) {
      ships[id] = placePlayer(world, id, 0, 0);
      ships[id].hp = ships[id].maxHp = 1e9;
      shadow(ships[id], g, d, side);
      side = -side;
    }
    const dist: Record<string, number> = { ...players };
    const follow = () => Object.keys(ships).forEach((id, i) => shadow(ships[id], g, dist[id], i % 2 ? -1 : 1));
    const go = (seconds: number) => {
      const out: GameEvent[] = [];
      for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
        out.push(...run(world, DT));
        follow();
      }
      return out;
    };
    return { world, g, ships, dist, go };
  }

  test('(a) dispara en el tick siguiente al primer daño, 8 balas de 24 al 60 %, y luego cada 5 s', () => {
    expect(SHIP_CLASSES[GALLEON_CLASS].cannon).toEqual({ damage: 24, accuracy: 0.6, range: 60, reload: 5 });
    const { world, g, go } = scene({ a: 50 });
    expect(volleysOf(go(20), g)).toEqual([]); // a 50 m y sin atacarlo, nada
    hit(world, 'a', g); // acaba en el tick del impacto
    const next = run(world, DT);
    expect(volleysOf(next, g)).toEqual([expect.objectContaining({ targetId: shipOfPlayer(world, 'a')!.id, cannons: 8 })]);
    // Mantiene a A como agresor 1 000 s con un arañazo por tick, y mide cadencia, daño por bala y precisión
    const at: number[] = [];
    let hits = 0;
    let balls = 0;
    for (let i = 0; i < 1000 * TICK_RATE; i++) {
      g.damage[0].at = world.time;
      const tick = go(DT);
      for (const v of volleysOf(tick, g)) {
        at.push(world.tick);
        hits += v.hits;
        balls += v.cannons;
      }
      for (const e of ofType(tick, 'impact').filter((x) => x.byShipId === g.id)) expect(e.damage).toBe(24 * e.hits);
    }
    expect(new Set(at.slice(1).map((t, i) => t - at[i]))).toEqual(new Set([5 * TICK_RATE]));
    console.log(`AC-167 (a): ${at.length} andanadas de 8, cada ${5 * TICK_RATE} ticks; aciertan ${((100 * hits) / balls).toFixed(1)} %`);
    expect(hits / balls).toBeGreaterThan(0.56);
    expect(hits / balls).toBeLessThan(0.64);
  });

  // QA178-1: agresor es quien le hizo daño, no quien le disparó
  test('(a) una andanada que falla entera no cuenta como agresión: 8 balas al agua, 0 de respuesta y sigue a 5 m/s', () => {
    const { world, g, ships, go } = scene({ a: 50 });
    onlyShip(world.players.get('a')!, 'frigate', { cannons: 1, hull: 1, sails: 1 });
    ships.a.classId = 'frigate';
    ships.a.accuracyOverride = 0;
    ships.a.attackTargetId = g.id;
    const events = go(30);
    const misses = ofType(events, 'impact').filter((e) => e.byShipId === ships.a.id);
    expect(misses.length).toBeGreaterThan(3);
    for (const e of misses) expect([e.shipId, e.damage, e.hits, e.misses]).toEqual([g.id, 0, 0, 8]);
    expect(volleysOf(events, g)).toEqual([]);
    expect([g.damage, g.speed]).toEqual([[], 5]);
    // Control: con la misma escena, la primera que le da sí tiene respuesta
    ships.a.accuracyOverride = 1;
    expect(volleysOf(go(10), g).length).toBeGreaterThan(0);
  });

  test('(b) elige al que más daño acumula de los que le dieron en los últimos 10 s; si no hay, al más cercano, sin conservar el de antes', () => {
    const { world, g, ships, dist, go } = scene({ a: 30, b: 55 });
    const now = () => world.time;
    const entry = (id: string, amount: number, ago: number) => ({ playerId: id, shipId: ships[id].id, amount, at: now() - ago, firstAt: now() - ago });
    g.damage = [entry('a', 100, 0), entry('b', 300, 0)];
    go(DT);
    expect(g.attackTargetId).toBe(ships.b.id); // el de más daño, aunque está más lejos
    g.damage = [entry('a', 100, 0), entry('b', 300, 11)];
    go(DT);
    expect(g.attackTargetId).toBe(ships.a.id); // B no le dio en los últimos 10 s
    g.damage = [entry('a', 100, 12), entry('b', 300, 9)];
    go(DT);
    expect(g.attackTargetId).toBe(ships.b.id);
    g.damage = [entry('a', 100, 12), entry('b', 300, 12)];
    go(DT);
    expect(g.attackTargetId).toBe(ships.a.id); // ninguno en 10 s: el más cercano, aunque el objetivo era B
    // Solo entre los atacables a ≤ 60 m: B, el de más daño, no cuenta si está lejos o protegido
    g.damage = [entry('a', 100, 0), entry('b', 300, 0)];
    dist.b = 61;
    go(2 * DT);
    expect(g.attackTargetId).toBe(ships.a.id);
    dist.b = 55;
    ships.b.protectedUntil = world.time + 100;
    go(2 * DT);
    expect(g.attackTargetId).toBe(ships.a.id);
  });

  test('(c) no dispara a un agresor a > 60 m, con protección o protegido por la zona, ni a nadie pasados 15 s de su último daño', () => {
    expect(AGGRESSOR_WINDOW).toBe(15);
    const far = scene({ a: 50 });
    hit(far.world, 'a', far.g);
    far.dist.a = 61;
    far.go(DT);
    expect(volleysOf(far.go(10), far.g)).toEqual([]);
    far.dist.a = 59;
    expect(volleysOf(far.go(1), far.g)).toHaveLength(1);

    const shielded = scene({ a: 50 });
    hit(shielded.world, 'a', shielded.g);
    shielded.ships.a.protectedUntil = shielded.world.time + 100;
    expect(volleysOf(shielded.go(10), shielded.g)).toEqual([]);

    // Dentro de la zona: el Galeón, a mano, a 40 m de un jugador en el puerto. Sin la marca de bajo fuego, la zona lo protege
    const zone = scene({ a: 50 });
    hit(zone.world, 'a', zone.g);
    zone.g.pos = { x: 100, z: 0 };
    zone.g.path = [];
    zone.ships.a.pos = { x: 60, z: 0 };
    zone.ships.a.underFireUntil = -Infinity;
    expect(volleysOf(run(zone.world, 0.5), zone.g)).toEqual([]);
    zone.ships.a.underFireUntil = zone.world.time + 10; // bajo fuego en la zona sí es atacable (E20)
    expect(volleysOf(run(zone.world, 0.5), zone.g)).toHaveLength(1);

    const late = scene({ a: 50 });
    hit(late.world, 'a', late.g);
    const t0 = late.world.time;
    const shots = volleysOf(late.go(60), late.g);
    expect(shots).toHaveLength(3); // al tick siguiente, a los 5 s y a los 10 s; a los 15 s y un tick ya no es agresor
    expect(late.world.time - t0).toBeGreaterThan(59);
    expect(late.g.attackTargetId).toBeNull();
  });

  test('(d) con algún agresor, aunque esté lejos, va a 7 m/s, y sin ninguno, a 5; ni persigue ni huye: sigue su ruta', () => {
    const track = (attacked: boolean) => {
      const { world, g, ships, dist, go } = scene({ a: 50 });
      const path: { x: number; z: number; s: number; i: number }[] = [];
      if (attacked) hit(world, 'a', g);
      dist.a = 200; // lejos: fuera de su alcance, pero sigue siendo agresor
      for (let i = 0; i < 100 * TICK_RATE; i++) {
        if (attacked) g.damage[0].at = world.time;
        go(DT);
        path.push({ x: g.pos.x, z: g.pos.z, s: g.speed, i: g.ai!.routeIndex });
      }
      return { path, g, world, go, ships };
    };
    const calm = track(false);
    const angry = track(true);
    const cruise = (p: { s: number }[]) => p.slice(5 * TICK_RATE).map((x) => x.s);
    expect(Math.max(...cruise(calm.path))).toBeCloseTo(5, 6);
    expect(Math.max(...cruise(angry.path))).toBeCloseTo(7, 6);
    // La misma línea: cada posición del atacado está a ≤ 3 m de la del que navega tranquilo, en el tramo que hacen los dos
    const last = calm.path[calm.path.length - 1];
    const shared = angry.path.filter((p) => p.i < last.i);
    const off = Math.max(...shared.map((p) => Math.min(...calm.path.map((q) => Math.hypot(p.x - q.x, p.z - q.z)))));
    console.log(`AC-167 (d): el Galeón atacado se aparta como mucho ${off.toFixed(2)} m de la línea del que navega tranquilo (${shared.length} ticks)`);
    expect(shared.length).toBeGreaterThan(20 * TICK_RATE);
    expect(off).toBeLessThanOrEqual(3);
    // A los 15 s del último daño vuelve a 5 m/s
    angry.go(AGGRESSOR_WINDOW + 2);
    expect(angry.g.speed).toBeCloseTo(5, 6);
    expect(maxSpeedOf(angry.world, angry.g)).toBe(7);
  });

  test('(e) su andanada pone bajo fuego al blanco; pasar a su lado sin atacarlo, no', () => {
    const { world, g, ships, go } = scene({ a: 50, b: 50 });
    go(5);
    expect([ships.a.underFireUntil, ships.b.underFireUntil]).toEqual([-Infinity, -Infinity]);
    hit(world, 'a', g);
    ships.a.underFireUntil = -Infinity; // la de su propio disparo, fuera: queda solo la que ponga el Galeón
    const events = go(1);
    expect(volleysOf(events, g).map((v) => v.targetId)).toEqual([ships.a.id]);
    expect(ships.a.underFireUntil).toBeGreaterThan(world.time);
    expect(ships.b.underFireUntil).toBe(-Infinity);
  });

  test('(f) 600 s con unos que lo atacan y otros que solo pasan a ≤ 60 m: 0 disparos a quien no era agresor', () => {
    const { world, g, ships, go } = scene({ a: 55, b: 20, c: 58, d: 10 }, 21);
    g.ai!.routeIndex = 1;
    const id = (s: Ship) => Object.keys(ships).find((k) => ships[k].id === s.id)!;
    const lastHit: Record<string, number> = {};
    const shots: { to: string; aggressor: boolean }[] = [];
    for (let i = 0; i < 600 * TICK_RATE; i++) {
      // A lo ataca a rachas de 20 s cada 60 y C, un disparo suelto cada 90 s; B y D solo lo acompañan, más cerca que nadie
      const t = i / TICK_RATE;
      if (t % 60 < 20) ships.a.attackTargetId = g.id;
      else ships.a.attackTargetId = null;
      if (i % (90 * TICK_RATE) === 0) ships.c.attackTargetId = g.id;
      if (g.ai!.routeIndex > 7) g.ai!.routeIndex = 1; // otra vuelta: este test dura más que una
      for (const e of go(DT)) {
        if (e.type === 'impact' && e.shipId === g.id && e.damage > 0) lastHit[id(world.ships.get(e.byShipId)!)] = world.time;
        if (e.type !== 'volley') continue;
        if (e.shipId === ships.c.id) ships.c.attackTargetId = null;
        if (e.shipId === g.id) {
          const to = id(world.ships.get(e.targetId)!);
          shots.push({ to, aggressor: world.time - (lastHit[to] ?? -Infinity) <= 15 + DT });
        }
      }
    }
    const count = (k: string) => shots.filter((s) => s.to === k).length;
    console.log(`AC-167 (f): ${shots.length} andanadas del Galeón en 600 s: a A ${count('a')}, a C ${count('c')}, a B ${count('b')} y a D ${count('d')}`);
    expect(shots.filter((s) => !s.aggressor)).toEqual([]);
    expect([count('b'), count('d')]).toEqual([0, 0]);
    expect(count('a')).toBeGreaterThan(20);
    expect(count('c')).toBeGreaterThan(5);
  });
});

describe('AC-168 (a) — Recompensa', () => {
  test('dañado al 70 % por A y al 30 % por B, cobran 420 y 180 de oro y 112 y 48 de XP, y quedan restos de 150', () => {
    const world = galleonWorld(8);
    const g = placeGalleon(world, 5);
    const a = placePlayer(world, 'a', 0, 0);
    const b = placePlayer(world, 'b', 0, 0);
    shadow(a, g, 40);
    shadow(b, g, 40, -1);
    const gold = [world.players.get('a')!.gold, world.players.get('b')!.gold];
    // A ya le hizo 1 680 menos los 120 de su última andanada (4 balas de 30); B, 720
    g.damage = [
      { playerId: 'a', shipId: a.id, amount: 1680 - 120, at: world.time, firstAt: world.time },
      { playerId: 'b', shipId: b.id, amount: 720, at: world.time, firstAt: world.time }
    ];
    g.hp = 120;
    expect(g.maxHp).toBe(2400);
    const events = hit(world, 'a', g);
    const paid = (type: 'loot' | 'xp', id: string) => events.filter((e) => e.type === type && e.playerId === id && e.source === 'kill').map((e) => (e.type === 'loot' ? e.gold : e.type === 'xp' ? e.xp : 0));
    expect({ a: [paid('loot', 'a'), paid('xp', 'a')], b: [paid('loot', 'b'), paid('xp', 'b')] }).toEqual({ a: [[420], [112]], b: [[180], [48]] });
    expect([world.players.get('a')!.gold - gold[0], world.players.get('b')!.gold - gold[1]]).toEqual([420, 180]);
    expect(world.wrecks.map((w) => w.gold)).toEqual([150]);
    expect(ofType(events, 'galleonDown')).toEqual([expect.objectContaining({ names: ['a', 'b'], more: 0 })]);
  });
});

describe('AC-306 — Azar propio, y apagado por defecto en createWorld', () => {
  test('(b) sin la opción no hay Galeón: ni sale solo, ni a mano, ni está en npcClasses', () => {
    const world = createWorld({ seed: 1, spawnNpcs: false });
    expect(world.galleon).toBeNull();
    expect(spawnGalleon(world, GALLEON_ROUTE[0])).toBeNull();
    run(world, 700);
    expect(galleons(world)).toEqual([]);
    expect(npcClasses(world)).not.toContain(GALLEON_CLASS);
    expect(npcClasses(galleonWorld(1))).toContain(GALLEON_CLASS);
  });

  test('(a) ni aparecer ni disparar gastan el azar del mundo, y la misma semilla da el mismo Galeón', () => {
    const play = (seed: number) => {
      const world = galleonWorld(seed, 1);
      let used = 0;
      const rng = world.rng;
      world.rng = () => (used++, rng());
      run(world, 1); // aparece, sin jugadores: sortea entre los 8 puntos
      const g = galleons(world)[0];
      const point = pointOf(g.pos);
      const a = placePlayer(world, 'a', 0, 0);
      a.hp = a.maxHp = 1e9;
      shadow(a, g, 40);
      used = 0; // colocar al jugador sí usa el del mundo
      g.damage = [{ playerId: 'a', shipId: a.id, amount: 1, at: world.time, firstAt: world.time }];
      const hits: number[] = [];
      for (let i = 0; i < 60 * TICK_RATE; i++) {
        g.damage[0].at = world.time;
        for (const e of run(world, DT)) if (e.type === 'volley') hits.push(e.hits);
        shadow(a, g, 40);
      }
      return { point, hits: hits.join(''), used };
    };
    const [one, again, other] = [play(1), play(1), play(2)];
    expect(one.used).toBe(0);
    expect(one.hits.length).toBeGreaterThanOrEqual(12);
    expect(again).toEqual(one);
    expect(other.hits).not.toBe(one.hits);
  });
});

test('el Galeón gira y acelera como pide GDD §9: 40 °/s, 2 y 3,5 m/s², 36 m de eslora y 10 m de radio', () => {
  const g = SHIP_CLASSES[GALLEON_CLASS];
  expect([g.label, g.kind, g.length, g.radius, g.maxHp, g.patrolSpeed, g.maxSpeed, g.accel, g.brake, g.cannonsPerSide, g.reward, g.wreck]).toEqual(['Galeón del tesoro', 'merchant', 36, 10, 2400, 5, 7, 2, 3.5, 8, 600, 150]);
  expect(Math.abs(angleDelta(g.turnRate, (40 * Math.PI) / 180))).toBeLessThan(1e-9);
});
