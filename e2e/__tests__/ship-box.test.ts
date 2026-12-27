// O-372: la caja del barco frente a sus píxeles, con una malla de juguete (un casco y, encima, un mástil y una bandera) y las cifras de 2
// poses del barrido de QA-175 (qa-artifacts/release-1-5/qa-175/o372/p1-142.csv)
import { Box, BOX_OUTSIDE_PX, BOX_SLACK_PX, fit, meshPieces, solidBox, THIN_PX } from '../ship-box';

const attribute = (points: number[][]) => ({ count: points.length, getX: (i: number) => points[i][0], getY: (i: number) => points[i][1], getZ: (i: number) => points[i][2] ?? 0 });
const indexOf = (corners: number[]) => ({ count: corners.length, getX: (i: number) => corners[i] });

// En px de pantalla: el casco, de (0, 40) a (40, 200); el mástil, de 1,5 px, de 16 a 40; y la bandera, de 0 a 16, `w` px de ancho
const quad = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const TRIANGLES = [0, 1, 2, 0, 2, 3];
const ship = (w: number) => {
  const points = [...quad(0, 40, 40, 160), ...quad(19, 16, 1.5, 24), ...quad(20, 0, w, 16)];
  const pieces = meshPieces(attribute(points), indexOf([0, 4, 8].flatMap((k) => TRIANGLES.map((i) => i + k))));
  return { pieces, solid: solidBox(points.map((p) => p[0]), points.map((p) => p[1]), pieces, THIN_PX) };
};

describe('O-372: la caja sin las piezas de canto', () => {
  test('las piezas de la malla: por índice, y por posición cuando los vértices van repetidos', () => {
    expect(ship(5).pieces.map((p) => p.length)).toEqual([4, 4, 4]);
    // 2 triángulos sin índice que comparten 2 posiciones, y otro suelto
    const loose = attribute([[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1], [5, 5], [6, 5], [6, 6]]);
    expect(meshPieces(loose, null).map((p) => p.length).sort()).toEqual([3, 6]);
  });

  test('una bandera de menos de ¼ de px no cuenta; desde ahí, y el mástil de 1,5 px, sí', () => {
    expect(ship(0.2).solid).toEqual([0, 16, 40, 200]);
    expect(ship(0.3).solid).toEqual([0, 0, 40, 200]);
    expect(ship(6).solid).toEqual([0, 0, 40, 200]);
  });

  test('de canto también si está inclinada o doblada: el ancho es el menor, no el de su caja recta', () => {
    const strip = (bend: number) => [[0, 0], [0.1, 0], [8 + bend, 20], [8.1 + bend, 20], [16, 40], [16.1, 40]];
    const box = (points: number[][]) => solidBox(points.map((p) => p[0]), points.map((p) => p[1]), [points.map((_, i) => i)], THIN_PX);
    expect(box(strip(0))).toEqual([Infinity, Infinity, -Infinity, -Infinity]);
    expect(box(strip(2))).toEqual([0, 0, 16.1, 40]);
  });

  // La Goleta a 135° y 26 s: la bandera (15,8 px por encima del palo) no sale en la captura, y la caja de todos los vértices sobra 16,0 px
  const SCHOONER: Box = [220.1, 539, 40.2, 198.7];
  const SOLID: Box = [220.1, 555.2, 40.2, 182.5];
  const PIXELS: Box = [220, 555, 41, 182];
  const grow = ([x, y, w, h]: Box, px: number): Box => [x - px, y - px, w + 2 * px, h + 2 * px];

  test('la pose mala del barrido cabe en el tope de siempre, y con la caja de antes caía', () => {
    expect(BOX_SLACK_PX).toBe(8); // el tope no se sube (BACKLOG)
    expect(fit(SCHOONER, SCHOONER, PIXELS).slack).toBeCloseTo(16, 1);
    const f = fit(SCHOONER, SOLID, PIXELS);
    expect(f.slack).toBeLessThanOrEqual(BOX_SLACK_PX);
    expect(f.outside).toBeLessThanOrEqual(BOX_OUTSIDE_PX);
  });

  test('una caja 10 px más grande sigue cayendo, y los píxeles de una bandera de canto que sí se ve no se salen', () => {
    expect(fit(grow(SCHOONER, 10), grow(SOLID, 10), PIXELS).slack).toBeGreaterThan(BOX_SLACK_PX);
    const seen: Box = [220, 540, 41, 197]; // la misma pose si la bandera se pintara
    expect(fit(SCHOONER, SOLID, seen).outside).toBeLessThanOrEqual(BOX_OUTSIDE_PX);
    expect(fit(SCHOONER, SOLID, null)).toEqual({ outside: Infinity, slack: Infinity });
    expect(fit(SCHOONER, SOLID, [220, 530, 41, 207]).outside).toBeCloseTo(9, 1); // algo encima del barco que no es suyo
  });
});
