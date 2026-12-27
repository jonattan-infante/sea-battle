// Capas DOM sobre el canvas (ART-DIRECTION §11, VFX-SPEC §9): placas de nombre y vida y números flotantes.
// Se posicionan por frame con transform, por ref y sin estado de React (CLAUDE.md, regla 3; AC-83). El
// contenido y el declutter se recalculan a 10 Hz y solo se escribe en el DOM lo que cambia. Los estilos
// estáticos (clases wo-*) viven en src/styles/world-overlays.css.
import { AmmoId, CAPTAIN_CLASS, GALLEON_CLASS, GUNBOAT_CLASS, NORMAL_AMMO } from '../game/constants';
import { rankOf } from '../game/xp';
import { DAMAGE_TEXT, DamageTextKind, LABEL, Relation, RELATIONS, relationOf } from './art';
import { rankBadgeSvg } from './badges';
import type { RenderShip } from './game-client';

export { relationOf };
export type { Relation };

// D41: el HUD lo emite en el commit en que cambia la lista de avisos (antes de pintar). La capa de placas relee entonces
// las cajas de los bloques y oculta ya las placas que quedan debajo, sin esperar a la siguiente pasada a 10 Hz
export const HUD_BLOCKS_EVENT = 'sea-battle:hud-blocks';

// Iconos de línea de Lucide (ISC), 24×24, trazo 2 px, currentColor (ART-DIRECTION §13). La corona del capitán es propia;
// la bomba de la cañonera, la de lucide-static 0.469.0
const ICONS = {
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  anchor: '<circle cx="12" cy="5" r="3"/><line x1="12" y1="22" x2="12" y2="8"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/>',
  skull: '<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  swords: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" y1="19" x2="19" y2="13"/><line x1="16" y1="16" x2="20" y2="20"/><line x1="19" y1="21" x2="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" y1="14" x2="9" y2="18"/><line x1="7" y1="17" x2="4" y2="20"/><line x1="3" y1="19" x2="5" y2="21"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  crown: '<path d="M4 18 2 7l5 5 5-8 5 8 5-5-2 11Z"/><path d="M5 21h14"/>',
  bomb: '<circle cx="11" cy="13" r="9"/><path d="M14.35 4.65 16.3 2.7a2.41 2.41 0 0 1 3.4 0l1.6 1.6a2.4 2.4 0 0 1 0 3.4l-1.95 1.95"/><path d="m22 2-1.5 1.5"/>',
  // Pertrechos (1.4; D144, ASSET-SPEC §10): los mismos trazos que icons.tsx y que las láminas (scripts/ux/pertrechos/comun.py)
  wind: '<path d="M3 7h8a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h14a3 3 0 1 1-3 3"/><path d="M3 17h7"/>',
  powder: '<path d="M6 8.5h9c.9 1.3 1.3 2.7 1.3 4.25S15.9 15.7 15 17H6c-.9-1.3-1.3-2.7-1.3-4.25S5.1 9.8 6 8.5Z"/><path d="M4.8 12.75h11.4"/><path d="M19.5 2.5v5M17 5h5"/>',
  calibrated: '<circle cx="12" cy="12" r="4.5"/><path d="M4 4.5v15M20 4.5v15"/>',
  light: '<circle cx="16.5" cy="7.5" r="3.5"/><path d="M13.6 10.4 4 20M11 7.5 6.5 12M16.5 13 12 17.5"/>'
} as const;

export type IconName = keyof typeof ICONS;

// Iconos de la placa y del panel: los de la relación. El Capitán pirata y la Cañonera pirata (I2) son hostiles y llevan
// 2 de 12 px: calavera y corona, y calavera y bomba (ART-DIRECTION §4.3, §10 y §11.1; O-39)
const CAPTAIN_ICONS: readonly IconName[] = ['skull', 'crown'];
const GUNBOAT_ICONS: readonly IconName[] = ['skull', 'bomb'];
export function relationIcons(relation: Relation, classId: string): readonly IconName[] {
  if (relation === 'pirate' && classId === CAPTAIN_CLASS) return CAPTAIN_ICONS;
  if (relation === 'pirate' && classId === GUNBOAT_CLASS) return GUNBOAT_ICONS;
  return [RELATIONS[relation].icon];
}
// D43: las placas de 2 iconos («Capitán pirata», «Cañonera pirata») y la del Galeón del tesoro llevan un nombre fijo largo que
// nunca se trunca; su ancho máximo sube 14 px (§11.1)
const LONG_NAME_EXTRA_W = 14;
export function plateMaxWidth(relation: Relation, classId: string, mobile: boolean): number {
  const long = relationIcons(relation, classId).length > 1 || classId === GALLEON_CLASS;
  return (mobile ? LABEL.maxWMobile : LABEL.maxW) + (long ? LONG_NAME_EXTRA_W : 0);
}

export function iconSvg(name: IconName, size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  parent?.appendChild(e);
  return e;
}

// Pasos del declutter (§11.2) dentro del sitio (D147): abajo, hacia abajo; en los costados y arriba, hacia arriba, lejos de la
// barra y de los botones
const DY_STEPS = [0, ...LABEL.steps];
const DY_STEPS_UP = DY_STEPS.map((dy) => -dy);

// El nombre de un jugador, hasta 16 letras; el de un NPC es fijo y sale entero (§11.1)
export function plateName(ship: Pick<RenderShip, 'kind' | 'name'>): string {
  return ship.kind === 'player' && ship.name.length > LABEL.nameMax ? `${ship.name.slice(0, LABEL.nameMax - 1)}…` : ship.name;
}

// ---- Lo que la capa necesita del runtime (sin depender de three) ----
export interface ScreenPoint {
  sx: number;
  sy: number;
}

// Lo que la colocación de la placa necesita de un barco (D147): su caja de casco (§11.1), los semiejes X y Z de su caja de
// selección sb_pick (ASSET-SPEC §3, que ya incluye las vergas) y la altura de socket_label (el palo más alto + 1,5 m). Con un
// GLB salen del GLB (AS-V13)
export interface PlateGeometry {
  ship: { x: number; z: number; heading: number };
  length: number;
  beam: number;
  pickX: number;
  pickZ: number;
  labelY: number;
}

export interface LabelTarget extends PlateGeometry {
  ship: RenderShip;
}

// ---- D147 (§11.6; O-321, AC-290): la placa cambia de sitio junto al HUD ----
// Los 4 sitios, en el orden en que se prueban: abajo (el de siempre), el costado hacia el centro de la pantalla, el otro
// costado y encima del aparejo. Es también el valor de data-plate-side
export const PLATE_SIDES = ['below', 'side-in', 'side-out', 'above'] as const;
export type PlateSide = (typeof PLATE_SIDES)[number];
export type PlateSideChoice = PlateSide | 'hidden';

export type Project = (x: number, y: number, z: number, out: ScreenPoint) => void;

// La caja de la placa: el cuerpo (w × h) y, en la propia, la recarga a la izquierda (lead) y la pastilla de la munición a la
// derecha (trail), como en el declutter (AC-107, D138)
export interface PlateBox {
  w: number;
  h: number;
  lead: number;
  trail: number;
}

// Los extremos del barco con su rumbo: ez, el +Z de la caja del casco (§11.1: con cualquier rumbo, la placa abraza el casco), y
// ex, el ±X de la caja de selección. Se guardan los del último barco y rumbo, porque la pasada a 10 Hz pide 5 anclas seguidas
// del mismo barco (los 4 sitios y el elegido)
const ext = { t: null as PlateGeometry | null, heading: NaN, length: NaN, beam: NaN, pickX: NaN, pickZ: NaN, ez: 0, ex: 0 };
function extents(t: PlateGeometry): void {
  const h = t.ship.heading;
  if (ext.t === t && ext.heading === h && ext.length === t.length && ext.beam === t.beam && ext.pickX === t.pickX && ext.pickZ === t.pickZ) return;
  const c = Math.cos(h);
  const s = Math.sin(h);
  ext.t = t;
  ext.heading = h;
  ext.length = t.length;
  ext.beam = t.beam;
  ext.pickX = t.pickX;
  ext.pickZ = t.pickZ;
  ext.ez = Math.abs((t.length / 2) * c) + Math.abs((t.beam / 2) * s);
  ext.ex = Math.abs(t.pickZ * s) + Math.abs(t.pickX * c);
}

// ¿Queda el costado a la derecha del casco? El de dentro mira al centro de la pantalla: a la derecha si el centro del casco
// proyectado está en la mitad izquierda
export function sideIsRight(side: PlateSide, hullSx: number, viewW: number): boolean {
  return (hullSx < viewW / 2) === (side === 'side-in');
}

const hull: ScreenPoint = { sx: 0, sy: 0 };
const corner: ScreenPoint = { sx: 0, sy: 0 };

// El ancla de la placa en un sitio, con dy 0: el centro del borde de arriba del cuerpo, que es lo que coloca el transform (con
// translateX(-50%)). La caja colocada es (sx − w/2 − lead, sy, w + lead + trail, h). `right` fija el lado de los costados (si
// no se da, lo decide sideIsRight con el centro del casco de este frame)
export function plateAnchor(t: PlateGeometry, side: PlateSide, box: PlateBox, project: Project, viewW: number, out: ScreenPoint, right?: boolean): void {
  const s = t.ship;
  extents(t);
  const ez = ext.ez;
  if (side === 'below') {
    // §11.1: el borde de arriba en el extremo +Z de la caja del casco + 1,5 m
    project(s.x, 0, s.z + ez + LABEL.anchorM, out);
    return;
  }
  if (side === 'above') {
    // Centrada en x, con el borde de abajo en lo más alto de socket_label y del extremo −Z del casco − 1,5 m
    project(s.x, t.labelY, s.z, corner);
    project(s.x, 0, s.z - ez - LABEL.anchorM, out);
    out.sy = (corner.sy < out.sy ? corner.sy : out.sy) - box.h;
    return;
  }
  // Costados: el borde de abajo a la altura del centro del casco, y el borde cercano a (e_x + 1,5 m) de él en horizontal, con
  // e_x el extremo ±X de la caja de selección
  project(s.x, 0, s.z, hull);
  const r = right ?? sideIsRight(side, hull.sx, viewW);
  project(s.x + (r ? 1 : -1) * (ext.ex + LABEL.anchorM), 0, s.z, corner);
  out.sx = r ? corner.sx + box.lead + box.w / 2 : corner.sx - box.trail - box.w / 2;
  out.sy = hull.sy - box.h;
}

// ¿La caja (x, y, w, h), ampliada `margin` px por cada lado, se cruza con alguno de los bloques (x, y, w, h seguidos)?
export function nearBlock(x: number, y: number, w: number, h: number, margin: number, blocks: ArrayLike<number>): boolean {
  for (let i = 0; i < blocks.length; i += 4) {
    if (x - margin < blocks[i] + blocks[i + 2] && x + w + margin > blocks[i] && y - margin < blocks[i + 1] + blocks[i + 3] && y + h + margin > blocks[i + 1]) return true;
  }
  return false;
}

// ¿Vale la caja del sitio `i` a `margin` px de todo bloque? Los sitios que no son abajo, además, solo si caben enteros en la
// ventana (§11.6, «Lo que no cambia»)
function sideFits(boxes: ArrayLike<number>, i: number, margin: number, blocks: ArrayLike<number>, viewW: number, viewH: number): boolean {
  const x = boxes[i * 4], y = boxes[i * 4 + 1], w = boxes[i * 4 + 2], h = boxes[i * 4 + 3];
  if (nearBlock(x, y, w, h, margin, blocks)) return false;
  return i === 0 || (x >= 0 && y >= 0 && x + w <= viewW && y + h <= viewH);
}

// El sitio de una placa (D147): el sitio y, en los costados, el lado. Desde la revisión del 2026-12-14, el lado es parte del sitio:
// se fija al entrar en el costado y se queda mientras quepa, aunque el casco cruce el centro de la pantalla (§11.6, «El lado del
// costado»)
export interface PlatePlace {
  side: PlateSide;
  right: boolean; // en los costados: la placa a la derecha del casco
}

// La elección del sitio (§11.6, «Elegir el sitio»), a 10 Hz y sin DOM. `boxes` son las cajas de los 4 sitios con dy 0 (x, y, w,
// h, en el orden de PLATE_SIDES), con side-in en el lado que da al centro de la pantalla en esta pasada (`inIsRight`, si ese lado
// es el derecho) y side-out en el otro. `cur` es el sitio de ahora, con su lado, y `hidden`, si el HUD la tiene oculta. Escribe
// en `out` el sitio elegido y su lado, y devuelve el sitio o 'hidden', que deja la placa abajo y oculta, como antes de D147
export function choosePlateSide(boxes: ArrayLike<number>, cur: PlatePlace, hidden: boolean, inIsRight: boolean, blocks: ArrayLike<number>, viewW: number, viewH: number, out: PlatePlace): PlateSideChoice {
  out.right = cur.right;
  // (b) Vuelve abajo en cuanto abajo queda a ≥ 16 px, aunque su sitio siga libre
  if (cur.side !== 'below' && sideFits(boxes, 0, LABEL.hudShowPx, blocks, viewW, viewH)) return (out.side = 'below');
  // (a) Se queda en su sitio mientras su caja esté a ≥ 8 px de todo bloque. En un costado, la caja del lado que tiene, no la del
  // lado que da al centro en esta pasada
  if (!hidden) {
    let i = PLATE_SIDES.indexOf(cur.side);
    if (i === 1 || i === 2) i = cur.right === inIsRight ? 1 : 2;
    if (sideFits(boxes, i, LABEL.hudHidePx, blocks, viewW, viewH)) return (out.side = cur.side);
  }
  // (c) Si tiene que moverse, el primero de los 4 que quede a ≥ 16 px, y en un costado, el lado de esta pasada; (d) si no cabe en
  // ninguno, abajo y oculta
  for (let i = 0; i < PLATE_SIDES.length; i++) {
    if (!sideFits(boxes, i, LABEL.hudShowPx, blocks, viewW, viewH)) continue;
    if (i === 1) out.right = inIsRight;
    else if (i === 2) out.right = !inIsRight;
    return (out.side = PLATE_SIDES[i]);
  }
  out.side = 'below';
  return 'hidden';
}

// ---- D151 (§11.7; O-343, AC-76): la guarda de cada frame ----
// Lo que hace con una placa: nada (no toca a ninguna ya dibujada), el paso siguiente de su sitio que quede libre, la compacta,
// ocultarla hasta la pasada siguiente, o dejarla donde está (la propia y la del objetivo sin paso libre: §11.2, paso 4)
export type PlateGuardAct = 'none' | 'step' | 'compact' | 'hide' | 'held';

// La separación entre la caja (x, y, w, h) y la más cercana de `boxes` (x, y, w, h seguidos): por pareja, la mayor de las 2 holguras,
// en x y en y; < 0 es solape con área (§11.7, «La separación»). Infinity sin cajas
export function minBoxSep(x: number, y: number, w: number, h: number, boxes: ArrayLike<number>): number {
  let min = Infinity;
  for (let i = 0; i < boxes.length; i += 4) {
    const s = Math.max(boxes[i] - (x + w), x - (boxes[i] + boxes[i + 2]), boxes[i + 1] - (y + h), y - (boxes[i + 1] + boxes[i + 3]));
    if (s < min) min = s;
  }
  return min;
}

// ¿Vale la caja `i` de `boxes` para ceder? Como en la pasada: a ≥ 8 px de todo bloque del HUD (§11.6, «Con otras placas») y a ≥ 2 px
// de las ya dibujadas
function guardFits(boxes: ArrayLike<number>, i: number, drawn: ArrayLike<number>, blocks: ArrayLike<number>): boolean {
  const x = boxes[i], y = boxes[i + 1], w = boxes[i + 2], h = boxes[i + 3];
  return !nearBlock(x, y, w, h, LABEL.hudHidePx, blocks) && minBoxSep(x, y, w, h, drawn) >= LABEL.gapPx;
}

// La decisión de la guarda para una placa (§11.7, «La regla»), sin DOM. `box` es su caja dibujada en este frame (x, y, w, h);
// `steps`, las cajas de los pasos que le quedan en su sitio, en orden y solo hacia delante; `compact`, la de la compacta en dy 0 de su
// sitio, o null si ya no puede compactarse; `drawn`, las cajas de las placas dibujadas antes que ella en este frame (x, y, w, h
// seguidos); `canYield`, false en la propia y la del objetivo, que nunca se compactan ni se ocultan. Con 'step', `out.step` es el
// índice del paso en `steps`
export function plateGuardAct(box: ArrayLike<number>, steps: ArrayLike<number>, compact: ArrayLike<number> | null, drawn: ArrayLike<number>, blocks: ArrayLike<number>, canYield: boolean, out: { step: number }): PlateGuardAct {
  if (minBoxSep(box[0], box[1], box[2], box[3], drawn) >= LABEL.guardPx) return 'none';
  for (let i = 0; i < steps.length; i += 4) {
    if (!guardFits(steps, i, drawn, blocks)) continue;
    out.step = i / 4;
    return 'step';
  }
  if (!canYield) return 'held';
  return compact && guardFits(compact, 0, drawn, blocks) ? 'compact' : 'hide';
}

export interface PlateGuardCount {
  step: number;
  compact: number;
  hide: number;
  held: number; // frames en que la propia o la del objetivo tocan a otra sin paso libre (la excepción de AC-76; O-345)
}

export interface ReloadState {
  visible: boolean;
  progress: number; // 0..1, monótono dentro del ciclo
  ready: boolean;
  flash: boolean;
}

export interface OverlayHost {
  readonly viewW: number;
  readonly viewH: number;
  readonly mobile: boolean;
  readonly reducedMotion: boolean;
  projectInto(x: number, y: number, z: number, out: ScreenPoint): void;
  myShipId(): string | null;
  focusId(): string | null; // objetivo: seleccionado o atacado
  serverTime(): number;
  reload(): ReloadState;
  ownAmmo(): { ammo: AmmoId; stock: number }; // 1.4 (D138): la munición cargada del barco propio y sus andanadas
  numberJitter(): number; // VFX-SPEC §9: el jitter horizontal de un número nuevo, en ±DAMAGE_TEXT.jitterPx (O-311)
}

// D134: la fila de poderes de la placa nombra cada poder con palabra («Viento», «Pólvora»), en el orden de las teclas 1 y 2
const PLATE_POWERS = [
  { key: 'w', power: 'wind', word: 'Viento' },
  { key: 'p', power: 'powder', word: 'Pólvora' }
] as const;
// D133: los últimos 3 s parpadean a 2 Hz (world-overlays.css y pertrechos.css, 500 ms con steps(2, jump-none): apagado de 125 a
// 375 ms de cada ciclo). Con este retraso, la fase queda atada al instante en que acaba, igual en todos los clientes: apagado
// mientras fract(2 · (fin − serverTime)) < 0,5 (VFX-SPEC §17.0)
export function endingDelayMs(end: number, serverTime: number): number {
  const r = (((end - serverTime) % 0.5) + 0.5) % 0.5; // s hasta el próximo múltiplo de 0,5 s antes del fin
  const tau = (((0.375 - r) % 0.5) + 0.5) % 0.5;
  return -Math.round(tau * 1000);
}

type PlateMode = 'full' | 'compact' | 'hidden';

interface Plate {
  id: string;
  target: LabelTarget | null;
  root: HTMLDivElement;
  body: HTMLDivElement;
  row: HTMLDivElement;
  icon: HTMLSpanElement;
  name: HTMLSpanElement;
  status: HTMLSpanElement;
  badge: HTMLSpanElement;
  bar: HTMLDivElement;
  trail: HTMLDivElement;
  fill: HTMLDivElement;
  reload: HTMLDivElement | null;
  powers: HTMLDivElement; // 1.4 (D134): la 3.ª fila, con un poder activo
  ammo: HTMLDivElement | null; // 1.4 (D138): la pastilla de la munición especial, solo en la propia
  powersKey: string;
  ammoKey: string;
  ammoW: number;
  // estado escrito (para no tocar el DOM si no cambia)
  relation: Relation | null;
  rank: number; // insignia escrita: 1–5, 0 sin insignia (NPC) y −1 sin escribir
  iconKey: string;
  maxW: number;
  nameText: string;
  statusKey: string;
  fillPx: number;
  low: boolean;
  attacker: boolean;
  mode: PlateMode;
  display: boolean;
  dy: number;
  sx: number;
  sy: number;
  opacity: number;
  w: number;
  h: number;
  sizeDirty: boolean;
  // caja colocada en el declutter, relativa al ancla en x y a la posición escrita en y (§11.2 y §11.4)
  bx: number;
  bw: number;
  bh: number;
  slot: number; // índice en placed, o −1 si no ocupa sitio
  // D147: el sitio (elegido a 10 Hz), el lado de los costados (fijo desde que entró en el costado) y la caja con la que se colocó
  side: PlateSide;
  right: boolean;
  box: PlateBox;
  // bajo un bloque del HUD (§11.4)
  hud: boolean;
  entering: boolean;
  enterUntil: number;
  // declutter
  priority: number;
  dist: number;
  onScreen: boolean;
  // D151 (§11.7): la y del ancla sin redondear de este frame (sin dy), para el paso de la guarda
  ay: number;
  reloadP: number;
  reloadVisible: boolean;
  reloadReady: boolean;
  reloadFlash: boolean;
}

const pt: ScreenPoint = { sx: 0, sy: 0 };

export class LabelLayer {
  private readonly plates: Plate[] = [];
  private readonly byId = new Map<string, Plate>();
  private readonly order: Plate[] = [];
  private readonly placed: number[] = []; // rects colocados: x, y, w, h
  // Bloques del HUD (§11.4, D39): cajas de los [data-hud-block] visibles, relativas al contenedor, leídas a 10 Hz en la
  // fase de lectura del declutter y al cambiar el tamaño de la ventana. Por frame solo se usan estas cajas guardadas
  private readonly blocks: number[] = []; // x, y, w, h
  private readonly sideBoxes: number[] = new Array<number>(PLATE_SIDES.length * 4).fill(0); // D147: x, y, w, h de los 4 sitios
  private readonly project: Project = (x, y, z, out) => this.host.projectInto(x, y, z, out);
  private readonly placeNow: PlatePlace = { side: 'below', right: true }; // D147: la entrada y la salida de choosePlateSide
  private readonly placeNext: PlatePlace = { side: 'below', right: true };
  private readonly onResize = () => this.readBlocks();
  private readonly onBlocksChanged = () => this.refreshBlocks();
  private lastTick = 0;
  private passes = 0; // O-349: las pasadas de declutter() desde que se creó la capa (solo lo lee el e2e, platePasses())
  // D151 (§11.7): la guarda. Las cajas dibujadas en este frame (x, y, w, h), las de la placa que se mira, sus pasos y su compacta, y
  // los actos por tipo (QA). Arrays reutilizados: sin memoria nueva por frame
  private readonly drawn: number[] = [];
  private readonly guardBox: number[] = [0, 0, 0, 0];
  private readonly guardSteps: number[] = [];
  private readonly guardCompact: number[] = [0, 0, 0, 0];
  private readonly guardOut = { step: 0 };
  private readonly guardCount: PlateGuardCount = { step: 0, compact: 0, hide: 0, held: 0 };

  constructor(private readonly container: HTMLElement, private readonly host: OverlayHost) {
    for (let i = 0; i < LABEL.pool; i++) this.plates.push(this.createPlate());
    window.addEventListener('resize', this.onResize);
    window.addEventListener(HUD_BLOCKS_EVENT, this.onBlocksChanged);
  }

  private createPlate(): Plate {
    const mobile = this.host.mobile;
    const barW = mobile ? LABEL.barWMobile : LABEL.barW;
    const barH = mobile ? LABEL.barHMobile : LABEL.barH;
    const root = el('div', 'wo-plate', this.container);
    root.dataset.plate = '';
    root.dataset.plateSide = 'below'; // D147: lo lee el e2e de AC-290
    // Medidas que también usa la lógica (ancho de la barra y declutter): una sola fuente en LABEL
    root.style.setProperty('--bar-w', `${barW}px`);
    root.style.setProperty('--bar-h', `${barH}px`);
    root.style.setProperty('--plate-max', `${mobile ? LABEL.maxWMobile : LABEL.maxW}px`);
    root.style.setProperty('--reload-size', `${LABEL.reloadPx}px`);
    root.style.setProperty('--reload-gap', `${LABEL.reloadGapPx}px`);
    root.style.setProperty('--reload-top', `${LABEL.reloadTopPx}px`);
    root.style.setProperty('--hud-fade', `${LABEL.hudFadeMs}ms`);
    root.style.setProperty('--pw-indent', mobile ? '0px' : '15px'); // D134: en móvil, sin la sangría del nombre
    const body = el('div', 'wo-plate__body', root);
    const row = el('div', 'wo-plate__row', body);
    const icon = el('span', 'wo-plate__icon', row);
    const name = el('span', 'wo-plate__name', row);
    // 2.ª fila: insignia de rango de los jugadores (§11.5, debajo del icono de relación) + barra + iconos de estado a su
    // derecha (§11.1): el estado nunca le quita espacio al nombre
    const meter = el('div', 'wo-plate__meter', body);
    const badge = el('span', 'wo-plate__badge', meter);
    const bar = el('div', 'wo-plate__bar', meter);
    const status = el('span', 'wo-plate__status', meter);
    const trail = el('div', 'wo-plate__trail', bar);
    const fill = el('div', 'wo-plate__fill', bar);
    const powers = el('div', 'wo-plate__powers', body);
    // Caja estimada hasta la primera medida en modo completo (world-overlays.css): ancho mínimo + borde, y alto de
    // las 2 filas (16 + 1 + 12) + padding 2 × 2 + borde 2
    const w = barW + 2 * LABEL.padX + 2;
    return {
      id: '', target: null, root, body, row, icon, name, status, badge, bar, trail, fill, reload: null, powers, ammo: null, powersKey: '', ammoKey: '', ammoW: 0,
      relation: null, rank: -1, iconKey: '', maxW: 0, nameText: '', statusKey: '', fillPx: -1, low: false, attacker: false,
      mode: 'full', display: false, dy: 0, sx: NaN, sy: NaN, opacity: 1, w, h: 35, sizeDirty: true,
      bx: -w / 2, bw: w, bh: 35, slot: -1, side: 'below', right: true, box: { w, h: 35, lead: 0, trail: 0 }, hud: false, entering: false, enterUntil: 0,
      priority: 4, dist: 0, onScreen: false, ay: 0, reloadP: -1, reloadVisible: false, reloadReady: false, reloadFlash: false
    };
  }

  // Altas y bajas de barcos: asigna placas del pool (sin crear nodos)
  sync(targets: Iterable<LabelTarget>): void {
    const seen = new Set<string>();
    for (const t of targets) {
      seen.add(t.ship.id);
      const plate = this.byId.get(t.ship.id);
      if (plate) {
        plate.target = t;
        continue;
      }
      const free = this.plates.find((p) => p.target === null);
      if (!free) continue;
      free.id = t.ship.id;
      free.target = t;
      free.root.dataset.shipId = t.ship.id;
      free.relation = null;
      free.rank = -1;
      free.iconKey = '';
      free.nameText = '';
      free.statusKey = '';
      free.fillPx = -1;
      free.powersKey = '';
      free.ammoKey = '';
      free.sx = NaN;
      free.sizeDirty = true;
      // O-347 (AC-292): sin dibujar hasta su 1.ª pasada, como una placa recién creada (createPlate). Si no, position() la dibujaría ya
      // con el onScreen, el modo y el contenido del barco anterior, hasta que la pasada los rehaga (refreshContent va antes que
      // declutter). El modo no se toca: la pasada lo rehace, y con él la clase is-compact
      free.onScreen = false;
      this.setSide(free, 'below', true);
      this.byId.set(t.ship.id, free);
    }
    for (const [id, plate] of this.byId) {
      if (seen.has(id)) continue;
      this.release(plate);
      this.byId.delete(id);
    }
  }

  private release(plate: Plate): void {
    plate.target = null;
    plate.id = '';
    this.setDisplay(plate, false);
    this.setLow(plate, false);
    plate.reload?.classList.remove('is-visible', 'is-ready', 'is-flash');
    plate.reloadVisible = false;
    plate.reloadReady = false;
    plate.reloadFlash = false;
  }

  frame(now: number): void {
    if (now - this.lastTick >= 1000 / LABEL.declutterHz) {
      this.lastTick = now;
      this.refreshContent();
      this.declutter(now);
    }
    this.position(now);
  }

  // ---- 10 Hz: contenido ----
  private refreshContent(): void {
    const myId = this.host.myShipId();
    const me = myId ? this.byId.get(myId)?.target?.ship : undefined;
    const serverTime = this.host.serverTime();
    for (const plate of this.byId.values()) {
      const ship = plate.target!.ship;
      const relation = relationOf(ship, myId);
      if (relation !== plate.relation) {
        plate.relation = relation;
        plate.root.dataset.relation = relation; // color de texto y de barra por relación (CSS)
        this.ensureReload(plate, relation === 'self');
        plate.sizeDirty = true;
      }
      // Icono de la relación; el capitán lleva calavera y corona (ART-DIRECTION §10), y la cañonera, calavera y bomba (O-39)
      const icons = relationIcons(relation, ship.classId);
      const iconKey = icons.join('+');
      if (iconKey !== plate.iconKey) {
        plate.iconKey = iconKey;
        plate.icon.innerHTML = icons.map((i) => iconSvg(i, 12)).join('');
        plate.icon.dataset.icons = String(icons.length);
        plate.sizeDirty = true;
      }
      const maxW = plateMaxWidth(relation, ship.classId, this.host.mobile);
      if (maxW !== plate.maxW) {
        plate.maxW = maxW;
        plate.root.style.setProperty('--plate-max', `${maxW}px`);
        plate.sizeDirty = true;
      }
      // Insignia de rango (§11.5, D69): solo en los jugadores, propio y ajenos, y solo la insignia, sin número de nivel. Se
      // escribe al cambiar de rango; la placa compacta la oculta (CSS)
      const rank = ship.level === null ? 0 : rankOf(ship.level);
      if (rank !== plate.rank) {
        plate.rank = rank;
        plate.badge.innerHTML = rank ? rankBadgeSvg(rank, LABEL.badgePx) : '';
        plate.badge.dataset.rank = String(rank);
        plate.root.classList.toggle('has-badge', rank > 0);
        plate.sizeDirty = true;
      }
      const name = plateName(ship);
      if (name !== plate.nameText) {
        plate.nameText = name;
        plate.name.textContent = name;
        plate.sizeDirty = true;
      }
      const barW = this.host.mobile ? LABEL.barWMobile : LABEL.barW;
      const ratio = ship.maxHp > 0 ? Math.max(0, Math.min(1, ship.hp / ship.maxHp)) : 0;
      const fillPx = Math.round(barW * ratio);
      if (fillPx !== plate.fillPx) {
        plate.fillPx = fillPx;
        plate.fill.style.width = `${fillPx}px`;
        plate.trail.style.width = `${fillPx}px`; // la estela se encoge con transición de 400 ms
      }
      const low = ship.state === 'alive' && ratio < LABEL.lowHp;
      this.setLow(plate, low);
      const protectedS = Math.max(0, Math.ceil(ship.protectedUntil - serverTime));
      const attacker = !!me && ship.kind === 'player' && relation !== 'self' && ship.targetId === myId;
      const repairing = relation === 'self' && ship.repairing;
      const statusKey = `${protectedS}|${low ? 1 : 0}|${repairing ? 1 : 0}|${attacker ? 1 : 0}`;
      if (statusKey !== plate.statusKey) {
        plate.statusKey = statusKey;
        let html = '';
        if (attacker) html += `<span class="wo-status--attacker">${iconSvg('swords', 12)}</span>`;
        if (repairing) html += `<span class="wo-status--repair">${iconSvg('wrench', 12)}</span>`;
        if (protectedS > 0) html += `<span class="wo-status--shield">${iconSvg('shield', 12)}${protectedS}</span>`;
        if (low) html += `<span class="wo-status--danger">${iconSvg('alert', 12)}</span>`;
        plate.status.innerHTML = html;
        plate.sizeDirty = true;
      }
      // Poderes (1.4; D134, D133): el fin de cada uno viaja en `pw` y se apaga con el reloj del servidor del cliente
      const pw = ship.powers;
      let powersKey = '';
      for (const p of PLATE_POWERS) {
        const end = pw?.[p.key] ?? 0;
        powersKey += end > serverTime ? (end - serverTime <= 3 ? '2' : '1') : '0';
      }
      if (powersKey !== plate.powersKey) {
        plate.powersKey = powersKey;
        plate.root.classList.toggle('has-power', powersKey !== '00');
        let html = '';
        PLATE_POWERS.forEach((p, i) => {
          if (powersKey[i] === '0') return;
          const ending = powersKey[i] === '2';
          const delay = ending ? ` style="animation-delay:${endingDelayMs(pw![p.key]!, serverTime)}ms"` : '';
          html += `<span class="wo-pw pw-${p.power}${ending ? ' is-ending' : ''}" data-power="${p.power}"${delay}>${iconSvg(p.power, 12)}${p.word}</span>`;
        });
        plate.powers.innerHTML = html;
        plate.sizeDirty = true;
      }
      if (plate.ammo) this.writeAmmo(plate);
      if (attacker !== plate.attacker) {
        plate.attacker = attacker;
        plate.root.classList.toggle('is-attacker', attacker);
      }
      // Prioridad de declutter (§11.2): propio > objetivo > los que te atacan > hostiles a ≤ 80 m > resto por distancia
      const focus = this.host.focusId();
      plate.dist = me ? Math.hypot(ship.x - me.x, ship.z - me.z) : 0;
      plate.priority = relation === 'self' ? 0 : ship.id === focus ? 1 : ship.targetId === myId && myId ? 2 : ship.kind === 'pirate' && plate.dist <= 80 ? 3 : 4;
    }
  }

  // D138: la munición especial cargada, a la derecha de la placa propia, y la recarga del color de la munición
  private writeAmmo(plate: Plate): void {
    const { ammo, stock } = this.host.ownAmmo();
    const special = ammo !== NORMAL_AMMO;
    const key = special ? `${ammo}|${stock}` : '';
    if (key === plate.ammoKey) return;
    plate.ammoKey = key;
    const chip = plate.ammo!;
    if (special) plate.root.dataset.ammo = ammo;
    else delete plate.root.dataset.ammo;
    chip.className = `wo-ammo${special ? ` is-visible pw-${ammo}` : ''}`;
    if (special) chip.dataset.ammo = ammo;
    else delete chip.dataset.ammo;
    chip.innerHTML = special ? `${iconSvg(ammo, 12)}<span>${stock}</span>` : '';
    plate.sizeDirty = true;
  }

  private ensureReload(plate: Plate, own: boolean): void {
    if (own && !plate.reload) {
      plate.reload = el('div', 'wo-reload', plate.root);
      plate.reload.dataset.reload = '';
      plate.ammo = el('div', 'wo-ammo', plate.root);
      plate.ammo.dataset.testid = 'ammo-chip';
      plate.ammoKey = '-';
      plate.ammoW = 0;
    } else if (!own && plate.reload) {
      plate.reload.remove();
      plate.reload = null;
      plate.ammo?.remove();
      plate.ammo = null;
      delete plate.root.dataset.ammo;
    } else return;
    // Nodo nuevo o retirado: el estado escrito era del anterior (si no, un indicador nuevo nunca se mostraría)
    plate.reloadP = -1;
    plate.reloadVisible = false;
    plate.reloadReady = false;
    plate.reloadFlash = false;
  }

  private setLow(plate: Plate, low: boolean): void {
    if (low === plate.low) return;
    plate.low = low;
    plate.root.classList.toggle('is-low', low); // pulso de 1 Hz en CSS (fijo con movimiento reducido)
  }

  private setDisplay(plate: Plate, display: boolean): void {
    if (display === plate.display) return;
    plate.display = display;
    plate.root.style.display = display ? 'block' : 'none';
    if (display) plate.sizeDirty = true;
    else if (plate.hud || plate.entering) {
      // Sin dibujar no hay HUD que esquivar: al volver se decide en su primer frame, sin fundido heredado
      plate.hud = false;
      plate.entering = false;
      plate.root.classList.remove('is-hud', 'is-entering');
    }
  }

  // §11.4: oculta en el mismo frame y sin transición; al volver, fundido de entrada en los hijos (world-overlays.css), que
  // no pisa la opacidad del hundimiento escrita en línea en la raíz. Sin fundido con movimiento reducido
  private setHud(plate: Plate, hud: boolean, now: number): void {
    plate.hud = hud;
    plate.root.classList.toggle('is-hud', hud);
    const entering = !hud && !this.host.reducedMotion;
    if (entering !== plate.entering) {
      plate.entering = entering;
      plate.root.classList.toggle('is-entering', entering);
    }
    if (entering) plate.enterUntil = now + LABEL.hudFadeMs + 50; // margen de 3 frames para que la animación acabe
  }

  // El ancla en su sitio (D147), con el lado de los costados que tiene la placa
  private anchor(plate: Plate, side: PlateSide = plate.side): void {
    plateAnchor(plate.target!, side, plate.box, this.project, this.host.viewW, pt, plate.right);
  }

  // D147: escribe el sitio solo si cambia (data-plate-side, a ≤ 10 Hz y sin React, AD-20). Un cambio con la placa a la vista
  // la hace aparecer en el sitio nuevo con el fundido de entrada, como al volver de debajo del HUD (§11.4), o, con `hide` (el caso
  // (d) de §11.6), la deja en el sitio nuevo oculta por el HUD, en el mismo frame y sin transición
  private setSide(plate: Plate, side: PlateSide, right: boolean, now = 0, hide = false): void {
    const flank = side === 'side-in' || side === 'side-out';
    if (side === plate.side && (!flank || right === plate.right)) return;
    if (side !== plate.side) plate.root.dataset.plateSide = side;
    plate.side = side;
    plate.right = right;
    // data-plate-right, solo en los costados: con el lado fijo, side-in dice qué lado daba al centro al entrar, no cuál da ahora
    if (flank) plate.root.dataset.plateRight = right ? '1' : '0';
    else delete plate.root.dataset.plateRight;
    if (now > 0 && plate.display && !plate.hud) this.setHud(plate, hide, now);
  }

  // D147 (§11.6, «Elegir el sitio»): las cajas de los 4 sitios con dy 0 (los costados, con el lado que da al centro en esta
  // pasada), la elección con el sitio y el lado de ahora, y el ancla del sitio elegido en pt
  private chooseSide(plate: Plate, now: number): void {
    const { viewW, viewH } = this.host;
    const b = this.sideBoxes;
    const box = plate.box;
    const s = plate.target!.ship;
    this.host.projectInto(s.x, 0, s.z, pt);
    const inIsRight = sideIsRight('side-in', pt.sx, viewW);
    for (let i = 0; i < PLATE_SIDES.length; i++) {
      plateAnchor(plate.target!, PLATE_SIDES[i], box, this.project, viewW, pt, i === 2 ? !inIsRight : inIsRight);
      b[i * 4] = pt.sx - box.w / 2 - box.lead;
      b[i * 4 + 1] = pt.sy;
      b[i * 4 + 2] = box.w + box.lead + box.trail;
      b[i * 4 + 3] = box.h;
    }
    const cur = this.placeNow;
    cur.side = plate.side;
    cur.right = plate.right;
    const choice = choosePlateSide(b, cur, plate.hud, inIsRight, this.blocks, viewW, viewH, this.placeNext);
    // AC-294 (O-348): el caso (d), «abajo y oculta», cuando la placa viene de un costado o de arriba y está a la vista (setSide solo
    // actúa si cambia el sitio). Desde abajo, (d) ya implica abajo a < 8 px, y la oculta position() con la caja dibujada (§11.4), como
    // hasta ahora: la variante estrecha (LEEME §7 de O-348)
    this.setSide(plate, this.placeNext.side, this.placeNext.right, now, choice === 'hidden' && cur.side !== 'below');
    this.anchor(plate);
  }

  // ---- 10 Hz: declutter (§11.2) ----
  private declutter(now: number): void {
    this.passes++;
    const { viewW, viewH } = this.host;
    const order = this.order;
    order.length = 0;
    // Lecturas de tamaño agrupadas (un solo layout). Solo en modo completo: medida con el estilo compacto, la caja
    // se quedaría corta cuando la placa vuelva a completa y se montaría sobre sus vecinas (AD-11)
    for (const plate of this.byId.values()) {
      if (plate.display && plate.sizeDirty && plate.mode === 'full') {
        plate.w = plate.body.offsetWidth;
        plate.h = plate.body.offsetHeight;
        plate.ammoW = plate.ammo && plate.ammoKey ? plate.ammo.offsetWidth : 0;
        plate.sizeDirty = false;
      }
    }
    this.readBlocks();
    for (const plate of this.byId.values()) {
      const ship = plate.target!.ship;
      const visible = ship.state === 'alive' || (ship.state === 'sinking' && plate.opacity > 0);
      this.anchor(plate, 'below'); // en pantalla: con la placa de abajo, la regla de §11.2
      plate.onScreen = visible && pt.sx > -plate.w && pt.sx < viewW + plate.w && pt.sy > -plate.h && pt.sy < viewH + 8;
      plate.sx = pt.sx;
      plate.sy = pt.sy;
      if (plate.onScreen) order.push(plate);
      else plate.mode = 'hidden';
    }
    order.sort((a, b) => a.priority - b.priority || a.dist - b.dist);
    const placed = this.placed;
    placed.length = 0;
    const gap = LABEL.gapPx;
    // Placa compacta: la barra con su borde y el borde (transparente) del cuerpo
    const barW = (this.host.mobile ? LABEL.barWMobile : LABEL.barW) + 4;
    const barH = (this.host.mobile ? LABEL.barHMobile : LABEL.barH) + 4;
    for (const plate of order) {
      // AC-107: la caja de la placa propia incluye el indicador de recarga, siempre (aunque esté oculto) para que
      // las placas vecinas no salten cada vez que aparece o desaparece
      const lead = plate.reload ? LABEL.reloadPx + LABEL.reloadGapPx : 0;
      // D138: la pastilla de la munición especial, a la derecha de la propia, también ocupa sitio
      const trail = plate.ammoW > 0 ? plate.ammoW + LABEL.reloadGapPx : 0;
      const h = plate.reload ? Math.max(plate.h, LABEL.reloadTopPx + LABEL.reloadPx) : plate.h;
      const box = plate.box;
      box.w = plate.w;
      box.h = h;
      box.lead = lead;
      box.trail = trail;
      // D147: el sitio lo decide solo el HUD; dentro del sitio, el declutter de §11.2 con otras placas
      this.chooseSide(plate, now);
      plate.sx = pt.sx;
      plate.sy = pt.sy;
      const x = plate.sx - plate.w / 2 - lead;
      const w = plate.w + lead + trail;
      let done = false;
      let lastValid = 0;
      for (const dy of plate.side === 'below' ? DY_STEPS : DY_STEPS_UP) {
        // Un paso cuya caja queda a < 8 px de un bloque no vale (§11.6); el dy 0 es el sitio elegido
        if (dy !== 0 && this.underHud(x, plate.sy + dy, w, h, LABEL.hudHidePx)) continue;
        lastValid = dy;
        if (!this.hits(x, plate.sy + dy, w, h, gap)) {
          this.place(plate, 'full', dy, x, w, h);
          done = true;
          break;
        }
      }
      if (done) continue;
      if (plate.priority < 2) {
        // Nunca se ocultan ni se compactan la propia y la del objetivo: en el último paso válido
        this.place(plate, 'full', lastValid, x, w, h);
        continue;
      }
      const cx = plate.sx - barW / 2;
      if (!this.hits(cx, plate.sy, barW, barH, gap)) this.place(plate, 'compact', 0, cx, barW, barH);
      else plate.mode = 'hidden';
    }
  }

  private hits(x: number, y: number, w: number, h: number, gap: number, skip = -1): boolean {
    const p = this.placed;
    for (let i = 0; i < p.length; i += 4) {
      if (i === skip) continue;
      if (x < p[i] + p[i + 2] + gap && x + w + gap > p[i] && y < p[i + 1] + p[i + 3] + gap && y + h + gap > p[i + 1]) return true;
    }
    return false;
  }

  private readBlocks(): void {
    const blocks = this.blocks;
    blocks.length = 0;
    const els = this.container.ownerDocument.querySelectorAll<HTMLElement>('[data-hud-block]');
    if (els.length === 0) return;
    const c = this.container.getBoundingClientRect();
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0) blocks.push(r.left - c.left, r.top - c.top, r.width, r.height); // display: none da 0 × 0
    }
  }

  // D41: un aviso que entra de golpe oculta en el mismo commit las placas que tapa, con su última posición escrita.
  // Volver a mostrarlas no corre prisa: lo decide position() en el frame siguiente
  private refreshBlocks(): void {
    this.readBlocks();
    const now = performance.now();
    for (const plate of this.byId.values()) {
      if (plate.display && !plate.hud && this.underHud(plate.sx + plate.bx, plate.sy, plate.bw, plate.bh, LABEL.hudHidePx)) this.setHud(plate, true, now);
    }
  }

  // ¿La caja, ampliada `margin` px por cada lado, se cruza con algún bloque del HUD?
  private underHud(x: number, y: number, w: number, h: number, margin: number): boolean {
    return nearBlock(x, y, w, h, margin, this.blocks);
  }

  private place(plate: Plate, mode: PlateMode, dy: number, x: number, w: number, h: number): void {
    if (mode !== plate.mode) plate.root.classList.toggle('is-compact', mode === 'compact');
    plate.mode = mode;
    plate.dy = dy;
    plate.bx = x - plate.sx;
    plate.bw = w;
    plate.bh = h;
    // §11.4: una placa bajo el HUD no ocupa sitio, así que sus vecinas conservan su posición natural
    plate.slot = -1;
    if (this.underHud(x, plate.sy + dy, w, h, plate.hud ? LABEL.hudShowPx : LABEL.hudHidePx)) return;
    plate.slot = this.placed.length;
    this.placed.push(x, plate.sy + dy, w, h);
  }

  // ---- Por frame: posición, desvanecido al hundirse y recarga propia ----
  private position(now: number): void {
    const myId = this.host.myShipId();
    for (const plate of this.byId.values()) {
      const ship = plate.target!.ship;
      let opacity = 1;
      if (ship.state === 'sinking') opacity = Math.max(0, 1 - (now - ship.sinkingSince) / LABEL.fadeMs);
      else if (ship.state === 'dead') opacity = 0;
      plate.opacity = opacity;
      const show = plate.mode !== 'hidden' && opacity > 0 && plate.onScreen;
      this.setDisplay(plate, show);
      if (!show) continue;
      this.anchor(plate);
      plate.ay = pt.sy;
      const sx = Math.round(pt.sx);
      const sy = Math.round(pt.sy + plate.dy);
      if (sx !== plate.sx || sy !== plate.sy) {
        plate.sx = sx;
        plate.sy = sy;
        plate.root.style.transform = `translate3d(${sx}px, ${sy}px, 0) translateX(-50%)`;
      }
      const alpha = opacity < 1 ? opacity.toFixed(2) : '';
      if (plate.root.style.opacity !== alpha) plate.root.style.opacity = alpha;
      // §11.4 (D39): con la caja colocada (completa o compacta, con su dy y la recarga de la propia), a < 8 px de un
      // bloque del HUD se oculta en este mismo frame; vuelve a ≥ 16 px si su sitio del declutter sigue libre
      const bx = sx + plate.bx;
      if (!plate.hud) {
        if (this.underHud(bx, sy, plate.bw, plate.bh, LABEL.hudHidePx)) this.setHud(plate, true, now);
      } else if (!this.underHud(bx, sy, plate.bw, plate.bh, LABEL.hudShowPx) && !this.hits(bx, sy, plate.bw, plate.bh, LABEL.gapPx, plate.slot)) {
        this.setHud(plate, false, now);
      }
      if (plate.entering && now >= plate.enterUntil) {
        plate.entering = false;
        plate.root.classList.remove('is-entering');
      }
      if (plate.reload && plate.id === myId) this.updateReload(plate);
    }
    this.guard();
  }

  // ---- Por frame: la guarda de D151 (§11.7) ----
  // Después de colocar todas las placas y de la regla del HUD, en el orden de la última pasada (de más a menos prioridad), la placa
  // visible a < 1 px de otra ya dibujada en este frame avanza ya lo que le daría la pasada siguiente: un paso, la compacta u
  // ocultarse. Solo hacia delante: volver atrás solo lo hace la pasada. Nunca mueve a la de más prioridad, no cambia el sitio (§11.6)
  // ni la regla del HUD (§11.4) y no lee el DOM; solo escribe el transform, is-compact o display cuando actúa
  // Toda placa dibujada está en ese orden con su barco: la que sync() asigna entre 2 pasadas no se dibuja hasta la suya (O-347)
  private guard(): void {
    this.drawn.length = 0;
    for (const plate of this.order) this.guardPlate(plate, plate.priority >= 2);
  }

  private guardPlate(plate: Plate, canYield: boolean): void {
    if (!plate.display || plate.hud) return; // sin dibujar u oculta por el HUD: no ocupa sitio
    const drawn = this.drawn;
    const box = this.guardBox;
    box[0] = plate.sx + plate.bx;
    box[1] = plate.sy;
    box[2] = plate.bw;
    box[3] = plate.bh;
    if (minBoxSep(box[0], box[1], box[2], box[3], drawn) >= LABEL.guardPx) {
      drawn.push(box[0], box[1], box[2], box[3]);
      return;
    }
    // Lo que le queda hasta la pasada siguiente: los pasos de su sitio después del suyo y, si está completa, la compacta en dy 0. La y,
    // la redondeada que se escribiría en el transform
    const ladder = plate.side === 'below' ? DY_STEPS : DY_STEPS_UP;
    const from = plate.mode === 'full' ? ladder.indexOf(plate.dy) + 1 : ladder.length;
    const steps = this.guardSteps;
    steps.length = 0;
    for (let i = from; i < ladder.length; i++) steps.push(box[0], Math.round(plate.ay + ladder[i]), box[2], box[3]);
    const barW = (this.host.mobile ? LABEL.barWMobile : LABEL.barW) + 4;
    const barH = (this.host.mobile ? LABEL.barHMobile : LABEL.barH) + 4;
    let compact: number[] | null = null;
    if (plate.mode === 'full') {
      compact = this.guardCompact;
      compact[0] = plate.sx - barW / 2;
      compact[1] = Math.round(plate.ay);
      compact[2] = barW;
      compact[3] = barH;
    }
    const act = plateGuardAct(box, steps, compact, drawn, this.blocks, canYield, this.guardOut);
    if (act === 'none' || act === 'held') {
      if (act === 'held') this.guardCount.held++;
      drawn.push(box[0], box[1], box[2], box[3]);
      return;
    }
    this.guardCount[act]++;
    if (act === 'hide') {
      // Como el declutter: display none, sin is-hud, hasta la pasada siguiente
      plate.mode = 'hidden';
      this.setDisplay(plate, false);
      return;
    }
    let sy: number;
    if (act === 'step') {
      const k = this.guardOut.step;
      plate.dy = ladder[from + k];
      sy = steps[k * 4 + 1];
      drawn.push(steps[k * 4], sy, steps[k * 4 + 2], steps[k * 4 + 3]);
    } else {
      if (plate.mode !== 'compact') plate.root.classList.add('is-compact');
      plate.mode = 'compact';
      plate.dy = 0;
      plate.bx = -barW / 2;
      plate.bw = barW;
      plate.bh = barH;
      sy = compact![1];
      drawn.push(compact![0], sy, barW, barH);
    }
    plate.sy = sy;
    plate.root.style.transform = `translate3d(${plate.sx}px, ${sy}px, 0) translateX(-50%)`;
  }

  // QA (AC-76 (b) y (c), D151): los actos de la guarda desde que se creó la capa, por tipo
  plateGuard(): PlateGuardCount {
    return { ...this.guardCount };
  }

  // QA (AC-295, O-349): las pasadas de declutter() desde que se creó la capa. El e2e juzga por ellas lo que pide una pasada después
  // de ocultarse una placa ((b1) y la regla 3 de AC-290 (b)) y las cuenta en cada tramo fuera de la caja de AC-76 (b)
  platePasses(): number {
    return this.passes;
  }

  private updateReload(plate: Plate): void {
    const r = this.host.reload();
    const el = plate.reload!;
    const visible = r.visible && plate.mode === 'full';
    if (visible !== plate.reloadVisible) {
      plate.reloadVisible = visible;
      el.classList.toggle('is-visible', visible);
    }
    if (!visible) return;
    const p = r.flash ? 1 : r.progress;
    if (Math.abs(p - plate.reloadP) > 0.002 || (p === 1 && plate.reloadP !== 1)) {
      plate.reloadP = p;
      el.style.setProperty('--p', p.toFixed(3));
    }
    if (r.flash !== plate.reloadFlash) {
      plate.reloadFlash = r.flash;
      el.classList.toggle('is-flash', r.flash); // destello blanco de 120 ms al disparar
    }
    const ready = r.ready && !r.flash;
    if (ready !== plate.reloadReady) {
      plate.reloadReady = ready;
      el.classList.toggle('is-ready', ready); // lleno y armado: borde dorado con pulso de 1,2 Hz
    }
  }

  // Rectángulos visibles (depuración/QA de AD-11). La propia incluye el indicador de recarga si se ve (AC-107). `layer` (AC-76 (b),
  // O-346): la caja con la que decide la capa en este frame, la de la pasada y la guarda (completa o compacta, con su paso, y en la
  // propia con la recarga y la munición), en las mismas coordenadas de la ventana que la dibujada. Solo la llama el e2e
  visibleRects(): { id: string; x: number; y: number; w: number; h: number; mode: PlateMode; reload: boolean; layer: { x: number; y: number; w: number; h: number } }[] {
    const out: { id: string; x: number; y: number; w: number; h: number; mode: PlateMode; reload: boolean; layer: { x: number; y: number; w: number; h: number } }[] = [];
    let c: DOMRect | null = null;
    for (const plate of this.byId.values()) {
      if (!plate.display || plate.hud) continue;
      c ??= this.container.getBoundingClientRect();
      const r = plate.body.getBoundingClientRect();
      let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
      const reload = !!plate.reload && plate.reloadVisible;
      if (reload) {
        const q = plate.reload!.getBoundingClientRect();
        x0 = Math.min(x0, q.left);
        y0 = Math.min(y0, q.top);
        x1 = Math.max(x1, q.right);
        y1 = Math.max(y1, q.bottom);
      }
      out.push({ id: plate.id, x: x0, y: y0, w: x1 - x0, h: y1 - y0, mode: plate.mode, reload, layer: { x: c.left + plate.sx + plate.bx, y: c.top + plate.sy, w: plate.bw, h: plate.bh } });
    }
    return out;
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener(HUD_BLOCKS_EVENT, this.onBlocksChanged);
    for (const plate of this.plates) plate.root.remove();
    this.byId.clear();
  }
}

// ---- Números flotantes (VFX §9): un punto fijo del mundo, animación por la Web Animations API ----
interface FloatItem {
  root: HTMLDivElement;
  rise: HTMLSpanElement;
  pop: HTMLElement;
  pf: HTMLElement; // 1.4 (§17.4, VFX-31): el barril de la Pólvora delante del número
  pfShown: boolean;
  x: number; y: number; z: number;
  jitter: number;
  stack: number;
  start: number;
  end: number;
  active: boolean;
  anims: Animation[];
}

export class FloatingTextLayer {
  private readonly items: FloatItem[] = [];
  private readonly lastByKey = new Map<string, { t: number; n: number }>();

  constructor(container: HTMLElement, private readonly host: OverlayHost) {
    const size = host.mobile ? DAMAGE_TEXT.poolMobile : DAMAGE_TEXT.poolDesktop;
    for (let i = 0; i < size; i++) {
      const root = el('div', 'wo-float', container);
      root.dataset.float = '';
      const rise = el('span', 'wo-float__rise', root);
      const pop = el('i', 'wo-float__pop', rise);
      const pf = el('i', 'wo-float__pf');
      pf.innerHTML = iconSvg('powder', 16);
      pf.dataset.testid = 'float-powder';
      pop.before(pf);
      pf.style.display = 'none';
      this.items.push({ root, rise, pop, pf, pfShown: false, x: 0, y: 0, z: 0, jitter: 0, stack: 0, start: 0, end: 0, active: false, anims: [] });
    }
  }

  // powder (1.4, §17.4): andanada con la Pólvora; el barril va delante del número en los 3 tipos de daño y en el golpe fuerte
  spawn(kind: DamageTextKind, text: string, x: number, y: number, z: number, key: string, now: number, powder = false): void {
    let item = this.items.find((i) => !i.active);
    if (!item) item = this.items.reduce((a, b) => (a.start <= b.start ? a : b)); // recicla el más viejo
    for (const a of item.anims) a.cancel();
    item.anims.length = 0;
    const opacity = DAMAGE_TEXT.opacity[kind];
    const reward = kind === 'gold' || kind === 'xp';
    const duration = reward ? DAMAGE_TEXT.rewardDurationMs : DAMAGE_TEXT.durationMs;
    const rise = reward ? DAMAGE_TEXT.rewardRisePx : DAMAGE_TEXT.risePx;
    const last = this.lastByKey.get(key);
    const chained = !!last && now - last.t < DAMAGE_TEXT.stackMs;
    const n = chained ? last.n + 1 : 0;
    this.lastByKey.set(key, { t: now, n });
    item.active = true;
    item.x = x; item.y = y; item.z = z;
    item.jitter = this.host.numberJitter();
    item.stack = n * DAMAGE_TEXT.stackPx;
    item.start = now;
    item.end = now + duration;
    item.root.dataset.kind = kind; // color, tamaño y peso por tipo (CSS)
    item.pop.textContent = text;
    const pf = powder && (kind === 'dealt' || kind === 'heavy' || kind === 'taken' || kind === 'others');
    if (pf !== item.pfShown) {
      item.pfShown = pf;
      item.pf.style.display = pf ? '' : 'none';
    }
    item.root.style.display = 'block';
    this.place(item);
    if (typeof item.rise.animate === 'function') {
      item.anims.push(item.rise.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${-rise}px)` }], { duration, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }));
      const fadeAt = reward ? 900 / 1200 : 600 / 900;
      const pop = kind === 'heavy'
        ? [{ transform: 'scale(1.4)', opacity, offset: 0 }, { transform: 'scale(1)', opacity, offset: 200 / duration }]
        : [{ transform: 'scale(0.8)', opacity, offset: 0 }, { transform: 'scale(1.15)', opacity, offset: 90 / duration }, { transform: 'scale(1)', opacity, offset: 200 / duration }];
      item.anims.push(item.pop.animate([...pop, { transform: 'scale(1)', opacity, offset: fadeAt }, { transform: 'scale(1)', opacity: 0, offset: 1 }], { duration, fill: 'forwards' }));
    }
  }

  frame(now: number): void {
    for (const item of this.items) {
      if (!item.active) continue;
      if (now >= item.end) {
        item.active = false;
        item.root.style.display = 'none';
        continue;
      }
      this.place(item);
    }
  }

  private place(item: FloatItem): void {
    this.host.projectInto(item.x, item.y, item.z, pt);
    item.root.style.transform = `translate3d(${Math.round(pt.sx + item.jitter)}px, ${Math.round(pt.sy - item.stack)}px, 0) translate(-50%, -50%)`;
  }

  get active(): number {
    let n = 0;
    for (const item of this.items) if (item.active) n++;
    return n;
  }

  dispose(): void {
    for (const item of this.items) {
      for (const a of item.anims) a.cancel();
      item.root.remove();
    }
    this.lastByKey.clear();
  }
}
