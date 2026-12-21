// El sonido para el panel de Opciones (E22, AC-300): lo que eligió el jugador, guardado en el navegador, y las 3 cosas que puede
// hacer su control. Solo cambia por una acción del jugador, nunca porque algo suene: un sonido no repinta React (AC-303 b)
import { create } from 'zustand';
import { SoundEngine } from './engine';
import { DEFAULT_SOUND, loadSound, saveSound, SoundSettings, SoundStorage, VOLUMES } from './settings';

interface SoundState extends SoundSettings {
  setOn: (on: boolean) => void; // al silenciar calla también lo que ya suena; el volumen se conserva
  setVolume: (volume: number) => void; // uno de VOLUMES; aplica y guarda, sin sonar
  testSound: () => void; // 1 cañonazo al volumen de ahora, para ajustarlo de oído; silenciado, nada
}

let storage: SoundStorage | undefined;
let engine: SoundEngine | null = null;

export const useSound = create<SoundState>((set, get) => {
  const change = (next: Partial<SoundSettings>) => {
    set(next);
    const { on, volume } = get();
    saveSound({ on, volume }, storage);
    engine?.setMix({ on, volume });
  };
  return {
    ...DEFAULT_SOUND,
    setOn: (on) => {
      if (on !== get().on) change({ on });
    },
    setVolume: (volume) => {
      if (volume !== get().volume && VOLUMES.includes(volume)) change({ volume });
    },
    testSound: () => {
      if (get().on) engine?.play('cannon', true, 0);
    }
  };
});

// Al entrar en el juego: prepara los 5 sonidos (una vez por página) y lee lo guardado
export function startSound(from: SoundStorage | undefined): SoundEngine {
  storage = from;
  const settings = loadSound(from);
  useSound.setState(settings);
  engine = new SoundEngine(settings);
  return engine;
}
