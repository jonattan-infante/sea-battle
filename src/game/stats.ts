// Cifras derivadas de las tablas de constants.ts que comparten la simulación y el cliente (AC-189: el coste de un NPC en el
// panel del objetivo). Sin estado al importarse: el cliente lo usa sin arrastrar world.ts, que construye el grafo de rutas
import {
  ACCURACY_CAP,
  AmmoId,
  AMMO_LOT,
  AMMO_PRICE,
  AMMO_STOCK_MAX,
  CALIBRATED_ACCURACY_BONUS,
  CANNON_LEVELS,
  CannonStats,
  LIGHT_DAMAGE_FACTOR,
  LIGHT_RANGE_BONUS,
  PlayerShipClass,
  POWDER_DAMAGE_FACTOR,
  POWER_IDS,
  POWER_LOT,
  POWER_PRICE,
  POWER_STOCK_MAX,
  PowerId,
  SHIP_CLASSES,
  StockId,
  UPGRADE_LEVELS
} from './constants';
import { ShipLevels, Upgrades } from './types';

// Los niveles de un barco recién comprado (AC-215) y de una clase que el jugador no tiene
export const BASE_LEVELS: Readonly<Upgrades> = Object.freeze({ cannons: 1, hull: 1, sails: 1 });

// Los niveles de un barco del jugador (1.3; GDD §11, Q34): cada barco tiene los suyos. Vale el Player del servidor y el
// PlayerView del cliente
export function levelsOf(player: { ships: ShipLevels }, classId: string): Readonly<Upgrades> {
  return player.ships[classId as PlayerShipClass] ?? BASE_LEVELS;
}

// Los del barco activo: lo que leen el cañón, la vida máxima, la velocidad, el círculo de alcance y la marca de peligro
export function activeLevels(player: { ships: ShipLevels; activeShip: string }): Readonly<Upgrades> {
  return levelsOf(player, player.activeShip);
}

// Vida máxima de una clase con su casco (§11); sin jugador (un NPC), la de la tabla
export function maxHpFor(classId: string, player: { ships: ShipLevels } | undefined): number {
  const mult = player ? UPGRADE_LEVELS.hull.multipliers[levelsOf(player, classId).hull - 1] : 1;
  return Math.round(SHIP_CLASSES[classId].maxHp * mult);
}

// Daño medio por segundo (§7): una andanada de cannonsPerSide balas por recarga, cada una con su precisión. El servidor
// tira cada bala (rollHits en world.ts); esto es su media
function dpsOf(cannonsPerSide: number, cannon: CannonStats): number {
  return (cannonsPerSide * cannon.damage * cannon.accuracy) / cannon.reload;
}

// AC-189: la marca de peligro sale con un coste de más de la mitad de la vida máxima propia
export const DANGER_COST = 0.5;

// Coste de hundir un NPC en solitario (AC-189), en fracción de la vida máxima propia: el daño que hace el NPC mientras se le
// hunde, con el barco activo y sus mejoras. Es un intercambio de andanadas sin reparar ni kiting, con las
// tablas y no con la vida actual, así que solo cambia con el barco o las mejoras. 0 si el NPC no dispara o el cliente no
// conoce su clase
export function soloSinkCost(npcClassId: string, player: { activeShip: string; ships: ShipLevels }): number {
  const npc = SHIP_CLASSES[npcClassId];
  if (!npc?.cannon) return 0;
  const own = SHIP_CLASSES[player.activeShip];
  const ownDps = dpsOf(own.cannonsPerSide, CANNON_LEVELS[activeLevels(player).cannons - 1]);
  const sinkTime = maxHpFor(npcClassId, undefined) / ownDps;
  return (dpsOf(npc.cannonsPerSide, npc.cannon) * sinkTime) / maxHpFor(player.activeShip, player);
}

export function marksDanger(cost: number): boolean {
  return cost > DANGER_COST;
}

export function tooStrong(npcClassId: string, player: { activeShip: string; ships: ShipLevels }): boolean {
  return marksDanger(soloSinkCost(npcClassId, player));
}

// ---- Pertrechos (1.4; GDD §7b) ----
// Las cifras de una andanada con la munición y la Pólvora fina. Las comparten la simulación (updateCombat), la tienda y el
// HUD del cliente, y los tests de balance recalculan con ellas la tabla de DPS de §7b (AC-286 b)

export const isPower = (id: StockId): id is PowerId => (POWER_IDS as readonly string[]).includes(id);

// Precio, cargas por lote y tope de cada pertrecho (GDD §7b, «Catálogo»)
export const stockPrice = (id: StockId): number => (isPower(id) ? POWER_PRICE : AMMO_PRICE);
export const stockLot = (id: StockId): number => (isPower(id) ? POWER_LOT : AMMO_LOT);
export const stockMax = (id: StockId): number => (isPower(id) ? POWER_STOCK_MAX : AMMO_STOCK_MAX);

// Daño por bala: round(daño del cañón × 1,25 con Pólvora × 0,8 con Bala ligera), una sola vez al final (GDD §7b, «Daño y
// redondeo»). Con Pólvora y Bala ligera, el de la rasa
export function volleyDamage(cannonDamage: number, ammo: AmmoId, powder: boolean): number {
  return Math.round(cannonDamage * (powder ? POWDER_DAMAGE_FACTOR : 1) * (ammo === 'light' ? LIGHT_DAMAGE_FACTOR : 1));
}

// Precisión por bala: +15 puntos con la Bala calibrada, con tope de 95 %; la del cañón con las demás. El modelo de §7 no
// cambia: no depende de la distancia (AC-272 a)
export function volleyAccuracy(cannonAccuracy: number, ammo: AmmoId): number {
  return ammo === 'calibrated' ? Math.min(ACCURACY_CAP, cannonAccuracy + CALIBRATED_ACCURACY_BONUS) : cannonAccuracy;
}

// Alcance efectivo, el de la munición cargada: +15 m con la Bala ligera. El encuadre de la cámara y la marca de peligro
// usan el del cañón sin munición especial (GDD §7b, «Reglas»)
export function effectiveRange(cannonRange: number, ammo: AmmoId): number {
  return cannonRange + (ammo === 'light' ? LIGHT_RANGE_BONUS : 0);
}
