// AC-290 (a) (BACKLOG, «O-321, O-332 y O-329 con los diseños de game-ux», §1; ART-DIRECTION §11.6, D147): la elección del
// sitio de la placa, sin navegador. Las 4 cajas salen de plateAnchor, la función que usa position() en cada frame, con la
// proyección de la cámara del juego (projectOrtho, la de runtime.projectInto). Las entradas son las de
// scripts/ux/placas/geometria.py, copiadas a fixtures/plate-sides-geometria.json, y las cifras con las que se compara (3) se
// leen de placas-medidas.json, sin copiarlas.
//
// Los niveles: N1, N2 y N3 son los del cañón (R = 65, 70 y 80 m, frameRangeM), y el zoom es f ∈ {0,7, 1, 1,5} (ppm = ppm₀ / f,
// ART-DIRECTION §6.2). El modelo de ux mide N1 y N3 con f = 1; (1), (2) y (4) corren además en las otras 7 combinaciones,
// con la misma rejilla
import fs from 'node:fs';
import path from 'node:path';
import { CANNON_LEVELS } from '../../game/constants';
import { CAMERA, computePpm0, frameRangeM, LABEL, projectOrtho, ZOOM } from '../art';
import { getShipModel, SHIP_RECIPES } from '../models/ship-geometry';
import { choosePlateSide, PLATE_SIDES, plateAnchor, PlateBox, PlateGeometry, PlatePlace, PlateSide, PlateSideChoice, ScreenPoint } from '../overlays';

type Box4 = [number, number, number, number];
interface FixtureShip { classId: string; L: number; B: number; mast: number; pick: [number, number, number] }
interface FixtureSize { W: number; H: number; ppm: Record<'N1' | 'N3', number>; dirigida: [number, number]; blocks: Record<string, Box4>; plates: { name: string; w: number; h: number; ships: string[] }[] }
interface Fixture { step: number; headingsDeg: number[]; ships: Record<string, FixtureShip>; sizes: Record<string, FixtureSize> }
interface Medida { lecturas: number; ocultas_D147_pct_entrando_16px: number; ocultas_D147_pct_quedandose_8px: number }

const ROOT = path.resolve(__dirname, '../../..');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/plate-sides-geometria.json'), 'utf8')) as Fixture;
const MEDIDAS = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/ux/placas/placas-medidas.json'), 'utf8')) as { tamanos: Record<string, Record<string, Medida>> };
const LAMINA = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/ux/placas/lamina-medidas.json'), 'utf8')) as {
  marcos: Record<string, { barco: string; rumbo_grados: number; ppm: number; centro_casco_css: [number, number]; placa_css: Box4; sitio: string; cajas_css: Record<string, Box4> }>;
};

const SIN = Math.sin(CAMERA.elevation);
const COS = Math.cos(CAMERA.elevation);
const SIDE_OF_MODEL: Record<string, PlateSide> = { abajo: 'below', 'costado-centro': 'side-in', 'costado-fuera': 'side-out', arriba: 'above' };
// El orden de §11.6, escrito aquí a propósito y no leído de PLATE_SIDES: un mutante que cambie el orden del juego cae
const ORDER: readonly PlateSide[] = ['below', 'side-in', 'side-out', 'above'];

// ---- El escenario: la cámara del juego mirando al origen, y el barco colocado para que su casco caiga en (hx, hy) ----
class Scene {
  readonly geometry: PlateGeometry = { ship: { x: 0, z: 0, heading: 0 }, length: 0, beam: 0, pickX: 0, pickZ: 0, labelY: 0 };
  readonly project = (x: number, y: number, z: number, out: ScreenPoint) => projectOrtho(x, y, z, 0, 0, 0, this.W, this.H, this.ppm, SIN, COS, out);
  readonly boxes = new Float64Array(16);
  private readonly pt: ScreenPoint = { sx: 0, sy: 0 };
  ppm = 1;
  inIsRight = true; // el costado de dentro, a la derecha: el casco en la mitad izquierda (§11.6, regla del test)
  constructor(readonly W: number, readonly H: number) {}

  setShip(s: FixtureShip, headingDeg: number): void {
    const g = this.geometry;
    g.length = s.L;
    g.beam = s.B;
    g.pickX = s.pick[0];
    g.pickZ = s.pick[2];
    g.labelY = s.mast + 1.5; // socket_label: el palo más alto + 1,5 m (lo comprueba el test de los barcos)
    g.ship.heading = (headingDeg * Math.PI) / 180;
  }

  // Las cajas (x, y, w, h) de los 4 sitios en el orden de PLATE_SIDES, con el casco proyectado en (hx, hy): side-in en el lado
  // que da al centro de la pantalla y side-out en el otro, como las pide choosePlateSide
  place(hx: number, hy: number, box: PlateBox): Float64Array {
    const g = this.geometry;
    g.ship.x = (hx - this.W / 2) / this.ppm;
    g.ship.z = (hy - this.H / 2) / (this.ppm * SIN);
    this.inIsRight = hx < this.W / 2;
    for (let i = 0; i < PLATE_SIDES.length; i++) {
      const side = PLATE_SIDES[i];
      plateAnchor(g, side, box, this.project, this.W, this.pt, side === 'side-out' ? !this.inIsRight : this.inIsRight);
      this.boxes[i * 4] = this.pt.sx - box.w / 2 - box.lead;
      this.boxes[i * 4 + 1] = this.pt.sy;
      this.boxes[i * 4 + 2] = box.w + box.lead + box.trail;
      this.boxes[i * 4 + 3] = box.h;
    }
    return this.boxes;
  }
}

const sideIndex = (side: PlateSide) => PLATE_SIDES.indexOf(side);

// La elección del juego, con el sitio y el lado de ahora; devuelve el sitio (o 'hidden') y el lado que escribe
const CUR: PlatePlace = { side: 'below', right: true };
const OUT: PlatePlace = { side: 'below', right: true };
function choose(b: ArrayLike<number>, side: PlateSide, right: boolean, hidden: boolean, inIsRight: boolean, blocks: readonly number[], W: number, H: number) {
  CUR.side = side;
  CUR.right = right;
  const choice = choosePlateSide(b, CUR, hidden, inIsRight, blocks, W, H, OUT);
  return { choice, right: OUT.right };
}
// El lado de un sitio al entrar en él: side-in, el que da al centro; side-out, el otro
const entryRight = (side: PlateSide, inIsRight: boolean) => (side === 'side-out' ? !inIsRight : inIsRight);

// ---- El oráculo: la regla de §11.6 escrita en el test ----
// ¿La caja, ampliada `m` px por cada lado, se cruza con algún bloque?
function near(b: ArrayLike<number>, i: number, m: number, blocks: readonly number[]): boolean {
  const x = b[i * 4], y = b[i * 4 + 1], w = b[i * 4 + 2], h = b[i * 4 + 3];
  for (let k = 0; k < blocks.length; k += 4) {
    if (x - m < blocks[k] + blocks[k + 2] && x + w + m > blocks[k] && y - m < blocks[k + 1] + blocks[k + 3] && y + h + m > blocks[k + 1]) return true;
  }
  return false;
}
function inside(b: ArrayLike<number>, i: number, W: number, H: number): boolean {
  return b[i * 4] >= 0 && b[i * 4 + 1] >= 0 && b[i * 4] + b[i * 4 + 2] <= W && b[i * 4 + 1] + b[i * 4 + 3] <= H;
}
function fits(b: ArrayLike<number>, side: PlateSide, m: number, blocks: readonly number[], W: number, H: number): boolean {
  const i = sideIndex(side);
  return !near(b, i, m, blocks) && (side === 'below' || inside(b, i, W, H));
}
// La placa que tiene que entrar (oculta, o su sitio quedó a < 8 px): el primero de los 4, en orden, a ≥ 16 px
function firstFit(b: ArrayLike<number>, blocks: readonly number[], W: number, H: number): PlateSideChoice {
  for (const side of ORDER) if (fits(b, side, LABEL.hudShowPx, blocks, W, H)) return side;
  return 'hidden';
}
// El centro del casco, fuera de todo bloque (cerrado): la condición de AC-290 y de geometria.py (sep_point > 0)
function hullFree(hx: number, hy: number, blocks: readonly number[]): boolean {
  for (let k = 0; k < blocks.length; k += 4) {
    if (hx >= blocks[k] && hx <= blocks[k] + blocks[k + 2] && hy >= blocks[k + 1] && hy <= blocks[k + 1] + blocks[k + 3]) return false;
  }
  return true;
}

// ---- Los niveles ----
interface Level { name: string; R: number; f: number; ppm: number }
function levels(W: number, H: number): Level[] {
  const out: Level[] = [];
  CANNON_LEVELS.forEach((c, i) => {
    const R = frameRangeM(c.range);
    for (const f of ZOOM.levels) out.push({ name: `N${i + 1} · f ${f}`, R, f, ppm: computePpm0(W, H, R) / f });
  });
  return out;
}

// ---- El barrido: (1) y (2) en cada posición válida, y las cifras de (3) ----
interface Sweep { tot: number; hid16: number; hid8: number; mismatches: string[] }
function sweep(sizeName: string, level: Level, plate: FixtureSize['plates'][number], step: number): Sweep {
  const size = FIXTURE.sizes[sizeName];
  const { W, H } = size;
  const blocks = Object.values(size.blocks).flat();
  const scene = new Scene(W, H);
  scene.ppm = level.ppm;
  const box: PlateBox = { w: plate.w, h: plate.h, lead: 0, trail: 0 };
  const out: Sweep = { tot: 0, hid16: 0, hid8: 0, mismatches: [] };
  let k = 0;
  for (const shipName of plate.ships) {
    for (const deg of FIXTURE.headingsDeg) {
      scene.setShip(FIXTURE.ships[shipName], deg);
      for (let hy = 0; hy <= H; hy += step) {
        for (let hx = 0; hx <= W; hx += step) {
          if (!hullFree(hx, hy, blocks)) continue;
          const b = scene.place(hx, hy, box);
          // En pantalla con la placa de abajo (§11.2; geometria.py, «onscreen»)
          const belowY = b[sideIndex('below') * 4 + 1];
          if (!(hx > -plate.w && hx < W + plate.w && belowY > -plate.h && belowY < H + 8)) continue;
          out.tot++;
          // (1) y (2): la que tiene que entrar, desde cualquiera de los 4 sitios, toma el primero a ≥ 16 px o se oculta
          const current = ORDER[k++ % 4];
          const inR = scene.inIsRight;
          const got = choose(b, current, entryRight(current, inR), true, inR, blocks, W, H);
          const want = firstFit(b, blocks, W, H);
          // En un costado, además, el lado que da al centro (side-in) o el otro (side-out)
          const rightOk = (want !== 'side-in' && want !== 'side-out') || got.right === entryRight(want, inR);
          if ((got.choice !== want || !rightOk) && out.mismatches.length < 5) out.mismatches.push(`${shipName} ${deg}° casco (${hx}, ${hy}) desde ${current}: ${got.choice} (derecha ${got.right}), y la regla da ${want}`);
          // (3): la de abajo a la vista que queda a < 8 px tiene que moverse
          if (!near(b, sideIndex('below'), LABEL.hudHidePx, blocks)) continue;
          // Al entrar (16 px): desde abajo, sin otro sitio, se queda oculta
          if (choose(b, 'below', true, false, inR, blocks, W, H).choice === 'hidden') out.hid16++;
          // Al quedarse (8 px): oculta en el mejor caso, si ni ya colocada en ninguno de los 4 sitios se queda
          let none = true;
          for (const s of ORDER) if (choose(b, s, entryRight(s, inR), false, inR, blocks, W, H).choice !== 'hidden') none = false;
          if (none) out.hid8++;
        }
      }
    }
  }
  return out;
}

const pct = (n: number, tot: number) => (100 * n) / tot;

describe('AC-290 (a): los barcos y la cámara del fixture son los del juego', () => {
  test('cada barco del fixture es el de SHIP_RECIPES, con sb_pick y socket_label de su modelo', () => {
    for (const [name, s] of Object.entries(FIXTURE.ships)) {
      const r = SHIP_RECIPES[s.classId];
      expect({ name, L: r.L, B: r.B, mast: r.mastHeight, pick: r.pick }).toEqual({ name, L: s.L, B: s.B, mast: s.mast, pick: s.pick });
      const model = getShipModel(s.classId);
      expect([model.extras.sb_pick[0], model.extras.sb_pick[2], model.sockets.label.y]).toEqual([s.pick[0], s.pick[2], s.mast + 1.5]);
    }
  });

  test('la ppm de N1 y N3 con f = 1 es la del modelo (±0,01 px/m)', () => {
    for (const [name, size] of Object.entries(FIXTURE.sizes)) {
      const lv = levels(size.W, size.H);
      const n1 = lv.find((l) => l.name === 'N1 · f 1')!.ppm;
      const n3 = lv.find((l) => l.name === 'N3 · f 1')!.ppm;
      console.log(`AC-290 (a) ${name}: ppm N1 ${n1.toFixed(3)} (modelo ${size.ppm.N1}) · N3 ${n3.toFixed(3)} (modelo ${size.ppm.N3})`);
      expect(Math.abs(n1 - size.ppm.N1)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(n3 - size.ppm.N3)).toBeLessThanOrEqual(0.01);
    }
  });
});

describe('AC-290 (a): las cajas de plateAnchor son las de las láminas de D147', () => {
  // lamina-medidas.json: el barco, el rumbo, la ppm y el centro del casco de cada lámina, y la caja de cada sitio (x0, y0, x1, y1)
  for (const [sizeName, m] of Object.entries(LAMINA.marcos)) {
    test(`${sizeName}: ${m.barco} a ${m.rumbo_grados}°, con el casco en (${m.centro_casco_css.join(', ')})`, () => {
      const size = FIXTURE.sizes[sizeName];
      const scene = new Scene(size.W, size.H);
      scene.ppm = m.ppm;
      scene.setShip(FIXTURE.ships[m.barco], m.rumbo_grados);
      const [x0, y0, x1, y1] = m.cajas_css.abajo;
      const b = scene.place(m.centro_casco_css[0], m.centro_casco_css[1], { w: x1 - x0, h: y1 - y0, lead: 0, trail: 0 });
      for (const [modelSide, want] of Object.entries(m.cajas_css)) {
        const i = sideIndex(SIDE_OF_MODEL[modelSide]);
        const got = [b[i * 4], b[i * 4 + 1], b[i * 4] + b[i * 4 + 2], b[i * 4 + 1] + b[i * 4 + 3]];
        got.forEach((v, j) => expect({ side: modelSide, j, v: Math.round(v * 10) / 10 }).toEqual({ side: modelSide, j, v: expect.closeTo(want[j], 0) }));
      }
      // El sitio que elige el juego es el de la lámina. En las 3 capturas la placa está oculta por el HUD (en 844×390, abajo
      // queda a 11 px: entre 8 y 16 no vuelve), así que tiene que entrar
      const blocks = Object.values(size.blocks).flat();
      expect(choose(b, 'below', true, true, scene.inIsRight, blocks, size.W, size.H).choice).toBe(SIDE_OF_MODEL[m.sitio]);
    });
  }
});

describe('AC-290 (a) (1) a (3): en la rejilla de 4 px, con 12 rumbos y las 3 placas', () => {
  for (const sizeName of Object.keys(FIXTURE.sizes)) {
    const size = FIXTURE.sizes[sizeName];
    for (const level of levels(size.W, size.H)) {
      // Todas con la rejilla de 4 px del modelo; (3), solo con N1 y N3 a f = 1, que es lo que mide el modelo
      const modelLevel = level.f === 1 && level.R !== frameRangeM(CANNON_LEVELS[1].range) ? (level.R === frameRangeM(CANNON_LEVELS[0].range) ? 'N1' : 'N3') : null;
      const step = FIXTURE.step;
      test(`${sizeName}, ${level.name} (ppm ${level.ppm.toFixed(2)}, rejilla de ${step} px)${modelLevel ? ', con las cifras del modelo' : ''}`, () => {
        for (const plate of size.plates) {
          const s = sweep(sizeName, level, plate, step);
          const line = `AC-290 (a) ${sizeName} ${level.name} · ${plate.name}: ${s.tot} posiciones · ocultas ${pct(s.hid16, s.tot).toFixed(2)} % al entrar y ${pct(s.hid8, s.tot).toFixed(2)} % al quedarse`;
          // (1) y (2)
          expect({ line, mismatches: s.mismatches }).toEqual({ line, mismatches: [] });
          if (!modelLevel) {
            console.log(line);
            continue;
          }
          // (3): las 2 cifras de la combinación, frente a placas-medidas.json, a ±0,5 puntos
          const m = MEDIDAS.tamanos[sizeName][`${modelLevel} · ${plate.name}`];
          console.log(`${line} · modelo ${m.ocultas_D147_pct_entrando_16px} % y ${m.ocultas_D147_pct_quedandose_8px} % (${m.lecturas} posiciones)`);
          expect(Math.abs(pct(s.hid16, s.tot) - m.ocultas_D147_pct_entrando_16px)).toBeLessThanOrEqual(0.5);
          expect(Math.abs(pct(s.hid8, s.tot) - m.ocultas_D147_pct_quedandose_8px)).toBeLessThanOrEqual(0.5);
        }
      }, 120_000);
    }
  }
});

describe('AC-290 (a) (4): la histéresis', () => {
  // El mercante a 50° en el punto de la partida dirigida de cada tamaño. Un bloque tapa la caja de abajo y otro queda encima del
  // costado de dentro, a la distancia de cada caso. Sin el de abajo, abajo vuelve a quedar libre
  for (const sizeName of Object.keys(FIXTURE.sizes)) {
    const size = FIXTURE.sizes[sizeName];
    test.each(levels(size.W, size.H).map((l) => [l.name, l] as const))(`${sizeName}, %s`, (_name, level) => {
      const { W, H } = size;
      const scene = new Scene(W, H);
      scene.ppm = level.ppm;
      scene.setShip(FIXTURE.ships.mercante, 50);
      const b = Float64Array.from(scene.place(size.dirigida[0], size.dirigida[1], { w: 80, h: 35, lead: 0, trail: 0 }));
      const at = (i: number) => [b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]] as const;
      const [bx, by, bw, bh] = at(sideIndex('below'));
      const [sx, sy, sw] = at(sideIndex('side-in'));
      const belowBlock = [bx, by, bw, bh]; // tapa la de abajo
      const above = (gap: number) => [sx, sy - gap - 20, sw, 20]; // encima del costado de dentro, a `gap` px
      const inR = scene.inIsRight;
      const pick = (current: PlateSide, hidden: boolean, blocks: number[]) => choose(b, current, entryRight(current, inR), hidden, inR, blocks, W, H).choice;
      // Las cajas del escenario valen: el costado cabe en la pantalla, y el bloque de encima no toca la caja de abajo
      expect(inside(b, sideIndex('side-in'), W, H)).toBe(true);
      expect(near(b, sideIndex('below'), LABEL.hudShowPx, above(10))).toBe(false);
      // a 10 px se queda
      expect(pick('side-in', false, [...belowBlock, ...above(10)])).toBe('side-in');
      // a 6 px se mueve: al primero que quede a ≥ 16 px, o se oculta
      const six = [...belowBlock, ...above(6)];
      expect(pick('side-in', false, six)).not.toBe('side-in');
      expect(pick('side-in', false, six)).toBe(firstFit(b, six, W, H));
      // oculta, a 10 px no vuelve a ese costado: tiene que entrar, a ≥ 16 px
      expect(pick('side-in', true, [...belowBlock, ...above(10)])).not.toBe('side-in');
      // con abajo a ≥ 16 px vuelve abajo, aunque el costado siga libre
      expect(fits(b, 'side-in', LABEL.hudHidePx, above(10), W, H)).toBe(true);
      expect(pick('side-in', false, above(10))).toBe('below');
      expect(pick('above', false, [])).toBe('below');
    });
  }
});

describe('AC-290 (a) (4): el lado del costado se queda al cruzar el centro de la pantalla (revisión del 2026-12-14)', () => {
  // Un mercante a 50° con la placa en un costado, y el centro del casco a 3 px del centro de la pantalla. El casco cruza hasta
  // 100 px del otro lado, a pasos de 1 px, en los 2 sentidos. Un bloque de todo el ancho tapa siempre la caja de abajo (así no
  // vuelve abajo) y queda a ≥ 8 px de los costados. En cada pasada, la elección del juego es la de la regla: se queda en su lado
  // mientras la caja de ese lado quepa a ≥ 8 px de todo bloque y en la pantalla; en la pasada en que deja de caber, se elige de
  // nuevo, con el costado del centro de esa pasada
  const fitsAt = (b: ArrayLike<number>, i: number, m: number, blocks: readonly number[], W: number, H: number) => !near(b, i, m, blocks) && (i === 0 || inside(b, i, W, H));
  for (const sizeName of Object.keys(FIXTURE.sizes)) {
    const size = FIXTURE.sizes[sizeName];
    for (const dir of [1, -1] as const) {
      test.each(levels(size.W, size.H).map((l) => [l.name, l] as const))(`${sizeName}, %s, ${dir > 0 ? 'de izquierda a derecha' : 'de derecha a izquierda'}`, (_name, level) => {
        const { W, H } = size;
        const scene = new Scene(W, H);
        scene.ppm = level.ppm;
        scene.setShip(FIXTURE.ships.mercante, 50);
        const box: PlateBox = { w: 80, h: 35, lead: 0, trail: 0 };
        const hy = Math.round(H / 2);
        const hx0 = W / 2 - 3 * dir;
        const bar = [0, scene.place(hx0, hy, box)[sideIndex('below') * 4 + 1], W, 40];
        let side: PlateSide = 'side-in';
        let right = hx0 < W / 2; // entró en el costado con el casco a 3 px del centro: el lado que daba al centro
        let kept = 0; // pasos con el casco ya del otro lado del centro y la placa en su lado
        const path: string[] = [];
        for (let hx = hx0; dir * (hx - W / 2) <= 100; hx += dir) {
          const b = scene.place(hx, hy, box);
          const inR = scene.inIsRight;
          let want: PlateSideChoice;
          let wantRight = right;
          const latched = side === 'side-in' || side === 'side-out' ? (right === inR ? 1 : 2) : sideIndex(side);
          if (side !== 'below' && fitsAt(b, 0, LABEL.hudShowPx, bar, W, H)) want = 'below';
          else if (fitsAt(b, latched, LABEL.hudHidePx, bar, W, H)) want = side;
          else {
            want = firstFit(b, bar, W, H);
            if (want === 'side-in' || want === 'side-out') wantRight = entryRight(want, inR);
          }
          const got = choose(b, side, right, false, inR, bar, W, H);
          expect({ hx, side: got.choice, right: got.right }).toEqual({ hx, side: want, right: wantRight });
          if ((hx < W / 2) !== (hx0 < W / 2) && got.choice === side && got.right === right) kept++;
          if (got.choice !== side || got.right !== right) path.push(`${hx}: ${got.choice}${got.right ? ' (derecha)' : ' (izquierda)'}`);
          side = got.choice === 'hidden' ? 'below' : got.choice;
          right = got.right;
        }
        // El caso existe: el casco cruza el centro y la placa sigue en su lado al menos 20 px
        expect({ kept: kept >= 20, path }).toEqual({ kept: true, path });
      });
    }
  }
});

describe('AC-290 (a): el costado de dentro mira al centro de la pantalla', () => {
  test('con el casco a la izquierda del centro, el de dentro va a la derecha; con el casco a la derecha, a la izquierda', () => {
    const size = FIXTURE.sizes['1440x900'];
    const scene = new Scene(size.W, size.H);
    scene.ppm = size.ppm.N1;
    scene.setShip(FIXTURE.ships.pirata, 0);
    const box: PlateBox = { w: 80, h: 35, lead: 0, trail: 0 };
    for (const hx of [300, 1100]) {
      const b = Float64Array.from(scene.place(hx, 450, box));
      const inX = b[sideIndex('side-in') * 4], outX = b[sideIndex('side-out') * 4];
      if (hx < size.W / 2) expect([inX > hx, outX + 80 < hx]).toEqual([true, true]);
      else expect([inX + 80 < hx, outX > hx]).toEqual([true, true]);
    }
  });

  test('la propia: la caja de los costados incluye la recarga a la izquierda y la pastilla a la derecha', () => {
    const size = FIXTURE.sizes['1440x900'];
    const scene = new Scene(size.W, size.H);
    scene.ppm = size.ppm.N1;
    scene.setShip(FIXTURE.ships.fragata, 0);
    const own: PlateBox = { w: 95, h: 35, lead: LABEL.reloadPx + LABEL.reloadGapPx, trail: 30 };
    const bare = Float64Array.from(scene.place(300, 450, { ...own, lead: 0, trail: 0 }));
    const b = scene.place(300, 450, own);
    const i = sideIndex('side-in');
    // A la derecha del casco: el borde cercano (el de la recarga) no se mueve, y la caja crece hacia fuera
    expect(b[i * 4]).toBeCloseTo(bare[i * 4], 6);
    expect(b[i * 4 + 2]).toBe(95 + own.lead + own.trail);
  });
});
