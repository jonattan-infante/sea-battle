// O-333: los atributos de estilo de la 1.4 (el color y la forma de un halo en P_CONTACT; el núcleo, el aro y el brillo de una
// bala especial) llevan casi siempre su valor por defecto: la espuma y la bala rasa. Sin halos ni balas especiales no se
// marcan para subir (needsUpdate), y lo que dibuja la GPU es siempre lo que escribió la CPU.
// La «GPU» es un espejo de cada atributo que se actualiza como WebGLAttributes de three: el búfer entero la 1.ª vez; después,
// solo cuando cambia la versión, con sus updateRanges (o entero si no hay) y borrándolos al subir
import * as THREE from 'three';
import { BallLayer, BallStyle, ContactLayer } from '../balls';
import { halosOf } from '../powers';

class Gpu {
  private readonly copies = new Map<THREE.BufferAttribute, { data: Float32Array; version: number }>();
  uploads = new Map<string, number>();

  render(geometry: THREE.BufferGeometry): void {
    for (const [name, attr] of Object.entries(geometry.attributes) as [string, THREE.BufferAttribute][]) {
      if (name === 'position') continue;
      const array = attr.array as Float32Array;
      const copy = this.copies.get(attr);
      if (!copy) {
        this.copies.set(attr, { data: array.slice(), version: attr.version });
        continue;
      }
      if (copy.version === attr.version) continue;
      copy.version = attr.version;
      this.uploads.set(name, (this.uploads.get(name) ?? 0) + 1);
      if (attr.updateRanges.length === 0) copy.data.set(array);
      else for (const r of attr.updateRanges) copy.data.set(array.subarray(r.start, r.start + r.count), r.start);
      attr.clearUpdateRanges();
    }
  }

  // Lo que dibuja la GPU (las primeras `count` instancias) es lo que escribió la CPU
  expectDrawn(geometry: THREE.InstancedBufferGeometry): void {
    for (const [name, attr] of Object.entries(geometry.attributes) as [string, THREE.BufferAttribute][]) {
      if (name === 'position') continue;
      const n = geometry.instanceCount * attr.itemSize;
      expect({ name, data: Array.from(this.copies.get(attr)!.data.subarray(0, n)) }).toEqual({ name, data: Array.from((attr.array as Float32Array).subarray(0, n)) });
    }
  }

  count(name: string): number {
    return this.uploads.get(name) ?? 0;
  }
}

const color = new THREE.Color('#3FE0D0');
const style: BallStyle = { core: new THREE.Color('#FF6A1F'), rim: new THREE.Color('#FFD27A'), size: 1, glowScale: 1.9, glowAlpha: 0.45 };

describe('O-333: P_CONTACT sube el color y la forma de los halos solo cuando hacen falta', () => {
  function frame(layer: ContactLayer, gpu: Gpu, foam: number, halos = 0) {
    layer.begin();
    for (let i = 0; i < foam; i++) layer.push(i, i, 0.1 * i, 6, 20, 0.3);
    for (let i = 0; i < halos; i++) layer.pushHalo(i, -i, 0.2, 10, 3, 0.4, 0.22, color, 0.75);
    layer.end();
    gpu.render(layer.mesh.geometry);
    gpu.expectDrawn(layer.mesh.geometry);
  }

  test('41 cascos sin poderes: la espuma se sube en cada frame; el estilo, nunca después de crear el búfer', () => {
    const layer = new ContactLayer(96, '#FFFFFF', 2);
    const gpu = new Gpu();
    frame(layer, gpu, 41); // crea los búferes
    for (let i = 0; i < 60; i++) frame(layer, gpu, 41);
    expect(gpu.count('aFlat')).toBe(60);
    expect(gpu.count('aDims')).toBe(60);
    expect(gpu.count('aHalo')).toBe(0);
    expect(gpu.count('aColor')).toBe(0);
  });

  test('con halos se sube en cada frame; al acabar, 1 vez más para volver a la espuma, y luego nada', () => {
    const layer = new ContactLayer(96, '#FFFFFF', 2);
    const gpu = new Gpu();
    frame(layer, gpu, 41);
    frame(layer, gpu, 41);
    const base = gpu.count('aHalo');
    for (let i = 0; i < 10; i++) frame(layer, gpu, 41, 2);
    expect(gpu.count('aHalo') - base).toBe(10);
    frame(layer, gpu, 41);
    frame(layer, gpu, 41);
    frame(layer, gpu, 41);
    expect(gpu.count('aHalo') - base).toBe(11);
    expect(gpu.count('aColor') - base).toBe(11);
  });

  test('una partida: lo que dibuja la GPU es siempre lo escrito, con cascos que entran y salen y halos que van y vienen', () => {
    const layer = new ContactLayer(96, '#FFFFFF', 2);
    const gpu = new Gpu();
    let r = 7;
    const rnd = () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    let foam = 30;
    let halos = 0;
    for (let i = 0; i < 2000; i++) {
      const x = rnd();
      if (x < 0.05) foam = Math.floor(rnd() * 90);
      else if (x < 0.08) halos = rnd() < 0.5 ? 0 : Math.floor(rnd() * 6);
      frame(layer, gpu, foam, halos); // frame comprueba lo dibujado
    }
    expect(gpu.count('aHalo')).toBeLessThan(gpu.count('aFlat'));
  });
});

describe('O-333: las balas suben el núcleo, el aro y el brillo solo con balas especiales', () => {
  function frame(layer: BallLayer, gpu: Gpu, normal: number, special = 0) {
    layer.begin();
    for (let i = 0; i < normal; i++) layer.push(i, 2, i, 0.8, 0.3);
    for (let i = 0; i < special; i++) layer.push(-i, 3, i, 0.8, 0.3, style);
    layer.end(0.5, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));
    for (const mesh of [layer.balls, layer.shadows]) {
      gpu.render(mesh.geometry);
      gpu.expectDrawn(mesh.geometry);
    }
  }

  test('una andanada rasa: la posición se sube en cada frame; el estilo, nunca después de crear el búfer', () => {
    const layer = new BallLayer(96, '#2E2E30', '#FFE2B0');
    const gpu = new Gpu();
    frame(layer, gpu, 12);
    for (let i = 0; i < 60; i++) frame(layer, gpu, 12);
    expect(gpu.count('aBall')).toBe(60);
    for (const a of ['aCore', 'aRim', 'aStyle']) expect(gpu.count(a)).toBe(0);
  });

  test('con balas especiales se sube en cada frame, y 1 vez más al volver a la rasa', () => {
    const layer = new BallLayer(96, '#2E2E30', '#FFE2B0');
    const gpu = new Gpu();
    frame(layer, gpu, 12);
    for (let i = 0; i < 5; i++) frame(layer, gpu, 12, 6);
    for (let i = 0; i < 5; i++) frame(layer, gpu, 12);
    for (const a of ['aCore', 'aRim', 'aStyle']) expect(gpu.count(a)).toBe(6);
  });

  test('una partida: lo que dibuja la GPU es siempre lo escrito', () => {
    const layer = new BallLayer(96, '#2E2E30', '#FFE2B0');
    const gpu = new Gpu();
    let r = 11;
    const rnd = () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    let normal = 0;
    let special = 0;
    for (let i = 0; i < 2000; i++) {
      const x = rnd();
      if (x < 0.05) normal = Math.floor(rnd() * 60);
      else if (x < 0.08) special = rnd() < 0.6 ? 0 : Math.floor(rnd() * 30);
      frame(layer, gpu, normal, special);
    }
    expect(gpu.count('aCore')).toBeLessThan(gpu.count('aBall'));
  });
});

describe('O-333: halosOf no asigna memoria por barco y frame', () => {
  test('cada caso devuelve siempre el mismo array, congelado (los valores, en powers.test.ts)', () => {
    for (const [wind, powder] of [[0, 0], [1, 0], [0, 0.25], [1, 1]] as const) {
      const a = halosOf(wind, powder);
      expect(halosOf(wind, powder)).toBe(a);
      expect(Object.isFrozen(a)).toBe(true);
      for (const h of a) expect(Object.isFrozen(h)).toBe(true);
    }
  });
});
