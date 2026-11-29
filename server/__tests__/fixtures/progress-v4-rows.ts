// Filas v: 4 de la 1.4 (GDD §13, «Formato de la fila (1.4)») para los tests del puente 1.3.x (AC-284): la de AC-284 (a) y
// los rechazos de AC-282 (c), que el puente comparte con la 1.4. Se escriben a mano, no con serializeProgress, para que un
// fallo del escritor no quede oculto en la siembra
import { GOLD_CAP, XP_CAP } from '../../../src/game/constants';
import { SavedProgress } from './progress-1.3.x';
import { rowV1, rowV2 } from './progress-rows';

export const N1 = { cannons: 1, hull: 1, sails: 1 };
export const lv = (cannons: number, hull: number, sails: number) => ({ cannons, hull, sails });

// El `stock` de AC-284 (a): los 4 pertrechos de la 1.4 y una clave que ni la 1.4 conoce hoy (`shield`)
export const STOCK = { wind: 3, powder: 0, calibrated: 57, light: 20, shield: 2 };
// Una v: 3 con 2 barcos, las 2 familias con la española en uso y algún nivel por encima de 1, y la misma fila en v: 4 con
// ese `stock`, con las 8 claves en el orden de GDD §13
export const V3 = { v: 3, gold: 4321, xp: 2500, ships: { sloop: lv(3, 1, 2), frigate: lv(2, 2, 1) }, activeShip: 'frigate', families: ['gb', 'es'], family: 'es' };
export const V4 = { ...V3, v: 4, stock: STOCK };
// Lo que se juega con las dos: lo mismo que la 1.3.0 juega con la v: 3
export const PLAYED: SavedProgress = { gold: 4321, xp: 2500, ships: { sloop: lv(3, 1, 2), frigate: lv(2, 2, 1) }, activeShip: 'frigate', families: ['gb', 'es'], family: 'es' };

const ownKey = (key: string, value: unknown) => JSON.parse(`{${JSON.stringify(key)}: ${JSON.stringify(value)}}`); // una clave propia, también «__proto__»
export const stockKeys = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, 1]));
const withoutKey = (row: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== key));

// Los casos literales de AC-282 (c), que se rechazan como registro corrupto sin tocar la fila (AC-131)
export const AC282C_LITERAL: [string, unknown][] = [
  ['una v: 4 sin stock', withoutKey(V4, 'stock')],
  ['una v: 4 con una clave de más', { ...V4, hp: 100 }],
  ['un stock que no es un objeto', { ...V4, stock: [3, 0, 57, 20] }],
  ['un stock con 17 claves', { ...V4, stock: stockKeys(17) }],
  ['un stock con una clave «Wind»', { ...V4, stock: { ...STOCK, Wind: 1 } }],
  ['un stock con una clave «1x»', { ...V4, stock: { ...STOCK, '1x': 1 } }],
  ['un stock con un valor −1', { ...V4, stock: { ...STOCK, wind: -1 } }],
  ['un stock con un valor 10 000', { ...V4, stock: { ...STOCK, calibrated: 10_000 } }],
  ['un stock con un valor 2,5', { ...V4, stock: { ...STOCK, light: 2.5 } }],
  ['una v: 3 con stock', { ...V3, stock: STOCK }]
];

// AC-282 (c) completo: los literales y el resto de GDD §13 («una v: 4 sin alguna de sus 8 claves», «stock que no sea un
// objeto», «con una clave que no tenga la forma de un id», «un valor que no sea un entero de 0 a 9 999», «una v: 1 a v: 3
// con stock»), más las reglas de la v: 3 en las 7 claves que comparte la v: 4. El id: ^[a-z][a-z0-9]{1,15}$
export const AC282C: [string, unknown][] = [
  ...AC282C_LITERAL,
  ...(['gold', 'xp', 'ships', 'activeShip', 'families', 'family'] as const).map((k): [string, unknown] => [`una v: 4 sin ${k}`, withoutKey(V4, k)]),
  ['un stock nulo', { ...V4, stock: null }],
  ['un stock como texto', { ...V4, stock: 'wind:3' }],
  ['un stock como número', { ...V4, stock: 3 }],
  ['un stock con 32 claves', { ...V4, stock: stockKeys(32) }],
  ['un stock con una clave de 1 letra', { ...V4, stock: { ...STOCK, w: 1 } }],
  ['un stock con una clave de 17 caracteres', { ...V4, stock: { ...STOCK, abcdefghijklmnopq: 1 } }],
  ['un stock con una clave vacía', { ...V4, stock: { ...STOCK, '': 1 } }],
  ['un stock con una clave con guion bajo', { ...V4, stock: { ...STOCK, wind_2: 1 } }],
  ['un stock con una clave con guion', { ...V4, stock: { ...STOCK, 'wind-2': 1 } }],
  ['un stock con una clave con espacio', { ...V4, stock: { ...STOCK, 'wind ': 1 } }],
  ['un stock con una clave con tilde', { ...V4, stock: { ...STOCK, pólvora: 1 } }],
  ['un stock con una clave «__proto__»', { ...V4, stock: { ...STOCK, ...ownKey('__proto__', 1) } }],
  ['un stock con un valor como texto', { ...V4, stock: { ...STOCK, wind: '3' } }],
  ['un stock con un valor nulo', { ...V4, stock: { ...STOCK, wind: null } }],
  ['un stock con un valor lista', { ...V4, stock: { ...STOCK, wind: [3] } }],
  ['un stock con un valor objeto', { ...V4, stock: { ...STOCK, wind: { n: 3 } } }],
  ['un stock con un valor booleano', { ...V4, stock: { ...STOCK, wind: true } }],
  ['un stock con una clave desconocida y un valor 10 000', { ...V4, stock: { ...STOCK, shield: 10_000 } }],
  ['una v: 2 con stock', { ...rowV2({ gold: 10, upgrades: N1, ownedShips: ['sloop'], activeShip: 'sloop', xp: 5 }), stock: STOCK }],
  ['una v: 1 con stock', { ...rowV1({ gold: 10, upgrades: N1, ownedShips: ['sloop'], activeShip: 'sloop', xp: 0 }), stock: STOCK }],
  ['una v: 3 con un stock vacío', { ...V3, stock: {} }],
  ['una v: 4 con upgrades', { ...V4, upgrades: N1 }],
  ['una v: 4 con oro negativo', { ...V4, gold: -1 }],
  ['una v: 4 con oro por encima del tope', { ...V4, gold: GOLD_CAP + 1 }],
  ['una v: 4 con xp por encima del tope', { ...V4, xp: XP_CAP + 1 }],
  ['una v: 4 con ships vacío', { ...V4, ships: {} }],
  ['una v: 4 con un barco desconocido', { ...V4, ships: { ...V4.ships, galleon: N1 } }],
  ['una v: 4 con nivel 4', { ...V4, ships: { ...V4.ships, sloop: lv(4, 1, 1) } }],
  ['una v: 4 con el barco activo fuera de ships', { ...V4, activeShip: 'line' }],
  ['una v: 4 con una familia repetida', { ...V4, families: ['gb', 'gb'] }],
  ['una v: 4 con family que no está en families', { ...V4, families: ['gb'], family: 'es' }],
  ['v: 4 como texto', { ...V4, v: '4' }],
  ['v: 5', { ...V4, v: 5 }],
  ['v: 4,5', { ...V4, v: 4.5 }]
];
