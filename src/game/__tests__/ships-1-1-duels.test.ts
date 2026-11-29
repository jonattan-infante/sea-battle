// E15 — Balance de la Goleta y del Navío de línea (AC-163): las filas 1.1 de GDD §9, «Balance verificable», con 1 000
// duelos con semilla y sin reparar. El bot es el de AC-53, AC-55 y AC-114, en el mismo punto de partida: ataca y se mantiene
// a ≤ 40 m del objetivo. Los números van escritos a mano, del GDD
// AC-232 (a): el test de 64c5d76 con las mejoras por barco de la 1.3 en `equip()`. Es la guarda de AC-232 (c), con AC-164
import { AmmoId, CANNON_LEVELS, PlayerShipClass, SHIP_CLASSES, TICK_RATE } from '../constants';
import { GameEvent, Ship, Upgrades, World } from '../types';
import { createRng, distance, forward } from '../vec';
import { attack, maxHpFor, moveTo, selectAmmo, usePower } from '../world';
import { DT, emptyWorld, i2World, median, placeCaptain, placeGunboat, placePirate, placePlayer, run } from './helpers'; import { volleyAccuracy, volleyDamage } from '../stats';

interface Side {
  classId: PlayerShipClass;
  upgrades: Upgrades;
}
interface DuelResult {
  time: number; // s hasta hundir al rival (∞ si no lo hunde en 120 s)
  hpLost: number; // fracción de vida perdida por el jugador
  died: boolean;
}

const N1: Upgrades = { cannons: 1, hull: 1, sails: 1 };
const N3: Upgrades = { cannons: 3, hull: 3, sails: 3 };
const pct = (v: number) => `${(v * 100).toFixed(1)} %`;

// Un jugador con su clase y sus mejoras, con la vida llena
function equip(world: World, id: string, x: number, z: number, side: Side): Ship {
  const ship = placePlayer(world, id, x, z, 0);
  const player = world.players.get(id)!;
  player.ships = { [side.classId]: { ...side.upgrades } };
  player.activeShip = side.classId;
  ship.classId = side.classId;
  ship.maxHp = maxHpFor(side.classId, player);
  ship.hp = ship.maxHp;
  return ship;
}

// Cada jugador ataca a su rival y lo persigue si se aleja a más de 40 m (cada 0,5 s, como en AC-53)
function fight(world: World, bots: { id: string; ship: Ship; target: Ship }[], foe: Ship, me: Ship): DuelResult {
  for (const b of bots) attack(world, b.id, b.target.id);
  let t = 0;
  let sunk = false;
  let died = false;
  while (t < 120 && !sunk && !died) {
    const events: GameEvent[] = run(world, DT);
    t += DT;
    for (const e of events) {
      if (e.type === 'sunk' && e.shipId === foe.id) sunk = true;
      if (e.type === 'sunk' && e.shipId === me.id) died = true;
    }
    if (Math.round(t * TICK_RATE) % 10 === 0) {
      for (const b of bots) if (b.ship.state === 'alive' && distance(b.ship.pos, b.target.pos) > 40) moveTo(world, b.id, b.target.pos);
    }
  }
  return { time: sunk ? t : Infinity, hpLost: 1 - Math.max(0, me.hp) / me.maxHp, died };
}

// Contra un NPC: el pirata en el mundo vacío; la Cañonera y el Capitán, con el I2 encendido (AC-187)
function duelNpc(seed: number, side: Side, npc: 'pirate' | 'gunboat' | 'captain'): DuelResult {
  const world = npc === 'pirate' ? emptyWorld(seed) : i2World(seed);
  world.rng = createRng(seed * 7919 + 1);
  const me = equip(world, 'a', 260, -380, side);
  const foe = npc === 'pirate' ? placePirate(world, 260, -330) : npc === 'gunboat' ? placeGunboat(world, 260, -330) : placeCaptain(world, 260, -330);
  return fight(world, [{ id: 'a', ship: me, target: foe }], foe, me);
}

// PvP: los dos jugadores con el mismo bot, cada uno contra el otro
function duelPvp(seed: number, mine: Side, theirs: Side): DuelResult {
  const world = emptyWorld(seed);
  world.rng = createRng(seed * 7919 + 1);
  const me = equip(world, 'a', 260, -380, mine);
  const foe = equip(world, 'b', 260, -330, theirs);
  return fight(world, [{ id: 'a', ship: me, target: foe }, { id: 'b', ship: foe, target: me }], foe, me);
}

const seeds = Array.from({ length: 1000 }, (_, i) => i + 1);

// Bot a distancia de AC-163: la Goleta dispara desde 66–70 m, fuera de los 65 m de la cañonera y dentro de sus 70 (cañones
// N2), con el alcance medido de centro a centro en los dos (updateCombat). Gira alrededor de la cañonera a toda vela y
// corrige la distancia en radial: lo que se acerca la cañonera más 1 m/s por cada metro que se aparta de 68
interface KiteResult {
  time: number; // s hasta hundir a la cañonera (∞ si no la hunde en 300 s)
  hpLost: number;
  volleys: number; // andanadas que dispara la cañonera
  minD: number; // distancia mínima y máxima entre las dos mientras las dos están a flote
  maxD: number;
}
function kite(seed: number): KiteResult {
  const world = i2World(seed);
  world.rng = createRng(seed * 7919 + 1);
  const boat = placeGunboat(world, 0, -300); // mar abierto: a más de 160 m de I3 e I4 y a 190 m del borde
  const me = equip(world, 'a', 0, -368, { classId: 'schooner', upgrades: { cannons: 2, hull: 1, sails: 1 } });
  me.heading = Math.PI / 2; // de costado a la cañonera, en la tangente por la que va a girar
  attack(world, 'a', boat.id);
  const vmax = SHIP_CLASSES.schooner.maxSpeed;
  let t = 0;
  let sunk = false;
  let died = false;
  let volleys = 0;
  let minD = Infinity;
  let maxD = 0;
  while (t < 300 && !sunk && !died) {
    const d = distance(me.pos, boat.pos);
    minD = Math.min(minD, d);
    maxD = Math.max(maxD, d);
    const r = { x: (me.pos.x - boat.pos.x) / d, z: (me.pos.z - boat.pos.z) / d };
    const toward = forward(boat.heading);
    const closing = boat.speed * (toward.x * r.x + toward.z * r.z); // lo que se acerca la cañonera, en m/s
    const vr = Math.max(-vmax, Math.min(vmax, closing + (68 - d)));
    const vt = Math.sqrt(Math.max(0, vmax * vmax - vr * vr));
    const dir = { x: r.x * vr - r.z * vt, z: r.z * vr + r.x * vt };
    const n = Math.hypot(dir.x, dir.z);
    moveTo(world, 'a', { x: me.pos.x + (dir.x / n) * 30, z: me.pos.z + (dir.z / n) * 30 });
    const events: GameEvent[] = run(world, DT);
    t += DT;
    for (const e of events) {
      if (e.type === 'volley' && e.shipId === boat.id) volleys++;
      if (e.type === 'sunk' && e.shipId === boat.id) sunk = true;
      if (e.type === 'sunk' && e.shipId === me.id) died = true;
    }
  }
  return { time: sunk ? t : Infinity, hpLost: 1 - Math.max(0, me.hp) / me.maxHp, volleys, minD, maxD };
}

describe('E15 — Balance de la Goleta y del Navío (AC-163, 1 000 duelos con semilla)', () => {
  test('AC-163: Goleta N1 contra Pirata → mediana 18–24 s y 18–30 % de vida perdida', () => {
    const r = seeds.map((s) => duelNpc(s, { classId: 'schooner', upgrades: N1 }, 'pirate'));
    const time = median(r.map((d) => d.time));
    const lost = median(r.map((d) => d.hpLost));
    console.log(`AC-163 Goleta N1 vs Pirata: ${time.toFixed(2)} s, vida perdida ${pct(lost)}; muertes ${r.filter((d) => d.died).length}/1000 (referencia de producto: 20,5 s y 24 %)`);
    expect(time).toBeGreaterThanOrEqual(18);
    expect(time).toBeLessThanOrEqual(24);
    expect(lost).toBeGreaterThanOrEqual(0.18);
    expect(lost).toBeLessThanOrEqual(0.3);
  });

  test('AC-163: Goleta con cañones N2 contra Cañonera, ambos a tiro → mediana 20–30 s y 20–45 % de vida perdida', () => {
    const r = seeds.map((s) => duelNpc(s, { classId: 'schooner', upgrades: { cannons: 2, hull: 1, sails: 1 } }, 'gunboat')); // casco y velas, N1
    const time = median(r.map((d) => d.time));
    const lost = median(r.map((d) => d.hpLost));
    console.log(`AC-163 Goleta (cañones N2) vs Cañonera: ${time.toFixed(2)} s, vida perdida ${pct(lost)}; muertes ${r.filter((d) => d.died).length}/1000 (referencia de producto: 25 s y 33 %)`);
    expect(time).toBeGreaterThanOrEqual(20);
    expect(time).toBeLessThanOrEqual(30);
    expect(lost).toBeGreaterThanOrEqual(0.2);
    expect(lost).toBeLessThanOrEqual(0.45);
  });

  test('AC-163: Goleta con cañones N2 contra Cañonera, manteniéndose a 66–70 m (20 semillas) → la hunde en todas sin perder vida, y la Cañonera no dispara', () => {
    const r = seeds.slice(0, 20).map((s) => kite(s));
    const span = (xs: number[]) => `${Math.min(...xs).toFixed(2)}–${Math.max(...xs).toFixed(2)}`;
    console.log(`AC-163 Goleta (cañones N2) vs Cañonera a 66–70 m: hundida en ${r.filter((k) => k.time < Infinity).length}/20, tiempo ${span(r.map((k) => k.time))} s (mediana ${median(r.map((k) => k.time)).toFixed(2)}), vida perdida máx. ${pct(Math.max(...r.map((k) => k.hpLost)))}, andanadas de la cañonera ${r.reduce((a, k) => a + k.volleys, 0)}; distancia ${span(r.map((k) => k.minD))} a ${span(r.map((k) => k.maxD))} m`);
    // El bot cumple su parte: si saliera de la franja, el 0 % no diría nada de las reglas
    expect(r.filter((k) => k.minD < 66 || k.maxD > 70).map((k) => ({ minD: k.minD, maxD: k.maxD }))).toEqual([]);
    expect(r.map((k) => ({ sunk: k.time < Infinity, hpLost: k.hpLost, volleys: k.volleys }))).toEqual(r.map(() => ({ sunk: true, hpLost: 0, volleys: 0 })));
  });

  test('AC-163: Navío con todo a N3 contra el Capitán → mediana 9–16 s y 5–15 % de vida perdida', () => {
    const r = seeds.map((s) => duelNpc(s, { classId: 'line', upgrades: N3 }, 'captain'));
    const time = median(r.map((d) => d.time));
    const lost = median(r.map((d) => d.hpLost));
    console.log(`AC-163 Navío N3 vs Capitán: ${time.toFixed(2)} s, vida perdida ${pct(lost)}; muertes ${r.filter((d) => d.died).length}/1000 (referencia de producto: 12,5 s y 10 %)`);
    expect(time).toBeGreaterThanOrEqual(9);
    expect(time).toBeLessThanOrEqual(16);
    expect(lost).toBeGreaterThanOrEqual(0.05);
    expect(lost).toBeLessThanOrEqual(0.15);
  });

  test('AC-163: Navío con todo a N3 contra Fragata con todo a N3 (PvP) → gana el Navío en ≥ 95 %, con el 45–75 % de vida perdida (mediana)', () => {
    const r = seeds.map((s) => duelPvp(s, { classId: 'line', upgrades: N3 }, { classId: 'frigate', upgrades: N3 }));
    const wins = r.filter((d) => d.time < Infinity).length / r.length;
    const lost = median(r.map((d) => d.hpLost));
    console.log(`AC-163 Navío N3 vs Fragata N3: gana el Navío ${pct(wins)}, pierde ${r.filter((d) => d.died).length}/1000; vida perdida del Navío ${pct(lost)}; mediana del tiempo ${median(r.map((d) => d.time)).toFixed(2)} s (referencia de producto: 24,5 s y 62 %)`);
    expect(wins).toBeGreaterThanOrEqual(0.95);
    expect(lost).toBeGreaterThanOrEqual(0.45);
    expect(lost).toBeLessThanOrEqual(0.75);
  });
});

// ---- E21 — AC-286: los duelos con semilla de GDD §7b, «Balance verificable» (1.4) ----
// Las 9 filas, con el mismo bot y el mismo punto de partida que las de AC-163 (equip() por barco), los pertrechos activos
// desde la primera andanada y sin reparar. Las bandas van escritas a mano, del GDD. «Cargas gastadas» (producto, 2026-11-29,
// triaje de QA-83 a QA-85): las andanadas, por mediana, con el máximo y el p95 al log; las cargas de poder, exactas en cada duelo

interface Stores {
  calibrated?: boolean;
  light?: boolean;
  powder?: boolean;
}
interface StoreDuel extends DuelResult {
  ammo: number; // andanadas especiales gastadas
  powder: number; // cargas de Pólvora gastadas
}

// Cargas de sobra de la munición y 1 de Pólvora, activadas antes de la primera andanada
function arm(world: World, id: string, stores: Stores): void {
  const p = world.players.get(id)!;
  Object.assign(p.stock, { wind: 0, powder: stores.powder ? 1 : 0, calibrated: stores.calibrated ? 100 : 0, light: stores.light ? 100 : 0 });
  if (stores.calibrated) selectAmmo(world, id, 'calibrated');
  if (stores.light) selectAmmo(world, id, 'light');
  if (stores.powder) usePower(world, id, 'powder');
}

function spent(world: World, id: string, stores: Stores): { ammo: number; powder: number } {
  const p = world.players.get(id)!;
  return { ammo: (stores.calibrated ? 100 - p.stock.calibrated : 0) + (stores.light ? 100 - p.stock.light : 0), powder: stores.powder ? 1 - p.stock.powder : 0 };
}

function duelNpcStores(seed: number, side: Side, npc: 'pirate' | 'gunboat' | 'captain', stores: Stores): StoreDuel {
  const world = npc === 'pirate' ? emptyWorld(seed) : i2World(seed);
  world.rng = createRng(seed * 7919 + 1);
  const me = equip(world, 'a', 260, -380, side);
  const foe = npc === 'pirate' ? placePirate(world, 260, -330) : npc === 'gunboat' ? placeGunboat(world, 260, -330) : placeCaptain(world, 260, -330);
  arm(world, 'a', stores);
  return { ...fight(world, [{ id: 'a', ship: me, target: foe }], foe, me), ...spent(world, 'a', stores) };
}

function duelPvpStores(seed: number, mine: Side, theirs: Side, stores: Stores): StoreDuel {
  const world = emptyWorld(seed);
  world.rng = createRng(seed * 7919 + 1);
  const me = equip(world, 'a', 260, -380, mine);
  const foe = equip(world, 'b', 260, -330, theirs);
  arm(world, 'a', stores);
  arm(world, 'b', {});
  return { ...fight(world, [{ id: 'a', ship: me, target: foe }, { id: 'b', ship: foe, target: me }], foe, me), ...spent(world, 'a', stores) };
}

// Fila 3: la Balandra N1 con la Bala ligera gira alrededor de la Cañonera a toda vela, a 70 m (fuera de sus 65 y dentro de
// sus 75), con la corrección radial del bot de AC-163
interface KiteStores extends KiteResult {
  ammo: number;
}
function kiteGunboat(seed: number): KiteStores {
  const world = i2World(seed);
  world.rng = createRng(seed * 7919 + 1);
  const boat = placeGunboat(world, 0, -300);
  const me = equip(world, 'a', 0, -370, { classId: 'sloop', upgrades: N1 });
  me.heading = Math.PI / 2;
  arm(world, 'a', { light: true });
  attack(world, 'a', boat.id);
  const vmax = SHIP_CLASSES.sloop.maxSpeed;
  let t = 0;
  let sunk = false;
  let died = false;
  let volleys = 0;
  let minD = Infinity;
  let maxD = 0;
  while (t < 300 && !sunk && !died) {
    const d = distance(me.pos, boat.pos);
    minD = Math.min(minD, d);
    maxD = Math.max(maxD, d);
    const r = { x: (me.pos.x - boat.pos.x) / d, z: (me.pos.z - boat.pos.z) / d };
    const toward = forward(boat.heading);
    const closing = boat.speed * (toward.x * r.x + toward.z * r.z);
    const vr = Math.max(-vmax, Math.min(vmax, closing + (70 - d)));
    const vt = Math.sqrt(Math.max(0, vmax * vmax - vr * vr));
    const dir = { x: r.x * vr - r.z * vt, z: r.z * vr + r.x * vt };
    const n = Math.hypot(dir.x, dir.z);
    moveTo(world, 'a', { x: me.pos.x + (dir.x / n) * 30, z: me.pos.z + (dir.z / n) * 30 });
    const events: GameEvent[] = run(world, DT);
    t += DT;
    for (const e of events) {
      if (e.type === 'volley' && e.shipId === boat.id) volleys++;
      if (e.type === 'sunk' && e.shipId === boat.id) sunk = true;
      if (e.type === 'sunk' && e.shipId === me.id) died = true;
    }
  }
  return { time: sunk ? t : Infinity, hpLost: 1 - Math.max(0, me.hp) / me.maxHp, volleys, minD, maxD, ammo: spent(world, 'a', { light: true }).ammo };
}

// Filas 8 y 9 (PvP): la Fragata N3 con la Bala ligera huye en línea recta hacia el este (z = −420, mar abierto) a 88 m de otra
// igual sin pertrechos, que la persigue con el bot de AC-163 (ataca y navega hacia ella si está a más de 40 m). En la 9, la
// perseguidora activa el Viento a favor con la primera andanada en contra
interface Flight {
  time: number; // s hasta hundir a la perseguidora (∞ si no la hunde en 120 s)
  hpLost: number; // de la que huye
  ammo: number;
  minD: number; // distancia mínima y máxima mientras las dos están a flote (fila 8)
  maxD: number;
  closeIn: number; // fila 9: s desde la primera andanada hasta que la perseguidora entra en sus 80 m (∞ si no entra)
  heldUntilWindEnds: boolean; // fila 9: desde que entra, sigue a ≤ 80 m hasta que acaba su Viento
  wind: number; // cargas de Viento gastadas por la perseguidora
}
function flee(seed: number, chaserWind: boolean, standstill = false): Flight {
  const world = emptyWorld(seed);
  world.rng = createRng(seed * 7919 + 1);
  const me = equip(world, 'a', -300, -420, { classId: 'frigate', upgrades: N3 });
  const foe = equip(world, 'b', -388, -420, { classId: 'frigate', upgrades: N3 });
  me.heading = foe.heading = Math.PI / 2;
  if (!standstill) me.speed = foe.speed = 12; // la persecución ya en marcha, las dos a su máxima: la premisa de §7b para la fila 9
  // («1,2 s acelerando de 12 a 15 a 2,5 m/s² y el resto a 3 m/s»); desde parado, las dos acelerarían igual los primeros 4,8 s
  arm(world, 'a', { light: true });
  world.players.get('b')!.stock.wind = chaserWind ? 1 : 0;
  attack(world, 'a', foe.id);
  attack(world, 'b', me.id);
  moveTo(world, 'a', { x: 460, z: -420 });
  let t = 0;
  let sunk = false;
  let died = false;
  let minD = Infinity;
  let maxD = 0;
  let firstVolley = -1;
  let entered = -1;
  let windEnd = Infinity;
  let held = true;
  while (t < 120 && !sunk && !died) {
    const events: GameEvent[] = run(world, DT);
    t += DT;
    for (const e of events) {
      if (e.type === 'volley' && e.shipId === me.id && firstVolley < 0) {
        firstVolley = t;
        if (chaserWind && usePower(world, 'b', 'wind').ok) windEnd = world.players.get('b')!.powerEnd.wind!;
      }
      if (e.type === 'sunk' && e.shipId === foe.id) sunk = true;
      if (e.type === 'sunk' && e.shipId === me.id) died = true;
    }
    const d = distance(me.pos, foe.pos);
    minD = Math.min(minD, d);
    maxD = Math.max(maxD, d);
    if (firstVolley >= 0 && entered < 0 && d <= 80) entered = t;
    if (entered >= 0 && world.time < windEnd - 1e-6 && d > 80) held = false;
    if (Math.round(t * TICK_RATE) % 10 === 0 && foe.state === 'alive' && distance(foe.pos, me.pos) > 40) moveTo(world, 'b', me.pos);
  }
  return {
    time: sunk ? t : Infinity,
    hpLost: 1 - Math.max(0, me.hp) / me.maxHp,
    ammo: spent(world, 'a', { light: true }).ammo,
    minD,
    maxD,
    closeIn: entered >= 0 ? entered - firstVolley : Infinity,
    heldUntilWindEnds: held,
    wind: chaserWind ? 1 - world.players.get('b')!.stock.wind : 0
  };
}

// Percentil 95 (el valor por debajo del cual queda el 95 % de los duelos)
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(0.95 * xs.length) - 1];
const volleysLog = (xs: number[]) => `mediana ${median(xs)}, p95 ${p95(xs)}, máx. ${Math.max(...xs)}`;

const bands = (label: string, r: StoreDuel[], cap: { ammo?: number; powder?: number }) => {
  const time = median(r.map((d) => d.time));
  const lost = median(r.map((d) => d.hpLost));
  const ammo = median(r.map((d) => d.ammo));
  console.log(
    `AC-286 ${label}: ${time.toFixed(2)} s, vida perdida ${pct(lost)}; andanadas especiales ${volleysLog(r.map((d) => d.ammo))}; Pólvora ${[...new Set(r.map((d) => d.powder))].join('/')} en cada duelo; muertes ${r.filter((d) => d.died).length}/1000`
  );
  if (cap.ammo !== undefined) expect(ammo).toBeLessThanOrEqual(cap.ammo);
  if (cap.powder !== undefined) expect(r.map((d) => d.powder)).toEqual(r.map(() => cap.powder)); // exacta en cada duelo
  return { time, lost };
};

describe('E21 — AC-286: duelos con semilla de GDD §7b (1 000 por fila)', () => {
  test('fila 1: Balandra N1 con Bala calibrada contra Pirata → 14–20 s, 18–34 % y ≤ 6 andanadas', () => {
    const { time, lost } = bands('fila 1', seeds.map((s) => duelNpcStores(s, { classId: 'sloop', upgrades: N1 }, 'pirate', { calibrated: true })), { ammo: 6 });
    expect([time >= 14, time <= 20, lost >= 0.18, lost <= 0.34]).toEqual([true, true, true, true]);
  });

  test('fila 2: Balandra N1 con Pólvora fina (1 carga) contra Pirata → 14–20 s, 18–34 % y 1 carga', () => {
    const { time, lost } = bands('fila 2', seeds.map((s) => duelNpcStores(s, { classId: 'sloop', upgrades: N1 }, 'pirate', { powder: true })), { powder: 1 });
    expect([time >= 14, time <= 20, lost >= 0.18, lost <= 0.34]).toEqual([true, true, true, true]);
  });

  test('fila 3: Balandra N1 con Bala ligera contra Cañonera, a 66–75 m → 45–65 s, 0 % y ≤ 16 andanadas', () => {
    const r = seeds.map((s) => kiteGunboat(s));
    const time = median(r.map((k) => k.time));
    const ammo = median(r.map((k) => k.ammo));
    console.log(`AC-286 fila 3: ${time.toFixed(2)} s (hundida en ${r.filter((k) => k.time < Infinity).length}/1000), vida perdida máx. ${pct(Math.max(...r.map((k) => k.hpLost)))}, andanadas de la cañonera ${r.reduce((a, k) => a + k.volleys, 0)}; andanadas especiales ${volleysLog(r.map((k) => k.ammo))}; distancia ${Math.min(...r.map((k) => k.minD)).toFixed(2)}–${Math.max(...r.map((k) => k.maxD)).toFixed(2)} m`);
    expect(r.filter((k) => k.minD < 66 || k.maxD > 75)).toEqual([]); // el bot cumple su parte
    expect([time >= 45, time <= 65, ammo <= 16]).toEqual([true, true, true]);
    expect(r.map((k) => k.hpLost)).toEqual(r.map(() => 0));
  });

  test('fila 4: Bergantín (cañones N2) con Bala calibrada contra Cañonera, ambos a tiro → 12–18 s, 7–20 % y ≤ 6 andanadas', () => {
    const { time, lost } = bands('fila 4', seeds.map((s) => duelNpcStores(s, { classId: 'brig', upgrades: { cannons: 2, hull: 1, sails: 1 } }, 'gunboat', { calibrated: true })), { ammo: 6 });
    expect([time >= 12, time <= 18, lost >= 0.07, lost <= 0.2]).toEqual([true, true, true, true]);
  });

  test('fila 5: Fragata con todo a N3 con Pólvora fina contra el Capitán → 10–15 s, 7–20 % y 1 carga', () => {
    const { time, lost } = bands('fila 5', seeds.map((s) => duelNpcStores(s, { classId: 'frigate', upgrades: N3 }, 'captain', { powder: true })), { powder: 1 });
    expect([time >= 10, time <= 15, lost >= 0.07, lost <= 0.2]).toEqual([true, true, true, true]);
  });

  test('fila 6: Fragata con todo a N3 con Pólvora fina y Bala calibrada contra el Capitán → 8–12 s, 5–16 %, 1 carga y ≤ 5 andanadas', () => {
    const { time, lost } = bands('fila 6', seeds.map((s) => duelNpcStores(s, { classId: 'frigate', upgrades: N3 }, 'captain', { powder: true, calibrated: true })), { powder: 1, ammo: 5 });
    expect([time >= 8, time <= 12, lost >= 0.05, lost <= 0.16]).toEqual([true, true, true, true]);
  });

  test('fila 7 (PvP): Fragata N3 con Pólvora y calibrada contra Fragata N3 sin pertrechos, ambas a tiro → gana en ≥ 95 %, en 19–24 s, con el 65–90 % perdido, 1 carga y ≤ 9 andanadas', () => {
    const r = seeds.map((s) => duelPvpStores(s, { classId: 'frigate', upgrades: N3 }, { classId: 'frigate', upgrades: N3 }, { powder: true, calibrated: true }));
    const wins = r.filter((d) => d.time < Infinity);
    const { time, lost } = bands('fila 7', wins, { powder: 1, ammo: 9 });
    console.log(`AC-286 fila 7: gana ${pct(wins.length / r.length)}, pierde ${r.filter((d) => d.died).length}/1000`);
    expect(wins.length / r.length).toBeGreaterThanOrEqual(0.95);
    expect([time >= 19, time <= 24, lost >= 0.65, lost <= 0.9]).toEqual([true, true, true, true]);
  });

  test('fila 8 (PvP): Fragata N3 con Bala ligera a 81–95 m de otra igual sin pertrechos → 33–42 s, 0 % y ≤ 14 andanadas', () => {
    const r = seeds.map((s) => flee(s, false));
    const time = median(r.map((f) => f.time));
    const ammo = median(r.map((f) => f.ammo));
    console.log(`AC-286 fila 8: ${time.toFixed(2)} s (hundida en ${r.filter((f) => f.time < Infinity).length}/1000), vida perdida máx. ${pct(Math.max(...r.map((f) => f.hpLost)))}; andanadas ${volleysLog(r.map((f) => f.ammo))}; distancia ${Math.min(...r.map((f) => f.minD)).toFixed(2)}–${Math.max(...r.map((f) => f.maxD)).toFixed(2)} m`);
    expect(r.filter((f) => f.minD < 81 || f.maxD > 95)).toEqual([]); // el bot cumple su parte
    expect([time >= 33, time <= 42, ammo <= 14]).toEqual([true, true, true]);
    expect(r.map((f) => f.hpLost)).toEqual(r.map(() => 0));
  });

  // Producto (2026-11-29): las 2 Fragatas parten a 12 m/s y la cota de 7 s vale en cada duelo; desde parado, al log sin cota
  test('fila 9 (PvP): lo mismo, y la perseguidora activa el Viento con la primera andanada en contra → entra en sus 80 m en ≤ 7 s en cada duelo y sigue a tiro mientras dura su Viento, con 1 carga', () => {
    const r = seeds.map((s) => flee(s, true));
    const closeIn = median(r.map((f) => f.closeIn));
    const still = seeds.map((s) => flee(s, true, true));
    console.log(`AC-286 fila 9 desde parado (dato, sin cota): entra en sus 80 m a los ${median(still.map((f) => f.closeIn)).toFixed(2)} s (mediana; máx. ${Math.max(...still.map((f) => f.closeIn)).toFixed(2)})`);
    console.log(`AC-286 fila 9: entra en sus 80 m a los ${closeIn.toFixed(2)} s de la primera andanada (mediana; máx. ${Math.max(...r.map((f) => f.closeIn)).toFixed(2)}); sigue a tiro hasta el fin del Viento en ${r.filter((f) => f.heldUntilWindEnds).length}/1000; Viento gastado ${Math.max(...r.map((f) => f.wind))}`);
    expect(r.filter((f) => f.closeIn > 7).map((f) => f.closeIn)).toEqual([]);
    expect(r.filter((f) => !f.heldUntilWindEnds)).toHaveLength(0);
    expect(r.map((f) => f.wind)).toEqual(r.map(() => 1));
  });
});

describe('E21 — AC-286 (b): la tabla de DPS de GDD §7b, recalculada con la fórmula sobre las constantes', () => {
  // cañones × daño × precisión / recarga, con las reglas de redondeo de §7b. Las cifras, escritas a mano del GDD
  const TABLE: [string, number, number, number[]][] = [
    ['Balandra y Goleta (4)', 4, 1, [21.0, 25.5, 16.8, 26.6, 32.3, 21.0]],
    ['Balandra y Goleta (4)', 4, 3, [51.2, 60.8, 40.5, 64.0, 76.0, 51.2]],
    ['Bergantín (6)', 6, 1, [31.5, 38.3, 25.2, 39.9, 48.5, 31.5]],
    ['Bergantín (6)', 6, 2, [48.9, 58.6, 38.6, 61.7, 74.1, 48.9]],
    ['Bergantín (6)', 6, 3, [76.8, 91.2, 60.8, 96.0, 114.0, 76.8]],
    ['Fragata (8)', 8, 1, [42.0, 51.0, 33.6, 53.2, 64.6, 42.0]],
    ['Fragata (8)', 8, 3, [102.4, 121.6, 81.1, 128.0, 152.0, 102.4]],
    ['Navío de línea (10)', 10, 1, [52.5, 63.8, 42.0, 66.5, 80.8, 52.5]],
    ['Navío de línea (10)', 10, 3, [128.0, 152.0, 101.3, 160.0, 190.0, 128.0]]
  ];
  const COLUMNS: [AmmoId, boolean][] = [['normal', false], ['calibrated', false], ['light', false], ['normal', true], ['calibrated', true], ['light', true]];
  const dps = (cannons: number, level: number, ammo: AmmoId, powder: boolean) => {
    const c = CANNON_LEVELS[level - 1];
    return (cannons * volleyDamage(c.damage, ammo, powder) * volleyAccuracy(c.accuracy, ammo)) / c.reload;
  };

  // Al decimal, con el redondeo del valor exacto: 6 × 38 × 0,85 / 4 = 48,45 sale en coma flotante 48,4499… y toFixed daría 48,4
  const decimal = (v: number) => (Math.round(v * 10 + 1e-9) / 10).toFixed(1);
  test.each(TABLE.map(([label, cannons, level, row]) => [label, level, cannons, row] as const))('%s, Cañones N%i: rasa, calibrada, ligera, rasa + Pólvora, calibrada + Pólvora, ligera + Pólvora, al decimal', (_label, level, cannons, row) => {
    expect(COLUMNS.map(([ammo, powder]) => decimal(dps(cannons, level, ammo, powder)))).toEqual(row.map((v) => v.toFixed(1)));
  });

  test('la fila «Cambio frente a la rasa»: calibrada +19 a +21 %, ligera −20 a −21 %, rasa + Pólvora +25 a +27 %, calibrada + Pólvora +48 a +54 %, ligera + Pólvora 0 %', () => {
    const change = (col: number) => TABLE.map(([, cannons, level]) => Math.round((dps(cannons, level, ...COLUMNS[col]) / dps(cannons, level, 'normal', false) - 1) * 100));
    const span = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];
    expect([span(change(1)), span(change(2)), span(change(3)), span(change(4)), span(change(5))]).toEqual([
      [19, 21],
      [-21, -20],
      [25, 27],
      [48, 54],
      [0, 0]
    ]);
  });
});

// ---- AC-232 (d) (P1 de la 1.4; producto, 2026-11-29; absorbe O-177 y O-178): los 5 duelos de AC-163, fijados al decimal ----
// Las bandas de AC-163 no ven un cambio de cifras que deje la mediana dentro de la banda; esto sí. Los valores salen de este
// mismo bloque corrido sobre el árbol de la 1.3 (581bced; el código de juego es el de ea19143). Los ticks de AC-60 están en
// ac60-pinned-curve.test.ts. Si un cambio de balance los mueve a propósito, se actualizan con la decisión que lo pide
describe('AC-232 (d): los 5 duelos de AC-163, al decimal de la 1.3', () => {
  const duels = (r: DuelResult[]) => `${median(r.map((d) => d.time)).toFixed(2)} s, ${pct(median(r.map((d) => d.hpLost)))}, ${r.filter((d) => d.died).length} muertes`;
  const kites = (r: KiteResult[]) =>
    `${r.filter((k) => k.time < Infinity).length}/20 hundidas, ${Math.min(...r.map((k) => k.time)).toFixed(2)}–${Math.max(...r.map((k) => k.time)).toFixed(2)} s (mediana ${median(r.map((k) => k.time)).toFixed(2)}), ${pct(Math.max(...r.map((k) => k.hpLost)))}, ${r.reduce((a, k) => a + k.volleys, 0)} andanadas, ${Math.min(...r.map((k) => k.minD)).toFixed(2)}–${Math.max(...r.map((k) => k.maxD)).toFixed(2)} m`;
  const pvp = (r: DuelResult[]) => `gana ${pct(r.filter((d) => d.time < Infinity).length / r.length)}, ${r.filter((d) => d.died).length} derrotas, ${pct(median(r.map((d) => d.hpLost)))}, ${median(r.map((d) => d.time)).toFixed(2)} s`;
  test.each<[string, () => string, string]>([
    ['Goleta N1 vs Pirata', () => duels(seeds.map((s) => duelNpc(s, { classId: 'schooner', upgrades: N1 }, 'pirate'))), '20.35 s, 22.0 %, 0 muertes'],
    ['Goleta (cañones N2) vs Cañonera', () => duels(seeds.map((s) => duelNpc(s, { classId: 'schooner', upgrades: { cannons: 2, hull: 1, sails: 1 } }, 'gunboat'))), '24.75 s, 32.7 %, 0 muertes'],
    ['Goleta (cañones N2) vs Cañonera a 66–70 m (20 semillas)', () => kites(seeds.slice(0, 20).map((s) => kite(s))), '20/20 hundidas, 21.60–32.10 s (mediana 25.10), 0.0 %, 0 andanadas, 67.80–68.84 m'],
    ['Navío N3 vs Capitán', () => duels(seeds.map((s) => duelNpc(s, { classId: 'line', upgrades: N3 }, 'captain'))), '12.40 s, 10.0 %, 0 muertes'],
    ['Navío N3 vs Fragata N3 (PvP)', () => pvp(seeds.map((s) => duelPvp(s, { classId: 'line', upgrades: N3 }, { classId: 'frigate', upgrades: N3 }))), 'gana 100.0 %, 0 derrotas, 58.9 %, 24.25 s']
  ])('%s', (label, measure, pinned) => {
    const got = measure();
    console.log(`AC-232 (d) ${label}: ${got}`);
    expect(got).toBe(pinned);
  });
});
