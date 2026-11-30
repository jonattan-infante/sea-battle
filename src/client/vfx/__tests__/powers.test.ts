// VFX-SPEC §17 (1.4): la intensidad del barco potenciado (entrada, salida y últimos 3 s, D133), los halos (D131), el arco de
// la Bala ligera y el presupuesto de las estelas (§17.5)
import { fadedPowerLevel, halosOf, newPowerFade, PowerFade, powerLevel, specialTrail, volleyArc } from '../powers';

describe('§17.0: la intensidad de un poder', () => {
  const end = 115; // activado en 100
  test('entra en 200 ms, vale 1 hasta los últimos 3 s y sale en 300 ms desde la fase apagada (AC-277 c)', () => {
    expect(powerLevel(end, 100, false)).toBe(0);
    expect(powerLevel(1e6, 50, false)).toBe(1); // un poder fijo de una escena de prueba (o el reloj algo por detrás)
    expect(powerLevel(end, 100.1, false)).toBeCloseTo(0.75, 5);
    expect(powerLevel(end, 100.2, false)).toBe(1);
    expect(powerLevel(end, 111.9, false)).toBe(1);
    expect(powerLevel(end, 115.15, false)).toBeCloseTo(0.125, 5); // 0,25 × (1 − 0,15 / 0,3), y no desde 1
    expect(powerLevel(end, 115.3, false)).toBeCloseTo(0, 9);
    expect(powerLevel(end, 115.31, false)).toBe(0);
    expect(powerLevel(undefined, 50, false)).toBe(0);
    expect(powerLevel(0, 50, false)).toBe(0);
  });
  test('últimos 3 s: onda cuadrada de 2 Hz atada al fin, a 1 y a 0,25; con movimiento reducido, 0,5', () => {
    // fin − t = 2,9 → fract(5,8) = 0,8 ≥ 0,5 → 1; fin − t = 2,6 → fract(5,2) = 0,2 → 0,25
    expect(powerLevel(end, 112.1, false)).toBe(1);
    expect(powerLevel(end, 112.4, false)).toBe(0.25);
    expect(powerLevel(end, 112.65, false)).toBe(1);
    expect(powerLevel(end, 112.4, true)).toBe(0.5);
    expect(powerLevel(end, 112.1, true)).toBe(0.5);
  });
});

// AC-277 (c), el fin (BACKLOG, adenda «AC-277 (c)…», «El destello al final del poder»; VFX-SPEC §17.3: «uWind y α0 bajan a 0
// en 300 ms»): la salida baja desde el nivel que se veía justo antes del fin y nunca sube. Frames de 1 ms: cada caso barre
// desde 250 ms antes del fin hasta 350 ms después
describe('AC-277 (c): la salida de 300 ms nunca sube', () => {
  // Pinta el poder frame a frame con su estado, como el runtime: hasta `switchAt` con el fin `before` (el natural) y desde
  // ahí con `after` (el instante del hundimiento, que llega en un mensaje algo después de pasar)
  function sweep(before: number, after: number, switchAt: number, from: number, to: number, reduced = false): { t: number; level: number }[] {
    const s: PowerFade = newPowerFade();
    const out: { t: number; level: number }[] = [];
    for (let ms = Math.round(from * 1000); ms <= Math.round(to * 1000); ms++) {
      const t = ms / 1000;
      out.push({ t, level: fadedPowerLevel(t < switchAt ? before : after, t, reduced, s) });
    }
    return out;
  }
  const at = (frames: { t: number; level: number }[], t: number) => frames.find((f) => Math.abs(f.t - t) < 1e-9)!.level;
  const neverRises = (frames: { t: number; level: number }[]) => {
    const up = frames.findIndex((f, i) => i > 0 && f.level > frames[i - 1].level + 1e-12);
    expect(up < 0 ? null : { t: frames[up].t, from: frames[up - 1].level, to: frames[up].level }).toBeNull();
  };

  test('(a) fin natural: 0,25 justo antes y en el fin, 0,125 a +0,15 s y 0 a +0,3 s', () => {
    const end = 115;
    const f = sweep(end, end, Infinity, end - 0.25, end + 0.35);
    expect(at(f, end - 0.001)).toBe(0.25);
    expect(at(f, end)).toBe(0.25);
    expect(at(f, end + 0.15)).toBeCloseTo(0.125, 9);
    expect(at(f, end + 0.3)).toBeCloseTo(0, 9);
    expect(at(f, end + 0.35)).toBe(0);
    neverRises(f);
  });

  test('(b) con reduced motion: 0,5, 0,25 y 0', () => {
    const end = 115;
    const f = sweep(end, end, Infinity, end - 0.25, end + 0.35, true);
    expect(at(f, end - 0.001)).toBe(0.5);
    expect(at(f, end)).toBe(0.5);
    expect(at(f, end + 0.15)).toBeCloseTo(0.25, 9);
    expect(at(f, end + 0.3)).toBeCloseTo(0, 9);
    neverRises(f);
  });

  test('(c) hundimiento con el nivel en 1: sale de 1 y baja a 0 en 300 ms', () => {
    // Activado en 100 (fin natural 115), hundido en 105: `pw` llega con 105 a los 105,05
    const f = sweep(115, 105, 105.05, 104.75, 105.35);
    expect(at(f, 105.049)).toBe(1);
    expect(at(f, 105.05)).toBeCloseTo(1 - 0.05 / 0.3, 9);
    expect(at(f, 105.15)).toBeCloseTo(0.5, 9);
    expect(at(f, 105.3)).toBeCloseTo(0, 9);
    expect(at(f, 105.35)).toBe(0);
    neverRises(f);
  });

  test('(d) hundimiento en una fase apagada: sale de 0,25', () => {
    // Fin natural 115, hundido en 112,4 (fin − t = 2,6: fract(5,2) = 0,2, fase apagada); `pw` llega con 112,4 a los 112,45
    const f = sweep(115, 112.4, 112.45, 112.15, 112.75);
    expect(at(f, 112.449)).toBe(0.25);
    expect(at(f, 112.45)).toBeCloseTo(0.25 * (1 - 0.05 / 0.3), 9);
    expect(at(f, 112.7)).toBeCloseTo(0, 9);
    neverRises(f);
  });

  test('un barco que ya llega con el poder acabado no lo enseña: sin nivel visto antes, la salida parte de 0', () => {
    const s = newPowerFade();
    expect(fadedPowerLevel(105, 105.1, false, s)).toBe(0);
    expect(fadedPowerLevel(105, 105.2, false, s)).toBe(0);
  });
});

describe('D131 y §17.3: los halos', () => {
  test('uno por poder, a 2 m y con velo; con los 2, concéntricos, el Viento fuera sin velo y la Pólvora dentro', () => {
    expect(halosOf(0, 0)).toEqual([]);
    expect(halosOf(1, 0)).toEqual([{ power: 'wind', margin: 2, veil: true }]);
    expect(halosOf(0, 0.25)).toEqual([{ power: 'powder', margin: 2, veil: true }]);
    expect(halosOf(1, 1)).toEqual([
      { power: 'wind', margin: 4.4, veil: false },
      { power: 'powder', margin: 1.6, veil: true }
    ]);
  });
});

describe('§17.5: la Bala ligera y las estelas', () => {
  test('arco más alto: clamp(0,08 · d; 2; 7); el de siempre, clamp(0,06 · d; 1,5; 5)', () => {
    expect([volleyArc(10, true), volleyArc(50, true), volleyArc(95, true)]).toEqual([2, 4, 7]);
    expect([volleyArc(10, false), volleyArc(50, false), volleyArc(95, false)]).toEqual([1.5, 3, 5]);
  });
  test('todas las balas de las andanadas propias; de las ajenas, las 4 centrales (2 en móvil)', () => {
    const which = (count: number, low: boolean) => Array.from({ length: count }, (_, k) => k).filter((k) => specialTrail(k, count, false, low));
    expect(which(8, false)).toEqual([2, 3, 4, 5]);
    expect(which(8, true)).toEqual([3, 4]);
    expect(which(4, false)).toEqual([0, 1, 2, 3]);
    expect(which(6, true)).toEqual([2, 3]);
    expect(Array.from({ length: 8 }, (_, k) => specialTrail(k, 8, true, true)).every(Boolean)).toBe(true);
  });
});
