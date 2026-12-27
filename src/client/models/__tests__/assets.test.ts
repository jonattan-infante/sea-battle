// AS-V15 (ASSET-SPEC §11): las comprobaciones AS-V02…V09 aplicadas al Object3D procedural de las 5 recetas P0,
// más AS-V16 (radio de las islas en la flotación) y los presupuestos de islas y props de §5. Sin WebGL.
import { createHash } from 'crypto';
import * as THREE from 'three';
import { ISLANDS, MAP_1_1 } from '../../../game/constants';
import { buildBuoyGeometry, buildIslands, buildLootGeometry, buildPalmGeometry, PORT_PAVED_CIRCLES, PORT_PAVED_COLOR } from '../island-geometry';
import { SHIP_LOOKS, TOP_FACE } from '../../art';
import { buildShipAsset, clothTones, deckHalfBeam, deckTones, deckY, getShipModel, SHIP_RECIPES, ShipExtras, shipLook } from '../ship-geometry';

const CLASSES = ['sloop', 'brig', 'schooner', 'frigate', 'line', 'pirate', 'merchant', 'captain', 'gunboat', 'galleon'] as const;
const BUDGET = { ship: [2500, 800], npc: [2000, 700] } as const;
// §5: el Capitán pirata, NPC con presupuesto propio; el Navío de línea y la versión sencilla del Galeón (36 m), la fila de L > 34 m (AS-V08, D64)
const BUDGET_BY_ID: Record<string, readonly [number, number]> = { npc_pirate_captain: [2500, 800], ship_line: [3200, 1000], npc_merchant_galleon: [3200, 1000] };
const EXTRAS_KEYS: (keyof ShipExtras)[] = [
  'sb_version', 'sb_kind', 'sb_id', 'sb_length', 'sb_beam', 'sb_freeboard', 'sb_draft', 'sb_mast_height',
  'sb_radius', 'sb_pick', 'sb_cannons_per_side', 'sb_lod_px'
];

// Portas en el costado: las clases con cañones, salvo la Cañonera, que los lleva sobre cubierta (§8.1, §8.4)
const sidePorts = (r: { cannonZ: number[]; battery?: 'deck' }) => r.cannonZ.length > 0 && r.battery !== 'deck';
const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

describe.each(CLASSES)('Barco procedural %s', (classId) => {
  const model = getShipModel(classId);
  const root = buildShipAsset(classId);
  const id = model.recipe.assetId;
  const extras = root.userData as ShipExtras;
  const child = (name: string) => root.getObjectByName(name);
  root.updateMatrixWorld(true);

  test('AS-V02: raíz con el id, transform identidad y escala 1', () => {
    expect(root.name).toBe(id);
    expect(root.position.toArray()).toEqual([0, 0, 0]);
    expect(root.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    expect(root.scale.toArray()).toEqual([1, 1, 1]);
  });

  test('AS-V03: extras completos; eslora y manga = caja del casco de LOD0 (±2 %)', () => {
    for (const key of EXTRAS_KEYS) expect(extras).toHaveProperty(key);
    const size = model.hullBox.getSize(new THREE.Vector3());
    expect(Math.abs(size.z - extras.sb_length) / extras.sb_length).toBeLessThanOrEqual(0.02);
    expect(Math.abs(size.x - extras.sb_beam) / extras.sb_beam).toBeLessThanOrEqual(0.02);
  });

  test('AS-V04: proa en +Z (el bauprés sobresale)', () => {
    const bow = child('socket_bow')!;
    const wake = child('socket_wake')!;
    expect(bow.position.z).toBeGreaterThan(0);
    expect(wake.position.z).toBeLessThan(0);
    const box = model.lods[0].boundingBox!;
    expect(box.max.z).toBeGreaterThan(Math.abs(box.min.z));
  });

  test('AS-V05: flotación y pivote', () => {
    const box = model.lods[0].boundingBox!;
    expect(box.min.y).toBeGreaterThanOrEqual(-(extras.sb_draft + 0.05));
    expect(model.hullBox.min.y).toBeLessThan(0);
    expect(model.hullBox.max.y).toBeGreaterThan(0);
    const c = model.hullBox.getCenter(new THREE.Vector3());
    expect(Math.hypot(c.x, c.z)).toBeLessThanOrEqual(0.05 * extras.sb_length);
  });

  test('AS-V06: sockets de cañón por banda, numerados de popa a proa, y el resto de sockets', () => {
    const n = extras.sb_cannons_per_side;
    for (const side of ['port', 'stbd'] as const) {
      const sockets = root.children.filter((o) => o.name.startsWith(`socket_cannon_${side}_`));
      expect(sockets).toHaveLength(n);
      sockets.forEach((s, i) => {
        expect(s.name).toBe(`socket_cannon_${side}_${String(i + 1).padStart(2, '0')}`);
        expect(side === 'port' ? s.position.x > 0 : s.position.x < 0).toBe(true);
        if (i > 0) expect(s.position.z).toBeGreaterThan(sockets[i - 1].position.z);
      });
    }
    for (const name of ['socket_smoke', 'socket_fire_01', 'socket_fire_02', 'socket_fire_03', 'socket_label', 'socket_wake', 'socket_bow']) {
      expect(child(name)).toBeDefined();
    }
  });

  test('AS-V07: los sockets de cañón miran hacia afuera de su banda', () => {
    const z = new THREE.Vector3();
    for (const o of root.children.filter((c) => c.name.startsWith('socket_cannon_'))) {
      z.set(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion()));
      const out = o.name.includes('_port_') ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-1, 0, 0);
      expect(z.dot(out)).toBeGreaterThanOrEqual(0.99);
    }
  });

  test('AS-V08: triángulos dentro del presupuesto de §5 por LOD', () => {
    const [b0, b1] = BUDGET_BY_ID[id] ?? BUDGET[extras.sb_kind];
    expect(tris(model.lods[0])).toBeLessThanOrEqual(b0);
    expect(tris(model.lods[1])).toBeLessThanOrEqual(b1);
    expect(tris(model.lods[1])).toBeLessThan(tris(model.lods[0]));
  });

  test('AS-V09: 1 malla y 1 primitiva por LOD, 1 material opaco sin texturas, con vertex colors', () => {
    const meshes = root.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh);
    expect(meshes.map((m) => m.name)).toEqual([`${id}_lod0`, `${id}_lod1`]);
    const materials = new Set(meshes.map((m) => m.material));
    expect(materials.size).toBe(1);
    const material = meshes[0].material as THREE.MeshStandardMaterial;
    expect(material.map).toBeNull();
    expect(material.transparent).toBe(false);
    expect(material.vertexColors).toBe(true);
    for (const m of meshes) {
      expect(m.geometry.groups).toHaveLength(0);
      // Atributos exactos (POSITION, NORMAL, COLOR_0, _RIM_MASK en el GLB)
      expect(Object.keys(m.geometry.attributes).sort()).toEqual(['_rim_mask', 'color', 'normal', 'position']);
    }
  });

  test('AS-V09 (D18): _rim_mask vale 1 solo en el casco (loft y castillos) y 0 en velas y aparejo', () => {
    const hull = new THREE.Color(shipLook(model.recipe).hull);
    model.lods.forEach((geometry, lod) => {
      const rim = geometry.getAttribute('_rim_mask');
      const color = geometry.getAttribute('color');
      expect(rim.count).toBe(geometry.getAttribute('position').count);
      let ones = 0;
      for (let v = 0; v < rim.count; v++) {
        const value = rim.getX(v);
        expect(value === 0 || value === 1).toBe(true);
        ones += value;
        // Todo vértice del color del casco es casco (strips del loft y tapas)
        if (Math.abs(color.getX(v) - hull.r) + Math.abs(color.getY(v) - hull.g) + Math.abs(color.getZ(v) - hull.b) < 1e-4) expect(value).toBe(1);
      }
      for (const [t0, t1] of model.sails[lod]) for (let v = t0 * 3; v < t1 * 3; v++) expect(rim.getX(v)).toBe(0);
      expect(ones).toBeGreaterThan(0);
      expect(ones).toBeLessThan(rim.count);
    });
  });

  test('AS-V14 (base): los rangos de vela de cada LOD solo contienen vértices de los tonos de lona o de franja (LOD1: sail.lod1)', () => {
    const look = shipLook(model.recipe);
    model.lods.forEach((geometry, lod) => {
      const tones = lod === 0 ? [look.sail, look.sailMid, look.sailAlt] : [look.sailLod1];
      const allowed = [...tones, look.sailStripe].filter((c): c is string => !!c).map((hex) => new THREE.Color(hex));
      const ranges = model.sails[lod];
      expect(ranges.length).toBeGreaterThan(0);
      const color = geometry.getAttribute('color');
      for (const [t0, t1] of ranges) {
        expect(t1 * 3).toBeLessThanOrEqual(color.count);
        for (let v = t0 * 3; v < t1 * 3; v++) {
          const ok = allowed.some((c) => Math.abs(c.r - color.getX(v)) + Math.abs(c.g - color.getY(v)) + Math.abs(c.b - color.getZ(v)) < 1e-4);
          expect(ok).toBe(true);
        }
      }
    });
  });

  // D23 (ASSET-SPEC §6, §7, §8.1, §8.2): detalle interno dentro del presupuesto
  const colorCount = (geometry: THREE.BufferGeometry, hex: string, k = 1) => {
    const c = new THREE.Color(hex).multiplyScalar(k);
    const color = geometry.getAttribute('color');
    let n = 0;
    for (let v = 0; v < color.count; v++) if (Math.abs(c.r - color.getX(v)) + Math.abs(c.g - color.getY(v)) + Math.abs(c.b - color.getZ(v)) < 1e-4) n++;
    return n;
  };

  test('D23: tablas de cubierta (deck.alt) y paneles de lona (sail.alt) en LOD0, no en LOD1; oclusión ×0,85 en LOD0', () => {
    const look = shipLook(model.recipe);
    const [lod0, lod1] = model.lods;
    expect(colorCount(lod0, look.deckAlt)).toBeGreaterThan(0);
    expect(colorCount(lod1, look.deckAlt)).toBe(0);
    expect(colorCount(lod1, look.deckAlt, 0.85)).toBe(0);
    expect(colorCount(lod0, look.hull, 0.85)).toBeGreaterThan(0); // borde inferior de V2–V3
    expect(colorCount(lod0, look.mast, 0.85)).toBeGreaterThan(0); // collar de 0,4 m de los mástiles
    // Las velas llevan paños; el mercante, solo en las filas crema. LOD1, lisa en sail.lod1 (D40)
    expect(colorCount(lod0, look.sailAlt)).toBeGreaterThan(0);
    expect(colorCount(lod1, look.sailAlt)).toBe(0);
    expect(colorCount(lod1, look.sail)).toBe(0);
    expect(colorCount(lod1, look.sailLod1)).toBeGreaterThan(0);
  });

  test('D40 (O-8): LOD1 pinta la cubierta y las tapas lisas con el albedo de la media de las tablas, sin deck ni deck.alt', () => {
    const look = shipLook(model.recipe);
    const [lod0, lod1] = model.lods;
    // §7: la media de las tablas de su facción; la Cañonera, la de su cubierta propia
    expect(look.deckLod1).toBe(model.recipe.assetId === 'npc_pirate_gunboat' ? '#907C61' : model.recipe.look === 'pirate' ? '#67462D' : '#BD8D59');
    expect(colorCount(lod1, look.deckLod1)).toBeGreaterThan(0);
    expect(colorCount(lod1, look.deck)).toBe(0);
    // D62: deck.mid, la tabla media y el trancanil de LOD0, es el mismo hex que la cara lisa de LOD1, así que LOD1 no cambia.
    // Sin él (el Capitán, con las tablas de D36), LOD0 no usa ese color: la media sale de las tablas
    if (look.deckMid) expect(look.deckMid).toBe(look.deckLod1);
    else expect(colorCount(lod0, look.deckLod1)).toBe(0);
  });

  test('D23: normales con pliegue de 40° (material sin flat shading): el costado es continuo y el canto de cubierta, duro', () => {
    const material = (root.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(material.flatShading).toBe(false);
    // En el centro de la eslora: el vértice V1 del costado (entre la cara V0–V1 y la franja) tiene una sola normal, y
    // el canto de cubierta V0 (costado frente a tablas) tiene más de una
    const r = model.recipe;
    const geometry = model.lods[0];
    const pos = geometry.getAttribute('position');
    const nor = geometry.getAttribute('normal');
    const at = (x: number, y: number, z: number) => {
      const set = new Set<string>();
      for (let v = 0; v < pos.count; v++) {
        if (Math.abs(pos.getX(v) - x) + Math.abs(pos.getY(v) - y) + Math.abs(pos.getZ(v) - z) < 1e-4) set.add(`${nor.getX(v).toFixed(3)},${nor.getY(v).toFixed(3)},${nor.getZ(v).toFixed(3)}`);
      }
      return set.size;
    };
    const yd = deckY(r, 0);
    const a = deckHalfBeam(r, 0) * 2 / r.B;
    expect(at(a * r.B / 2, yd, 0)).toBeGreaterThan(1);
    // V1: x(y₁) sobre la recta entre la flotación V3 (el vértice de babor con y = 0 en z = 0) y el canto; y₁ = yd − 0,3·F,
    // o el borde superior de la franja de portas de 1,0 m en las clases con portas (D36); con franjas propias (D102), el de la
    // más alta
    let b = 0;
    for (let v = 0; v < pos.count; v++) if (Math.abs(pos.getY(v)) < 1e-6 && Math.abs(pos.getZ(v)) < 1e-6 && pos.getX(v) > b) b = pos.getX(v);
    const top = r.bands ? Math.max(...r.bands.map((band) => band.y)) + r.bandH! / 2 : r.cannonY + 0.5;
    const y1 = sidePorts(r) ? yd - (r.F - top) : yd - 0.3 * r.F;
    const x1 = b + ((a * r.B / 2 - b) * y1) / yd;
    expect(at(x1, y1, 0)).toBe(1);
  });

  test('D23: portas de 0,8 m bajo el canto de cubierta (0,60·F + 0,4 ≤ yd(u)) y cañones con radio ≥ 0,22 m', () => {
    const r = model.recipe;
    if (sidePorts(r)) for (const z of r.cannonZ) expect(r.cannonY + 0.4).toBeLessThanOrEqual(deckY(r, z / r.L) + 1e-9);
    if (r.cannonZ.length) expect(r.cannon[0]).toBeGreaterThanOrEqual(0.22);
  });

  // D36 (ASSET-SPEC §8.1–8.2, ART-DIRECTION §9.1): paños, tablas en las tapas y franja de portas. Las cifras salen de las
  // fórmulas de la spec, no de la implementación
  const sameColor = (color: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, v: number, hex: string) => {
    const c = new THREE.Color(hex);
    return Math.abs(c.r - color.getX(v)) + Math.abs(c.g - color.getY(v)) + Math.abs(c.b - color.getZ(v)) < 1e-4;
  };

  test('D36: franja de portas de 1,0 m centrada en la línea de cañones en la maestra, con la porta dentro; sin portas, 0,30–0,55·F', () => {
    const r = model.recipe;
    const look = shipLook(r);
    const pos = model.lods[0].getAttribute('position');
    const color = model.lods[0].getAttribute('color');
    const ys: number[] = [];
    // Bajo la cubierta: la borda dorada del Galeón es del mismo color que su franja
    for (let v = 0; v < pos.count; v++) if (Math.abs(pos.getZ(v)) < 1e-6 && pos.getX(v) > 0 && pos.getY(v) < deckY(r, 0) - 1e-6 && sameColor(color, v, look.band)) ys.push(pos.getY(v));
    const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
    if (r.bands) {
      // D102: el Navío, con sus 2 franjas de portas (S6), de bandH cada una y centradas en su línea de cañones
      const h = r.bandH! / 2;
      expect([...new Set(ys.map((y) => y.toFixed(6)))].sort()).toEqual(r.bands.flatMap((b) => [b.y - h, b.y + h]).map((y) => y.toFixed(6)).sort());
    } else if (sidePorts(r)) {
      expect(lo).toBeCloseTo(r.cannonY - 0.5, 6);
      expect(hi).toBeCloseTo(r.cannonY + 0.5, 6);
    } else {
      expect(lo).toBeCloseTo(r.F - 0.55 * r.F, 6);
      expect(hi).toBeCloseTo(r.F - 0.3 * r.F, 6);
    }
  });

  test('D36, D62: tapas de castillos y camaretas en n = 2·ceil(w/2 / 0,5) tablas en LOD0 (3 tonos; el Capitán, deck / deck.alt); lisas en LOD1', () => {
    const r = model.recipe;
    const look = shipLook(r);
    for (const box of r.boxes.filter((b) => b.kind === 'castle')) {
      const [w, h, d] = box.size;
      const top = box.pos[1] + h / 2;
      const n = 2 * Math.ceil(w / 2 / 0.5);
      model.lods.forEach((geometry, lod) => {
        const pos = geometry.getAttribute('position');
        const color = geometry.getAttribute('color');
        let count = 0;
        const colors = new Set<string>();
        for (let t = 0; t < pos.count / 3; t++) {
          const vs = [3 * t, 3 * t + 1, 3 * t + 2];
          if (!vs.every((v) => Math.abs(pos.getY(v) - top) < 1e-6 && Math.abs(pos.getX(v) - box.pos[0]) <= w / 2 + 1e-6 && Math.abs(pos.getZ(v) - box.pos[2]) <= d / 2 + 1e-6)) continue;
          // Solo las caras hacia arriba: las de abajo de lo que se apoya en la tapa (los faroles del espejo del Navío, D102)
          // quedan en su plano, pero miran al suelo
          const [p0, p1, p2] = vs.map((v) => new THREE.Vector3().fromBufferAttribute(pos, v));
          if (new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).y <= 0) continue;
          count++;
          const mid = lod === 0 && look.deckMid && sameColor(color, vs[0], look.deckMid);
          colors.add(sameColor(color, vs[0], look.deck) ? 'deck' : sameColor(color, vs[0], look.deckAlt) ? 'deckAlt' : mid ? 'deckMid' : sameColor(color, vs[0], look.deckLod1) ? 'deckLod1' : 'otro');
        }
        expect(count).toBe(lod === 0 ? 2 * n : 2);
        expect([...colors].sort()).toEqual(lod === 1 ? ['deckLod1'] : look.deckMid && n >= 3 ? ['deck', 'deckAlt', 'deckMid'] : ['deck', 'deckAlt']);
      });
    }
  });

  // Paños esperados por vela (ASSET-SPEC §8.2, D40), en el orden de construcción (por mástil: cuadras, cangreja y latina;
  // luego los foques): n paños y triángulos de LOD0 y LOD1. Jugador: paño de 0,55 m; paleta pirata, 0,5 m (cuadras en
  // múltiplo de 4); mercante, 0,7 m y filas de 0,9 m en foque y latina. Foques y latinas con 3 tonos: paños radiales
  // × 3 filas, con la fila de la cabeza degenerada (1 triángulo por paño)
  const d3 = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const zy = (p: readonly [number, number]) => [0, p[1], p[0]];
  const sailPlan = () => {
    const r = model.recipe;
    const threeTones = r.look !== 'merchant';
    const p = r.look === 'pirate' ? 0.5 : r.look === 'merchant' ? 0.7 : 0.55;
    const plan: { kind: string; n: number; tris: [number, number] }[] = [];
    const rows = r.sailStyle === 'striped' ? 5 : r.sailStyle === 'banded' ? 4 : 3;
    for (const mast of r.masts) {
      for (const s of mast.squares ?? []) {
        const nx = r.look === 'pirate' ? Math.max(4, 4 * Math.round(s.w / 2.0)) : r.look === 'merchant' ? Math.max(4, 2 * Math.round(s.w / 1.4)) : Math.max(4, 2 * Math.round(s.w / 1.1));
        plan.push({ kind: 'cuadra', n: nx, tris: [2 * nx * rows, 2 * 4 * rows] });
      }
      if (mast.gaff) {
        const nu = Math.max(2, Math.round(d3(zy(mast.gaff.A), zy(mast.gaff.D)) / p));
        plan.push({ kind: 'cangreja', n: nu, tris: [2 * nu * 3, 4] });
      }
      if (mast.lateen) {
        const { A, B, C } = mast.lateen;
        const nu = Math.max(2, Math.round(d3(zy(A), zy(B)) / p));
        const nv = Math.max(2, Math.round(d3(zy(A), zy(C)) / 0.9));
        plan.push(threeTones ? { kind: 'latina', n: nu, tris: [5 * nu, 3] } : { kind: 'latina', n: nv, tris: [2 * 3 * nv - 3, 3] });
      }
    }
    const bs = r.bowsprit + 1;
    const tip = [0, 1.25 * r.F + 0.342 * bs, r.L / 2 - 1 + 0.94 * bs];
    for (const jib of r.jibs) {
      const T = jib.T === 'tip' ? tip : jib.T;
      const nu = Math.max(2, Math.round(d3(T, jib.C) / p));
      const nv = Math.max(2, Math.round(d3(T, jib.H) / 0.9));
      plan.push(threeTones ? { kind: 'foque', n: nu, tris: [5 * nu, 3] } : { kind: 'foque', n: nv, tris: [2 * 3 * nv - 3, 3] });
    }
    return plan;
  };

  test('D40: rejillas de las velas (paños de 0,55 m, 0,5 m en la paleta pirata; foques y latinas radiales × 3 filas; mercante como en D36) en LOD0, lisas en LOD1', () => {
    const plan = sailPlan();
    // ASSET-SPEC §8.4: las dos cuadras del pirata llevan 16 y 12 columnas (paños de 0,48 y 0,5 m), y las 5 del Capitán, 20,
    // 16, 24, 20 y 16
    const squares: Record<string, number[]> = { pirate: [16, 12], captain: [20, 16, 24, 20, 16], gunboat: [24, 16] };
    if (squares[model.classId]) expect(plan.filter((q) => q.kind === 'cuadra').map((q) => q.n)).toEqual(squares[model.classId]);
    model.sails.forEach((ranges, lod) => expect(ranges.map(([a, b]) => b - a)).toEqual(plan.map((q) => q.tris[lod])));
  });

  // AS-V21 (a) (D40): en cada vela de LOD0 con n ≥ 3 paños, solo los 3 tonos de la paleta, dos paños vecinos nunca del
  // mismo tono y cada tono en ⌊n/3⌋ o ⌈n/3⌉ paños. Los paños salen de la geometría: triángulos del mismo color que
  // comparten una arista forman un paño; si dos vecinos repitieran tono se fundirían y saldrían menos de n
  if (model.recipe.look !== 'merchant') test('AS-V21 (a): 3 tonos barajados por vela, sin vecinos iguales y repartidos ⌊n/3⌋–⌈n/3⌉', () => {
    const look = shipLook(model.recipe);
    const tones = [look.sail, look.sailMid!, look.sailAlt].map((h) => new THREE.Color(h));
    const geometry = model.lods[0];
    const pos = geometry.getAttribute('position');
    const color = geometry.getAttribute('color');
    const key = (v: number) => `${pos.getX(v).toFixed(4)},${pos.getY(v).toFixed(4)},${pos.getZ(v).toFixed(4)}`;
    const toneOf = (v: number) => tones.findIndex((c) => Math.abs(c.r - color.getX(v)) + Math.abs(c.g - color.getY(v)) + Math.abs(c.b - color.getZ(v)) < 1e-4);
    // La franja roja del Capitán (D46) no es lona: queda fuera de los paños
    const stripe = look.sailStripe ? new THREE.Color(look.sailStripe) : null;
    const isStripe = (t: number) => !!stripe && [0, 1, 2].every((k) => Math.abs(stripe.r - color.getX(3 * t + k)) + Math.abs(stripe.g - color.getY(3 * t + k)) + Math.abs(stripe.b - color.getZ(3 * t + k)) < 1e-4);
    const plan = sailPlan();
    model.sails[0].forEach(([t0, t1], s) => {
      const n = plan[s].n;
      if (n < 3) return;
      const parent = Array.from({ length: t1 - t0 }, (_, i) => i);
      const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      const tone: number[] = [];
      const edges = new Map<string, number[]>();
      for (let t = t0; t < t1; t++) {
        if (isStripe(t)) {
          tone.push(-1);
          continue;
        }
        const tt = [toneOf(3 * t), toneOf(3 * t + 1), toneOf(3 * t + 2)];
        expect(tt[0]).toBeGreaterThanOrEqual(0); // (1) solo los 3 tonos
        expect(tt[1]).toBe(tt[0]); // cada paño es de un solo color
        expect(tt[2]).toBe(tt[0]);
        tone.push(tt[0]);
        const k = [key(3 * t), key(3 * t + 1), key(3 * t + 2)];
        for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
          const e = [k[a], k[b]].sort().join('|');
          edges.set(e, [...(edges.get(e) ?? []), t - t0]);
        }
      }
      for (const ts of edges.values()) for (const t of ts.slice(1)) if (tone[t] === tone[ts[0]]) parent[find(t)] = find(ts[0]);
      const cloths = new Map<number, number>(); // raíz → tono
      tone.forEach((c, i) => { if (c >= 0) cloths.set(find(i), c); });
      expect({ vela: s, tipo: plan[s].kind, paños: cloths.size }).toEqual({ vela: s, tipo: plan[s].kind, paños: n }); // (2) sin vecinos iguales
      for (const ts of edges.values()) for (const t of ts.slice(1)) if (find(t) !== find(ts[0])) expect(tone[t]).not.toBe(tone[ts[0]]);
      const count = [0, 1, 2].map((c) => [...cloths.values()].filter((v) => v === c).length);
      for (const c of count) expect(c === Math.floor(n / 3) || c === Math.ceil(n / 3)).toBe(true); // (3)
    });
  });

  // ASSET-SPEC §8.4 y §7 (I2, D45, D46): rasgos del Capitán. En los dos LOD, el estandarte de 6,0 × 4,0 m en `flagMark`
  // con el cuadro de 2,0 m en `flag` en las dos caras, a popa del palo mayor (rasgo de identidad, AD-28), y la fila
  // inferior de cada cuadra de franja en `sailStripe` = `band`; el mascarón en `trim` delante de la roda, solo en LOD0
  if (classId === 'captain') test('I2: estandarte y franja roja del Capitán en LOD0 y LOD1; mascarón solo en LOD0', () => {
    const look = shipLook(model.recipe);
    model.lods.forEach((geometry, lod) => {
      const pos = geometry.getAttribute('position');
      const color = geometry.getAttribute('color');
      const area = (hex: string, keep: (c: THREE.Vector3) => boolean = () => true) => {
        let a = 0;
        for (let t = 0; t < pos.count / 3; t++) {
          if (![0, 1, 2].every((k) => sameColor(color, 3 * t + k, hex))) continue;
          const p = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, 3 * t + k));
          if (!keep(p[0].clone().add(p[1]).add(p[2]).divideScalar(3))) continue;
          a += new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0])).length() / 2;
        }
        return a;
      };
      const aloft = (c: THREE.Vector3) => c.y > 18 && c.z < 0;
      expect({ lod, campo: area(look.flagMark!, aloft) }).toEqual({ lod, campo: expect.closeTo(24, 3) });
      expect({ lod, cuadro: area(look.flag, aloft) }).toEqual({ lod, cuadro: expect.closeTo(8, 3) });
      expect({ lod, mascarón: area(look.trim, (c) => c.z > 14.6) }).toEqual({ lod, mascarón: lod === 0 ? expect.closeTo(2 * (0.6 * 1.0 + 1.0 * 1.2 + 0.6 * 1.2), 3) : 0 });
      expect(look.sailStripe).toBe(look.band);
      let red = 0;
      for (const [t0, t1] of model.sails[lod]) for (let t = t0; t < t1; t++) if (sameColor(color, 3 * t, look.sailStripe!)) red++;
      const squares = model.recipe.masts.flatMap((m) => m.squares ?? []);
      const nx = lod === 0 ? [20, 16, 24, 20, 16] : squares.map(() => 4);
      expect({ lod, filaRoja: red }).toEqual({ lod, filaRoja: nx.reduce((a, n) => a + 2 * n, 0) });
    });
  });

  // AS-V22 (a) (D62, ASSET-SPEC §8.2.2): las tablas de LOD0 por superficie (model.decks: 0 = cubierta, 1… = tapas), cada
  // una de un solo color. (1) Solo los 3 tonos de la paleta, con la oclusión ×0,85 en j = 0 y n − 1 de la cubierta y en
  // ninguna otra; (2) vecinas de distinto tono; (3) trancanil en deck.mid; (4) en el interior de m tablas, cada tono en
  // ⌊m/3⌋ o ⌈m/3⌉, y tantas claras como oscuras si m mod 3 = 2; (5) dos grupos completos seguidos no repiten permutación;
  // (6) la secuencia es la de deckTones, que es determinista. El Capitán y la Cañonera conservan deck / deck.alt alternos (D36)
  test('AS-V22 (a): tablas de cubierta y tapas en 3 tonos con trancanil medio, sin vecinas iguales ni grupos repetidos', () => {
    const r = model.recipe;
    const look = shipLook(r);
    const color = model.lods[0].getAttribute('color');
    const rgb = (v: number) => [color.getX(v), color.getY(v), color.getZ(v)];
    const near = (a: number[], hex: string, k = 1) => { const c = new THREE.Color(hex).multiplyScalar(k); return Math.abs(a[0] - c.r) + Math.abs(a[1] - c.g) + Math.abs(a[2] - c.b) < 1e-4; };
    // Tablas de la cubierta según §8.2.2: 10 en la Balandra, el Pirata y el Capitán (B 8,0 → 16), 14 en el Bergantín,
    // 16 en el Mercante y 18 en la Fragata; tapas, una superficie por castillo, en el orden de la receta
    const castles = r.boxes.filter((b) => b.kind === 'castle');
    expect(model.decks[0].map((p) => p.length)).toEqual([2 * Math.ceil(r.B / 2 / 0.5), ...castles.map((b) => 2 * Math.ceil(b.size[0] / 2 / 0.5))]);
    expect(model.decks[1].map((p) => p.length)).toEqual(model.decks[0].map(() => 1));
    const palette = look.deckMid ? [look.deck, look.deckMid, look.deckAlt] : [look.deck, look.deckAlt];
    model.decks[0].forEach((planks, s) => {
      const n = planks.length;
      const tones = planks.map(([t0, t1], j) => {
        expect(t1 - t0).toBeGreaterThan(0); // la cubierta, a lo largo de los tramos (sin los triángulos degenerados); 1 quad en las tapas
        if (s > 0) expect(t1 - t0).toBe(2);
        const first = rgb(3 * t0);
        for (let v = 3 * t0; v < 3 * t1; v++) expect(rgb(v).every((c, i) => Math.abs(c - first[i]) < 1e-6)).toBe(true); // una pieza, un color
        const k = s === 0 && (j === 0 || j === n - 1) ? 0.85 : 1;
        const t = palette.findIndex((h) => near(first, h, k));
        expect(t).toBeGreaterThanOrEqual(0); // (1)
        return t;
      });
      for (let j = 1; j < n; j++) expect(tones[j]).not.toBe(tones[j - 1]); // (2)
      if (!look.deckMid) {
        expect(tones).toEqual(tones.map((_, j) => j % 2)); // D36: deck / deck.alt alternos
        return;
      }
      if (s === 0) expect([tones[0], tones[n - 1]]).toEqual([1, 1]); // (3)
      const inner = s === 0 ? tones.slice(1, -1) : tones;
      const m = inner.length;
      const count = (c: number) => inner.filter((t) => t === c).length;
      for (const c of [0, 1, 2]) expect([Math.floor(m / 3), Math.ceil(m / 3)]).toContain(count(c)); // (4)
      if (m % 3 === 2) expect(count(0)).toBe(count(2));
      for (let g = 0; 3 * g + 6 <= m; g++) expect(inner.slice(3 * g + 3, 3 * g + 6)).not.toEqual(inner.slice(3 * g, 3 * g + 3)); // (5)
      expect(tones).toEqual(deckTones(r.assetId, s, n)); // (6)
      expect(deckTones(r.assetId, s, n)).toEqual(deckTones(r.assetId, s, n));
    });
  });

  // ASSET-SPEC §8.4 y §7 (I2): la Cañonera lleva 6 cañones por banda sobre cubierta, con la tapa interior (24 tris) y su
  // cureña, solo en LOD0, y sin portas; el mortero (32 tris), en los dos LOD; los sockets de cañón en las bocas y el
  // socket_smoke_02; y su cubierta propia, en tablas en LOD0 y lisa en #907C61 en LOD1
  if (classId === 'gunboat') test('I2: batería sobre cubierta, mortero, sockets y cubierta de la Cañonera', () => {
    const r = model.recipe;
    const look = shipLook(r);
    model.lods.forEach((geometry, lod) => {
      const color = geometry.getAttribute('color');
      let cannon = 0;
      for (let t = 0; t < color.count / 3; t++) if ([0, 1, 2].every((k) => sameColor(color, 3 * t + k, look.cannon))) cannon++;
      expect({ lod, cañónYMortero: cannon }).toEqual({ lod, cañónYMortero: (lod === 0 ? 2 * r.cannonZ.length * 24 : 0) + 32 });
      expect({ lod, portas: colorCount(geometry, look.gunport) }).toEqual({ lod, portas: 0 });
    });
    const zs = [...r.cannonZ].sort((a, b) => a - b);
    zs.forEach((z, i) => {
      const p = child(`socket_cannon_port_${String(i + 1).padStart(2, '0')}`)!.position;
      expect(p.x).toBeCloseTo(deckHalfBeam(r, z / r.L) - 1.0 + 1.2, 5);
      expect(p.y).toBeCloseTo(deckY(r, z / r.L) + 0.45, 5);
      expect(p.z).toBeCloseTo(z, 5);
    });
    expect(child('socket_smoke_02')!.position.toArray()).toEqual([0, deckY(r, 0.2) + 0.5, 0.2 * r.L]);
    expect([look.deck, look.deckAlt, look.deckLod1]).toEqual([TOP_FACE.deckGunboat.albedo, TOP_FACE.deckAltGunboat.albedo, '#907C61']);
    expect(colorCount(model.lods[0], look.deckAlt)).toBeGreaterThan(0);
    expect(colorCount(model.lods[1], look.deckLod1)).toBeGreaterThan(0);
  });

  if (model.recipe.battery !== 'deck') test('D36: porta de 1 quad hacia afuera (2 tris) y cañón sin tapa interior (18 tris) en LOD0; nada en LOD1', () => {
    const r = model.recipe;
    const look = shipLook(r);
    const n = r.cannonZ.length * 2;
    model.lods.forEach((geometry, lod) => {
      const pos = geometry.getAttribute('position');
      const color = geometry.getAttribute('color');
      let ports = 0;
      let guns = 0;
      for (let t = 0; t < pos.count / 3; t++) {
        if (sameColor(color, 3 * t, look.gunport)) {
          ports++;
          const p = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, 3 * t + k));
          const normal = new THREE.Vector3().subVectors(p[2], p[1]).cross(new THREE.Vector3().subVectors(p[0], p[1]));
          expect(Math.sign(normal.x)).toBe(Math.sign(p[0].x)); // cara exterior hacia afuera de su banda
        }
        if (sameColor(color, 3 * t, look.cannon)) guns++;
      }
      expect(ports).toBe(lod === 0 ? 2 * n : 0);
      expect(guns).toBe(lod === 0 ? 18 * n : 0);
    });
  });

  test('AS-V17 (D22): la elipse de fuego de cada socket se solapa ≤ 5 % con objetos de cubierta que sobresalen > 0,5 m', () => {
    const r = model.recipe;
    const ax = 0.15 * r.B; // semieje en manga (VFX-SPEC §6)
    const az = 0.06 * r.L; // semieje en eslora
    const N = 120;
    for (const name of ['socket_fire_01', 'socket_fire_02', 'socket_fire_03']) {
      const s = child(name)!.position;
      const surface = s.y - 0.3;
      // Sobre una superestructura, el socket va en su tapa + 0,3 m; con 2 pisos, en la del más alto
      const under = r.boxes
        .filter((b) => b.kind === 'castle' && Math.abs(s.x - b.pos[0]) <= b.size[0] / 2 && Math.abs(s.z - b.pos[2]) <= b.size[2] / 2)
        .sort((a, b) => b.pos[1] + b.size[1] / 2 - (a.pos[1] + a.size[1] / 2))[0];
      if (under) expect(s.y).toBeCloseTo(under.pos[1] + under.size[1] / 2 + 0.3, 5);
      // Obstáculos: cajas (castillos, carga, faroles) y barriles (cilindro de r 0,45 y 1 m de alto); sin mástiles ni jarcia
      const boxes = r.boxes.filter((b) => b.pos[1] + b.size[1] / 2 - surface > 0.5);
      const barrels = r.barrels.filter((p) => p[1] + 0.5 - surface > 0.5);
      // Cañonera (§8.4): los cañones sobre cubierta sobresalen 0,85 m y cuentan en la regla general (huella de la caña, de r
      // 0,40); las cureñas y el mortero (r 1,3) tienen además su propio límite, ≤ 1 %
      const guns: [number, number, number, number][] = []; // x0, x1, z0, z1
      const carriages: [number, number, number, number][] = [];
      if (r.battery === 'deck') {
        for (const z of r.cannonZ) {
          const half = deckHalfBeam(r, z / r.L);
          for (const side of [1, -1]) {
            carriages.push([side * (half - 1.0) - 0.5, side * (half - 1.0) + 0.5, z - 0.7, z + 0.7]);
            const [x0, x1] = [side * (half - 2.2), side * (half + 0.2)].sort((p, q) => p - q);
            guns.push([x0, x1, z - 0.4, z + 0.4]);
          }
        }
      }
      const mortar = r.mortarZ;
      const inRect = (x: number, z: number) => ([x0, x1, z0, z1]: [number, number, number, number]) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
      let deckHit = 0;
      let inside = 0;
      let hit = 0;
      for (let a = 0; a <= N; a++) {
        for (let b = 0; b <= N; b++) {
          const dx = ((2 * a) / N - 1) * ax;
          const dz = ((2 * b) / N - 1) * az;
          if ((dx / ax) ** 2 + (dz / az) ** 2 > 1) continue;
          inside++;
          const x = s.x + dx;
          const z = s.z + dz;
          const onDeck = carriages.some(inRect(x, z)) || (mortar !== undefined && Math.hypot(x, z - mortar) <= 1.3);
          const blocked = onDeck || guns.some(inRect(x, z)) ||
            boxes.some((o) => Math.abs(x - o.pos[0]) <= o.size[0] / 2 && Math.abs(z - o.pos[2]) <= o.size[2] / 2) ||
            barrels.some((p) => Math.hypot(x - p[0], z - p[2]) <= 0.45);
          if (blocked) hit++;
          if (onDeck) deckHit++;
        }
      }
      expect({ name, overlap: hit / inside <= 0.05 ? 'ok' : hit / inside }).toEqual({ name, overlap: 'ok' });
      expect({ name, cureñasYMortero: deckHit / inside <= 0.01 ? 'ok' : deckHit / inside }).toEqual({ name, cureñasYMortero: 'ok' });
    }
  });
});

// D36, D62 (ART-DIRECTION §4.2–4.2.1): pasos de L* de las tablas, medidos sobre los hex en pantalla
describe('Paleta de tablas y lona (D36, D40, D62)', () => {
  const L = (hex: string) => {
    const c = new THREE.Color(hex); // lineal
    const Y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 903.3 * Y;
  };

  test('D62: tablas clara y oscura a ±14 de L* de deck.mid, la cubierta en pantalla (#C9965E; pirata #6E4B30), que queda en su punto medio en sRGB', () => {
    expect([TOP_FACE.deck, TOP_FACE.deckMean, TOP_FACE.deckAlt].map((t) => [t.albedo, t.target])).toEqual([['#E1B17B', '#F0BC82'], ['#BD8D59', '#C9965E'], ['#976B39', '#A1723C']]);
    expect([TOP_FACE.deckPirate, TOP_FACE.deckMeanPirate, TOP_FACE.deckAltPirate].map((t) => [t.albedo, t.target])).toEqual([['#89664B', '#926D4F'], ['#67462D', '#6E4B30'], ['#452811', '#4A2B12']]);
    expect(L(TOP_FACE.deck.target) - L('#C9965E')).toBeCloseTo(14, 0);
    expect(L(TOP_FACE.deckAlt.target) - L('#C9965E')).toBeCloseTo(-14, 0);
    expect(L(TOP_FACE.deckPirate.target) - L('#6E4B30')).toBeCloseTo(14, 0);
    expect(L(TOP_FACE.deckAltPirate.target) - L('#6E4B30')).toBeCloseTo(-14, 0);
    const byte = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
    for (const look of [SHIP_LOOKS.player, SHIP_LOOKS.pirate, SHIP_LOOKS.merchant]) {
      expect(look.deckMid).toBe(look.deckLod1);
      for (let i = 0; i < 3; i++) expect(Math.abs(byte(look.deckMid!, i) - (byte(look.deck, i) + byte(look.deckAlt, i)) / 2)).toBeLessThanOrEqual(1);
    }
    expect([SHIP_LOOKS.player.deck, SHIP_LOOKS.player.deckAlt, SHIP_LOOKS.merchant.deck, SHIP_LOOKS.merchant.deckAlt]).toEqual([TOP_FACE.deck.albedo, TOP_FACE.deckAlt.albedo, TOP_FACE.deck.albedo, TOP_FACE.deckAlt.albedo]);
    expect([SHIP_LOOKS.pirate.deck, SHIP_LOOKS.pirate.deckAlt]).toEqual([TOP_FACE.deckPirate.albedo, TOP_FACE.deckAltPirate.albedo]);
  });

  test('D36 en el Capitán (§8.2.2): sus tablas siguen a ±7 de L* de #6E4B30, alternas y sin deck.mid', () => {
    expect(L(TOP_FACE.deckD36Pirate.target) - L('#6E4B30')).toBeCloseTo(7, 0);
    expect(L(TOP_FACE.deckAltD36Pirate.target) - L('#6E4B30')).toBeCloseTo(-7, 0);
    const look = shipLook(SHIP_RECIPES.captain);
    expect([look.deck, look.deckMid, look.deckAlt, look.deckLod1]).toEqual([TOP_FACE.deckD36Pirate.albedo, null, TOP_FACE.deckAltD36Pirate.albedo, '#67462D']);
  });

  test('D36 en la Cañonera (§8.4): sus tablas siguen a ±7 de L* de #9A8466, alternas y sin deck.mid, y la media lisa en LOD1', () => {
    expect(L(TOP_FACE.deckGunboat.target) - L('#9A8466')).toBeCloseTo(7, 0);
    expect(L(TOP_FACE.deckAltGunboat.target) - L('#9A8466')).toBeCloseTo(-7, 0);
    expect(TOP_FACE.deckMeanGunboat).toEqual({ albedo: '#907C61', target: '#9A8466' });
    const look = shipLook(SHIP_RECIPES.gunboat);
    expect([look.deck, look.deckMid, look.deckAlt, look.deckLod1]).toEqual([TOP_FACE.deckGunboat.albedo, null, TOP_FACE.deckAltGunboat.albedo, '#907C61']);
  });

  test('D40: tonos de lona (§4.2): L* 96,1 / 86,2 / 76,1 en el jugador y 31,2 / 20,0 / 7,5 en el pirata; sail.mid, punto medio en sRGB', () => {
    expect([SHIP_LOOKS.player.sail, SHIP_LOOKS.player.sailMid, SHIP_LOOKS.player.sailAlt]).toEqual(['#FBF3E3', '#DED7C8', '#C2BBAC']);
    expect([SHIP_LOOKS.pirate.sail, SHIP_LOOKS.pirate.sailMid, SHIP_LOOKS.pirate.sailAlt]).toEqual(['#4A494D', '#303033', '#171619']);
    expect([SHIP_LOOKS.player.sail, SHIP_LOOKS.player.sailMid!, SHIP_LOOKS.player.sailAlt].map((h) => Math.round(L(h) * 10) / 10)).toEqual([96.1, 86.2, 76.1]);
    expect([SHIP_LOOKS.pirate.sail, SHIP_LOOKS.pirate.sailMid!, SHIP_LOOKS.pirate.sailAlt].map((h) => Math.round(L(h) * 10) / 10)).toEqual([31.2, 20, 7.5]);
    const byte = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
    for (const look of [SHIP_LOOKS.player, SHIP_LOOKS.pirate]) {
      for (let i = 0; i < 3; i++) expect(Math.abs(byte(look.sailMid!, i) - (byte(look.sail, i) + byte(look.sailAlt, i)) / 2)).toBeLessThanOrEqual(1);
    }
    // El mercante no cambia (D9): 2 tonos alternos
    expect([SHIP_LOOKS.merchant.sail, SHIP_LOOKS.merchant.sailMid, SHIP_LOOKS.merchant.sailAlt]).toEqual(['#EADFC6', null, '#D9CEB6']);
  });

  test('D40 (O-8): sail.lod1 = media lineal de los tonos de LOD0 (±1/255) y cubierta de LOD1 = albedo de la media de las tablas', () => {
    const mean = (hexes: string[]) => {
      const cs = hexes.map((h) => new THREE.Color(h)); // lineal
      return new THREE.Color(cs.reduce((a, c) => a + c.r, 0) / cs.length, cs.reduce((a, c) => a + c.g, 0) / cs.length, cs.reduce((a, c) => a + c.b, 0) / cs.length).getHexString();
    };
    const near = (a: string, b: string) => [0, 1, 2].every((i) => Math.abs(parseInt(a.slice(2 * i, 2 * i + 2), 16) - parseInt(b.slice(1 + 2 * i, 3 + 2 * i), 16)) <= 1);
    expect(near(mean([SHIP_LOOKS.player.sail, SHIP_LOOKS.player.sailMid!, SHIP_LOOKS.player.sailAlt]), SHIP_LOOKS.player.sailLod1)).toBe(true);
    expect(near(mean([SHIP_LOOKS.pirate.sail, SHIP_LOOKS.pirate.sailMid!, SHIP_LOOKS.pirate.sailAlt]), SHIP_LOOKS.pirate.sailLod1)).toBe(true);
    expect(near(mean([SHIP_LOOKS.merchant.sail, SHIP_LOOKS.merchant.sailAlt]), SHIP_LOOKS.merchant.sailLod1)).toBe(true);
    expect([SHIP_LOOKS.player.sailLod1, SHIP_LOOKS.pirate.sailLod1, SHIP_LOOKS.merchant.sailLod1]).toEqual(['#E0D9C9', '#353438', '#E2D7BE']);
    expect([TOP_FACE.deckMean.albedo, TOP_FACE.deckMeanPirate.albedo]).toEqual(['#BD8D59', '#67462D']);
    expect([SHIP_LOOKS.player.deckLod1, SHIP_LOOKS.merchant.deckLod1, SHIP_LOOKS.pirate.deckLod1]).toEqual(['#BD8D59', '#BD8D59', '#67462D']);
  });

  test('§8.2.1: el orden de tonos es determinista, sin vecinos iguales y con cada tono en ⌊n/3⌋–⌈n/3⌉ paños', () => {
    for (const id of ['ship_sloop', 'ship_frigate', 'npc_pirate']) {
      for (let sail = 0; sail < 12; sail++) {
        for (let n = 1; n <= 30; n++) {
          const t = clothTones(id, sail, n);
          expect(t).toEqual(clothTones(id, sail, n));
          expect(t).toHaveLength(n);
          for (let i = 1; i < n; i++) expect(t[i]).not.toBe(t[i - 1]);
          for (const c of [0, 1, 2]) {
            const k = t.filter((v) => v === c).length;
            expect(k === Math.floor(n / 3) || k === Math.ceil(n / 3)).toBe(true);
          }
          if (n === 30) expect(clothTones(id, sail, 12)).toEqual(t.slice(0, 12)); // un prefijo no depende de n
        }
      }
    }
  });

  // §8.2.2 (D62): con cualquier elección del hash siempre queda al menos una permutación que cumple (i)–(iv). Se recorren
  // todas las ramas (no solo las que elige el hash) para la cubierta (s = 0, trancanil) y las tapas, hasta 24 tablas
  test('§8.2.2: las reglas (i)–(iv) siempre dejan alguna permutación, y deckTones cumple AS-V22 (a) con cualquier clave', () => {
    const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const main of [true, false]) {
      for (let n = main ? 4 : 2; n <= 24; n++) {
        const m = main ? n - 2 : n;
        let leaves = 0;
        const walk = (len: number, prev: number, prevPerm: number) => {
          if (len >= m) { leaves++; return; }
          const left = m - len;
          const ok = PERMS.flatMap((p, i) => (p[0] !== prev && i !== prevPerm && (left !== 2 || (p[0] !== 1 && p[1] !== 1)) && !(main && left <= 3 && p[left - 1] === 1) ? [i] : []));
          expect(ok.length).toBeGreaterThan(0);
          for (const i of ok) walk(len + Math.min(3, left), PERMS[i][Math.min(3, left) - 1], i);
        };
        walk(0, main ? 1 : -1, -1);
        expect(leaves).toBeGreaterThan(0);
      }
    }
    for (const id of [...Object.values(SHIP_RECIPES).map((r) => r.assetId), 'npc_test_a', 'npc_test_b']) {
      for (let s = 0; s < 4; s++) {
        for (let n = s === 0 ? 4 : 2; n <= 24; n++) {
          const t = deckTones(id, s, n);
          expect(t).toHaveLength(n);
          for (let j = 1; j < n; j++) expect(t[j]).not.toBe(t[j - 1]);
          const inner = s === 0 ? t.slice(1, -1) : t;
          if (s === 0) expect([t[0], t[n - 1]]).toEqual([1, 1]);
          const m = inner.length;
          for (const c of [0, 1, 2]) expect([Math.floor(m / 3), Math.ceil(m / 3)]).toContain(inner.filter((v) => v === c).length);
          if (m % 3 === 2) expect(inner.filter((v) => v === 0).length).toBe(inner.filter((v) => v === 2).length);
          for (let g = 0; 3 * g + 6 <= m; g++) expect(inner.slice(3 * g + 3, 3 * g + 6)).not.toEqual(inner.slice(3 * g, 3 * g + 3));
        }
      }
    }
  });
});

describe('Islas y props procedurales', () => {
  const islands = buildIslands(ISLANDS);

  test('AS-V16: el radio visual en la flotación de cada columna de la playa está entre 0,94r y 1,00r', () => {
    for (const island of ISLANDS) {
      const radii = islands.waterlineRadii[island.id];
      expect(radii.length).toBeGreaterThanOrEqual(12);
      for (const r of radii) {
        expect(r).toBeGreaterThanOrEqual(0.94 * island.radius - 1e-9);
        expect(r).toBeLessThanOrEqual(island.radius + 1e-9);
      }
    }
  });

  // D7: "lo que parece sólido es sólido": nada por encima del agua fuera de r + 0,5 m de su isla
  const outside = (x: number, z: number) => Math.min(...ISLANDS.map((i) => Math.hypot(x - i.x, z - i.z) - i.radius));

  test('AS-V16 (D7): ningún vértice sobre el agua de islas, rocas, muelles y pueblo queda fuera de r + 0,5 m', () => {
    const pos = islands.geometry.getAttribute('position');
    let worst = -Infinity;
    for (let v = 0; v < pos.count; v++) {
      if (pos.getY(v) <= 0) continue;
      worst = Math.max(worst, outside(pos.getX(v), pos.getZ(v)));
    }
    expect(worst).toBeLessThanOrEqual(0.5);
  });

  test('AS-V16 (D7): ninguna hoja ni tronco de palmera sobre el agua queda fuera de r + 0,5 m', () => {
    const palm = buildPalmGeometry().getAttribute('position');
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let worst = -Infinity;
    for (const p of islands.palms) {
      m.compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rotY, 0)), new THREE.Vector3().setScalar(p.scale));
      for (let i = 0; i < palm.count; i++) {
        v.fromBufferAttribute(palm, i).applyMatrix4(m);
        if (v.y > 0) worst = Math.max(worst, outside(v.x, v.z));
      }
    }
    expect(worst).toBeLessThanOrEqual(0.5);
  });

  test('§5: islas ≤ 900 triángulos, puerto ≤ 2 000, todo fusionado en una geometría', () => {
    for (const island of ISLANDS) {
      expect(islands.triangles[island.id]).toBeLessThanOrEqual(island.id === 'PORT' ? 2000 : 900);
    }
    expect(islands.geometry.groups).toHaveLength(0);
  });

  test('§5: palmera ≤ 100, boya ≤ 48 y caja de restos ≤ 48 triángulos', () => {
    expect(tris(buildPalmGeometry())).toBeLessThanOrEqual(100);
    expect(tris(buildBuoyGeometry())).toBeLessThanOrEqual(48);
    expect(tris(buildLootGeometry())).toBeLessThanOrEqual(48);
  });
});

// AC-200 e (ART-DIRECTION §8.6, «Mientras se descargan»): con el mapa de la 1.1, mientras no llega el modelo de una isla, su
// misma unión de círculos en versión sencilla, la playa y la meseta de §9.1 en cada círculo, sin props. Nunca con las formas
// de la 1.0: lo que se ve es lo que choca (AC-199)
describe('Versión sencilla de las islas del mapa de la 1.1 (AC-200 e)', () => {
  const circles = MAP_1_1.islands;
  const simple = buildIslands(circles, { simple: true });

  test('sin props: ni palmeras ni pueblo, y en cada círculo solo la playa y la meseta (3n + 3(n − 2) triángulos)', () => {
    expect(simple.palms).toEqual([]);
    for (const c of circles) {
      const n = Math.min(24, Math.max(12, Math.round(c.radius / 2.5)));
      expect([c.id, simple.triangles[c.id]]).toEqual([c.id, 3 * n + 3 * (n - 2)]);
    }
    expect(simple.geometry.groups).toHaveLength(0);
  });

  test('AC-199 a: la playa en la flotación de cada círculo está entre 0,94r y r, y nada sobre el agua sale de su unión', () => {
    for (const c of circles) for (const r of simple.waterlineRadii[c.id]) expect(r).toBeGreaterThanOrEqual(0.94 * c.radius - 1e-9), expect(r).toBeLessThanOrEqual(c.radius + 1e-9);
    const pos = simple.geometry.getAttribute('position');
    let worst = -Infinity;
    for (let v = 0; v < pos.count; v++) {
      if (pos.getY(v) <= 0) continue;
      worst = Math.max(worst, Math.min(...circles.map((c) => Math.hypot(pos.getX(v) - c.x, pos.getZ(v) - c.z) - c.radius)));
    }
    expect(worst).toBeLessThanOrEqual(0);
  });

  // ASSET-SPEC §9.8 :707: la tapa de la ciudad este, la ciudad oeste y el muelle este, en empedrado; el resto, en hierba. El
  // centro de la tapa de cada meseta es el vértice a y = 1,8 a menos de 0,1r del centro del círculo (la meseta se desplaza ≤ 0,06r)
  const capColor = (build: ReturnType<typeof buildIslands>, c: { x: number; z: number; radius: number }) => {
    const pos = build.geometry.getAttribute('position');
    const col = build.geometry.getAttribute('color');
    const got = new Set<string>();
    for (let v = 0; v < pos.count; v++) {
      if (Math.abs(pos.getY(v) - 1.8) > 1e-4 || Math.hypot(pos.getX(v) - c.x, pos.getZ(v) - c.z) > 0.1 * c.radius) continue;
      got.add(new THREE.Color(col.getX(v), col.getY(v), col.getZ(v)).getHexString());
    }
    return [...got];
  };

  test('AC-200 e: en el puerto, la tapa de los 3 círculos de la ciudad y del muelle este va en empedrado, elegidos por centro y radio', () => {
    expect(PORT_PAVED_COLOR).toBe('#8E7A5B'); // albedo de ux (r11 444a870, ASSET-SPEC :707)
    const cobble = new THREE.Color(PORT_PAVED_COLOR).getHexString();
    const grass = new THREE.Color(TOP_FACE.grass.albedo).getHexString();
    const port = circles.filter((c) => c.id.split('.')[0] === 'PORT');
    expect(port).toHaveLength(7);
    const paved = (c: { x: number; z: number; radius: number }) => PORT_PAVED_CIRCLES.some(([x, z, r]) => c.x === x && c.z === z && c.radius === r);
    expect(port.filter(paved).map((c) => [c.x, c.z, c.radius])).toEqual(PORT_PAVED_CIRCLES);
    for (const c of port) expect([c.id, capColor(simple, c)]).toEqual([c.id, [paved(c) ? cobble : grass]]);
    // Fuera de la versión sencilla, la tapa del puerto sigue en hierba
    const full = buildIslands(port);
    for (const c of port.filter(paved)) expect([c.id, capColor(full, c)]).toEqual([c.id, [grass]]);
  });

  test('sin la opción, las islas de la 1.0 conservan sus props (palmeras y pueblo)', () => {
    expect(buildIslands(ISLANDS).palms.length).toBeGreaterThan(0);
    expect(buildIslands(ISLANDS).triangles.PORT).toBeGreaterThan(buildIslands(ISLANDS, { simple: true }).triangles.PORT);
  });
});

// D102 (ART-DIRECTION; BACKLOG AC-227 e): sin familia, la Goleta y el Navío se ven con las recetas de ASSET-SPEC §8.4 (D64), las
// de `scripts/ux/laminas/code/export-sin-familia.ts`, y no con la Balandra. Los triángulos son los medidos en la lámina, más los
// 4 de LOD1 de la relinga de la Goleta (D107: 214 + 4)
describe('D102: la Goleta y el Navío sin familia', () => {
  test.each([
    ['schooner', 'ship_schooner', [1179, 218]],
    ['line', 'ship_line', [3152, 474]]
  ] as const)('%s: su receta (%s) con los triángulos de la lámina', (classId, assetId, triangles) => {
    const model = getShipModel(classId);
    expect([model.recipe.assetId, model.triangles]).toEqual([assetId, triangles]);
  });

  test('el Navío lleva 2 franjas de portas (S6): 5 portas por banda en cada una, a su altura; la Goleta, 1', () => {
    const portRows = (classId: string) => {
      const model = getShipModel(classId);
      const look = shipLook(model.recipe);
      const pos = model.lods[0].getAttribute('position');
      const color = model.lods[0].getAttribute('color');
      const c = new THREE.Color(look.gunport);
      const rows = new Map<string, number>();
      for (let t = 0; t < pos.count / 3; t++) {
        const v = 3 * t;
        if (Math.abs(c.r - color.getX(v)) + Math.abs(c.g - color.getY(v)) + Math.abs(c.b - color.getZ(v)) >= 1e-4 || pos.getX(v) <= 0) continue;
        const ys = [pos.getY(v), pos.getY(v + 1), pos.getY(v + 2)];
        const y = ((Math.min(...ys) + Math.max(...ys)) / 2).toFixed(2); // el centro de la porta: cada triángulo del quad va de abajo arriba
        rows.set(y, (rows.get(y) ?? 0) + 1);
      }
      return rows;
    };
    const line = portRows('line');
    expect(line.size).toBe(2); // 2 triángulos por porta: 10 por fila y banda
    expect([...line.values()]).toEqual([10, 10]);
    expect(portRows('schooner').size).toBe(1);
  });

  test('una clase sin receta sigue con la de la Balandra', () => {
    expect(getShipModel('desconocida').recipe.assetId).toBe('ship_sloop');
  });
});

// D107 (ART-DIRECTION, fila D107; H-D106-1 de la adenda de QA-78; lámina docs/game/art/D107-goleta-relinga.png, aprobada por
// Jonattan el 2026-11-16 a las 15:16:17Z): la relinga de la Goleta sin familia. Con el balanceo, el palo mayor dejaba de asomar
// entre las 2 cangrejas y se fundían en una sola vela, como la del Bergantín. Es una franja de 0,4 m del color de los palos en
// la baluma (C→D) de la cangreja de trinquete, por las 2 caras (a ±0,05 m del plano C-D-M), solo en LOD1: 4 triángulos fuera de
// los rangos de vela (no es lona: AS-V14, AD-10 y AS-V21 no la cuentan). La geometría es la de `band()` en
// `scripts/ux/barcos/relinga_d107.py`, sobre los 5 vértices del abanico de `fanSail` (A y B en el grátil, C el pico, D el puño
// de escota, M la panza), elegidos con el mismo filtro que su `fore_gaff()`
describe('D107: la relinga de la Goleta sin familia, en LOD1', () => {
  const model = getShipModel('schooner');
  const lod1 = model.lods[1];
  const pos = lod1.getAttribute('position');
  const col = lod1.getAttribute('color');
  const vtx = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
  // La cangreja de trinquete: el rango de vela de 4 triángulos con el centro entre el palo mayor (z = −3,3) y el trinquete (z = 4,0)
  // y por debajo de la gavia (y = 14,6)
  const fan = model.sails[1].find(([a, b]) => {
    if (b - a !== 4) return false;
    const c = new THREE.Vector3();
    for (let i = 3 * a; i < 3 * b; i++) c.add(vtx(i));
    c.divideScalar(3 * (b - a));
    return c.y < 14.4 && c.z > -3.0 && c.z < 3.7;
  })!;
  const corners = () => {
    const uniq: THREE.Vector3[] = [];
    for (let i = 3 * fan[0]; i < 3 * fan[1]; i++) if (!uniq.some((u) => u.distanceTo(vtx(i)) < 1e-4)) uniq.push(vtx(i));
    const luff = uniq.filter((u) => Math.abs(u.x) < 1e-3).sort((p, q) => p.y - q.y);
    const rest = uniq.filter((u) => Math.abs(u.x) >= 1e-3).sort((p, q) => p.z - q.z);
    const [C, D] = rest.slice(0, 2).sort((p, q) => q.y - p.y);
    return { count: uniq.length, luffCount: luff.length, A: luff[0], B: luff[1], C, D, M: rest[2] };
  };
  // band() de relinga_d107.py: el cuadrilátero de ancho w dentro de la vela, pegado a la baluma C→D, en el plano C-D-M y a ±off de él
  const band = ({ A, B, C, D, M }: ReturnType<typeof corners>, w = 0.4, off = 0.05) => {
    const n = D.clone().sub(C).cross(M.clone().sub(C)).normalize();
    const uC = B.clone().sub(C).normalize();
    const uD = A.clone().sub(D).normalize();
    const e = D.clone().sub(C).normalize();
    const perp = n.clone().cross(e);
    if (perp.dot(M.clone().sub(C)) < 0) perp.negate();
    const qC = C.clone().addScaledVector(uC, w / Math.max(uC.dot(perp), 1e-6));
    const qD = D.clone().addScaledVector(uD, w / Math.max(uD.dot(perp), 1e-6));
    return [off, -off].flatMap((o) => {
      const [a, b, c, d] = [C, D, qD, qC].map((p) => p.clone().addScaledVector(n, o));
      return [a, b, c, a, c, d];
    });
  };
  const fingerprint = (arrays: Float32Array[]) => {
    const h = createHash('sha256');
    for (const a of arrays) h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    return h.digest('hex');
  };
  const withoutTriangles = (g: THREE.BufferGeometry, from: number, to: number) =>
    (['position', 'color', 'normal'] as const).map((name) => {
      const a = g.getAttribute(name).array as Float32Array;
      return Float32Array.from([...a.subarray(0, 9 * from), ...a.subarray(9 * to)]);
    });

  test('la cangreja de trinquete de LOD1 es el abanico de 5 vértices de relinga_d107.fore_gaff (A y B en el grátil)', () => {
    expect(fan).toBeDefined();
    const { count, luffCount } = corners();
    expect([count, luffCount]).toEqual([5, 2]);
  });

  test('4 triángulos del color de los palos justo detrás del abanico, con la geometría de relinga_d107.band (2 caras)', () => {
    const want = band(corners());
    const mast = new THREE.Color(shipLook(model.recipe).mast);
    const got = Array.from({ length: 12 }, (_, k) => vtx(3 * fan[1] + k));
    expect(got.map((p, k) => p.distanceTo(want[k])).every((d) => d < 1e-4)).toBe(true);
    for (let k = 0; k < 12; k++) {
      const i = 3 * fan[1] + k;
      expect([col.getX(i), col.getY(i), col.getZ(i)].map((c, j) => Math.abs(c - [mast.r, mast.g, mast.b][j]) < 1e-4)).toEqual([true, true, true]);
    }
    // 0,4 m de ancho, medido como en el script: en perpendicular a la baluma dentro del plano C-D-M (el borde de dentro va hacia
    // B y A, que quedan fuera de ese plano por la panza, así que la distancia en el espacio sale algo mayor)
    const { C, D, M } = corners();
    const n = D.clone().sub(C).cross(M.clone().sub(C)).normalize();
    const perp = n.clone().cross(D.clone().sub(C).normalize());
    if (perp.dot(M.clone().sub(C)) < 0) perp.negate();
    for (const k of [2, 5]) expect(got[k].clone().sub(C).dot(perp)).toBeCloseTo(0.4, 6); // qD y qC de la 1.ª cara
  });

  test('no es lona: ningún rango de vela de LOD1 contiene esos 4 triángulos', () => {
    expect(model.sails[1].filter(([a, b]) => a < fan[1] + 4 && b > fan[1])).toEqual([]);
  });

  test('LOD1 sin esos 4 triángulos es el de antes, y LOD0 no cambia (huella de position, color y normal)', () => {
    expect(fingerprint(withoutTriangles(lod1, fan[1], fan[1] + 4))).toBe('c96e99dfe04c1966450e629703c474e19d9d2b7560e18ab139cdd5e38669e3a7');
    expect(fingerprint((['position', 'color', 'normal'] as const).map((n) => model.lods[0].getAttribute(n).array as Float32Array))).toBe('73a2f16e825bbce261172ae968c3ed680440acc2e5c680cd9bafc218de07490c');
  });

  test('las otras clases no la llevan', () => {
    expect(Object.entries(SHIP_RECIPES).filter(([, r]) => r.masts.some((m) => m.gaff?.leech !== undefined)).map(([id]) => id)).toEqual(['schooner']);
  });
});
