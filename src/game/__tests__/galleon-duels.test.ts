// AC-202 — Duelos contra el Galeón del tesoro (GDD §9, «Balance verificable»): 1 000 con semilla, sin reparar y sin pertrechos
// en ningún bando. El bot es el de AC-53, AC-55 y AC-163: ataca y se mantiene a ≤ 40 m. El Galeón va en su ruta, en el mapa
// del juego: cada semilla empieza en uno de sus 8 puntos, con el jugador a 50 m. Los números van escritos a mano, del GDD
import { GALLEON_ROUTE, GAME_MAP, PORT_POSITION, PlayerShipClass, SHIP_CLASSES, TICK_RATE, navClearance } from '../constants';
import { tooStrong } from '../stats';
import { GameEvent, Ship, Upgrades, World } from '../types';
import { createRng, distance, forward, headingTo } from '../vec';
import { attack, maxHpFor, moveTo, navigatorOf } from '../world';
import { DT, galleonWorld, median, onlyShip, placeGalleon, placePlayer, run } from './helpers';

const levels = (cannons: number, hull: number, sails: number): Upgrades => ({ cannons, hull, sails });
const N1 = levels(1, 1, 1);
const N3 = levels(3, 3, 3);
const BRIG = levels(2, 2, 1); // cañones y casco N2
const pct = (v: number) => `${(v * 100).toFixed(1)} %`;
const seeds = Array.from({ length: 1000 }, (_, i) => i + 1);

// Un jugador con su clase y sus mejoras, con la vida llena, a `d` m del Galeón y a su costado (side: por fuera o por dentro)
function join(world: World, id: string, galleon: Ship, classId: PlayerShipClass, upgrades: Upgrades, d: number, side: 1 | -1): Ship {
  const out = forward(headingTo(PORT_POSITION, galleon.pos));
  const at = navigatorOf(world).nearestNavigable({ x: galleon.pos.x + out.x * d * side, z: galleon.pos.z + out.z * d * side }, navClearance(classId));
  const ship = placePlayer(world, id, at.x, at.z, galleon.heading);
  const player = world.players.get(id)!;
  onlyShip(player, classId, upgrades);
  player.stock = { ...player.stock, wind: 0, powder: 0, calibrated: 0, light: 0 };
  ship.classId = classId;
  ship.hp = ship.maxHp = maxHpFor(classId, player);
  return ship;
}

interface Duel {
  time: number; // s hasta hundir al Galeón (∞ si no lo hunde en 200 s)
  lost: number; // fracción de vida que pierde el jugador que más pierde: el objetivo del Galeón
  deaths: number;
  volleys: number; // andanadas del Galeón
}
function duel(seed: number, count: number, classId: PlayerShipClass, upgrades: Upgrades): Duel {
  const world = galleonWorld(seed, Infinity, GAME_MAP);
  world.rng = createRng(seed * 7919 + 1);
  const g = placeGalleon(world, seed % GALLEON_ROUTE.length);
  const ids = ['a', 'b'].slice(0, count);
  const ships = ids.map((id, i) => join(world, id, g, classId, upgrades, 50, i ? -1 : 1));
  ids.forEach((id) => attack(world, id, g.id));
  const out: Duel = { time: Infinity, lost: 0, deaths: 0, volleys: 0 };
  while (world.time < 200 && out.time === Infinity && out.deaths < count) {
    for (const e of run(world, DT)) {
      if (e.type === 'volley' && e.shipId === g.id) out.volleys++;
      if (e.type === 'sunk' && e.shipId === g.id) out.time = world.time;
      else if (e.type === 'sunk') out.deaths++;
    }
    if (world.tick % (TICK_RATE / 2) === 0) ids.forEach((id, i) => ships[i].state === 'alive' && distance(ships[i].pos, g.pos) > 40 && moveTo(world, id, g.pos));
  }
  out.lost = Math.max(...ships.map((s) => 1 - Math.max(0, s.hp) / s.maxHp));
  return out;
}

function report(name: string, r: Duel[]) {
  const time = median(r.map((d) => d.time));
  const lost = median(r.map((d) => d.lost));
  const clean = r.filter((d) => d.deaths === 0).length / r.length;
  const won = r.filter((d) => d.time < Infinity).length / r.length;
  console.log(`AC-202 ${name}: mediana ${time === Infinity ? 'no lo hunde' : `${time.toFixed(2)} s`}, vida perdida ${pct(lost)}; lo hunde el ${pct(won)}, sin muertes el ${pct(clean)}; andanadas del Galeón, mediana ${median(r.map((d) => d.volleys))}`);
  return { time, lost, clean, won };
}

describe('AC-202 — Duelos contra el Galeón, 1 000 con semilla', () => {
  test('la Balandra N1 pierde en ≥ 95 %', () => {
    const { won } = report('Balandra N1', seeds.map((s) => duel(s, 1, 'sloop', N1)));
    expect(1 - won).toBeGreaterThanOrEqual(0.95);
  });

  test('un Bergantín con cañones y casco N2: 44–55 s y 55–85 % de vida perdida', () => {
    const { time, lost } = report('Bergantín (cañones y casco N2)', seeds.map((s) => duel(s, 1, 'brig', BRIG)));
    expect(time).toBeGreaterThanOrEqual(44);
    expect(time).toBeLessThanOrEqual(55);
    expect(lost).toBeGreaterThanOrEqual(0.55);
    expect(lost).toBeLessThanOrEqual(0.85);
  });

  test('2 Bergantines con cañones y casco N2: 20–28 s, sin muertes en ≥ 95 %, y el objetivo del Galeón pierde el 20–45 %', () => {
    const { time, lost, clean } = report('2 Bergantines (cañones y casco N2)', seeds.map((s) => duel(s, 2, 'brig', BRIG)));
    expect(time).toBeGreaterThanOrEqual(20);
    expect(time).toBeLessThanOrEqual(28);
    expect(clean).toBeGreaterThanOrEqual(0.95);
    expect(lost).toBeGreaterThanOrEqual(0.2);
    expect(lost).toBeLessThanOrEqual(0.45);
  });

  test('la Fragata con todo a N3: 18–26 s y 12–25 % de vida perdida', () => {
    const { time, lost } = report('Fragata N3', seeds.map((s) => duel(s, 1, 'frigate', N3)));
    expect(time).toBeGreaterThanOrEqual(18);
    expect(time).toBeLessThanOrEqual(26);
    expect(lost).toBeGreaterThanOrEqual(0.12);
    expect(lost).toBeLessThanOrEqual(0.25);
  });

  // El bot a distancia de AC-163 (ships-1-1-duels.test.ts): gira alrededor del Galeón y corrige en radial, a 70 m
  test('la Goleta con cañones N3 lo hunde sin daño entre 61 y 80 m: en 20 semillas, 0 andanadas del Galeón', () => {
    const r = seeds.slice(0, 20).map((seed) => {
      const world = galleonWorld(seed, Infinity, GAME_MAP);
      world.rng = createRng(seed * 7919 + 1);
      const g = placeGalleon(world, seed % GALLEON_ROUTE.length);
      const me = join(world, 'a', g, 'schooner', levels(3, 1, 1), 70, -1);
      attack(world, 'a', g.id);
      const events: GameEvent[] = [];
      const vmax = SHIP_CLASSES.schooner.maxSpeed;
      let [minD, maxD] = [Infinity, 0];
      while (g.state === 'alive' && me.state === 'alive' && world.time < 200) {
        const d = distance(me.pos, g.pos);
        [minD, maxD] = [Math.min(minD, d), Math.max(maxD, d)];
        // Por dentro de la ruta, en paralelo: el punto a 70 m del Galeón, hacia el puerto, y un poco por delante de él
        const inward = forward(headingTo(g.pos, PORT_POSITION));
        const ahead = forward(g.heading);
        const lead = Math.min(vmax, g.speed) * 2;
        moveTo(world, 'a', { x: g.pos.x + inward.x * 70 + ahead.x * lead, z: g.pos.z + inward.z * 70 + ahead.z * lead });
        events.push(...run(world, DT));
      }
      return { time: g.state === 'alive' ? Infinity : world.time, lost: 1 - me.hp / me.maxHp, volleys: events.filter((e) => e.type === 'volley' && e.shipId === g.id).length, minD, maxD };
    });
    const span = (xs: number[]) => `${Math.min(...xs).toFixed(1)}–${Math.max(...xs).toFixed(1)}`;
    console.log(`AC-202 Goleta (cañones N3) a distancia: ${span(r.map((x) => x.time))} s (mediana ${median(r.map((x) => x.time)).toFixed(2)}), entre ${span(r.map((x) => x.minD))} y ${span(r.map((x) => x.maxD))} m; andanadas del Galeón ${r.reduce((n, x) => n + x.volleys, 0)}`);
    expect(Math.min(...r.map((x) => x.minD))).toBeGreaterThanOrEqual(61);
    expect(Math.max(...r.map((x) => x.maxD))).toBeLessThanOrEqual(80);
    expect(r.map((x) => [x.volleys, x.lost])).toEqual(r.map(() => [0, 0]));
    const time = median(r.map((x) => x.time));
    expect(time).toBeGreaterThanOrEqual(40);
    expect(time).toBeLessThanOrEqual(55);
  });

  test('la marca de peligro sale con la Balandra N1 y con el Bergantín de cañones y casco N2, y no con la Fragata con todo a N3', () => {
    const own = (activeShip: PlayerShipClass, u: Upgrades) => ({ activeShip, ships: { [activeShip]: u } });
    expect([tooStrong('galleon', own('sloop', N1)), tooStrong('galleon', own('brig', BRIG)), tooStrong('galleon', own('frigate', N3))]).toEqual([true, true, false]);
  });
});
