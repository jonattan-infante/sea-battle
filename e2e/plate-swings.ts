// AC-290 (b), la geometría de los 4 sitios y la alarma de vaivenes, calculadas sin el código de overlays.ts (BACKLOG, «AC-290: la
// alarma con el log de dev, y A con una regla medible (O-321)», §2; ART-DIRECTION §11.6, D147, `:1086`). Puro: lo usan
// e2e/plate-sides.spec.ts y su test de Jest (e2e/__tests__/plate-swings.test.ts).
//
// La alarma: una placa que vuelve a un estado que dejó hace < 2 s hace un vaivén. Los estados son 5: abajo, costado izquierdo,
// costado derecho, arriba y oculta (por el HUD, ≥ 200 ms). Un cambio de estado está justificado si cumple §11.6 con 1 px de
// redondeo, con las distancias de las 4 cajas medidas en el momento del cambio (para «oculta», en la muestra de después de la 1.ª
// pasada de la capa desde que se ocultó, o de los 2 000 ms si no llega ninguna: AC-295 y O-353, hiddenSample). Desde O-353, con la
// placa compacta, con la caja completa de la última lectura sin compactar, que es con la que decide la capa (fullBodyBefore):
// 1. Deja un sitio visible porque su caja quedó a < 9 px de un bloque o, si no es abajo, fuera de la pantalla; o vuelve abajo con
//    abajo a ≥ 15 px (regla b).
// 2. Entra en el primer sitio del orden (abajo, el costado del centro en ese momento, el otro costado y arriba) cuya caja queda a
//    ≥ 15 px de todo bloque y, salvo abajo, dentro de la pantalla; los anteriores, a < 17 px o fuera.
// 3. Pasa a oculta con los 4 sitios a < 17 px o fuera.
// Un cambio entre 2 sitios visibles cumple 1 (por qué deja el suyo) y 2 (adónde va); uno que sale de oculta, 2; uno que entra en
// oculta, 3. Los que pasan por «sin dibujar» (fuera de la pantalla o quitada por el declutter de §11.2) no son una decisión de
// D147: no cuentan como estado y no se juzgan. Un vaivén es legítimo si están justificados el cambio con el que deja el estado y
// el cambio con el que vuelve a él; si no, es un defecto de O-321.

import { cadence, Cadence, msAsserted } from './frame-rule';

export type Box = [number, number, number, number]; // x, y, w, h

// Lo que hace falta para colocar los 4 sitios de una placa, leído en la página
export interface SiteGeometry {
  body: Box; // la caja del cuerpo de la placa (su ancho y su alto)
  hull: [number, number]; // el centro del casco proyectado
  belowTop: number; // borde de arriba de «abajo»: el extremo +Z de la caja del casco + 1,5 m
  aboveBottom: number; // borde de abajo de «arriba»: lo más alto de socket_label y del extremo −Z del casco − 1,5 m
  off: number; // (e_x + 1,5 m) · ppm: del centro del casco al borde cercano de los costados
}
export interface Screen {
  W: number;
  H: number;
  blocks: Box[];
}

export const SITES = ['abajo', 'izquierda', 'derecha', 'arriba'] as const;
export type Site = (typeof SITES)[number];
export type State = Site | 'oculta';
export const isSite = (s: string): s is Site => (SITES as readonly string[]).includes(s);

// Los 4 sitios con dy 0 (§11.6, «La regla»)
export function sites(g: SiteGeometry): Record<Site, Box> {
  const [, , w, h] = g.body;
  const [hx, hy] = g.hull;
  return {
    abajo: [hx - w / 2, g.belowTop, w, h],
    izquierda: [hx - g.off - w, hy - h, w, h],
    derecha: [hx + g.off, hy - h, w, h],
    arriba: [hx - w / 2, g.aboveBottom - h, w, h]
  };
}

// Separación entre 2 cajas: > 0 si no se tocan (la mayor de las 4 holguras)
export const sep = (a: Box, b: Box) => Math.max(b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2]), b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]));
export const minSep = (a: Box, blocks: Box[]) => blocks.reduce((m, b) => Math.min(m, sep(a, b)), Infinity);
export const inside = (a: Box, W: number, H: number) => a[0] >= 0 && a[1] >= 0 && a[0] + a[2] <= W && a[1] + a[3] <= H;
export const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

// La distancia de cada sitio a todo bloque, y si su caja no cabe entera en la pantalla (para abajo es solo un dato: abajo no
// tiene que caber). `centre` es el costado que da al centro de la pantalla en ese momento
export interface SiteDistance {
  d: number;
  out: boolean;
}
export interface Distances {
  sites: Record<Site, SiteDistance>;
  centre: 'izquierda' | 'derecha';
}
export function distances(g: SiteGeometry, s: Screen): Distances {
  const boxes = sites(g);
  const of = (k: Site): SiteDistance => ({ d: minSep(boxes[k], s.blocks), out: !inside(boxes[k], s.W, s.H) });
  return { sites: { abajo: of('abajo'), izquierda: of('izquierda'), derecha: of('derecha'), arriba: of('arriba') }, centre: g.hull[0] < s.W / 2 ? 'derecha' : 'izquierda' };
}

// Los umbrales de §11.6 (8 y 16 px) con 1 px de redondeo
export const LEAVE_PX = 9;
export const ENTER_PX = 15;
export const BLOCKED_PX = 17;
const fits = (d: Distances, k: Site) => d.sites[k].d >= ENTER_PX && (k === 'abajo' || !d.sites[k].out);
const blocked = (d: Distances, k: Site) => d.sites[k].d < BLOCKED_PX || (k !== 'abajo' && d.sites[k].out);
export const siteOrder = (d: Distances): Site[] => ['abajo', d.centre, d.centre === 'derecha' ? 'izquierda' : 'derecha', 'arriba'];

// ¿Está justificado el cambio de `from` a `to` con las distancias `d`? null si lo está; si no, el motivo
// `leave`: las distancias con las que se juzga la salida (regla 1); por defecto, las del cambio. Tras una ocultación de < 200 ms que
// no cuenta como estado, las de esa ocultación, que es cuando la placa dejó de verse en su sitio (QA142-1)
export function unjustified(from: State, to: State, d: Distances, leave: Distances = d): string | null {
  if (to === 'oculta') {
    const free = SITES.filter((k) => !blocked(d, k));
    return free.length ? `pasa a oculta con ${free.map((k) => `${k} a ${d.sites[k].d.toFixed(1)} px`).join(' y ')} (regla 3: los 4 a < ${BLOCKED_PX} px o fuera)` : null;
  }
  if (from !== 'oculta') {
    const back = to === 'abajo' && fits(d, 'abajo');
    const why = leftReason(from, leave, leave !== d);
    if (why && !back) return why;
  }
  const order = siteOrder(d);
  const i = order.indexOf(to);
  if (!fits(d, to)) return `entra en ${to} con su caja a ${d.sites[to].d.toFixed(1)} px${d.sites[to].out ? ' (fuera)' : ''} (regla 2: ≥ ${ENTER_PX} px y dentro)`;
  const before = order.slice(0, i).filter((k) => !blocked(d, k));
  return before.length ? `entra en ${to} con ${before.map((k) => `${k} a ${d.sites[k].d.toFixed(1)} px`).join(' y ')} antes en el orden (regla 2: los anteriores a < ${BLOCKED_PX} px o fuera)` : null;
}

// La regla 1 sola: null si deja `from` con su caja a < 9 px o, salvo abajo, fuera de la pantalla; si no, el motivo (sin la vuelta abajo
// de (b), que juzga unjustified con las distancias de la entrada)
export function leftReason(from: Site, leave: Distances, atHide: boolean): string | null {
  const left = leave.sites[from].d < LEAVE_PX || (from !== 'abajo' && leave.sites[from].out);
  return left ? null : `deja ${from} con su caja a ${leave.sites[from].d.toFixed(1)} px${leave.sites[from].out ? ' (fuera)' : ''}${atHide ? ' al ocultarse' : ''} (regla 1: < ${LEAVE_PX} px, fuera o vuelta abajo a ≥ ${ENTER_PX})`;
}

export const describeDistances = (d: Distances) =>
  SITES.map((k) => `${k}${k === d.centre ? ' (centro)' : ''} ${d.sites[k].out && k !== 'abajo' ? 'fuera' : `${d.sites[k].d.toFixed(1)} px${d.sites[k].out ? ' (fuera)' : ''}`}`).join(' · ');

// ---- La alarma ----
// Un cambio registrado por el MutationObserver: el estado nuevo de la placa, o «fuera» si deja de dibujarse. `dist`: las
// distancias en el momento del cambio, y para «oculta», en su muestra de AC-295 (null si no las hay). `distAt`, en «oculta»: las
// del momento en que se oculta (QA142-1)
export interface Change {
  t: number; // ms
  id: string;
  state: State | 'fuera';
  hull: [number, number];
  dist: Distances | null;
  distAt?: Distances | null;
  undone?: boolean; // O-353 (QA154-3): una «oculta» que la 1.ª pasada de la capa deshace
  compactSkip?: boolean; // O-353 (QA154-2): compacta y sin la caja completa con la que decide la capa: el cambio no se juzga
}
// Una entrada de la línea de tiempo de una placa: un estado, con el cambio que lo trae
export interface Entry {
  t: number;
  state: State;
  hull: [number, number];
  dist: Distances | null;
  viaOff: boolean; // llega desde «sin dibujar»: no es una decisión de D147
  first: boolean; // el estado de partida: no es un cambio
  why: string | null; // el motivo si el cambio no está justificado
  leave: Distances | null; // QA142-1: las distancias de la ocultación de < 200 ms que había justo antes, si la había
  undone: boolean; // O-353 (QA154-3): «oculta» que la 1.ª pasada deshace: la pasada la justifica, y la salida se juzga con `atHide`
  atHide: Distances | null;
  compactSkip: boolean; // O-353 (QA154-2): compacta sin la caja completa: el cambio no se juzga (va al log, como las compactas en (b3))
}
export interface Swing {
  id: string;
  state: State;
  t: number;
  gapMs: number;
  leave: Entry; // el cambio con el que deja el estado
  back: Entry; // el cambio con el que vuelve a él
  legit: boolean | null; // null: sin las distancias de alguno de los 2 cambios
}
export interface Alarm {
  timelines: Map<string, Entry[]>;
  swings: Swing[];
  // O-342 (QA141-1): todos los cambios sin justificar de la línea de tiempo, formen o no un vaivén. No incluye lo que llega desde
  // «sin dibujar» ni los cambios sin distancias, que no se juzgan
  unjustified: { id: string; entry: Entry }[];
  shortHides: number;
  changes: number;
  maxIn10s: { id: string; n: number };
  visible: { n: number; short: number; shortList: string[] }; // dato (ii): estados visibles completos, y los de < 0,5 s
}

export const SWING_MS = 2000;
export const HIDDEN_MIN_MS = 200; // is-hud en 2 lecturas seguidas
export const SHORT_VISIBLE_MS = 500;

export function alarm(changes: Change[]): Alarm {
  const out: Alarm = { timelines: new Map(), swings: [], unjustified: [], shortHides: 0, changes: 0, maxIn10s: { id: '', n: 0 }, visible: { n: 0, short: 0, shortList: [] } };
  const byId = new Map<string, Change[]>();
  for (const c of changes) byId.set(c.id, [...(byId.get(c.id) ?? []), c]);
  for (const [id, list] of byId) {
    // Fuera las ocultaciones de < 200 ms (un parpadeo, no el estado «oculta»). La salida del sitio de antes se juzga con las
    // distancias del momento en que se ocultó, y la entrada en el siguiente, con las del cambio siguiente (QA142-1)
    const hiddenBefore = new Map<Change, Distances>();
    const raw = list.filter((c, i) => {
      const short = c.state === 'oculta' && i + 1 < list.length && list[i + 1].t - c.t < HIDDEN_MIN_MS;
      if (short) {
        out.shortHides++;
        const at = c.distAt ?? c.dist;
        if (at) hiddenBefore.set(list[i + 1], at);
      }
      return !short;
    });
    // Dato (ii): cuánto dura cada estado visible, hasta el cambio siguiente (también si es «sin dibujar»). El primero de la placa
    // empieza antes de mirar y el último no acaba: no cuentan
    raw.forEach((c, i) => {
      if (i === 0 || i + 1 >= raw.length || !isSite(c.state) || raw[i - 1].state === c.state) return;
      const ms = raw[i + 1].t - c.t;
      out.visible.n++;
      if (ms < SHORT_VISIBLE_MS) {
        out.visible.short++;
        if (out.visible.shortList.length < 12) out.visible.shortList.push(`${id} ${c.state} ${(ms / 1000).toFixed(2)} s a ${(c.t / 1000).toFixed(2)} s`);
      }
    });
    // La línea de tiempo de los 5 estados: sin «sin dibujar», marcando lo que llega desde ahí, y sin repetidos
    const tl: Entry[] = [];
    let off = true; // antes del primero, como si viniera de no dibujarse
    for (const c of raw) {
      if (c.state === 'fuera') {
        off = true;
        continue;
      }
      const prev = tl[tl.length - 1];
      if (prev && prev.state === c.state) {
        off = false;
        continue;
      }
      const first = !prev;
      const leave = hiddenBefore.get(c) ?? null;
      // O-353 (QA154-3): la «oculta» que la 1.ª pasada deshace no tiene muestra: la pasada la justifica (AC-295), y la salida del sitio de
      // antes se juzga con las distancias del momento de ocultarse, como la ocultación de < 200 ms de QA142-1
      const undone = !!c.undone && !c.dist && !!c.distAt;
      const judged = !first && !off;
      let why: string | null = null;
      if (judged && c.compactSkip) why = null;
      else if (judged && c.dist) why = unjustified(prev.state, c.state, c.dist, leave ?? c.dist);
      else if (judged && undone && prev.state !== 'oculta') why = leftReason(prev.state, c.distAt!, true);
      tl.push({ t: c.t, state: c.state, hull: c.hull, dist: c.dist, viaOff: off && !first, first, why, leave, undone, atHide: undone ? c.distAt! : null, compactSkip: !!c.compactSkip });
      off = false;
    }
    out.timelines.set(id, tl);
    for (const e of tl) if (e.why) out.unjustified.push({ id, entry: e });
    out.changes += Math.max(0, tl.length - 1); // una placa que solo pasó por «sin dibujar» no tiene ninguno
    // Los vaivenes: vuelve a un estado que dejó hace < 2 s
    const leftAt = new Map<State, Entry>(); // el cambio con el que dejó cada estado
    tl.forEach((e, i) => {
      if (i === 0) return;
      leftAt.set(tl[i - 1].state, e);
      const n = tl.filter((d, k) => k > 0 && d.t >= e.t && d.t < e.t + 10_000).length;
      if (n > out.maxIn10s.n) out.maxIn10s = { id, n };
      const leave = leftAt.get(e.state);
      if (!leave || leave === e || e.t - leave.t >= SWING_MS) return;
      const judged = (x: Entry) => x.viaOff || (!!x.dist && !x.compactSkip) || x.undone;
      const legit = judged(leave) && judged(e) ? !leave.why && !e.why : null;
      out.swings.push({ id, state: e.state, t: e.t, gapMs: e.t - leave.t, leave, back: e, legit });
    });
  }
  return out;
}

export const describeEntry = (e: Entry) =>
  `${(e.t / 1000).toFixed(2)} s ${e.state} (casco ${e.hull.map(Math.round).join(', ')})${e.viaOff ? ' desde sin dibujar' : ''}` +
  (e.dist ? ` · ${describeDistances(e.dist)}` : e.first ? '' : ' · sin distancias') +
  (e.leave ? ` · al ocultarse < 200 ms antes: ${describeDistances(e.leave)}` : '') +
  (e.undone && e.atHide ? ` · la 1.ª pasada la sacó: la salida se juzga al ocultarse: ${describeDistances(e.atHide)}` : '') +
  (e.compactSkip ? ' · compacta sin una lectura completa antes: no se juzga' : '') +
  (e.first ? ' · estado de partida' : e.viaOff ? '' : e.why ? ` · NO JUSTIFICADO: ${e.why}` : e.dist ? ' · justificado' : '');

// ---- AC-295 (O-348 y O-349; BACKLOG, «O-333 tras QA-153…», §3): lo que pide una pasada, juzgado por las pasadas de la capa ----
// (b1) y la regla 3 suponían que entre 2 lecturas, o en los 150 ms de la confirmación de «oculta», corre al menos 1 pasada de 10 Hz,
// como ART-DIRECTION a 60 fps (`:1090`). En la CI la pasada llegó a los 197, 214 y 264 ms de ocultarse (QA-152 §2). Ahora se juzga por
// el contador de la capa (runtime.platePasses(), que sube 1 en cada pasada de declutter()): desde que la placa se ocultó, ≥ 1 pasada,
// o ≥ 2 000 ms sin ninguna. El límite es 2,5 veces el hueco más largo visto en la CI entre ocultarse y la 1.ª pasada (803 ms, QA-154;
// O-353; antes, 1 000 ms con los 417 de QA-152): sin él, una capa que
// dejara de pasar escondería sus placas sin que (b1) lo viera
export const PASS_WAIT_MS = 2000;
export interface HiddenSince {
  t: number; // ms: cuándo se ocultó la placa (is-hud)
  passes: number; // el contador de pasadas de la capa en ese momento
}
export const hadPass = (since: HiddenSince, t: number, passes: number): boolean => passes > since.passes || t - since.t >= PASS_WAIT_MS;

// (b1) de AC-290 (b): una lectura de una placa oculta por el HUD (is-hud en ella y en la anterior), con algún sitio a ≥ 17 px de todo
// bloque y dentro de la pantalla en las 2, cuenta si, además, la capa ha tenido ocasión de sacarla (hadPass); si no, es «sin pasada»,
// que va al log. null: no es (b1). O-362: la ocasión se cuenta desde la 1.ª lectura con sitio (`room`), no desde que se ocultó: una
// pasada de antes, sin sitio, no podía sacarla (QA-169 §4.1). Lectura a lectura: `room` es lo que devolvió la anterior para esa placa
// (null si no estaba, se veía o no tenía sitio). Si se ocultó otra vez entre las 2 lecturas (since), se empieza de nuevo
export const B1_ROOM_PX = 17;
export const anyFits = (g: SiteGeometry, s: Screen, margin: number) => Object.values(sites(g)).some((b) => minSep(b, s.blocks) >= margin && inside(b, s.W, s.H));
export interface PassPlate extends SiteGeometry {
  hud: boolean;
  since: HiddenSince | null;
}
export interface PassReading extends Screen {
  t: number;
  passes: number; // el contador de pasadas de la capa en la lectura
}
export interface B1Step {
  room: HiddenSince | null; // la 1.ª lectura, de las seguidas hasta esta, con la placa oculta y con sitio
  verdict: 'cuenta' | 'sin pasada' | null;
}
export function b1Step(room: HiddenSince | null, p: PassPlate, r: PassReading): B1Step {
  if (!p.hud || !anyFits(p, r, B1_ROOM_PX)) return { room: null, verdict: null };
  if (!room || (p.since && p.since.t > room.t)) return { room: { t: r.t, passes: r.passes }, verdict: null };
  return { room, verdict: hadPass(room, r.t, r.passes) ? 'cuenta' : 'sin pasada' };
}

// La regla 3 y los cambios que graba la página (sampleInPage, en e2e/plate-sides.spec.ts)
export interface Measured {
  geo: SiteGeometry;
  screen: Screen;
}
// Una muestra de una placa oculta, tomada solo si sigue oculta: a los 150 ms (la confirmación de antes de AC-295, como dato), en el
// 1.er frame después de la 1.ª pasada desde que se ocultó, y en el límite (PASS_WAIT_MS) si no ha llegado ninguna
export interface HiddenSample extends Measured {
  t: number;
  passes: number;
  kind: '150 ms' | 'pasada' | 'límite';
}
// Un cambio de estado de una placa, del MutationObserver: con la geometría y los bloques de ese momento (en el mismo callback), y el
// contador de pasadas. En «oculta», sus muestras y, si llegó mientras se miraba, cuándo llegó la 1.ª pasada (ms desde que se ocultó)
export interface StateChange {
  t: number;
  id: string;
  state: State | 'fuera';
  hull: [number, number];
  passes: number;
  at: Measured | null;
  samples?: HiddenSample[];
  firstPassMs?: number;
  compact?: boolean; // O-353 (QA154-2): la placa, compacta (is-compact) en el momento del cambio
}
// La muestra con que se juzga «oculta» (AC-295): la 1.ª, por hora, tomada después de ≥ 1 pasada desde que se ocultó, o a ≥ 2 000 ms
// sin ninguna. Si no la hay, la placa dejó de estar oculta antes: la 1.ª pasada la sacó (la capa reaccionó en su 1.ª ocasión) o dejó de
// dibujarse. Si llegó la 1.ª pasada (firstPassMs), la pasada la sacó: la «oculta» queda justificada y su salida se juzga al ocultarse
// (O-353, QA154-3, en alarm()); si no, no se juzga, como hasta ahora la que no llegaba a su confirmación
export function hiddenSample(c: StateChange): HiddenSample | null {
  const since = { t: c.t, passes: c.passes };
  return [...(c.samples ?? [])].sort((a, b) => a.t - b.t).find((x) => hadPass(since, x.t, x.passes)) ?? null;
}
// O-353 (QA154-2): la capa elige el sitio con la caja completa de la placa (overlays.ts, chooseSide con plate.w y plate.h), y la compacta
// llega después, en el declutter. Con la placa compacta en el cambio, el arnés usa el ancho y el alto de la última lectura en que esa
// placa no estaba compacta (en o antes del cambio). null si no la hay
export interface BodyReading {
  t: number;
  plates: { id: string; compact: boolean; body: Box }[];
}
export function fullBodyBefore(readings: readonly BodyReading[], c: { id: string; t: number }): [number, number] | null {
  for (let i = readings.length - 1; i >= 0; i--) {
    if (readings[i].t > c.t) continue;
    const p = readings[i].plates.find((x) => x.id === c.id && !x.compact);
    if (p) return [p.body[2], p.body[3]];
  }
  return null;
}
// Cada cambio, con las distancias de las 4 cajas en su momento, y para «oculta», con las de su muestra (hiddenSample). `full`: la caja
// completa de fullBodyBefore, para una placa compacta. Sin ella, el cambio no se juzga (compactSkip): la caja compacta falsea la regla 1
// (de dónde sale) y también la 2 (qué sitios de antes en el orden quedaban libres)
export function toChange(c: StateChange, full: readonly [number, number] | null = null): Change {
  const box = (m: Measured): Measured => (c.compact && full ? { ...m, geo: { ...m.geo, body: [m.geo.body[0], m.geo.body[1], full[0], full[1]] } } : m);
  const sample = c.state === 'oculta' ? hiddenSample(c) : null;
  const m = c.state === 'oculta' ? sample : c.at;
  const at = c.state === 'oculta' && c.at ? distances(box(c.at).geo, c.at.screen) : null; // QA142-1: las del momento en que se oculta
  return {
    t: c.t, id: c.id, state: c.state, hull: c.hull, dist: m ? distances(box(m).geo, m.screen) : null, distAt: at,
    undone: c.state === 'oculta' && !sample && c.firstPassMs !== undefined, compactSkip: !!c.compact && !full
  };
}

// ---- AD-32 con D147, punto 3 (BACKLOG, «AD-32 con D147, punto 3: desde cuándo se mide (O-321)»; ART-DIRECTION `:1822`) ----
// Cuando la placa sale de abajo y aparece después en otro sitio, el tiempo empieza en el más tardío de 2 pasos: (i) el último en
// que se ve abajo; (ii) el primero, contando desde (i), en que alguno de los 3 sitios que no son abajo tiene su caja a ≥ 17 px de
// todo bloque y entera en la pantalla, calculada aquí con la geometría y sin el estado de la placa. Termina en el primer paso en
// que se ve en otro sitio: ≤ 250 ms. Los pasos sin la placa a la vista y sin sitio para el test no cuentan (los vigila AC-290 b1)
export const EXIT_FREE_PX = 17;
export interface ExitStep {
  t: number; // ms
  seen: 'below' | 'elsewhere' | null; // dónde se ve la placa (opacidad efectiva > 0), o null si no se ve
  free: boolean; // ¿alguno de los 2 costados o arriba cabe a ≥ 17 px de todo bloque y entero en la pantalla?
}
export interface ExitMeasure {
  from: number; // el índice del paso en que empieza el tiempo (el más tardío de (i) y (ii))
  at: number; // el índice del paso en que aparece en el otro sitio
  ms: number; // el tiempo del punto 3
  gapMs: number; // del último paso visto abajo al primero visto en otro sitio
  hiddenSteps: number; // pasos sin la placa a la vista entre los 2
  noRoomSteps: number; // de esos, los que no tenían sitio para el test
  note: string;
}
export const freeElsewhere = (d: Distances) => (['izquierda', 'derecha', 'arriba'] as const).some((k) => d.sites[k].d >= EXIT_FREE_PX && !d.sites[k].out);
export function exitTimings(steps: ExitStep[]): ExitMeasure[] {
  const out: ExitMeasure[] = [];
  let below = -1; // (i): el índice del último paso visto abajo
  for (let k = 0; k < steps.length; k++) {
    const s = steps[k];
    if (s.seen === 'below') below = k;
    if (s.seen !== 'elsewhere' || below < 0) continue;
    // (ii): el primer paso desde (i) con sitio; si el test no ve sitio hasta que aparece, empieza al aparecer (0 ms)
    let room = -1;
    for (let j = below; j <= k; j++) if (steps[j].free) { room = j; break; }
    const start = room < 0 ? k : Math.max(below, room);
    const between = steps.slice(below + 1, k).filter((x) => x.seen === null);
    out.push({
      from: start,
      at: k,
      ms: s.t - steps[start].t,
      gapMs: s.t - steps[below].t,
      hiddenSteps: between.length,
      noRoomSteps: between.filter((x) => !x.free).length,
      note: room < 0 ? 'sin sitio para el test hasta que aparece' : room > below ? `con sitio desde el paso ${room - below} tras dejar abajo` : 'con sitio desde que deja abajo'
    });
    below = -1;
  }
  return out;
}

// ---- AD-32: la vara de un retraso medido en frames (la vuelta y el punto 3) ----
// O-157 b sin el margen de O-158 y O-280 (decisiones de producto sobre AD-32 y sobre QA-112): con p[] los instantes de los frames,
// `from` el primero que empieza tras el inicio y `back` el primero que ve el resultado, el retraso cumple en frames si `back` no
// pasa del primer frame que empieza más de `bound` ms después de `from`; esa regla se aserta siempre. Los ms solo se asertan si
// la ventana de frames pasa la vara única de O-280 con ≥ minFrames frames; si no, quedan NO VERIFICADOS (por anotación)
export function dueFrame(p: number[], i: number, bound: number): number {
  const j = p.findIndex((t, k) => k > i && t - p[i] > bound);
  return j < 0 ? p.length : j;
}
export interface Timed {
  ms: number | null;
  frames: number | null; // back − from
  dueFrames: number | null; // dueFrame − from
  window: Cadence;
}
export function timed(p: number[], from: number, back: number, ms: number | null, bound: number): Timed {
  if (from < 0) return { ms, frames: null, dueFrames: null, window: cadence([]) };
  const end = back >= 0 ? back : p.length - 1;
  const window = cadence(p.slice(Math.max(0, from - 1), Math.min(p.length, end + 2)).map((t) => ({ p: t })));
  return { ms, frames: back >= 0 ? back - from : null, dueFrames: dueFrame(p, from, bound) - from, window };
}
export interface TimedVerdict {
  framesOk: boolean; // la regla en frames: siempre
  msChecked: boolean; // ¿pasa la ventana la vara de O-280?
  msOk: boolean | null; // null: NO VERIFICADO
}
export function timedVerdict(t: Timed, bound: number, minFrames: number): TimedVerdict {
  const framesOk = (t.frames ?? Infinity) <= (t.dueFrames ?? -1);
  const msChecked = msAsserted(t.window, minFrames);
  return { framesOk, msChecked, msOk: msChecked ? (t.ms ?? Infinity) <= bound : null };
}
