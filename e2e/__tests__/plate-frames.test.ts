// AC-76 (b) (BACKLOG, «O-343, el hueco 2…», §3): el juicio de (b4) en cada frame de e2e/plate-frames.ts, con casos escritos a mano.
// Además corre el texto de scanFrame() y newScan() fuera de su módulo, como lo corre la página, para que no dependan de nada de fuera
import { FrameScan, newScan, OUT_MS, OUT_PX, PlateRect, Rect, scanFrame } from '../plate-frames';

const box = (x: number, y: number, w = 80, h = 35): Rect => ({ x, y, w, h });
// Una placa con su caja dibujada y la de la capa (por defecto, la misma)
const plate = (id: string, drawn: Rect, layer: Rect = drawn): PlateRect => ({ id, ...drawn, layer });
const frame = (scan: FrameScan, t: number, plates: PlateRect[], me: string | null = null, focus: string | null = null, passes = 0) => scanFrame(scan, plates, t, me, focus, OUT_PX, OUT_MS, passes);

describe('AC-76 (b): el juicio de cada frame', () => {
  test('2 placas sin solaparse: nada que contar', () => {
    const s = newScan();
    frame(s, 0, [plate('a', box(0, 0)), plate('b', box(81, 0))]);
    expect([s.frames, s.overlapFrames, s.pairFrames, s.o346Frames, s.runCount]).toEqual([1, 0, 0, 0, 0]);
  });

  test('un solape en las cajas dibujadas y en las de la capa cuenta (la deriva de O-343: la firma no lo quita)', () => {
    const s = newScan();
    frame(s, 0, [plate('a', box(0, 0)), plate('b', box(70, 0))]);
    expect(s.overlapFrames).toBe(1);
    expect(s.overlaps[0]).toContain('a y b a 0.00 s: 350.0 px² dibujadas');
  });

  test('la firma de O-346: sobresale > 1 px, las cajas de la capa no se solapan y lleva ≤ 120 ms fuera', () => {
    const s = newScan();
    // La placa b se dibuja 119 px de ancho con una caja de la capa de 78: sobresale 41 px y se monta en a
    const b = (t: number) => frame(s, t, [plate('a', box(0, 0)), plate('b', box(60, 0, 119), box(82, 0, 78))]);
    b(1000);
    b(1060);
    b(1120); // 120 ms: todavía es la firma
    expect([s.o346Frames, s.overlapFrames]).toEqual([3, 0]);
    expect(s.open.b).toMatchObject({ start: 1000, ms: 120, px: 22, o346: 3, passes: 0, end: -1 });
    b(1137); // 137 ms: ya no es O-346 tal como lo conocemos, y cuenta
    expect([s.o346Frames, s.overlapFrames]).toEqual([3, 1]);
  });

  test('lo que sobresale ≤ 1 px es redondeo: no abre la excepción', () => {
    const s = newScan();
    frame(s, 0, [plate('a', box(0, 0)), plate('b', box(79.2, 0), box(80.2, 0))]);
    expect([s.o346Frames, s.overlapFrames, s.runCount + Object.keys(s.open).length]).toEqual([0, 1, 0]);
  });

  test('si las cajas de la capa se solapan, no es la firma aunque la placa sobresalga', () => {
    const s = newScan();
    frame(s, 0, [plate('a', box(0, 0)), plate('b', box(60, 0, 119), box(79, 0, 78))]);
    expect([s.o346Frames, s.overlapFrames]).toEqual([0, 1]);
  });

  test('la pareja de la propia y la del objetivo va aparte (O-345), y las demás parejas cuentan', () => {
    const s = newScan();
    frame(s, 0, [plate('yo', box(0, 0)), plate('obj', box(70, 0)), plate('c', box(0, 30))], 'yo', 'obj');
    expect([s.pairFrames, s.overlapFrames]).toEqual([1, 1]);
    expect(s.overlaps[0]).toMatch(/^yo y c /);
  });

  test('los tramos fuera de la caja: se cierran al volver a la caja o al dejar de verse, con su duración', () => {
    const s = newScan();
    const out = plate('b', box(300, 0, 119), box(320, 0, 78));
    frame(s, 0, [out]);
    frame(s, 100, [out]);
    frame(s, 200, [out]);
    frame(s, 216, [plate('b', box(300, 0))]); // vuelve a su caja: el tramo duró 200 ms, sin solaparse
    frame(s, 232, [out]);
    frame(s, 248, []); // deja de verse
    expect(s.runCount).toBe(2);
    expect(s.runs.map((r) => [r.id, r.start, r.ms, r.o346])).toEqual([['b', 0, 200, 0], ['b', 232, 0, 0]]);
    expect(s.open).toEqual({});
    expect(s.dts).toEqual([100, 100, 16, 16, 16]);
  });

  test('O-349: las pasadas que cruza cada tramo, mientras está fuera y hasta el frame que lo cierra', () => {
    const s = newScan();
    const out = plate('b', box(300, 0, 119), box(320, 0, 78));
    // H2: fuera 150 ms sin ninguna pasada; la 1.ª, en el frame que lo cierra
    frame(s, 0, [out], null, null, 10);
    frame(s, 75, [out], null, null, 10);
    frame(s, 150, [out], null, null, 10);
    frame(s, 200, [plate('b', box(300, 0))], null, null, 11);
    // H1: cruza 1 pasada sin volver a su caja, y lo cierra la siguiente
    frame(s, 300, [out], null, null, 12);
    frame(s, 420, [out], null, null, 13);
    frame(s, 530, [plate('b', box(300, 0))], null, null, 14);
    expect(s.runs.map((r) => [r.ms, r.passes, r.end])).toEqual([[150, 0, 1], [120, 1, 2]]);
  });

  test('el texto de las 2 funciones corre solo, como en la página', () => {
    const scan = new Function(`return (${newScan.toString()})()`)() as FrameScan;
    const run = new Function(`return (${scanFrame.toString()})`)() as typeof scanFrame;
    run(scan, [plate('a', box(0, 0)), plate('b', box(60, 0, 119), box(82, 0, 78))], 0, null, null, OUT_PX, OUT_MS, 0);
    expect([scan.o346Frames, scan.overlapFrames]).toEqual([1, 0]);
  });
});
