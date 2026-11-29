// La fila de la 1.4 (GDD §13, «Formato de la fila (1.4)» y «Lectura y escritura de la fila en la 1.4 y en la 1.3.x puente»;
// BACKLOG AC-282 y AC-261 c y e): la 1.4 lee v: 1 a v: 4 y siempre escribe v: 4 con `stock`. Una v: 1 a v: 3 entra con los
// pertrechos de bienvenida; una v: 4, con su `stock`. Los rechazos son los mismos que los del puente 1.3.x (PR #100), con
// las filas de fixtures/progress-v4-rows.ts. Las escrituras con Postgres, en e21-persistence.test.ts
import { STARTER_STOCK } from '../../src/game/constants';
import { parseProgress, parseRow, progressKey, progressOf, SavedProgress, serializeProgress } from '../progress';
import { parseRow as parseBridge } from './fixtures/progress-1.3.x';
import { rowV1, rowV2, rowV3, STARTER } from './fixtures/progress-rows';
import { AC282C, AC282C_LITERAL, lv, PLAYED, STOCK, V3, V4 } from './fixtures/progress-v4-rows';

const roundTrip = (row: unknown) => JSON.parse(JSON.stringify(row));

describe('AC-261 (c) y (e): con qué pertrechos entra cada fila', () => {
  test.each([
    ['v: 1', rowV1({ gold: 10, upgrades: lv(2, 1, 1), ownedShips: ['sloop', 'brig'], activeShip: 'brig', xp: 0 })],
    ['v: 2', rowV2({ gold: 10, upgrades: lv(2, 1, 1), ownedShips: ['sloop', 'line'], activeShip: 'line', xp: 50 })],
    ['v: 3', V3]
  ])('(c) una %s entra con los de bienvenida, { wind: 1, powder: 1, calibrated: 20, light: 20 }', (_label, row) => {
    const read = parseRow(row)!;
    expect(read.starter).toBe(true);
    expect(read.progress.stock).toEqual({ wind: 1, powder: 1, calibrated: 20, light: 20 });
    expect(read.progress.stock).not.toBe(STARTER_STOCK); // una copia: gastar no toca la constante
  });

  test('(e) una v: 4 entra con su stock, no con el de bienvenida, también si está todo a 0', () => {
    const read = parseRow(V4)!;
    expect(read.starter).toBe(false);
    expect(read.progress).toEqual({ ...PLAYED, stock: STOCK });
    const zero = parseRow({ ...V3, v: 4, stock: { wind: 0, powder: 0, calibrated: 0, light: 0 } })!;
    expect([zero.starter, zero.progress.stock]).toEqual([false, { wind: 0, powder: 0, calibrated: 0, light: 0 }]);
  });
});

describe('AC-282: la fila v: 4', () => {
  test('(a) siempre se escribe v: 4, con las 8 claves en el orden de GDD §13 y el stock con los 4 del catálogo en su orden', () => {
    for (const row of [V4, V3, rowV1({ gold: 10, upgrades: lv(1, 1, 1), ownedShips: ['sloop'], activeShip: 'sloop', xp: 0 })]) {
      const written = serializeProgress(parseProgress(row)!);
      expect(written.v).toBe(4);
      expect(Object.keys(written)).toEqual(['v', 'gold', 'xp', 'ships', 'activeShip', 'families', 'family', 'stock']);
      expect(Object.keys(written.stock).slice(0, 4)).toEqual(['wind', 'powder', 'calibrated', 'light']);
    }
    expect(roundTrip(serializeProgress(parseProgress(V4)!))).toEqual(V4);
  });

  test.each(AC282C.map(([label, row]) => [label, row]))('(c) %s: registro corrupto, en la 1.4 y en el puente', (_label, row) => {
    expect(parseRow(row)).toBeNull();
    expect(parseBridge(row)).toBeNull();
  });

  test('(c) los casos literales del AC son los 10 de AC282C_LITERAL', () => {
    expect(AC282C_LITERAL).toHaveLength(10);
  });

  test('(d) un stock con una clave desconocida bien formada (shield: 3) se acepta, no se juega y se conserva al escribir', () => {
    const read = parseRow({ ...V4, stock: { ...STOCK, shield: 3 } })!;
    expect(read.progress.stock).toEqual({ ...STOCK, shield: 3 });
    const written = roundTrip(serializeProgress(read.progress));
    expect(written.stock).toEqual({ wind: 3, powder: 0, calibrated: 57, light: 20, shield: 3 });
    // y la huella cambia si cambia la clave que no conoce: la escritura la conserva
    expect(progressKey(read.progress)).not.toBe(progressKey({ ...read.progress, stock: { ...STOCK, shield: 4 } }));
  });

  test('(e) una clave conocida que falta cuenta como 0, y al escribir sale con 0', () => {
    const read = parseRow({ ...V3, v: 4, stock: { wind: 2, shield: 1 } })!;
    expect(read.progress.stock).toEqual({ wind: 2, powder: 0, calibrated: 0, light: 0, shield: 1 });
    expect(roundTrip(serializeProgress(read.progress)).stock).toEqual({ wind: 2, powder: 0, calibrated: 0, light: 0, shield: 1 });
    expect(parseRow({ ...V3, v: 4, stock: {} })!.progress.stock).toEqual({ wind: 0, powder: 0, calibrated: 0, light: 0 });
  });

  test('(f) los topes no son del formato: una fila con wind: 7 y calibrated: 9 999 se acepta y juega con esas cargas', () => {
    const read = parseRow({ ...V4, stock: { ...STOCK, wind: 7, calibrated: 9999 } })!;
    expect([read.progress.stock.wind, read.progress.stock.calibrated]).toEqual([7, 9999]);
  });

  test('(b) gastar cambia la huella del progreso: la escritura de las cargas no espera a otro cambio (cero escrituras en reposo sin gastar)', () => {
    const p: SavedProgress = parseProgress(V4)!;
    expect(progressKey(progressOf(p))).toBe(progressKey(p));
    expect(progressKey({ ...p, stock: { ...p.stock, calibrated: 56 } })).not.toBe(progressKey(p));
    // no depende del orden de las claves del stock
    expect(progressKey({ ...p, stock: { shield: 2, light: 20, calibrated: 57, powder: 0, wind: 3 } })).toBe(progressKey(p));
  });

  test('ni la fila escrita ni la copia comparten objetos con el stock del jugador', () => {
    const p = parseProgress(V4)!;
    const copy = progressOf(p);
    copy.stock.wind = 0;
    const row = serializeProgress(p);
    row.stock.calibrated = 0;
    expect(p.stock).toEqual(STOCK);
  });

  test('un jugador nuevo se escribe con los de bienvenida', () => {
    const fresh: SavedProgress = { gold: 100, xp: 0, ships: { sloop: lv(1, 1, 1) }, activeShip: 'sloop', families: [], family: 'none', stock: STARTER() };
    expect(roundTrip(serializeProgress(fresh))).toEqual({ ...rowV3(fresh), v: 4, stock: { wind: 1, powder: 1, calibrated: 20, light: 20 } });
  });
});
