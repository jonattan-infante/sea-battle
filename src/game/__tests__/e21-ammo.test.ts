// E21 — Munición especial (GDD §7 y §7b; BACKLOG H-2103): elegir munición, Bala calibrada, Bala ligera, que se acabe y que
// el modelo de combate no cambie. Los pertrechos se dan con el escenario de prueba, sin pasar por la tienda
import { ACCURACY_CAP, CANNON_LEVELS, PlayerShipClass, SHIP_CLASSES, TICK_RATE } from '../constants';
import { parseSelectAmmo, parseUsePower } from '../protocol';
import { volleyAccuracy, volleyDamage } from '../stats';
import { GameEvent, Player, Ship, Upgrades, World } from '../types';
import { noChargesText } from '../pertrechos-texts';
import { attack, drainEvents, maxHpFor, selectAmmo, step } from '../world';
import { DT, dummy, emptyWorld, placePlayer, run } from './helpers';

const lv = (cannons: number, hull: number, sails: number): Upgrades => ({ cannons, hull, sails });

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

type Volley = Extract<GameEvent, { type: 'volley' }>;
type Impact = Extract<GameEvent, { type: 'impact' }>;
const volleys = (events: GameEvent[], shipId: string) => events.filter((e): e is Volley => e.type === 'volley' && e.shipId === shipId);
// Los eventos de cada tick con el world.time en que salieron
function timed(world: World, seconds: number): { t: number; e: GameEvent }[] {
  const out: { t: number; e: GameEvent }[] = [];
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) {
    step(world, DT);
    for (const e of drainEvents(world)) out.push({ t: world.time, e });
  }
  return out;
}
const impacts = (events: GameEvent[], byShipId: string) => events.filter((e): e is Impact => e.type === 'impact' && e.byShipId === byShipId);

// Fragata atacando a un blanco anclado a `d` m, con la recarga lista
function frigateAt(d: number, cannons: number, stock: Partial<Player['stock']>, seed = 31) {
  const world = emptyWorld(seed);
  const { ship, player } = equip(world, 'a', 0, -400, 'frigate', lv(cannons, 1, 1), stock);
  const target = dummy(world, d, -400);
  expect(attack(world, 'a', target.id)).toEqual({ ok: true });
  return { world, ship, player, target };
}

// n andanadas seguidas, con la recarga forzada a 0 en cada tick (una por tick): mide la tirada de cada bala sin esperar
function burst(world: World, ship: Ship, n: number): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < n; i++) {
    ship.reload = 0;
    events.push(...run(world, DT));
  }
  events.push(...run(world, 1)); // las que siguen en vuelo
  return events;
}

describe('AC-268 — Elegir munición', () => {
  test('(a) calibrated queda cargada y la recarga en curso no cambia; vale desde la siguiente andanada lanzada', () => {
    const { world, ship, player } = frigateAt(50, 1, { calibrated: 20, light: 0 });
    run(world, 1); // una andanada de rasa: recarga en curso
    const reload = ship.reload;
    expect(reload).toBeGreaterThan(2);
    expect(selectAmmo(world, 'a', 'calibrated')).toEqual({ ok: true });
    expect(player.ammo).toBe('calibrated');
    expect(ship.reload).toBe(reload);
    const events = run(world, 4);
    expect(volleys(events, ship.id).map((v) => v.am)).toEqual(['c']);
    expect(player.stock.calibrated).toBe(19);
  });

  test('(b) light con 0 cargas se rechaza sin cambios; (c) normal vuelve a la rasa', () => {
    const { world, player } = frigateAt(50, 1, { calibrated: 20, light: 0 });
    selectAmmo(world, 'a', 'calibrated');
    expect(selectAmmo(world, 'a', 'light')).toEqual({ ok: false, reason: 'Sin Bala ligera: cómprala en el puerto' });
    expect(noChargesText('light')).toBe('Sin Bala ligera: cómprala en el puerto');
    expect([player.ammo, player.stock.light, player.stock.calibrated]).toEqual(['calibrated', 0, 20]);
    expect(selectAmmo(world, 'a', 'normal')).toEqual({ ok: true });
    expect(player.ammo).toBe('normal');
    expect(selectAmmo(world, 'a', 'normal')).toEqual({ ok: true }); // la rasa siempre vale
  });

  test('(d) un valor desconocido o un campo de más lo rechaza el protocolo (AC-05)', () => {
    expect(parseSelectAmmo({ ammo: 'calibrated' })).toEqual({ ammo: 'calibrated' });
    expect(parseSelectAmmo({ ammo: 'normal' })).toEqual({ ammo: 'normal' });
    expect(parseSelectAmmo({ ammo: 'light' })).toEqual({ ammo: 'light' });
    for (const bad of [{ ammo: 'chain' }, { ammo: 'Calibrated' }, { ammo: 1 }, { ammo: null }, {}, { ammo: 'light', x: 1 }, 'light', null, undefined, ['light']]) {
      expect(parseSelectAmmo(bad)).toBeNull();
    }
    expect(parseUsePower({ power: 'wind' })).toEqual({ power: 'wind' });
    expect(parseUsePower({ power: 'powder' })).toEqual({ power: 'powder' });
    for (const bad of [{ power: 'shield' }, { power: 'calibrated' }, { power: 'wind', on: true }, {}, null, 'wind']) expect(parseUsePower(bad)).toBeNull();
  });
});

describe('AC-269 — Bala calibrada', () => {
  test.each([
    [1, 0.85, 30],
    [3, 0.95, 48]
  ])('10 000 andanadas con semilla, Cañones N%i y la calibrada: proporción de impactos por bala %f ± 0,01 y el daño por bala del cañón (%i); cada andanada gasta 1 carga y con 0 cargas sale la rasa', (cannons, accuracy, damage) => {
    const { world, ship, player } = frigateAt(50, cannons, { calibrated: 10_000 });
    selectAmmo(world, 'a', 'calibrated');
    const events = burst(world, ship, 10_000);
    const vs = volleys(events, ship.id);
    const hits = vs.reduce((n, v) => n + v.hits, 0);
    const ratio = hits / (vs.length * 8);
    const perBall = impacts(events, ship.id).filter((i) => i.hits > 0).map((i) => i.damage / i.hits);
    console.log(`AC-269 N${cannons}: ${vs.length} andanadas, impactos por bala ${ratio.toFixed(4)} (esperado ${accuracy}); cargas al final ${player.stock.calibrated}, munición ${player.ammo}`);
    expect(vs).toHaveLength(10_000);
    expect(vs.every((v) => v.am === 'c')).toBe(true);
    expect(Math.abs(ratio - accuracy)).toBeLessThanOrEqual(0.01);
    expect(new Set(perBall)).toEqual(new Set([damage]));
    expect(player.stock.calibrated).toBe(0);
    expect(player.ammo).toBe('normal');
    // Con 0 cargas, la rasa (0,70 / 0,80)
    const plain = volleys(burst(world, ship, 4_000), ship.id);
    const plainRatio = plain.reduce((n, v) => n + v.hits, 0) / (plain.length * 8);
    console.log(`AC-269 N${cannons} sin cargas: impactos por bala ${plainRatio.toFixed(4)} (esperado ${CANNON_LEVELS[cannons - 1].accuracy})`);
    expect(plain.every((v) => v.am === undefined)).toBe(true);
    expect(Math.abs(plainRatio - CANNON_LEVELS[cannons - 1].accuracy)).toBeLessThanOrEqual(0.015);
  });

  test('la carga se gasta también con 0 impactos y si el blanco se hunde antes del impacto', () => {
    const { world, ship, player, target } = frigateAt(80, 3, { calibrated: 3 });
    selectAmmo(world, 'a', 'calibrated');
    ship.accuracyOverride = 0;
    let events = run(world, 1);
    expect(volleys(events, ship.id).map((v) => [v.hits, v.am])).toEqual([[0, 'c']]);
    expect(player.stock.calibrated).toBe(2);
    delete ship.accuracyOverride;
    ship.reload = 0;
    events = run(world, DT); // lanzada a 80 m: 0,67 s de vuelo
    expect(volleys(events, ship.id)).toHaveLength(1);
    expect(player.stock.calibrated).toBe(1);
    target.state = 'sinking'; // se hunde antes del impacto (AC-33): el daño se ignora y la carga no vuelve
    events = run(world, 1);
    expect(impacts(events, ship.id)).toHaveLength(0);
    expect(player.stock.calibrated).toBe(1);
  });

  test('1 carga por andanada y no por bala: una andanada de 8 balas gasta 1, sea cual sea el barco (Navío de 10, Balandra de 4)', () => {
    for (const [classId, balls] of [['line', 10], ['sloop', 4], ['frigate', 8]] as const) {
      const world = emptyWorld(2);
      const { ship, player } = equip(world, 'a', 0, -400, classId, lv(1, 1, 1), { calibrated: 5 });
      attack(world, 'a', dummy(world, 40, -400).id);
      selectAmmo(world, 'a', 'calibrated');
      const vs = volleys(run(world, 1), ship.id);
      expect([classId, vs.map((v) => v.cannons), player.stock.calibrated]).toEqual([classId, [balls], 4]);
    }
  });
});

describe('AC-270 — Bala ligera', () => {
  test('(a) con la rasa, un blanco a 90 m no recibe ninguna andanada; (b) con la ligera, sí: 38 por bala, y el daño llega a los 0,75 s ± 1 tick; (c) a 96 m, ninguna', () => {
    const plain = frigateAt(90, 3, { light: 20 });
    expect(volleys(run(plain.world, 5), plain.ship.id)).toHaveLength(0);

    const light = frigateAt(90, 3, { light: 20 });
    light.ship.accuracyOverride = 1;
    selectAmmo(light.world, 'a', 'light');
    const t0 = light.world.time;
    const log = timed(light.world, 2);
    const events = log.map(({ e }) => e);
    const firedAt = log.find(({ e }) => e.type === 'volley')!.t - t0;
    const hitAt = log.find(({ e }) => e.type === 'impact')!.t - t0;
    console.log(`AC-270 (b): lanzada a t0 + ${firedAt.toFixed(2)} s, impacto a ${(hitAt - firedAt).toFixed(3)} s del lanzamiento (esperado 0,75 ± ${(1 / TICK_RATE).toFixed(2)})`);
    expect(volleys(events, light.ship.id).map((v) => v.am)).toEqual(['l']);
    expect(impacts(events, light.ship.id).map((i) => i.damage)).toEqual([8 * 38]);
    expect(Math.abs(hitAt - firedAt - 90 / 120)).toBeLessThanOrEqual(DT + 1e-9);

    const far = frigateAt(96, 3, { light: 20 });
    expect(volleys(run(far.world, 5), far.ship.id)).toHaveLength(0);
    selectAmmo(far.world, 'a', 'light');
    expect(volleys(run(far.world, 5), far.ship.id)).toHaveLength(0);
  });

  test.each([
    [1, 75, 24],
    [2, 85, 30],
    [3, 95, 38]
  ])('con Cañones N%i: alcance %i m y %i por bala', (cannons, range, damage) => {
    const inRange = frigateAt(range - 0.5, cannons, { light: 20 });
    inRange.ship.accuracyOverride = 1;
    selectAmmo(inRange.world, 'a', 'light');
    expect(impacts(run(inRange.world, 2), inRange.ship.id).map((i) => i.damage)).toEqual([8 * damage]);
    const out = frigateAt(range + 0.5, cannons, { light: 20 });
    selectAmmo(out.world, 'a', 'light');
    expect(volleys(run(out.world, 5), out.ship.id)).toHaveLength(0);
  });
});

describe('AC-271 — Se acaba', () => {
  test('con 1 carga de calibrated cargada: al lanzarla, las cargas quedan en 0, la rasa vuelve en ese tick sin intención, la siguiente sale con la rasa y el ataque no se interrumpe', () => {
    const { world, ship, player, target } = frigateAt(50, 1, { calibrated: 1 });
    selectAmmo(world, 'a', 'calibrated');
    let switchedAt = -1;
    const log: { t: number; e: GameEvent }[] = [];
    for (let i = 0; i < 5 * TICK_RATE; i++) {
      log.push(...timed(world, DT));
      if (switchedAt < 0 && player.ammo === 'normal') switchedAt = world.time;
    }
    const events = log.map(({ e }) => e);
    const firedAt = log.find(({ e }) => e.type === 'volley')!.t;
    expect(switchedAt).toBe(firedAt);
    expect(player.stock.calibrated).toBe(0);
    expect(volleys(events, ship.id).map((v) => v.am)).toEqual(['c', undefined]);
    expect(ship.attackTargetId).toBe(target.id);
  });
});

describe('AC-272 (a) — La probabilidad de impacto no depende de la distancia', () => {
  test.each([10, 80])('Bala calibrada y Cañones N3 a %i m: 0,95 ± 0,01 (10 000 andanadas)', (d) => {
    const { world, ship } = frigateAt(d, 3, { calibrated: 10_000 }, 40 + d);
    selectAmmo(world, 'a', 'calibrated');
    const vs = volleys(burst(world, ship, 10_000), ship.id);
    const ratio = vs.reduce((n, v) => n + v.hits, 0) / (vs.length * 8);
    console.log(`AC-272 (a) a ${d} m: ${ratio.toFixed(4)}`);
    expect(Math.abs(ratio - 0.95)).toBeLessThanOrEqual(0.01);
  });
});

// AC-286 (c) (producto, 2026-11-29): los mutantes «sin el tope de 95 %» y «daño redondeado 2 veces» se verifican aquí, porque
// con las cifras decididas ninguna fila de duelos ni la tabla de DPS los distingue (0,80 + 0,15 = 0,95; 30, 38 y 48 dan los
// mismos enteros con los 2 redondeos)
describe('E21 — AC-286 (c): la fórmula de la andanada (GDD §7b, «Daño y redondeo» y «Precisión»)', () => {
  test('daño: un solo redondeo al final, con las cifras de los 3 cañones', () => {
    const table = CANNON_LEVELS.map((c) => [volleyDamage(c.damage, 'normal', false), volleyDamage(c.damage, 'normal', true), volleyDamage(c.damage, 'light', false), volleyDamage(c.damage, 'light', true), volleyDamage(c.damage, 'calibrated', true)]);
    expect(table).toEqual([
      [30, 38, 24, 30, 38],
      [38, 48, 30, 38, 48],
      [48, 60, 38, 48, 60]
    ]);
    // Con las cifras de los cañones, redondear 2 veces daría lo mismo (ver el cuerpo del commit); con un daño de 22, redondear
    // la ligera antes de la pólvora da 23: lo que asegura el redondeo único es este caso
    expect(volleyDamage(22, 'light', true)).toBe(22);
  });

  test('precisión: +15 puntos con la calibrada y tope de 95 %; el tope solo actúa por encima de 0,80', () => {
    expect(CANNON_LEVELS.map((c) => volleyAccuracy(c.accuracy, 'calibrated'))).toEqual([0.85, 0.9, 0.95]);
    expect(CANNON_LEVELS.map((c) => volleyAccuracy(c.accuracy, 'light'))).toEqual([0.7, 0.75, 0.8]);
    expect(volleyAccuracy(0.85, 'calibrated')).toBe(0.95);
    expect(volleyAccuracy(0.9, 'calibrated')).toBe(0.95);
  });

  // Regla de la aceptación de QA-103: ninguna precisión base pasa del tope (0,95). Con una mayor, el tope dejaría la calibrada
  // por debajo de la rasa. Una versión que suba alguna por encima vuelve a producto antes de fusionarse
  test('ninguna precisión base, de los cañones del jugador ni de las clases de NPC, pasa de ACCURACY_CAP (0,95)', () => {
    const bases = [
      ...CANNON_LEVELS.map((c) => [c.label, c.accuracy] as const),
      ...Object.entries(SHIP_CLASSES).flatMap(([id, s]) => (s.cannon ? [[id, s.cannon.accuracy] as const] : []))
    ];
    expect(ACCURACY_CAP).toBe(0.95);
    expect(bases.filter(([, a]) => a > ACCURACY_CAP)).toEqual([]);
    expect(bases.filter(([, a]) => volleyAccuracy(a, 'calibrated') < a)).toEqual([]);
  });
});
