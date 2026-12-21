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
