// P_BALL, P_BALL_SHADOW y P_CONTACT (VFX-SPEC §0.2, §3, §8): instancias que la CPU reescribe cada frame.
// Las balas tienen tamaño constante en pantalla; la sombra en el agua es la que hace legible el arco.
import * as THREE from 'three';

// 1.4 (VFX-SPEC §17.4 y §17.5): cada bala lleva su núcleo, su aro, su tamaño y su brillo. La rasa, el núcleo #2E2E30 y el
// aro #FFE2B0; la calibrada, el aro hielo; la ligera, 5 px y el aro orquídea; con Pólvora, la «bala roja» con un brillo de
// 1,9 × su tamaño, #FF8A3D a α 0,45, en la misma instancia (el quad crece con el brillo)
const ballVertex = /* glsl */ `
attribute vec4 aBall; // x, y, z, alfa
attribute vec3 aCore;
attribute vec3 aRim;
attribute vec3 aStyle; // tamaño relativo, escala del brillo (1 sin brillo), α del brillo
uniform float uSizeM;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vCore;
varying vec3 vRim;
varying vec2 vGlow;
void main() {
  vec3 p = aBall.xyz + (uCamRight * position.x + uCamUp * position.y) * uSizeM * aStyle.x * aStyle.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vUv = position.xy * 2.0;
  vAlpha = aBall.w;
  vCore = aCore;
  vRim = aRim;
  vGlow = aStyle.yz;
}
`;

const ballFragment = /* glsl */ `
uniform vec3 uGlow;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vCore;
varying vec3 vRim;
varying vec2 vGlow;
void main() {
  float r = length(vUv) * vGlow.x; // 1 en el borde de la bala; hasta vGlow.x en el del brillo
  float aa = fwidth(r);
  float ball = 1.0 - smoothstep(1.0 - aa, 1.0, r);
  vec3 c = mix(vCore, vRim, smoothstep(0.7 - aa, 0.7 + aa, r));
  float glow = vGlow.x > 1.0 ? vGlow.y * (1.0 - smoothstep(1.0, vGlow.x, r)) : 0.0;
  float a = max(ball, glow) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(uGlow, c, ball), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const flatVertex = /* glsl */ `
attribute vec4 aFlat; // x, z, rumbo, alfa
attribute vec2 aDims; // ancho (X local), largo (Z local) en m
uniform float uY;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vec2 c = position.xy * aDims;
  float ca = cos(aFlat.z);
  float sa = sin(aFlat.z);
  vec3 p = vec3(aFlat.x + ca * c.x + sa * c.y, uY, aFlat.y - sa * c.x + ca * c.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vUv = position.xy * 2.0;
  vAlpha = aFlat.w;
}
`;

const shadowFragment = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
void main() {
  float r = length(vUv);
  float a = (1.0 - smoothstep(0.6, 1.0, r)) * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

// P_CONTACT: la espuma de contacto (§8) y, desde la 1.4, los halos de los poderes (§17.1, D131) en el mismo pool. aHalo:
// semiejes a (eslora) y b (manga) en m, ancho w del pico (en unidades de ρ) y el velo de dentro (× α0); a = 0 es espuma
const contactVertex = /* glsl */ `
attribute vec4 aFlat; // x, z, rumbo, alfa
attribute vec2 aDims; // ancho (X local), largo (Z local) en m
attribute vec4 aHalo;
attribute vec3 aColor;
uniform float uY;
varying vec2 vUv;
varying float vAlpha;
varying vec2 vLocal;
varying vec4 vHalo;
varying vec3 vColor;
void main() {
  vec2 c = position.xy * aDims;
  float ca = cos(aFlat.z);
  float sa = sin(aFlat.z);
  vec3 p = vec3(aFlat.x + ca * c.x + sa * c.y, uY, aFlat.y - sa * c.x + ca * c.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vUv = position.xy * 2.0;
  vAlpha = aFlat.w;
  vLocal = c;
  vHalo = aHalo;
  vColor = aColor;
}
`;

const contactFragment = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
varying vec2 vLocal;
varying vec4 vHalo;
varying vec3 vColor;
void main() {
  float a;
  if (vHalo.x <= 0.0) {
    float r = length(vUv);
    a = smoothstep(0.55, 0.8, r) * (1.0 - smoothstep(0.85, 1.0, r)) * vAlpha;
  } else {
    // α(ρ) = α0 · exp(−1,4 · ((ρ − 1) / w)²), más el velo de dentro (ρ < 1)
    float rho = length(vec2(vLocal.y / vHalo.x, vLocal.x / vHalo.y));
    float d = (rho - 1.0) / vHalo.z;
    a = min(1.0, vAlpha * (exp(-1.4 * d * d) + (rho < 1.0 ? vHalo.w : 0.0)));
  }
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function instanced(capacity: number, attrs: [string, number][]): { geometry: THREE.InstancedBufferGeometry; arrays: Float32Array[]; attributes: THREE.InstancedBufferAttribute[] } {
  const base = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.getAttribute('position'));
  const arrays: Float32Array[] = [];
  const attributes: THREE.InstancedBufferAttribute[] = [];
  for (const [name, size] of attrs) {
    const array = new Float32Array(capacity * size);
    const attr = new THREE.InstancedBufferAttribute(array, size);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
    arrays.push(array);
    attributes.push(attr);
  }
  geometry.instanceCount = 0;
  base.dispose();
  return { geometry, arrays, attributes };
}

function commit(geometry: THREE.InstancedBufferGeometry, attributes: THREE.InstancedBufferAttribute[], count: number, mesh: THREE.Mesh): void {
  for (const attr of attributes) {
    attr.clearUpdateRanges();
    if (count > 0) {
      attr.addUpdateRange(0, count * attr.itemSize);
      attr.needsUpdate = true;
    }
  }
  geometry.instanceCount = count;
  mesh.visible = count > 0;
}

// O-333: los atributos de estilo de la 1.4 (la forma y el color de un halo en P_CONTACT; el núcleo, el aro y el brillo de
// una bala) llevan casi siempre su valor por defecto: la espuma y la bala rasa. Se suben a la GPU solo si el frame tiene
// alguno distinto o si la copia de la GPU no lleva el valor por defecto en todas las casillas que se dibujan. Así, sin
// poderes ni munición especial, se sube lo mismo que en la 1.3
class StyleUpload {
  private defaultUpTo = 0; // casillas, desde la 0, cuya copia en la GPU lleva el valor por defecto

  constructor(private readonly attributes: THREE.InstancedBufferAttribute[]) {}

  // special: alguna de las `count` casillas de este frame lleva un estilo que no es el de por defecto
  commit(count: number, special: boolean): void {
    if (count === 0 || (!special && count <= this.defaultUpTo)) return;
    for (const attr of this.attributes) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, count * attr.itemSize);
      attr.needsUpdate = true;
    }
    this.defaultUpTo = special ? 0 : count;
  }
}

// Balas (billboard de tamaño constante en px) y sus sombras (elipse en el agua)
export class BallLayer {
  readonly balls: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly shadows: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity: number;
  private readonly ballData: ReturnType<typeof instanced>;
  private readonly shadowData: ReturnType<typeof instanced>;
  private readonly ballPosition: THREE.InstancedBufferAttribute[]; // aBall, en cada frame
  private readonly ballStyle: StyleUpload; // aCore, aRim y aStyle, solo si hace falta (O-333)
  private count = 0;
  private styled = 0; // balas especiales de este frame

  private readonly normalCore: THREE.Color;
  private readonly normalRim: THREE.Color;

  constructor(capacity: number, core: string, rim: string, glow = '#FF8A3D') {
    this.capacity = capacity;
    this.normalCore = new THREE.Color(core);
    this.normalRim = new THREE.Color(rim);
    this.ballData = instanced(capacity, [['aBall', 4], ['aCore', 3], ['aRim', 3], ['aStyle', 3]]);
    this.ballPosition = this.ballData.attributes.slice(0, 1);
    this.ballStyle = new StyleUpload(this.ballData.attributes.slice(1));
    this.shadowData = instanced(capacity, [['aFlat', 4], ['aDims', 2]]);
    this.balls = new THREE.Mesh(this.ballData.geometry, new THREE.ShaderMaterial({
      vertexShader: ballVertex,
      fragmentShader: ballFragment,
      uniforms: {
        uSizeM: { value: 1 },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uGlow: { value: new THREE.Color(glow) }
      },
      transparent: true,
      depthWrite: false,
      toneMapped: false
    }));
    this.shadows = new THREE.Mesh(this.shadowData.geometry, new THREE.ShaderMaterial({
      vertexShader: flatVertex,
      fragmentShader: shadowFragment,
      uniforms: { uY: { value: 0.04 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide // quad horizontal: (x, y) local → (x, z) de mundo invierte el sentido de giro
    }));
    for (const [mesh, order] of [[this.shadows, 6], [this.balls, 7]] as const) {
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.visible = false;
    }
  }

  begin(): void {
    this.count = 0;
    this.styled = 0;
  }

  // Bala en (x, y, z) y su sombra en el agua: ancho en m y opacidad dados por la altura relativa del arco. style: núcleo y aro
  // (lineales), tamaño relativo y brillo de una bala especial (1.4); sin él, la rasa
  push(x: number, y: number, z: number, shadowSizeM: number, shadowAlpha: number, style?: BallStyle): void {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    if (style) this.styled++;
    const b = this.ballData.arrays[0];
    b[i * 4] = x; b[i * 4 + 1] = y; b[i * 4 + 2] = z; b[i * 4 + 3] = 1;
    const core = style?.core ?? this.normalCore;
    const rim = style?.rim ?? this.normalRim;
    const co = this.ballData.arrays[1];
    const ri = this.ballData.arrays[2];
    const st = this.ballData.arrays[3];
    co[i * 3] = core.r; co[i * 3 + 1] = core.g; co[i * 3 + 2] = core.b;
    ri[i * 3] = rim.r; ri[i * 3 + 1] = rim.g; ri[i * 3 + 2] = rim.b;
    st[i * 3] = style?.size ?? 1; st[i * 3 + 1] = style?.glowScale ?? 1; st[i * 3 + 2] = style?.glowAlpha ?? 0;
    const f = this.shadowData.arrays[0];
    const d = this.shadowData.arrays[1];
    f[i * 4] = x; f[i * 4 + 1] = z; f[i * 4 + 2] = 0; f[i * 4 + 3] = shadowAlpha;
    d[i * 2] = shadowSizeM; d[i * 2 + 1] = shadowSizeM;
  }

  end(sizeM: number, camRight: THREE.Vector3, camUp: THREE.Vector3): void {
    const u = this.balls.material.uniforms;
    u.uSizeM.value = sizeM;
    u.uCamRight.value.copy(camRight);
    u.uCamUp.value.copy(camUp);
    commit(this.ballData.geometry, this.ballPosition, this.count, this.balls);
    this.ballStyle.commit(this.count, this.styled > 0);
    commit(this.shadowData.geometry, this.shadowData.attributes, this.count, this.shadows);
  }

  get active(): number {
    return this.count;
  }

  dispose(): void {
    for (const mesh of [this.balls, this.shadows]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

// El estilo de una bala especial (1.4; VFX-SPEC §17.4 y §17.5)
export interface BallStyle {
  core: THREE.Color; // lineal
  rim: THREE.Color;
  size: number; // × el tamaño de la rasa
  glowScale: number; // 1 sin brillo; 1,9 con Pólvora
  glowAlpha: number;
}

// Espuma de contacto bajo cada casco: elipse anular orientada al rumbo, siempre visible (VFX §8). Desde la 1.4, también los
// halos de los poderes (§17.1, D131): la misma instancia con otra forma y su color
export class ContactLayer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity: number;
  private readonly data: ReturnType<typeof instanced>;
  private readonly place: THREE.InstancedBufferAttribute[]; // aFlat y aDims, en cada frame
  private readonly shape: StyleUpload; // aHalo y aColor, solo si hace falta (O-333)
  private readonly foam: THREE.Color;
  private count = 0;
  halos = 0; // halos de este frame (VFX-33: P_CONTACT ≤ 96 vivas)

  constructor(capacity: number, foam: string, renderOrder: number) {
    this.capacity = capacity;
    this.foam = new THREE.Color(foam);
    this.data = instanced(capacity, [['aFlat', 4], ['aDims', 2], ['aHalo', 4], ['aColor', 3]]);
    this.place = this.data.attributes.slice(0, 2);
    this.shape = new StyleUpload(this.data.attributes.slice(2));
    this.mesh = new THREE.Mesh(this.data.geometry, new THREE.ShaderMaterial({
      vertexShader: contactVertex,
      fragmentShader: contactFragment,
      uniforms: { uY: { value: 0.02 } },
      transparent: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, // VFX §0.2: el alfa del framebuffer se queda en 1
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  begin(): void {
    this.count = 0;
    this.halos = 0;
  }

  push(x: number, z: number, heading: number, width: number, length: number, alpha: number): void {
    this.write(x, z, heading, width, length, alpha, 0, 0, 0, 0, this.foam);
  }

  // Halo de un poder (§17.1): semiejes a (eslora) y b (manga) en m, ancho w del pico en unidades de ρ, velo (× α0), color
  // lineal y α0. El quad cubre hasta ρ = 1 + 3w, donde la gaussiana ya es < 10⁻⁵
  pushHalo(x: number, z: number, heading: number, a: number, b: number, w: number, veil: number, color: THREE.Color, alpha: number): void {
    const k = 2 * (1 + 3 * w);
    if (this.write(x, z, heading, k * b, k * a, alpha, a, b, w, veil, color)) this.halos++;
  }

  private write(x: number, z: number, heading: number, width: number, length: number, alpha: number, a: number, b: number, w: number, veil: number, color: THREE.Color): boolean {
    if (this.count >= this.capacity) return false;
    const i = this.count++;
    const arrays = this.data.arrays; // por índice: desestructurar un array en cada escritura pasa por su iterador
    const f = arrays[0];
    const d = arrays[1];
    const h = arrays[2];
    const c = arrays[3];
    f[i * 4] = x; f[i * 4 + 1] = z; f[i * 4 + 2] = heading; f[i * 4 + 3] = alpha;
    d[i * 2] = width; d[i * 2 + 1] = length;
    h[i * 4] = a; h[i * 4 + 1] = b; h[i * 4 + 2] = w; h[i * 4 + 3] = veil;
    c[i * 3] = color.r; c[i * 3 + 1] = color.g; c[i * 3 + 2] = color.b;
    return true;
  }

  end(): void {
    commit(this.data.geometry, this.place, this.count, this.mesh);
    this.shape.commit(this.count, this.halos > 0);
  }

  get active(): number {
    return this.count;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
