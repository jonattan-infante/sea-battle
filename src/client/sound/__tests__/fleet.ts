// El combate más ruidoso del juego, para AC-299 (b) y para sonidos.wav: 20 jugadores y los 13 NPC que disparan con el I2 (8
// piratas, 4 cañoneras y el Capitán), todos a ≤ 200 m del que escucha, con la simulación del servidor y semilla fija.
// Nadie se hunde (la vida es enorme), así que todos disparan de principio a fin.
// Sin `spread`, todos abren fuego a la vez y sus salvas siguen juntas: el peor pico, con silencio entre medias. Con él, cada
// barco empieza en un punto cualquiera de su recarga, como en una partida: el tope de 12 trabaja sin parar
import { placeCaptain, placePirate, placePlayer, DT, i2World } from '../../../game/__tests__/helpers';
import { TICK_RATE } from '../../../game/constants';
import { GameEvent, Ship } from '../../../game/types';
import { attack, cannonOf, drainEvents, spawnGunboat, step } from '../../../game/world';
import { createRng } from '../../../game/vec';
import { cueOf, resultKind, SoundCue } from '../cues';

export interface TimedCue extends SoundCue {
  t: number; // s
}
const CENTER = { x: 0, z: 330 }; // mar abierto, fuera de la zona segura
const LISTENER = 'p0';
const WARM_UP = 5; // s de combate antes de escuchar, con `spread`: la recarga más larga, la de la Cañonera

export function fleetCombat(seconds: number, { spread = false, seed = 7 } = {}): { cues: TimedCue[]; center: { x: number; z: number }; volleys: number; ships: number; farthest: number } {
  const world = i2World(seed);
  const ships: Ship[] = [];
  // Un jugador en el centro y los otros 32 en 3 corros, a ≥ 25 m unos de otros
  const spot = (i: number) => {
    if (i === 0) return CENTER;
    const ring = i <= 8 ? { n: 8, k: i - 1, r: 45 } : i <= 18 ? { n: 10, k: i - 9, r: 90 } : { n: 14, k: i - 19, r: 135 };
    const a = (2 * Math.PI * ring.k) / ring.n;
    return { x: CENTER.x + Math.cos(a) * ring.r, z: CENTER.z + Math.sin(a) * ring.r };
  };
  const npcAt = new Set([2, 4, 6, 8, 10, 13, 16, 19, 21, 23, 25, 27, 29]); // 13 puestos, repartidos por los 3 corros
  let npcs = 0;
  let players = 0;
  for (let i = 0; i < 33; i++) {
    const at = spot(i);
    let ship: Ship;
    if (!npcAt.has(i)) {
      ship = placePlayer(world, `p${players++}`, at.x, at.z);
      world.players.get(ship.ownerId!)!.ships.sloop!.cannons = 3; // recarga de 3 s, la más corta
    } else {
      ship = npcs < 8 ? placePirate(world, at.x, at.z) : npcs < 12 ? spawnGunboat(world, npcs - 8)! : placeCaptain(world, at.x, at.z);
      ship.pos = { ...at };
      ship.ai!.origin = { ...at };
      ship.destination = null;
      ship.path = [];
      ship.holdPosition = true;
      ship.anchored = true;
      npcs++;
    }
    ship.hp = ship.maxHp = 1e9;
    ships.push(ship);
  }
  const own = ships[0].id;
  // Cada jugador ataca al barco más cercano que puede; los NPC eligen solos
  for (const s of ships) {
    if (!s.ownerId) continue;
    const near = ships.filter((o) => o !== s).sort((a, b) => Math.hypot(a.pos.x - s.pos.x, a.pos.z - s.pos.z) - Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z));
    for (const o of near) if (attack(world, s.ownerId, o.id).ok) break;
  }
  const dice = createRng(seed);
  if (spread) for (const s of ships) s.reload = dice() * cannonOf(world, s)!.reload; // la de los jugadores, 3 s
  const cues: TimedCue[] = [];
  let volleys = 0;
  let farthest = 0;
  const hear = (e: GameEvent, t: number) => {
    if (e.type === 'volley') volleys++;
    const cue = cueOf(e, own, LISTENER) ?? (e.type === 'impact' ? { kind: resultKind(e.hits), own: e.shipId === own || e.byShipId === own, x: e.pos.x, z: e.pos.z } : null);
    if (!cue) return;
    farthest = Math.max(farthest, Math.hypot(cue.x - CENTER.x, cue.z - CENTER.z));
    cues.push({ ...cue, t });
  };
  const from = spread ? WARM_UP : 0;
  for (let i = 0; i < Math.round((from + seconds) * TICK_RATE); i++) {
    step(world, DT);
    for (const e of drainEvents(world)) if (world.time > from) hear(e, world.time - from);
  }
  return { cues, center: CENTER, volleys, ships: ships.length, farthest };
}
