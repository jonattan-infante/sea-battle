// AC-291 (a): la fila de cada formato publicado pasa por la 1.4 sin perder nada (BACKLOG, «Sin acceso a prod»). Es lo que la
// 1.4 hace en prod con cada jugador que vuelve: lee su fila (v: 1 a v: 3, o la v: 4 del puente), la escribe en v: 4 y la
// vuelve a leer. Las filas son inventadas, con semilla fija, y las escribe el escritor congelado de una versión publicada
// (fixtures/progress-<versión>.ts) o, si ninguno escribe esa fila, rowV2. Lo que se espera sale de la partida generada, no
// del lector de la 1.4, para que un fallo del lector y otro del escritor no se tapen
import { createRng } from '../../src/game/vec';
import { parseRow, progressOf, SavedProgress, serializeProgress } from '../progress';
import { NEW_ROW as NEW_103, SavedProgress as Saved103, serializeProgress as serialize103 } from './fixtures/progress-1.0.3';
import { SavedProgress as Saved120, serializeProgress as serialize120 } from './fixtures/progress-1.2.0';
import { serializeProgress as serialize121 } from './fixtures/progress-1.2.1';
import { serializeProgress as serialize130 } from './fixtures/progress-1.3.0';
import { parseRow as parseBridge, serializeProgress as serializeBridge } from './fixtures/progress-1.3.x';
import { LegacyProgress, migrated, Played, rowV1, rowV2, rowV3, rowV4, STARTER } from './fixtures/progress-rows';

const ROWS = 2000; // por formato
const CROWDED_ROWS = 500; // las v: 4 del grupo de (5b), aparte

// Lo que admiten las versiones publicadas, escrito aquí y no importado de src/game/constants.ts: si la 1.4 bajara un tope o
// quitara un barco o una familia, dejaría fuera filas que ya existen, y este test tiene que verlo
const GOLD_TOP = 999_999;
const XP_TOP = 9_999_999;
const STOCK_TOP = 9999;
const SHIPS = ['sloop', 'brig', 'schooner', 'frigate', 'line'] as const;
const SHIPS_10 = ['sloop', 'brig', 'frigate'] as const; // los que escribe la 1.0 y los que juegan la 1.0.3, la 1.2.0 y la 1.2.1
const AXES = ['cannons', 'hull', 'sails'] as const;
const LEVELS = [1, 2, 3];
const FAMILIES = ['gb', 'es'] as const;
const KNOWN = ['wind', 'powder', 'calibrated', 'light'] as const;
type Ship = (typeof SHIPS)[number];

interface Case {
  writer: string; // quién escribe la fila
  row: unknown;
  byHand: Record<string, unknown>; // la misma fila escrita a mano: el escritor congelado no ha perdido nada de la partida
  expected: SavedProgress;
  starter: boolean;
  tags: string[]; // los casos de la cobertura que toca
}

const roundTrip = (x: unknown) => JSON.parse(JSON.stringify(x));

// Una fila como la devuelve Postgres: jsonb guarda las claves de cada objeto por longitud y después por bytes
function stored(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(stored);
  if (typeof x !== 'object' || x === null) return x;
  const entries = Object.entries(x).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1));
  return Object.fromEntries(entries.map(([k, v]) => [k, stored(v)]));
}

// Cada subconjunto de `xs`, en su orden
const subsets = <T,>(xs: readonly T[]): T[][] => xs.reduce<T[][]>((acc, x) => acc.flatMap((s) => [s, [...s, x]]), [[]]);

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const int = (r: () => number, max: number) => Math.floor(r() * (max + 1));
const levels = (r: () => number) => ({ cannons: pick(r, LEVELS), hull: pick(r, LEVELS), sails: pick(r, LEVELS) });
const fleet = (r: () => number, ships: readonly Ship[]) => ships.filter((c) => c === 'sloop' || r() < 0.5);
const is10 = (c: Ship): c is (typeof SHIPS_10)[number] => (SHIPS_10 as readonly string[]).includes(c);

// Un cuarto a 0, un cuarto en el tope y la mitad al azar
function amount(r: () => number, top: number): number {
  const roll = r();
  return roll < 0.25 ? 0 : roll < 0.5 ? top : 1 + int(r, top - 2);
}
const amountTag = (name: string, n: number, top: number) => `${name} ${n === 0 ? 'a 0' : n === top ? 'en el tope' : 'al azar'}`;

const commonTags = (p: Omit<Played, 'families' | 'family'>) => [
  `barcos ${Object.keys(p.ships).join('+')}`,
  `activo ${p.activeShip}`,
  ...Object.entries(p.ships).flatMap(([c, lv]) => AXES.map((a) => `${c} ${a} N${lv![a]}`)),
  amountTag('oro', p.gold, GOLD_TOP)
];
const familyTag = (p: Played) => `familias [${p.families.join(',')}] en uso ${p.family}`;

// Una v: 1 o v: 2: las mejoras son del jugador y la 1.4 las pone en cada barco (Q35), sin familia y con la bienvenida
function legacy(r: () => number, ships: readonly Ship[], xp: number): LegacyProgress {
  const ownedShips = fleet(r, ships);
  return { gold: amount(r, GOLD_TOP), upgrades: levels(r), ownedShips, activeShip: pick(r, ownedShips), xp };
}

function caseV1(r: () => number): Case {
  const p = legacy(r, SHIPS_10, 0);
  const expected = migrated(p);
  return { writer: '1.0.3', row: serialize103(p as Saved103, NEW_103), byHand: rowV1(p), expected, starter: true, tags: commonTags(expected) };
}

// La 1.0.3, la 1.2.0 y la 1.2.1 escriben la Goleta y el Navío de la fila sin jugarlos, así que nunca como barco activo: esas
// filas, que la 1.4 también lee (AC-226 a), se escriben a mano
function caseV2(r: () => number): Case {
  const p = legacy(r, SHIPS, amount(r, XP_TOP));
  const newShips = p.ownedShips.filter((c) => !is10(c));
  const played = { ...p, ownedShips: p.ownedShips.filter(is10) } as Saved120;
  const writer = is10(p.activeShip) ? pick(r, ['1.0.3', '1.2.0', '1.2.1']) : 'rowV2';
  const row =
    writer === '1.0.3' ? serialize103(played, { v: 2, xp: p.xp, newShips })
    : writer === '1.2.0' ? serialize120(played, { newShips })
    : writer === '1.2.1' ? serialize121(played, { newShips })
    : rowV2(p);
  const expected = migrated(p);
  return { writer, row, byHand: rowV2(p), expected, starter: true, tags: [...commonTags(expected), amountTag('xp', p.xp, XP_TOP)] };
}

// Una partida de la 1.3: cada barco con sus niveles, y las familias compradas con una de ellas en uso o sin familia
function played13(r: () => number): Played {
  const owned = fleet(r, SHIPS);
  const families = pick(r, subsets(FAMILIES));
  return {
    gold: amount(r, GOLD_TOP),
    xp: amount(r, XP_TOP),
    ships: Object.fromEntries(owned.map((c) => [c, levels(r)])),
    activeShip: pick(r, owned),
    families,
    family: pick(r, ['none', ...families] as const)
  };
}

// La 1.2.1 escribe v: 3 solo en una fila que ya lo era: los niveles y las familias van en su `carry` (AC-220)
function caseV3(r: () => number): Case {
  const p = played13(r);
  const writer = pick(r, is10(p.activeShip) ? ['1.2.1', '1.3.0', '1.3.x'] : ['1.3.0', '1.3.x']);
  const in121 = { gold: p.gold, xp: p.xp, upgrades: p.ships[p.activeShip]!, ownedShips: (Object.keys(p.ships) as Ship[]).filter(is10), activeShip: p.activeShip } as Saved120;
  const row =
    writer === '1.2.1' ? serialize121(in121, { v: 3, ships: p.ships, families: p.families, family: p.family })
    : writer === '1.3.0' ? serialize130(p)
    : serializeBridge(p);
  return { writer, row, byHand: rowV3(p), expected: { ...p, stock: STARTER() }, starter: true, tags: [...commonTags(p), amountTag('xp', p.xp, XP_TOP), familyTag(p)] };
}

// Los pertrechos de una v: 4, de 0 a 16 claves: los 4 conocidos, a veces sin alguno (cuenta como 0, AC-282 e), y a veces con
// claves que la 1.4 no conoce (AC-282 d)
type RowStock = Record<string, number>;
const charge = (r: () => number) => pick(r, [0, 1, 5, 100, STOCK_TOP, int(r, STOCK_TOP)]);
const unknownKeys = (stock: RowStock) => Object.keys(stock).filter((k) => !(KNOWN as readonly string[]).includes(k));
function randomStock(r: () => number): RowStock {
  const roll = r();
  const stock: RowStock = {};
  for (const id of KNOWN) if (roll < 0.5 || (roll < 0.8 && r() < 0.5)) stock[id] = charge(r); // la mitad, los 4; un 20 %, ninguno
  const unknown = r() < 0.5 ? 1 + int(r, 15 - Object.keys(stock).length) : 0;
  for (let i = 0; i < unknown; i++) stock[`q${i}`] = int(r, 3);
  return stock;
}
// El grupo de (5b): de 13 a 16 desconocidas, que con las 4 conocidas no caben en 16 claves. 3 de cada 4, con desconocidas a 0
// y con cargas; la otra, con 16 claves y todas con cargas, el borde en el que recortar una de más ya pierde algo
function crowdedStock(r: () => number): RowStock {
  const unknown = 13 + int(r, 3);
  const full = r() < 0.25;
  const stock: RowStock = {};
  for (const id of KNOWN) if (Object.keys(stock).length < 16 - unknown && (full || r() < 0.5)) stock[id] = full ? 1 + int(r, STOCK_TOP - 1) : charge(r);
  for (let i = 0; i < unknown; i++) stock[`q${i}`] = full || i === 1 ? 1 + int(r, 2) : i === 0 ? 0 : int(r, 3);
  return stock;
}

// Si las 4 conocidas y las desconocidas de la fila caben en 16 claves, la 1.4 las escribe todas. Si no, omite las que valen 0
// (GDD §13 d, O-215): ahí se comparan las cargas, y una clave que falta cuenta como 0
const fits = (stock: RowStock) => KNOWN.length + unknownKeys(stock).length <= 16;
const charges = (stock: RowStock) => Object.fromEntries(Object.entries(stock).filter(([, n]) => n > 0));

const MIXED = 'regla (5b) con desconocidas a 0 y con cargas';
const FULL = 'regla (5b) con 16 claves, todas con cargas';
const stockTags = (stock: RowStock) => {
  const unknown = unknownKeys(stock).map((k) => stock[k]);
  return [
    `stock ${KNOWN.every((id) => id in stock) ? 'con los 4 conocidos' : 'sin alguno conocido'}`,
    `desconocidas ${unknown.length}`,
    ...KNOWN.filter((id) => id in stock).map((id) => amountTag(`stock.${id}`, stock[id], STOCK_TOP)),
    fits(stock) ? 'regla (5a)' : 'regla (5b)',
    ...(!fits(stock) && unknown.includes(0) && unknown.some((n) => n > 0) ? [MIXED] : []),
    ...(!fits(stock) && Object.keys(charges(stock)).length === 16 ? [FULL] : [])
  ];
};

function bridgeCase(p: Played, stock: RowStock): Case {
  const expected = { ...p, stock: { wind: 0, powder: 0, calibrated: 0, light: 0, ...stock } };
  return { writer: '1.3.x', row: serializeBridge(p, { v: 4, stock }), byHand: rowV4(p, stock), expected, starter: false, tags: [...commonTags(p), amountTag('xp', p.xp, XP_TOP), familyTag(p), ...stockTags(stock)] };
}
const caseV4 = (r: () => number) => bridgeCase(played13(r), randomStock(r));
const caseV4Crowded = (r: () => number) => bridgeCase(played13(r), crowdedStock(r));

// Los casos que cada formato tiene que tocar al menos 1 vez
const amounts = (name: string) => ['a 0', 'en el tope', 'al azar'].map((x) => `${name} ${x}`);
const shipCases = (ships: readonly Ship[]) => [
  ...subsets(ships.slice(1)).map((s) => `barcos ${['sloop', ...s].join('+')}`),
  ...ships.map((c) => `activo ${c}`),
  ...ships.flatMap((c) => AXES.flatMap((a) => LEVELS.map((n) => `${c} ${a} N${n}`))),
  ...amounts('oro')
];
const familyCases = subsets(FAMILIES).flatMap((fs) => ['none', ...fs].map((f) => `familias [${fs.join(',')}] en uso ${f}`));
const stockCases = (from: number, to: number) => [
  'stock sin alguno conocido',
  ...Array.from({ length: to - from + 1 }, (_, n) => `desconocidas ${from + n}`),
  ...KNOWN.flatMap((id) => amounts(`stock.${id}`)),
  'regla (5b)',
  MIXED
];
const cases13 = [...shipCases(SHIPS), ...amounts('xp'), ...familyCases];

interface Format {
  label: string;
  seed: number;
  rows: number;
  make: (r: () => number) => Case;
  writers: string[];
  cases: string[];
  least?: Record<string, number>; // el mínimo de un caso, si no es 1
}
const FORMATS: Format[] = [
  { label: 'v: 1', seed: 1, rows: ROWS, make: caseV1, writers: ['1.0.3'], cases: shipCases(SHIPS_10) },
  { label: 'v: 2', seed: 2, rows: ROWS, make: caseV2, writers: ['1.0.3', '1.2.0', '1.2.1', 'rowV2'], cases: [...shipCases(SHIPS), ...amounts('xp')] },
  { label: 'v: 3', seed: 3, rows: ROWS, make: caseV3, writers: ['1.2.1', '1.3.0', '1.3.x'], cases: cases13 },
  { label: 'v: 4 del puente', seed: 4, rows: ROWS, make: caseV4, writers: ['1.3.x'], cases: [...cases13, 'stock con los 4 conocidos', ...stockCases(0, 16), 'regla (5a)'] },
  { label: 'v: 4 del puente que con las 4 conocidas pasa de 16 claves (5b)', seed: 5, rows: CROWDED_ROWS, make: caseV4Crowded, writers: ['1.3.x'], cases: [...cases13, ...stockCases(13, 16), FULL], least: { [MIXED]: 200 } }
];

// La 1.4 lee la fila, la escribe, relee lo escrito y lo vuelve a escribir: 2 veces si la fila cabe en 16 claves (la 2.ª sale
// igual que la 1.ª, así que no hay más que releer) y 3 si no. Da las filas escritas
function checkCase({ row: from, byHand, expected, starter }: Case, i: number): string[] {
  const row = stored(roundTrip(from));
  expect(row).toEqual(byHand); // la fila de partida lleva toda la partida generada
  const fit = fits(expected.stock);
  const { stock, ...progress } = expected;
  const seen = (s: RowStock) => (fit ? s : charges(s));
  const write = (p: SavedProgress) => JSON.stringify(serializeProgress(progressOf(p))); // progressOf: la copia que hace el servidor
  const reload = (text: string) => stored(JSON.parse(text));

  // (1) la 1.4 la acepta, y la lee con todo
  const read = parseRow(row);
  expect({ i, row, read }).toEqual({ i, row, read: { progress: expected, starter } });
  const texts: string[] = [];
  let last = read!.progress;
  for (const n of fit ? [1] : [1, 2]) {
    const text = write(last);
    const at = { i, row, n };
    const written = JSON.parse(text);
    // (2) lo escrito es v: 4, y nunca con más de 16 claves en `stock`
    expect({ ...at, v: written.v, over16: Object.keys(written.stock).length > 16 }).toEqual({ ...at, v: 4, over16: false });
    // (3) lo releído es lo de la fila de partida, ya sin bienvenida
    const reread = parseRow(reload(text));
    expect({ ...at, reread: reread && { ...reread, progress: { ...reread.progress, stock: seen(reread.progress.stock) } } }).toEqual({ ...at, reread: { progress: { ...progress, stock: seen(stock) }, starter: false } });
    // (4) el puente acepta lo escrito y lee lo mismo, con el stock aparte
    const bridge = parseBridge(reload(text));
    expect({ ...at, bridge: bridge && { progress: bridge.progress, stock: bridge.carry.v === 4 ? seen(bridge.carry.stock) : null } }).toEqual({ ...at, bridge: { progress, stock: seen(stock) } });
    texts.push(text);
    last = reread!.progress;
  }
  // (5a) si cabe en 16 claves, escribir otra vez lo releído da la misma fila, byte a byte; (5b) si no cabe, la da desde la 2.ª
  const again = write(last);
  expect({ i, row, again }).toEqual({ i, row, again: texts[texts.length - 1] });
  return [...texts, again];
}

describe('AC-291 (a): la fila de cada formato publicado pasa por la 1.4 sin perder nada', () => {
  test.each(FORMATS)('$label: $rows filas leídas, escritas en v: 4 y releídas con el mismo progreso, también por el puente', ({ label, seed, rows, make, writers, cases, least }) => {
    const r = createRng(291 + seed);
    const seen = new Map<string, number>([...writers.map((w) => `escritor ${w}`), ...cases].map((c) => [c, 0]));
    for (let i = 0; i < rows; i++) {
      const c = make(r);
      checkCase(c, i);
      for (const tag of [`escritor ${c.writer}`, ...c.tags]) seen.set(tag, (seen.get(tag) ?? NaN) + 1);
    }
    const count = (group: string) => {
      const found = [...seen].filter(([c]) => c.startsWith(`${group} `)).map(([c, n]) => `${c.slice(group.length + 1)}: ${n}`);
      return found.length ? [`${group}: ${found.join(' · ')}`] : [];
    };
    const [rarest, fewest] = [...seen].reduce((a, b) => (b[1] < a[1] ? b : a));
    console.log([`AC-291 (a), ${label}: ${rows} filas, ${seen.size} casos de cobertura; el que menos sale, «${rarest}», ${fewest} veces`, ...['escritor', 'barcos', 'oro', 'xp', 'familias', 'desconocidas', 'regla'].flatMap(count)].join('\n'));
    // cada caso de la cobertura sale al menos 1 vez (o su mínimo), y ninguno fuera de la lista, que daría NaN
    expect([...seen].filter(([c, n]) => !(n >= (least?.[c] ?? 1)))).toEqual([]);
  });

  // La fila con la que dev vio que (5) chocaba con la regla de recorte (BACKLOG, «AC-291 (5) frente a la regla de recorte»)
  test('(5b) 13 desconocidas, 5 a 0 y 8 a 1, sin las conocidas: la 1.ª escritura lleva las 8 con cargas, y desde la 2.ª, también las 4 conocidas a 0', () => {
    const stock = Object.fromEntries(Array.from({ length: 13 }, (_, n) => [`q${n}`, n < 5 ? 0 : 1]));
    const sloop: Played = { gold: 10, xp: 5, ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'sloop', families: [], family: 'none' };
    const written = checkCase(bridgeCase(sloop, stock), 0).map((text) => JSON.parse(text).stock);
    const charged = { q5: 1, q6: 1, q7: 1, q8: 1, q9: 1, q10: 1, q11: 1, q12: 1 };
    const withKnown = { wind: 0, powder: 0, calibrated: 0, light: 0, ...charged };
    expect(written).toEqual([charged, withKnown, withKnown]);
  });
});
