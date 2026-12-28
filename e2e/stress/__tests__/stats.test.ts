// Arnés de estrés: percentiles y pendiente por mínimos cuadrados (la de AC-91, que AC-142 usa para la memoria)
import { bucket, galleonPresence, h1Closure, percentile, slope, summarize } from '../stats';

describe('estadística del arnés de estrés', () => {
  test('percentil por rango más cercano sobre los valores ordenados', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile(v, 99)).toBe(99);
    expect(percentile(v, 100)).toBe(100);
    expect(percentile([7], 99)).toBe(7);
  });

  test('summarize ordena una copia y da n, p50, p95, p99, máx y media', () => {
    const values = [30, 10, 20, 40];
    expect(summarize(values)).toEqual({ n: 4, p50: 20, p95: 40, p99: 40, max: 40, mean: 25 });
    expect(values).toEqual([30, 10, 20, 40]);
    expect(summarize([])).toBeNull();
  });

  test('pendiente por mínimos cuadrados, en unidades por paso', () => {
    expect(slope([1, 2, 3, 4])).toBeCloseTo(1);
    expect(slope([5, 5, 5])).toBeCloseTo(0);
    expect(slope([10, 12, 11, 13, 12, 14])).toBeCloseTo(0.6286, 3);
    expect(slope([3])).toBe(0);
  });

  test('bucket cuenta (o suma) por ventanas [inicio, fin) y deja fuera lo de antes y lo de después', () => {
    const times = [999, 1000, 1500, 1999, 2000, 3999, 4000];
    expect(bucket(times, 1000, 1000, 3)).toEqual([3, 1, 1]);
    expect(bucket(times, 1000, 1000, 3, [1, 2, 3, 4, 5, 6, 7])).toEqual([2 + 3 + 4, 5, 6]);
  });

  // AC-306 (f): medida de 5 ventanas de 100 ms desde 1 000. A empieza antes de la medida, B cabe en la 4.ª y C sale después
  test('galleonPresence cuenta las ventanas con un Galeón a flote, cuántos fueron y los segundos dentro de la medida', () => {
    const spans = [{ id: 'a', from: 400, to: 1150 }, { id: 'b', from: 1310, to: 1390 }, { id: 'c', from: 1500, to: 1900 }];
    expect(galleonPresence(spans, 1000, 100, 5)).toEqual({ windows: 3, galleons: 2, afloatS: 0 });
    expect(galleonPresence([{ id: 'a', from: 61_000, to: 200_000 }], 60_000, 60_000, 10)).toEqual({ windows: 3, galleons: 1, afloatS: 139 });
    expect(galleonPresence([], 0, 60_000, 10)).toEqual({ windows: 0, galleons: 0, afloatS: 0 });
  });

  // #151, cierre de H1 (producto, 2026-12-06): los bots con ≥ 1 compra de munición y las andanadas especiales de los 20 en la
  // 2.ª mitad frente a la 1.ª, en % (≥ 10 bots y ≥ 50 % para cerrar el cambio; no es parte del veredicto de AC-142)
  test('h1Closure cuenta los bots con alguna compra de munición y da la 2.ª mitad de andanadas especiales en % de la 1.ª', () => {
    const half = (specialVolleys: number, ammoPurchases: number) => ({ specialVolleys, ammoPurchases });
    expect(h1Closure([[half(20, 0), half(10, 1)], [half(30, 1), half(5, 0)], [half(0, 0), half(0, 0)]])).toEqual({ botsWithAmmoPurchase: 2, specialVolleys: [50, 15], secondHalfPct: 30 });
    expect(h1Closure([[half(0, 0), half(4, 0)]])).toEqual({ botsWithAmmoPurchase: 0, specialVolleys: [0, 4], secondHalfPct: null });
    expect(h1Closure([[half(3, 0), half(1, 0)]]).secondHalfPct).toBe(33.3);
  });
});
