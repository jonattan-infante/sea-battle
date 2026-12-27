import { GALLEON_ROUTE, MapDef, NO_FAMILY, PlayerShipClass, TICK_RATE } from '../constants';
import { GameEvent, Player, Ship, ShipLevels, Upgrades, World } from '../types';
import { addPlayer, createWorld, drainEvents, PlayerSeed, shipOfPlayer, spawnCaptain, spawnGalleon, spawnGunboat, spawnMerchant, spawnPirate, step } from '../world';

// Progreso con las mejoras de la 1.2, que eran del jugador: cada barco con los mismos niveles, la regla de la migración de
// la 1.3 (Q35), y sin familia
export function sameLevels(gold: number, upgrades: Upgrades, ownedShips: PlayerShipClass[], activeShip: PlayerShipClass): PlayerSeed {
  const ships: ShipLevels = {};
  for (const classId of ownedShips) ships[classId] = { ...upgrades };
  return { gold, ships, activeShip, families: [], family: NO_FAMILY };
}

// El jugador navega `classId`, que pasa a ser su único barco, con estos niveles (lo que hacían los tests de la 1.2 al fijar
// upgrades, ownedShips y activeShip)
export function onlyShip(player: Player, classId: PlayerShipClass, levels: Upgrades): void {
  player.ships = { [classId]: { ...levels } };
  player.activeShip = classId;
}

export const DT = 1 / TICK_RATE;

export function emptyWorld(seed = 42): World {
  return createWorld({ seed, spawnNpcs: false });
}

// Mundo vacío con el I2 encendido (AC-187): el Capitán pirata solo aparece con él
export function i2World(seed = 42): World {
  return createWorld({ seed, spawnNpcs: false, i2: true });
}

// Mundo vacío con el Galeón del tesoro encendido (AC-306): `wait`, los segundos hasta que sale; sin él, solo sale a mano
export function galleonWorld(seed = 42, wait = Infinity, map?: MapDef): World {
  return createWorld({ seed, spawnNpcs: false, galleon: wait, map });
}

export function run(world: World, seconds: number, onTick?: (w: World) => void): GameEvent[] {
  const events: GameEvent[] = [];
  const ticks = Math.round(seconds * TICK_RATE);
  for (let i = 0; i < ticks; i++) {
    step(world, DT);
    events.push(...drainEvents(world));
    onTick?.(world);
  }
  return events;
}

export function runUntil(world: World, maxSeconds: number, done: (w: World) => boolean): number {
  const ticks = Math.round(maxSeconds * TICK_RATE);
  for (let i = 0; i < ticks; i++) {
    step(world, DT);
    drainEvents(world);
    if (done(world)) return (i + 1) * DT;
  }
  return Infinity;
}

// Jugador colocado en (x, z) sin protección, mirando a `heading`
export function placePlayer(world: World, id: string, x: number, z: number, heading = 0): Ship {
  addPlayer(world, id, id);
  const ship = shipOfPlayer(world, id)!;
  ship.pos = { x, z };
  ship.heading = heading;
  ship.protectedUntil = 0;
  return ship;
}

export function placePirate(world: World, x: number, z: number, heading = 0): Ship {
  const ship = spawnPirate(world, 0);
  ship.pos = { x, z };
  ship.heading = heading;
  ship.ai!.origin = { x, z };
  ship.ai!.wait = 999;
  ship.destination = null;
  ship.path = [];
  return ship;
}

// Capitán con su guarida en (x, z), en patrulla y sin moverse hasta que vea a alguien
export function placeCaptain(world: World, x: number, z: number, heading = 0): Ship {
  const ship = spawnCaptain(world, { x, z });
  if (!ship) throw new Error('No se pudo colocar el capitán');
  ship.heading = heading;
  ship.ai!.wait = 999;
  ship.destination = null;
  ship.path = [];
  return ship;
}

// Galeón del tesoro en el punto k de su ruta, al empezar la vuelta y ya a su velocidad de crucero
export function placeGalleon(world: World, k: number): Ship {
  const ship = spawnGalleon(world, GALLEON_ROUTE[k]);
  if (!ship) throw new Error('No se pudo colocar el Galeón: ¿apagado, o ya hay uno?');
  ship.speed = 5;
  return ship;
}

// Cañonera con su origen en (x, z) y el sector de ese punto, en patrulla y sin moverse hasta que vea a alguien. Necesita
// el I2 encendido (AC-187)
export function placeGunboat(world: World, x: number, z: number, heading = 0): Ship {
  const ship = spawnGunboat(world, x > 0 ? (z < 0 ? 0 : 3) : z < 0 ? 1 : 2);
  if (!ship) throw new Error('No se pudo colocar la cañonera: ¿I2 apagado?');
  ship.pos = { x, z };
  ship.heading = heading;
  ship.ai!.origin = { x, z };
  ship.ai!.wait = 999;
  ship.destination = null;
  ship.path = [];
  return ship;
}

export function placeMerchant(world: World, x: number, z: number, heading = 0): Ship {
  const ship = spawnMerchant(world);
  ship.pos = { x, z };
  ship.heading = heading;
  ship.destination = null;
  ship.path = [];
  return ship;
}

// Blanco inmóvil y sin IA (para medir cadencias y daño)
export function dummy(world: World, x: number, z: number, hp = 1e9): Ship {
  const ship = placeMerchant(world, x, z);
  ship.ai = null;
  ship.hp = hp;
  ship.maxHp = hp;
  return ship;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
