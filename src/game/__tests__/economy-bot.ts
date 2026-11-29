// Bot "barco primero" de AC-60 (§10), compartido por economy.test.ts (mapa de la 1.0, en `npm test`), por el arnés de
// AC-173 (b) con el mapa de la 1.1 y 20 semillas (src/game/__map11__, `npm run test:map11`; producto, r11 d2814e1) y, con
// `line`, por el de AC-164 (AC-232 b)
import { CAPTAIN_CLASS, GUNBOAT_CLASS, MAP_1_0, MapDef, MAX_UPGRADE_LEVEL, PORT_POSITION, SHIP_MIN_LEVEL, TICK_RATE } from '../constants';
import { Player, Ship } from '../types';
import { distance } from '../vec';
import { addPlayer, attack, buy, cannonOf, createWorld, isInSafeZone, itemPrice, moveTo, PORT_UNDER_FIRE_TEXT, respawn, setRepair, shipOfPlayer, ShopItem } from '../world';
import { levelOf } from '../xp';
import { DT, run } from './helpers';

// Bot "barco primero" (AC-60): ataca al NPC más cercano, repara bajo el 40 %, no compra nada hasta poder
// pagar el Bergantín y, desde ahí, compra siempre lo más barato entre las mejoras de su barco activo y los barcos de la 1.0
// que no tiene (1.3; GDD §10, «Cómo encaja la 1.3»). Al comprar la Fragata pasa a ella, y el hito final es la Fragata con sus
// 6 mejoras: las del Bergantín que no compró antes se quedan sin comprar. No compra familias (solo aspecto). Con el Capitán
// pirata (H-305): no lo ataca, no entra a menos de 200 m de su guarida y, si el capitán lo elige, navega al puerto. Con la
// Cañonera (H-306): no la ataca mientras su cañón tenga menos alcance que ella (65 m), es decir, hasta Cañones N2.
// Con `line` (AC-164 en la 1.3, AC-232 b) sigue después de ese hito: compra el Navío en cuanto tiene el nivel 9 y 12 000 de
// oro, pasa a él y compra sus 6 mejoras, lo más barato primero, hasta 200 min. Hasta la Fragata con sus 6 mejoras hace lo
// mismo que sin `line`, así que esa columna es la de AC-60, semilla a semilla (el test de AC-164 lo comprueba)
const LAIR_AVOID = 200;
const DUEL_DISTANCE = 40; // el bot se mantiene a ≤ 40 m de su objetivo
const BOT_SHIPS = ['brig', 'frigate'] as const;
function nextItem(p: Player, line = false): ShopItem | null {
  if (!p.ships.brig) return { kind: 'ship', classId: 'brig' };
  const levels = p.ships[p.activeShip]!;
  const available: ShopItem[] = [
    ...(['cannons', 'hull', 'sails'] as const).filter((u) => levels[u] < MAX_UPGRADE_LEVEL).map((upgrade) => ({ kind: 'upgrade' as const, upgrade, level: levels[upgrade] + 1, ship: p.activeShip })),
    ...BOT_SHIPS.filter((c) => !p.ships[c]).map((classId) => ({ kind: 'ship' as const, classId }))
  ];
  const item = available.sort((x, y) => itemPrice(x) - itemPrice(y))[0] ?? null;
  // Con la Fragata y sus 6 mejoras no queda nada en la lista: el Navío, si el bot sigue (`line`) y aún no lo tiene
  return item ?? (line && !p.ships.line ? { kind: 'ship', classId: 'line' } : null);
}

// El oro y, para la Goleta y el Navío, el nivel que piden (SHIP_MIN_LEVEL, AC-162): el bot no va al puerto a por lo que el
// astillero le rechazaría
function canBuy(p: Player, item: ShopItem): boolean {
  const minLevel = item.kind === 'ship' ? SHIP_MIN_LEVEL[item.classId] : undefined;
  return p.gold >= itemPrice(item) && (minLevel === undefined || levelOf(p.xp) >= minLevel);
}

export function simulateShipFirst(seed: number, i2: boolean, map: MapDef = MAP_1_0, { line = false }: { line?: boolean } = {}) {
  const world = createWorld({ seed, i2, map });
  addPlayer(world, 'g', 'Bot');
  const p = world.players.get('g')!;
  let earned = 0;
  let t500 = Infinity;
  let tBrig = Infinity;
  let tAll = Infinity; // la Fragata con sus 6 mejoras, el hito de AC-60
  let tLevel9 = Infinity; // AC-164: el nivel del Navío (SHIP_MIN_LEVEL)
  let tLine = Infinity; // AC-164: el Navío comprado
  let tLineAll = Infinity; // AC-164: el Navío con sus 6 mejoras
  let underFire = 0; // compras rechazadas porque el puerto está bajo fuego (E20); el bot reintenta a los 0,5 s, como siempre
  let earnedAtBrig = 0;
  let captains = 0;
  let fled = 0;
  let minLair = Infinity;
  const seen = new Set<string>();
  const minutes = line ? 200 : 90;
  for (let tick = 1; tick <= minutes * 60 * TICK_RATE && (line ? tLineAll : tAll) === Infinity; tick++) {
    const t = tick * DT;
    if (tLevel9 === Infinity && levelOf(p.xp) >= SHIP_MIN_LEVEL.line!) tLevel9 = t;
    const cap = [...world.ships.values()].find((o) => o.classId === CAPTAIN_CLASS && o.state === 'alive');
    const lair = cap?.ai?.origin ?? null;
    if (cap && !seen.has(cap.id)) {
      seen.add(cap.id);
      captains++;
    }
    const own = shipOfPlayer(world, 'g')!;
    if (lair && own.state === 'alive') minLair = Math.min(minLair, distance(own.pos, lair));
    if (tick % 10 === 0) {
      const s = shipOfPlayer(world, 'g')!;
      if (s.state === 'dead') respawn(world, 'g');
      else if (s.state === 'alive' && cap && (cap.attackTargetId === s.id || distance(s.pos, lair!) < LAIR_AVOID) && !isInSafeZone(s.pos)) {
        // El capitán lo eligió o está cerca de su guarida: al puerto
        if (s.attackTargetId) fled++;
        s.attackTargetId = null;
        if (s.repairing) setRepair(world, 'g', false);
        if (!s.destination || distance(s.destination, PORT_POSITION) > 5) moveTo(world, 'g', PORT_POSITION);
      } else if (s.state === 'alive' && !s.repairing) {
        const item = nextItem(p, line);
        if (s.hp / s.maxHp < 0.4) setRepair(world, 'g', true);
        else if (item && canBuy(p, item)) {
          if (isInSafeZone(s.pos)) {
            const bought = buy(world, 'g', item);
            if (!bought.ok && bought.reason === PORT_UNDER_FIRE_TEXT) underFire++;
            if (item.kind === 'ship' && item.classId === 'brig') {
              tBrig = t;
              earnedAtBrig = earned;
            }
            if (tAll === Infinity && !nextItem(p)) tAll = t;
            if (bought.ok && item.kind === 'ship' && item.classId === 'line') tLine = t;
            if (line && p.ships.line && !nextItem(p, true)) tLineAll = t;
          } else {
            s.attackTargetId = null;
            if (!s.destination) moveTo(world, 'g', { x: 0, z: 0 });
          }
        } else {
          let best: Ship | null = null;
          for (const o of world.ships.values()) {
            if (o.kind === 'player' || o.state !== 'alive' || o.classId === CAPTAIN_CLASS) continue;
            if (o.classId === GUNBOAT_CLASS && cannonOf(world, s)!.range < cannonOf(world, o)!.range) continue;
            // Para dispararle tendría que acercarse a ≤ 40 m: nada a menos de 240 m de la guarida
            if (lair && distance(o.pos, lair) < LAIR_AVOID + DUEL_DISTANCE) continue;
            if (!best || distance(o.pos, s.pos) < distance(best.pos, s.pos)) best = o;
          }
          if (best) {
            if (s.attackTargetId !== best.id) attack(world, 'g', best.id);
            if (distance(s.pos, best.pos) > DUEL_DISTANCE) moveTo(world, 'g', best.pos);
          }
        }
      }
    }
    for (const e of run(world, DT)) {
      if (e.type === 'loot' && e.playerId === 'g') earned += e.gold;
    }
    if (t500 === Infinity && earned >= 500) t500 = t;
  }
  return { t500, tBrig, tAll, tLevel9, tLine, tLineAll, underFire, deaths: p.deaths, n1PerMin: earnedAtBrig / (tBrig / 60), captains, fled, minLair };
}
