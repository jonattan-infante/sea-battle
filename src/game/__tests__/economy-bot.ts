// Bot "barco primero" de AC-60 (§10), compartido por economy.test.ts (mapa de la 1.0, en `npm test`), por el arnés de
// AC-173 (b) con el mapa de la 1.1 y 20 semillas (src/game/__map11__, `npm run test:map11`; producto, r11 d2814e1) y, con
// `line`, por el de AC-164 (AC-232 b)
import { CAPTAIN_CLASS, GALLEON_CLASS, GUNBOAT_CLASS, MAP_1_0, PlayerShipClass, UNDER_FIRE_WINDOW, MapDef, MAX_UPGRADE_LEVEL, PORT_POSITION, SHIP_MIN_LEVEL, TICK_RATE } from '../constants';
import { Player, Ship } from '../types';
import { distance } from '../vec';
import { addPlayer, attack, buy, cannonOf, createWorld, isInSafeZone, itemPrice, moveTo, PORT_UNDER_FIRE_TEXT, respawn, selectAmmo, setRepair, shipOfPlayer, ShopItem } from '../world';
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
// mismo que sin `line`, así que esa columna es la de AC-60, semilla a semilla (el test de AC-164 lo comprueba).
// Con `spend` (AC-288, 1.4; política de producto del 2026-11-29): carga la Bala calibrada en cada combate mientras le queden
// cargas y, cuando se queda sin ellas, su siguiente compra es un lote de calibrada, antes que la mejora o el barco que tocaba.
// Sin `spend` no cambia nada: ac60-pinned-curve.test.ts lo fija al tick.
// Con `galleon` (AC-168 b, 1.6), el Galeón del tesoro encendido con esa espera en s. El bot no lo elige como objetivo ni se
// aparta de él (no ataca a quien no le ha hecho daño), y tiene su propio azar: la curva sale igual al tick.
// T_fuera (AC-287 a, 1.4; producto, 2026-11-29, «cómo se cuenta T_fuera»): por clase, los segundos jugados con ella menos
// los de combate, entre los NPC hundidos con ella. Combate: los tramos de fuego contra cada NPC que acaba hundido por el bot,
// todos, cortados por una pausa de ≥ UNDER_FIRE_WINDOW (la ventana «bajo fuego» del juego, importada) sin dispararle; cada
// tramo va de su primera andanada a la última (el último, al hundimiento), es de la clase que disparó, y los de una clase se
// unen en el tiempo (el bot dispara a varios NPC a la vez). El fuego contra un NPC que no acaba hundido es tiempo fuera.
// Solo observa: no cambia ninguna decisión del bot. `frigateN3` es la Fragata desde que tiene sus 6 mejoras (el hito de
// AC-60) hasta el Navío, que solo juega el bot con `line` (AC-164). Las pausas de 8 y 20 s van al log, sin cota
export type OutsideKey = PlayerShipClass | 'frigateN3';
export const OUTSIDE_PAUSES = [UNDER_FIRE_WINDOW, 8, 20] as const;
export interface Outside {
  played: Partial<Record<OutsideKey, number>>; // s jugados con cada clase
  sunk: Partial<Record<OutsideKey, number>>; // NPC hundidos por el bot con cada clase
  spans: Record<number, Partial<Record<OutsideKey, [number, number][]>>>; // por pausa, los tramos de combate de cada clase
  crossings: Record<number, number>; // por pausa, tramos con andanadas de 2 clases (un cambio de barco dentro)
}
export function unionLength(spans: [number, number][]): number {
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}
export function tOutside(o: Outside, key: OutsideKey, pause: number = UNDER_FIRE_WINDOW): number {
  const sunk = o.sunk[key] ?? 0;
  return sunk > 0 ? ((o.played[key] ?? 0) - unionLength(o.spans[pause][key] ?? [])) / sunk : Infinity;
}
export const AC60_MINUTES = 90; // el tope de la corrida sin `line`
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

export function simulateShipFirst(seed: number, i2: boolean, map: MapDef = MAP_1_0, { line = false, spend = false, galleon }: { line?: boolean; spend?: boolean; galleon?: number } = {}) {
  const world = createWorld({ seed, i2, map, galleon });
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
  let galleons = 0; // AC-168 (b): Galeones que salieron
  let galleonVolleys = 0; // andanadas contra él o de él: con el bot, ninguna
  let fled = 0;
  let minLair = Infinity;
  let lots = 0; // AC-288: lotes de calibrada comprados
  let volleysSpent = 0; // AC-288: andanadas de calibrada lanzadas
  // AC-287 (a): T_fuera por clase
  const outside: Outside = { played: {}, sunk: {}, spans: Object.fromEntries(OUTSIDE_PAUSES.map((q) => [q, {}])), crossings: Object.fromEntries(OUTSIDE_PAUSES.map((q) => [q, 0])) };
  const fire = new Map<string, [number, OutsideKey][]>(); // NPC → las andanadas del bot contra él, con su clase
  let lastBuy = 'nada'; // AC-288: el último hito (barco o mejora) comprado, para la semilla que no llega
  const seen = new Set<string>();
  const minutes = line ? 200 : AC60_MINUTES;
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
        const item: ShopItem | null = spend && p.stock.calibrated < 1 ? { kind: 'stock', id: 'calibrated' } : nextItem(p, line);
        if (s.hp / s.maxHp < 0.4) setRepair(world, 'g', true);
        else if (item && canBuy(p, item)) {
          if (isInSafeZone(s.pos)) {
            const bought = buy(world, 'g', item);
            if (!bought.ok && bought.reason === PORT_UNDER_FIRE_TEXT) underFire++;
            if (bought.ok && item.kind === 'stock') lots++;
            if (bought.ok && (item.kind === 'ship' || item.kind === 'upgrade')) lastBuy = `${item.kind === 'ship' ? item.classId : `${item.ship} ${item.upgrade}:${item.level}`} a los ${(t / 60).toFixed(1)} min`;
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
            if (o.kind === 'player' || o.state !== 'alive' || o.classId === CAPTAIN_CLASS || o.classId === GALLEON_CLASS) continue;
            if (o.classId === GUNBOAT_CLASS && cannonOf(world, s)!.range < cannonOf(world, o)!.range) continue;
            // Para dispararle tendría que acercarse a ≤ 40 m: nada a menos de 240 m de la guarida
            if (lair && distance(o.pos, lair) < LAIR_AVOID + DUEL_DISTANCE) continue;
            if (!best || distance(o.pos, s.pos) < distance(best.pos, s.pos)) best = o;
          }
          if (best) {
            if (s.attackTargetId !== best.id) attack(world, 'g', best.id);
            if (spend && p.ammo === 'normal' && p.stock.calibrated >= 1) selectAmmo(world, 'g', 'calibrated');
            if (distance(s.pos, best.pos) > DUEL_DISTANCE) moveTo(world, 'g', best.pos);
          }
        }
      }
    }
    const key: OutsideKey = p.activeShip === 'frigate' && tAll !== Infinity ? 'frigateN3' : p.activeShip;
    outside.played[key] = (outside.played[key] ?? 0) + DT;
    for (const e of run(world, DT)) {
      if (e.type === 'loot' && e.playerId === 'g') earned += e.gold;
      if (e.type === 'galleon') galleons++;
      if (e.type === 'volley' && [e.shipId, e.targetId].some((id) => world.ships.get(id)?.classId === GALLEON_CLASS)) galleonVolleys++;
      if (e.type === 'volley' && e.am === 'c' && e.shipId === own.id) volleysSpent++;
      if (e.type === 'volley' && e.shipId === own.id && world.ships.get(e.targetId)?.kind !== 'player') {
        const list = fire.get(e.targetId) ?? [];
        list.push([t, key]);
        fire.set(e.targetId, list);
      }
      if (e.type === 'sunk') {
        const list = fire.get(e.shipId);
        fire.delete(e.shipId);
        if (e.byShipId !== own.id || !list) continue;
        outside.sunk[key] = (outside.sunk[key] ?? 0) + 1;
        for (const pause of OUTSIDE_PAUSES) {
          // Tramos: [primera andanada, última] con pausas < pause entre andanadas; el último acaba en el hundimiento
          let start = 0;
          for (let i = 1; i <= list.length; i++) {
            if (i < list.length && list[i][0] - list[i - 1][0] < pause) continue;
            const stretch = list.slice(start, i);
            const cls = stretch[0][1];
            if (stretch.some(([, k]) => k !== cls) || (i === list.length && key !== cls)) outside.crossings[pause]++;
            const spans = (outside.spans[pause][cls] ??= []);
            spans.push([stretch[0][0], i === list.length ? t : stretch[stretch.length - 1][0]]);
            start = i;
          }
        }
      }
    }
    if (t500 === Infinity && earned >= 500) t500 = t;
  }
  return { t500, tBrig, tAll, tLevel9, tLine, tLineAll, underFire, deaths: p.deaths, n1PerMin: earnedAtBrig / (tBrig / 60), captains, galleons, galleonVolleys, fled, minLair, lots, volleysSpent, outside, lastBuy };
}
