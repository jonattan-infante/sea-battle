// La pantalla de niveles e insignias sin React (AC-190; GDD §14; ART-DIRECTION §12.11, D78): lo propio, lo que falta y los 20
// niveles en 5 grupos. Las cifras salen de LEVEL_XP, RANKS y SHIP_MIN_LEVEL, las del servidor y la tienda (AC-150, AC-162)
import { LEVEL_XP, MAX_LEVEL, RANKS, SHIP_CLASSES, SHIP_MIN_LEVEL } from '../game/constants';
import { levelOf, Rank, rankLabel, rankOf } from '../game/xp';

export const LEVELS_TITLE = 'Niveles e insignias';
export const LEVELS_HINT = `${LEVELS_TITLE} (N)`; // el title y el nombre accesible de lo que la abre (AC-190 a)

export const xpText = (xp: number) => `${xp.toLocaleString('es-ES')} XP`; // el formato del HUD: «1240 XP», «12.400 XP»
const missing = (xp: number) => (xp === 1 ? 'Te falta 1 XP' : `Te faltan ${xpText(xp)}`);

export function levelTitle(xp: number): string {
  const level = levelOf(xp);
  return `${rankLabel(rankOf(level))} · Nivel ${level}`;
}

export function nextLevelText(xp: number): string {
  const level = levelOf(xp);
  return level >= MAX_LEVEL ? 'Nivel máximo' : `${missing(LEVEL_XP[level] - xp)} para el nivel ${level + 1}`;
}

export function nextRankText(xp: number): string {
  const rank: number = rankOf(levelOf(xp));
  if (rank >= RANKS.length) return 'Rango máximo';
  const { label, fromLevel } = RANKS[rank]; // el siguiente: el rango r es RANKS[r − 1]
  return `${missing(LEVEL_XP[fromLevel - 1] - xp)} para ${label} (nivel ${fromLevel})`;
}

// Lo que pide la tienda con ese nivel (AC-162): «Goleta» en el 5 y «Navío de línea» en el 9
function unlockOf(level: number): string | null {
  const ship = Object.entries(SHIP_MIN_LEVEL).find(([, min]) => min === level)?.[0];
  return ship ? SHIP_CLASSES[ship].label : null;
}

export interface LevelCell {
  level: number;
  xp: string;
  state: 'past' | 'current' | 'next' | 'future';
  status: string | null; // «Estás aquí» en el actual y lo que falta en el siguiente
  unlock: string | null;
}

export interface LevelGroup {
  rank: Rank;
  label: string;
  range: string;
  cells: LevelCell[];
}

export function levelGroups(xp: number): LevelGroup[] {
  const mine = levelOf(xp);
  return RANKS.map(({ label, fromLevel }, i) => {
    const to = (RANKS[i + 1]?.fromLevel ?? MAX_LEVEL + 1) - 1;
    const cells = Array.from({ length: to - fromLevel + 1 }, (_, k): LevelCell => {
      const level = fromLevel + k;
      const need = LEVEL_XP[level - 1];
      const state = level < mine ? 'past' : level === mine ? 'current' : level === mine + 1 ? 'next' : 'future';
      const status = state === 'current' ? 'Estás aquí' : state === 'next' ? missing(need - xp) : null;
      return { level, xp: xpText(need), state, status, unlock: unlockOf(level) };
    });
    return { rank: (i + 1) as Rank, label, range: `Niveles ${fromLevel}–${to}`, cells };
  });
}
