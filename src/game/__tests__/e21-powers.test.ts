// E21 — Poderes (GDD §7b, «Reglas»; BACKLOG H-2102): Viento a favor y Pólvora fina, 15 s, enfriamiento de 45 s, los 2 a la
// vez, y lo que pasa al hundirse, al cambiar de barco, al desconectarse, bajo fuego y en la zona segura. Los pertrechos se
// dan con el escenario de prueba, sin pasar por la tienda (BACKLOG, «Escenarios de los unitarios»)
import { DISCONNECT_GRACE, GAME_MAP, ISLAND_SHAPES_1_1, MAP_1_1, PlayerShipClass, POWER_COOLDOWN, POWER_DURATION, SHIP_CLASSES, TICK_RATE, UNDER_FIRE_WINDOW } from '../constants';
import { segmentPointDistance } from '../nav';
import { GameEvent, Player, Ship, Upgrades, World } from '../types';
import {
  attack,
  buy,
  createWorld,
  disconnectPlayer,
  drainEvents,
  isPowerActive,
  isUnderFire,
  maxHpFor,
  maxSpeedOf,
  moveTo,
  PORT_UNDER_FIRE_TEXT,
  respawn,
  selectAmmo,
  selectShip,
  shipSnapshot,
  step,
  usePower
} from '../world';
import { angleDelta, distance } from '../vec';
import { noChargesText, NOT_AFLOAT_TEXT, powerCooldownText, refusalOf } from '../pertrechos-texts';
import { soloSinkCost } from '../stats';
import { DT, dummy, emptyWorld, placePirate, placePlayer, run, runUntil } from './helpers'; import { ac20Route, hullTouchesIsland } from './ac20-routes';

const N1: Upgrades = { cannons: 1, hull: 1, sails: 1 };
const lv = (cannons: number, hull: number, sails: number): Upgrades => ({ cannons, hull, sails });

// Un jugador que navega `classId` con estos niveles y estas cargas
function equip(world: World, id: string, x: number, z: number, classId: PlayerShipClass, levels: Upgrades, stock: Partial<Player['stock']> = {}): { ship: Ship; player: Player } {
  const ship = placePlayer(world, id, x, z, 0);
  const player = world.players.get(id)!;
  player.ships = { [classId]: { ...levels } };
  player.activeShip = classId;
  player.stock = { ...player.stock, ...stock } as Player['stock'];
  ship.classId = classId;
  ship.maxHp = maxHpFor(classId, player);
  ship.hp = ship.maxHp;
  return { ship, player };
}

const volleys = (events: GameEvent[], shipId: string) => events.filter((e): e is Extract<GameEvent, { type: 'volley' }> => e.type === 'volley' && e.shipId === shipId);
// Los eventos de cada tick con el world.time en que salieron
function timed(world: World, seconds: number): { t: number; e: GameEvent }[] {
  const out: { t: number; e: GameEvent }[] = [];
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    step(world, DT);
    for (const e of drainEvents(world)) out.push({ t: world.time, e });
  }
  return out;
}
const impacts = (events: GameEvent[], byShipId: string) => events.filter((e): e is Extract<GameEvent, { type: 'impact' }> => e.type === 'impact' && e.byShipId === byShipId);

describe('AC-263 — Viento a favor', () => {
  // Fragata con Velas N3 (12 m/s) en línea recta hacia el este, en mar abierto (z = −420: a 85 m del borde de I3)
  function cruising() {
    const world = emptyWorld(7);
    const { ship, player } = equip(world, 'a', -400, -420, 'frigate', lv(1, 1, 3), { wind: 1 });
    ship.heading = Math.PI / 2;
    moveTo(world, 'a', { x: 450, z: -420 });
    ship.speed = 12;
    run(world, 1); // ya a 12 m/s, estable
    return { world, ship, player };
  }

  test('(a) la carga baja a 0 en ese tick y la máxima pasa a 15,0 m/s; llega a 15,0 ± 0,05 acelerando a 2,5 m/s² y se mantiene hasta el último tick con world.time < t0 + 15; desde el primero con world.time ≥ t0 + 15, vuelve a 12 y frena hasta ella', () => {
    const { world, ship, player } = cruising();
    expect(ship.speed).toBeCloseTo(12, 9);
    expect(maxSpeedOf(world, ship)).toBeCloseTo(12, 9);
    const t0 = world.time;
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: true });
    expect(player.stock.wind).toBe(0);
    expect(maxSpeedOf(world, ship)).toBeCloseTo(15, 9);
    const trace: { t: number; v: number; max: number }[] = [];
    run(world, 20, (w) => trace.push({ t: w.time - t0, v: ship.speed, max: maxSpeedOf(w, ship) }));
    const inside = trace.filter((p) => p.t < POWER_DURATION - 1e-6);
    const outside = trace.filter((p) => p.t >= POWER_DURATION - 1e-6);
    expect(inside).toHaveLength(299); // los ticks de t0 + 0,05 a t0 + 14,95
    expect(inside.every((p) => Math.abs(p.max - 15) < 1e-9)).toBe(true);
    expect(outside.every((p) => Math.abs(p.max - 12) < 1e-9)).toBe(true);
    // Acelera a 2,5 m/s² (0,125 por tick) y llega a 15 en 24 ticks (1,2 s)
    const rises = inside.slice(0, 30).map((p, i) => p.v - (i === 0 ? 12 : inside[i - 1].v));
    expect(rises.slice(0, 24).every((d) => Math.abs(d - 2.5 * DT) < 1e-9)).toBe(true);
    const reached = inside.findIndex((p) => Math.abs(p.v - 15) <= 0.05);
    console.log(`AC-263 (a): 15,0 ± 0,05 m/s en el tick ${reached + 1} (${inside[reached].t.toFixed(2)} s); última velocidad dentro ${inside[inside.length - 1].v.toFixed(3)} m/s; primera fuera ${outside[0].v.toFixed(3)} m/s a t0 + ${outside[0].t.toFixed(2)} s`);
    expect(reached).toBe(23);
    expect(inside.slice(reached).every((p) => Math.abs(p.v - 15) <= 0.05)).toBe(true);
    // Frena a 4 m/s² (0,2 por tick) hasta 12, y se queda en 12
    const falls = outside.slice(0, 15).map((p, i) => (i === 0 ? inside[inside.length - 1].v : outside[i - 1].v) - p.v);
    expect(falls.every((d) => Math.abs(d - 4 * DT) < 1e-9)).toBe(true);
    expect(Math.abs(outside[outside.length - 1].v - 12)).toBeLessThan(1e-9);
  });

  test('(b) la velocidad de giro, la aceleración y el frenado son los mismos que sin el poder', () => {
    // Un giro de 180° desde parado: el rumbo cambia a lo sumo turnRate·dt por tick y la velocidad sube a accel·dt
    const measure = (wind: boolean) => {
      const world = emptyWorld(7);
      const { ship } = equip(world, 'a', 0, -420, 'frigate', lv(1, 1, 3), { wind: 1 });
      ship.heading = Math.PI / 2;
      if (wind) expect(usePower(world, 'a', 'wind')).toEqual({ ok: true });
      moveTo(world, 'a', { x: -300, z: -420 });
      const turns: number[] = [];
      const speeds: number[] = [];
      let h = ship.heading;
      run(world, 4, () => {
        turns.push(Math.abs(angleDelta(h, ship.heading)));
        h = ship.heading;
        speeds.push(ship.speed);
      });
      return { turns, speeds };
    };
    const without = measure(false);
    const withWind = measure(true);
    const turnStep = SHIP_CLASSES.frigate.turnRate * DT;
    expect(Math.max(...withWind.turns)).toBeCloseTo(turnStep, 9);
    expect(withWind.turns).toEqual(without.turns); // mismo giro tick a tick mientras va por debajo de 12 m/s
    expect(withWind.speeds).toEqual(without.speeds);
    // Frenado: tras el Viento, de 15 a 12 a 4 m/s² (lo mide (a)); y una parada desde 15 frena a 4 m/s²
    const world = emptyWorld(7);
    const { ship } = equip(world, 'a', -400, -420, 'frigate', lv(1, 1, 3), { wind: 1 });
    ship.heading = Math.PI / 2;
    usePower(world, 'a', 'wind');
    moveTo(world, 'a', { x: 450, z: -420 });
    ship.speed = 15;
    run(world, 0.5);
    moveTo(world, 'a', { x: ship.pos.x + 0.5, z: -420 }); // destino a 0,5 m: frena a fondo
    const v0 = ship.speed;
    run(world, DT);
    expect(v0 - ship.speed).toBeCloseTo(SHIP_CLASSES.frigate.brake * DT, 9);
  });
});

describe('AC-264 — Pólvora fina', () => {
  // Fragata atacando a un blanco anclado a 50 m, con precisión 1 y la recarga lista
  function firing(cannons: number) {
    const world = emptyWorld(11);
    const { ship, player } = equip(world, 'a', 0, -400, 'frigate', lv(cannons, 1, 1), { powder: 1 });
    ship.accuracyOverride = 1;
    const target = dummy(world, 50, -400);
    expect(attack(world, 'a', target.id)).toEqual({ ok: true });
    return { world, ship, player, target };
  }

  test('con Cañones N3: las andanadas lanzadas con world.time < t0 + 15 (t0, +3, +6, +9 y +12 s) llevan 60 por bala (480) y pf; la de t0 + 15 y las siguientes, 48 (384) y sin pf', () => {
    const { world, ship } = firing(3);
    const t0 = world.time;
    expect(usePower(world, 'a', 'powder')).toEqual({ ok: true });
    const events = run(world, 19);
    const vs = volleys(events, ship.id);
    const hits = impacts(events, ship.id);
    console.log(`AC-264 N3: andanadas a t0 + ${vs.map((v, i) => `${(i * 3 + DT).toFixed(2)}`).join(', ')} s; daños ${hits.map((i) => i.damage).join(', ')}; pf ${vs.map((v) => (v.pf ? 1 : 0)).join('')}`);
    expect(vs.map((v) => v.pf ?? false)).toEqual([true, true, true, true, true, false, false]);
    expect(hits.map((i) => i.damage)).toEqual([480, 480, 480, 480, 480, 384, 384]);
    expect(isPowerActive(world, world.players.get('a')!, 'powder')).toBe(false);
    expect(world.time - t0).toBeGreaterThan(POWER_DURATION);
  });

  test.each([
    [1, 38, 30],
    [2, 48, 38]
  ])('con Cañones N%i: %i por bala con la Pólvora y %i sin ella', (cannons, powered, plain) => {
    const { world, ship } = firing(cannons);
    usePower(world, 'a', 'powder');
    const events = run(world, 20);
    const dmg = impacts(events, ship.id).map((i) => i.damage / 8);
    const pf = volleys(events, ship.id).map((v) => v.pf ?? false);
    expect(dmg.filter((_, i) => pf[i])).toEqual(dmg.filter((_, i) => pf[i]).map(() => powered));
    expect(dmg.filter((_, i) => !pf[i])).toEqual(dmg.filter((_, i) => !pf[i]).map(() => plain));
    expect(pf.filter(Boolean)).toHaveLength(cannons === 1 ? 4 : 5); // 4 andanadas en 15 s con N1 (recarga 4 s), 5 con N2
  });

  test('una andanada lanzada en el último tick de la Pólvora que impacta después de t0 + 15 hace 480: cuenta el lanzamiento', () => {
    const world = emptyWorld(11);
    const { ship } = equip(world, 'a', 0, -400, 'frigate', lv(3, 1, 1), { powder: 1 });
    ship.accuracyOverride = 1;
    const target = dummy(world, 80, -400); // 0,67 s de vuelo
    attack(world, 'a', target.id);
    ship.reload = 14.94; // sale en el tick de t0 + 14,95
    const t0 = world.time;
    usePower(world, 'a', 'powder');
    const events = timed(world, 16);
    const vAt = events.find(({ e }) => e.type === 'volley')!;
    const hAt = events.find(({ e }) => e.type === 'impact')!;
    const v = { at: vAt.t - t0, pf: (vAt.e as Extract<GameEvent, { type: 'volley' }>).pf };
    const hit = { at: hAt.t - t0, damage: (hAt.e as Extract<GameEvent, { type: 'impact' }>).damage };
    console.log(`AC-264: lanzada a t0 + ${v.at.toFixed(2)} s con pf=${v.pf}; impacto a t0 + ${hit.at.toFixed(2)} s con ${hit.damage}`);
    expect(v.at).toBeLessThan(POWER_DURATION);
    expect(v.pf).toBe(true);
    expect(hit.at).toBeGreaterThan(POWER_DURATION);
    expect(hit.damage).toBe(480);
  });
});

describe('AC-265 — Enfriamiento, combinar y rechazos', () => {
  function stocked() {
    const world = emptyWorld(3);
    const { ship, player } = equip(world, 'a', 0, -400, 'frigate', N1, { wind: 5, powder: 5 });
    return { world, ship, player };
  }

  test('(a) wind en t0 se acepta; en t0 + 10 (activo) y en t0 + 44 (en enfriamiento) se rechaza sin gastar carga ni alargar el efecto, con su motivo; en t0 + 45 se acepta', () => {
    const { world, player } = stocked();
    const t0 = world.time;
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: true });
    expect(player.stock.wind).toBe(4);
    const snapshot = () => ({ stock: player.stock.wind, end: player.powerEnd.wind, cd: player.cooldownEnd.wind });
    const after = snapshot();
    expect(after).toEqual({ stock: 4, end: t0 + POWER_DURATION, cd: t0 + POWER_COOLDOWN });
    run(world, 10);
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: false, reason: 'Viento a favor ya está activo' });
    expect(snapshot()).toEqual(after);
    // D146: el motivo lleva los segundos que faltan con la regla de PT-3, ceil(fin − world.time) y nunca 0: 30 justo al acabar
    // el efecto, 15 a mitad del enfriamiento y 1 en su último tick
    run(world, 5.05);
    expect(world.time - t0).toBeCloseTo(15.05, 6);
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: false, reason: 'Viento a favor: listo en 30 s' });
    run(world, 14.5);
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: false, reason: powerCooldownText('wind', 16) }); // t0 + 29,55
    run(world, 14.45);
    expect(world.time - t0).toBeCloseTo(44, 6);
    // En t0 + 44 faltan 1 s justos: según el redondeo del reloj, ceil da 1 o 2
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: false, reason: expect.stringMatching(/^Viento a favor: listo en [12] s$/) });
    expect(snapshot()).toEqual(after);
    run(world, 0.95);
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: false, reason: 'Viento a favor: listo en 1 s' }); // t0 + 44,95
    run(world, DT);
    expect(world.time - t0).toBeCloseTo(45, 6);
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: true });
    expect(player.stock.wind).toBe(3);
  });

  test('(b) powder en t0 + 5 con wind activo se acepta, y los 2 valen a la vez hasta su fin, cada uno con su enfriamiento', () => {
    const { world, player } = stocked();
    const t0 = world.time;
    usePower(world, 'a', 'wind');
    run(world, 5);
    expect(usePower(world, 'a', 'powder')).toEqual({ ok: true });
    expect(player.powerEnd).toEqual({ wind: t0 + 15, powder: expect.closeTo(t0 + 20, 6) });
    expect(player.cooldownEnd).toEqual({ wind: t0 + 45, powder: expect.closeTo(t0 + 50, 6) });
    const both: [number, boolean, boolean][] = [];
    run(world, 20, (w) => both.push([w.time - t0, isPowerActive(w, player, 'wind'), isPowerActive(w, player, 'powder')]));
    const at = (t: number) => both.find(([x]) => Math.abs(x - t) < 1e-6)!.slice(1);
    expect(at(5.05)).toEqual([true, true]);
    expect(at(14.95)).toEqual([true, true]);
    expect(at(15)).toEqual([false, true]);
    expect(at(19.95)).toEqual([false, true]);
    expect(at(20)).toEqual([false, false]);
  });

  test('(c) con 0 cargas, hundido o hundiéndose, se rechaza sin cambios', () => {
    const { world, ship, player } = stocked();
    player.stock.wind = 0;
    const before = JSON.stringify({ stock: player.stock, end: player.powerEnd, cd: player.cooldownEnd });
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: false, reason: noChargesText('wind') });
    ship.state = 'sinking';
    expect(usePower(world, 'a', 'powder')).toEqual({ ok: false, reason: NOT_AFLOAT_TEXT });
    expect(selectAmmo(world, 'a', 'calibrated')).toEqual({ ok: false, reason: NOT_AFLOAT_TEXT });
    ship.state = 'dead';
    expect(usePower(world, 'a', 'powder')).toEqual({ ok: false, reason: NOT_AFLOAT_TEXT });
    expect(JSON.stringify({ stock: player.stock, end: player.powerEnd, cd: player.cooldownEnd })).toBe(before);
  });

  test.each([
    [1, 30],
    [2, 38],
    [3, 48]
  ])('(d) con Pólvora y Bala ligera, Cañones N%i: el daño por bala es el de la rasa (%i), con un solo redondeo al final', (cannons, rasa) => {
    const world = emptyWorld(5);
    const { ship } = equip(world, 'a', 0, -400, 'frigate', lv(cannons, 1, 1), { powder: 1, light: 20 });
    ship.accuracyOverride = 1;
    const target = dummy(world, 50, -400);
    attack(world, 'a', target.id);
    selectAmmo(world, 'a', 'light');
    usePower(world, 'a', 'powder');
    const events = run(world, 1);
    expect(volleys(events, ship.id).map((v) => [v.am, v.pf])).toEqual([['l', true]]);
    expect(impacts(events, ship.id).map((i) => i.damage)).toEqual([8 * rasa]);
  });
});

describe('AC-266 — Hundirse, cambiar de barco y desconectarse', () => {
  test('(a) hundido en t0 + 5 con wind activo: el efecto termina en ese tick (pw.w pasa al instante del hundimiento), las cargas no cambian, al zarpar no hay poder activo, el enfriamiento sigue acabando en t0 + 45 y la munición cargada sigue', () => {
    const world = emptyWorld(9);
    const { ship, player } = equip(world, 'a', 0, -400, 'sloop', N1, { wind: 3, calibrated: 7 });
    const killer = equip(world, 'b', 30, -400, 'frigate', lv(3, 1, 1)).ship;
    killer.accuracyOverride = 1;
    selectAmmo(world, 'a', 'calibrated');
    const t0 = world.time;
    usePower(world, 'a', 'wind');
    expect(shipSnapshot(world, ship).pw).toEqual({ w: t0 + POWER_DURATION });
    run(world, 4.75);
    ship.hp = 1;
    attack(world, 'b', ship.id);
    let sunkAt = -1;
    run(world, 1, (w) => {
      if (sunkAt < 0 && ship.state === 'sinking') sunkAt = w.time;
    });
    expect(sunkAt).toBeGreaterThan(t0 + 4.7);
    expect(player.powerEnd.wind).toBe(sunkAt); // termina en el tick del hundimiento
    expect(shipSnapshot(world, ship).pw).toEqual({ w: sunkAt });
    expect(isPowerActive(world, player, 'wind')).toBe(false);
    expect(player.stock.wind).toBe(2);
    expect(player.stock.calibrated).toBe(7);
    run(world, 8.5);
    expect(respawn(world, 'a')).toEqual({ ok: true });
    expect(isPowerActive(world, player, 'wind')).toBe(false);
    expect(player.ammo).toBe('calibrated');
    expect(player.cooldownEnd.wind).toBe(t0 + POWER_COOLDOWN);
    const refused = usePower(world, 'a', 'wind');
    expect(refused.ok).toBe(false);
    expect(refusalOf((refused as { reason: string }).reason)).toMatchObject({ key: 'power-cooldown', id: 'wind' });
  });

  test('(b) con wind activo en la zona segura y sin marca, cambiar a otro barco suyo: el poder sigue hasta t0 + 15 con la velocidad del barco nuevo × 1,25', () => {
    const world = emptyWorld(9);
    const { ship, player } = equip(world, 'a', 60, 40, 'frigate', N1, { wind: 1 });
    player.ships = { sloop: { ...N1 }, frigate: { ...N1 } };
    const t0 = world.time;
    usePower(world, 'a', 'wind');
    expect(maxSpeedOf(world, ship)).toBeCloseTo(12.5, 9);
    run(world, 2);
    expect(selectShip(world, 'a', 'sloop')).toEqual({ ok: true });
    expect(ship.classId).toBe('sloop');
    expect(maxSpeedOf(world, ship)).toBeCloseTo(17.5, 9);
    run(world, POWER_DURATION - 2 - DT - 1e-9);
    expect(world.time - t0).toBeCloseTo(14.95, 6);
    expect(maxSpeedOf(world, ship)).toBeCloseTo(17.5, 9);
    run(world, DT);
    expect(maxSpeedOf(world, ship)).toBeCloseTo(14, 9);
  });

  test('(c) con powder activo, el barco del jugador que se desconecta (se queda 10 s) sigue con la Pólvora hasta que se va, y las cargas gastadas no vuelven', () => {
    const world = emptyWorld(9);
    const { ship, player } = equip(world, 'a', 0, -400, 'frigate', N1, { powder: 2 });
    const t0 = world.time;
    usePower(world, 'a', 'powder');
    run(world, 2);
    disconnectPlayer(world, 'a');
    const pw = shipSnapshot(world, ship).pw;
    run(world, DISCONNECT_GRACE - DT);
    expect(world.ships.has(ship.id)).toBe(true);
    expect(isPowerActive(world, player, 'powder')).toBe(true);
    expect(shipSnapshot(world, ship).pw).toEqual(pw);
    expect(pw).toEqual({ p: t0 + POWER_DURATION });
    run(world, DT);
    expect(world.ships.has(ship.id)).toBe(false); // se va a t0 + 12, antes de que acabe la Pólvora
    expect(player.stock.powder).toBe(1);
  });
});

describe('AC-267 — Bajo fuego, protección y zona segura', () => {
  test('(a) dentro de la zona segura y sin marca: activar un poder o cambiar de munición se acepta y sigue sin marca', () => {
    const world = emptyWorld(4);
    const { ship } = equip(world, 'a', 50, 50, 'sloop', N1, { wind: 1, powder: 1, calibrated: 20 });
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: true });
    expect(usePower(world, 'a', 'powder')).toEqual({ ok: true });
    expect(selectAmmo(world, 'a', 'calibrated')).toEqual({ ok: true });
    run(world, 1);
    expect(ship.underFireUntil).toBe(-Infinity);
    expect(isUnderFire(world, ship)).toBe(false);
  });

  test('(b) con la protección de reaparición, activar un poder no la quita', () => {
    const world = emptyWorld(4);
    const { ship } = equip(world, 'a', 0, -400, 'sloop', N1, { wind: 1, light: 20 });
    ship.protectedUntil = world.time + 15;
    const until = ship.protectedUntil;
    expect(usePower(world, 'a', 'wind')).toEqual({ ok: true });
    expect(selectAmmo(world, 'a', 'light')).toEqual({ ok: true });
    run(world, 1);
    expect(ship.protectedUntil).toBe(until);
  });

  test.each([
    ['con la Bala calibrada', 'calibrated'],
    ['con la Pólvora activa', 'powder']
  ])('(c) una andanada %s pone bajo fuego hasta el disparo + 10 s y quita la protección, como la rasa', (_, what) => {
    const world = emptyWorld(4);
    const { ship } = equip(world, 'a', 0, -400, 'sloop', N1, { powder: 1, calibrated: 20 });
    const target = dummy(world, 40, -400);
    attack(world, 'a', target.id);
    ship.protectedUntil = world.time + 15; // attack() ya la quita: se vuelve a poner para ver que la quita la andanada
    if (what === 'powder') usePower(world, 'a', 'powder');
    else selectAmmo(world, 'a', 'calibrated');
    const fired = timed(world, 0.5).find(({ e }) => e.type === 'volley' && e.shipId === ship.id);
    const firedAt = fired?.t ?? -1;
    expect(firedAt).toBeGreaterThan(0);
    expect((fired!.e as Extract<GameEvent, { type: 'volley' }>)[what === 'powder' ? 'pf' : 'am']).toBe(what === 'powder' ? true : 'c');
    expect(ship.underFireUntil).toBe(firedAt + UNDER_FIRE_WINDOW);
    expect(ship.protectedUntil).toBe(0);
  });

  test('(d) bajo fuego, dentro o fuera de la zona: usePower y selectAmmo se aceptan, y buy de un pertrecho se rechaza con el motivo del puerto', () => {
    const world = emptyWorld(4);
    world.startingGold = 5000;
    const inside = equip(world, 'a', 60, 40, 'sloop', N1, { wind: 1, calibrated: 20 });
    const outside = equip(world, 'b', 0, -400, 'sloop', N1, { wind: 1, calibrated: 20 });
    for (const s of [inside.ship, outside.ship]) s.underFireUntil = world.time + UNDER_FIRE_WINDOW;
    for (const id of ['a', 'b']) {
      expect(usePower(world, id, 'wind')).toEqual({ ok: true });
      expect(selectAmmo(world, id, 'calibrated')).toEqual({ ok: true });
    }
    expect(buy(world, 'a', { kind: 'stock', id: 'wind' })).toEqual({ ok: false, reason: PORT_UNDER_FIRE_TEXT });
    expect(buy(world, 'b', { kind: 'stock', id: 'calibrated' })).toEqual({ ok: false, reason: 'El astillero solo abre en el puerto' });
    expect([inside.player.gold, inside.player.stock.wind, outside.player.stock.calibrated]).toEqual([5000, 0, 20]);
  });
});

describe('AC-272 (b) y (c) — Los NPC y la marca de peligro no cambian con los pertrechos', () => {
  // Un pirata anclado dispara a un jugador quieto fuera de la zona; con la misma semilla, las andanadas del pirata son las
  // mismas con el jugador potenciado (los 2 poderes y la calibrada cargada) y sin él, con las cifras de GDD §9
  function pirateVolleys(powered: boolean) {
    const world = emptyWorld(21);
    const { ship } = equip(world, 'a', 0, -400, 'brig', N1, { wind: 1, powder: 1, calibrated: 20 });
    ship.hp = ship.maxHp = 1e9;
    const pirate = placePirate(world, 0, -350);
    pirate.anchored = true;
    pirate.ai!.wait = 0;
    if (powered) {
      usePower(world, 'a', 'wind');
      usePower(world, 'a', 'powder');
      selectAmmo(world, 'a', 'calibrated');
    }
    const events = run(world, 60);
    return { vs: volleys(events, pirate.id), hits: impacts(events, pirate.id) };
  }

  test('(b) el pirata dispara igual al jugador con y sin pertrechos: mismas andanadas, 22 por bala y cada 4,5 s', () => {
    const plain = pirateVolleys(false);
    const powered = pirateVolleys(true);
    expect(powered.vs.length).toBeGreaterThanOrEqual(12);
    expect(powered.vs).toEqual(plain.vs);
    expect(powered.hits).toEqual(plain.hits);
    expect(powered.hits.filter((i) => i.hits > 0).every((i) => i.damage === i.hits * 22)).toBe(true);
    expect(powered.vs.every((v) => v.am === undefined && v.pf === undefined)).toBe(true);
  });

  test('(c) la marca de peligro da lo mismo con y sin pertrechos: Balandra N1 contra la Cañonera, 71 %', () => {
    const world = emptyWorld(4);
    const { player } = equip(world, 'a', 0, -400, 'sloop', N1, { powder: 1, calibrated: 20 });
    const before = soloSinkCost('gunboat', player);
    selectAmmo(world, 'a', 'calibrated');
    const loaded = soloSinkCost('gunboat', player);
    usePower(world, 'a', 'powder');
    const powered = soloSinkCost('gunboat', player);
    console.log(`AC-272 (c): ${(before * 100).toFixed(1)} % rasa, ${(loaded * 100).toFixed(1)} % calibrada, ${(powered * 100).toFixed(1)} % Pólvora`);
    expect(Math.round(before * 100)).toBe(71);
    expect([loaded, powered]).toEqual([before, before]);
  });
});

describe('AC-263 (c) — Con el Viento a favor, el paso de los escollos se comporta como en AC-172', () => {
  // Las rocas de E1 del mapa de la 1.1 y el cruce de map.test.ts (E16): de WEST a EAST, la recta pasa entre las rocas
  const E1 = ['E1a', 'E1b', 'E1c'].map((id) => ISLAND_SHAPES_1_1.find((s) => s.id === id)!.circles[0]);
  const WEST = { x: 40, z: 279.5 };
  const EAST = { x: 240, z: 279.5 };
  const touchesRock = (ship: Ship, length: number) => {
    const f = { x: Math.sin(ship.heading), z: Math.cos(ship.heading) };
    const bow = { x: ship.pos.x + (f.x * length) / 2, z: ship.pos.z + (f.z * length) / 2 };
    const stern = { x: ship.pos.x - (f.x * length) / 2, z: ship.pos.z - (f.z * length) / 2 };
    return E1.some((r) => segmentPointDistance(bow, stern, r) < r.radius);
  };

  test.each(['sloop', 'schooner', 'brig', 'frigate', 'line'] as const)('%s con Velas N3 y el Viento: de un lado a otro de E1, el casco no toca ninguna roca y llega a ≤ 2 m', (classId) => {
    const world = createWorld({ seed: 3, spawnNpcs: false, map: MAP_1_1 });
    const { ship, player } = equip(world, 'a', WEST.x, WEST.z, classId, lv(1, 1, 3), { wind: 1 });
    ship.heading = Math.PI / 2;
    player.powerEnd.wind = Infinity; // toda la ruta con el Viento
    moveTo(world, 'a', EAST);
    let touched = false;
    let top = 0;
    const t = runUntil(world, 120, () => {
      touched ||= touchesRock(ship, SHIP_CLASSES[classId].length);
      top = Math.max(top, ship.speed);
      return ship.destination === null && ship.speed === 0;
    });
    expect({ classId, touched, arrived: t !== Infinity && distance(ship.pos, EAST) <= 2 }).toEqual({ classId, touched: false, arrived: true });
    expect(top).toBeLessThanOrEqual(maxSpeedOf(world, ship) + 1e-9);
  });
});

// AC-263 (c) (producto, 2026-11-29, triaje de QA-83 a QA-85): la navegación con el Viento. La ruta que tocó una isla, la 684
// (desde 0) de las 1 000 de AC-20 con el Bergantín, el Viento y Velas N3 (18 m/s), es un caso fijo de npm test (las 1 000 de
// cada clase van en test:map11, ac263c-<clase>.test.ts), y la deceleración es la misma que sin Viento: la corrección de
// moveShip solo cambia la distancia restante con la que la curva de frenado decide cuándo empezar a frenar, no cuánto frena
describe('AC-263 (c) — Navegación con el Viento: la ruta 684 de AC-20 y la deceleración', () => {
  interface Sail {
    touched: boolean;
    arrived: boolean;
    maxSpeed: number;
    maxDecel: number; // la mayor bajada de velocidad por tick, en m/s²
  }
  function sail(world: World, from: { x: number; z: number }, to: { x: number; z: number }, heading: number, wind: boolean): Sail {
    const ship = placePlayer(world, 'a', from.x, from.z, heading);
    ship.classId = 'brig';
    const p = world.players.get('a')!;
    p.ships = { brig: { cannons: 1, hull: 1, sails: 3 } };
    p.activeShip = 'brig';
    if (wind) p.powerEnd.wind = Infinity; // el escenario de prueba lo alarga toda la ruta, como ac20RoutesTest
    moveTo(world, 'a', to);
    const target = ship.destination!;
    let touched = false;
    let maxSpeed = 0;
    let maxDecel = 0;
    let prev = ship.speed;
    const t = runUntil(world, 300, () => {
      if (hullTouchesIsland(ship.pos.x, ship.pos.z, ship.heading, SHIP_CLASSES.brig.length)) touched = true;
      maxSpeed = Math.max(maxSpeed, ship.speed);
      maxDecel = Math.max(maxDecel, (prev - ship.speed) / DT);
      prev = ship.speed;
      return ship.destination === null && ship.speed === 0;
    });
    return { touched, arrived: t !== Infinity && distance(ship.pos, target) <= 2, maxSpeed, maxDecel };
  }
  const route684 = (wind: boolean) => {
    const r = ac20Route('brig', 684);
    return sail(createWorld({ seed: 684, spawnNpcs: false, map: GAME_MAP }), r.from, r.to, r.heading, wind);
  };

  test('la ruta 684 con el Bergantín, el Viento y Velas N3, la que tocó I1 por 0,13 m: a 18 m/s, el casco no toca ninguna isla y llega a ≤ 2 m', () => {
    const r = route684(true);
    expect(r.maxSpeed).toBeCloseTo(18, 6);
    expect({ touched: r.touched, arrived: r.arrived }).toEqual({ touched: false, arrived: true });
  });

  test('la deceleración no cambia: la mayor bajada de velocidad por tick es el frenado del Bergantín (5 m/s²), con y sin Viento, en la ruta 684 y en una recta de mar abierto', () => {
    const brake = SHIP_CLASSES.brig.brake;
    const straight = (wind: boolean) => sail(emptyWorld(1), { x: -300, z: -420 }, { x: 100, z: -420 }, Math.PI / 2, wind);
    const runs = { 'ruta 684 con Viento': route684(true), 'ruta 684 sin Viento': route684(false), 'recta con Viento': straight(true), 'recta sin Viento': straight(false) };
    console.log(`AC-263 (c) deceleración máxima (m/s²): ${Object.entries(runs).map(([k, r]) => `${k} ${r.maxDecel.toFixed(4)} (máx. ${r.maxSpeed.toFixed(2)} m/s)`).join(' · ')}`);
    for (const [label, r] of Object.entries(runs)) expect([label, Math.abs(r.maxDecel - brake) < 1e-9]).toEqual([label, true]);
  });
});
