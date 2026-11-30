// AC-235 (e) partido en 3 (§2 de «Decisiones de Jonattan del 2026-11-30»): (e1) puerta de la red, (e2) dato con regla del
// barco propio y (e3) el Δ de la entrada con la vara única de cadencia
import { cacheFrameGaps, describeE1, E1_CACHE_MS, E2_OWN_MS, EntryRun, networkOf, profileVerdict } from '../entry-verdict';

const SMOOTH = Array(30).fill(16.7);
const BIMODAL = Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? 100 : 16.7));
// 20 corridas por brazo; over(i) da lo que cambia en la corrida i del brazo B
function runs(over: (i: number) => Partial<EntryRun> = () => ({}), hoy: Partial<EntryRun> = {}): EntryRun[] {
  const out: EntryRun[] = [];
  for (let i = 0; i < 20; i++) {
    out.push({ arm: 'hoy', shownAt: 1000, ownBytes: 90_000, cacheAllMs: 6000, ownNetMs: 300, frameGaps: SMOOTH, ...hoy });
    out.push({ arm: 'B', shownAt: 1300, ownBytes: 90_000, cacheAllMs: 6000, ownNetMs: 300, frameGaps: SMOOTH, ...over(i) });
  }
  return out;
}

test('networkOf: (e1) de la primera petición al último responseEnd; (e2) la suma de las 2 duraciones, sin el hueco', () => {
  const es = [
    { path: '/models/a.glb', start: 100, end: 400 },
    { path: '/models/a.ktx2', start: 900, end: 1100 }, // 500 ms de hueco que no cuentan
    { path: '/models/b.glb', start: 120, end: 5200 }
  ];
  expect(networkOf(es, '/models/a.glb', '/models/a.ktx2')).toEqual({ cacheAllMs: 5100, ownNetMs: 500, netSumMs: 300 + 200 + 5080 });
  expect(networkOf(es, '/models/a.glb', '/models/x.ktx2').ownNetMs).toBeNull();
  expect(networkOf(es, '/models/a.glb', null).ownNetMs).toBeNull();
});

describe('(e1) la red: puerta', () => {
  test('en el hotspot, el p95 de las 20 corridas del brazo B ≤ 10 s y el GLB propio ≤ 120 000 B', () => {
    expect(profileVerdict('hotspot', runs()).e1).toMatchObject({ cacheP95: 6000, cacheGated: true, pass: true });
    // 1 de 20 por encima: el p95 (la 19.ª de 20) sigue dentro; con 2, no
    expect(profileVerdict('hotspot', runs((i) => (i < 1 ? { cacheAllMs: 12_000 } : {}))).e1.pass).toBe(true);
    expect(profileVerdict('hotspot', runs((i) => (i < 2 ? { cacheAllMs: E1_CACHE_MS + 1 } : {}))).e1.pass).toBe(false);
    expect(profileVerdict('hotspot', runs(() => ({ ownBytes: 120_001 }))).e1.pass).toBe(false);
  });
  test('la caché solo es puerta en el hotspot; el GLB propio, en todos', () => {
    expect(profileVerdict('casa', runs(() => ({ cacheAllMs: 20_000 }))).e1).toMatchObject({ cacheGated: false, pass: true });
    expect(profileVerdict('hotspot-malo', runs(() => ({ ownBytes: 130_000 }))).e1.pass).toBe(false);
  });
  test('no depende de la cadencia', () => {
    expect(profileVerdict('hotspot', runs(() => ({ frameGaps: BIMODAL }))).e1.pass).toBe(true);
  });
});

describe('(e2) la red del barco propio: dato con regla', () => {
  test('en casa, ≥ 19 de 20 corridas ≤ 500 ms; 18, no (hallazgo P2 de una 1.4.x)', () => {
    expect(profileVerdict('casa', runs((i) => (i < 1 ? { ownNetMs: 900 } : {}))).e2).toMatchObject({ onTime: 19, of: 20, rule: { min: 19, pass: true } });
    expect(profileVerdict('casa', runs((i) => (i < 2 ? { ownNetMs: E2_OWN_MS + 1 } : {}))).e2.rule).toEqual({ min: 19, pass: false });
  });
  test('una corrida sin las 2 entradas no está a tiempo, y no entra en la mediana', () => {
    const v = profileVerdict('casa', runs((i) => (i < 2 ? { ownNetMs: null } : { ownNetMs: 200 + i })));
    expect([v.e2.onTime, v.e2.median, v.e2.rule?.pass]).toEqual([18, 210, false]);
  });
  test('en el hotspot y en el hotspot malo, solo dato', () => {
    expect(profileVerdict('hotspot', runs(() => ({ ownNetMs: 2000 }))).e2.rule).toBeNull();
    expect(profileVerdict('hotspot-malo', runs()).e2.rule).toBeNull();
  });
  test('el control positivo (+600 ms en /models/ en el brazo B) da 0 de 20 en casa, aunque el brazo «hoy» vaya bien', () => {
    expect(profileVerdict('casa', runs(() => ({ ownNetMs: 300 + 600 }))).e2).toMatchObject({ onTime: 0, rule: { pass: false } });
  });
});

describe('(e3) el Δ de la entrada, con la vara única', () => {
  test('con la vara cumplida en el brazo B cuenta: verde ≤ 517 ms, rojo por encima', () => {
    expect(profileVerdict('casa', runs()).e3).toMatchObject({ deltaP95: 300, cadenceOk: true, verdict: 'verde' });
    expect(profileVerdict('hotspot', runs(() => ({ shownAt: 1518 }))).e3).toMatchObject({ deltaP95: 518, verdict: 'rojo' });
  });
  test('sin la vara en el brazo B, NO VERIFICADO por cadencia (sin relanzar), aunque el Δ salga rojo; la del brazo «hoy» no cuenta', () => {
    expect(profileVerdict('casa', runs(() => ({ frameGaps: BIMODAL, shownAt: 3000 }))).e3).toMatchObject({ cadenceOk: false, verdict: 'NO VERIFICADO por cadencia' });
    expect(profileVerdict('casa', runs(() => ({}), { frameGaps: BIMODAL })).e3.verdict).toBe('verde');
  });
  test('en el hotspot malo, solo dato', () => {
    expect(profileVerdict('hotspot-malo', runs(() => ({ shownAt: 5000 }))).e3).toMatchObject({ gated: false, verdict: 'dato' });
  });
  test('la cadencia de cada brazo sale de sus 20 ventanas de entrada juntas', () => {
    const v = profileVerdict('casa', runs((i) => ({ frameGaps: i % 2 ? SMOOTH : BIMODAL })));
    expect(v.e3.cadence.B.intervals).toBe(600);
    expect(v.e3.cadence.hoy.okShare).toBe(1);
  });
});

// O-307 (a) (QA-106; «Aceptación de QA-106», §2): el log de (e1) da la cadencia de la ventana de las 10 (de la primera
// petición al último responseEnd) con la vara única, y la p95 de la suma de las duraciones de red de los 20 archivos, como en
// (e2). Y el veredicto dice en cuál de los 4 casos de O-307 (b) cae: (1) verde, vale; (2) rojo con la ventana dentro de la
// vara, rojo de verdad; (3) rojo fuera de la vara, se relanza una vez; (4) si repite fuera, decide la red (≤ 10 s, pasa por
// la red; si no, rojo de verdad)
describe('O-307 (a): la cadencia de la ventana de las 10 y la red', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const real = require('./fixtures/ac235e-hotspot-46337981307.json') as { summary: { e1: { cacheP95: number; ownBytes: number; pass: boolean } }; runs: EntryRun[] };
  const net = (netSumMs: number, cache: number[]) => ({ netSumMs, cacheFrameGaps: cache });

  test('networkOf suma las duraciones de red de los archivos (responseEnd − startTime), sin los huecos; sin entradas, null', () => {
    expect(networkOf([], 'a', null).netSumMs).toBeNull();
    expect(networkOf([{ path: 'a', start: 0, end: 10 }, { path: 'b', start: 0, end: 0 }], 'a', null).netSumMs).toBe(10); // sin responseEnd no cuenta
  });

  test('cacheFrameGaps: los frames que cubren la ventana, del último que empieza en ella o antes al primero que llega al final', () => {
    const frames = [0, 16.7, 33.4, 150, 166.7, 400, 416.7];
    expect(cacheFrameGaps(frames, [{ path: 'a', start: 20, end: 160 }, { path: 'b', start: 40, end: 380 }])).toEqual([16.7, 116.6, 16.7, 233.3]);
    expect(cacheFrameGaps(frames, [])).toEqual([]);
  });

  test('el run real del hotspot (46337981307): la misma puerta y el caso 1; sin las claves nuevas, la cadencia sale sin frames', () => {
    const e1 = profileVerdict('hotspot', real.runs).e1;
    expect([e1.cacheP95, e1.ownBytes, e1.pass]).toEqual([real.summary.e1.cacheP95, real.summary.e1.ownBytes, real.summary.e1.pass]);
    expect([e1.cacheP95, e1.pass]).toEqual([4932, true]);
    expect(e1.reading.case).toBe(1);
    expect(e1.cadence.intervals).toBe(0);
    expect(e1.netSumP95).toBeNull();
    expect(describeE1('hotspot', e1)).toContain('caso 1: verde, vale con cualquier cadencia');
  });

  test('caso 2: rojo con la ventana dentro de la vara, rojo de verdad', () => {
    const e1 = profileVerdict('hotspot', runs(() => ({ cacheAllMs: 12_000, ...net(9_000, SMOOTH) }))).e1;
    expect([e1.pass, e1.cadenceOk, e1.reading.case]).toEqual([false, true, 2]);
    expect(describeE1('hotspot', e1)).toContain('caso 2: rojo con la ventana de las 10 dentro de la vara, rojo de verdad');
  });

  test('caso 3: rojo fuera de la vara, se relanza una vez; el texto dice qué daría el caso 4 con la red', () => {
    const byNet = profileVerdict('hotspot', runs(() => ({ cacheAllMs: 12_000, ...net(E1_CACHE_MS, BIMODAL) }))).e1;
    expect([byNet.pass, byNet.cadenceOk, byNet.reading.case, byNet.reading.byNetwork, byNet.netSumP95]).toEqual([false, false, 3, true, E1_CACHE_MS]);
    expect(describeE1('hotspot', byNet)).toContain('caso 3: rojo fuera de la vara, se relanza una vez; si repite fuera de la vara, caso 4: la suma de las duraciones de red, p95 10000 ms (≤ 10000), pasa por la red');
    const red = profileVerdict('hotspot', runs(() => ({ cacheAllMs: 12_000, ...net(E1_CACHE_MS + 1, BIMODAL) }))).e1;
    expect([red.reading.case, red.reading.byNetwork]).toEqual([3, false]);
    expect(describeE1('hotspot', red)).toContain('caso 4: la suma de las duraciones de red, p95 10001 ms (> 10000), rojo de verdad');
  });

  test('el GLB propio por encima es rojo de verdad con cualquier cadencia: es un tamaño de archivo', () => {
    const e1 = profileVerdict('hotspot', runs(() => ({ ownBytes: 120_001, ...net(1_000, BIMODAL) }))).e1;
    expect([e1.pass, e1.cadenceOk, e1.reading.case]).toEqual([false, false, 2]);
  });

  test('la cadencia y la red salen de las 20 corridas del brazo B, también donde la caché es solo dato', () => {
    const v = profileVerdict('casa', runs((i) => net(1000 + i * 100, SMOOTH), net(99_999, BIMODAL))).e1;
    expect(v.cadence.intervals).toBe(20 * SMOOTH.length);
    expect(v.cadenceOk).toBe(true);
    expect(v.netSumP95).toBe(2_800); // la 19.ª de 1000, 1100, …, 2900
    expect(describeE1('casa', v)).toMatch(/las 10 en caché p95 6000 ms \(dato\) · ventana de las 10: 100\.0 % del tiempo en frames de ≤ 34 ms .* · suma de las duraciones de red p95 2800 ms · caso 1/);
  });
});

