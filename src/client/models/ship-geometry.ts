// Barcos procedurales según docs/game/ASSET-SPEC.md §8: casco por loft + aparejo + piezas, fusionados en
// 1 geometría por LOD (1 draw call por barco) con colores por vértice. Ejes del asset: +Y arriba, +Z proa,
// +X babor; origen en la flotación, en el centro de la eslora del casco. Mismo contrato que un .glb futuro.
import * as THREE from 'three';
import { ShipKind } from '../../game/constants';
import { LIGHTING, RING_COLORS, SHIP_LOOKS, ShipLook, TOP_FACE } from '../art';
import { creaseNormals, GeoBuilder, lin, trs, Vec3 } from './geometry-utils';
import { POWER_FX } from '../vfx/powers';

const deg = Math.PI / 180;

// ---- §8.1 Perfiles del casco: u, a (semimanga en cubierta), b (en la flotación), s (arrufo), k (quilla) ----
type ProfileRow = readonly [number, number, number, number, number];

const PROFILES: Record<'standard' | 'fine' | 'full' | 'flat', readonly ProfileRow[]> = {
  standard: [
    [-0.5, 0.8, 0.62, 1.3, 0.35], [-0.4, 0.96, 0.85, 1.15, 0.75], [-0.25, 1.0, 0.93, 1.04, 1.0], [0, 1.0, 0.95, 1.0, 1.0],
    [0.2, 0.97, 0.88, 1.03, 1.0], [0.36, 0.72, 0.56, 1.12, 0.85], [0.5, 0, 0, 1.28, 0.3]
  ],
  fine: [
    [-0.5, 0.62, 0.48, 1.18, 0.35], [-0.4, 0.88, 0.78, 1.08, 0.75], [-0.25, 1.0, 0.92, 1.02, 1.0], [0, 1.0, 0.94, 1.0, 1.0],
    [0.2, 0.92, 0.82, 1.02, 1.0], [0.36, 0.55, 0.42, 1.1, 0.85], [0.5, 0, 0, 1.25, 0.3]
  ],
  full: [
    [-0.5, 0.92, 0.8, 1.4, 0.45], [-0.4, 1.0, 0.93, 1.22, 0.85], [-0.25, 1.0, 0.97, 1.05, 1.0], [0, 1.0, 0.97, 1.0, 1.0],
    [0.2, 1.0, 0.95, 1.04, 1.0], [0.36, 0.88, 0.78, 1.15, 0.9], [0.5, 0.3, 0.18, 1.3, 0.5]
  ],
  flat: [
    [-0.5, 0.86, 0.78, 1.1, 0.4], [-0.4, 0.98, 0.94, 1.04, 0.8], [-0.25, 1.0, 0.98, 1.0, 1.0], [0, 1.0, 0.98, 1.0, 1.0],
    [0.2, 1.0, 0.97, 1.0, 1.0], [0.36, 0.92, 0.85, 1.04, 0.9], [0.5, 0.45, 0.3, 1.12, 0.5]
  ]
};

// D23: 13 estaciones (u cada 1/12) en LOD0; antes, las 7 filas de la tabla, que daban 6 facetas a lo largo de la eslora
const LOD0_STATIONS = Array.from({ length: 13 }, (_, i) => -0.5 + i / 12);
const LOD1_STATIONS = [-0.5, -0.25, 0, 0.36, 0.5]; // §7

// Oclusión horneada (D23): multiplicador de COLOR_0 en la tira de cubierta junto a la borda, en los primeros 0,4 m de
// mástiles y castillos y en el borde inferior de la cara V2–V3 del casco
const AO = 0.85;
const AO_HEIGHT = 0.4;
const ao = (c: THREE.Color) => c.clone().multiplyScalar(AO);

const STANDARD = { w: 6.0, h: 4.0, mark: 2.0 }; // estandarte del Capitán (D25), m
const BAND = 1.0; // franja de portas (D36), m: contiene la porta de 0,8 m con 0,1 m de franja arriba y abajo en la maestra
// Paños (D36, D40): ancho de paño (w), m, de cuadras y cangrejas y, en el jugador y la paleta pirata, también de los paños
// radiales de foques y latinas. El mercante conserva sus filas de foque y latina de `row` m (D36)
const CLOTH: Record<ShipKind, { w: number; row?: number }> = {
  player: { w: 0.55 },
  merchant: { w: 0.7, row: 0.9 },
  pirate: { w: 0.5 }
};

// §8.2.1 (D40): tonos de lona en bolsas barajadas. Cada grupo de 3 paños seguidos es una permutación de los tonos
// (0 sail, 1 sail.mid, 2 sail.alt) elegida por un hash de (clase, vela, grupo), sin empezar por el tono del último paño
// del grupo anterior: dos paños vecinos nunca comparten tono y cada tono cubre ⌊n/3⌋ o ⌈n/3⌉ de los n paños
const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
function hash32(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x27d4eb2f, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
const strHash = (s: string) => [...s].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
export function clothTones(assetId: string, sail: number, n: number): number[] {
  const key = strHash(assetId);
  const out: number[] = [];
  for (let group = 0; out.length < n; group++) {
    const ok = PERMS.filter((p) => group === 0 || p[0] !== out[out.length - 1]);
    out.push(...ok[hash32(key, sail, group) % ok.length]);
  }
  return out.slice(0, n);
}

// §8.2.2 (D62): tonos de las n tablas de la superficie s (0 = cubierta; 1, 2… = tapas de castillos y camaretas en el
// orden de la receta): 0 deck, 1 deck.mid, 2 deck.alt. En la cubierta, el trancanil (j = 0 y n − 1) va en deck.mid. El
// interior va en grupos de 3 tablas, cada uno una permutación elegida por un hash de (clase, s, grupo) entre las que
// (i) no empiezan por el tono de la tabla anterior, (ii) no repiten la permutación del grupo anterior, (iii) si quedan 2
// tablas, son clara y oscura, y (iv) en la cubierta, no dejan en deck.mid la última tabla del interior, junto al trancanil
export function deckTones(assetId: string, s: number, n: number): number[] {
  const main = s === 0;
  const m = main ? n - 2 : n;
  const key = strHash(`${assetId}:deck`);
  const out: number[] = [];
  let prev = main ? 1 : -1;
  let prevPerm = -1;
  for (let group = 0; out.length < m; group++) {
    const left = m - out.length;
    const ok = PERMS.flatMap((p, i) =>
      p[0] !== prev && i !== prevPerm && (left !== 2 || (p[0] !== 1 && p[1] !== 1)) && !(main && left <= 3 && p[left - 1] === 1) ? [i] : []
    );
    if (!ok.length) throw new Error(`§8.2.2: sin permutación para ${assetId}, superficie ${s}, ${n} tablas`);
    const pick = ok[hash32(key, s, group) % ok.length];
    out.push(...PERMS[pick].slice(0, Math.min(3, left)));
    prev = out[out.length - 1];
    prevPerm = pick;
  }
  return main ? [1, ...out, 1] : out;
}

// Colores de las n tablas de la superficie s en LOD0: los 3 tonos de §8.2.2 (D62) o, sin deck.mid (el Capitán),
// deck / deck.alt alternos (D36)
function plankColors(r: ShipRecipe, look: ShipLook, s: number, n: number): THREE.Color[] {
  if (!look.deckMid) return Array.from({ length: n }, (_, j) => lin(j % 2 ? look.deckAlt : look.deck));
  const tones = [lin(look.deck), lin(look.deckMid), lin(look.deckAlt)];
  return deckTones(r.assetId, s, n).map((t) => tones[t]);
}

interface Station { a: number; b: number; s: number; k: number }

// D23: la tabla de perfiles se interpola con Catmull-Rom (Hermite con las tangentes por diferencias finitas sobre el
// paso no uniforme de u); las filas de la tabla se respetan. Antes era lineal entre filas
function sample(profile: readonly ProfileRow[], u: number): Station {
  const n = profile.length;
  const row = (p: ProfileRow): Station => ({ a: p[1], b: p[2], s: p[3], k: p[4] });
  if (u <= profile[0][0]) return row(profile[0]);
  if (u >= profile[n - 1][0]) return row(profile[n - 1]);
  let i = 0;
  while (u > profile[i + 1][0]) i++;
  const p = profile[i];
  const q = profile[i + 1];
  const h = q[0] - p[0];
  const t = (u - p[0]) / h;
  const slope = (j: number, c: number) => {
    const lo = profile[Math.max(0, j - 1)];
    const hi = profile[Math.min(n - 1, j + 1)];
    return (hi[c] - lo[c]) / (hi[0] - lo[0]);
  };
  const t2 = t * t;
  const t3 = t2 * t;
  const v = (c: number) =>
    (2 * t3 - 3 * t2 + 1) * p[c] + (t3 - 2 * t2 + t) * h * slope(i, c) + (-2 * t3 + 3 * t2) * q[c] + (t3 - t2) * h * slope(i + 1, c);
  return { a: Math.max(0, v(1)), b: Math.max(0, v(2)), s: v(3), k: Math.max(0, v(4)) };
}

// ---- §8.4 Recetas por clase ----
type ZY = readonly [number, number]; // (z, y), como en las tablas de clase

interface SquareSail { w: number; h: number; yb: number }

interface MastDef {
  z: number;
  h: number; // altura de la punta sobre la flotación
  baseY?: number; // base sobre un castillo (mesana del mercante)
  squares?: SquareSail[];
  // leech: relinga de D107 (m de ancho), una franja del color de los palos en la baluma C→D, solo en LOD1 (leechBand)
  gaff?: { A: ZY; B: ZY; C: ZY; D: ZY; leech?: number };
  lateen?: { A: ZY; B: ZY; C: ZY };
  topY?: number; // cofa (LOD0)
}

// trim: castillo con los costados y el espejo dorados (la popa del Galeón)
interface BoxDef { size: Vec3; pos: Vec3; kind: 'castle' | 'lantern' | 'cargo' | 'figurehead'; trim?: true }
interface FireAt { z: number; y?: number }

export interface ShipRecipe {
  assetId: string;
  sbKind: 'ship' | 'npc';
  look: ShipKind;
  L: number;
  B: number;
  F: number;
  D: number;
  bowsprit: number;
  railH: number;
  profile: keyof typeof PROFILES;
  rake: number; // caída de los mástiles hacia popa (rad)
  masts: MastDef[];
  flagMast: number; // índice del palo mayor
  jibs: { H: Vec3; T: Vec3 | 'tip'; C: Vec3 }[];
  boxes: BoxDef[];
  barrels: Vec3[];
  cannonZ: number[];
  cannonY: number;
  // Franjas de portas propias (D102: el Navío, con 2, S6): cada una con su línea de cañones `y` y sus `z`, que suman cannonZ.
  // Sin ellas, 1 franja de BAND m en cannonY (D36). bandH: el alto de cada franja; portH: el de la porta (0,8 m sin ellas)
  bands?: { y: number; z: number[] }[];
  bandH?: number;
  portH?: number;
  cannon: [number, number, number]; // radio superior (boca), inferior, largo
  sailStyle: 'plain' | 'notched' | 'striped' | 'banded'; // banded: 4 filas con la inferior de franja (Capitán, I2)
  sailStripe?: string; // franja propia de la receta (D46) cuando su facción no la tiene
  band?: string; // color propio de la franja de portas (el oro del Galeón, §8.4)
  deckD36?: readonly [string, string]; // tablas alternas de D36 (clara, oscura) en lugar de los 3 tonos de §8.2.2 (I2)
  deckLod1?: string; // cubierta lisa de LOD1 propia de la receta, cuando no es la media de su facción (Cañonera, §8.4)
  battery?: 'deck'; // cañones sobre cubierta, en cureña y sin portas (Cañonera, §8.4)
  mortarZ?: number; // mortero en (0, yd + 0,6, z), también en LOD1 (Cañonera)
  smoke2?: boolean; // socket_smoke_02 en (0, yd(+0,20) + 0,5, +0,20·L) (Cañonera, D25)
  flagStyle: 'pennant' | 'flag' | 'standard'; // standard: el estandarte del Capitán (D25)
  trimRail: boolean;
  cannonScale: number; // escala del fogonazo y del humo (VFX §1)
  knifeOpen?: number; // apertura de las velas de cuchillo (D12): 25° por defecto, 35° solo si la clase no pasa AS-V14
  // Excepciones de socket_fire_01…03 (D22, AS-V17): z propia y, si cae sobre una superestructura, y = su tapa + 0,3.
  // x sigue la fórmula (+0,2·B / −0,2·B / 0)
  fire?: [FireAt?, FireAt?, FireAt?];
  radius: number; // sb_radius
  mastHeight: number;
  pick: Vec3;
}

const SLOOP: ShipRecipe = {
  assetId: 'ship_sloop', sbKind: 'ship', look: 'player',
  L: 16, B: 4.4, F: 1.5, D: 0.8, bowsprit: 4.5, railH: 0.5, profile: 'standard', rake: 0,
  masts: [{ z: 1.5, h: 14.5, gaff: { A: [1.1, 2.8], B: [1.1, 10.6], C: [-5.3, 11.8], D: [-7.4, 3.4] }, squares: [{ w: 5.6, h: 2.4, yb: 11.4 }] }],
  flagMast: 0,
  jibs: [{ H: [0, 12.0, 1.8], T: 'tip', C: [0, 2.9, 6.47] }],
  boxes: [{ size: [2.6, 0.7, 2.4], pos: [0, 2.1, -6.6], kind: 'castle' }],
  barrels: [],
  fire: [undefined, undefined, { z: -4.4 }], // _03 fuera de la camareta (13 % de solape con la fórmula)
  cannonZ: [-4.5, -1.5, 1.5, 4.5], cannonY: 0.9, cannon: [0.22, 0.28, 1.2], // D23: radios ≈ ×1,7
  sailStyle: 'plain', flagStyle: 'pennant', trimRail: false, cannonScale: 0.8,
  radius: 9, mastHeight: 14.5, pick: [3.2, 14.5, 8.0]
};

const BRIGANTINE: ShipRecipe = {
  assetId: 'ship_brigantine', sbKind: 'ship', look: 'player',
  L: 24, B: 6.2, F: 2.0, D: 1.1, bowsprit: 6.0, railH: 0.7, profile: 'standard', rake: 0,
  masts: [
    { z: 5.5, h: 18, squares: [{ w: 9.0, h: 3.6, yb: 4.4 }, { w: 7.4, h: 3.2, yb: 8.3 }, { w: 5.6, h: 2.4, yb: 11.8 }], topY: 8.1 },
    { z: -3.0, h: 19.5, gaff: { A: [-3.4, 3.8], B: [-3.4, 13.6], C: [-11.4, 15.0], D: [-12.4, 4.4] }, squares: [{ w: 5.8, h: 2.6, yb: 15.4 }] }
  ],
  flagMast: 1,
  jibs: [{ H: [0, 14.8, 5.8], T: [0, 4.89, 17.58], C: [0, 3.44, 11.1] }],
  boxes: [{ size: [4.0, 1.0, 4.0], pos: [0, 2.8, -9.6], kind: 'castle' }],
  barrels: [],
  fire: [undefined, undefined, { z: -6.0 }], // _03 fuera de la camareta (33 %)
  cannonZ: [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5], cannonY: 1.2, cannon: [0.24, 0.3, 1.4], // D23: radios ≈ ×1,7
  sailStyle: 'plain', flagStyle: 'pennant', trimRail: false, cannonScale: 1.0,
  radius: 13, mastHeight: 19.5, pick: [4.8, 19.5, 12.0]
};

const FRIGATE: ShipRecipe = {
  assetId: 'ship_frigate', sbKind: 'ship', look: 'player',
  L: 34, B: 8.6, F: 2.8, D: 1.5, bowsprit: 8.0, railH: 1.0, profile: 'standard', rake: 0,
  masts: [
    { z: 10, h: 24, squares: [{ w: 12.0, h: 4.6, yb: 5.6 }, { w: 9.8, h: 4.0, yb: 10.6 }, { w: 7.4, h: 3.0, yb: 15.0 }], topY: 10.3 },
    { z: 0.5, h: 27, squares: [{ w: 13.2, h: 5.0, yb: 5.6 }, { w: 10.8, h: 4.4, yb: 11.0 }, { w: 8.0, h: 3.2, yb: 15.8 }], topY: 10.7 },
    { z: -9.5, h: 21, gaff: { A: [-9.9, 5.4], B: [-9.9, 13.0], C: [-16.9, 14.6], D: [-18.4, 6.0] }, squares: [{ w: 7.6, h: 3.2, yb: 14.0 }] }
  ],
  flagMast: 1,
  jibs: [
    { H: [0, 18.7, 10.3], T: [0, 5.35, 21.08], C: [0, 4.34, 15.15] },
    { H: [0, 21.6, 10.3], T: [0, 6.58, 24.46], C: [0, 4.34, 16.67] }
  ],
  boxes: [
    { size: [6.9, 1.6, 9.0], pos: [0, 3.96, -12.5], kind: 'castle' },
    { size: [5.6, 1.0, 5.5], pos: [0, 3.64, 12.25], kind: 'castle' },
    { size: [0.35, 0.55, 0.35], pos: [2.6, 5.4, -16.8], kind: 'lantern' },
    { size: [0.35, 0.55, 0.35], pos: [-2.6, 5.4, -16.8], kind: 'lantern' },
    { size: [0.9, 0.6, 0.06], pos: [-2.0, 3.0, -17.05], kind: 'lantern' },
    { size: [0.9, 0.6, 0.06], pos: [0, 3.0, -17.05], kind: 'lantern' },
    { size: [0.9, 0.6, 0.06], pos: [2.0, 3.0, -17.05], kind: 'lantern' }
  ],
  barrels: [],
  // _01 fuera del castillo de proa (20 %); _03 sobre el alcázar, en su tapa (4,76) + 0,3 (estaba dentro al 100 %)
  fire: [{ z: 7.4 }, undefined, { z: -12.5, y: 5.06 }],
  cannonZ: [-11.5, -8.5, -5.5, -2.5, 0.5, 3.5, 6.5, 9.5], cannonY: 1.68, cannon: [0.26, 0.32, 1.6], // D23: radios ≈ ×1,7
  sailStyle: 'plain', flagStyle: 'pennant', trimRail: true, cannonScale: 1.2,
  radius: 18, mastHeight: 27, pick: [7.0, 27.0, 17.0]
};

// D102 (ART-DIRECTION; BACKLOG AC-227 e): la Goleta y el Navío «sin familia», con las recetas de ASSET-SPEC §8.4 de D64, las
// de la lámina (`scripts/ux/laminas/code/export-sin-familia.ts`). Los puños de los foques salen del tope del bauprés: S es
// su pie y tAt(…, f) el punto a la fracción f de su largo (bauprés + 1), con 20° de arrufo (0,342 / 0,94)
const jibFoot = (F: number, L: number): Vec3 => [0, 1.25 * F, L / 2 - 1];
const jibTip = (F: number, L: number, bowsprit: number, f: number): Vec3 => {
  const s = jibFoot(F, L);
  const k = (bowsprit + 1) * f;
  return [0, +(s[1] + 0.342 * k).toFixed(3), +(s[2] + 0.94 * k).toFixed(3)];
};
const jibClew = (H: Vec3, T: Vec3, y: number): Vec3 => [0, y, +(H[2] + 0.45 * (T[2] - H[2])).toFixed(3)];

const goletaT = [jibTip(1.6, 22, 7, 0.5), jibTip(1.6, 22, 7, 1)];
const SCHOONER: ShipRecipe = {
  ...SLOOP, assetId: 'ship_schooner', L: 22, B: 5.6, F: 1.6, D: 0.9, bowsprit: 7.0, railH: 0.56, profile: 'standard', rake: 0,
  masts: [
    // D107: la relinga en la cangreja de trinquete, que separa las 2 cangrejas con cualquier fase del balanceo (LOD1)
    { z: 4.0, h: 18.0, gaff: { A: [3.6, 3.0], B: [3.6, 13.8], C: [-1.8, 15.0], D: [-2.4, 3.4], leech: 0.4 }, squares: [{ w: 5.4, h: 2.4, yb: 14.6 }] },
    { z: -3.3, h: 19.5, gaff: { A: [-3.7, 3.2], B: [-3.7, 15.2], C: [-10.4, 16.4], D: [-11.0, 3.6] } }
  ],
  flagMast: 1,
  jibs: [
    { H: [0, 14.0, 4.4], T: goletaT[0], C: jibClew([0, 14.0, 4.4], goletaT[0], 2.9) },
    { H: [0, 16.6, 4.4], T: goletaT[1], C: jibClew([0, 16.6, 4.4], goletaT[1], 3.2) }
  ],
  boxes: [], barrels: [], fire: undefined,
  cannonZ: [-6, -2, 2, 6], cannonY: 1.0, cannon: [0.23, 0.29, 1.3],
  sailStyle: 'plain', flagStyle: 'pennant', trimRail: false, cannonScale: 0.9,
  radius: 12, mastHeight: 19.5, pick: [2.8, 19.5, 11.0]
};

// El Navío de línea, con sus 2 franjas de portas (S6): 5 cañones por banda en cada una
const LINE_HULL = { ...SLOOP, assetId: 'ship_line', L: 42, B: 11.2, F: 3.6, D: 1.9, bowsprit: 10.0, railH: 1.2, profile: 'standard', rake: 0 } as const satisfies ShipRecipe;
const lineDeck = (z: number) => deckY(LINE_HULL, z / 42);
const lineT = [0.5, 0.75, 1.0].map((f) => jibTip(3.6, 42, 10, f));
const lineH: Vec3[] = [[0, 22, 12.5], [0, 25, 12.5], [0, 28, 12.5]];
const LINE: ShipRecipe = {
  ...LINE_HULL,
  masts: [
    { z: 12.5, h: 30, squares: [{ w: 14.6, h: 5.4, yb: 6.8 }, { w: 12.0, h: 4.8, yb: 12.8 }, { w: 9.2, h: 3.8, yb: 18.2 }], topY: 12.8 },
    { z: 1.0, h: 34, squares: [{ w: 16.0, h: 6.0, yb: 6.8 }, { w: 13.2, h: 5.2, yb: 13.4 }, { w: 10.0, h: 4.0, yb: 19.2 }], topY: 13.4 },
    { z: -11.5, h: 26, lateen: { A: [-8.6, 6.6], B: [-19.4, 7.0], C: [-20.6, 18.0] }, squares: [{ w: 9.0, h: 3.6, yb: 18.8 }], topY: 11.0 }
  ],
  flagMast: 1,
  jibs: lineH.map((H, i) => ({ H, T: lineT[i], C: jibClew(H, lineT[i], 5.6) })),
  boxes: [
    { size: [9.6, 1.6, 11.0], pos: [0, lineDeck(-15) + 0.8, -15.0], kind: 'castle' },
    { size: [8.6, 1.4, 6.0], pos: [0, lineDeck(-17.5) + 2.3, -17.5], kind: 'castle' },
    { size: [7.6, 1.2, 7.0], pos: [0, lineDeck(15.5) + 0.6, 15.5], kind: 'castle' },
    ...[-2.6, 0, 2.6].map((x): BoxDef => ({ size: [0.4, 0.6, 0.4], pos: [x, lineDeck(-17.5) + 3.3, -20.3], kind: 'lantern' })),
    ...[lineDeck(-21) - 0.45, lineDeck(-21) + 0.8].flatMap((y) => [-2.4, 0, 2.4].map((x): BoxDef => ({ size: [1.0, 0.6, 0.06], pos: [x, y, -21.05], kind: 'lantern' })))
  ],
  barrels: [],
  // Excepciones de D22 (ux, ASSET-SPEC §13, «Navío sin familia»): con la fórmula, _01 pisa el castillo de proa (z ≥ 12;
  // 14,6 % de solape) y _03 cae en el alcázar. Lo mínimo, como la Fragata: _01 a z 9,6 (0,47 %) y _03 a z −12,0, en la tapa
  // del 1.er piso y fuera del 2.º (0,01 %)
  fire: [{ z: 9.6 }, undefined, { z: -12.0, y: lineDeck(-15) + 1.6 + 0.3 }],
  cannonZ: [-17.5, -14, -10.5, -7, -3.5, 0, 3.5, 7, 10.5, 14], cannonY: 2.05, cannon: [0.26, 0.32, 1.6],
  bands: [{ y: 1.35, z: [-14, -7, 0, 7, 14] }, { y: 2.75, z: [-17.5, -10.5, -3.5, 3.5, 10.5] }], bandH: 0.9, portH: 0.55,
  sailStyle: 'plain', flagStyle: 'pennant', trimRail: true, cannonScale: 1.2,
  radius: 22, mastHeight: 34, pick: [8.0, 34.0, 21.0]
};

const PIRATE: ShipRecipe = {
  assetId: 'npc_pirate', sbKind: 'npc', look: 'pirate',
  L: 20, B: 5.0, F: 1.6, D: 0.9, bowsprit: 6.0, railH: 0.56, profile: 'fine', rake: 8 * deg,
  masts: [
    { z: 4.5, h: 16, squares: [{ w: 7.6, h: 3.2, yb: 3.6 }, { w: 6.0, h: 2.8, yb: 7.2 }] },
    { z: -2.5, h: 17.5, gaff: { A: [-2.9, 3.4], B: [-2.9, 12.0], C: [-9.4, 13.4], D: [-10.4, 3.9] } }
  ],
  flagMast: 1,
  jibs: [{ H: [0, 13.1, 4.8], T: [0, 4.39, 15.58], C: [0, 2.96, 9.65] }],
  boxes: [],
  barrels: [],
  cannonZ: [-5.6, -2.4, 0.8, 4.0], cannonY: 0.96, cannon: [0.23, 0.29, 1.3], // D23: radios ≈ ×1,7
  sailStyle: 'notched', flagStyle: 'flag', trimRail: false, cannonScale: 1.0,
  radius: 11, mastHeight: 17.5, pick: [4.1, 17.5, 10.0]
};

const MERCHANT: ShipRecipe = {
  assetId: 'npc_merchant', sbKind: 'npc', look: 'merchant',
  L: 22, B: 7.6, F: 2.4, D: 1.2, bowsprit: 4.0, railH: 0.84, profile: 'full', rake: 0,
  masts: [
    { z: 5.0, h: 16, squares: [{ w: 8.6, h: 3.6, yb: 4.6 }, { w: 7.0, h: 3.0, yb: 8.6 }] },
    { z: -2.5, h: 17.5, squares: [{ w: 9.2, h: 3.8, yb: 4.6 }, { w: 7.4, h: 3.2, yb: 8.8 }] },
    { z: -8.0, h: 12, baseY: 4.65, lateen: { A: [-5.0, 4.5], B: [-11.4, 4.8], C: [-12.4, 11.5] } }
  ],
  flagMast: 1,
  jibs: [{ H: [0, 13.1, 5.3], T: 'tip', C: [0, 3.96, 9.53] }], // D12: era la única clase sin vela a proa
  boxes: [
    { size: [6.0, 1.8, 5.4], pos: [0, 3.75, -8.3], kind: 'castle' },
    // D22: el par de z +1,0 pasa a −3,0; metía el 26 % de la elipse de socket_fire_02 dentro de una caja (Q18)
    ...[2.6, -3.0, -4.4].flatMap((z) => [1.2, -1.2].map((x): BoxDef => ({ size: [1.4, 1.4, 1.4], pos: [x, 3.1, z], kind: 'cargo' })))
  ],
  barrels: [[-1.3, 3.2, 7.6], [0, 3.2, 7.6], [1.3, 3.2, 7.6]],
  fire: [undefined, undefined, { z: -8.3, y: 4.95 }], // _03 sobre el castillo de popa, en su tapa (4,65) + 0,3 (93 %)
  cannonZ: [], cannonY: 0, cannon: [0, 0, 0],
  sailStyle: 'striped', flagStyle: 'flag', trimRail: false, cannonScale: 1.0,
  radius: 12, mastHeight: 17.5, pick: [4.9, 17.5, 11.0]
};

// Galeón del tesoro (1.6; §8.4): la versión sencilla de D88 v2, la que se ve hasta que llega su GLB y si no llega. Los colores
// del Mercante con la franja de portas y la popa alta en oro, 4 palos y 8 cañones por banda
const GALLEON_HULL = { ...MERCHANT, assetId: 'npc_merchant_galleon', L: 36, B: 12.0, F: 3.4, D: 1.8, bowsprit: 7.0, railH: 1.2 } as const satisfies ShipRecipe;
const galleonDeck = (z: number) => deckY(GALLEON_HULL, z / 36);
const galleonT = [0.55, 1.0].map((f) => jibTip(3.4, 36, 7, f));
const GALLEON: ShipRecipe = {
  ...GALLEON_HULL,
  masts: [
    { z: 11.0, h: 24, squares: [{ w: 12.4, h: 4.8, yb: 6.2 }, { w: 10.0, h: 4.0, yb: 11.2 }], topY: 11.0 },
    { z: 1.5, h: 27, squares: [{ w: 14.0, h: 5.4, yb: 6.2 }, { w: 11.4, h: 4.6, yb: 11.8 }, { w: 8.6, h: 3.4, yb: 16.6 }], topY: 11.6 },
    { z: -7.5, h: 18, lateen: { A: [-5.0, 6.5], B: [-12.4, 7.0], C: [-13.2, 16.0] } },
    { z: -14.0, h: 14, baseY: galleonDeck(-14.8) + 4.0, lateen: { A: [-12.0, 9.2], B: [-18.4, 9.6], C: [-19.0, 15.5] } } // sobre la popa
  ],
  flagMast: 1,
  jibs: [
    { H: [0, 18.0, 11.0], T: galleonT[0], C: jibClew([0, 18.0, 11.0], galleonT[0], 5.6) },
    { H: [0, 21.0, 11.0], T: galleonT[1], C: jibClew([0, 21.0, 11.0], galleonT[1], 6.2) }
  ],
  boxes: [
    { size: [10.4, 2.0, 9.0], pos: [0, galleonDeck(-13) + 1.0, -13.0], kind: 'castle', trim: true },
    { size: [9.4, 2.0, 5.5], pos: [0, galleonDeck(-14.8) + 3.0, -14.8], kind: 'castle', trim: true },
    { size: [8.0, 1.4, 6.0], pos: [0, galleonDeck(13.5) + 0.7, 13.5], kind: 'castle' },
    ...[-3.0, 0, 3.0].map((x): BoxDef => ({ size: [0.5, 0.7, 0.5], pos: [x, galleonDeck(-14.8) + 4.35, -17.3], kind: 'lantern' })),
    ...[galleonDeck(-13) + 1.0, galleonDeck(-14.8) + 3.0].flatMap((y) => [-2.8, 0, 2.8].map((x): BoxDef => ({ size: [1.0, 0.8, 0.06], pos: [x, y, -17.58], kind: 'lantern' }))),
    ...[5.6, -3.2].flatMap((z) => [1.6, -1.6].map((x): BoxDef => ({ size: [1.6, 1.1, 1.1], pos: [x, galleonDeck(z) + 0.55, z], kind: 'cargo' })))
  ],
  barrels: [],
  // AS-V17, los mismos sitios que en su GLB: _01 fuera del castillo de proa y _03 sobre el 2.º piso de la popa
  fire: [{ z: 8.1 }, undefined, { z: -14.0, y: galleonDeck(-14.8) + 4.3 }],
  cannonZ: [-12.0, -8.8, -5.6, -2.4, 0.8, 4.0, 7.2, 10.4], cannonY: 1.95, cannon: [0.26, 0.32, 1.6],
  band: SHIP_LOOKS.merchant.trim, trimRail: true, cannonScale: 1.2,
  radius: 19, mastHeight: 27, pick: [7.0, 27.0, 18.0]
};

// Capitán pirata (I2, jefe; §8.4, D43, D45, D46): perfil fino con caída de 6°, cuadras negras con la fila inferior de
// franja roja, sin foques (el bauprés solo lleva el mascarón), el estandarte en lugar de la bandera, el cañón de la Fragata
// (misma F y misma línea de cañones) y cofas solo en el trinquete y la mayor
const CAPTAIN: ShipRecipe = {
  assetId: 'npc_pirate_captain', sbKind: 'npc', look: 'pirate',
  L: 30, B: 8.0, F: 2.8, D: 1.5, bowsprit: 8.0, railH: 1.0, profile: 'fine', rake: 6 * deg,
  masts: [
    { z: 9.0, h: 21, squares: [{ w: 10.4, h: 4.2, yb: 5.2 }, { w: 8.4, h: 3.6, yb: 9.8 }], topY: 9.5 },
    { z: 0, h: 24, squares: [{ w: 11.4, h: 4.6, yb: 5.2 }, { w: 9.4, h: 4.0, yb: 10.2 }, { w: 7.0, h: 2.8, yb: 14.6 }], topY: 9.9 },
    { z: -8.5, h: 18, gaff: { A: [-8.9, 5.2], B: [-8.9, 12.0], C: [-15.0, 13.4], D: [-16.4, 5.8] } }
  ],
  flagMast: 1,
  jibs: [],
  boxes: [
    { size: [6.4, 1.6, 8.0], pos: [0, 3.96, -11.0], kind: 'castle' },
    { size: [0.6, 1.0, 1.2], pos: [0, 3.2, 15.3], kind: 'figurehead' }
  ],
  barrels: [],
  fire: [undefined, undefined, { z: -9.0, y: 5.06 }], // _03 sobre el alcázar, en su tapa (4,76) + 0,3 (AS-V17)
  cannonZ: [-8.5, -5.1, -1.7, 1.7, 5.1, 8.5], cannonY: 1.68, cannon: [0.26, 0.32, 1.6],
  sailStyle: 'banded', sailStripe: SHIP_LOOKS.pirate.band, flagStyle: 'standard', trimRail: true, cannonScale: 1.2,
  // Conserva las tablas de D36 hasta que I2 mida AD-28 con los 3 tonos (ASSET-SPEC §8.2.2, D62)
  deckD36: [TOP_FACE.deckD36Pirate.albedo, TOP_FACE.deckAltD36Pirate.albedo],
  radius: 16, mastHeight: 24, pick: [6.0, 24.0, 15.0]
};

// Cañonera pirata (I2; §8.4, D25, D43): casco chato y ancho, un solo palo con caída de 4°, cuadra y gavia con los paños
// de la paleta pirata, foque radial, 6 cañones por banda sobre cubierta en cureña, mortero y cubierta propia
const GUNBOAT: ShipRecipe = {
  assetId: 'npc_pirate_gunboat', sbKind: 'npc', look: 'pirate',
  // Conserva las tablas de D36 hasta que I2 mida AD-28 con los 3 tonos (ASSET-SPEC §8.4, D62)
  deckD36: [TOP_FACE.deckGunboat.albedo, TOP_FACE.deckAltGunboat.albedo], deckLod1: TOP_FACE.deckMeanGunboat.albedo,
  L: 28, B: 10.0, F: 1.5, D: 1.2, bowsprit: 3.0, railH: 0.9, profile: 'flat', rake: 4 * deg,
  masts: [{ z: -1.0, h: 16, squares: [{ w: 11.0, h: 5.6, yb: 3.4 }, { w: 7.0, h: 2.6, yb: 9.6 }] }],
  flagMast: 0,
  jibs: [{ H: [0, 12.0, -0.6], T: 'tip', C: [0, 2.6, 8.0] }],
  boxes: [],
  barrels: [],
  battery: 'deck', mortarZ: 3.5, smoke2: true,
  cannonZ: [-10, -6, -2, 2, 6, 10], cannonY: 0, cannon: [0.34, 0.4, 2.4],
  sailStyle: 'plain', flagStyle: 'flag', trimRail: false, cannonScale: 1.2,
  radius: 14, mastHeight: 16, pick: [5.5, 16.0, 13.0]
};

// classId de la simulación (src/game/constants.ts) → receta
export const SHIP_RECIPES: Record<string, ShipRecipe> = {
  sloop: SLOOP,
  brig: BRIGANTINE,
  schooner: SCHOONER,
  frigate: FRIGATE,
  line: LINE,
  pirate: PIRATE,
  merchant: MERCHANT,
  captain: CAPTAIN,
  gunboat: GUNBOAT,
  galleon: GALLEON
};

export const LOD_PX: [number, number] = [72, 64]; // LOD0 si L·ppm ≥ 72; LOD1 si < 64 (histéresis)

export interface ShipSockets {
  cannonsPort: THREE.Vector3[]; // 01 = el más a popa
  cannonsStbd: THREE.Vector3[];
  smoke: THREE.Vector3;
  smoke2?: THREE.Vector3; // socket_smoke_02, solo la Cañonera (D25)
  fire: THREE.Vector3[];
  label: THREE.Vector3;
  wake: THREE.Vector3;
  bow: THREE.Vector3;
}

export interface ShipExtras {
  sb_version: 1;
  sb_kind: 'ship' | 'npc';
  sb_id: string;
  sb_length: number;
  sb_beam: number;
  sb_freeboard: number;
  sb_draft: number;
  sb_mast_height: number;
  sb_radius: number;
  sb_pick: Vec3;
  sb_cannons_per_side: number;
  sb_lod_px: [number, number];
}

export interface ShipModel {
  classId: string;
  recipe: ShipRecipe;
  lods: [THREE.BufferGeometry, THREE.BufferGeometry];
  triangles: [number, number];
  hullBox: THREE.Box3; // caja del casco de LOD0, sin bauprés (AS-V03)
  sails: [[number, number][], [number, number][]]; // rangos de triángulos de vela por LOD (AS-V14)
  // Tablas por LOD y superficie (0 = cubierta; 1, 2… = tapas en el orden de la receta): un rango de triángulos por tabla,
  // de babor a estribor en la cubierta y en X en las tapas (AS-V22 a). En LOD1, una sola «tabla» lisa por superficie
  decks: [[number, number][][], [number, number][][]];
  extras: ShipExtras;
  sockets: ShipSockets;
  map?: THREE.Texture | null; // atlas de color del GLB (§13); el procedural no lleva textura
}

// ---- Construcción ----

export function deckY(r: ShipRecipe, u: number): number {
  return sample(PROFILES[r.profile], u).s * r.F;
}

// Semimanga en cubierta en u (m): las portas y los cañones van en a(u)·B/2
export function deckHalfBeam(r: ShipRecipe, u: number): number {
  return (sample(PROFILES[r.profile], u).a * r.B) / 2;
}

function section(r: ShipRecipe, u: number, side: 1 | -1): Vec3[] {
  const { a, b, s, k } = sample(PROFILES[r.profile], u);
  const hb = r.B / 2;
  const yd = s * r.F;
  const z = u * r.L;
  const xAt = (y: number) => hb * (b + ((a - b) * y) / yd);
  // Franja de portas (D36): con portas en el costado, BAND m centrada en la línea de cañones en la maestra (s = 1) y
  // siguiendo el arrufo; sin portas, entre 0,30·F y 0,55·F bajo el canto. Con franjas propias (D102), una por franja, de
  // arriba abajo: la sección pasa de 6 a 4 + 2·n puntos
  if (r.bands) {
    const bh = r.bandH ?? BAND;
    const pts: Vec3[] = [[side * a * hb, yd + r.railH, z], [side * a * hb, yd, z]];
    for (const band of [...r.bands].sort((p, q) => q.y - p.y)) {
      for (const yy of [yd - (r.F - band.y - bh / 2), yd - (r.F - band.y + bh / 2)]) pts.push([side * xAt(yy), yy, z]);
    }
    pts.push([side * b * hb, 0, z], [0, -k * r.D, z]);
    return pts;
  }
  const ports = r.cannonZ.length > 0 && r.battery !== 'deck';
  const y1 = ports ? yd - (r.F - r.cannonY - BAND / 2) : yd - 0.3 * r.F;
  const y2 = ports ? yd - (r.F - r.cannonY + BAND / 2) : yd - 0.55 * r.F;
  return [
    [side * a * hb, yd + r.railH, z], // V5 regala
    [side * a * hb, yd, z], // V0 canto de cubierta
    [side * xAt(y1), y1, z], // V1 arriba de la franja
    [side * xAt(y2), y2, z], // V2 abajo de la franja
    [side * b * hb, 0, z], // V3 flotación
    [0, -k * r.D, z] // V4 quilla
  ];
}

function loftHull(g: GeoBuilder, r: ShipRecipe, look: ShipLook, stations: readonly number[], planks: boolean): [number, number][] {
  const cHull = lin(look.hull);
  const cRail = lin(r.trimRail ? look.trim : look.rail);
  // [de, a, color arriba, color abajo]: la cara de la última franja a la flotación lleva la oclusión en su borde inferior
  // (D23). Con 1 franja: regala, casco, franja, casco y fondo; con n (D102), casco y franja n veces
  const nb = r.bands ? r.bands.length : 1;
  const strips: [number, number, THREE.Color, THREE.Color][] = [[1, 0, cRail, cRail]];
  for (let i = 0; i < nb; i++) strips.push([1 + 2 * i, 2 + 2 * i, cHull, cHull], [2 + 2 * i, 3 + 2 * i, lin(look.band), lin(look.band)]);
  strips.push([1 + 2 * nb, 2 + 2 * nb, cHull, ao(cHull)], [2 + 2 * nb, 3 + 2 * nb, lin(look.bottom), lin(look.bottom)]);
  // Cubierta (D23, D62): en LOD0, n = 2·ceil(B/2 / 0,5) tablas longitudinales de ≈ 0,5 m en los tonos de §8.2.2, con las
  // tiras junto a la borda (el trancanil) oscurecidas; en LOD1, una sola cara en `deckLod1`, la media de las tablas (D40)
  const n = planks ? 2 * Math.ceil(r.B / 2 / 0.5) : 1;
  const deck = planks ? plankColors(r, look, 0, n) : [lin(look.deckLod1)];
  const plankColor = (j: number) => (planks && (j === 0 || j === n - 1) ? ao(deck[j]) : deck[j]);
  const across = (p: Vec3, q: Vec3, f: number): Vec3 => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
  const secs = stations.map((u) => ({ port: section(r, u, 1), stbd: section(r, u, -1) }));
  for (let i = 0; i < secs.length - 1; i++) {
    const s0 = secs[i];
    const s1 = secs[i + 1];
    for (const [a, b] of [[s0.port, s1.port], [s0.stbd, s1.stbd]]) {
      for (const [p, q, cp, cq] of strips) g.quad(a[p], a[q], b[q], b[p], cp, cq, cq, cp);
    }
  }
  // Las tablas, una tras otra: cada una ocupa un rango contiguo de triángulos (model.decks)
  const planksAt: [number, number][] = [];
  for (let j = 0; j < n; j++) {
    const t0 = g.triangles;
    const f0 = j / n;
    const f1 = (j + 1) / n;
    for (let i = 0; i < secs.length - 1; i++) {
      const [s0, s1] = [secs[i], secs[i + 1]];
      g.quad(across(s0.port[1], s0.stbd[1], f0), across(s0.port[1], s0.stbd[1], f1), across(s1.port[1], s1.stbd[1], f1), across(s1.port[1], s1.stbd[1], f0), plankColor(j));
    }
    planksAt.push([t0, g.triangles]);
  }
  // Tapas: espejo de popa y proa (solo si la proa tiene manga en u = +0,5)
  cap(g, secs[0], cHull);
  if (sample(PROFILES[r.profile], 0.5).a > 0) cap(g, secs[secs.length - 1], cHull);
  return planksAt;
}

function cap(g: GeoBuilder, sec: { port: Vec3[]; stbd: Vec3[] }, color: THREE.Color): void {
  const ring = [...sec.port, ...sec.stbd.slice(0, -1).reverse()]; // la quilla, una vez
  const faces = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), []);
  for (const [i, j, k] of faces) g.tri(ring[i], ring[j], ring[k], color);
}

// Cilindro entre dos puntos (botavaras, picos, entenas)
function spar(g: GeoBuilder, group: THREE.Matrix4, p: Vec3, q: Vec3, radius: number, color: THREE.Color): void {
  const a = new THREE.Vector3(...p);
  const b = new THREE.Vector3(...q);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const m = new THREE.Matrix4().compose(
    a.clone().add(b).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    new THREE.Vector3(1, 1, 1)
  );
  g.add(new THREE.CylinderGeometry(radius, radius, len, 5), group.clone().multiply(m), color);
}

// Vela triangular o en abanico con panza: centro desplazado en X
function fanSail(g: GeoBuilder, group: THREE.Matrix4, pts: Vec3[], bulge: number, color: THREE.Color): void {
  const c = pts.reduce<Vec3>((acc, p) => [acc[0] + p[0] / pts.length, acc[1] + p[1] / pts.length, acc[2] + p[2] / pts.length], [0, 0, 0]);
  c[0] += bulge;
  const t = (p: Vec3): Vec3 => new THREE.Vector3(...p).applyMatrix4(group).toArray() as Vec3;
  const tc = t(c);
  g.mark(() => {
    for (let i = 0; i < pts.length; i++) g.tri(t(pts[i]), t(pts[(i + 1) % pts.length]), tc, color);
  });
}

const zy = (p: ZY): Vec3 => [0, p[1], p[0]];

// D107 (ART-DIRECTION, fila D107; lámina docs/game/art/D107-goleta-relinga.png): la relinga, una franja de `w` m del color de
// los palos dentro de la vela, pegada a la baluma C→D de una cangreja de LOD1 y en el plano del triángulo C-D-M del abanico de
// fanSail (M, su centro con panza), a ±LEECH_OFF de él, una vez por cara: 4 triángulos. El borde de dentro corta C→B y D→A a
// `w` de la baluma, medido en perpendicular a ella. Es la geometría de band() en scripts/ux/barcos/relinga_d107.py, la misma de
// las 2 Goletas de familia. Va fuera de mark(): no es lona (AS-V14, AD-10 y AS-V21 no la cuentan)
const LEECH_OFF = 0.05;
function leechBand(g: GeoBuilder, group: THREE.Matrix4, pts: [Vec3, Vec3, Vec3, Vec3], bulge: number, w: number, color: THREE.Color): void {
  const c: Vec3 = [(pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4 + bulge, (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4, (pts[0][2] + pts[1][2] + pts[2][2] + pts[3][2]) / 4];
  const [A, B, C, D, M] = [...pts, c].map((p) => new THREE.Vector3(...p).applyMatrix4(group));
  const n = D.clone().sub(C).cross(M.clone().sub(C)).normalize();
  const uC = B.clone().sub(C).normalize();
  const uD = A.clone().sub(D).normalize();
  const perp = n.clone().cross(D.clone().sub(C).normalize());
  if (perp.dot(M.clone().sub(C)) < 0) perp.negate();
  const qC = C.clone().addScaledVector(uC, w / Math.max(uC.dot(perp), 1e-6));
  const qD = D.clone().addScaledVector(uD, w / Math.max(uD.dot(perp), 1e-6));
  for (const o of [LEECH_OFF, -LEECH_OFF]) {
    const [a, b, cc, d] = [C, D, qD, qC].map((p) => p.clone().addScaledVector(n, o).toArray() as Vec3);
    g.tri(a, b, cc, color);
    g.tri(a, cc, d, color);
  }
}

// D12 (ASSET-SPEC §8.3): las velas de cuchillo se abren `open` alrededor de su gratil (eje por `p` en la dirección
// `axis`), con sus palos. El sentido se elige para que el puño libre `free` vaya siempre hacia −X (estribor): toda
// la flota abre hacia el mismo costado que la prueba medida (cuchillo25)
function opened(group: THREE.Matrix4, p: Vec3, axis: Vec3, free: Vec3, open: number): THREE.Matrix4 {
  const u = new THREE.Vector3(...axis).normalize();
  const r = new THREE.Vector3(free[0] - p[0], free[1] - p[1], free[2] - p[2]);
  const side = new THREE.Vector3().crossVectors(u, r).x; // x del desplazamiento = side·sin(ángulo)
  const angle = side > 0 ? -open : open;
  return group.clone()
    .multiply(new THREE.Matrix4().makeTranslation(p[0], p[1], p[2]))
    .multiply(new THREE.Matrix4().makeRotationAxis(u, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]));
}
const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function squareSail(g: GeoBuilder, r: ShipRecipe, look: ShipLook, group: THREE.Matrix4, mast: MastDef, sail: SquareSail, lod: 0 | 1, rm: number): void {
  // LOD0 (D36, D37): paños de CLOTH.w m, nx = max(4, 2·round(w / 2·CLOTH.w)); en la paleta pirata, múltiplo de 4 para
  // conservar los vértices en u' = 0,25 y 0,75 (§8.2). LOD1: 4 columnas, lisa. 3 filas; las franjas del mercante, 5, y
  // las del Capitán, 4
  const q = r.look === 'pirate' ? 4 : 2;
  const segs: [number, number] = [lod === 0 ? Math.max(4, q * Math.round(sail.w / (q * CLOTH[r.look].w))) : 4, r.sailStyle === 'striped' ? 5 : r.sailStyle === 'banded' ? 4 : 3];
  const plane = new THREE.PlaneGeometry(sail.w, sail.h, segs[0], segs[1]);
  const pos = plane.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    let y = pos.getY(i);
    const u = x / sail.w + 0.5;
    const v = y / sail.h + 0.5;
    // Borde raído del pirata: los vértices inferiores en u' = 0,25 y 0,75 suben 0,6 m
    if (r.sailStyle === 'notched' && v < 1e-6 && (Math.abs(u - 0.25) < 1e-6 || Math.abs(u - 0.75) < 1e-6)) y += 0.6;
    pos.setXYZ(i, x, y, 0.12 * sail.w * Math.sin(Math.PI * u) * Math.sin(Math.PI * v)); // panza hacia proa
  }
  // Braza de +20° alrededor del eje del mástil (§8.3) para que no se vea de canto con rumbo E/O
  const brace = new THREE.Matrix4().makeTranslation(0, 0, mast.z).multiply(new THREE.Matrix4().makeRotationY(20 * deg));
  const sailM = group.clone().multiply(brace).multiply(trs(0, sail.yb + sail.h / 2, 0.45));
  const stripe = look.sailStripe ? lin(look.sailStripe) : lin(look.sail);
  const cloth = lod === 0 ? clothColors(r, look, g.marks.length, segs[0]) : null;
  const cLod1 = lin(look.sailLod1);
  // PlaneGeometry: 2 triángulos por celda, filas de arriba abajo. En los dos LOD, en el color de franja: las filas 1 y 3
  // desde arriba del mercante y la fila inferior del Capitán (D46). En LOD0, cada columna de lona con el tono de su paño
  // (todas las filas igual); en LOD1, lisa en sail.lod1
  const color = (_x: number, _y: number, _z: number, t: number) => {
    const cell = Math.floor(t / 2);
    const row = Math.floor(cell / segs[0]);
    if (r.sailStyle === 'striped' && (row === 1 || row === 3)) return stripe;
    if (r.sailStyle === 'banded' && row === 3) return stripe;
    return cloth ? cloth[cell % segs[0]] : cLod1;
  };
  g.mark(() => g.add(plane, sailM, color));
  if (lod === 0) {
    const yard = group.clone().multiply(brace).multiply(trs(0, sail.yb + sail.h, 0.35, 0, 0, Math.PI / 2));
    g.add(new THREE.CylinderGeometry(0.35 * rm, 0.35 * rm, sail.w + 0.6, 5), yard, lin(look.mast));
  }
}

// Tonos de los n paños de una vela (§8.2.1): 3 tonos barajados en el jugador y la paleta pirata; sail / sail.alt alternos
// en el mercante (D36). `sail` = índice de la vela en model.sails, el que recibirá su rango
function clothColors(r: ShipRecipe, look: ShipLook, sail: number, n: number): THREE.Color[] {
  if (!look.sailMid) return Array.from({ length: n }, (_, i) => lin(i % 2 ? look.sailAlt : look.sail));
  const tones = [lin(look.sail), lin(look.sailMid), lin(look.sailAlt)];
  return clothTones(r.assetId, sail, n).map((t) => tones[t]);
}

// Velas de cuchillo en LOD0 (D36): parche bilineal sobre A (amura) · B (puño de driza) · C (pico) · D (puño de escota),
// P(u, v) = (1−v)·((1−u)·A + u·D) + v·((1−u)·B + u·C), con la panza bulge·sin(πu)·sin(πv) en x local. nu × nv celdas;
// cada paño, una columna (cangreja; paños radiales de foques y latinas con B = C, D40) o una fila paralela al pujamen
// (foque y latina del mercante), con el color de `cloth`. Con B = C la fila del pico degenera y GeoBuilder descarta sus
// triángulos vacíos
function clothSail(g: GeoBuilder, group: THREE.Matrix4, [A, B, C, D]: Vec3[], bulge: number, nu: number, nv: number, byRows: boolean, cloth: THREE.Color[]): void {
  const grid: Vec3[][] = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    grid.push([]);
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const p = [0, 1, 2].map((k) => (1 - v) * ((1 - u) * A[k] + u * D[k]) + v * ((1 - u) * B[k] + u * C[k])) as Vec3;
      p[0] += bulge * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      grid[j].push(new THREE.Vector3(...p).applyMatrix4(group).toArray() as Vec3);
    }
  }
  g.mark(() => {
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) g.quad(grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i], cloth[byRows ? j : i]);
    }
  });
}

// Foque o latina en LOD0 sobre [amura, cabeza, cabeza, escota]: paños radiales de CLOTH.w m a lo largo del pujamen × 3
// filas con los 3 tonos barajados (D40), o, en el mercante, 3 columnas × filas de CLOTH.row m alternas (D36)
function knifeSail(g: GeoBuilder, r: ShipRecipe, look: ShipLook, m: THREE.Matrix4, quad: Vec3[], bulge: number, foot: number, luff: number): void {
  if (look.sailMid) {
    const nu = Math.max(2, Math.round(foot / CLOTH[r.look].w));
    clothSail(g, m, quad, bulge, nu, 3, false, clothColors(r, look, g.marks.length, nu));
    return;
  }
  const nv = Math.max(2, Math.round(luff / CLOTH[r.look].row!));
  clothSail(g, m, quad, bulge, 3, nv, true, clothColors(r, look, g.marks.length, nv));
}

function boxColors(look: ShipLook, kind: BoxDef['kind']): (x: number, y: number, z: number, t: number) => THREE.Color {
  // BoxGeometry no indexada: 2 triángulos por cara en el orden +X, −X, +Y, −Y, +Z, −Z
  if (kind === 'lantern') return () => lin(look.lantern);
  if (kind === 'figurehead') return () => lin(look.trim);
  const side = lin(kind === 'cargo' ? look.cargo : look.rail);
  const top = lin(look.deckMid ?? look.deck); // tapa de la carga en deck.mid (D62)
  return (_x, _y, _z, t) => (Math.floor(t / 2) === 2 ? top : side);
}

// Castillos y camaretas: costados en `rail` con sus primeros 0,4 m oscurecidos (oclusión horneada, D23) y tapa en
// tablas en LOD0 (D36), con los tonos de §8.2.2 de su superficie s (D62), o lisa en `deckLod1`, la media de las tablas,
// en LOD1 (D40); sin cara inferior, que queda dentro del casco. Normales hacia afuera. Devuelve el rango de cada tabla
function castle(g: GeoBuilder, r: ShipRecipe, look: ShipLook, box: BoxDef, planks: boolean, s: number): [number, number][] {
  const [w, h, d] = box.size;
  const [x, y, z] = box.pos;
  const [x0, x1, y0, y1, z0, z1] = [x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2];
  const ya = Math.min(y1, y0 + AO_HEIGHT);
  const side = lin(box.trim ? look.trim : look.rail);
  const dark = ao(side);
  const corners: [number, number][] = [[x0, z1], [x1, z1], [x1, z0], [x0, z0], [x0, z1]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i];
    const [bx, bz] = corners[i + 1];
    g.quad([ax, y0, az], [bx, y0, bz], [bx, ya, bz], [ax, ya, az], dark);
    g.quad([ax, ya, az], [bx, ya, bz], [bx, y1, bz], [ax, y1, az], side);
  }
  // Tapa: n = 2·ceil(w/2 / 0,5) tablas a lo largo de Z sobre el ancho w (D36)
  const n = planks ? 2 * Math.ceil(w / 2 / 0.5) : 1;
  const deck = planks ? plankColors(r, look, s, n) : [lin(look.deckLod1)];
  const planksAt: [number, number][] = [];
  for (let j = 0; j < n; j++) {
    const a = x0 + (w * j) / n;
    const b = x0 + (w * (j + 1)) / n;
    const t0 = g.triangles;
    g.quad([a, y1, z0], [a, y1, z1], [b, y1, z1], [b, y1, z0], deck[j]);
    planksAt.push([t0, g.triangles]);
  }
  return planksAt;
}

// Paleta de un barco: la de su facción con lo propio de la receta (la franja del Capitán, D46; la de portas del Galeón; las
// tablas de D36 del Capitán y la Cañonera, y la cubierta lisa de LOD1 de la Cañonera)
export function shipLook(r: ShipRecipe): ShipLook {
  const look = SHIP_LOOKS[r.look];
  if (!r.sailStripe && !r.band && !r.deckD36 && !r.deckLod1) return look;
  return {
    ...look,
    ...(r.sailStripe && { sailStripe: r.sailStripe }),
    ...(r.band && { band: r.band }),
    ...(r.deckD36 && { deck: r.deckD36[0], deckMid: null, deckAlt: r.deckD36[1] }),
    ...(r.deckLod1 && { deckLod1: r.deckLod1 })
  };
}

function buildLod(r: ShipRecipe, lod: 0 | 1): { geometry: THREE.BufferGeometry; hullBox: THREE.Box3; triangles: number; sails: [number, number][]; decks: [number, number][][] } {
  const look = shipLook(r);
  const g = new GeoBuilder({ rim: true });
  const rm = 0.022 * r.L;
  const cMast = lin(look.mast);
  const cSail = lin(look.sailLod1); // velas lisas de LOD1 (D40)
  const open = (r.knifeOpen ?? 25) * deg;

  // _rim_mask = 1 solo en el casco: loft (con borda y cubierta), castillos y camaretas (D18, ASSET-SPEC §6)
  g.beginBox();
  g.rim = 1;
  const decks = [loftHull(g, r, look, lod === 0 ? LOD0_STATIONS : LOD1_STATIONS, lod === 0)];
  g.rim = 0;
  const hullBox = g.endBox();

  // Bauprés: eje a 20° sobre el horizonte hacia +Z
  const bs = r.bowsprit + 1;
  const S: Vec3 = [0, 1.25 * r.F, r.L / 2 - 1];
  const dir: Vec3 = [0, 0.342, 0.94];
  const tip: Vec3 = [0, S[1] + dir[1] * bs, S[2] + dir[2] * bs];
  g.add(new THREE.CylinderGeometry(0.25 * rm, 0.45 * rm, bs, 5), trs(0, S[1] + (dir[1] * bs) / 2, S[2] + (dir[2] * bs) / 2, 70 * deg), cMast);

  r.masts.forEach((mast, index) => {
    const baseY = mast.baseY ?? deckY(r, mast.z / r.L);
    // Con caída, el mástil y sus velas giran alrededor de la base (la punta va a popa)
    const group = new THREE.Matrix4()
      .makeTranslation(0, baseY, mast.z)
      .multiply(new THREE.Matrix4().makeRotationX(-r.rake))
      .multiply(new THREE.Matrix4().makeTranslation(0, -baseY, -mast.z));
    const len = mast.h - baseY;
    // Collar de 0,4 m oscurecido en la base (oclusión horneada, D23) y el resto sin la tapa inferior, que quedaba
    // dentro de la cubierta. CylinderGeometry no indexada: torso (12 triángulos), tapa superior (6) e inferior (6)
    const rAt = (y: number) => rm + (0.6 * rm - rm) * (y / len);
    g.add(new THREE.CylinderGeometry(rAt(AO_HEIGHT), rm, AO_HEIGHT, 6, 1, true), group.clone().multiply(trs(0, baseY + AO_HEIGHT / 2, mast.z)), ao(cMast));
    g.add(new THREE.CylinderGeometry(0.6 * rm, rAt(AO_HEIGHT), len - AO_HEIGHT, 6), group.clone().multiply(trs(0, baseY + AO_HEIGHT + (len - AO_HEIGHT) / 2, mast.z)), cMast, (t) => t >= 18);
    for (const sail of mast.squares ?? []) squareSail(g, r, look, group, mast, sail, lod, rm);
    if (mast.gaff) {
      // Cangreja: vela + botavara + pico giran alrededor del eje del mástil (gratil A→B)
      const { A, B, C, D } = mast.gaff;
      const axis: Vec3 = [0, B[1] - A[1], B[0] - A[0]];
      const m = opened(group, zy(A), axis, zy(D), open);
      const foot = dist3(zy(A), zy(D));
      // LOD0 (D36, D40): paños casi verticales de CLOTH.w m × 3 filas; LOD1: abanico liso desde el centro con panza
      const nu = Math.max(2, Math.round(foot / CLOTH[r.look].w));
      if (lod === 0) clothSail(g, m, [zy(A), zy(B), zy(C), zy(D)], 0.08 * foot, nu, 3, false, clothColors(r, look, g.marks.length, nu));
      else {
        fanSail(g, m, [zy(A), zy(B), zy(C), zy(D)], 0.08 * foot, cSail);
        if (mast.gaff.leech) leechBand(g, m, [zy(A), zy(B), zy(C), zy(D)], 0.08 * foot, mast.gaff.leech, cMast);
      }
      if (lod === 0) {
        spar(g, m, zy(A), zy(D), 0.3 * rm, cMast);
        spar(g, m, zy(B), zy(C), 0.3 * rm, cMast);
      }
    }
    if (mast.lateen) {
      // Latina: alrededor del eje vertical que pasa por la amura A, con la entena
      const { A, B, C } = mast.lateen;
      const m = opened(group, zy(A), [0, 1, 0], zy(B), open);
      const len = dist3(zy(A), zy(C));
      // LOD0: A = amura, D = escota B y los dos vértices superiores en el pico C. Con 3 tonos (D40), paños radiales de
      // CLOTH.w m a lo largo del pujamen A→B que convergen en el pico × 3 filas; mercante (D36), 3 columnas × filas de
      // CLOTH.row m paralelas al pujamen
      if (lod === 0) knifeSail(g, r, look, m, [zy(A), zy(C), zy(C), zy(B)], 0.06 * len, dist3(zy(A), zy(B)), len);
      else fanSail(g, m, [zy(A), zy(B), zy(C)], 0.06 * len, cSail);
      if (lod === 0) spar(g, m, zy(A), zy(C), 0.3 * rm, cMast);
    }
    if (lod === 0 && mast.topY !== undefined) {
      g.add(new THREE.CylinderGeometry(0.045 * r.L, 0.04 * r.L, 0.5, 6), group.clone().multiply(trs(0, mast.topY, mast.z)), lin(look.rail));
    }
    if (index === r.flagMast) flag(g, r, look, group, mast);
  });

  for (const jib of r.jibs) {
    // Foque: alrededor del estay T→H
    const T = jib.T === 'tip' ? tip : jib.T;
    const m = opened(new THREE.Matrix4(), T, [jib.H[0] - T[0], jib.H[1] - T[1], jib.H[2] - T[2]], jib.C, open);
    const stay = dist3(jib.H, T);
    // LOD0: A = amura T, D = escota C y los dos vértices superiores en el puño de driza H. Con 3 tonos (D40), paños
    // radiales a lo largo del pujamen T→C que convergen en H; mercante (D36), filas de CLOTH.row m
    if (lod === 0) knifeSail(g, r, look, m, [T, jib.H, jib.H, jib.C], 0.06 * stay, dist3(T, jib.C), stay);
    else fanSail(g, m, [jib.H, T, jib.C], 0.06 * stay, cSail);
  }

  for (const box of r.boxes) {
    if (lod === 1 && box.kind !== 'castle') continue; // LOD1 quita también el mascarón del Capitán (D45)
    if (box.kind === 'castle') {
      g.rim = 1;
      decks.push(castle(g, r, look, box, lod === 0, decks.length));
      g.rim = 0;
    } else {
      g.add(new THREE.BoxGeometry(...box.size), trs(...box.pos), boxColors(look, box.kind));
    }
  }

  if (lod === 0) {
    for (const p of r.barrels) g.add(new THREE.CylinderGeometry(0.45, 0.45, 1.0, 6), trs(...p), lin(look.barrel));
    const [rTop, rBot, len] = r.cannon;
    // Cada cañón con la altura de su franja (D102) o, sin franjas propias, la de la receta
    const guns: [number, number][] = r.bands ? r.bands.flatMap((band) => band.z.map((z): [number, number] => [z, band.y])) : r.cannonZ.map((z): [number, number] => [z, r.cannonY]);
    for (const [z, cy] of guns) {
      const a = sample(PROFILES[r.profile], z / r.L).a;
      if (r.battery === 'deck') {
        // Batería sobre cubierta (Cañonera, §8.4): eje del cañón a yd + 0,45 con el centro a 1,0 m de la borda hacia
        // dentro, la boca hacia afuera y la tapa interior a la vista; la cureña de 0,5 m apoyada en la cubierta
        const yd = deckY(r, z / r.L);
        for (const side of [1, -1] as const) {
          const x = side * (a * r.B / 2 - 1.0);
          g.add(new THREE.CylinderGeometry(rTop, rBot, len, 6), trs(x, yd + 0.45, z, 0, 0, -side * Math.PI / 2), lin(look.cannon));
          g.add(new THREE.BoxGeometry(1.0, 0.5, 1.4), trs(x, yd + 0.25, z), lin(look.rail));
        }
        continue;
      }
      for (const side of [1, -1] as const) {
        const x = side * (a * r.B / 2 + 0.3);
        // La boca (radio superior) mira hacia afuera de la banda. Sin la tapa interior, que queda dentro del casco (D36):
        // CylinderGeometry no indexada, torso (12 triángulos), boca (6) y tapa interior (6)
        g.add(new THREE.CylinderGeometry(rTop, rBot, len, 6), trs(x - side * (len / 2), cy, z, 0, 0, -side * Math.PI / 2), lin(look.cannon), (t) => t >= 18);
        // Porta (D36): un quad de 0,8 m de ancho y portH de alto (0,8 m; antes una caja de 12 triángulos de la que solo se
        // veía la cara exterior), hacia afuera en a(u)·B/2 + 0,05, dentro de la franja de portas y bajo el canto (AS-V20)
        const px = side * (a * r.B / 2 + 0.05);
        const ph = (r.portH ?? 0.8) / 2;
        const [y0, y1, z0, z1] = [cy - ph, cy + ph, z - 0.4, z + 0.4];
        const [za, zb] = side > 0 ? [z1, z0] : [z0, z1];
        g.quad([px, y0, za], [px, y0, zb], [px, y1, zb], [px, y1, za], lin(look.gunport));
      }
    }
  }

  if (r.mortarZ !== undefined) {
    // Mortero de la Cañonera: disco oscuro de 2,6 m visto desde arriba; se queda en LOD1 (rasgo de identidad, §7)
    g.add(new THREE.CylinderGeometry(1.1, 1.3, 1.2, 8), trs(0, deckY(r, r.mortarZ / r.L) + 0.6, r.mortarZ), lin(look.cannon));
  }

  // Normales con pliegue de 40° (D23): sin bandas de facetas en el casco ni en la panza de las velas; los cantos de
  // cubierta, borda y franjas siguen duros
  const geometry = g.build();
  creaseNormals(geometry, 40 * deg);
  return { geometry, hullBox, triangles: g.triangles, sails: g.marks, decks };
}

function flag(g: GeoBuilder, r: ShipRecipe, look: ShipLook, group: THREE.Matrix4, mast: MastDef): void {
  const kf = r.L / 16;
  const top = mast.h;
  const t = (p: Vec3): Vec3 => new THREE.Vector3(...p).applyMatrix4(group).toArray() as Vec3;
  if (r.flagStyle === 'pennant') {
    g.tri(t([0, top, mast.z]), t([0, top - 0.5 * kf, mast.z]), t([0, top - 0.25 * kf, mast.z - 2.4 * kf]), lin(look.flag));
    return;
  }
  if (r.flagStyle === 'standard') {
    // Estandarte del Capitán (D25; se queda en LOD1, §7): 6,0 × 4,0 m en `flagMark` con un cuadro de 2,0 m en `flag` en
    // las dos caras, los colores de la bandera pirata invertidos
    const at = group.clone().multiply(trs(0, top - STANDARD.h / 2, mast.z - STANDARD.w / 2, 0, Math.PI / 2));
    g.add(new THREE.PlaneGeometry(STANDARD.w, STANDARD.h), at, lin(look.flagMark ?? look.flag));
    for (const side of [1, -1]) {
      g.add(new THREE.PlaneGeometry(STANDARD.mark, STANDARD.mark), group.clone().multiply(trs(side * 0.01, top - STANDARD.h / 2, mast.z - STANDARD.w / 2, 0, Math.PI / 2)), lin(look.flag));
    }
    return;
  }
  // Bandera en el plano YZ que ondea hacia popa, con un cuadro claro en las dos caras
  const w = kf;
  const h = 0.65 * kf;
  g.add(new THREE.PlaneGeometry(w, h), group.clone().multiply(trs(0, top - h / 2, mast.z - w / 2, 0, Math.PI / 2)), lin(look.flag));
  if (look.flagMark) {
    const m = 0.32 * w; // 0,4 m en el Pirata (kf 1,25), escalado con kf en la Cañonera
    for (const side of [1, -1]) {
      g.add(new THREE.PlaneGeometry(m, m), group.clone().multiply(trs(side * 0.01, top - h / 2, mast.z - w / 2, 0, Math.PI / 2)), lin(look.flagMark));
    }
  }
}

// socket_fire_NN (ASSET-SPEC §3): (x, yd(u) + 0,3, u·L), salvo las excepciones de la receta (D22, AS-V17)
function fireSocket(r: ShipRecipe, i: 0 | 1 | 2, x: number, u: number): THREE.Vector3 {
  const at = r.fire?.[i];
  const z = at ? at.z : u * r.L;
  return new THREE.Vector3(x, at?.y ?? deckY(r, z / r.L) + 0.3, z);
}

function buildSockets(r: ShipRecipe): ShipSockets {
  const zs = [...r.cannonZ].sort((a, b) => a - b);
  // En la boca: por la porta del costado o, sobre cubierta, en el extremo exterior del cañón (Cañonera)
  const cannon = (side: 1 | -1) => zs.map((z) => r.battery === 'deck'
    ? new THREE.Vector3(side * (sample(PROFILES[r.profile], z / r.L).a * r.B / 2 - 1.0 + r.cannon[2] / 2), deckY(r, z / r.L) + 0.45, z)
    : new THREE.Vector3(side * (sample(PROFILES[r.profile], z / r.L).a * r.B / 2 + 0.3), 0.6 * r.F, z));
  return {
    cannonsPort: cannon(1),
    cannonsStbd: cannon(-1),
    smoke: new THREE.Vector3(0, deckY(r, -0.15) + 0.5, -0.15 * r.L),
    smoke2: r.smoke2 ? new THREE.Vector3(0, deckY(r, 0.2) + 0.5, 0.2 * r.L) : undefined,
    fire: [fireSocket(r, 0, 0.2 * r.B, 0.25), fireSocket(r, 1, -0.2 * r.B, 0), fireSocket(r, 2, 0, -0.3)],
    label: new THREE.Vector3(0, r.mastHeight + 1.5, 0),
    wake: new THREE.Vector3(0, 0, -r.L / 2),
    bow: new THREE.Vector3(0, 0, r.L / 2)
  };
}

const models = new Map<string, ShipModel>();

// Modelo compartido por clase (la geometría no se libera: se reutiliza entre barcos)
export function getShipModel(classId: string): ShipModel {
  const key = SHIP_RECIPES[classId] ? classId : 'sloop';
  let model = models.get(key);
  if (model) return model;
  const r = SHIP_RECIPES[key];
  const lod0 = buildLod(r, 0);
  const lod1 = buildLod(r, 1);
  model = {
    classId: key,
    recipe: r,
    lods: [lod0.geometry, lod1.geometry],
    triangles: [lod0.triangles, lod1.triangles],
    hullBox: lod0.hullBox,
    sails: [lod0.sails, lod1.sails],
    decks: [lod0.decks, lod1.decks],
    extras: {
      sb_version: 1,
      sb_kind: r.sbKind,
      sb_id: r.assetId,
      sb_length: r.L,
      sb_beam: r.B,
      sb_freeboard: r.F,
      sb_draft: r.D,
      sb_mast_height: r.mastHeight,
      sb_radius: r.radius,
      sb_pick: r.pick,
      sb_cannons_per_side: r.cannonZ.length,
      sb_lod_px: LOD_PX
    },
    sockets: buildSockets(r)
  };
  models.set(key, model);
  return model;
}

// Jerarquía de §3 (raíz, LODs y sockets con nombre): la que tendría el .glb; la usan los tests de contrato
export function buildShipAsset(classId: string, material: THREE.Material = createShipMaterial()): THREE.Group {
  const model = getShipModel(classId);
  const id = model.recipe.assetId;
  const root = new THREE.Group();
  root.name = id;
  root.userData = { ...model.extras };
  model.lods.forEach((geometry, i) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${id}_lod${i}`;
    mesh.visible = i === 0;
    root.add(mesh);
  });
  const socket = (name: string, p: THREE.Vector3, rotY = 0) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.copy(p);
    o.rotation.y = rotY;
    root.add(o);
  };
  const nn = (i: number) => String(i + 1).padStart(2, '0');
  model.sockets.cannonsPort.forEach((p, i) => socket(`socket_cannon_port_${nn(i)}`, p, Math.PI / 2));
  model.sockets.cannonsStbd.forEach((p, i) => socket(`socket_cannon_stbd_${nn(i)}`, p, -Math.PI / 2));
  socket('socket_smoke', model.sockets.smoke);
  if (model.sockets.smoke2) socket('socket_smoke_02', model.sockets.smoke2);
  model.sockets.fire.forEach((p, i) => socket(`socket_fire_${nn(i)}`, p));
  socket('socket_label', model.sockets.label);
  socket('socket_wake', model.sockets.wake);
  socket('socket_bow', model.sockets.bow);
  return root;
}

// ---- §6 Material único por barco (mismo programa; uniforms propios para el destello y el daño, VFX §5–6, §12) ----
export interface ShipFx {
  uHit: { value: number };
  uDamage: { value: number };
  uShield: { value: number };
  uShieldColor: { value: THREE.Color };
  uShapeLight: { value: THREE.Vector2 }; // (KS, KH), el mismo objeto en todos los materiales
  // 1.4 (D130, VFX-SPEC §17.1): el Viento a favor tiñe de turquesa la lona, con la luminancia de siempre. uWind (0..1) ya
  // lleva la entrada, la salida y el parpadeo de los últimos 3 s; uWindTint es lin(#3FE0D0) / Y, el mismo en todos
  uWind: { value: number };
  uWindTint: { value: THREE.Vector3 };
}

export type ShipMaterial = THREE.MeshStandardMaterial & { userData: { fx: ShipFx } };

const SHIELD_COLOR = new THREE.Color(RING_COLORS.shield);

// Luz de forma (palanca 3 de D91; ASSET-SPEC §13, fila 6): en la madera del casco (_rim_mask), el sol directo, difuso y
// especular, × KS y la hemisférica × KH, con KH tal que una cara que mira arriba (la cubierta, D62) recibe la misma luz
// que sin ella; los costados ganan contraste (scripts/ux/laminas/lamina_cadena.py:28-30)
const luminance = (hex: string) => {
  const c = new THREE.Color(hex); // en lineal
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
};
const UP_HEMI = LIGHTING.hemiIntensity * luminance(LIGHTING.hemiSky);
const UP_SUN = LIGHTING.sunIntensity * luminance(LIGHTING.sunColor) * LIGHTING.sunDir[1];
const KS = 2.0;
export const SHAPE_LIGHT = { ks: KS, kh: (UP_HEMI + UP_SUN - KS * UP_SUN) / UP_HEMI };
// Un uniform compartido, no una constante del shader: el e2e lo pone a (1, 1) para medir el barco sin la luz de forma
const SHAPE_LIGHT_UNIFORM = { value: new THREE.Vector2(SHAPE_LIGHT.ks, SHAPE_LIGHT.kh) };
const WIND_TINT_UNIFORM = { value: new THREE.Vector3(...POWER_FX.windTint) };

// Misma función para todos los materiales → misma clave de caché → un único programa de shader
function shipOnBeforeCompile(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms): void {
  const fx = (this.userData as { fx: ShipFx }).fx;
  shader.vertexShader = 'attribute float _rim_mask;\nvarying float vRimMask;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvRimMask = _rim_mask;');
  shader.uniforms.uHit = fx.uHit;
  shader.uniforms.uDamage = fx.uDamage;
  shader.uniforms.uShield = fx.uShield;
  shader.uniforms.uShieldColor = fx.uShieldColor;
  shader.uniforms.uShapeLight = fx.uShapeLight;
  shader.uniforms.uWind = fx.uWind;
  shader.uniforms.uWindTint = fx.uWindTint;
  // Protección (VFX §12, D8, D18): borde luminoso (rim) solo en el casco (_rim_mask), no un velo sobre el difuso.
  // Con cámara ortográfica la dirección de vista es (0, 0, 1) en espacio de vista, como geometryViewDir de three
  shader.fragmentShader = 'uniform float uHit;\nuniform float uDamage;\nuniform float uShield;\nuniform vec3 uShieldColor;\nuniform vec2 uShapeLight;\nuniform float uWind;\nuniform vec3 uWindTint;\nvarying float vRimMask;\n' +
    shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        // Viento (D130, §17.1): antes del daño y del golpe, para que el destello no cambie la máscara. Tiñe lo que no es casco
        // (_rim_mask = 0), claro (luminancia lineal ≥ 0,25) y poco saturado (≤ 0,25): la lona. Conserva la luminancia
        '#include <color_fragment>\n' +
          '\tfloat sbLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));\n' +
          '\tfloat sbSat = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b);\n' +
          '\tfloat sbSail = (1.0 - vRimMask) * smoothstep(0.25, 0.40, sbLum) * (1.0 - smoothstep(0.25, 0.40, sbSat));\n' +
          '\tdiffuseColor.rgb = mix(diffuseColor.rgb, sbLum * uWindTint, 0.70 * uWind * sbSail);\n' +
          '\tdiffuseColor.rgb = diffuseColor.rgb * (1.0 - 0.25 * uDamage) + vec3(0.35) * uHit;'
      )
      // Luz de forma, solo en el material con atlas (los GLB de la receta): el procedural compila lo de antes. Aquí
      // irradiance es la hemisférica y reflectedLight.direct*, el sol
      .replace(
        '#include <lights_fragment_begin>',
        '#include <lights_fragment_begin>\n#ifdef USE_MAP\n\tfloat sbShapeSun = mix(1.0, uShapeLight.x, vRimMask);\n' +
          '\tirradiance *= mix(1.0, uShapeLight.y, vRimMask);\n' +
          '\treflectedLight.directDiffuse *= sbShapeSun;\n\treflectedLight.directSpecular *= sbShapeSun;\n#endif'
      )
      .replace(
        '#include <opaque_fragment>',
        '\tvec3 sbViewDir = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);\n' +
          '\toutgoingLight += uShieldColor * 0.6 * uShield * vRimMask * pow(1.0 - abs(dot(normal, sbViewDir)), 2.0);\n#include <opaque_fragment>'
      );
}

export function createShipMaterial(): ShipMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: false, // D23: normales con pliegue de 40° en la geometría
    roughness: 0.85,
    metalness: 0,
    side: THREE.DoubleSide
  }) as ShipMaterial;
  material.userData.fx = {
    uHit: { value: 0 },
    uDamage: { value: 0 },
    uShield: { value: 0 },
    uShieldColor: { value: SHIELD_COLOR },
    uShapeLight: SHAPE_LIGHT_UNIFORM,
    uWind: { value: 0 },
    uWindTint: WIND_TINT_UNIFORM
  };
  material.onBeforeCompile = shipOnBeforeCompile;
  return material;
}
