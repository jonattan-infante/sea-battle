/** @jest-environment jsdom */
// O-343 y AC-76 (1.4.2; ART-DIRECTION §11.7, D151; BACKLOG, «O-343 con D151…», §2 (a)): 2 placas visibles no se solapan en
// ningún frame, tampoco entre 2 pasadas del declutter. La pasada de 10 Hz deja ≥ 2 px entre placas (§11.2), pero position() mueve
// cada placa con su casco en cada frame: sin la guarda de D151, 2 placas que se acercan gastan el hueco antes de la pasada
// siguiente (QA142-2).
//
// Los 3 primeros casos son el unitario de dev-hud (qa-artifacts/o343 del clon principal, sobre la 1.4.1), con la geometría de
// QA-142 §5 (corrida 2, lecturas.json, 1440×900). E3 a E6 son las escenas de docs/game/art/D151-modelo.py (SCENES), con sus
// mismos parámetros, y las variantes de fase de E3 y E4 (phases()). Frame a frame a 60 fps; la 1.ª pasada cae en t = 0.
//
// Las cajas se miden como en el e2e: del transform escrito y del ancho real de la placa, con decimales, como
// getBoundingClientRect(). La capa ve offsetWidth, que lo redondea (aquí, 0,4 px menos): un solape que solo existe por ese
// redondeo también cuenta (ART-DIRECTION §11.7, «Cuándo actúa»). El alto es entero (filas de 16 y 12 px, world-overlays.css).
//
// (1) 0 frames con área > 0 entre placas visibles; la pareja de la propia y la del objetivo es la excepción, y va aparte
// (2) la placa de más prioridad está, en cada frame, donde estaría sin la guarda (la misma escena con la guarda anulada)
// (3) entre 2 pasadas, el estado de cada placa solo avanza: 0, ±18, ±36, compacta, oculta
// (4) en el 2.º caso, en el frame de los 550 ms, la placa de ship-5 ya está en el paso siguiente (la tira 1 de la lámina D151)
// (5) en el control quieto, la guarda no actúa
// (6) si la del objetivo toca a la propia sin un paso libre, sigue visible y completa
// (7) O-346 (BACKLOG, «O-343, el hueco 2…», §3), E3 sin el frame previo: la Cañonera se coloca en T0 con la caja estimada de
//     createPlate (78 px); hay solape solo antes de la 2.ª pasada, y en cada frame con solape las cajas de la capa no se solapan
// O-347 y AC-292 (BACKLOG, «O-343 antes de medir…», §2): la placa que sync() reutiliza del pool no se dibuja hasta su 1.ª pasada, y
// así nunca enseña el nombre, la relación ni la barra del barco anterior. Antes (desde e9fe80a), sync() no reiniciaba su onScreen y
// position() la dibujaba hasta la pasada con el estado y el contenido del barco anterior, y fuera del orden de la guarda.
//
// El test compila y corre también con el código de la 1.4.1, que no tiene guarda: es su control (rojo por (1)). Los mutantes de
// la letra los aplica `node scripts/mutants/plate-guard.mjs`, que dice qué aserción cae con cada uno.
import { CAMERA, LABEL, projectOrtho } from '../art';
import { RenderShip } from '../game-client';
import { choosePlateSide, LabelLayer, LabelTarget, OverlayHost, PlatePlace, ScreenPoint } from '../overlays';

type Box = [number, number, number, number]; // x, y, w, h

const W = 1440;
const H = 900;
const FRAME_MS = 1000 / 60;
const T0 = 1000; // el reloj del primer frame: lastTick empieza en 0, así que la 1.ª pasada cae en t = 0
const PLATE_H = 35;
const WIDTH_FRAC = 0.4; // lo que offsetWidth le quita al ancho real
const COMPACT: [number, number] = [LABEL.barW + 4, LABEL.barH + 4]; // la compacta de escritorio: la barra con su borde
const BAR: Box = [418, 808, 604, 76]; // la barra de acciones de 1440×900 (data-hud-block), de QA-142
const SIN = Math.sin(CAMERA.elevation);
const PPM_N1 = 6.2; // 1440×900, N1, 1,0× (D151-modelo.py)
const RAD = Math.PI / 180;

// ---- Los barcos y las escenas (D151-modelo.py: Ship, target_dev y SCENES) ----
interface Spec {
  id: string;
  kind: RenderShip['kind'];
  at: (now: number) => [number, number, number]; // x y z en m, y rumbo en rad
  length: number;
  beam: number;
  pickX: number;
  pickZ: number;
  labelY: number;
  w: number; // offsetWidth del cuerpo, entero
  hp?: number; // de 100 (por defecto, 100)
}

interface Scene {
  ships: Spec[];
  first?: string[]; // los barcos del primer sync (por defecto, todos)
  syncs?: { t: number; ids: string[] }[]; // sync() con esos barcos en el primer frame con t ≥ el instante
  ppm?: (now: number) => number; // con ppm, la cámara de §6.1 mirando al origen; sin ella, la vista cenital de 1 px por metro
  blocks?: Box[];
  ms: number;
  top: string; // la placa de más prioridad, para (2)
  me?: string;
  focus?: string;
  view?: [number, number]; // la ventana (por defecto, 1440×900)
  mobile?: boolean;
}

// target() de dev-hud (target_dev del modelo): rumbo 0, eslora 2 · (abajo − 1,5), manga 10, pickX = costado − 1,5, pickZ 5, labelY 20
function devShip(id: string, x0: number, z0: number, vx: number, vy: number, belowPx: number, sidePx: number, kind: RenderShip['kind'] = 'merchant'): Spec {
  return { id, kind, at: (now) => [x0 + (vx * (now - T0)) / 1000, z0 + (vy * (now - T0)) / 1000, 0], length: 2 * (belowPx - LABEL.anchorM), beam: 10, pickX: sidePx - LABEL.anchorM, pickZ: 5, labelY: 20, w: 80 };
}

// La Cañonera pirata (L 28, B 10, sb_pick 5,5 × 13, socket_label 16, placa de 119 px) y el Mercante (22, 7,6, 4,9 × 11, 17,5, 80 px)
const gunboat = (at: Spec['at']): Spec => ({ id: 'canonera', kind: 'pirate', at, length: 28, beam: 10, pickX: 5.5, pickZ: 13, labelY: 16, w: 119 });
const merchant = (id: string, at: Spec['at']): Spec => ({ id, kind: 'merchant', at, length: 22, beam: 7.6, pickX: 4.9, pickZ: 11, labelY: 17.5, w: 80 });
const easeOut = (k: number) => 1 - (1 - k) * (1 - k);

// E3: la Cañonera gira por el través a 50 °/s con un Mercante quieto debajo, a 1,0× N1. `kink`: el instante (ms) de ψ = 90°; `gap`:
// los px entre las 2 placas en ψ = 90°
function e3(kink = 722, gap = 3): Scene {
  return {
    ships: [
      gunboat((now) => [0, -20, (90 + (50 * (now - T0 - kink)) / 1000) * RAD]),
      merchant('mercante', () => [13, -20 + 5 + LABEL.anchorM + (35 + gap) / (SIN * PPM_N1) - 7.6 / 2 - LABEL.anchorM, 90 * RAD])
    ],
    ppm: () => PPM_N1,
    ms: 1400,
    top: 'canonera'
  };
}

// E4: zoom de 1,0× a 1,5× en 180 ms con easeOut, con 2 mercantes quietos y una placa 6 px encima de la otra. `start`: el instante
// (ms) en que empieza el zoom
function e4(start = 110): Scene {
  return {
    ships: [merchant('mercante-a', () => [0, -35, 90 * RAD]), merchant('mercante-b', () => [5, -35 + (35 + 6) / (SIN * PPM_N1), 90 * RAD])],
    ppm: (now) => PPM_N1 / (1 + 0.5 * easeOut(Math.min(1, Math.max(0, (now - T0 - start) / 180)))),
    ms: 600,
    top: 'mercante-a'
  };
}

// E5 y E6: una placa pasa junto a otra en horizontal, a la misma altura: a 133 px/s (la Goleta a 15 m/s, 0,7×) y a 266 px/s (2 barcos
// a 15 m/s en sentidos opuestos, 0,7×; el peor caso de D39). El milímetro de más evita las coordenadas enteras: con ellas, una placa
// quieta nunca escribe su transform (position() solo lo escribe si cambia la posición redondeada) y el test no la vería
const pass = (v: number, ms: number): Scene => ({ ships: [devShip('quieto', 720.001, 400.001, 0, 0, 58, 45, 'pirate'), devShip('rapido', 900.001, 400.001, -v, 0, 58, 45)], ms, top: 'quieto' });

const SHIP_6 = devShip('ship-6', 919.4, 682.3, 0, 0, 56, 65.7);
// Coordenadas con decimales, como en partida: position() solo escribe el transform si cambia la posición redondeada
const SCENES: Record<string, Scene> = {
  // 1.er caso: QA-142 §5, corrida 2. La placa de ship-5, en su costado izquierdo (side-in), baja con su casco hacia la de ship-6
  E2: { ships: [SHIP_6, devShip('ship-5', 992.3, 713.2, 32, 78, 58, 45)], blocks: [BAR], ms: 900, top: 'ship-6' },
  // 2.º caso: el mismo mecanismo sin D147: la placa de abajo de ship-5 sube hacia la de ship-6, lejos del HUD, a 78 px/s
  E1: { ships: [SHIP_6, devShip('ship-5', 950.3, 740.2, 0, -78, 58, 45)], ms: 900, top: 'ship-6' },
  // 3.er caso, el control: ship-5 quieto, su placa de abajo a 25 px de la de ship-6
  C: { ships: [SHIP_6, devShip('ship-5', 950.3, 740.2, 0, 0, 58, 45)], ms: 600, top: 'ship-6' },
  E3: e3(),
  E4: e4(),
  E5: pass(133, 2700),
  E6: pass(266, 1350),
  // (6): la propia baja a 78 px/s hasta montarse en la del objetivo, que no tiene paso libre: sus pasos hacia abajo quedan a < 8 px
  // de un bloque del HUD (a 605 px; la placa del objetivo, en 558-593)
  P6: {
    ships: [devShip('propia', 690.3, 442.2, 0, 78, 58, 45, 'player'), devShip('objetivo', 700.3, 500.2, 0, 0, 58, 45)],
    blocks: [[500, 605, 400, 50]],
    ms: 500,
    top: 'propia',
    me: 'propia',
    focus: 'objetivo'
  },
  // El pool (1): la placa de un barco que se fue antes de una pasada la reutiliza otro después de ella, montada en la de «a». Sin
  // O-347 se dibujaba con el modo y el onScreen del anterior, fuera del orden de la pasada
  POOL1: {
    ships: [devShip('a', 700.3, 400.2, 0, 0, 58, 45), devShip('x', 300.3, 200.2, 0, 0, 58, 45, 'pirate'), devShip('n', 720.3, 410.2, 0, 0, 58, 45)],
    first: ['a', 'x'],
    syncs: [{ t: 120, ids: ['a'] }, { t: 250, ids: ['a', 'n'] }],
    ms: 400,
    top: 'a'
  },
  // El pool (2): se va y llega otro entre las mismas 2 pasadas. Sin O-347, la placa seguía en el orden, en el puesto del pirata que
  // se fue, por delante de «a»
  POOL2: {
    ships: [devShip('a', 700.3, 400.2, 0, 0, 58, 45), devShip('x', 300.3, 200.2, 0, 0, 58, 45, 'pirate'), devShip('n', 720.3, 410.2, 0, 0, 58, 45)],
    first: ['a', 'x'],
    syncs: [{ t: 120, ids: ['a'] }, { t: 150, ids: ['a', 'n'] }],
    ms: 400,
    top: 'a'
  },
  // AC-292 (a): el caso de dev, con sitio libre. «x», pirata al 25 % de vida, se va antes de una pasada, y su placa la reutiliza «n»,
  // mercante al 100 %, lejos de «a»: 300 ms desde el sync()
  O347: {
    ships: [devShip('a', 700.3, 400.2, 0, 0, 58, 45), { ...devShip('x', 300.3, 200.2, 0, 0, 58, 45, 'pirate'), hp: 25 }, devShip('n', 900.3, 600.2, 0, 0, 58, 45)],
    first: ['a', 'x'],
    syncs: [{ t: 120, ids: ['a'] }, { t: 250, ids: ['a', 'n'] }],
    ms: 550,
    top: 'a'
  }
};

// ---- La capa, frame a frame ----
interface PlateState {
  mode: string;
  dy: number;
}
interface Frame {
  t: number;
  pass: boolean; // corrió la pasada de 10 Hz en este frame
  boxes: Map<string, Box>; // las placas dibujadas (sin ocultar por el HUD), medidas con decimales
  layer: Map<string, Box>; // las mismas, con la caja con la que decide la capa (visibleRects().layer)
  compact: Set<string>;
  state: Map<string, PlateState>;
  content: Map<string, string>; // las placas con display: block (también bajo el HUD): «nombre · relación · barra»
  hud: Set<string>; // AC-294: las placas con display: block ocultas por el HUD (is-hud)
  place: Map<string, string>; // AC-294: el sitio de las placas con display: block, con el lado en los costados
}
interface Run {
  frames: Frame[];
  overlaps: string[]; // (1)
  pair: number; // frames con la propia y la del objetivo montadas (la excepción, como dato)
  sides: Map<string, Set<string>>;
  guard: Record<string, number> | null; // runtime.plateGuard() (null en la 1.4.1)
  passes: { counter: number | null; declutter: number }; // O-349: platePasses() (null sin el contador) y las llamadas a declutter()
}

type Internals = {
  byId: Map<string, PlateState>;
  plateGuard?: () => Record<string, number>;
  platePasses?: () => number;
};
type Proto = { guard?: () => void; declutter: (now: number) => void };

const nameOf = (id: string) => `Barco ${id}`;
const area = (a: Box, b: Box) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const rank = (s: PlateState) => (s.mode === 'hidden' ? 4 : s.mode === 'compact' ? 3 : Math.abs(s.dy) / 18);
const fmt = (b: Box) => `(${b.map((v) => v.toFixed(1)).join(', ')})`;

let widths = new Map<string, number>();

beforeAll(() => {
  // jsdom no maqueta: el cuerpo de cada placa mide su ancho entero (offsetWidth redondea) y 35 de alto
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('wo-plate__body') ? (widths.get((this.parentElement as HTMLElement).dataset.shipId ?? '') ?? 80) : 0;
    }
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.classList.contains('wo-plate__body') ? PLATE_H : 0; } });
});

// `warm`: el frame previo que deja las placas medidas antes de T0, como el modelo; sin él, (7)
function run(scene: Scene, guard = true, warm = true): Run {
  document.body.innerHTML = '';
  const box = document.createElement('div');
  document.body.appendChild(box);
  for (const b of scene.blocks ?? []) {
    const el = document.createElement('div');
    el.dataset.hudBlock = '';
    el.getBoundingClientRect = () => ({ left: b[0], top: b[1], width: b[2], height: b[3], right: b[0] + b[2], bottom: b[1] + b[3], x: b[0], y: b[1], toJSON: () => null }) as DOMRect;
    document.body.appendChild(el);
  }
  widths = new Map(scene.ships.map((s) => [s.id, s.w]));
  let clock = T0;
  const [vw, vh] = scene.view ?? [W, H];
  const project = (x: number, y: number, z: number, out: ScreenPoint) => {
    if (scene.ppm) projectOrtho(x, y, z, 0, 0, 0, vw, vh, scene.ppm(clock), SIN, Math.cos(CAMERA.elevation), out);
    else {
      out.sx = x;
      out.sy = z;
    }
  };
  const host = {
    viewW: vw,
    viewH: vh,
    mobile: scene.mobile ?? false,
    reducedMotion: false,
    projectInto: project,
    myShipId: () => scene.me ?? null,
    focusId: () => scene.focus ?? null,
    serverTime: () => 0,
    reload: () => ({ visible: false, progress: 0, ready: false, flash: false }),
    ownAmmo: () => ({ ammo: 'normal', stock: 0 }),
    numberJitter: () => 0
  } as unknown as OverlayHost;

  const ships = new Map<string, RenderShip>();
  const targets = new Map<string, LabelTarget>();
  for (const s of scene.ships) {
    const ship = { id: s.id, kind: s.kind, classId: 'sloop', name: nameOf(s.id), ownerId: null, x: 0, z: 0, heading: 0, speed: 0, hp: s.hp ?? 100, maxHp: 100, state: 'alive', targetId: null, repairing: false, protectedUntil: 0, underFireUntil: 0, sinkingSince: 0, level: null, family: null, powers: null } as unknown as RenderShip;
    ships.set(s.id, ship);
    targets.set(s.id, { ship, length: s.length, beam: s.beam, pickX: s.pickX, pickZ: s.pickZ, labelY: s.labelY });
  }
  const move = (now: number) => {
    for (const s of scene.ships) {
      const ship = ships.get(s.id)!;
      [ship.x, ship.z, ship.heading] = s.at(now);
    }
  };

  // La guarda anulada para (2), y las pasadas contadas para (3). En la 1.4.1 no hay guarda: esa corrida es la normal
  const proto = LabelLayer.prototype as unknown as Proto;
  const spies: jest.SpyInstance[] = [];
  if (!guard && typeof proto.guard === 'function') spies.push(jest.spyOn(proto as Required<Proto>, 'guard').mockImplementation(() => undefined));
  const passes = jest.spyOn(proto, 'declutter');
  spies.push(passes);
  try {
    move(T0);
    const layer = new LabelLayer(box, host);
    const inner = layer as unknown as Internals;
    layer.sync((scene.first ?? scene.ships.map((s) => s.id)).map((id) => targets.get(id)!));
    // Un frame previo, 100 ms antes y con los barcos ya en su sitio de T0, para que la pasada de T0 coloque las placas con su ancho
    // medido, como el modelo. Sin dibujar, la capa no puede medirlas y usa el ancho estimado de createPlate (78 px) hasta su 1.ª
    // pasada a la vista: la placa de 119 px de la Cañonera se colocaría como si midiera 78
    if (warm) layer.frame(T0 - 100);
    const syncs = [...(scene.syncs ?? [])];
    const out: Run = { frames: [], overlaps: [], pair: 0, sides: new Map(), guard: null, passes: { counter: null, declutter: 0 } };
    for (let t = 0; t <= scene.ms; t += FRAME_MS) {
      const now = T0 + t;
      while (syncs.length && t >= syncs[0].t) layer.sync(syncs.shift()!.ids.map((id) => targets.get(id)!));
      move(now);
      clock = now;
      const before = passes.mock.calls.length;
      layer.frame(now);
      const frame: Frame = { t, pass: passes.mock.calls.length > before, boxes: new Map(), layer: new Map(), compact: new Set(), state: new Map(), content: new Map(), hud: new Set(), place: new Map() };
      // La caja de la capa (O-346); en la 1.4.1, visibleRects() no la da
      for (const r of layer.visibleRects() as { id: string; layer?: { x: number; y: number; w: number; h: number } }[]) if (r.layer) frame.layer.set(r.id, [r.layer.x, r.layer.y, r.layer.w, r.layer.h]);
      for (const el of box.querySelectorAll<HTMLElement>('[data-plate][data-ship-id]')) {
        if (el.style.display !== 'block') continue;
        frame.content.set(el.dataset.shipId!, `${el.querySelector('.wo-plate__name')!.textContent} · ${el.dataset.relation} · ${el.querySelector<HTMLElement>('.wo-plate__fill')!.style.width}`);
        frame.place.set(el.dataset.shipId!, `${el.dataset.plateSide ?? 'below'}${el.dataset.plateRight === '0' ? ' (izquierda)' : el.dataset.plateRight === '1' ? ' (derecha)' : ''}`);
        if (el.classList.contains('is-hud')) {
          frame.hud.add(el.dataset.shipId!);
          continue;
        }
        const m = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(el.style.transform);
        if (!m) continue;
        const id = el.dataset.shipId!;
        const compact = el.classList.contains('is-compact');
        const w = compact ? COMPACT[0] : widths.get(id)! + WIDTH_FRAC;
        frame.boxes.set(id, [Number(m[1]) - w / 2, Number(m[2]), w, compact ? COMPACT[1] : PLATE_H]);
        if (compact) frame.compact.add(id);
        const side = `${el.dataset.plateSide ?? 'below'}${el.dataset.plateRight === '0' ? ' (izquierda)' : el.dataset.plateRight === '1' ? ' (derecha)' : ''}`;
        out.sides.set(id, (out.sides.get(id) ?? new Set()).add(side));
      }
      for (const [id, s] of inner.byId) frame.state.set(id, { mode: s.mode, dy: s.dy });
      const drawn = [...frame.boxes];
      for (let i = 0; i < drawn.length; i++) {
        for (let j = i + 1; j < drawn.length; j++) {
          const a = area(drawn[i][1], drawn[j][1]);
          if (a <= 0) continue;
          const ids = [drawn[i][0], drawn[j][0]];
          if (scene.me && scene.focus && ids.includes(scene.me) && ids.includes(scene.focus)) out.pair++;
          else out.overlaps.push(`${t.toFixed(0)} ms: ${ids[0]} ${fmt(drawn[i][1])} y ${ids[1]} ${fmt(drawn[j][1])}, ${a.toFixed(1)} px²`);
        }
      }
      out.frames.push(frame);
    }
    out.guard = inner.plateGuard?.() ?? null;
    out.passes = { counter: inner.platePasses?.() ?? null, declutter: passes.mock.calls.length };
    layer.dispose();
    return out;
  } finally {
    for (const s of spies) s.mockRestore();
  }
}

// (2): los frames en que la placa de más prioridad no está donde estaría sin la guarda
function topMoved(scene: Scene, r: Run): string[] {
  const bare = run(scene, false);
  const out: string[] = [];
  r.frames.forEach((f, i) => {
    const a = f.boxes.get(scene.top);
    const b = bare.frames[i].boxes.get(scene.top);
    if ((a ? fmt(a) : 'sin dibujar') !== (b ? fmt(b) : 'sin dibujar')) out.push(`${f.t.toFixed(0)} ms: ${a ? fmt(a) : 'sin dibujar'} y sin la guarda ${b ? fmt(b) : 'sin dibujar'}`);
  });
  return out;
}

// (3): entre 2 pasadas, el estado de cada placa no vuelve atrás (0 < 18 < 36 < compacta < oculta)
function backwards(r: Run): string[] {
  const out: string[] = [];
  for (let i = 1; i < r.frames.length; i++) {
    const f = r.frames[i];
    if (f.pass) continue;
    for (const [id, s] of f.state) {
      const p = r.frames[i - 1].state.get(id);
      if (p && rank(s) < rank(p)) out.push(`${f.t.toFixed(0)} ms: ${id} de ${p.mode} ${p.dy} a ${s.mode} ${s.dy}`);
    }
  }
  return out;
}

const acts = (r: Run) => (r.guard ? Object.values(r.guard).reduce((a, b) => a + b, 0) : 0);

// Las parejas de un frame con área > 0 en las cajas dibujadas, con el área de sus cajas de la capa
function pairsOf(f: Frame): { ids: [string, string]; drawn: number; layer: number }[] {
  const out: { ids: [string, string]; drawn: number; layer: number }[] = [];
  const ids = [...f.boxes.keys()];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const drawn = area(f.boxes.get(ids[i])!, f.boxes.get(ids[j])!);
      const la = f.layer.get(ids[i]);
      const lb = f.layer.get(ids[j]);
      if (drawn > 0) out.push({ ids: [ids[i], ids[j]], drawn, layer: la && lb ? area(la, lb) : NaN });
    }
  }
  return out;
}

describe('O-343 y AC-76 (D151): 2 placas visibles no se solapan en ningún frame', () => {
  test('1.er caso (QA-142 §5, E2): la placa de costado de ship-5 baja hacia la de ship-6', () => {
    const r = run(SCENES.E2);
    // La premisa: ship-5 entra en su costado izquierdo y se ve, y las 2 se dibujan a la vez
    expect([...(r.sides.get('ship-5') ?? [])]).toEqual(['side-in (izquierda)']);
    expect(r.frames.filter((f) => f.boxes.has('ship-5') && f.boxes.has('ship-6')).length).toBeGreaterThan(30);
    expect(r.overlaps).toEqual([]);
    expect(topMoved(SCENES.E2, r)).toEqual([]);
    expect(backwards(r)).toEqual([]);
  });

  test('2.º caso (E1): la placa de abajo de ship-5 sube hacia la de ship-6 a 78 px/s, y a los 550 ms ya ha bajado un paso', () => {
    const r = run(SCENES.E1);
    expect([...(r.sides.get('ship-5') ?? [])]).toEqual(['below']);
    expect(r.frames.filter((f) => f.boxes.has('ship-5') && f.boxes.has('ship-6')).length).toBeGreaterThan(20);
    expect(r.overlaps).toEqual([]);
    expect(topMoved(SCENES.E1, r)).toEqual([]);
    expect(backwards(r)).toEqual([]);
    // (4) La tira 1 de la lámina D151: en el frame de los 550 ms (hueco de 0 px sin la guarda), ship-5 ya está en el paso siguiente
    // al que le dio la pasada anterior
    const i = r.frames.findIndex((f) => Math.abs(f.t - 550) < 1);
    let k = i;
    while (!r.frames[k].pass) k--;
    const atPass = r.frames[k].state.get('ship-5')!;
    expect({ t: Math.round(r.frames[k].t), ...atPass }).toEqual({ t: 500, mode: 'full', dy: 18 });
    expect(r.frames[i].state.get('ship-5')).toEqual({ mode: 'full', dy: 36 });
  });

  test('3.er caso, el control (C): con ship-5 quieto a 25 px de ship-6, la guarda no actúa', () => {
    const r = run(SCENES.C);
    expect([...(r.sides.get('ship-5') ?? [])]).toEqual(['below']);
    expect(r.frames.filter((f) => f.boxes.has('ship-5') && f.boxes.has('ship-6')).length).toBeGreaterThan(30);
    expect(r.overlaps).toEqual([]);
    // (5)
    expect(r.guard).toEqual({ step: 0, compact: 0, hide: 0, held: 0 });
  });

  // E3 a E6 de D151-modelo.py, con (1), (2) y (3), y la guarda actuando (sin ella, la escena no mide nada)
  test.each(['E3', 'E4', 'E5', 'E6'])('%s (D151-modelo.py)', (name) => {
    const scene = SCENES[name];
    const r = run(scene);
    expect(r.overlaps).toEqual([]);
    expect(topMoved(scene, r)).toEqual([]);
    expect(backwards(r)).toEqual([]);
    expect(acts(r)).toBeGreaterThan(0);
  });

  // Las variantes de fase de phases(): el pico de e_z de 0 a 95 ms tras la pasada de los 717 ms y el hueco de 2,5 a 6 px (100); el
  // zoom de 0 a 95 ms tras la pasada de los 100 ms (20)
  test('E3 en 100 variantes y E4 en 20, con (1) y (3)', () => {
    const overlaps: string[] = [];
    const back: string[] = [];
    const add = (tag: string, r: Run) => {
      overlaps.push(...r.overlaps.map((l) => `${tag} ${l}`));
      back.push(...backwards(r).map((l) => `${tag} ${l}`));
    };
    for (let o = 0; o < 100; o += 5) {
      for (const g of [2.5, 3, 4, 5, 6]) add(`E3 (+${o} ms, ${g} px)`, run(e3(717 + o, g)));
      add(`E4 (+${o} ms)`, run(e4(100 + o)));
    }
    expect(overlaps).toEqual([]);
    expect(back).toEqual([]);
  });

  test('(6): la del objetivo que toca a la propia sin un paso libre sigue visible y completa', () => {
    const r = run(SCENES.P6);
    const lost = r.frames.filter((f) => !f.boxes.has('objetivo') || f.compact.has('objetivo')).map((f) => `${f.t.toFixed(0)} ms: ${f.boxes.has('objetivo') ? 'compacta' : 'sin dibujar'}`);
    expect(lost).toEqual([]);
    // La premisa: las 2 se montan (la excepción, que va aparte de (1)) y la guarda lo ve
    expect(r.pair).toBeGreaterThan(0);
    expect(r.guard?.held ?? 0).toBeGreaterThan(0);
    expect(r.overlaps).toEqual([]);
    expect(topMoved(SCENES.P6, r)).toEqual([]);
  });

  // (7) no lleva mutante: describe un defecto que se queda (O-346, P3, 1.5), y su mutante será el del arreglo
  test('(7) O-346, E3 sin el frame previo: solape solo antes de la 2.ª pasada, con las cajas de la capa sin solaparse', () => {
    const r = run(SCENES.E3, true, false);
    const second = r.frames.findIndex((f, i) => i > 0 && f.pass);
    expect(Math.round(r.frames[second].t)).toBe(100);
    // La premisa: en T0 la capa decide con la caja estimada de createPlate, 64 + 2 · 6 + 2 = 78 px, y no con los 119 de la placa
    expect(r.frames[0].layer.get('canonera')?.[2]).toBe(LABEL.barW + 2 * LABEL.padX + 2);
    const before = r.frames.slice(0, second).map((f) => ({ t: Math.round(f.t), pairs: pairsOf(f) })).filter((f) => f.pairs.length);
    const after = r.frames.slice(second).map((f) => ({ t: Math.round(f.t), pairs: pairsOf(f) })).filter((f) => f.pairs.length);
    // O-350 (QA149-2): las cifras de (7) al log, como dato (BACKLOG, «QA-148 y QA-149…», §4): los frames con área > 0 antes de la
    // 2.ª pasada, de cuándo a cuándo, y su área mínima y máxima; y los de después
    const areas = before.flatMap((f) => f.pairs.map((p) => p.drawn));
    console.log(
      `(7) O-346, E3 sin el frame previo: ${before.length} frames con área > 0 antes de la 2.ª pasada (${Math.round(r.frames[second].t)} ms)` +
        (before.length ? `, de ${before[0].t} a ${before[before.length - 1].t} ms, con área de ${Math.min(...areas).toFixed(1)} a ${Math.max(...areas).toFixed(1)} px²` : '') +
        ` · ${after.length} desde la 2.ª pasada`
    );
    expect(before.length).toBeGreaterThan(0);
    // En cada frame con solape, las cajas de la capa no se solapan: la capa no lo ve
    expect(before.filter((f) => f.pairs.some((p) => p.layer > 0))).toEqual([]);
    // Desde la 2.ª pasada, 0 frames con área > 0, y la caja de la Cañonera ya mide 119 px
    expect(after).toEqual([]);
    expect(r.frames[second].layer.get('canonera')?.[2]).toBe(119);
  });

  // El 1.er frame desde un instante, y la 1.ª pasada desde él
  const firstFrom = (r: Run, t: number) => {
    const i = r.frames.findIndex((f) => f.t >= t);
    return { i, pass: r.frames.findIndex((f, k) => k > i && f.pass) };
  };

  test.each(['POOL1', 'POOL2'])('el pool (%s), O-347: la placa reutilizada no se dibuja hasta su 1.ª pasada, y entonces no se monta', (name) => {
    const scene = SCENES[name];
    const r = run(scene);
    const { i, pass } = firstFrom(r, scene.syncs![1].t);
    // La premisa: «n» llega entre 2 pasadas, y su placa es la de «x» (la reutiliza)
    expect(r.frames[i].pass).toBe(false);
    expect(r.frames.slice(i, pass).filter((f) => f.boxes.has('n')).map((f) => Math.round(f.t))).toEqual([]);
    expect(r.frames[pass].boxes.has('n')).toBe(true);
    expect(r.overlaps).toEqual([]);
    expect(topMoved(scene, r)).toEqual([]);
    expect(backwards(r)).toEqual([]);
  });

  test('AC-292 (a): la placa reutilizada no enseña el nombre, la relación ni la barra del barco anterior, y se dibuja en su 1.ª pasada', () => {
    const scene = SCENES.O347;
    const r = run(scene);
    const want = (id: string) => {
      const s = scene.ships.find((x) => x.id === id)!;
      return `${nameOf(id)} · ${id === scene.me ? 'self' : s.kind} · ${Math.round((LABEL.barW * (s.hp ?? 100)) / 100)}px`;
    };
    const { i, pass } = firstFrom(r, scene.syncs![1].t);
    // (1) 0 frames con una placa dibujada con el contenido de otro barco
    const wrong = r.frames.flatMap((f) => [...f.content].filter(([id, c]) => c !== want(id)).map(([id, c]) => `${Math.round(f.t)} ms: ${id} con «${c}»`));
    expect(wrong).toEqual([]);
    // (2) en el frame de su 1.ª pasada, dibujada y con lo de su barco
    expect(r.frames[pass].content.get('n')).toBe('Barco n · merchant · 64px');
    // La premisa, después de (1) y (2) para que cada mutante caiga por la suya: «n» reutiliza la placa de «x», que se veía, y llega
    // entre 2 pasadas
    expect(r.frames[i].pass).toBe(false);
    expect(r.frames.find((f) => f.t >= 100 && f.t < 120)?.content.get('x')).toBe('Barco x · pirate · 16px');
  });
});

// ---- O-349 (BACKLOG, «O-333 tras QA-153…», §3): el contador de pasadas que lee el e2e ----
describe('O-349: el contador de pasadas de la capa', () => {
  test('sube 1 en cada pasada de declutter(), y solo en ellas', () => {
    const r = run(SCENES.E2);
    // La premisa: varias pasadas, y frames sin pasada entre ellas
    expect(r.passes.declutter).toBeGreaterThan(5);
    expect(r.frames.filter((f) => !f.pass).length).toBeGreaterThan(r.passes.declutter);
    expect(r.passes.counter).toBe(r.passes.declutter);
  });
});

// ---- AC-294 (O-348; BACKLOG, «O-333 tras QA-153…», §2; ART-DIRECTION §11.6 (d)) ----
// F2 de QA-148 §3.1, que es el suceso instrumentado de O-348 (qa-artifacts/release-1-4/o348/LEEME.md §3), en 390×844 con la vista
// cenital de 1 px por metro: el aviso [117, 156, 156, 36] y ship-2 con su placa de 68 × 35. Abajo empieza 25,4 px por debajo del centro
// del casco y los costados, a 30,5 px a cada lado: con el casco en (97, 179), abajo queda a 12,4 px del aviso y se dibuja en
// [63, 204, 68, 35], el costado izquierdo sale de la ventana (x −1,5), el derecho cae sobre el aviso y arriba queda a 2,4 px. Ninguno
// vale: es el caso (d), «se queda abajo y oculta».
const AVISO: Box = [117, 156, 156, 36];
const AVISO_BOTTOM = AVISO[1] + AVISO[3];
const F2_BELOW = 25.4;
const F2_SIDE = 30.5;
const F2_W = 68;
const f2Ship = (at: Spec['at']): Spec => ({ ...devShip('ship-2', 0, 0, 0, 0, F2_BELOW, F2_SIDE), at, w: F2_W });
const lerp = (a: number, b: number, k: number) => a + (b - a) * Math.min(1, Math.max(0, k));
// 1) De (110, 172) a (98,6; 178,3) en 500 ms: la placa entra en el costado izquierdo (abajo, a 5,4 px) y se queda, porque cabe (x ≥ 0,1).
// 2) Quieto hasta los 550 ms. 3) Desde los 550 ms, en (97, 179): la pasada siguiente es el caso (d). 4) De los 1 000 a los 1 300 ms
// baja hasta y 186, y abajo pasa de 12,4 a 19,4 px del aviso
const F2: Scene = {
  ships: [f2Ship((now) => {
    const t = now - T0;
    if (t < 550) return [lerp(110, 98.6, t / 500), lerp(172, 178.3, t / 500), 0];
    return [97, lerp(179, 186, (t - 1000) / 300), 0];
  })],
  blocks: [AVISO],
  view: [390, 844],
  mobile: true,
  ms: 1500,
  top: 'ship-2'
};

// Lo que decide choosePlateSide con el casco en (x, z), en esta geometría: los 4 sitios con dy 0, como chooseSide(). `w`: el ancho de
// la placa con el que decide la capa (antes de dibujarla por 1.ª vez, el estimado de createPlate: 52 + 2 · 6 + 2 = 66 px en móvil)
const F2_W_ESTIMATED = LABEL.barWMobile + 2 * LABEL.padX + 2;
function f2Choice(x: number, z: number, cur: PlatePlace, w = F2_W): string {
  const h = PLATE_H;
  const inIsRight = x < 390 / 2;
  const right = [x + F2_SIDE, z - h, w, h];
  const left = [x - F2_SIDE - w, z - h, w, h];
  const boxes = [x - w / 2, z + F2_BELOW, w, h, ...(inIsRight ? right : left), ...(inIsRight ? left : right), x - w / 2, z - F2_BELOW - h, w, h];
  return choosePlateSide(boxes, cur, false, inIsRight, AVISO, 390, 844, { side: 'below', right: true });
}

const shown = (f: Frame, id: string) => (f.boxes.has(id) ? `a la vista en ${fmt(f.boxes.get(id)!)}` : f.hud.has(id) ? 'oculta (is-hud)' : 'sin dibujar');

describe('AC-294 (O-348): el caso (d) de §11.6 con la placa a la vista en otro sitio', () => {
  test('(1) F2: la placa del costado que sale de la ventana queda abajo y oculta en esa misma pasada, y vuelve a ≥ 16 px', () => {
    const r = run(F2);
    const i = r.frames.findIndex((f) => f.place.get('ship-2') === 'below');
    // La premisa: hasta ese frame, a la vista en el costado izquierdo; el cambio es de una pasada, con el casco en (97, 179), y es el
    // caso (d)
    expect(i).toBeGreaterThan(10);
    expect(r.frames.slice(0, i).filter((f) => f.place.get('ship-2') !== 'side-out (izquierda)' || !f.boxes.has('ship-2')).map((f) => `${Math.round(f.t)} ms: ${shown(f, 'ship-2')}`)).toEqual([]);
    expect(r.frames[i].pass).toBe(true);
    const [x, z] = F2.ships[0].at(T0 + r.frames[i].t);
    expect([x, z]).toEqual([97, 179]);
    expect(f2Choice(x, z, { side: 'side-out', right: false })).toBe('hidden');
    expect(z + F2_BELOW - AVISO_BOTTOM).toBeCloseTo(12.4, 6);
    // AC-294: en esa misma pasada, abajo y oculta. Sin el arreglo se queda a la vista en abajo, en [63, 204, 68, 35] (con el ancho real
    // de la placa, 68,4), a 12 px del aviso
    expect(`${Math.round(r.frames[i].t)} ms: ${shown(r.frames[i], 'ship-2')}`).toBe(`${Math.round(r.frames[i].t)} ms: oculta (is-hud)`);
    // Sigue abajo y oculta hasta que abajo, dibujada, queda a ≥ 16 px del aviso (§11.4), y entonces vuelve a verse en abajo
    const back = r.frames.findIndex((f, k) => k > i && f.boxes.has('ship-2'));
    expect(back).toBeGreaterThan(i);
    expect(r.frames.slice(i, back).filter((f) => !f.hud.has('ship-2') || f.place.get('ship-2') !== 'below').map((f) => `${Math.round(f.t)} ms: ${shown(f, 'ship-2')}`)).toEqual([]);
    expect(r.frames[back].place.get('ship-2')).toBe('below');
    expect(r.frames[back].boxes.get('ship-2')![1] - AVISO_BOTTOM).toBeGreaterThanOrEqual(16);
    const zBefore = F2.ships[0].at(T0 + r.frames[back - 1].t)[1];
    expect(Math.round(zBefore + F2_BELOW) - AVISO_BOTTOM).toBeLessThan(16);
  });

  // Desde arriba: el casco centrado en 390×844, con los costados a 130 px (fuera de la ventana por los 2 lados) y una barra que empieza en
  // y 130,4. Con el casco en y 70, abajo se monta en la barra y la placa entra arriba; al subir hasta y 58, arriba sale por el borde de
  // la ventana (que position() no mira: solo los bloques) y abajo queda a 9,6-12 px de la barra: el caso (d) con la placa a la vista
  test('(3) desde arriba: la placa que sale por el borde de la ventana queda abajo y oculta en esa misma pasada', () => {
    const bar: Box = [0, 130.4, 390, 40];
    const at: Spec['at'] = (now) => {
      const t = now - T0;
      return [195, t < 1000 ? lerp(70, 58, t / 400) : lerp(58, 50, (t - 1000) / 300), 0];
    };
    const scene: Scene = { ships: [{ ...devShip('ship-a', 0, 0, 0, 0, F2_BELOW, 130), at, w: F2_W }], blocks: [bar], view: [390, 844], mobile: true, ms: 1500, top: 'ship-a' };
    const r = run(scene);
    const i = r.frames.findIndex((f) => f.place.get('ship-a') === 'below');
    // La premisa: hasta ese frame, a la vista arriba; el cambio, en una pasada, con arriba fuera de la ventana y abajo a 8-16 px
    expect(i).toBeGreaterThan(10);
    expect(r.frames.slice(0, i).filter((f) => f.place.get('ship-a') !== 'above' || !f.boxes.has('ship-a')).map((f) => `${Math.round(f.t)} ms: ${shown(f, 'ship-a')}`)).toEqual([]);
    expect(r.frames[i].pass).toBe(true);
    const z = at(T0 + r.frames[i].t)[1];
    expect(z - F2_BELOW - PLATE_H).toBeLessThan(0);
    expect(bar[1] - (z + F2_BELOW + PLATE_H)).toBeGreaterThanOrEqual(8);
    expect(bar[1] - (z + F2_BELOW + PLATE_H)).toBeLessThan(16);
    // AC-294: abajo y oculta en esa misma pasada; vuelve a verse en abajo cuando queda a ≥ 16 px de la barra
    expect(`${Math.round(r.frames[i].t)} ms: ${shown(r.frames[i], 'ship-a')}`).toBe(`${Math.round(r.frames[i].t)} ms: oculta (is-hud)`);
    const back = r.frames.findIndex((f, k) => k > i && f.boxes.has('ship-a'));
    expect(back).toBeGreaterThan(i);
    expect(r.frames.slice(i, back).filter((f) => !f.hud.has('ship-a') || f.place.get('ship-a') !== 'below').map((f) => `${Math.round(f.t)} ms: ${shown(f, 'ship-a')}`)).toEqual([]);
    const box = r.frames[back].boxes.get('ship-a')!;
    expect(r.frames[back].place.get('ship-a')).toBe('below');
    expect(bar[1] - (box[1] + box[3])).toBeGreaterThanOrEqual(16);
  });

  // La variante estrecha (LEEME §7): desde abajo, (d) ya implica abajo a < 8 px, y position() la oculta. Con la caja de la capa a
  // 7,5-7,9 px, el redondeo la dibuja a 8,0 y se queda a la vista, como hoy (el ±1 px del arnés y de AD-32). El casco, en x 95: así el
  // costado izquierdo no cabe en la ventana ni con el ancho estimado de la 1.ª pasada, y la placa no sale nunca de abajo
  test.each([7.5, 7.7, 7.9])('(2) desde abajo no cambia nada: con su caja a %s px del aviso en la capa, sigue a la vista en abajo, a 8 px', (g) => {
    const z = AVISO_BOTTOM + g - F2_BELOW;
    const scene: Scene = { ships: [f2Ship(() => [95, z, 0])], blocks: [AVISO], view: [390, 844], mobile: true, ms: 600, top: 'ship-2' };
    // La premisa: en cada pasada, el caso (d) desde abajo, con el ancho medido y con el estimado
    expect([f2Choice(95, z, { side: 'below', right: true }), f2Choice(95, z, { side: 'below', right: true }, F2_W_ESTIMATED)]).toEqual(['hidden', 'hidden']);
    const r = run(scene);
    expect(r.frames.filter((f) => f.pass).length).toBeGreaterThan(4);
    expect(r.frames.filter((f) => f.place.get('ship-2') !== 'below' || !f.boxes.has('ship-2')).map((f) => `${Math.round(f.t)} ms: ${f.place.get('ship-2')}, ${shown(f, 'ship-2')}`)).toEqual([]);
    expect(new Set(r.frames.map((f) => f.boxes.get('ship-2')![1] - AVISO_BOTTOM))).toEqual(new Set([8]));
  });
});
