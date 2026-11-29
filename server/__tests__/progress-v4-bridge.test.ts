// El puente 1.3.x (GDD §13, «Lectura y escritura de la fila en la 1.4 y en la 1.3.x puente»; BACKLOG AC-284 y AC-282 c).
// *Cambiado a propósito con la 1.4 (AC-282):* el código del puente ya no es el de server/progress.ts, que escribe siempre
// v: 4; este test prueba el del puente, congelado en fixtures/progress-1.3.x.ts:
// el lector acepta v: 1 a v: 4 y rechaza lo mismo que la 1.4; con una v: 4 se juega como la 1.3 y se escribe v: 4 con el
// `stock` tal como está en la fila, también las claves que este juego no conoce. Con v: 1 a v: 3 lee y escribe exactamente
// lo mismo que la 1.3.0 (su lector y su escritor, congelados en fixtures/progress-1.3.0.ts). Las escrituras del puente con
// Postgres y socket.io real (persistence-v4-bridge.test.ts) ya no están en la 1.4, que no tiene el servidor del puente: viven
// en la 1.3.1 (el tag v1.3.1) y en el ensayo de AC-285 (O-256)
import { GOLD_CAP, XP_CAP } from '../../src/game/constants';
import { parseProgress, parseRow, progressKey, rowKey, SavedProgress, serializeProgress } from './fixtures/progress-1.3.x';
import { parseProgress as parse130, progressKey as key130, serializeProgress as serialize130 } from './fixtures/progress-1.3.0';
import { LegacyProgress, rowV1, rowV2, v1Shapes } from './fixtures/progress-rows';
import { AC282C, lv, N1, PLAYED, STOCK, stockKeys, V3, V4 } from './fixtures/progress-v4-rows';

const roundTrip = (row: unknown) => JSON.parse(JSON.stringify(row));

describe('AC-284 (a): con una v: 4 se juega como la 1.3 y se escribe v: 4 con el mismo stock', () => {
  test('el lector da el progreso de la 1.3 (el de la misma fila en v: 3, que lee la 1.3.0) y aparte el stock, con shield', () => {
    const read = parseRow(V4)!;
    expect(read.progress).toEqual(PLAYED);
    expect(read.progress).toEqual(parse130(V3));
    expect(read.carry).toEqual({ v: 4, stock: STOCK });
    expect(parseProgress(V4)).toEqual(PLAYED);
    expect('stock' in read.progress).toBe(false); // el pertrecho no entra en el progreso que juega la simulación
  });

  test('cada escritura de la sesión deja v: 4 y el mismo stock, también tras comprar una mejora y cambiar de barco entre 2 escrituras', () => {
    const { progress, carry } = parseRow(V4)!;
    // 1.ª escritura: compra Cañones N3 de la Fragata (1 500 de oro)
    const bought: SavedProgress = { ...progress, gold: progress.gold - 1500, ships: { ...progress.ships, frigate: lv(3, 2, 1) } };
    const first = roundTrip(serializeProgress(bought, carry));
    expect(first).toEqual({ ...V4, gold: 2821, ships: { sloop: lv(3, 1, 2), frigate: lv(3, 2, 1) } });
    // 2.ª escritura: cambia a la Balandra en el puerto
    const switched: SavedProgress = { ...bought, activeShip: 'sloop' };
    const second = roundTrip(serializeProgress(switched, carry));
    expect(second).toEqual({ ...V4, gold: 2821, ships: { sloop: lv(3, 1, 2), frigate: lv(3, 2, 1) }, activeShip: 'sloop' });
    for (const row of [first, second]) {
      expect(row.v).toBe(4);
      expect(row.stock).toEqual(STOCK);
      expect(Object.keys(row.stock).sort()).toEqual(['calibrated', 'light', 'powder', 'shield', 'wind']);
    }
    // y la fila escrita se vuelve a leer con lo mismo
    expect(parseRow(second)).toEqual({ progress: switched, carry: { v: 4, stock: STOCK } });
  });

  test('las 8 claves de la v: 4, en el orden de GDD §13; el stock con las claves y el orden de la fila', () => {
    const row = serializeProgress(PLAYED, parseRow(V4)!.carry);
    expect(Object.keys(row)).toEqual(['v', 'gold', 'xp', 'ships', 'activeShip', 'families', 'family', 'stock']);
    expect(Object.keys((row as { stock: object }).stock)).toEqual(['wind', 'powder', 'calibrated', 'light', 'shield']);
  });

  test('un stock sin ninguna clave conocida, o vacío, se escribe tal cual: el puente no rellena las que faltan', () => {
    for (const stock of [{}, { shield: 2 }, { wind: 3 }]) {
      const { progress, carry } = parseRow({ ...V3, v: 4, stock })!;
      expect(roundTrip(serializeProgress(progress, carry)).stock).toEqual(stock);
    }
  });

  test('ni la fila escrita ni el progreso comparten objetos con el stock leído: tocar uno no cambia el siguiente que se escribe', () => {
    const raw = roundTrip(V4);
    const { progress, carry } = parseRow(raw)!;
    raw.stock.wind = 99;
    const first = serializeProgress(progress, carry) as { stock: Record<string, number> };
    first.stock.calibrated = 0;
    expect((serializeProgress(progress, carry) as { stock: Record<string, number> }).stock).toEqual(STOCK);
  });

  test('la huella del progreso no cambia con el stock (cero escrituras en reposo); la de la fila escrita, sí', () => {
    const a = parseRow(V4)!;
    const b = parseRow({ ...V4, stock: { ...STOCK, shield: 3 } })!;
    expect(progressKey(a.progress)).toBe(progressKey(b.progress));
    expect(rowKey(a.progress, a.carry)).not.toBe(rowKey(b.progress, b.carry));
    expect(rowKey(a.progress, a.carry)).not.toBe(rowKey(a.progress, parseRow(V3)!.carry)); // v: 4 frente a v: 3
    // no depende del orden de las claves del stock
    const reordered = parseRow({ ...V4, stock: { shield: 2, light: 20, calibrated: 57, powder: 0, wind: 3 } })!;
    expect(rowKey(reordered.progress, reordered.carry)).toBe(rowKey(a.progress, a.carry));
  });
});

describe('AC-284 (b): una v: 3 se escribe en v: 3, y una v: 1 o v: 2, en v: 3, como la 1.3.0', () => {
  const FRIGATE: LegacyProgress = { gold: 1234, upgrades: lv(2, 3, 1), ownedShips: ['sloop', 'brig', 'frigate'], activeShip: 'frigate', xp: 0 };
  test.each([
    ['v: 3', V3],
    ['v: 2', rowV2({ ...FRIGATE, xp: 77 })],
    ['v: 1', rowV1(FRIGATE)]
  ])('%s: el carry es el de una v: 3 y la fila escrita es v: 3, la misma que escribe la 1.3.0', (_label, row) => {
    const { progress, carry } = parseRow(row)!;
    expect(carry).toEqual({ v: 3 });
    const written = roundTrip(serializeProgress(progress, carry));
    expect(written.v).toBe(3);
    expect('stock' in written).toBe(false);
    expect(written).toEqual(roundTrip(serialize130(parse130(row)!)));
  });

  test('un jugador nuevo (sin fila) se escribe en v: 3: serializeProgress sin carry', () => {
    const fresh: SavedProgress = { gold: 100, xp: 0, ships: { sloop: { ...N1 } }, activeShip: 'sloop', families: [], family: 'none' };
    expect(serializeProgress(fresh)).toEqual({ v: 3, gold: 100, xp: 0, ships: { sloop: N1 }, activeShip: 'sloop', families: [], family: 'none' });
  });
});

describe('AC-284 (c) y AC-282 (c): se rechaza lo mismo que en la 1.4, como registro corrupto', () => {
  test.each(AC282C)('se rechaza %s', (_label, raw) => {
    expect(parseRow(raw)).toBeNull();
    expect(parseProgress(raw)).toBeNull();
  });

  test.each([
    ['AC-282 (d): una clave desconocida bien formada (shield: 3)', { wind: 1, shield: 3 }],
    ['AC-282 (e): un stock vacío (las conocidas que faltan cuentan como 0)', {}],
    ['AC-282 (f): wind: 7, por encima del tope del juego (los topes no son del formato)', { wind: 7, powder: 0, calibrated: 100, light: 100 }],
    ['16 claves', stockKeys(16)],
    ['los valores 0 y 9 999', { wind: 0, calibrated: 9999 }],
    ['una clave de 2 caracteres y otra de 16', { ab: 1, abcdefghijklmnop: 2 }],
    ['una clave con dígitos detrás de la primera letra', { p1: 1, x2y3: 2 }],
    ['una clave que es una propiedad del prototipo', { constructor: 1, tostring: 2, hasownproperty: 3 }]
  ])('se acepta, y se conserva al escribir, %s', (_label, stock) => {
    const raw = roundTrip({ ...V4, stock });
    const read = parseRow(raw)!;
    expect(read).toEqual({ progress: PLAYED, carry: { v: 4, stock } });
    expect(roundTrip(serializeProgress(read.progress, read.carry))).toEqual(raw);
  });
});

describe('AC-284 (d): con lo que lee la 1.3.0, el puente lee y escribe lo mismo que ella', () => {
  const v3Rows: unknown[] = [
    V3,
    { ...V3, families: [], family: 'none' },
    { ...V3, families: ['es', 'gb'] },
    { ...V3, ships: { line: lv(3, 3, 3), sloop: N1, schooner: lv(1, 2, 3), brig: lv(2, 1, 3), frigate: lv(3, 2, 1) }, activeShip: 'line', gold: GOLD_CAP, xp: XP_CAP },
    { v: 3, gold: 100, xp: 0, ships: { sloop: N1 }, activeShip: 'sloop', families: [], family: 'none' }
  ];
  const rows: [string, unknown][] = [
    ...v1Shapes(GOLD_CAP).map((p): [string, unknown] => [`v: 1 ${p.ownedShips.join('+')} (${p.activeShip})`, rowV1(p)]),
    ...v1Shapes(GOLD_CAP).map((p): [string, unknown] => [`v: 2 ${p.ownedShips.join('+')} (${p.activeShip})`, rowV2({ ...p, xp: 1234 })]),
    ['v: 2 con la Goleta y el Navío', rowV2({ gold: 4321, upgrades: lv(3, 2, 1), ownedShips: ['sloop', 'brig', 'schooner', 'frigate', 'line'], activeShip: 'line', xp: 1234 })],
    ...v3Rows.map((row, i): [string, unknown] => [`v: 3 n.º ${i + 1}`, row])
  ];

  test.each(rows)('%s: el mismo progreso y la misma fila escrita que la 1.3.0', (_label, row) => {
    const expected = parse130(row);
    expect(expected).not.toBeNull();
    const read = parseRow(row)!;
    expect(read.progress).toEqual(expected);
    expect(roundTrip(serializeProgress(read.progress, read.carry))).toEqual(roundTrip(serialize130(expected!)));
    expect(progressKey(read.progress)).toBe(key130(expected!)); // la misma huella: las mismas escrituras
  });

  test('con lo que no es una v: 4, rechaza lo mismo que la 1.3.0', () => {
    const notV4: unknown[] = [null, [], 'x', 7, {}, { v: 0 }, { ...V3, v: '3' }, { ...V3, hp: 1 }, { ...V3, ships: {} }, { ...V3, families: ['gb', 'gb'] }, { ...V3, family: 'es', families: [] }, { ...V3, stock: STOCK }];
    for (const raw of notV4) expect([raw, parseRow(raw)]).toEqual([raw, null]);
    for (const raw of notV4) expect(parse130(raw)).toBeNull();
  });

  test('la 1.3.0 rechaza la v: 4 de AC-284 (a): por eso la vuelta atrás desde la 1.4 va al puente', () => {
    expect(parse130(V4)).toBeNull();
    expect(parseRow(V4)).not.toBeNull();
  });
});
