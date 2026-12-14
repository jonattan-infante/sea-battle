// El barco potenciado y las andanadas especiales (1.4; VFX-SPEC §17; ART-DIRECTION D130 a D135): cifras y la intensidad de
// cada poder en un instante. Sin three.js, para probarlo con Jest. Todo va en los pools de §0.2: 0 llamadas de dibujo nuevas
import { POWER_DURATION } from '../../game/constants';

export const POWER_FX = {
  wind: '#3FE0D0', // D130, D131, D145: velas, halo y ráfagas
  windTint: [0.0844, 1.2651, 1.0705] as const, // lin(#3FE0D0) / Y (§17.1)
  windWake: '#90ECE4', // la estela de §8 con el Viento
  gustHead: '#DFFFFA',
  powder: '#FF8A3D', // D131, D145: halo, brasas y el barril del número
  emberHot: '#FFC47A',
  haloAlpha: 0.75,
  haloMargin: 2.0, // m del casco al pico del halo
  haloMarginBoth: { wind: 4.4, powder: 1.6 }, // con los 2: concéntricos, la Pólvora por dentro (§17.3)
  haloWidthM: 1.6, // ancho del pico; nunca menos de 4 px
  haloWidthPx: 4,
  haloVeil: 0.22, // velo dentro del casco, × α0
  entryS: 0.2,
  exitS: 0.3,
  endingS: 3,
  dim: 0.25, // la fase apagada de los últimos 3 s (D133)
  reduced: 0.5, // con prefers-reduced-motion, fijo durante los últimos 3 s
  embersPerS: [10, 5], // [normal, móvil y calidad baja]
  gustLife: [1.0, 0.7],
  gustMax: 10 // vivas por barco
} as const;

// Las andanadas especiales (§17.4 y §17.5)
export const VOLLEY_FX = {
  normal: { core: '#2E2E30', rim: '#FFE2B0' },
  calibratedRim: '#E6F6FF',
  lightRim: '#F7C2EF',
  lightTrail: '#F07FE0',
  lightBallPx: 5,
  powderCore: '#FF6A1F',
  powderRim: '#FFD27A',
  powderGlow: { scale: 1.9, alpha: 0.45 }, // #FF8A3D
  powderMuzzle: 1.35,
  powderSparks: 6,
  powderFlash: 1.3,
  tracerEveryS: 0.025,
  tracerLife: 0.15,
  tracerPx: 2.2,
  lightTrailEveryS: 0.06,
  powderTrailEveryS: 0.05,
  centralBalls: [4, 2] // estelas de las andanadas ajenas: las balas centrales de la banda [normal, móvil y calidad baja]
} as const;

// La intensidad de un poder (0..1) en el instante `t` del reloj del servidor, ya multiplicada por la entrada (200 ms), la
// salida (300 ms) y, en los últimos 3 s, la onda cuadrada de 2 Hz con la fase atada al fin (§17.0): 1 si fract(2 · (fin − t))
// ≥ 0,5 y 0,25 si no; con movimiento reducido, 0,5 fijo. end: el fin del efecto (`pw`); 0 o ausente, sin poder.
// La salida del fin natural baja desde la fase de los últimos 250 ms, que es siempre la apagada (0,25; 0,5 con movimiento
// reducido), y nunca sube (§17.3: «bajan a 0 en 300 ms»; AC-277 c). La del hundimiento la lleva fadedPowerLevel
export function powerLevel(end: number | undefined, t: number, reducedMotion: boolean): number {
  if (!end) return 0;
  if (t >= end) return endingLevel(reducedMotion) * exitRamp(t - end);
  // Antes de la activación solo se está con un reloj algo por detrás del del servidor, o con un poder fijo de una escena de
  // prueba: entonces vale entero
  const since = t - (end - POWER_DURATION);
  const entry = since >= POWER_FX.entryS || since < 0 ? 1 : 1 - (1 - since / POWER_FX.entryS) ** 2;
  const left = end - t;
  if (left > POWER_FX.endingS) return entry;
  if (reducedMotion) return entry * POWER_FX.reduced;
  const f = (2 * left) % 1;
  return entry * (f >= 0.5 ? 1 : POWER_FX.dim);
}

// El nivel justo antes del fin natural: la fase apagada de los últimos 3 s (fract(2 · (fin − t)) < 0,5 en los últimos 250 ms)
const endingLevel = (reducedMotion: boolean) => (reducedMotion ? POWER_FX.reduced : POWER_FX.dim);
const exitRamp = (afterEnd: number) => Math.max(0, 1 - afterEnd / POWER_FX.exitS);

// El estado de un poder en un barco, para la salida (AC-277 c): el fin con el que se pintó el último frame, su intensidad y,
// ya en la salida, el nivel del que parte. Uno por barco y poder, creado con la vista: 0 asignaciones por frame
export interface PowerFade {
  end: number;
  level: number;
  from: number | null;
}
export const newPowerFade = (): PowerFade => ({ end: 0, level: 0, from: null });

// La intensidad con la salida desde lo que se veía. Con el mismo fin, el fin natural (powerLevel). Si el fin cambió justo
// cuando empieza la salida (al hundirse, `pw` llega con el instante del hundimiento, ya pasado), la salida parte del último
// nivel pintado: 1, o 0,25 si cayó en una fase apagada. Un barco que llega con el poder ya acabado parte de 0: no lo enseña
export function fadedPowerLevel(end: number | undefined, t: number, reducedMotion: boolean, s: PowerFade): number {
  const e = end ?? 0;
  let level: number;
  if (!e || t < e) {
    level = powerLevel(e, t, reducedMotion);
    s.from = null;
  } else {
    if (s.from === null) s.from = s.end === e ? endingLevel(reducedMotion) : s.level;
    level = s.from * exitRamp(t - e);
  }
  s.end = e;
  s.level = level;
  return level;
}

// Los halos de un barco (§17.1 a §17.3): margen y velo de cada uno, en el orden en que se pintan (el de fuera primero)
export interface HaloSpec {
  power: 'wind' | 'powder';
  margin: number;
  veil: boolean;
}

// O-333: el runtime los pide por barco y frame, aunque nadie lleve un poder. Son siempre los mismos 4 casos, así que se
// devuelven arrays fijos y congelados: 0 asignaciones por frame
const NO_HALOS: readonly HaloSpec[] = Object.freeze([]);
const WIND_HALO: readonly HaloSpec[] = Object.freeze([Object.freeze<HaloSpec>({ power: 'wind', margin: POWER_FX.haloMargin, veil: true })]);
const POWDER_HALO: readonly HaloSpec[] = Object.freeze([Object.freeze<HaloSpec>({ power: 'powder', margin: POWER_FX.haloMargin, veil: true })]);
const BOTH_HALOS: readonly HaloSpec[] = Object.freeze([
  Object.freeze<HaloSpec>({ power: 'wind', margin: POWER_FX.haloMarginBoth.wind, veil: false }),
  Object.freeze<HaloSpec>({ power: 'powder', margin: POWER_FX.haloMarginBoth.powder, veil: true })
]);

export function halosOf(wind: number, powder: number): readonly HaloSpec[] {
  if (wind > 0 && powder > 0) return BOTH_HALOS;
  if (wind > 0) return WIND_HALO;
  if (powder > 0) return POWDER_HALO;
  return NO_HALOS;
}

// La bala de la Bala ligera vuela más alta: h = clamp(0,08 · d; 2; 7) m; la de siempre, clamp(0,06 · d; 1,5; 5) (§3)
export function volleyArc(distance: number, light: boolean): number {
  return light ? Math.max(2, Math.min(7, 0.08 * distance)) : Math.max(1.5, Math.min(5, 0.06 * distance));
}

// ¿Lleva estela especial esta bala? Todas las de las andanadas del barco propio (tirador o blanco); de las demás, solo las
// centrales de la banda (§17.5, «Presupuesto de las estelas»)
export function specialTrail(cannon: number, count: number, mine: boolean, low: boolean): boolean {
  if (mine) return true;
  const n = VOLLEY_FX.centralBalls[low ? 1 : 0];
  const first = Math.floor((count - n) / 2);
  return cannon >= first && cannon < first + n;
}
