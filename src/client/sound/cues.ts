// Qué suena (E22, AC-298; GDD §18, «Qué suena»): los sucesos del juego que dan un sonido, y ninguno más. Puro
import type { GameEvent } from '../../game/types';

// Cañonazo, impacto, salpicadura, hundimiento y botín
export const SOUND_KINDS = ['cannon', 'hit', 'splash', 'sink', 'coin'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

export interface SoundCue {
  kind: SoundKind;
  own: boolean; // propio: la andanada que disparas o recibes, tu hundimiento y tu botín
  x: number;
  z: number;
}

// El sonido con el que empieza un suceso. El resultado de una andanada (resultKind) no sale de aquí: suena cuando se dibuja,
// y eso lo sabe el director de VFX (runtime.ts)
export function cueOf(e: GameEvent, myShipId: string | null, myPlayerId: string | null | undefined): SoundCue | null {
  switch (e.type) {
    case 'volley':
      return { kind: 'cannon', own: e.shipId === myShipId || e.targetId === myShipId, x: e.from.x, z: e.from.z };
    case 'sunk':
      return { kind: 'sink', own: e.shipId === myShipId, x: e.pos.x, z: e.pos.z };
    case 'loot':
      return e.playerId === myPlayerId && e.gold > 0 ? { kind: 'coin', own: true, x: e.pos.x, z: e.pos.z } : null;
    default:
      return null;
  }
}

// El resultado de una andanada: uno solo, acierten las balas que acierten
export const resultKind = (hits: number): SoundKind => (hits > 0 ? 'hit' : 'splash');
