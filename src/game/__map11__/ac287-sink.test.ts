// E21 — AC-287 (a): sumidero, no atajo (GDD §7b, «Sumidero, no atajo», y §10). Con el pirata, la Cañonera y el mercante, y la
// Balandra N1, el Bergantín (N1, con cañones N2 y con todo a N3) y la Fragata (N1 y con todo a N3), 1 000 combates con
// semilla de cada pareja sin pertrechos y con cada uno: la Bala calibrada; la Bala ligera, manteniéndose fuera del alcance
// del NPC si la velocidad lo permite; y la Pólvora con 1 carga. El oro neto por segundo de JUEGO con el pertrecho es
// ≤ 1,05 × el de sin él (producto, 2026-11-29, «AC-287 (a): el oro se mide por segundo de juego»; antes, por segundo de
// combate, la Fragata N3 con calibrada contra el mercante daba el 246 % por un efecto de umbral). Los NPC de evento, la
// Goleta y el Navío se registran como dato, sin asertarse.
// Cociente de medias de los 1 000 combates: (recompensa + restos − precio medio de lo gastado) / (tiempo medio hasta hundir
// + T_FUERA), con T_FUERA el tiempo fuera de combate por NPC hundido del bot de AC-60, la menor de 4 medianas (t-fuera.ts;
// producto, 2026-11-29, «cómo se cuenta T_fuera»). Un combate que no hunde
// al NPC en 120 s, o en el que se hunde el jugador, suma su tiempo y 0 de botín (sí lo gastado). El log da también, por
// pareja, el cambio por segundo de combate (la medida de antes) y T*, el T_fuera con el que el cambio sería justo 1,05. El
// combate es el de los duelos de AC-163 y AC-286 (atacar y seguir a ≤ 40 m, sin reparar); la ligera que puede, orbita al NPC
// fuera de su alcance y dentro del suyo, con la corrección radial del bot de AC-163. Va en test:map11 por lo que tarda.
// O-200 (BACKLOG, triaje de QA-86 a QA-88, decisión 5): contra la Cañonera, esa ligera usa el bot de la fila 3 de AC-286, que arranca
// en mar abierto, ya en su órbita y de costado (combat). Y cada pareja vale solo si, en cada brazo (sin el pertrecho y con él), como
// mucho el 1 % de los 1 000 combates llega al tope de 120 s sin que se hunda nadie; si no, cae por medida inválida (invalid)
// O-354 (BACKLOG, «El #196 (O-200)…», §3): ninguna pareja se juega junto a una isla. Todas arrancan en mar abierto (START), y cada
// brazo repite sus primeras ISLAND_SEEDS semillas sin las islas del mapa: si cambia más del 1 %, cae también por medida inválida
import { AMMO_LOT, AMMO_PRICE, CANNON_LEVELS, PlayerShipClass, POWER_PRICE, SHIP_CLASSES, TICK_RATE, UPGRADE_LEVELS } from '../constants';
import { GameEvent, Ship, Upgrades, World } from '../types';
import { createRng, distance, forward } from '../vec';
import { attack, maxHpFor, moveTo, selectAmmo, usePower } from '../world';
import { effectiveRange } from '../stats';
import { DT, emptyWorld, i2World, placeCaptain, placeGunboat, placeMerchant, placePirate, placePlayer, run } from '../__tests__/helpers';
import { T_FUERA, T_FUERA_COMMIT } from '../__tests__/t-fuera';

type Npc = 'pirate' | 'gunboat' | 'merchant' | 'captain';
type Store = 'none' | 'calibrated' | 'light' | 'powder';
interface Side {
  label: string;
  classId: PlayerShipClass;
  upgrades: Upgrades;
}

const N1: Upgrades = { cannons: 1, hull: 1, sails: 1 };
const N3: Upgrades = { cannons: 3, hull: 3, sails: 3 };
const SIDES: Side[] = [
  { label: 'Balandra N1', classId: 'sloop', upgrades: N1 },
  { label: 'Bergantín N1', classId: 'brig', upgrades: N1 },
  { label: 'Bergantín (cañones N2)', classId: 'brig', upgrades: { cannons: 2, hull: 1, sails: 1 } },
  { label: 'Bergantín N3', classId: 'brig', upgrades: N3 },
  { label: 'Fragata N1', classId: 'frigate', upgrades: N1 },
  { label: 'Fragata N3', classId: 'frigate', upgrades: N3 }
];
const DATA_SIDES: Side[] = [
  { label: 'Goleta N1', classId: 'schooner', upgrades: N1 },
  { label: 'Navío N3', classId: 'line', upgrades: N3 }
];
const SEEDS = Array.from({ length: 1000 }, (_, i) => i + 1);
const AMMO_COST = AMMO_PRICE / AMMO_LOT; // 15 por andanada
// O-354: el sitio del NPC en todas las parejas, el de la fila 3 de AC-286 (O-200): el borde de I3 está a 165 m, el de I4 a 213 y el
// límite del mapa a 200. Antes, todas menos la ligera contra la Cañonera arrancaban con el NPC en (260, −330), a 31 m del borde de I4
// (constants.ts: (250, −260), radio 40), y la isla cambiaba el combate: la Goleta N1 con ligera no hundía al pirata en 11 de 1 000
const START = { x: 0, z: -300 };
const ISLAND_SEEDS = SEEDS.slice(0, 100);
const NO_ISLANDS: World['islands'] = [];

interface Combat {
  time: number;
  loot: number; // recompensa + restos si lo hunde; 0 si no
  cost: number;
  capped: boolean; // O-200: llega al tope de 120 s sin que se hunda nadie (que se hunda el jugador es un final válido)
}

function equip(world: World, side: Side, x: number, z: number): Ship {
  const ship = placePlayer(world, 'a', x, z, 0);
  const p = world.players.get('a')!;
  p.ships = { [side.classId]: { ...side.upgrades } };
  p.activeShip = side.classId;
  ship.classId = side.classId;
  ship.maxHp = maxHpFor(side.classId, p);
  ship.hp = ship.maxHp;
  Object.assign(p.stock, { wind: 0, powder: 1, calibrated: 100, light: 100 });
  return ship;
}

// ¿Puede la ligera de este barco quedarse fuera del alcance del NPC? Más rápido que él y con alcance de más
function canKite(side: Side, npc: Npc): boolean {
  const npcStats = SHIP_CLASSES[npc];
  if (!npcStats.cannon) return false; // el mercante no dispara: no hace falta
  const speed = SHIP_CLASSES[side.classId].maxSpeed * UPGRADE_LEVELS.sails.multipliers[side.upgrades.sails - 1];
  const reach = effectiveRange(CANNON_LEVELS[side.upgrades.cannons - 1].range, 'light');
  return speed > npcStats.maxSpeed && reach > npcStats.cannon.range + 2;
}

function combat(seed: number, side: Side, npc: Npc, store: Store, islands = true): Combat {
  const world = npc === 'pirate' || npc === 'merchant' ? emptyWorld(seed) : i2World(seed);
  world.rng = createRng(seed * 7919 + 1);
  const kite = store === 'light' && canKite(side, npc);
  const keep = kite ? (SHIP_CLASSES[npc].cannon!.range + effectiveRange(CANNON_LEVELS[side.upgrades.cannons - 1].range, 'light')) / 2 : 0;
  // O-200: contra la Cañonera, la ligera que puede arranca como el bot de la fila 3 de AC-286 (ships-1-1-duels.test.ts, kiteGunboat):
  // la Cañonera primero, y el jugador ya en su órbita, al sur y de costado (rumbo π/2). Con cañones N1 la órbita es la de la fila 3,
  // 70 m. Antes, la Cañonera estaba en (260, −330) y la órbita pasaba por I4: la Balandra N1 no la hundía en 120 s (0 de 1 000) y la
  // pareja pasaba la cota sin medir nada. El resto arranca a 50 m, con el NPC en el mismo sitio (O-354)
  const row3 = kite && npc === 'gunboat';
  const { x, z } = START;
  const foeFirst = row3 ? placeGunboat(world, x, z) : null;
  const me = equip(world, side, x, z - (row3 ? keep : 50));
  if (row3) me.heading = Math.PI / 2;
  const foe = foeFirst ?? (npc === 'pirate' ? placePirate(world, x, z) : npc === 'gunboat' ? placeGunboat(world, x, z) : npc === 'captain' ? placeCaptain(world, x, z) : placeMerchant(world, x, z));
  if (npc === 'merchant') foe.ai!.state = 'route';
  // O-354: sin las islas, el mismo combate. Se quitan ya colocados los barcos: colocarlos en un mundo sin islas gasta otros números de
  // la semilla (la ruta del mercante, el sitio del pirata) y cambiaría el combate por eso, no por la isla
  if (!islands) world.islands = NO_ISLANDS;
  if (store === 'calibrated' || store === 'light') selectAmmo(world, 'a', store);
  if (store === 'powder') usePower(world, 'a', 'powder');
  attack(world, 'a', foe.id);
  const vmax = SHIP_CLASSES[side.classId].maxSpeed * UPGRADE_LEVELS.sails.multipliers[side.upgrades.sails - 1];
  let t = 0;
  let sunk = false;
  let died = false;
  let volleys = 0;
  while (t < 120 && !sunk && !died) {
    if (kite) {
      const d = distance(me.pos, foe.pos);
      const r = { x: (me.pos.x - foe.pos.x) / d, z: (me.pos.z - foe.pos.z) / d };
      const toward = forward(foe.heading);
      const vr = Math.max(-vmax, Math.min(vmax, foe.speed * (toward.x * r.x + toward.z * r.z) + (keep - d)));
      const vt = Math.sqrt(Math.max(0, vmax * vmax - vr * vr));
      const dir = { x: r.x * vr - r.z * vt, z: r.z * vr + r.x * vt };
      const n = Math.hypot(dir.x, dir.z) || 1;
      moveTo(world, 'a', { x: me.pos.x + (dir.x / n) * 30, z: me.pos.z + (dir.z / n) * 30 });
    }
    const events: GameEvent[] = run(world, DT);
    t += DT;
    for (const e of events) {
      if (e.type === 'volley' && e.shipId === me.id && e.am) volleys++;
      if (e.type === 'sunk' && e.shipId === foe.id) sunk = true;
      if (e.type === 'sunk' && e.shipId === me.id) died = true;
    }
    if (!kite && Math.round(t * TICK_RATE) % 10 === 0 && me.state === 'alive' && distance(me.pos, foe.pos) > 40) moveTo(world, 'a', foe.pos);
  }
  const stats = SHIP_CLASSES[npc];
  const cost = volleys * AMMO_COST + (store === 'powder' ? (1 - world.players.get('a')!.stock.powder) * POWER_PRICE : 0);
  return { time: t, loot: sunk && !died ? stats.reward + stats.wreck : 0, cost, capped: !sunk && !died };
}

// Medias de los 1 000 combates de una pareja con una variante
interface Measure {
  loot: number;
  cost: number;
  time: number;
  sunk: number;
  capped: number; // O-200: los combates que llegan al tope sin que se hunda nadie
  islands: number; // O-354: de las ISLAND_SEEDS, los combates que cambian sin las islas
}
function measure(side: Side, npc: Npc, store: Store): Measure {
  const r = SEEDS.map((s) => combat(s, side, npc, store));
  const mean = (f: (c: Combat) => number) => r.reduce((a, c) => a + f(c), 0) / r.length;
  const islands = ISLAND_SEEDS.filter((s, i) => {
    const w = combat(s, side, npc, store, false);
    return w.time !== r[i].time || w.loot !== r[i].loot || w.cost !== r[i].cost;
  }).length;
  return { loot: mean((c) => c.loot), cost: mean((c) => c.cost), time: mean((c) => c.time), sunk: r.filter((c) => c.loot > 0).length, capped: r.filter((c) => c.capped).length, islands };
}
// O-200: un combate que no acaba da ~0 de oro por segundo y pasaría la cota del 105 % sin medir nada. La pareja vale solo si en cada
// brazo llega al tope como mucho el 1 % de los combates; si no, el motivo (cae por medida inválida, nunca pasa)
const CAPPED_MAX = 0.01;
// O-354: ni mide lo que dice un combate que una isla frena o desvía, aunque hunda. En mar abierto, quitar las islas no cambia nada; el
// 1 % deja sitio al mercante que, al acabar de huir, vuelve a su ruta y pasa junto a una (3 de 1 000 como mucho, medido)
const ISLANDS_MAX = 0.01;
function invalid(base: Measure, w: Measure): string | null {
  const arms = [['sin el pertrecho', base], ['con él', w]] as const;
  const why = [
    ...arms.filter(([, m]) => m.capped > CAPPED_MAX * SEEDS.length).map(([k, m]) => `${k}, ${m.capped} de ${SEEDS.length} al tope de 120 s sin hundir`),
    ...arms.filter(([, m]) => m.islands > ISLANDS_MAX * ISLAND_SEEDS.length).map(([k, m]) => `${k}, ${m.islands} de ${ISLAND_SEEDS.length} cambian sin las islas`)
  ];
  return why.length ? `medida inválida (${why.join('; ')}; como mucho ${CAPPED_MAX * 100} %)` : null;
}
const net = (m: Measure) => m.loot - m.cost;
const perSecond = (m: Measure, outside: number) => net(m) / (m.time + outside);
const ratio = (w: Measure, b: Measure, outside: number) => perSecond(w, outside) / perSecond(b, outside);
// T*: con T_fuera < T*, el cambio pasa de 1,05. r(T) = Nw·(tb + T) / (Nb·(tw + T)) > 1,05 ⟺ T·(Nw − 1,05·Nb) > 1,05·Nb·tw − Nw·tb
function tStar(w: Measure, b: Measure): string {
  const slope = net(w) - 1.05 * net(b);
  const rhs = 1.05 * net(b) * w.time - net(w) * b.time;
  if (slope >= 0) return `falla con T > ${(rhs / slope).toFixed(1)} s`;
  const t = rhs / slope;
  return t <= 0 ? 'no falla con ningún T ≥ 0' : `${t.toFixed(1)} s`;
}

function pairs(sides: Side[], npcs: Npc[]) {
  const rows: { label: string; store: Store; ratio: number; invalid: string | null }[] = [];
  for (const side of sides) {
    for (const npc of npcs) {
      const base = measure(side, npc, 'none');
      for (const store of ['calibrated', 'light', 'powder'] as const) {
        const w = measure(side, npc, store);
        const game = ratio(w, base, T_FUERA);
        const bad = invalid(base, w);
        rows.push({ label: `${side.label} vs ${npc}`, store, ratio: game, invalid: bad });
        const pc = (x: number) => (x === Infinity ? '∞' : `${(x * 100).toFixed(0)} %`);
        console.log(
          `AC-287 ${side.label} vs ${npc}, ${store}${store === 'light' ? (canKite(side, npc) ? ' (fuera de su alcance)' : ' (sin kiting)') : ''}: por segundo de juego ${pc(game)} (sin ${perSecond(base, T_FUERA).toFixed(2)}, con ${perSecond(w, T_FUERA).toFixed(2)} oro/s) · por segundo de combate ${pc(ratio(w, base, 0))} · T* ${tStar(w, base)} · combate ${base.time.toFixed(1)} → ${w.time.toFixed(1)} s, gasto ${w.cost.toFixed(0)}, hundido ${base.sunk} → ${w.sunk}/1000, al tope ${base.capped} → ${w.capped}/1000, cambian sin las islas ${base.islands} → ${w.islands}/${ISLAND_SEEDS.length}${bad ? ` · ${bad.toUpperCase()}` : ''}`
        );
      }
    }
  }
  return rows;
}

describe('E21 — AC-287 (a): los pertrechos no aceleran la curva contra los NPC comunes', () => {
  test(`el oro neto por segundo de juego (T_fuera ${T_FUERA} s, ${T_FUERA_COMMIT}) con cada pertrecho es ≤ 1,05 × el de sin él, en las 18 parejas, y cada medida es válida (O-200 y O-354)`, () => {
    const rows = pairs(SIDES, ['pirate', 'gunboat', 'merchant']);
    expect(rows.filter((r) => r.invalid || r.ratio > 1.05).map((r) => `${r.label}, ${r.store}: ${r.invalid ?? `${(r.ratio * 100).toFixed(0)} %`}`)).toEqual([]);
  }, 1_200_000);

  test('dato, sin asertar (tampoco la validez de O-200 y O-354, que va al log): los NPC de evento (el Capitán), la Goleta y el Navío', () => {
    pairs(SIDES.filter((s) => s.label.endsWith('N3')), ['captain']);
    pairs(DATA_SIDES, ['pirate', 'gunboat', 'merchant']);
  }, 1_200_000);
});
