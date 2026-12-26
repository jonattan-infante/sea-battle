// El volumen y el silencio (E22, AC-300; GDD §18, «Reglas»): del navegador, como la cámara y las teclas, pero en su propia
// clave. El registro de options.ts se descarta entero si trae un campo de más, así que ahí no se puede añadir nada
export interface SoundSettings {
  on: boolean;
  volume: number; // de 10 a 100, de 10 en 10
}

export const SOUND_KEY = 'sea-battle-sound';
const VERSION = 1;
export const VOLUMES: readonly number[] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
export const DEFAULT_SOUND: SoundSettings = { on: true, volume: 60 };

// El volumen que pone una tecla con el foco en «Volumen» (ART-DIRECTION §20.9): ↑ y → suben un paso, ↓ y ← lo bajan, e Inicio y
// Fin van a los extremos. `key` es el e.key. null: no es una tecla del volumen, y sigue su camino al juego
export function volumeForKey(key: string, volume: number): number | null {
  switch (key) {
    case 'ArrowUp':
    case 'ArrowRight':
      return stepVolume(volume, 1);
    case 'ArrowDown':
    case 'ArrowLeft':
      return stepVolume(volume, -1);
    case 'Home':
      return VOLUMES[0];
    case 'End':
      return VOLUMES[VOLUMES.length - 1];
    default:
      return null;
  }
}

// Un paso más o menos, sin pasar de los extremos
export function stepVolume(volume: number, dir: 1 | -1): number {
  return VOLUMES[VOLUMES.indexOf(volume) + dir] ?? volume;
}

export type SoundStorage = Pick<Storage, 'getItem' | 'setItem'>;

// Lo que no se entiende (roto, de otra versión o con un campo que esta no conoce) se descarta entero, sin aviso
export function parseSound(raw: string | null): SoundSettings {
  if (raw === null) return DEFAULT_SOUND;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return DEFAULT_SOUND;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return DEFAULT_SOUND;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== 3 || o.v !== VERSION || typeof o.on !== 'boolean' || !VOLUMES.includes(o.volume as number)) return DEFAULT_SOUND;
  return { on: o.on, volume: o.volume as number };
}

export function serializeSound(s: SoundSettings): string {
  return JSON.stringify({ v: VERSION, on: s.on, volume: s.volume });
}

export function loadSound(storage: SoundStorage | undefined): SoundSettings {
  try {
    return parseSound(storage ? storage.getItem(SOUND_KEY) : null);
  } catch {
    return DEFAULT_SOUND;
  }
}

export function saveSound(s: SoundSettings, storage: SoundStorage | undefined): void {
  try {
    storage?.setItem(SOUND_KEY, serializeSound(s));
  } catch {
    // sin almacenamiento, la elección vale hasta recargar
  }
}

// La ganancia general: al cuadrado, para que cada paso del volumen se note parecido
export function masterGain(s: SoundSettings): number {
  return s.on ? (s.volume / 100) ** 2 : 0;
}
