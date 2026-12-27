// AS-V01…V13 de ASSET-SPEC §11 sobre un barco de la receta (§13) ya en public/models (stage-model.ts): una línea por
// comprobación con lo medido, y sale con 1 si alguna falla. Lee el GLB con el cargador del juego, así que lo que pasa aquí es lo
// que dibuja el juego. AS-V01 usa `gltf-transform validate`, que no es una dependencia del repo:
//   npx -y -p node@24 -p @gltf-transform/cli@4.5.1 -c 'tsx scripts/glb/validate-ship.ts <sb_id> <rig.json del generador>'
// El rig (scripts/ux/laminas/code/export-rig-*.ts) da la caja del casco y los sockets del procedural, para AS-V13
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { externalUris, fallbackProblems, readGlb } from './glb-fallback';

// [LOD0, LOD1, bytes]: el tope de los barcos de la receta (§13) y, si el GLB de la clase tiene fila propia en §5, también esa
const RECIPE = [5000, 1200, 400_000] as const;
const ROW: Record<string, readonly [number, number, number]> = { npc_pirate_gunboat: [2000, 700, 250_000], npc_pirate_captain: [2500, 800, 350_000], npc_merchant_galleon: [5000, 1200, 400_000] };
const EXTRAS = ['sb_version', 'sb_kind', 'sb_id', 'sb_length', 'sb_beam', 'sb_freeboard', 'sb_draft', 'sb_mast_height', 'sb_radius', 'sb_pick', 'sb_cannons_per_side', 'sb_lod_px'];
const ATTRIBUTES = 'COLOR_0,NORMAL,POSITION,TEXCOORD_0,_RIM_MASK';

type Json = Record<string, unknown>;
type Rig = { hullBox: [number[], number[]]; sockets: { port: number[][]; stbd: number[][]; smoke: number[]; fire: number[][]; label: number[]; wake: number[]; bow: number[] } };

const [id, rigFile] = process.argv.slice(2);
if (!id || !rigFile) {
  console.error('uso: tsx scripts/glb/validate-ship.ts <sb_id> <rig.json del generador>');
  process.exit(2);
}
const dir = path.join(__dirname, '..', '..', 'public', 'models');
const files = fs.readdirSync(dir).filter((f) => f.startsWith(`${id}.`) && f.endsWith('.glb'));
if (files.length !== 1) throw new Error(`${files.length} GLB de ${id} en public/models; se espera 1`);
const file = path.join(dir, files[0]);
const bytes = new Uint8Array(fs.readFileSync(file));
const { json } = readGlb(bytes);
const rig = JSON.parse(fs.readFileSync(rigFile, 'utf8')) as Rig;

let failed = 0;
const line = (check: string, ok: boolean, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASA ' : 'FALLA'} ${check}: ${detail}`);
};
const pct = (a: number, b: number) => `${(100 * (a / b - 1)).toFixed(2)} %`;
const f3 = (v: number[]) => `(${v.map((x) => x.toFixed(2)).join(', ')})`;

async function load(): Promise<THREE.Object3D> {
  (globalThis as unknown as { self?: unknown }).self ??= globalThis; // GLTFLoader crea la URL de la imagen con self.URL
  const ktx2 = { load: (_: string, onLoad: (t: THREE.Texture) => void) => onLoad(new THREE.CompressedTexture([], 1024, 1024)) } as unknown as KTX2Loader;
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2).parse(buffer, '/', (g) => resolve(g.scene), reject));
}

// La caja de los vértices de LOD0 con _RIM_MASK = 1 (sin el bauprés ni el mascarón, AS-V03) y la de toda la malla
function boxes(mesh: THREE.Mesh): { hull: THREE.Box3; all: THREE.Box3 } {
  const [p, rim] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute('_rim_mask')];
  const [hull, all, v] = [new THREE.Box3(), new THREE.Box3(), new THREE.Vector3()];
  for (let i = 0; i < p.count; i++) {
    all.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
    if (rim.getX(i) > 0.5) hull.expandByPoint(v);
  }
  return { hull, all };
}

async function main(): Promise<void> {
  const v01 = spawnSync('gltf-transform', ['validate', file], { encoding: 'utf8' });
  const text = `${v01.stdout ?? ''}${v01.stderr ?? ''}`;
  const codes = [...new Set(text.match(/\b[A-Z]+(?:_[A-Z0-9]+)+\b/g) ?? [])];
  // El validador no conoce KHR_texture_basisu y da por no usada la imagen de la KTX2, que solo enlaza esa extensión: con esa
  // imagen, el aviso es falso (lo dan todos los barcos con KTX2). Con cualquier otro objeto, falla
  const ktx2Images = ((json.textures ?? []) as { extensions?: { KHR_texture_basisu?: { source: number } } }[]).map((t) => `/images/${t.extensions?.KHR_texture_basisu?.source}`);
  const unused = text.split('\n').filter((l) => l.includes('UNUSED_OBJECT')).map((l) => l.match(/\/[a-zA-Z]+\/[\w/]+/)?.[0] ?? l);
  const reallyUnused = unused.filter((u) => !ktx2Images.includes(u));
  const clean = v01.status === 0 && text.includes('No errors found.');
  line('AS-V01', clean && !reallyUnused.length, v01.error ? String(v01.error) : `glTF-Validator, ${clean ? '0 errores' : 'CON errores'}; objetos sin usar: ${reallyUnused.join(', ') || 'ninguno'}; códigos de aviso: ${codes.join(', ') || 'ninguno'}`);

  const root = (await load()).children[0];
  root.updateMatrixWorld(true);
  const e = root.userData as Record<string, never> & { sb_length: number; sb_beam: number; sb_draft: number; sb_cannons_per_side: number };
  const at = (name: string) => root.children.find((c) => c.name === name);
  const pos = (name: string) => at(name)!.position.toArray();
  const identity = root.position.lengthSq() === 0 && root.quaternion.angleTo(new THREE.Quaternion()) === 0 && root.scale.equals(new THREE.Vector3(1, 1, 1));
  line('AS-V02', root.name === id && files[0].split('.')[0] === id && identity, `raíz «${root.name}», archivo ${files[0]}, transform ${identity ? 'identidad' : 'NO identidad'}`);

  const [lod0, lod1] = [0, 1].map((n) => at(`${id}_lod${n}`) as THREE.Mesh);
  const { hull, all } = boxes(lod0);
  const size = hull.getSize(new THREE.Vector3());
  const missing = EXTRAS.filter((k) => !(k in e));
  const near = (a: number, b: number) => Math.abs(a / b - 1) <= 0.02;
  line('AS-V03', !missing.length && near(size.z, e.sb_length) && near(size.x, e.sb_beam), `extras ${missing.length ? `SIN ${missing.join(', ')}` : 'completos'}; casco de ${size.z.toFixed(2)} × ${size.x.toFixed(2)} m (${pct(size.z, e.sb_length)} y ${pct(size.x, e.sb_beam)}; ±2 %)`);
  line('AS-V04', pos('socket_bow')[2] > 0 && pos('socket_wake')[2] < 0 && all.max.z > Math.abs(all.min.z), `proa z ${pos('socket_bow')[2]}, estela z ${pos('socket_wake')[2]}, malla de z ${all.min.z.toFixed(2)} a ${all.max.z.toFixed(2)}`);
  const c = hull.getCenter(new THREE.Vector3());
  line('AS-V05', all.min.y >= -(e.sb_draft + 0.05) && hull.min.y < 0 && hull.max.y > 0 && Math.hypot(c.x, c.z) <= 0.05 * e.sb_length, `y mínima ${all.min.y.toFixed(3)} (≥ ${(-(e.sb_draft + 0.05)).toFixed(2)}); centro del casco a ${Math.hypot(c.x, c.z).toFixed(3)} m (≤ ${(0.05 * e.sb_length).toFixed(2)})`);

  const guns = (side: 'port' | 'stbd') => root.children.filter((o) => o.name.startsWith(`socket_cannon_${side}_`)).sort((a, b) => a.name.localeCompare(b.name));
  const rest = ['socket_smoke', 'socket_fire_01', 'socket_fire_02', 'socket_fire_03', 'socket_label', 'socket_wake', 'socket_bow'].filter((n) => !at(n));
  const okSide = (side: 'port' | 'stbd', sign: number) => {
    const g = guns(side);
    return g.length === e.sb_cannons_per_side && g.every((o, i) => o.name.endsWith(String(i + 1).padStart(2, '0')) && sign * o.position.x > 0 && (i === 0 || o.position.z > g[i - 1].position.z));
  };
  line('AS-V06', okSide('port', 1) && okSide('stbd', -1) && !rest.length, `${guns('port').length} + ${guns('stbd').length} cañones (${e.sb_cannons_per_side} por banda), z ${guns('port').map((o) => o.position.z.toFixed(1)).join(' · ')}; resto de sockets ${rest.length ? `SIN ${rest.join(', ')}` : 'completos'}`);
  const out = (o: THREE.Object3D, sign: number) => sign * new THREE.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())).x;
  const worst = Math.min(...guns('port').map((o) => out(o, 1)), ...guns('stbd').map((o) => out(o, -1)));
  line('AS-V07', worst >= 0.99, `el peor socket de cañón mira hacia fuera con ${worst.toFixed(4)} (≥ 0,99)`);

  const tris = [lod0, lod1].map((m) => (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count) / 3);
  line('AS-V08', tris[0] <= RECIPE[0] && tris[1] <= RECIPE[1], `${tris.join(' / ')} triángulos; tope de la receta (§13) ${RECIPE[0]} / ${RECIPE[1]}`);
  const row = ROW[id];
  if (row) console.log(`${tris[0] <= row[0] && tris[1] <= row[1] ? '  NOTA' : '  OJO '} AS-V08, su fila de §5 (${row[0]} / ${row[1]}): LOD0 ${pct(tris[0], row[0])}, LOD1 ${pct(tris[1], row[1])}`);

  const meshes = json.meshes as { primitives: { attributes: Json }[] }[];
  const attributes = [...new Set(meshes.flatMap((m) => m.primitives.map((p) => Object.keys(p.attributes).sort().join(','))))];
  const materials = (json.materials ?? []) as { alphaMode?: string }[];
  const rims = new Set<number>();
  for (const m of [lod0, lod1]) for (let a = m.geometry.getAttribute('_rim_mask'), i = 0; i < a.count; i++) rims.add(a.getX(i));
  const single = meshes.length === 2 && meshes.every((m) => m.primitives.length === 1) && materials.length === 1 && (materials[0].alphaMode ?? 'OPAQUE') === 'OPAQUE';
  line('AS-V09', single && attributes.length === 1 && attributes[0] === ATTRIBUTES && [...rims].every((r) => r === 0 || r === 1), `${meshes.length} mallas de 1 primitiva, ${materials.length} material ${materials[0].alphaMode ?? 'OPAQUE'}; atributos ${attributes.join(' | ')}; _RIM_MASK ∈ {${[...rims].sort().join(', ')}}`);

  const beside = (uri: string) => (fs.existsSync(path.join(dir, uri)) ? new Uint8Array(fs.readFileSync(path.join(dir, uri))) : null);
  const problems = fallbackProblems(bytes, { external: beside, id });
  const uris = externalUris(bytes);
  line('AS-V10', !problems.length && (json.textures as unknown[]).length === 1, problems.join('; ') || `1 textura, KTX2 aparte (${uris.join(', ')}) con todos sus mipmaps y respaldo con el lado de la tabla`);
  const ktx2 = uris.reduce((n, u) => n + (beside(u)?.byteLength ?? 0), 0);
  const total = bytes.byteLength + ktx2;
  line('AS-V11', total <= (row ?? RECIPE)[2], `GLB ${bytes.byteLength} B + KTX2 ${ktx2} B = ${total} B (≤ ${(row ?? RECIPE)[2]})`);
  const nodes = json.nodes as { camera?: number; skin?: number; extensions?: Json }[];
  const banned = [json.cameras && 'cámaras', json.skins && 'skins', json.animations && 'animaciones', nodes.some((n) => n.extensions?.KHR_lights_punctual) && 'luces', meshes.some((m) => m.primitives.some((p) => (p as { targets?: unknown }).targets)) && 'morph targets'].filter(Boolean);
  line('AS-V12', !banned.length, banned.join(', ') || '0 cámaras, luces, skins, morph targets y animaciones');

  // AS-V13 con la excepción de los barcos de la receta: la caja del casco a ±2 % de la del procedural; los sockets salen del
  // GLB, así que su distancia al procedural solo se anota
  const [min, max] = rig.hullBox;
  const proc = [max[2] - min[2], max[0] - min[0]];
  const pairs: [string, number[]][] = [...rig.sockets.port.map((q, i): [string, number[]] => [`cannon_port_0${i + 1}`, q]), ...rig.sockets.fire.map((q, i): [string, number[]] => [`fire_0${i + 1}`, q]), ['smoke', rig.sockets.smoke], ['label', rig.sockets.label], ['wake', rig.sockets.wake], ['bow', rig.sockets.bow]];
  const far = pairs.map(([n, q]) => [n, new THREE.Vector3(...pos(`socket_${n}`)).distanceTo(new THREE.Vector3(...(q as [number, number, number])))] as const).filter(([, d]) => d > 0.2);
  line('AS-V13', near(size.z, proc[0]) && near(size.x, proc[1]), `casco frente al procedural ${pct(size.z, proc[0])} de eslora y ${pct(size.x, proc[1])} de manga (±2 %); sockets a más de 0,2 m, que salen del GLB: ${far.map(([n, d]) => `${n} ${d.toFixed(2)} m → ${f3(pos(`socket_${n}`))}`).join(', ') || 'ninguno'}`);
  console.log(failed ? `RESULTADO: ${failed} fallos` : 'RESULTADO: AS-V01…V13 sin fallos');
  process.exit(failed ? 1 : 0);
}
void main();
