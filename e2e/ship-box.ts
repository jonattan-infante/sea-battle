// La caja de un barco frente a sus píxeles en la captura (e2e/capture.spec.ts; D57, D107 y AC-165), sin navegador. meshPieces() y
// solidBox() corren en la página tal cual, con su texto, como scanFrame (plate-frames.ts): no usan nada de fuera de su cuerpo. Las
// prueba e2e/__tests__/ship-box.test.ts.
//
// O-372 (BACKLOG, «QA174-2 → O-372»): una cara vista de canto está en la malla y no en la imagen, y entonces la caja sobra. Es la bandera
// de los barcos de familia: en 18 de las 960 poses del barrido de QA-175, la del español mide ≤ 0,06 px de ancho y la caja sobra de 8,5 a
// 18,3 px por arriba. Por eso hay 2 cajas: la de todos los vértices, donde tienen que caber los píxeles (fuera), y la que no cuenta las
// piezas de canto, con la que se mide lo que sobra. El tope de lo que sobra no cambia.
export type Box = [number, number, number, number]; // x, y, ancho, alto en px CSS

// Menos de ¼ de píxel de la imagen: el lienzo va con MSAA de 4 muestras, que caen cada ¼ de píxel, así que una pieza más estrecha puede
// pasar entre ellas fila tras fila. BACKLOG dice «las caras que miden < 1 px», pero la bandera mide menos de 1 px en 906 de las 960 poses
// y en casi todas se ve: con 1 px, una caja que sobrara solo por arriba caería en 58 de 960, y con ¼, en 668
export const THIN_PX = 0.25;

interface Attribute {
  count: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
}

// Las piezas de una malla: los vértices de los triángulos unidos por un vértice o por la misma posición (la bandera, una vela, el casco)
export function meshPieces(position: Attribute, index: { count: number; getX(i: number): number } | null): number[][] {
  const root = Array.from({ length: position.count }, (_, i) => i);
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const at = new Map<string, number>();
  const corners = Array.from({ length: index ? index.count : position.count }, (_, k) => (index ? index.getX(k) : k));
  for (const i of corners) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((v) => v.toFixed(3)).join();
    if (at.has(key)) root[find(i)] = find(at.get(key)!);
    else at.set(key, i);
  }
  for (let k = 0; k + 2 < corners.length; k += 3) for (const i of [corners[k + 1], corners[k + 2]]) root[find(i)] = find(corners[k]);
  const pieces = new Map<number, number[]>();
  for (const i of new Set(corners)) {
    const r = find(i);
    if (pieces.has(r)) pieces.get(r)!.push(i);
    else pieces.set(r, [i]);
  }
  return [...pieces.values()];
}

// La caja, [x0, y0, x1, y1], de los vértices proyectados (sx, sy) sin las piezas de menos de `thin` de ancho. El ancho es el menor de los
// de la pieza en pantalla, que siempre es perpendicular a la recta entre 2 de sus vértices. Una pieza de más de 64 vértices no es una cara
// suelta: cuenta siempre
export function solidBox(sx: ArrayLike<number>, sy: ArrayLike<number>, pieces: number[][], thin: number): [number, number, number, number] {
  const edgeOn = (piece: number[]) => {
    if (piece.length > 64) return false;
    for (const a of piece)
      for (const b of piece) {
        const dx = sx[b] - sx[a], dy = sy[b] - sy[a], l = Math.hypot(dx, dy);
        if (a >= b || l < 1e-6) continue;
        const across = piece.map((i) => (sx[i] * dy - sy[i] * dx) / l);
        if (Math.max(...across) - Math.min(...across) < thin) return true;
      }
    return false;
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const piece of pieces) {
    if (edgeOn(piece)) continue;
    for (const i of piece) {
      x0 = Math.min(x0, sx[i]); y0 = Math.min(y0, sy[i]); x1 = Math.max(x1, sx[i]); y1 = Math.max(y1, sy[i]);
    }
  }
  return [x0, y0, x1, y1];
}

// Cómo encajan las cajas con los píxeles del barco en la captura: `outside`, lo que los píxeles se salen de la caja de todos los vértices
// (lo que delata un DOM encima o un frame distinto del de la captura); `slack`, lo que sobra la caja sin las piezas de canto. Puede sobrar
// algo en las puntas de los palos y del bauprés, que miden 1-2 px y quedan bajo el umbral de la diferencia (medido en la 1.3: de 2,5 a
// 6,6 px en los Navíos y las Goletas del GLB; el máximo, el gallardete azul marino del Navío británico sobre el agua)
export const BOX_OUTSIDE_PX = 2;
export const BOX_SLACK_PX = 8;
export function fit(ship: Box, solid: Box, pixels: Box | null): { outside: number; slack: number } {
  if (!pixels) return { outside: Infinity, slack: Infinity };
  const over = (a: Box, b: Box) => Math.max(b[0] - a[0], b[1] - a[1], a[0] + a[2] - (b[0] + b[2]), a[1] + a[3] - (b[1] + b[3]), 0); // lo que `a` se sale de `b`
  return { outside: over(pixels, ship), slack: over(solid, pixels) };
}
