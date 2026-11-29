// VFX-SPEC §17 (1.4): la intensidad del barco potenciado (entrada, salida y últimos 3 s, D133), los halos (D131), el arco de
// la Bala ligera y el presupuesto de las estelas (§17.5)
import { halosOf, powerLevel, specialTrail, volleyArc } from '../powers';

describe('§17.0: la intensidad de un poder', () => {
  const end = 115; // activado en 100
  test('entra en 200 ms, vale 1 hasta los últimos 3 s y sale en 300 ms', () => {
    expect(powerLevel(end, 100, false)).toBe(0);
    expect(powerLevel(1e6, 50, false)).toBe(1); // un poder fijo de una escena de prueba (o el reloj algo por detrás)
    expect(powerLevel(end, 100.1, false)).toBeCloseTo(0.75, 5);
    expect(powerLevel(end, 100.2, false)).toBe(1);
    expect(powerLevel(end, 111.9, false)).toBe(1);
    expect(powerLevel(end, 115.15, false)).toBeCloseTo(0.5, 5);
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
  test('al hundirse, `pw` trae el instante del hundimiento: sale en 300 ms desde ahí', () => {
    expect(powerLevel(105, 105.15, false)).toBeCloseTo(0.5, 5);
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
