// AC-300 (c): el volumen y el silencio, guardados en su propia clave y con su versión. `sea-battle-options` no se toca
import { DEFAULT_OPTIONS, OPTIONS_KEY, parseOptions, serializeOptions } from '../../options';
import { DEFAULT_SOUND, loadSound, masterGain, parseSound, saveSound, serializeSound, SOUND_KEY, VOLUMES } from '../settings';

const memory = (seed: Record<string, string> = {}) => {
  const data = new Map(Object.entries(seed));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};
const blocked = {
  getItem: (): string | null => {
    throw new Error('bloqueado');
  },
  setItem: () => {
    throw new Error('lleno');
  }
};

describe('AC-300 (c): lo que se guarda del sonido', () => {
  test('sin nada guardado: con sonido y 60', () => {
    expect(DEFAULT_SOUND).toEqual({ on: true, volume: 60 });
    expect(parseSound(null)).toEqual(DEFAULT_SOUND);
    expect(loadSound(memory())).toEqual(DEFAULT_SOUND);
  });

  test('de 10 a 100, de 10 en 10, con sonido y sin él: lo guardado vuelve igual', () => {
    expect(VOLUMES).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    for (const volume of VOLUMES) {
      for (const on of [true, false]) {
        const store = memory();
        saveSound({ on, volume }, store);
        expect(loadSound(store)).toEqual({ on, volume });
        expect(JSON.parse(store.data.get(SOUND_KEY)!)).toEqual({ v: 1, on, volume });
      }
    }
  });

  test.each([
    ['no es JSON', '{'],
    ['null', 'null'],
    ['lista', '[]'],
    ['un número', '60'],
    ['otra versión', '{"v":2,"on":true,"volume":30}'],
    ['sin versión', '{"on":true,"volume":30}'],
    ['un campo de más', '{"v":1,"on":true,"volume":30,"music":10}'],
    ['volumen 0', '{"v":1,"on":true,"volume":0}'],
    ['volumen 110', '{"v":1,"on":true,"volume":110}'],
    ['volumen 35', '{"v":1,"on":true,"volume":35}'],
    ['volumen en texto', '{"v":1,"on":true,"volume":"30"}'],
    ['on en número', '{"v":1,"on":1,"volume":30}']
  ])('un valor roto (%s) da los de partida', (_name, raw) => {
    expect(parseSound(raw)).toEqual(DEFAULT_SOUND);
  });

  test('sin almacenamiento, o bloqueado, no lanza y da los de partida', () => {
    expect(loadSound(undefined)).toEqual(DEFAULT_SOUND);
    expect(loadSound(blocked)).toEqual(DEFAULT_SOUND);
    expect(() => saveSound({ on: false, volume: 10 }, undefined)).not.toThrow();
    expect(() => saveSound({ on: false, volume: 10 }, blocked)).not.toThrow();
  });

  test('guardar el sonido no cambia ni un byte de sea-battle-options, que sigue leyéndose', () => {
    const before = serializeOptions({ ...DEFAULT_OPTIONS, camera: 'free' });
    const store = memory({ [OPTIONS_KEY]: before });
    saveSound({ on: false, volume: 100 }, store);
    expect(SOUND_KEY).toBe('sea-battle-sound');
    expect(store.data.get(OPTIONS_KEY)).toBe(before);
    expect(parseOptions(store.data.get(OPTIONS_KEY)!).camera).toBe('free');
    expect([...store.data.keys()].sort()).toEqual([OPTIONS_KEY, SOUND_KEY]);
  });

  test('ganancia general: (volumen / 100)², y 0 en silencio (GDD §18, «Mezcla»)', () => {
    expect(masterGain({ on: true, volume: 100 })).toBe(1);
    expect(masterGain({ on: true, volume: 60 })).toBeCloseTo(0.36, 10);
    expect(masterGain({ on: true, volume: 10 })).toBeCloseTo(0.01, 10);
    expect(masterGain({ on: false, volume: 100 })).toBe(0);
    expect(serializeSound(DEFAULT_SOUND)).toBe('{"v":1,"on":true,"volume":60}');
  });
});
