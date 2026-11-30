// AC-235 (e) partido en 3 (§2 de «Decisiones de Jonattan del 2026-11-30»): (e1) puerta de la red, (e2) dato con regla del
// barco propio y (e3) el Δ de la entrada con la vara única de cadencia
import { E1_CACHE_MS, E2_OWN_MS, EntryRun, networkOf, profileVerdict } from '../entry-verdict';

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
  expect(networkOf(es, '/models/a.glb', '/models/a.ktx2')).toEqual({ cacheAllMs: 5100, ownNetMs: 500 });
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
