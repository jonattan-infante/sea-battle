// Luz de forma de los GLB de la receta (palanca 3 de D91; ASSET-SPEC §13, fila 6, U5 de dev-render): en la madera del
// casco (_rim_mask), la hemisférica × mix(1, KH, rim) y el sol directo, difuso y especular, × mix(1, KS, rim), con
// KS = 2,0 y KH = 0,68969 (scripts/ux/laminas/lamina_cadena.py:28-30). Solo en el material con atlas
import * as THREE from 'three';
import { LIGHTING } from '../../art';
import { createShipMaterial, SHAPE_LIGHT } from '../ship-geometry';

const compiled = () => {
  const shader = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
  const material = createShipMaterial();
  material.onBeforeCompile.call(material, shader, null as unknown as THREE.WebGLRenderer);
  return shader;
};

describe('la luz de forma del material de los barcos', () => {
  test('KS = 2,0 y KH = 0,68969, el de la spec, calculado con la luz del juego', () => {
    expect(SHAPE_LIGHT.ks).toBe(2);
    expect(SHAPE_LIGHT.kh).toBeCloseTo(0.68969, 5);
  });

  test('una cara que mira arriba (la cubierta, D62) recibe la misma luz que sin ella', () => {
    const lum = (hex: string) => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
    const hemi = LIGHTING.hemiIntensity * lum(LIGHTING.hemiSky);
    const sun = LIGHTING.sunIntensity * lum(LIGHTING.sunColor) * LIGHTING.sunDir[1];
    expect(hemi * SHAPE_LIGHT.kh + sun * SHAPE_LIGHT.ks).toBeCloseTo(hemi + sun, 10);
  });

  test('escala la hemisférica y el sol directo, difuso y especular, justo tras sumar las luces y solo con USE_MAP', () => {
    const shader = compiled();
    const f = shader.fragmentShader;
    const at = f.indexOf('#include <lights_fragment_begin>');
    expect(at).toBeGreaterThan(-1);
    expect(f.slice(at, f.indexOf('#include <lights_fragment_maps>'))).toBe(
      '#include <lights_fragment_begin>\n#ifdef USE_MAP\n' +
      '\tfloat sbShapeSun = mix(1.0, uShapeLight.x, vRimMask);\n' +
      '\tirradiance *= mix(1.0, uShapeLight.y, vRimMask);\n' +
      '\treflectedLight.directDiffuse *= sbShapeSun;\n' +
      '\treflectedLight.directSpecular *= sbShapeSun;\n' +
      '#endif\n\t'
    );
    // Nada más de la luz de forma fuera de ese bloque: el procedural (sin mapa) compila lo de antes
    expect(f.split('sbShapeSun').length - 1).toBe(3);
    expect(f.match(/irradiance \*=/g)).toHaveLength(1);
    // (KS, KH) en un uniform, el mismo objeto en todos los materiales
    const other = createShipMaterial();
    expect([(shader.uniforms.uShapeLight.value as THREE.Vector2).toArray(), other.userData.fx.uShapeLight === createShipMaterial().userData.fx.uShapeLight]).toEqual([[SHAPE_LIGHT.ks, SHAPE_LIGHT.kh], true]);
  });
});

// 1.4 (D130, VFX-SPEC §17.1, VFX-27): el Viento tiñe la lona de turquesa con la luminancia de siempre; el casco, el dorado de
// la bandera y del gallardete, y lo oscuro o saturado no cambian. Réplica en la CPU de la fórmula del shader
describe('el tinte de las velas con el Viento a favor', () => {
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const tint = (hex: string, rim: number, wind = 1) => {
    const c = new THREE.Color(hex);
    const [r, g, b] = [c.r, c.g, c.b];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const sail = (1 - rim) * smooth(0.25, 0.4, lum) * (1 - smooth(0.25, 0.4, sat));
    const k = 0.7 * wind * sail;
    const t = [0.0844, 1.2651, 1.0705];
    return new THREE.Color(r + (lum * t[0] - r) * k, g + (lum * t[1] - g) * k, b + (lum * t[2] - b) * k);
  };
  const dist = (a: THREE.Color, hex: string) => {
    const b = new THREE.Color(hex);
    const [x, y] = [a.clone().convertLinearToSRGB(), b.clone().convertLinearToSRGB()];
    return Math.max(Math.abs(x.r - y.r), Math.abs(x.g - y.g), Math.abs(x.b - y.b)) * 255;
  };

  test('la vela media #E0D9C9 pasa a #8DEAD9 (± 3 por canal) y el casco con _rim_mask = 1 no cambia', () => {
    expect(dist(tint('#E0D9C9', 0), '#8DEAD9')).toBeLessThanOrEqual(3);
    expect(dist(tint('#E0D9C9', 1), '#E0D9C9')).toBeLessThan(0.5);
  });
  test('el dorado de la bandera (#F2C14E) y la madera oscura no se tiñen; sin Viento, nada cambia', () => {
    expect(dist(tint('#F2C14E', 0), '#F2C14E')).toBeLessThan(0.5);
    expect(dist(tint('#5A3A22', 0), '#5A3A22')).toBeLessThan(0.5);
    expect(dist(tint('#E0D9C9', 0, 0), '#E0D9C9')).toBeLessThan(0.5);
  });
  test('el shader lo aplica justo tras color_fragment y antes del daño y el golpe, con uWind y uWindTint por material', () => {
    const shader = compiled();
    const f = shader.fragmentShader;
    const at = f.indexOf('#include <color_fragment>');
    const tinted = f.indexOf('diffuseColor.rgb = mix(diffuseColor.rgb, sbLum * uWindTint, 0.70 * uWind * sbSail);');
    const damage = f.indexOf('diffuseColor.rgb = diffuseColor.rgb * (1.0 - 0.25 * uDamage)');
    expect(at).toBeGreaterThan(-1);
    expect(tinted).toBeGreaterThan(at);
    expect(damage).toBeGreaterThan(tinted);
    expect((shader.uniforms.uWindTint.value as THREE.Vector3).toArray()).toEqual([0.0844, 1.2651, 1.0705]);
    const [a, b] = [createShipMaterial(), createShipMaterial()];
    expect(a.userData.fx.uWind === b.userData.fx.uWind).toBe(false);
    expect(a.userData.fx.uWindTint === b.userData.fx.uWindTint).toBe(true);
  });
});
