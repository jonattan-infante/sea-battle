// La fila de la 1.4 frente al puente 1.3.x, la versión a la que se vuelve si la 1.4 falla (GDD §13, «Lectura de las filas
// anteriores y vuelta atrás (1.4)»; BACKLOG AC-282 c, AC-284 y la base del ensayo de AC-285). El escritor y el lector de la
// 1.4 son los de verdad (server/progress.ts); el puente es su lector y su escritor congelados (fixtures/progress-1.3.x.ts,
// d9c64e8 del PR #100), que con una v: 4 juega sin pertrechos y vuelve a escribir el `stock` tal como lo leyó (`carry`).
// Las mismas comprobaciones con Postgres y el servidor de la 1.4, en e21-persistence.test.ts
import { GOLD_CAP, PLAYER_SHIP_ORDER, PlayerShipClass, SHIP_FAMILIES, STOCK_IDS, XP_CAP } from '../../src/game/constants';
import { parseRow, progressKey, SavedProgress, serializeProgress, writtenKey } from '../progress';
import { parseRow as parseBridge, SavedProgress as BridgeProgress, serializeProgress as serializeBridge } from './fixtures/progress-1.3.x';
import { AC282C, STOCK, V4 } from './fixtures/progress-v4-rows';

const roundTrip = (x: unknown) => JSON.parse(JSON.stringify(x));

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Una partida de la 1.4 al azar: barcos con niveles, familias, oro, XP y cargas, a veces con una clave que no conoce
function randomProgress(r: () => number): SavedProgress {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const lv = () => 1 + Math.floor(r() * 3);
  const ships: SavedProgress['ships'] = {};
  for (const c of PLAYER_SHIP_ORDER) if (c === 'sloop' || r() < 0.4) ships[c] = { cannons: lv(), hull: lv(), sails: lv() };
  const owned = Object.keys(ships) as PlayerShipClass[];
  const families = SHIP_FAMILIES.filter(() => r() < 0.5);
  const stock: SavedProgress['stock'] = { wind: Math.floor(r() * 8), powder: Math.floor(r() * 6), calibrated: Math.floor(r() * 120), light: Math.floor(r() * 101) };
  if (r() < 0.3) stock.shield = Math.floor(r() * 10);
  return {
    gold: Math.floor(r() * 50_000),
    xp: Math.floor(r() * 40_000),
    ships,
    activeShip: pick(owned),
    families: [...families],
    family: families.length && r() < 0.7 ? pick(families) : 'none',
    stock
  };
}

// Lo que hace el puente en una sesión: gana o pierde oro, sube un eje de un barco y cambia de barco
function bridgeSession(p: BridgeProgress, r: () => number): BridgeProgress {
  const owned = Object.keys(p.ships) as PlayerShipClass[];
  const ship = owned[Math.floor(r() * owned.length)];
  const levels = { ...p.ships[ship]! };
  const axis = (['cannons', 'hull', 'sails'] as const)[Math.floor(r() * 3)];
  if (levels[axis] < 3) levels[axis] += 1;
  return { ...p, gold: Math.min(GOLD_CAP, Math.max(0, p.gold + Math.floor(r() * 2000) - 500)), xp: Math.min(XP_CAP, p.xp + Math.floor(r() * 300)), ships: { ...p.ships, [ship]: levels }, activeShip: owned[Math.floor(r() * owned.length)] };
}

const SESSIONS = 2000;

describe('AC-284 y AC-285: una partida de la 1.4 va al puente y vuelve sin perder nada', () => {
  test('el ejemplo de AC-284 (a): el puente lee la v: 4 de la 1.4, compra y cambia de barco, y la 1.4 vuelve con su stock y lo comprado', () => {
    const p14 = parseRow(V4)!.progress;
    const bridge = parseBridge(roundTrip(serializeProgress(p14)))!;
    expect(bridge.carry).toEqual({ v: 4, stock: STOCK });
    const played = { ...bridge.progress, gold: bridge.progress.gold - 1500, ships: { ...bridge.progress.ships, frigate: { cannons: 3, hull: 2, sails: 1 } }, activeShip: 'sloop' as const };
    const back = parseRow(roundTrip(serializeBridge(played, bridge.carry)))!;
    expect(back.starter).toBe(false);
    expect(back.progress).toEqual({ ...played, stock: STOCK });
  });

  test(`propiedades: ${SESSIONS} partidas 1.4 → puente → 1.4, dos veces: el puente acepta toda fila de la 1.4, escribe v: 4 con el mismo stock (también shield) y la 1.4 vuelve con lo jugado en el puente y sus cargas`, () => {
    const r = rng(14);
    let withShield = 0;
    for (let i = 0; i < SESSIONS; i++) {
      let p14 = randomProgress(r);
      if ('shield' in p14.stock) withShield++;
      for (let round = 0; round < 2; round++) {
        const row14 = roundTrip(serializeProgress(p14));
        const bridge = parseBridge(row14);
        expect(bridge).not.toBeNull();
        const played = bridgeSession(bridge!.progress, r);
        const rowBridge = roundTrip(serializeBridge(played, bridge!.carry));
        expect(rowBridge.v).toBe(4);
        expect(rowBridge.stock).toEqual(row14.stock);
        const back = parseRow(rowBridge)!;
        expect(back.progress).toEqual({ ...played, stock: p14.stock });
        // la 1.4 gasta y compra entre medias: el siguiente viaje lleva las cargas nuevas
        p14 = { ...back.progress, stock: { ...back.progress.stock, calibrated: Math.max(0, back.progress.stock.calibrated - 3), wind: back.progress.stock.wind + 1 } };
      }
    }
    console.log(`AC-284: ${SESSIONS} partidas × 2 viajes, ${withShield} con una clave desconocida`);
    expect(withShield).toBeGreaterThan(100);
  });

  test('3 000 filas v: 4 de la 1.4 alteradas al azar: el puente acepta exactamente las que acepta la 1.4 (AC-282 c y AC-284 c)', () => {
    const r = rng(282);
    const values: unknown[] = [-1, 0, 1, 2.5, 9999, 10_000, '3', null, true, [], {}, 'x', 'gb', 'line', XP_CAP + 1, GOLD_CAP + 1];
    const keys = ['v', 'gold', 'xp', 'ships', 'activeShip', 'families', 'family', 'stock', 'hp', 'upgrades'];
    const stockKeys = [...STOCK_IDS, 'shield', 'Wind', '1x', 'w', 'a_b', 'abcdefghijklmnopq', ''];
    let accepted = 0;
    for (let i = 0; i < 3000; i++) {
      const row = roundTrip(serializeProgress(randomProgress(r)));
      const op = Math.floor(r() * 5);
      const k = keys[Math.floor(r() * keys.length)];
      if (op === 0) delete row[k];
      else if (op === 1) row[k] = values[Math.floor(r() * values.length)];
      else if (op === 2) row.stock[stockKeys[Math.floor(r() * stockKeys.length)]] = values[Math.floor(r() * values.length)];
      else if (op === 3) delete row.stock[stockKeys[Math.floor(r() * 4)]];
      // op 4: sin tocar
      const live = parseRow(row) !== null;
      expect({ i, row, live }).toEqual({ i, row, live: parseBridge(row) !== null });
      if (live) accepted++;
    }
    console.log(`AC-282 (c): ${accepted} de 3 000 aceptadas por las dos`);
    expect(accepted).toBeGreaterThan(600);
    expect(accepted).toBeLessThan(2900);
  });

  // O-199 (QA-87): la prueba de arriba no relee lo que escribe la 1.4. Aquí, filas v: 4 aceptadas con 0 a 16 claves en
  // `stock`, a veces sin alguna conocida o con cargas a 0, que la 1.4 juega (gasta y compra) y vuelve a escribir
  test('O-199: 3 000 filas v: 4 aceptadas, de 0 a 16 claves, jugadas en la 1.4: lo que escribe lo vuelven a leer la 1.4 y el puente, sin perder ninguna carga conocida', () => {
    const r = rng(199);
    let overCap = 0;
    let lossless = 0;
    for (let i = 0; i < 3000; i++) {
      const stock: Record<string, number> = {};
      for (const id of STOCK_IDS) if (r() < 0.6) stock[id] = Math.floor(r() * 6);
      const room = 16 - Object.keys(stock).length;
      const unknown = r() < 0.4 ? room : Math.floor(r() * (room + 1));
      for (let j = 0; j < unknown; j++) stock[`q${j}`] = Math.floor(r() * 3);
      const read = parseRow({ ...V4, stock });
      expect(read).not.toBeNull();
      const played: SavedProgress = { ...read!.progress, stock: { ...read!.progress.stock } };
      for (const id of STOCK_IDS) if (r() < 0.5) played.stock[id] = Math.floor(r() * 101);
      if (STOCK_IDS.length + unknown > 16) overCap++;
      const row = roundTrip(serializeProgress(played));
      const back = parseRow(row);
      expect({ i, row, live: back !== null, bridge: parseBridge(row) !== null }).toEqual({ i, row, live: true, bridge: true });
      for (const id of STOCK_IDS) expect(back!.progress.stock[id]).toBe(played.stock[id]);
      // y si las cargas distintas de 0 caben en 16 claves, vuelven todas, también las que no conoce
      const charged = Object.entries(played.stock).filter(([, n]) => n > 0);
      if (charged.length <= 16) {
        lossless++;
        for (const [key, n] of charged) expect([key, back!.progress.stock[key]]).toEqual([key, n]);
      }
    }
    console.log(`O-199: 3 000 filas releídas por las dos, ${overCap} con más de 16 claves si se escribieran las 4 conocidas, ${lossless} sin perder ninguna carga`);
    expect(overCap).toBeGreaterThan(600);
  });

  // O-216 (QA-89; AC-282 g 4): la huella de O-42 (b) tiene que reconocer la fila propia al releerla. Con el `stock` recortado,
  // la fila no lleva las claves omitidas y la progressKey de la memoria no es la de la fila releída; writtenKey sí lo es. Las
  // mismas 3 000 filas que la prueba de arriba (la misma semilla y el mismo generador)
  test('O-216: en las mismas 3 000 filas jugadas, la fila releída da la writtenKey de la memoria, también con el stock recortado', () => {
    const r = rng(199);
    let trimmedOut = 0;
    for (let i = 0; i < 3000; i++) {
      const stock: Record<string, number> = {};
      for (const id of STOCK_IDS) if (r() < 0.6) stock[id] = Math.floor(r() * 6);
      const room = 16 - Object.keys(stock).length;
      const unknown = r() < 0.4 ? room : Math.floor(r() * (room + 1));
      for (let j = 0; j < unknown; j++) stock[`q${j}`] = Math.floor(r() * 3);
      const read = parseRow({ ...V4, stock })!;
      const played: SavedProgress = { ...read.progress, stock: { ...read.progress.stock } };
      for (const id of STOCK_IDS) if (r() < 0.5) played.stock[id] = Math.floor(r() * 101);
      const back = parseRow(roundTrip(serializeProgress(played)))!.progress;
      expect({ i, key: writtenKey(back) }).toEqual({ i, key: writtenKey(played) });
      if (progressKey(back) !== progressKey(played)) trimmedOut++; // la fila omitió una clave desconocida
    }
    console.log(`O-216: 3 000 filas, ${trimmedOut} en las que la fila releída ya no da la progressKey de la memoria (y sí su writtenKey)`);
    expect(trimmedOut).toBeGreaterThan(100);
  });

  test.each(AC282C.map(([label, row]) => [label, row]))('%s: las dos la rechazan', (_label, row) => {
    expect([parseRow(row), parseBridge(row)]).toEqual([null, null]);
  });
});
