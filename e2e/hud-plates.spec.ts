// D147 (1.4.1, §11.6): la placa puede cambiar de sitio junto al HUD. El recorrido lleva su sitio de siempre (abajo), calculado
// desde el barco, y no la caja medida: dentro del bloque, la placa está oculta o en otro sitio, y la vuelta es a su sitio.
// AD-32 (ART-DIRECTION §11.4, D39; O-4): las placas no se cruzan con el HUD. El pirata de la escena sintética "gallery"
// se mueve a pasos de 4 px de pantalla por una recta que lleva su placa desde 40 px fuera de un bloque hasta su centro
// y luego la aleja: el minimapa desde abajo (en escritorio cruza antes el pie del sector) y un bloque inferior (barra de
// acciones en escritorio; Atacar en móvil, en diagonal entre Reparar y Objetivo). En cada paso, tras 2 frames, ninguna
// placa visible se cruza con un bloque [data-hud-block] visible y queda a ≥ 8 px (±1 px por redondeo). Al alejarse, desde el
// primer paso con la caja de abajo a ≥ 17 px, vuelve abajo con opacidad 1 en ≤ 250 ms si estaba oculta y en ≤ 350 ms si estaba a
// la vista en otro sitio (D147); al salir de abajo hacia otro sitio, aparece ≤ 250 ms después de que haya sitio. Servidor sin NPC: 0
// commits de React durante el recorrido (AD-20), contados desde que Clerk sale de `loading` (O-282 b).
// D41: los avisos también son bloques. El recorrido pasa por la columna de avisos con «Zona segura» visible, y un aviso
// que entra sobre una placa quieta la oculta (o, con D147, la lleva a otro sitio) desde el primer frame en que se pinta, y vuelve
// abajo cuando sale, con las mismas cotas.
import { expect, Page } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { CADENCE_MAX_MS, CADENCE_OK_SHARE, NOT_VERIFIED_MS } from './cadence';
import { Cadence, cadence, describeCadence, msAsserted } from './frame-rule';
import { clerkSettled, commits, enterGame, installCommitCounter, MIN_FRAME_MS, slowFrames } from './helpers';
import { test } from './gpu-cadence'; // AC-235 (d): la cadencia de los @gpu en el runner macOS
import { distances, dueFrame, exitTimings, freeElsewhere, Screen, SiteGeometry, timedVerdict } from './plate-swings';

const EMPTY = `http://localhost:${PORTS.empty}`;

// AD-32: la placa vuelve con opacidad 1 en ≤ 250 ms, los 100 ms del declutter a 10 Hz más los 150 ms del fundido; con
// movimiento reducido, sin fundido, en ≤ 100 ms. Las cotas van fijas aquí, las del AC, y no se leen de art.ts: si el fundido o
// el declutter se alargan, el test cae (el mutante de O-283 con hudFadeMs: 400) en vez de alargar su propio límite.
// Con D147 (BACKLOG, «AD-32 con D147: la vuelta abajo desde otro sitio (O-321)», §1; ART-DIRECTION `:1822`), la vuelta se mide
// desde el primer paso con la caja de abajo a ≥ 17 px (o el primer frame sin el aviso), y su cota depende de dónde estaba la
// placa: (1) oculta, ≤ 250 ms; (2) a la vista en otro sitio, vuelve a `below` en ≤ 350 ms (la pasada de 10 Hz de la regla b, el
// fundido y los frames, con el mismo margen de 100 ms). (3) Al salir de abajo hacia otro sitio, ≤ 250 ms desde el más tardío de
// el último paso que la ve abajo y el primero, desde ese, en que un costado o arriba cabe a ≥ 17 px y entero en la pantalla (lo
// calcula plate-swings.ts con la geometría) hasta el primero que la ve en el otro sitio; como la vuelta, con su regla en frames
// siempre y los ms solo con la vara de O-280. Con movimiento reducido, sin fundido: (1) ≤ 100 ms, como antes, y (2)
// ≤ 200 ms (la pasada y el mismo margen de 100 ms; la letra de AD-32 no da esta cifra: decisión de dev, en el PR)
const RETURN_MS = 250;
const RETURN_MS_REDUCED = 100;
const RETURN_ELSEWHERE_MS = 350;
const RETURN_ELSEWHERE_MS_REDUCED = 200;
const EXIT_MS = 250;
// La cota de la vuelta según el sitio del que viene: 'oculta' o 'below' (ya abajo), o un sitio de §11.6 a la vista
const returnBound = (origin: string, reduced: boolean) => (origin === 'oculta' || origin === 'below' ? (reduced ? RETURN_MS_REDUCED : RETURN_MS) : reduced ? RETURN_ELSEWHERE_MS_REDUCED : RETURN_ELSEWHERE_MS);
// Una salida de abajo hacia otro sitio (punto 3): adónde y los ms sin la placa a la vista
interface Exit {
  to: string;
  ms: number;
  measure: ReturnMeasure; // la misma ventana de frames que la vuelta: la regla en frames siempre, y los ms con la vara de O-280
  detail?: string; // el hueco desde el último paso abajo, los pasos sin verse y los que no tenían sitio para el test
}

// O-283 (b): la vuelta en frames, con la regla (b) de O-157 y sin el margen de O-158 (decisión de producto «AC-235 (b): V2 no
// valida la alarma, y el margen de O-283 (b)»): ese frame de más es por el commit de React que sigue al sync del HUD, y las
// placas no son de React, van por el ticker y un fundido CSS. Con el margen, la regla solo veía retrasos de más de unos 2
// frames, y el fundido de 400 ms pasaba con frames de 100 y 150 ms. Con p[] los instantes de los frames e i el primero que
// pinta la placa libre, el índice del frame en que, como mucho, tiene que verse con opacidad 1: el primero que empieza más de
// `bound` ms después de i (o el final de la muestra, si no llega)
function returnDue(p: number[], i: number, bound: number): number {
  return dueFrame(p, i, bound); // e2e/plate-swings.ts, con su unitario
}

// La vuelta es un solo retraso con una sola ventana (decisión de producto sobre QA-112, observaciones 2 y 3): los ms y los
// frames empiezan en el mismo instante, el paso en que la placa queda a ≥ 16 px (o el primer frame sin el aviso que sale), y
// acaban en el primer frame que la ve con opacidad 1. La ventana de la vara va del último frame que empieza antes de ese
// instante al final del frame de la vuelta (la marca del siguiente), como AC-276 y O-270 (a), y los ms se asertan con la vara
// única de O-280 y un mínimo de 3 frames, como AC-111 y AC-276 (msAsserted, e2e/frame-rule.ts)
const RETURN_MIN_FRAMES = 3;
interface ReturnMeasure {
  origin: string; // de dónde vuelve: 'oculta', 'below' o el sitio de §11.6 en el que se veía
  bound: number; // su cota (returnBound)
  returnMs: number | null;
  returnFrames: number | null;
  returnDueFrames: number | null;
  window: Cadence;
  note: string; // lo que añade quien mide (el diagnóstico del redondeo en el recorrido)
}

function measureReturn(p: number[], from: number, back: number, ms: number | null, origin: string, reduced: boolean, note = '', fixedBound?: number): ReturnMeasure {
  const bound = fixedBound ?? returnBound(origin, reduced);
  if (from < 0) return { origin, bound, returnMs: ms, returnFrames: null, returnDueFrames: null, window: cadence([]), note };
  const due = returnDue(p, from, bound);
  const end = back >= 0 ? back : p.length - 1;
  const window = cadence(p.slice(Math.max(0, from - 1), Math.min(p.length, end + 2)).map((t) => ({ p: t })));
  return { origin, bound, returnMs: ms, returnFrames: back >= 0 ? back - from : null, returnDueFrames: due - from, window, note };
}

// La vuelta: en frames, siempre; en ms, solo si su ventana pasa la vara única con ≥ 3 frames. Si no la pasa, la cota en ms queda
// NO VERIFICADA (anotación del test), no en rojo. Las 2 son blandas: el informe junta todos los bloques
function expectReturn(label: string, r: ReturnMeasure): void {
  const bound = r.bound;
  const frames = r.returnFrames === null ? '—' : `${r.returnFrames}`;
  const ms = r.returnMs === null ? '—' : `${r.returnMs.toFixed(0)} ms`;
  const cad = describeCadence(r.window);
  console.log(`${label}: vuelta desde ${r.origin} (cota ${bound} ms) en ${frames} frames (debido ≤ ${r.returnDueFrames ?? '—'}, O-157 b sin el margen de O-158) y ${ms} · ventana ${cad}${r.note ? ` · ${r.note}` : ''}`);
  expect.soft(r.returnFrames ?? Infinity, `${label}: opacidad 1 como mucho en el primer frame que empieza > ${bound} ms después (debido ≤ ${r.returnDueFrames ?? '—'} frames; ${cad})`).toBeLessThanOrEqual(r.returnDueFrames ?? -1);
  if (msAsserted(r.window, RETURN_MIN_FRAMES)) {
    console.log(`${label}: vuelta en ${ms} (cota ${bound} ms, asertada) · ${cad}`);
    expect.soft(r.returnMs ?? Infinity, `${label}: vuelta en ≤ ${bound} ms (${cad})`).toBeLessThanOrEqual(bound);
    return;
  }
  notVerifiedMs(`${label}: vuelta en ${ms} NO VERIFICADA (la cota de ${bound} ms solo se aserta a ≥ 30 fps: ≥ ${RETURN_MIN_FRAMES} frames y ≥ ${CADENCE_OK_SHARE * 100} % del tiempo en frames de ≤ ${CADENCE_MAX_MS} ms, O-280) · ${cad}`);
}

// Una cota en ms NO VERIFICADA por cadencia: al log y como anotación. O-312 (i): quien llama ya asertó su regla en frames
function notVerifiedMs(why: string): void {
  console.log(why);
  test.info().annotations.push({ type: NOT_VERIFIED_MS, description: why });
}

// Punto 3 (BACKLOG, «AD-32 con D147, punto 3: desde cuándo se mide (O-321)»): de los pasos (o frames) leídos en la página, las
// salidas con exitTimings de e2e/plate-swings.ts. Dónde se ve la placa sale de su opacidad y de data-plate-side; si hay sitio, solo
// de la geometría
interface RawStep {
  t: number;
  op: number;
  side: string;
  geo: SiteGeometry;
  screen: Screen;
}
// `frames`: los instantes de los frames de la muestra y si en cada uno la placa se ve en otro sitio. Con ellos, cada salida lleva su
// ventana de frames, como la vuelta: desde el primer frame que empieza tras el inicio del punto 3 hasta el primero que la ve en
// otro sitio
interface FrameTrack {
  t: number[];
  elsewhere: boolean[];
}
function exitsOf(raw: RawStep[], frames: FrameTrack): Exit[] {
  const steps = raw.map((s) => ({ t: s.t, seen: s.op > 0 ? (s.side === 'below' ? ('below' as const) : ('elsewhere' as const)) : null, free: freeElsewhere(distances(s.geo, s.screen)) }));
  return exitTimings(steps).map((m) => {
    const detail = `${m.gapMs.toFixed(0)} ms desde el último paso abajo, ${m.hiddenSteps} pasos sin verse, ${m.noRoomSteps} sin sitio para el test; ${m.note}`;
    const from = frames.t.findIndex((ts) => ts > raw[m.from].t);
    const back = from < 0 ? -1 : frames.elsewhere.findIndex((e, k) => k >= from && e);
    return { to: raw[m.at].side, ms: m.ms, detail, measure: measureReturn(frames.t, from, back, m.ms, raw[m.at].side, false, detail, EXIT_MS) };
  });
}

const describeExits = (exits: Exit[]) => (exits.length ? exits.map((e) => `a ${e.to} en ${e.ms.toFixed(0)} ms (punto 3)${e.detail ? ` (${e.detail})` : ''}`).join(', ') : 'ninguna a otro sitio');

// Punto 3 de AD-32 con D147: al salir de abajo hacia otro sitio, aparece ≤ 250 ms después de que haya sitio para el test. Como la
// vuelta (expectReturn): la regla en frames siempre (a la vista en el otro sitio como mucho en el primer frame que empieza > 250 ms
// después del inicio, O-157 b); los ms, solo si su ventana pasa la vara de O-280, y si no, NO VERIFICADOS por anotación
function expectExits(label: string, exits: Exit[]): void {
  for (const e of exits) {
    const r = e.measure;
    const cad = describeCadence(r.window);
    const what = `${label}: sale de abajo a ${e.to} (punto 3; ${e.detail})`;
    // La decisión es timedVerdict (e2e/plate-swings.ts), con su unitario: la regla en frames siempre; los ms, con la vara de O-280
    const v = timedVerdict({ ms: e.ms, frames: r.returnFrames, dueFrames: r.returnDueFrames, window: r.window }, EXIT_MS, RETURN_MIN_FRAMES);
    expect.soft(v.framesOk, `${what}: a la vista en el otro sitio como mucho en el primer frame que empieza > ${EXIT_MS} ms después de que hay sitio (en ${r.returnFrames ?? '—'} frames, debido ≤ ${r.returnDueFrames ?? '—'}; ${cad})`).toBe(true);
    if (v.msChecked) {
      console.log(`${what}: ${e.ms.toFixed(0)} ms (cota ${EXIT_MS} ms, asertada) · ${cad}`);
      expect.soft(e.ms, `${what}: en ≤ ${EXIT_MS} ms desde que hay sitio (${cad})`).toBeLessThanOrEqual(EXIT_MS);
      continue;
    }
    notVerifiedMs(`${what}: ${e.ms.toFixed(0)} ms NO VERIFICADOS (la cota de ${EXIT_MS} ms solo se aserta a ≥ 30 fps: ≥ ${RETURN_MIN_FRAMES} frames y ≥ ${CADENCE_OK_SHARE * 100} % del tiempo en frames de ≤ ${CADENCE_MAX_MS} ms, O-280) · ${cad}`);
  }
}

// O-283 (b), punto 1 de la -v2 (QA-112 §4.12): el presupuesto de tiempo de los 3 tests crece con el freno. Lo que se acababa
// con E2E_MIN_FRAME_MS=300 era el tiempo total del test (3 failed por «Test timeout», sin ninguna aserción caída antes), no una
// espera medida: el recorrido y los avisos esperan frames, y con frames de 300 ms tardaban 159, 74 y 187 s (QA-112 r13,
// frente a 45, 23 y 49 s a 17 ms). Sin freno, o con ≤ 75 ms, quedan los de siempre (150 y 60 s); por encima, en proporción al
// frame (×4 a 300 ms). Ninguna aserción cambia
const budget = (ms: number) => Math.round(ms * Math.max(1, MIN_FRAME_MS / 75));

// O-282 (b): AD-20 cuenta los commits desde que Clerk sale de `loading` (clerkSettled, e2e/helpers.ts): el timeout de
// Clerk con la clave ficticia repinta GameApp y la raíz de R3F, 2 commits que caían en la ventana (el diagnóstico de O-282 a)
async function commitsSinceClerk(page: Page, label: string): Promise<number> {
  await clerkSettled(page, `AD-20 ${label}`);
  const c0 = await commits(page);
  console.log(`AD-20 ${label}: c0 = ${c0} commits`);
  return c0;
}

interface PathSpec {
  block: string; // data-testid del bloque objetivo
  dir: [number, number]; // dirección (pantalla) desde su centro hacia fuera
}

interface PathResult {
  block: string;
  steps: number;
  startSep: number; // separación de la placa con el bloque más cercano al empezar
  visibleAtStart: boolean;
  hiddenInside: boolean;
  maxArea: number;
  minSep: number; // mínima separación entre placas visibles y bloques visibles
  worst: string;
  ret: ReturnMeasure;
  minimap: { w: number; h: number; coordsInside: boolean } | null;
  exits: Exit[]; // punto 3: las salidas de abajo a otro sitio
}

async function setup(page: Page): Promise<void> {
  if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS); // el control de O-283: frames largos, como el runner
  await installCommitCounter(page);
  await enterGame(page, EMPTY);
  await page.mouse.move(5, 450); // sin hover sobre barcos ni el HUD
  await page.evaluate(() => {
    const rt = window.__SEA_BATTLE__!.runtime();
    rt.setCameraPreset('game');
    rt.setZoomLevel(1); // 1,0×
    (window as unknown as { __ad32: unknown }).__ad32 = rt.startScene('gallery');
  });
  await page.waitForTimeout(2000); // transición del encuadre y asentarse tras la entrada
}

async function trajectory(page: Page, paths: PathSpec[], reduced = false): Promise<PathResult[]> {
  const raw = await page.evaluate(async (paths) => {
    const rt = window.__SEA_BATTLE__!.runtime();
    const scene = (window as unknown as { __ad32: { focus: { x: number; z: number }; setPose(id: string, x: number, z: number, h: number): void; getShip(id: string): { x: number; z: number } | undefined } }).__ad32;
    const ID = 'g-pirate';
    type Box = { x: number; y: number; w: number; h: number };
    // O-283 (b): en cada frame del recorrido, la marca de rAF (la misma para todas las llamadas de un frame), la opacidad
    // efectiva de la placa del pirata, si el juego la tiene oculta por el HUD (is-hud) y la hora a la que se lee. La vuelta se
    // cuenta con esto, frame a frame, desde el paso en que queda a ≥ 16 px: el fundido no se escapa entre 2 pasos
    const ft: number[] = [];
    const fo: number[] = [];
    const fh: boolean[] = [];
    const fs: string[] = []; // D147: el sitio de la placa (data-plate-side) en cada frame
    const fn: number[] = [];
    let recording = true;
    const rec = (ts: number) => {
      ft.push(ts);
      const root = document.querySelector<HTMLElement>(`[data-plate][data-ship-id="${ID}"]`);
      fo.push(root ? opacity(root) : -1);
      fh.push(!!root?.classList.contains('is-hud'));
      fs.push(root?.dataset.plateSide ?? '');
      fn.push(performance.now());
      if (recording) requestAnimationFrame(rec);
    };
    requestAnimationFrame(rec);
    // De dónde viene la vuelta, en el frame i: oculta si el juego la tiene oculta por el HUD (is-hud); el sitio, si está en otro;
    // y si ya está abajo pero aún entra con el fundido, el estado anterior a ese fundido, que puede ser oculta (vuelve por
    // position(), §11.4) o un sitio a la vista (vuelve por la regla b en la pasada de 10 Hz, D147). La opacidad sola no lo
    // distingue: el fundido de entrada empieza en 0 en los 2 casos
    const originAt = (i: number): string => {
      if (fh[i]) return 'oculta';
      if (fs[i] !== 'below') return fs[i];
      if (fo[i] >= 0.999) return 'below';
      for (let k = i - 1; k >= 0; k--) {
        if (fh[k]) return 'oculta';
        if (fs[k] !== 'below') return fs[k];
        if (fo[k] >= 0.999) return 'below';
      }
      return 'oculta';
    };
    const frameTrail = (a: number, b: number) => fs.slice(a, b).map((side, k) => `${side}${fh[a + k] ? '/hud' : ''}/${fo[a + k].toFixed(2)}`).join(' ');
    const frames = (n: number) => new Promise<void>((resolve) => { const f = () => (--n <= 0 ? resolve() : requestAnimationFrame(f)); requestAnimationFrame(f); });
    const box = (e: Element): Box => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const sep = (a: Box, b: Box) => Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));
    const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const blocks = () => Array.from(document.querySelectorAll<HTMLElement>('[data-hud-block]'))
      .map((e) => ({ id: e.dataset.testid ?? e.className, ...box(e) }))
      .filter((b) => b.w > 0 && b.h > 0);
    // Placa: el cuerpo y, en la propia, el indicador de recarga si se ve (AC-107). Opacidad efectiva = raíz × hijos
    const plateBox = (root: HTMLElement): Box => {
      const b = box(root.querySelector('.wo-plate__body')!);
      const q = root.querySelector('.wo-reload.is-visible');
      if (!q) return b;
      const r = box(q);
      const x0 = Math.min(b.x, r.x), y0 = Math.min(b.y, r.y);
      return { x: x0, y: y0, w: Math.max(b.x + b.w, r.x + r.w) - x0, h: Math.max(b.y + b.h, r.y + r.h) - y0 };
    };
    const opacity = (root: HTMLElement) => {
      const cs = getComputedStyle(root);
      if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
      return Number(cs.opacity) * Number(getComputedStyle(root.querySelector('.wo-plate__body')!).opacity);
    };
    const plates = () => Array.from(document.querySelectorAll<HTMLElement>('[data-plate]'));
    const pirate = () => document.querySelector<HTMLElement>(`[data-plate][data-ship-id="${ID}"]`)!;
    const nearest = (p: Box) => Math.min(...blocks().map((b) => sep(p, b)));
    // D147 (§11.6): la caja de la placa en su sitio de siempre (abajo, §11.1), calculada desde el barco y no medida: con D147 la
    // placa puede estar en otro sitio, y el recorrido lleva su sitio de siempre por la recta (antes de D147 eran la misma caja)
    const views = (rt as unknown as { views: Map<string, { ship: { heading: number }; model: { recipe: { L: number; B: number }; extras: { sb_pick: number[] }; sockets: { label: { y: number } } } }> }).views;
    // Punto 3: la geometría de los 4 sitios de la placa del pirata (SiteGeometry de e2e/plate-swings.ts) y los bloques. Se deja en
    // window para que la use también el aviso que entra
    const geoNow = () => {
      const s = scene.getShip(ID)!;
      const v = views.get(ID)!;
      const P = (x: number, y: number, z: number) => { const o = { sx: 0, sy: 0 }; rt.projectInto(x, y, z, o); return o; };
      const c = Math.cos(v.ship.heading), sn = Math.sin(v.ship.heading);
      const ez = Math.abs((v.model.recipe.L / 2) * c) + Math.abs((v.model.recipe.B / 2) * sn);
      const ex = Math.abs(v.model.extras.sb_pick[2] * sn) + Math.abs(v.model.extras.sb_pick[0] * c);
      const hull = P(s.x, 0, s.z);
      const b = pirate().querySelector('.wo-plate__body')!.getBoundingClientRect();
      return {
        geo: { body: [b.left, b.top, b.width, b.height], hull: [hull.sx, hull.sy], belowTop: P(s.x, 0, s.z + ez + 1.5).sy, aboveBottom: Math.min(P(s.x, v.model.sockets.label.y, s.z).sy, P(s.x, 0, s.z - ez - 1.5).sy), off: P(s.x + ex + 1.5, 0, s.z).sx - hull.sx },
        screen: { W: innerWidth, H: innerHeight, blocks: blocks().map((k) => [k.x, k.y, k.w, k.h]) }
      };
    };
    (window as unknown as { __ad32geo: typeof geoNow }).__ad32geo = geoNow;
    const naturalBox = (): Box => {
      const s = scene.getShip(ID)!;
      const v = views.get(ID)!;
      const h = v.ship.heading;
      const ez = Math.abs((v.model.recipe.L / 2) * Math.cos(h)) + Math.abs((v.model.recipe.B / 2) * Math.sin(h));
      const hull = { sx: 0, sy: 0 }, top = { sx: 0, sy: 0 };
      rt.projectInto(s.x, 0, s.z, hull);
      rt.projectInto(s.x, 0, s.z + ez + 1.5, top);
      const size = plateBox(pirate());
      return { x: hull.sx - size.w / 2, y: top.sy, w: size.w, h: size.h };
    };

    // Mueve el barco para que el centro de su placa quede en (cx, cy): jacobiano local de la proyección (el eje X del
    // mundo solo mueve sx y el Z solo sy) y corrección con la caja real de la placa
    const moveTo = async (cx: number, cy: number) => {
      for (let i = 0; i < 2; i++) {
        const s = scene.getShip(ID)!;
        const p = naturalBox();
        const o = rt.project(s.x, s.z)!, px = rt.project(s.x + 1, s.z)!, pz = rt.project(s.x, s.z + 1)!;
        const dx = cx - (p.x + p.w / 2), dy = cy - (p.y + p.h / 2);
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
        scene.setPose(ID, s.x + dx / (px.sx - o.sx), s.z + dy / (pz.sy - o.sy), Math.PI / 2);
        await frames(2);
      }
    };

    // Solo el pirata en pantalla, en el foco: la Balandra (también en el foco) se aparca lejos como las demás
    scene.setPose('g-sloop', scene.focus.x + 10_000, scene.focus.z, Math.PI / 2);
    scene.setPose(ID, scene.focus.x, scene.focus.z, Math.PI / 2);
    // Hasta que la placa se dibuja (≥ 1 pasada del declutter) y una pasada más para que tenga su tamaño medido
    const shown = performance.now() + 5000;
    while (!(pirate()?.getBoundingClientRect().width > 0) && performance.now() < shown) await frames(1);
    if (!(pirate()?.getBoundingClientRect().width > 0)) throw new Error('la placa del pirata no llegó a dibujarse en el foco');
    await frames(12);

    const results = [];
    for (const path of paths) {
      const target = box(document.querySelector(`[data-testid="${path.block}"]`)!);
      const [ux, uy] = path.dir;
      const n = Math.hypot(ux, uy);
      const c = { x: target.x + target.w / 2, y: target.y + target.h / 2 };
      const size = plateBox(pirate());
      const at = (d: number) => ({ x: c.x + (ux / n) * d, y: c.y + (uy / n) * d });
      // Punto de partida: el primer múltiplo de 4 px con la placa a ≥ 40 px de todos los bloques y dentro de la pantalla
      let d0 = 0;
      for (let d = 0; d < 800; d += 4) {
        const q = at(d);
        const b = { x: q.x - size.w / 2, y: q.y - size.h / 2, w: size.w, h: size.h };
        if (b.x >= 0 && b.y >= 0 && b.x + b.w <= innerWidth && b.y + b.h <= innerHeight && blocks().every((k) => sep(b, k) >= 40)) {
          d0 = d;
          break;
        }
      }
      await moveTo(at(d0).x, at(d0).y);
      await frames(8); // dos pasadas del declutter sobre la posición de salida
      // D147: si el recorrido anterior la dejó en otro sitio, vuelve abajo con el fundido (≤ 100 ms de la pasada + 150 ms): la
      // salida empieza con la placa asentada en su sitio de siempre, como mucho 1 s
      const settle = performance.now() + 1000;
      while ((pirate().dataset.plateSide !== 'below' || opacity(pirate()) < 0.999) && performance.now() < settle) await frames(1);
      const startSep = nearest(plateBox(pirate()));
      const visibleAtStart = opacity(pirate()) > 0.99;
      let maxArea = 0, minSep = Infinity, worst = '', steps = 0, hiddenInside = false;
      let returned = false, clearAt = -1, freeAt = -1, sepClear = NaN, sepFree = NaN;
      // Punto 3: en cada paso, dónde se ve la placa y la geometría de sus 4 sitios con los bloques de ese momento; las salidas las
      // calcula Node con e2e/plate-swings.ts (exitTimings), sin el estado de la placa
      const exitSteps: { t: number; op: number; side: string; geo: unknown; screen: unknown }[] = [];
      const exitCheck = (now: number) => {
        const root = pirate();
        exitSteps.push({ t: now, op: opacity(root), side: root.dataset.plateSide ?? '', ...geoNow() });
      };
      const check = () => {
        const bs = blocks();
        for (const root of plates()) {
          if (opacity(root) <= 0) continue;
          const p = plateBox(root);
          for (const b of bs) {
            const a = area(p, b), s = sep(p, b);
            if (a > maxArea) maxArea = a;
            if (s < minSep) {
              minSep = s;
              worst = `${root.dataset.shipId} frente a ${b.id} en el paso ${steps}: separación ${s.toFixed(1)} px, cruce ${a.toFixed(0)} px²`;
            }
          }
        }
      };
      const ds: number[] = [];
      for (let d = d0 - 4; d >= 0; d -= 4) ds.push(d);
      const inside = ds.length;
      for (let d = 4; d <= d0; d += 4) ds.push(d);
      for (let i = 0; i < ds.length; i++) {
        const q = at(ds[i]);
        const s = scene.getShip(ID)!;
        const p = naturalBox();
        const o = rt.project(s.x, s.z)!, px = rt.project(s.x + 1, s.z)!, pz = rt.project(s.x, s.z + 1)!;
        scene.setPose(ID, s.x + (q.x - (p.x + p.w / 2)) / (px.sx - o.sx), s.z + (q.y - (p.y + p.h / 2)) / (pz.sy - o.sy), Math.PI / 2);
        const t = performance.now();
        await frames(2);
        steps++;
        check();
        exitCheck(performance.now());
        // Dentro del bloque, fuera de su sitio de siempre: oculta o, con D147, en otro sitio (la separación la mira check())
        if (i === inside - 1) hiddenInside = opacity(pirate()) === 0 || pirate().dataset.plateSide !== 'below';
        // Vuelta: desde el primer paso del alejamiento con su sitio de siempre a ≥ 16 px (clearAt) hasta opacidad 1 en ese sitio
        // (D147: si estaba en otro, vuelve abajo), frame a frame (ft, fo, fs). El recorrido
        // se para en el primer paso a ≥ 17 px (±1 px de redondeo: ahí el juego ya tiene que verla libre) hasta que la ve con
        // opacidad 1, como mucho 1 s
        if (i >= inside && !returned) {
          const s16 = nearest(naturalBox());
          if (s16 >= 16 && clearAt < 0) {
            clearAt = t;
            sepClear = s16;
          }
          if (s16 >= 17) {
            freeAt = t;
            sepFree = s16;
            const end = performance.now() + 1000;
            while ((opacity(pirate()) < 0.999 || pirate().dataset.plateSide !== 'below') && performance.now() < end) await frames(1);
            returned = true;
            check();
            exitCheck(performance.now());
          }
        }
      }
      let minimap = null;
      const mm = document.querySelector('[data-testid="minimap"]');
      const coords = document.querySelector('[data-testid="coords"]');
      if (mm && coords && getComputedStyle(coords).display !== 'none') {
        const a = box(mm), k = box(coords);
        minimap = { w: a.w, h: a.h, coordsInside: k.x >= a.x - 0.5 && k.y >= a.y - 0.5 && k.x + k.w <= a.x + a.w + 0.5 && k.y + k.h <= a.y + a.h + 0.5 };
      }
      // La vuelta, en ms y en frames desde el mismo instante (QA-112, observación 2): desde D147, del primer frame que empieza tras
      // el paso a ≥ 17 px (16 + 1 de redondeo, AD-32) al primero que ve la placa abajo con opacidad 1. De dónde viene lo dice ese
      // primer frame: oculta, ya abajo o a la vista en otro sitio (su cota, returnBound). La nota da el diagnóstico del redondeo:
      // la separación medida en el paso de ≥ 16 px y en el de ≥ 17, y el frame en que el juego quita is-hud
      const from = freeAt < 0 ? -1 : ft.findIndex((ts) => ts > freeAt);
      const back = from < 0 ? -1 : fo.findIndex((o, k) => k >= from && o >= 0.999 && fs[k] === 'below');
      const returnMs = back >= 0 ? fn[back] - freeAt : null;
      const origin = from < 0 ? 'oculta' : originAt(from);
      const clearFrom = clearAt < 0 ? -1 : ft.findIndex((ts) => ts > clearAt);
      // El diagnóstico de la vuelta: el estado de la placa (sitio, is-hud, opacidad) en los frames de alrededor de su inicio
      const around = from < 0 ? '' : frameTrail(Math.max(0, from - 3), Math.min(ft.length, from + 3));
      const unhid = from < 0 ? -1 : fh.findIndex((h, k) => k >= from && !h);
      const rel = (k: number) => (k < 0 ? '—' : `${k - from}`);
      const note = `a ${sepClear.toFixed(1)} px en el paso de ≥ 16 (frame ${rel(clearFrom)}) y a ${sepFree.toFixed(1)} px en el de ≥ 17; el juego quita is-hud en el frame ${rel(unhid)}; frames ${around}`;
      results.push({ block: path.block, steps, startSep, visibleAtStart, hiddenInside, maxArea, minSep, worst, returnMs, from, back, origin, note, minimap, exitSteps });
    }
    recording = false;
    return { results, ft, fo, fs };
  }, paths);
  const frames: FrameTrack = { t: raw.ft, elsewhere: raw.fo.map((o, k) => o > 0 && raw.fs[k] !== 'below') };
  return raw.results.map(({ returnMs, from, back, origin, note, exitSteps, ...r }) => ({ ...r, exits: exitsOf(exitSteps as RawStep[], frames), ret: measureReturn(raw.ft, from, back, returnMs, origin, reduced, note) }));
}

interface EnteringResult {
  toastFrames: number; // frames con el aviso en el DOM
  unmarked: number; // frames con el aviso sin data-hud-block (D41)
  violations: number; // frames con el aviso y la placa visible a < 7 px (8 ±1 de redondeo) o cruzándose
  maxArea: number;
  minSep: number;
  ret: ReturnMeasure; // desde el primer frame sin aviso hasta opacidad 1, abajo
  exits: Exit[]; // punto 3: si el aviso la saca de abajo a otro sitio
  worst: string;
}

// Aviso que entra (AD-32, D41): la placa del pirata, quieta y visible bajo «Zona segura», en la caja donde entrará el
// siguiente aviso. Se muestrea en cada requestAnimationFrame la caja del aviso nuevo y la placa (opacidad efectiva)
async function enteringToast(page: Page, label: string, trials: number): Promise<EnteringResult[]> {
  const prepared = await page.evaluate(async () => {
    const rt = window.__SEA_BATTLE__!.runtime();
    const scene = (window as unknown as { __ad32: { focus: { x: number; z: number }; setPose(id: string, x: number, z: number, h: number): void; getShip(id: string): { x: number; z: number } | undefined } }).__ad32;
    const ID = 'g-pirate';
    const frames = (n: number) => new Promise<void>((resolve) => { const f = () => (--n <= 0 ? resolve() : requestAnimationFrame(f)); requestAnimationFrame(f); });
    const pirate = () => document.querySelector<HTMLElement>(`[data-plate][data-ship-id="${ID}"]`);
    scene.setPose('g-sloop', scene.focus.x + 10_000, scene.focus.z, Math.PI / 2);
    scene.setPose(ID, scene.focus.x, scene.focus.z, Math.PI / 2);
    const until = performance.now() + 5000;
    while (!((pirate()?.getBoundingClientRect().width ?? 0) > 0) && performance.now() < until) await frames(1);
    await frames(12);
    const zone = document.querySelector('[data-testid="safe-zone"]')?.getBoundingClientRect();
    if (!zone || zone.height === 0) return { ok: false, why: 'sin el aviso «Zona segura» visible' };
    // Ranura siguiente: 8 px bajo «Zona segura» (gap de .hud-toasts). La placa, 12 px más abajo de su centro: así queda
    // a > 16 px de «Zona segura» (visible) y dentro de la caja del aviso que va a entrar
    const cx = zone.left + zone.width / 2, cy = zone.bottom + 8 + zone.height / 2 + 12;
    for (let i = 0; i < 3; i++) {
      const s = scene.getShip(ID)!;
      const body = pirate()!.querySelector('.wo-plate__body')!.getBoundingClientRect();
      const o = rt.project(s.x, s.z)!, px = rt.project(s.x + 1, s.z)!, pz = rt.project(s.x, s.z + 1)!;
      const dx = cx - (body.left + body.width / 2), dy = cy - (body.top + body.height / 2);
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) break;
      scene.setPose(ID, s.x + dx / (px.sx - o.sx), s.z + dy / (pz.sy - o.sy), Math.PI / 2);
      await frames(4);
    }
    await frames(8);
    const root = pirate()!;
    const cs = getComputedStyle(root);
    const op = cs.visibility === 'hidden' ? 0 : Number(cs.opacity) * Number(getComputedStyle(root.querySelector('.wo-plate__body')!).opacity);
    return op > 0.99 ? { ok: true, why: '' } : { ok: false, why: `la placa no está visible antes del aviso (opacidad ${op})` };
  });
  expect(prepared.ok, `${label}: preparación (${prepared.why})`).toBe(true);

  const results: EnteringResult[] = [];
  for (let k = 0; k < trials; k++) {
    await page.evaluate(() => {
      const ID = 'g-pirate';
      const w = window as unknown as { __ad32log: unknown[]; __ad32run: boolean; __ad32token?: number };
      w.__ad32log = [];
      w.__ad32run = true;
      // Un testigo por intento: si entre 2 intentos no se pinta ningún frame, el bucle del anterior no llega a ver __ad32run en
      // false y seguía escribiendo en el registro nuevo (frames duplicados, a 0,1 ms; se vio con E2E_MIN_FRAME_MS=150)
      const token = (w.__ad32token = (w.__ad32token ?? 0) + 1);
      const box = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
      const loop = () => {
        if (!w.__ad32run || w.__ad32token !== token) return;
        // El aviso se localiza sin data-hud-block, que es lo que se prueba: si lo pierde (O-10), falla el cruce y no la
        // precondición
        const toast = Array.from(document.querySelectorAll('[data-testid="toasts"] > .toast:not(.toast--zone)')).find((e) => e.getBoundingClientRect().height > 0);
        const root = document.querySelector<HTMLElement>(`[data-plate][data-ship-id="${ID}"]`)!;
        const cs = getComputedStyle(root);
        const op = cs.display === 'none' || cs.visibility === 'hidden' ? 0 : Number(cs.opacity) * Number(getComputedStyle(root.querySelector('.wo-plate__body')!).opacity);
        const g = (window as unknown as { __ad32geo: () => { geo: unknown; screen: unknown } }).__ad32geo();
        w.__ad32log.push({ t: performance.now(), toast: toast ? box(toast) : null, marked: !!toast?.hasAttribute('data-hud-block'), op, side: root.dataset.plateSide ?? '', hud: root.classList.contains('is-hud'), plate: box(root.querySelector('.wo-plate__body')!), ...g });
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
    // Un aviso real: Reparar con el casco intacto lo rechaza el servidor con "El casco ya está intacto"
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(3500 + 1200); // TOAST_MS, la vuelta y margen
    results.push(await page.evaluate(() => {
      type Box = { x: number; y: number; w: number; h: number };
      const w = window as unknown as { __ad32log: { t: number; toast: Box | null; marked: boolean; op: number; side: string; hud: boolean; plate: Box; geo: unknown; screen: unknown }[]; __ad32run: boolean };
      w.__ad32run = false;
      const log = w.__ad32log;
      const sep = (a: Box, b: Box) => Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));
      const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      let toastFrames = 0, unmarked = 0, violations = 0, maxArea = 0, minSep = Infinity, worst = '';
      let gone = -1;
      log.forEach((f, i) => {
        if (f.toast) {
          toastFrames++;
          if (!f.marked) unmarked++;
          if (f.op > 0) {
            const a = area(f.plate, f.toast), s = sep(f.plate, f.toast);
            if (a > maxArea) maxArea = a;
            if (s < minSep) minSep = s;
            if (a > 0 || s < 7) {
              violations++;
              if (!worst) worst = `frame ${toastFrames} del aviso: opacidad ${f.op.toFixed(2)}, separación ${s.toFixed(1)} px, cruce ${a.toFixed(0)} px²`;
            }
          }
        } else if (toastFrames > 0 && gone < 0) gone = i;
      });
      // La vuelta (D147): abajo con opacidad 1, desde el primer frame sin el aviso; de dónde viene, lo dice ese frame
      let returnMs: number | null = null, back = -1, origin = 'oculta';
      if (gone >= 0) {
        back = log.findIndex((f, i) => i >= gone && f.op >= 0.999 && f.side === 'below');
        returnMs = back >= 0 ? log[back].t - log[gone].t : null;
        // De dónde viene: la misma regla que en el recorrido (originAt), con is-hud y no con la opacidad
        origin = 'oculta';
        for (let k = gone; k >= 0; k--) {
          const f = log[k];
          if (f.hud) break;
          if (f.side !== 'below') {
            origin = f.side;
            break;
          }
          if (f.op >= 0.999) {
            origin = 'below';
            break;
          }
        }
      }
      // Punto 3: cada frame, con su geometría (las salidas, en Node)
      const exitSteps = log.map((f) => ({ t: f.t, op: f.op, side: f.side, geo: f.geo, screen: f.screen }));
      return { toastFrames, unmarked, violations, maxArea, minSep, returnMs, gone, back, origin, exitSteps, t: log.map((f) => f.t), worst };
    }).then(({ returnMs, gone, back, origin, t, exitSteps, ...r }) => {
      const steps = exitSteps as RawStep[];
      const frames: FrameTrack = { t, elsewhere: steps.map((s) => s.op > 0 && s.side !== 'below') };
      return { ...r, exits: exitsOf(steps, frames), ret: measureReturn(t, gone, back, returnMs, origin, false) };
    }));
  }
  for (const [i, r] of results.entries()) {
    console.log(`AD-32 ${label} · aviso que entra ${i + 1}/${results.length}: ${r.toastFrames} frames con el aviso (${r.unmarked} sin data-hud-block) · ${r.violations} frames con la placa visible encima o a < 7 px (${r.worst || '—'}) · cruce máx. ${r.maxArea.toFixed(0)} px² · separación mín. visible ${Number.isFinite(r.minSep) ? `${r.minSep.toFixed(1)} px` : '— (oculta)'} · vuelta desde ${r.ret.origin} ${r.ret.returnMs === null ? '—' : `${r.ret.returnMs.toFixed(0)} ms`} (cota ${r.ret.bound}) · salidas ${describeExits(r.exits)}`);
  }
  return results;
}

function expectEntering(results: EnteringResult[]) {
  for (const [i, r] of results.entries()) {
    expect.soft(r.toastFrames, `aviso ${i + 1}: el aviso se pintó`).toBeGreaterThan(10);
    expect.soft(r.violations, `aviso ${i + 1}: placa oculta desde el primer frame del aviso (${r.worst})`).toBe(0);
    expect.soft(r.unmarked, `aviso ${i + 1}: el aviso es un bloque del HUD (data-hud-block, D41) en todos sus frames`).toBe(0);
    expectReturn(`aviso ${i + 1}: la placa vuelve cuando el aviso sale`, r.ret);
    expectExits(`aviso ${i + 1}`, r.exits);
  }
}

function report(label: string, results: PathResult[], commitDelta: number) {
  for (const r of results) {
    console.log(`AD-32 ${label} · ${r.block}: ${r.steps} pasos desde ${r.startSep.toFixed(0)} px · visible al salir ${r.visibleAtStart} · oculta dentro ${r.hiddenInside} · cruce máx. ${r.maxArea.toFixed(0)} px² · separación mín. ${r.minSep.toFixed(1)} px (${r.worst}) · vuelta desde ${r.ret.origin} ${r.ret.returnMs === null ? '—' : `${r.ret.returnMs.toFixed(0)} ms`} (cota ${r.ret.bound}) · salidas ${describeExits(r.exits)}${r.minimap ? ` · minimapa ${r.minimap.w}×${r.minimap.h}, sector dentro ${r.minimap.coordsInside}` : ''}`);
  }
  console.log(`AD-32 ${label}: ${commitDelta} commits de React durante el recorrido`);
}

function expectAd32(results: PathResult[], commitDelta: number, desktop: boolean) {
  for (const r of results) {
    expect.soft(r.visibleAtStart, `${r.block}: placa visible a 40 px`).toBe(true);
    expect.soft(r.hiddenInside, `${r.block}: dentro del bloque, la placa oculta o en otro sitio (D147)`).toBe(true);
    expect.soft(r.maxArea, `${r.block}: área de cruce (${r.worst})`).toBe(0);
    expect.soft(r.minSep, `${r.block}: separación ≥ 8 px ±1 (${r.worst})`).toBeGreaterThanOrEqual(7);
    expect.soft(r.ret.returnMs, `${r.block}: vuelta con opacidad 1`).not.toBeNull();
    expectReturn(`${r.block}`, r.ret);
    expectExits(r.block, r.exits);
    if (desktop) {
      expect.soft(r.minimap?.coordsInside, 'el sector queda dentro del minimapa').toBe(true);
      expect.soft(Math.abs((r.minimap?.w ?? 0) - 184), 'minimapa de 184 px de ancho (±4, AD-16)').toBeLessThanOrEqual(4);
      expect.soft(Math.abs((r.minimap?.h ?? 0) - 208), 'minimapa de 208 px de alto (±4, AD-16)').toBeLessThanOrEqual(4);
    }
  }
  expect.soft(commitDelta, 'AD-20: 0 commits de React durante el recorrido').toBe(0);
}

// AC-76 (c) (1.4.2; D151): los actos de la guarda de las placas durante el recorrido, como dato. Que no actúe en AD-32 es una
// HIPÓTESIS de game-ux (ART-DIRECTION §11.7, «Lo que no cambia»); si actúa y AD-32 sigue en verde, no es un defecto
async function plateGuard(page: Page) {
  return page.evaluate(() => window.__SEA_BATTLE__!.runtime().plateGuard());
}

async function reportGuard(page: Page, label: string, before: Awaited<ReturnType<typeof plateGuard>>) {
  const after = await plateGuard(page);
  const d = (k: keyof typeof after) => after[k] - before[k];
  console.log(`AD-32 ${label}: la guarda de las placas (D151) durante el recorrido, paso ${d('step')} · compacta ${d('compact')} · oculta ${d('hide')} · propia u objetivo sin paso ${d('held')} frames (dato, AC-76 (c))`);
}

test.describe('Placas y HUD', () => {
  test('AD-32 (1440×900): ninguna placa se cruza con el minimapa, su pie del sector, la barra de acciones ni los avisos (también uno que entra); vuelve en ≤ 250 ms @gpu', async ({ page }) => {
    test.setTimeout(budget(150_000));
    await setup(page);
    const c0 = await commitsSinceClerk(page, '1440×900');
    const g0 = await plateGuard(page);
    const results = await trajectory(page, [{ block: 'minimap', dir: [0, 1] }, { block: 'action-bar', dir: [0, -1] }, { block: 'safe-zone', dir: [0, 1] }]);
    const delta = (await commits(page)) - c0;
    const entering = await enteringToast(page, '1440×900', 3);
    await reportGuard(page, '1440×900', g0);
    await page.evaluate(() => window.__SEA_BATTLE__!.runtime().stopScene());
    report('1440×900', results, delta);
    expectAd32(results, delta, true);
    expectEntering(entering);
  });

  test('AD-32 con movimiento reducido (1440×900): la placa vuelve sin fundido @gpu', async ({ page }) => {
    test.setTimeout(budget(60_000));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setup(page);
    // O-282 (d): mide sus commits como los otros 2, en vez de escribir un 0 fijo
    const c0 = await commitsSinceClerk(page, '1440×900, movimiento reducido');
    const g0 = await plateGuard(page);
    const [r] = await trajectory(page, [{ block: 'minimap', dir: [0, 1] }], true);
    const delta = (await commits(page)) - c0;
    await reportGuard(page, '1440×900, movimiento reducido', g0);
    await page.evaluate(() => window.__SEA_BATTLE__!.runtime().stopScene());
    report('1440×900, movimiento reducido', [r], delta);
    expect.soft(r.hiddenInside).toBe(true);
    expect.soft(r.maxArea, r.worst).toBe(0);
    expect.soft(r.minSep, r.worst).toBeGreaterThanOrEqual(7);
    // Sin fundido: solo el declutter, con la misma regla en frames y los ms con la vara única (O-283 b)
    expectReturn('vuelta sin fundido', r.ret);
    expectExits('movimiento reducido', r.exits);
    expect.soft(delta, 'AD-20: 0 commits de React durante el recorrido').toBe(0);
  });

  test('AD-32 (390×844) @mobile: ninguna placa se cruza con el minimapa, Atacar ni los avisos (también uno que entra); vuelve en ≤ 250 ms @gpu', async ({ page }) => {
    test.setTimeout(budget(150_000));
    await setup(page);
    const c0 = await commitsSinceClerk(page, '390×844');
    const g0 = await plateGuard(page);
    const results = await trajectory(page, [{ block: 'minimap', dir: [0, 1] }, { block: 'm-attack', dir: [-1, -1] }, { block: 'safe-zone', dir: [0, 1] }]);
    const delta = (await commits(page)) - c0;
    const entering = await enteringToast(page, '390×844', 3);
    await reportGuard(page, '390×844', g0);
    await page.evaluate(() => window.__SEA_BATTLE__!.runtime().stopScene());
    report('390×844', results, delta);
    expectAd32(results, delta, false);
    expectEntering(entering);
  });
});
