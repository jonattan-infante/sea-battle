// AC-76 (b) (1.4.2; BACKLOG, «O-343, el hueco 2…», §3; ART-DIRECTION §11.7): el juicio de (b4) en cada frame, puro. El e2e lo corre en
// la página tal cual (su texto, como geometryArrays en hostile-signatures.spec.ts) en cada requestAnimationFrame, y lo prueba
// e2e/__tests__/plate-frames.test.ts. Por eso newScan() y scanFrame() no usan nada de fuera de su cuerpo: las cotas entran como
// argumentos.
//
// runtime.plateRects() da 2 cajas por placa visible en las mismas coordenadas: la dibujada (el DOM, con la recarga si se ve) y
// `layer`, la caja con la que decide la capa en ese frame. Un frame cuenta como solapado si 2 placas visibles se solapan en sus cajas
// dibujadas (área > 0), salvo 2 excepciones, que van aparte y al log:
// - la pareja de la propia y la del objetivo (O-345);
// - la firma de O-346, con las 3 condiciones en ese frame: (i) al menos una de las 2 se dibuja fuera de su caja de la capa en > 1 px por
//   algún lado; (ii) las 2 cajas de la capa no se solapan (área 0); (iii) cada una de las que sobresalen lleva ≤ 120 ms seguidos fuera
//   de su caja, desde el 1.er frame del tramo, con el tiempo de requestAnimationFrame.
// Además, los tramos de cada placa fuera de su caja (> 1 px), se solape o no: se abren en el 1.er frame fuera y se cierran cuando la
// placa vuelve a su caja o deja de verse. O-349 (BACKLOG, «O-333 tras QA-153…», §3): cada tramo lleva las pasadas de la capa
// (runtime.platePasses()) que cruza mientras está fuera y hasta el frame que lo cierra, para la regla de H1 y H2.
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PlateRect extends Rect {
  id: string;
  layer: Rect;
}
export interface OutRun {
  id: string;
  start: number; // ms, tiempo de requestAnimationFrame del 1.er frame fuera
  ms: number; // lo que lleva fuera, hasta el último frame visto
  px: number; // lo más que sobresalió
  o346: number; // frames con la firma de O-346 en el tramo
  p0: number; // el contador de pasadas en el 1.er frame fuera
  passes: number; // las pasadas que corrieron mientras estaba fuera (del 1.er frame fuera al último)
  end: number; // las pasadas hasta el frame que lo cierra (−1 mientras está abierto)
}
export interface FrameScan {
  frames: number;
  first: number;
  last: number;
  ms: number; // desde el primer frame medido
  overlapFrames: number; // los que cuentan (la aserción)
  overlaps: string[]; // el detalle de los primeros 20
  pairFrames: number; // la propia y la del objetivo montadas (O-345, como dato)
  pair: string[];
  o346Frames: number; // con la firma de O-346 (como dato)
  o346: string[];
  runs: OutRun[]; // los tramos ya cerrados (los primeros 200)
  runCount: number;
  open: Record<string, OutRun>; // los tramos abiertos
  dts: number[]; // el intervalo entre frames, entero, para la mediana y el p95
}

// Las cotas de §3: > 1 px fuera de la caja (el margen de la guarda) y ≤ 120 ms seguidos (< 100 ms hasta la pasada siguiente, más 1 frame)
export const OUT_PX = 1;
export const OUT_MS = 120;

export function newScan(): FrameScan {
  return { frames: 0, first: 0, last: 0, ms: 0, overlapFrames: 0, overlaps: [], pairFrames: 0, pair: [], o346Frames: 0, o346: [], runs: [], runCount: 0, open: {}, dts: [] };
}

// Un frame: `now`, el tiempo de requestAnimationFrame; `me` y `focus`, la propia y la del objetivo (o null); `passes`, el contador de
// pasadas de la capa
export function scanFrame(scan: FrameScan, r: PlateRect[], now: number, me: string | null, focus: string | null, outPx: number, outMs: number, passes: number): void {
  const area = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  // Lo que sobresale la caja dibujada de la de la capa, por el lado que más
  const excess = (p: PlateRect) => Math.max(p.layer.x - p.x, p.layer.y - p.y, p.x + p.w - (p.layer.x + p.layer.w), p.y + p.h - (p.layer.y + p.layer.h));
  const fmt = (b: Rect) => [b.x, b.y, b.w, b.h].map((v) => v.toFixed(1)).join(', ');
  const close = (id: string) => {
    const run = scan.open[id];
    run.end = passes - run.p0;
    delete scan.open[id];
    scan.runCount++;
    if (scan.runs.length < 200) scan.runs.push(run);
  };
  if (!scan.frames) scan.first = now;
  else scan.dts.push(now - scan.last);
  scan.last = now;
  scan.frames++;
  scan.ms = now - scan.first;
  const out = new Map<string, number>();
  for (const p of r) {
    const e = excess(p);
    const run = scan.open[p.id];
    if (e > outPx) {
      out.set(p.id, e);
      if (run) {
        run.ms = now - run.start;
        run.px = Math.max(run.px, e);
        run.passes = passes - run.p0;
      } else scan.open[p.id] = { id: p.id, start: now, ms: 0, px: e, o346: 0, p0: passes, passes: 0, end: -1 };
    } else if (run) close(p.id);
  }
  for (const id of Object.keys(scan.open)) if (!r.some((p) => p.id === id)) close(id);
  let bad = false;
  let pair = false;
  let o346 = false;
  for (let i = 0; i < r.length; i++) {
    for (let j = i + 1; j < r.length; j++) {
      const a = r[i], b = r[j];
      const drawn = area(a, b);
      if (drawn <= 0) continue;
      const layer = area(a.layer, b.layer);
      const sticking = [a, b].filter((p) => out.has(p.id));
      const line = `${a.id} y ${b.id} a ${(now / 1000).toFixed(2)} s: ${drawn.toFixed(1)} px² dibujadas (${fmt(a)} y ${fmt(b)}), ${layer.toFixed(1)} px² en la capa (${fmt(a.layer)} y ${fmt(b.layer)})${sticking.map((p) => ` · ${p.id} sobresale ${out.get(p.id)!.toFixed(1)} px desde hace ${scan.open[p.id].ms.toFixed(0)} ms`).join('')}`;
      if (me && focus && (a.id === me || b.id === me) && (a.id === focus || b.id === focus)) {
        pair = true;
        if (scan.pair.length < 20) scan.pair.push(line);
      } else if (sticking.length > 0 && layer === 0 && sticking.every((p) => scan.open[p.id].ms <= outMs)) {
        o346 = true;
        for (const p of sticking) scan.open[p.id].o346++;
        if (scan.o346.length < 20) scan.o346.push(line);
      } else {
        bad = true;
        if (scan.overlaps.length < 20) scan.overlaps.push(line);
      }
    }
  }
  if (bad) scan.overlapFrames++;
  if (pair) scan.pairFrames++;
  if (o346) scan.o346Frames++;
}
