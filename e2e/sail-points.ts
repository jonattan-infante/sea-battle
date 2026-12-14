// AC-206 en móvil (camera-options.spec.ts): lo que comparten el spec y su unitario (e2e/__tests__/sail-points.test.ts).
//
// O-330 (producto, 2026-12-08): cada parte aserta que el barco recorre MIN_EDGES veces la distancia del centro al borde de la
// caja central (el 10 % de AC-23), en la dirección en que navega: con la cámara clavada, el barco saldría de la caja.
//
// O-331, punto 5 (BACKLOG, «QA-130 (#169)», §2): (b) y (c) zarpan con un toque en el agua. Si hay un barco bajo el dedo (casi
// siempre el del test anterior, que sigue 10 s en el mar tras desconectarse: DISCONNECT_GRACE, QA-130 §6.2), no esperan a que se
// aparte: tocan el siguiente punto libre de esta lista fija. El 1.º es el de siempre. Cada uno, en px desde el centro de la vista
// de 390×844, hace navegar al barco al menos MIN_EDGES veces esa distancia desde cualquiera de los 12 amarres de MAP_1_1 (lo
// comprueba el unitario, con la simulación)
export const MIN_EDGES = 1.5;

export const SAIL_POINTS: readonly (readonly [number, number])[] = [
  [-100, 120],
  [100, 120],
  [-100, -120],
  [100, -120],
  [-140, 0],
  [140, 0]
];

// Lo que hay que saber de la vista para pasar metros a la caja: px por metro, el seno de la elevación de la cámara (el eje z
// se ve acortado) y el tamaño en px
export interface BoxView {
  ppm: number;
  sinT: number;
  w: number;
  h: number;
}

// Cuántas veces la distancia del centro al borde de la caja central es un desplazamiento (dx, dz) en metros: el eje que antes
// se agota marca el borde (cámara ortográfica, QA-130 §3)
export const boxEdges = (dx: number, dz: number, v: BoxView): number => Math.max((Math.abs(dx) * v.ppm) / (0.05 * v.w), (Math.abs(dz) * v.sinT * v.ppm) / (0.05 * v.h));
