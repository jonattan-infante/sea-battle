// AC-290 (b) y (c) (texto del 2026-12-14: BACKLOG, «AC-290 con la partida de dev, y QA-133…», §2; ART-DIRECTION §11.6, D147 y su
// revisión del 2026-12-14): la partida dirigida de dev-flaky (qa-artifacts/capturas-placa/zz-dirigida.spec.ts, sobre b2ffab7), en
// los 3 tamaños. Una partida normal con NPC en la que el jugador navega con moveTo para dejar el casco del NPC más cercano en el
// punto de cada tamaño, junto al HUD, sin atacar: (990, 765) en 1440×900, (166, 671) en 390×844 y (200, 296) en 844×390. Va al
// zoom por defecto (f = 1): los otros 2 niveles los cubren (a) y el recorrido de AD-32. Dura AC290_SECONDS (110 s por defecto, lo
// que pide el AC) y lee las placas cada 200 ms.
//
// El test calcula los 4 sitios por su cuenta, sin el código de overlays.ts: con la caja medida de la placa, la caja de selección
// sb_pick y socket_label del modelo, y projectInto. Cuenta todos los bloques [data-hud-block], no solo los de la 1.4.
// Una placa está «oculta por el HUD» si lleva is-hud en esa lectura y en la anterior. Un casco está «dentro de la pantalla» si su
// centro proyectado cumple 0 ≤ sx ≤ ancho y 0 ≤ sy ≤ alto: es «un barco que se ve» de §11.6, la premisa de (b1) y (b2).
// (b1) 0 lecturas de una placa ajena viva, con el centro del casco dentro de la pantalla y fuera de todo bloque, oculta por el HUD
//      cuando, en esa lectura y en la anterior, alguno de los 4 sitios cabe a ≥ 17 px (16 + 1 de redondeo) de todo bloque y dentro
//      de la pantalla. Desde AC-295, solo si la capa ha tenido ocasión de sacarla: desde la 1.ª lectura con sitio (O-362; antes,
//      desde que se ocultó), ≥ 1 pasada de la capa (runtime.platePasses()) o ≥ 2 000 ms (O-353; 1 000 en AC-295); las que no, van al
//      log como «sin pasada».
// (b2) De las lecturas de esas mismas placas, las ocultas por el HUD, sin más condición: ≤ 3 % en 1440×900, ≤ 8 % en 390×844 y
//      ≤ 7 % en 844×390.
// (b3) Cada placa visible y no compacta con data-plate-side distinto de below está en la caja de ese sitio, y en los costados en
//      la del lado que dice data-plate-right: a ±4 px en x, y en y a ±4 px de uno de sus pasos (0, −18 o −36). En la lectura en la
//      que una placa entra en un costado o cambia de lado, side-in está en el lado que da al centro de la pantalla y side-out en el
//      otro, salvo si el centro del casco cruzó el centro de la pantalla desde la lectura anterior.
// (b4) En las mismas lecturas, y en todas las placas (también la propia y las de cascos fuera de la pantalla): 0 visibles a < 7 px
//      de un bloque. Desde la 1.4.2 (BACKLOG, «O-343 antes de medir…», §1), el solape entre visibles lo juzga AC-76 (b) en cada frame,
//      con sus 2 excepciones (abajo); el de las lecturas va al log como dato, con la pareja, la hora y el área.
// Alarma (BACKLOG, «AC-290: la alarma con el log de dev, y A con una regla medible (O-321)», §2; la regla, en plate-swings.ts): una
// placa que vuelve a un estado que dejó hace < 2 s hace un vaivén. Los estados son 5: abajo, costado izquierdo, costado derecho,
// arriba (por data-plate-side y data-plate-right) y oculta (por el HUD, is-hud durante ≥ 200 ms, el equivalente de 2 lecturas). Se
// registran cuando cambian, con su hora, con un MutationObserver, y no en las lecturas; en el mismo callback se miden las 4 cajas, y
// para «oculta», también después de la 1.ª pasada de la capa desde que se ocultó, o a los 2 000 ms si no llega ninguna (AC-295 y O-353;
// la muestra de los 150 ms de antes queda como dato). O-353: con la placa compacta, los sitios se miden con la caja completa de la
// última lectura sin compactar, la de la capa; y la «oculta» que deshace la 1.ª pasada juzga su salida con las distancias de cuando se
// ocultó. Un vaivén es legítimo si sus 2 cambios están justificados por §11.6;
// si no, el test cae: es un defecto de O-321. Los legítimos salen en el log, y los que no tienen distancias, también, para que QA
// vuelva a producto.
// Al log, como dato: (b2) sin la premisa; (b1) contado también con el casco fuera de la pantalla; las placas ocultas en una sola
// lectura; cada cambio de estado, con su hora, el centro del casco en pantalla y las distancias de las 4 cajas, con el máximo de
// cambios por placa en 10 s; y (ii) cuántos estados visibles duran < 0,5 s. Con el control (la 1.4.0), los mismos datos dan (i).
// Las lecturas y los cambios quedan en lecturas.json y cambios.json, en la carpeta de resultados del test.
// (c) Para QA, frente a las láminas D147: hasta 2 capturas por tamaño de esta misma partida, cada una con una placa ajena en un
// costado, en qa-artifacts/ac290/, con su caja, el centro del casco, el borde de abajo frente al casco y la separación al HUD.
// O-342 (QA141-1 y QA141-2): (b) cae también con cualquier cambio sin justificar de la línea de tiempo, forme o no un vaivén, y el log
// lo da con sus distancias; y tras cada captura de (c) se vuelve a leer la placa: si su caja se movió > 4 px, la captura se descarta
// y se repite, hasta 3 veces.
// AC-76 (b) (1.4.2; BACKLOG, «O-343, el hueco 2…», §3; ART-DIRECTION §11.7): (b4) también en cada frame. Un bucle de
// requestAnimationFrame, aparte de las lecturas de 200 ms (que no cambian), lee plateRects() en todas las placas visibles, también la
// propia: 0 frames con 2 placas visibles solapadas (área > 0). Las 2 excepciones de AC-76 van al log como dato: la pareja de la propia
// y la del objetivo (O-345; en esta partida no hay objetivo) y la firma de O-346 (framesInPage). Al log, por corrida: los actos de la
// guarda por tipo y por minuto (runtime.plateGuard()), los frames medidos con la mediana y el p95 del intervalo entre ellos (con frames
// de ≥ 100 ms, cada frame lleva su pasada y no hay deriva que medir), los frames de cada excepción, los tramos fuera de la caja de la
// capa (el más largo y los de > 120 ms) y su detalle en frames-ac76.json.
// AC-295 y O-349 (BACKLOG, «O-333 tras QA-153…», §3): (b1) y la regla 3 se juzgan por las pasadas de la capa, con el límite de 2 000 ms
// desde O-353 (plate-swings.ts, hadPass), y cada tramo fuera de la caja da al log las pasadas que cruza mientras está fuera y hasta
// cerrarse.
import fs from 'node:fs';
import path from 'node:path';
import { Browser, expect, Page, test } from '@playwright/test';
import { closePwWelcome, enterGame, me, ships } from './helpers';
import { sailTo } from './net';
import { startOwnServer } from './own-server';
import { alarm, b1Step, B1Step, Box, describeEntry, distances, fullBodyBefore, HiddenSince, hiddenSample, inside, minSep, overlap, PASS_WAIT_MS, Screen, SiteGeometry, sites, StateChange, toChange, unjustified } from './plate-swings';
import { FrameScan, newScan, OUT_MS, OUT_PX, OutRun, scanFrame } from './plate-frames';

const SECONDS = Number(process.env.AC290_SECONDS ?? 110);
const READ_MS = 200;
// La regla de las partes nuevas (BACKLOG `:6211`): cada tamaño en su propio test, y la corrida en ≤ 50 % de su tope
const TIMEOUT_MS = 2 * (SECONDS + 40) * 1000;
// (b2), por tamaño: el residuo del modelo, redondeado al punto de arriba, con un suelo de 3 puntos (producto, 2026-12-14)
const SIZES = [
  { name: '1440×900', width: 1440, height: 900, mobile: false, point: [990, 765], b2: 3 },
  { name: '390×844', width: 390, height: 844, mobile: true, point: [166, 671], b2: 8 },
  { name: '844×390', width: 844, height: 390, mobile: true, point: [200, 296], b2: 7 }
] as const;
const SIDES = ['below', 'side-in', 'side-out', 'above'] as const;
type Side = (typeof SIDES)[number];
// La alarma: la muestra de «oculta» de los 150 ms de antes de AC-295, que suponía que ya había pasado una pasada de 10 Hz; queda como
// dato, para el log. Ahora juzga la de después de la 1.ª pasada, o la del límite de 2 000 ms (plate-swings.ts, hiddenSample); una ocultación
// de < 200 ms no es el estado «oculta»
const HIDDEN_CONFIRM_MS = 150;
// (c): capturas de la misma partida para QA, con una placa en un costado (hasta 2 por tamaño)
const SHOTS = path.join('qa-artifacts', 'ac290');
const SHOTS_PER_SIZE = 2;
// O-342 (QA141-2): tras cada captura se vuelve a leer la placa; si su caja se movió > 4 px, la captura no enseña la placa del log: se
// descarta y se repite, hasta 3 veces. AC290_SHOT_CHECK_MS retrasa esa relectura (solo para probar el descarte, 0 por defecto)
const SHOT_MOVED_PX = 4;
const SHOT_RETRIES = 3;
const SHOT_CHECK_MS = Number(process.env.AC290_SHOT_CHECK_MS ?? 0);

// Lo que lee la página en cada lectura (sin lógica: los sitios se calculan en Node, con plate-swings.ts)
interface PlateRead extends SiteGeometry {
  id: string;
  own: boolean;
  alive: boolean;
  hud: boolean;
  compact: boolean;
  side: string;
  right: string; // data-plate-right: '1', '0' o '' fuera de los costados
  since: HiddenSince | null; // AC-295: con is-hud, cuándo se ocultó y el contador de pasadas de entonces
}
interface Reading extends Screen {
  t: number;
  passes: number; // AC-295: el contador de pasadas de la capa
  plates: PlateRead[];
  visible: { id: string; box: Box }[]; // plateRects(): las placas visibles, la propia con su recarga
}

async function sampleInPage(page: Page): Promise<void> {
  await page.evaluate(([readMs, confirmMs, passMs]) => {
    type View = { ship: { x: number; z: number; heading: number; state: string }; model: { recipe: { L: number; B: number }; extras: { sb_pick: number[] }; sockets: { label: { y: number } } } };
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
      views: Map<string, View>;
      myShipId(): string | null;
      projectInto(x: number, y: number, z: number, o: { sx: number; sy: number }): void;
      plateRects(): { id: string; x: number; y: number; w: number; h: number }[];
      platePasses(): number;
    };
    const w = window as unknown as { __AC290: unknown[]; __AC290_CHANGES: unknown[] };
    w.__AC290 = [];
    w.__AC290_CHANGES = [];
    const P = (x: number, y: number, z: number) => {
      const o = { sx: 0, sy: 0 };
      rt.projectInto(x, y, z, o);
      return o;
    };
    const box = (r: DOMRect) => [r.left, r.top, r.width, r.height];
    const blocksNow = () => [...document.querySelectorAll<HTMLElement>('[data-hud-block]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map(box);
    // Lo que hace falta para colocar los 4 sitios (SiteGeometry): la caja de la placa, el casco, abajo, arriba y los costados
    const geoOf = (el: HTMLElement, v: View) => {
      const s = v.ship;
      const { L, B } = v.model.recipe;
      const [px, , pz] = v.model.extras.sb_pick;
      const c = Math.cos(s.heading), sn = Math.sin(s.heading);
      const ez = Math.abs((L / 2) * c) + Math.abs((B / 2) * sn);
      const ex = Math.abs(pz * sn) + Math.abs(px * c);
      const hull = P(s.x, 0, s.z);
      return {
        body: box(el.querySelector('.wo-plate__body')!.getBoundingClientRect()),
        hull: [hull.sx, hull.sy],
        belowTop: P(s.x, 0, s.z + ez + 1.5).sy,
        aboveBottom: Math.min(P(s.x, v.model.sockets.label.y, s.z).sy, P(s.x, 0, s.z - ez - 1.5).sy),
        off: P(s.x + ex + 1.5, 0, s.z).sx - hull.sx
      };
    };
    const measure = (el: HTMLElement, v: View) => ({ geo: geoOf(el, v), screen: { W: innerWidth, H: innerHeight, blocks: blocksNow() } });
    // La alarma: el estado de cada placa, cuando cambia el atributo, con su hora (no en las lecturas)
    // «fuera»: sin dibujar (fuera de la pantalla o quitada por el declutter). No es uno de los 5 estados: se registra para no perder
    // los cambios que pasan mientras no se ve, y alarm() lo quita
    const stateOf = (el: HTMLElement) => {
      if (el.style.display !== 'block') return 'fuera';
      if (el.classList.contains('is-hud')) return 'oculta';
      const side = el.dataset.plateSide;
      if (side === 'side-in' || side === 'side-out') return el.dataset.plateRight === '1' ? 'derecha' : 'izquierda';
      return side === 'above' ? 'arriba' : 'abajo';
    };
    const last = new Map<string, { state: string }>();
    const hidSince = new Map<string, { t: number; passes: number }>(); // AC-295: cuándo se ocultó cada placa oculta, con el contador
    const record = (el: HTMLElement) => {
      const id = el.dataset.shipId;
      if (!id) return;
      const state = stateOf(el);
      if (last.get(id)?.state === state) return;
      const v = rt.views.get(id);
      const hull = v ? P(v.ship.x, 0, v.ship.z) : { sx: NaN, sy: NaN };
      // Las distancias, en el momento del cambio: la geometría y los bloques de este mismo callback
      const change: { state: string; t: number; id: string; hull: number[]; passes: number; compact: boolean; at: unknown; samples?: unknown[]; firstPassMs?: number } = {
        t: performance.now(), id, state, hull: [Math.round(hull.sx), Math.round(hull.sy)], passes: rt.platePasses(), compact: el.classList.contains('is-compact'),
        at: v && state !== 'fuera' ? measure(el, v) : null
      };
      last.set(id, change);
      w.__AC290_CHANGES.push(change);
      if (state === 'oculta') hidSince.set(id, { t: change.t, passes: change.passes });
      else hidSince.delete(id);
      // «oculta» (AC-295): muestras mientras siga oculta. A los 150 ms (la confirmación de antes, como dato); en el 1.er frame en que el
      // contador ha subido desde que se ocultó (y la hora de esa 1.ª pasada, aunque ya no esté oculta); y en el límite (2 000 ms) si no sube
      if (state === 'oculta' && v) {
        const samples: unknown[] = (change.samples = []);
        const still = () => last.get(id) === change && el.dataset.shipId === id;
        const take = (kind: string) => samples.push({ kind, t: performance.now(), passes: rt.platePasses(), ...measure(el, v) });
        setTimeout(() => {
          if (still()) take('150 ms');
        }, confirmMs);
        const poll = () => {
          if (rt.platePasses() > change.passes) {
            change.firstPassMs = performance.now() - change.t;
            if (still()) take('pasada');
            return;
          }
          if (!still()) return;
          if (performance.now() - change.t >= passMs) take('límite');
          else requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      }
    };
    const layer = document.querySelector<HTMLElement>('[data-plate]')?.parentElement;
    if (!layer) throw new Error('sin la capa de placas');
    // style entra por display: el transform también cambia en cada frame, pero record() solo apunta cuando cambia el estado
    new MutationObserver((list) => {
      for (const m of list) if (m.target instanceof HTMLElement && m.target.matches('[data-plate]')) record(m.target);
    }).observe(layer, { subtree: true, attributes: true, attributeFilter: ['data-plate-side', 'data-plate-right', 'class', 'style', 'data-ship-id'] });
    for (const el of document.querySelectorAll<HTMLElement>('[data-plate]')) record(el); // el estado de partida
    setInterval(() => {
      const blocks = blocksNow();
      const myId = rt.myShipId();
      const plates = [];
      for (const el of document.querySelectorAll<HTMLElement>('[data-plate][data-ship-id]')) {
        if (el.style.display !== 'block') continue; // sin dibujar: fuera de la pantalla u oculta por el declutter
        const id = el.dataset.shipId!;
        const v = rt.views.get(id);
        if (!v) continue;
        plates.push({
          id, own: id === myId, alive: v.ship.state === 'alive',
          hud: el.classList.contains('is-hud'), compact: el.classList.contains('is-compact'),
          side: el.dataset.plateSide ?? '', right: el.dataset.plateRight ?? '',
          since: el.classList.contains('is-hud') ? (hidSince.get(id) ?? null) : null,
          ...geoOf(el, v)
        });
      }
      const visible = rt.plateRects().map((r) => ({ id: r.id, box: [r.x, r.y, r.w, r.h] }));
      w.__AC290.push({ t: performance.now(), passes: rt.platePasses(), W: innerWidth, H: innerHeight, blocks, plates, visible });
    }, readMs);
  }, [READ_MS, HIDDEN_CONFIRM_MS, PASS_WAIT_MS] as const);
}

// AC-76 (b): (b4) en cada frame, en la página, con el juicio de «O-343, el hueco 2…» §3 (e2e/plate-frames.ts, con su test de Jest). Un
// bucle de requestAnimationFrame pasa runtime.plateRects() (la caja dibujada y la de la capa de cada placa visible) a scanFrame(), que
// corre en la página tal cual, con su texto
async function framesInPage(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    const scanFrame = (${scanFrame.toString()});
    const scan = (${newScan.toString()})();
    window.__AC76 = scan;
    const rt = window.__SEA_BATTLE__.runtime();
    const tick = (now) => {
      scanFrame(scan, rt.plateRects(), now, rt.myShipId(), rt.focusId(), ${OUT_PX}, ${OUT_MS}, rt.platePasses());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
type GuardCount = { step: number; compact: number; hide: number; held: number };
const plateGuard = (page: Page) => page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { plateGuard(): GuardCount }).plateGuard());

// ---- Las premisas y (b1) a (b4), con los sitios de plate-swings.ts (ART-DIRECTION §11.6, «La regla») ----
const hullFree = (p: PlateRead, blocks: Box[]) => blocks.every((b) => !(p.hull[0] >= b[0] && p.hull[0] <= b[0] + b[2] && p.hull[1] >= b[1] && p.hull[1] <= b[1] + b[3]));
const hullOnScreen = (p: PlateRead, r: Reading) => p.hull[0] >= 0 && p.hull[0] <= r.W && p.hull[1] >= 0 && p.hull[1] <= r.H;
const at = (r: Reading) => `${(r.t / 1000).toFixed(1)} s`;

interface Verdict {
  readings: number;
  counted: number; // (b2): lecturas de placas ajenas vivas con el casco dentro de la pantalla y fuera de todo bloque
  hidden: number;
  countedAll: number; // al log: lo mismo sin la premisa de la pantalla
  hiddenAll: number;
  b1: string[];
  b1All: number; // al log: (b1) contado también con el casco fuera de la pantalla
  b1NoPass: string[]; // AC-295, al log: lecturas que serían (b1) sin que la capa haya tenido su pasada (ni 2 000 ms) desde que hay sitio (O-362)
  b1NoPassCount: number;
  hiddenOnce: number;
  hiddenDetail: string[];
  b3: string[];
  b3Checked: number;
  b3Entries: number;
  b4: string[];
  b4Overlaps: string[]; // el solape entre visibles en las lecturas: dato desde la 1.4.2 (lo juzga AC-76 (b), en cada frame)
  b4OverlapCount: number;
  sides: Record<string, number>;
}

function judge(readings: Reading[]): Verdict {
  const v: Verdict = { readings: readings.length, counted: 0, hidden: 0, countedAll: 0, hiddenAll: 0, b1: [], b1All: 0, b1NoPass: [], b1NoPassCount: 0, hiddenOnce: 0, hiddenDetail: [], b3: [], b3Checked: 0, b3Entries: 0, b4: [], b4Overlaps: [], b4OverlapCount: 0, sides: {} };
  let b1s = new Map<string, B1Step>(); // (b1) de cada placa en la lectura anterior
  readings.forEach((r, i) => {
    const before = i > 0 ? readings[i - 1] : null;
    b1s = new Map(r.plates.map((p) => [p.id, b1Step(b1s.get(p.id)?.room ?? null, p, r)]));
    const prev = new Map((before?.plates ?? []).map((p) => [p.id, p]));
    for (const p of r.plates) {
      if (p.own || !p.alive || !hullFree(p, r.blocks)) continue;
      const q = prev.get(p.id);
      const seen = hullOnScreen(p, r); // la premisa: un barco que se ve
      const hidden = p.hud && !!q?.hud;
      v.countedAll++;
      if (seen) v.counted++;
      if (p.hud && !hidden) v.hiddenOnce++;
      if (hidden) {
        v.hiddenAll++;
        const s = sites(p);
        const detail = `${p.id} a ${at(r)}: casco (${p.hull.map(Math.round).join(', ')})${seen ? '' : ' fuera de la pantalla'}, placa ${p.body[2].toFixed(0)} × ${p.body[3].toFixed(0)}, ${(Object.keys(s) as (keyof typeof s)[]).map((k) => `${k} ${minSep(s[k], r.blocks).toFixed(0)} px${inside(s[k], r.W, r.H) ? '' : ' (fuera)'}`).join(' · ')}`;
        // AC-295: oculta teniendo sitio en esta lectura y en la anterior, y con la pasada de la capa desde que hay sitio (o 2 000 ms)
        const { verdict: b1, room } = b1s.get(p.id)!;
        if (b1 === 'cuenta') v.b1All++;
        if (!seen) continue;
        v.hidden++;
        if (v.hiddenDetail.length < 12) v.hiddenDetail.push(detail);
        if (b1 === 'cuenta' && v.b1.length < 20) v.b1.push(detail); // (b1)
        if (b1 === 'sin pasada') {
          v.b1NoPassCount++;
          if (v.b1NoPass.length < 20) v.b1NoPass.push(`${detail} · con sitio desde hace ${(r.t - room!.t).toFixed(0)} ms, sin ninguna pasada`);
        }
        continue;
      }
      if (p.hud) continue;
      const flank = p.side === 'side-in' || p.side === 'side-out';
      const place = flank ? (p.right === '1' ? 'derecha' : 'izquierda') : p.side;
      v.sides[`${p.side}${flank ? ` (${place})` : ''}`] = (v.sides[`${p.side}${flank ? ` (${place})` : ''}`] ?? 0) + 1;
      // (b3): la placa está en la caja de su sitio y, en los costados, del lado que dice data-plate-right
      if (p.compact || p.side === 'below') continue;
      v.b3Checked++;
      if (!SIDES.includes(p.side as Side) || (flank && p.right !== '0' && p.right !== '1')) {
        if (v.b3.length < 20) v.b3.push(`${p.id} a ${at(r)}: sitio «${p.side}», lado «${p.right}»`);
        continue;
      }
      const s = sites(p);
      const site = p.side === 'above' ? s.arriba : p.right === '1' ? s.derecha : s.izquierda;
      const dx = p.body[0] - site[0];
      const dy = Math.min(...[0, -18, -36].map((k) => Math.abs(p.body[1] - (site[1] + k))));
      if ((Math.abs(dx) > 4 || dy > 4) && v.b3.length < 20) v.b3.push(`${p.id} a ${at(r)}, ${p.side} (${place}): la placa en (${p.body[0].toFixed(0)}, ${p.body[1].toFixed(0)}) y el sitio en (${site[0].toFixed(0)}, ${site[1].toFixed(0)}): dx ${dx.toFixed(1)}, dy ${dy.toFixed(1)}`);
      // (b3), la elección del lado: al entrar en un costado o cambiar de lado, side-in da al centro y side-out al otro, salvo si el
      // casco cruzó el centro de la pantalla desde la lectura anterior
      if (!flank || !q || (q.side === p.side && q.right === p.right)) continue;
      const crossed = q.hull[0] < before!.W / 2 !== p.hull[0] < r.W / 2;
      if (crossed) continue;
      v.b3Entries++;
      const want = (p.hull[0] < r.W / 2) === (p.side === 'side-in') ? '1' : '0';
      if (p.right !== want && v.b3.length < 20) v.b3.push(`${p.id} a ${at(r)}: entra en ${p.side} por la ${place} con el casco en x ${p.hull[0].toFixed(0)} (centro ${r.W / 2})`);
    }
    // (b4): todas las visibles, también la propia y las de cascos fuera de la pantalla
    for (const a of r.visible) {
      const s = minSep(a.box, r.blocks);
      if (s < 7 && v.b4.length < 20) v.b4.push(`${a.id} a ${at(r)}: a ${s.toFixed(1)} px de un bloque`);
    }
    for (let j = 0; j < r.visible.length; j++) {
      for (let k = j + 1; k < r.visible.length; k++) {
        const o = overlap(r.visible[j].box, r.visible[k].box);
        if (o <= 0) continue;
        v.b4OverlapCount++;
        if (v.b4Overlaps.length < 20) v.b4Overlaps.push(`${r.visible[j].id} y ${r.visible[k].id} a ${at(r)}: solape de ${o.toFixed(1)} px²`);
      }
    }
  });
  return v;
}

// (c) Una placa ajena visible, completa (sin is-compact ni el fundido de entrada) y en un costado: su caja, el centro del casco,
// el borde de abajo frente al casco y la separación al HUD, para la captura. Con `only`, solo esa placa (la relectura de O-342)
async function sidePlate(page: Page, only?: string) {
  return page.evaluate((only) => {
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as { views: Map<string, { ship: { x: number; z: number } }>; myShipId(): string | null; projectInto(x: number, y: number, z: number, o: { sx: number; sy: number }): void };
    const blocks = [...document.querySelectorAll<HTMLElement>('[data-hud-block]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    for (const el of document.querySelectorAll<HTMLElement>('[data-plate][data-ship-id]')) {
      const side = el.dataset.plateSide;
      if (only && el.dataset.shipId !== only) continue;
      if (el.style.display !== 'block' || (side !== 'side-in' && side !== 'side-out') || el.dataset.shipId === rt.myShipId()) continue;
      if (el.classList.contains('is-hud') || el.classList.contains('is-compact') || el.classList.contains('is-entering')) continue;
      const v = rt.views.get(el.dataset.shipId!);
      if (!v) continue;
      const hull = { sx: 0, sy: 0 };
      rt.projectInto(v.ship.x, 0, v.ship.z, hull);
      const b = el.querySelector('.wo-plate__body')!.getBoundingClientRect();
      const sep = Math.min(...blocks.map((k) => Math.max(k.left - b.right, b.left - k.right, k.top - b.bottom, b.top - k.bottom)));
      return { id: el.dataset.shipId!, side: `${side} (${el.dataset.plateRight === '1' ? 'derecha' : 'izquierda'})`, box: [b.left, b.top, b.width, b.height].map(Math.round), hull: [Math.round(hull.sx), Math.round(hull.sy)], bottomMinusHull: b.bottom - hull.sy, sep };
    }
    return null;
  }, only);
}

// (c) con la relectura de O-342: captura, vuelve a leer la misma placa y, si se movió > 4 px (o ya no está en un costado), descarta
// la captura y la repite, hasta 3 veces. Devuelve la placa de la captura que vale, o null si ninguna valió
async function sideShot(page: Page, file: string, first: NonNullable<Awaited<ReturnType<typeof sidePlate>>>, tag: string, stats: { discards: number }) {
  let shot = first;
  for (let attempt = 0; ; attempt++) {
    await page.screenshot({ path: file });
    if (SHOT_CHECK_MS > 0) await page.waitForTimeout(SHOT_CHECK_MS);
    const again = await sidePlate(page, shot.id);
    const moved = again ? Math.max(...again.box.map((v, k) => Math.abs(v - shot.box[k]))) : Infinity;
    if (moved <= SHOT_MOVED_PX) return shot;
    stats.discards++;
    console.log(`${tag}: captura descartada (intento ${attempt + 1} de ${SHOT_RETRIES + 1}): ${shot.id} ${again ? `se movió ${moved.toFixed(0)} px` : 'ya no está en un costado'} entre la lectura y la relectura`);
    const next = attempt < SHOT_RETRIES ? ((await sidePlate(page, shot.id)) ?? (await sidePlate(page))) : null;
    if (!next) {
      fs.rmSync(file, { force: true });
      console.log(`${tag}: sin captura válida tras ${attempt + 1} intentos; se prueba en la vuelta siguiente`);
      return null;
    }
    shot = next;
  }
}

async function directedMatch(browser: Browser, size: (typeof SIZES)[number]): Promise<{ readings: Reading[]; changes: StateChange[]; scan: FrameScan; guard: GuardCount }> {
  const server = await startOwnServer({});
  const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: size.mobile, hasTouch: size.mobile, deviceScaleFactor: size.mobile ? 2 : 1 });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3'));
    await enterGame(page, server.url);
    await closePwWelcome(page);
    await sampleInPage(page);
    const guard0 = await plateGuard(page);
    await framesInPage(page);
    fs.mkdirSync(SHOTS, { recursive: true });
    let shots = 0;
    const shotStats = { discards: 0 };
    const until = Date.now() + SECONDS * 1000;
    while (Date.now() < until) {
      const self = await me(page);
      if (self && self.state === 'alive') {
        const near = (await ships(page)).filter((s) => s.kind !== 'player' && s.state === 'alive').sort((a, b) => Math.hypot(a.x - self.x, a.z - self.z) - Math.hypot(b.x - self.x, b.z - self.z))[0];
        if (near) {
          // El desplazamiento de mundo que lleva el casco del NPC al punto: con la cámara centrada en el barco propio
          const off = await page.evaluate(([x, z, hx, hy]) => {
            const rt = window.__SEA_BATTLE__!.runtime() as unknown as { projectInto(x: number, y: number, z: number, o: { sx: number; sy: number }): void };
            const [o, px, pz] = [{ sx: 0, sy: 0 }, { sx: 0, sy: 0 }, { sx: 0, sy: 0 }];
            rt.projectInto(x, 0, z, o);
            rt.projectInto(x + 10, 0, z, px);
            rt.projectInto(x, 0, z + 10, pz);
            return { dx: ((hx - o.sx) / (px.sx - o.sx)) * 10, dz: ((hy - o.sy) / (pz.sy - o.sy)) * 10 };
          }, [self.x, self.z, size.point[0], size.point[1]] as const);
          await sailTo(page, near.x - off.dx, near.z - off.dz);
        } else await sailTo(page, 150, 150);
      }
      const first = shots < SHOTS_PER_SIZE ? await sidePlate(page) : null;
      if (first) {
        const file = path.join(SHOTS, `${size.name}-${shots + 1}.png`);
        const side = await sideShot(page, file, first, `AC-290 (c) ${size.name}`, shotStats);
        if (side) {
          shots++;
          console.log(`AC-290 (c) ${size.name}: ${file} · ${side.id} en ${side.side}, placa ${side.box.join(', ')}, casco (${side.hull.join(', ')}), borde de abajo − casco ${side.bottomMinusHull.toFixed(1)} px, a ${side.sep.toFixed(1)} px del HUD · releída a ≤ ${SHOT_MOVED_PX} px`);
        }
      }
      await page.waitForTimeout(1000);
    }
    // QA142-3: cuántas capturas válidas quedaron, también cuando son 0 (en la CI, con WebGL por software, puede pasar)
    console.log(`AC-290 (c) ${size.name}: ${shots} capturas válidas de ${SHOTS_PER_SIZE} (${shotStats.discards} descartes)`);
    const guard1 = await plateGuard(page);
    const guard = { step: guard1.step - guard0.step, compact: guard1.compact - guard0.compact, hide: guard1.hide - guard0.hide, held: guard1.held - guard0.held };
    return {
      ...(await page.evaluate(() => {
        const w = window as unknown as { __AC290: Reading[]; __AC290_CHANGES: StateChange[]; __AC76: FrameScan };
        return { readings: w.__AC290, changes: w.__AC290_CHANGES, scan: w.__AC76 };
      })),
      guard
    };
  } finally {
    await ctx.close();
    await server.kill();
  }
}

test.describe('AC-290 (b): la partida dirigida, con la placa junto al HUD', () => {
  // Cada tamaño en su propio test, para que la CI los reparta entre sus trozos
  test.describe.configure({ mode: 'parallel' });
  for (const size of SIZES) {
    test(`${size.name}: ninguna placa oculta teniendo sitio, ≤ ${size.b2} % ocultas, cada una en su sitio y su lado, sin cruces ni solapes${size.mobile ? ' @mobile' : ''}`, async ({ browser }) => {
      test.setTimeout(TIMEOUT_MS);
      const { readings, changes, scan, guard } = await directedMatch(browser, size);
      fs.writeFileSync(test.info().outputPath('lecturas.json'), JSON.stringify(readings));
      fs.writeFileSync(test.info().outputPath('cambios.json'), JSON.stringify(changes));
      const v = judge(readings);
      // O-353 (QA154-2): con la placa compacta en el cambio, la caja completa de la última lectura sin compactar, la de la capa
      const a = alarm(changes.map((c) => toChange(c, c.compact ? fullBodyBefore(readings, c) : null)));
      const bad = a.swings.filter((x) => x.legit === false);
      const unjudged = a.swings.filter((x) => x.legit === null);
      const pct = (100 * v.hidden) / Math.max(1, v.counted);
      const pctAll = (100 * v.hiddenAll) / Math.max(1, v.countedAll);
      const tag = `AC-290 (b) ${size.name}`;
      console.log(
        `${tag}: ${SECONDS} s, ${v.readings} lecturas · (b2) ${v.hidden} de ${v.counted} (${pct.toFixed(2)} %, cota ${size.b2} %) · sin la premisa ${v.hiddenAll} de ${v.countedAll} (${pctAll.toFixed(2)} %) · ` +
          `ocultas en una sola lectura ${v.hiddenOnce} · (b1) ${v.b1.length}, con el casco fuera de la pantalla ${v.b1All}, sin pasada (no cuentan, AC-295) ${v.b1NoPassCount} · (b3) ${v.b3.length} de ${v.b3Checked} (${v.b3Entries} entradas en un costado) · (b4) a < 7 px ${v.b4.length} · solapes en las lecturas (dato) ${v.b4OverlapCount} · ` +
          `sitios ${JSON.stringify(v.sides)} · ${a.changes} cambios de estado (sin ${a.shortHides} ocultaciones de < 200 ms), máx. ${a.maxIn10s.n} en 10 s (${a.maxIn10s.id || '—'}) · ` +
          `vaivenes ${a.swings.length}: ${a.swings.length - bad.length - unjudged.length} legítimos, ${bad.length} no legítimos y ${unjudged.length} sin distancias · cambios sin justificar ${a.unjustified.length} · ` +
          `(ii) estados visibles ${a.visible.n}, de < 0,5 s ${a.visible.short}`
      );
      // Cada cambio de estado, con su hora, el casco y las distancias de las 4 cajas en su momento
      for (const [id, list] of a.timelines) if (list.length > 1) for (const e of list) console.log(`${tag} · ${id} · ${describeEntry(e)}`);
      for (const line of [...v.hiddenDetail.map((l) => `oculta ${l}`), ...v.b1.map((l) => `b1 ${l}`), ...v.b1NoPass.map((l) => `b1 sin pasada (no cuenta, AC-295) ${l}`), ...v.b3.map((l) => `b3 ${l}`), ...v.b4.map((l) => `b4 ${l}`), ...v.b4Overlaps.map((l) => `b4, solape en la lectura (dato; lo juzga AC-76 (b) en cada frame) ${l}`), ...a.visible.shortList.map((l) => `(ii) visible < 0,5 s: ${l}`)]) console.log(`${tag} · ${line}`);
      // La alarma: un vaivén legítimo es un dato para QA; uno no legítimo es un defecto de O-321; uno sin distancias vuelve a producto
      for (const x of a.swings) {
        const kind = x.legit ? 'legítimo' : x.legit === false ? 'NO LEGÍTIMO (defecto de O-321)' : 'SIN DISTANCIAS (vuelve a producto con el log)';
        console.log(`${tag} · VAIVÉN ${kind}: ${x.id} vuelve a ${x.state} a ${(x.t / 1000).toFixed(2)} s, ${(x.gapMs / 1000).toFixed(2)} s después de dejarlo · sale: ${describeEntry(x.leave)} · vuelve: ${describeEntry(x.back)}`);
      }
      // AC-295: las ocultaciones de ≥ 200 ms, con qué muestra se juzgan y cuándo llegó la 1.ª pasada de la capa. Al detalle, las que el
      // juicio de antes (la muestra de los 150 ms) habría dado por no justificadas y las que se juzgan en el límite: dicen si los
      // sucesos de la regla 3 son el caso de ship-13 (QA-152 §2)
      const hides = changes.filter((c, k) => c.state === 'oculta' && !changes.slice(k + 1).some((x) => x.id === c.id && x.t - c.t < 200));
      const byKind = (k: string | undefined) => hides.filter((c) => hiddenSample(c)?.kind === k).length;
      const msBad = (c: StateChange) => {
        const s150 = c.samples?.find((x) => x.kind === '150 ms');
        return s150 ? unjustified('abajo', 'oculta', distances(s150.geo, s150.screen)) : null;
      };
      // O-353: las que no tienen muestra se reparten entre las que deshizo la 1.ª pasada (juzgadas con la regla 1 al ocultarse) y las demás
      const undone = hides.filter((c) => !hiddenSample(c) && c.firstPassMs !== undefined).length;
      console.log(`${tag} · AC-295, ocultaciones de ≥ 200 ms ${hides.length}: se juzgan tras la pasada ${byKind('pasada')}, en el límite (${PASS_WAIT_MS} ms) ${byKind('límite')}, las deshizo la 1.ª pasada (la salida se juzga al ocultarse, O-353) ${undone} y sin juzgar (dejaron de dibujarse antes de la pasada) ${byKind(undefined) - undone} · con el juicio en ms habrían sido no justificadas ${hides.filter(msBad).length}`);
      // O-353 (QA154-2): los cambios con la placa compacta, juzgados con la caja completa de la última lectura sin compactar, o sin juzgar
      const compact = changes.filter((c) => c.compact && c.state !== 'fuera');
      const noFull = compact.filter((c) => !fullBodyBefore(readings, c));
      console.log(`${tag} · O-353, cambios con la placa compacta ${compact.length}: con la caja completa ${compact.length - noFull.length}, sin juzgar (sin una lectura completa antes) ${noFull.length}`);
      for (const c of noFull.slice(0, 10)) console.log(`${tag} · compacta sin juzgar (O-353): ${c.id} a ${(c.t / 1000).toFixed(2)} s, a ${c.state}`);
      for (const c of hides.filter((x) => msBad(x) || hiddenSample(x)?.kind === 'límite').slice(0, 30)) {
        const next = changes.find((x) => x.id === c.id && x.t > c.t);
        console.log(`${tag} · oculta (AC-295): ${c.id} a ${(c.t / 1000).toFixed(2)} s, ${next ? `${((next.t - c.t) / 1000).toFixed(2)} s, hasta ${next.state}` : 'hasta el final'} · 1.ª pasada ${c.firstPassMs === undefined ? '—' : `a ${c.firstPassMs.toFixed(0)} ms`} · se juzga con ${hiddenSample(c)?.kind ?? 'ninguna muestra (no se juzga)'}${msBad(c) ? ` · con el juicio en ms (150 ms) habría sido NO JUSTIFICADA: ${msBad(c)}` : ''}`);
      }
      // O-342 (QA141-1): cada cambio sin justificar, forme o no un vaivén, con sus distancias; es un defecto de O-321
      for (const u of a.unjustified) console.log(`${tag} · CAMBIO SIN JUSTIFICAR (defecto de O-321): ${u.id} · ${describeEntry(u.entry)}`);
      // AC-76 (b): (b4) en cada frame, con los actos de la guarda y el ritmo de frames
      const min = scan.ms / 60_000;
      const perMin = (n: number) => (min > 0 ? (n / min).toFixed(1) : '—');
      // Los tramos fuera de la caja de la capa, cerrados y abiertos: el más largo, los de > 120 ms y los que tuvieron la firma de O-346
      const runs = [...scan.runs, ...Object.values(scan.open)];
      const longest = runs.reduce<OutRun | null>((m, x) => (!m || x.ms > m.ms ? x : m), null);
      // O-349: las pasadas que cruza el tramo mientras está fuera, y las que hay hasta el frame que lo cierra
      const descRun = (x: OutRun) => `${x.id} desde ${(x.start / 1000).toFixed(2)} s, ${x.ms.toFixed(0)} ms, hasta ${x.px.toFixed(1)} px fuera, ${x.o346} frames con la firma, ${x.passes} pasadas fuera y ${x.end < 0 ? 'sin cerrar' : `${x.end} hasta cerrarse`}`;
      console.log(
        `AC-76 (b) ${size.name}: ${scan.frames} frames medidos en ${(scan.ms / 1000).toFixed(0)} s, intervalo mediana ${quantile(scan.dts, 0.5).toFixed(1)} ms y p95 ${quantile(scan.dts, 0.95).toFixed(1)} ms · ` +
          `frames solapados (cuentan) ${scan.overlapFrames} · con la propia y el objetivo montadas (O-345) ${scan.pairFrames} · con la firma de O-346 ${scan.o346Frames} · ` +
          `tramos fuera de la caja de la capa ${scan.runCount + Object.keys(scan.open).length}, el más largo ${longest ? descRun(longest) : '—'}, de > ${OUT_MS} ms ${runs.filter((x) => x.ms > OUT_MS).length} · ` +
          `guarda: paso ${guard.step} (${perMin(guard.step)}/min), compacta ${guard.compact} (${perMin(guard.compact)}/min), oculta ${guard.hide} (${perMin(guard.hide)}/min), propia u objetivo sin paso ${guard.held} frames`
      );
      fs.writeFileSync(test.info().outputPath('frames-ac76.json'), JSON.stringify({ ...scan, guard }));
      for (const line of scan.overlaps) console.log(`${tag} · b4 por frame: ${line}`);
      for (const line of scan.pair) console.log(`${tag} · la propia y el objetivo montadas (dato, O-345): ${line}`);
      for (const line of scan.o346) console.log(`${tag} · con la firma de O-346 (dato): ${line}`);
      for (const x of runs.filter((y) => y.o346 > 0)) console.log(`${tag} · tramo de O-346: ${descRun(x)}`);
      // Hallazgo para QA (§6): una placa que pasa > 120 ms seguidos fuera de su caja, se solape o no
      for (const x of runs.filter((y) => y.ms > OUT_MS)) console.log(`${tag} · FUERA DE SU CAJA > ${OUT_MS} ms (hallazgo para QA): ${descRun(x)}`);
      expect(v.counted, `${size.name}: la partida dirigida tiene que dejar placas ajenas junto al HUD`).toBeGreaterThan(0);
      expect.soft(v.b1, `${size.name}: (b1) placas ocultas por el HUD teniendo sitio`).toEqual([]);
      expect.soft(pct, `${size.name}: (b2) ocultas por el HUD, en % de las lecturas`).toBeLessThanOrEqual(size.b2);
      expect.soft(v.b3, `${size.name}: (b3) placas fuera de la caja de su sitio o de su lado`).toEqual([]);
      expect.soft(v.b4, `${size.name}: (b4) placas a < 7 px de un bloque`).toEqual([]);
      expect.soft(scan.frames, `${size.name}: AC-76 (b), frames medidos`).toBeGreaterThan(0);
      expect.soft(scan.overlaps, `${size.name}: AC-76 (b), (b4) en cada frame: ${scan.overlapFrames} frames con 2 placas visibles solapadas`).toEqual([]);
      expect.soft(bad.map((x) => `${x.id} vuelve a ${x.state} a ${(x.t / 1000).toFixed(2)} s: ${x.leave.why ?? x.back.why}`), `${size.name}: la alarma, vaivenes con un cambio sin justificar (defecto de O-321)`).toEqual([]);
      expect.soft(a.unjustified.map((u) => `${u.id} a ${(u.entry.t / 1000).toFixed(2)} s, a ${u.entry.state}: ${u.entry.why}`), `${size.name}: cambios sin justificar en la línea de tiempo, formen o no un vaivén (O-342, defecto de O-321)`).toEqual([]);
    });
  }
});
