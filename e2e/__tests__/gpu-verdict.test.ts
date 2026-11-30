// AC-235 (d): el veredicto por test leído del informe JSON de Playwright (la forma de playwright/lib/reporters/json.js 1.56:
// tags sin la @, el cuerpo de los adjuntos en base64 y el stdout por entradas), con la vara única de O-280 y la salvaguarda
import { CADENCE_NOT_VERIFIED, cadenceStats, describeStats } from '../cadence';
import { gpuRows, gpuSummary, JsonReport } from '../gpu-verdict';

const SMOOTH = cadenceStats(Array(600).fill(16.7)); // pasa la vara
const BIMODAL = cadenceStats(Array.from({ length: 600 }, (_, i) => (i % 3 === 0 ? 100 : 16.7))); // no la pasa (25 %)
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
type Stats = ReturnType<typeof cadenceStats>;
const result = (status: string, c: Stats | null, opts: { attach?: boolean; error?: string } = {}) => ({
  status,
  duration: 12_345,
  attachments: opts.attach === false || !c ? [] : [{ name: 'cadence', contentType: 'application/json', body: b64({ ...c, maxMs: 34, okShareMin: 0.9 }) }],
  stdout: opts.attach === false && c ? [{ text: `AC-235 (d) cadencia [desktop] x: ${describeStats(c)} · ${status} → …\n` }] : [],
  errors: opts.error ? [{ message: `\u001b[31m${opts.error}\u001b[39m\n\n  at camera.spec.ts:99` }] : []
});
const spec = (title: string, line: number, project: string, results: unknown[], tags = ['gpu']) => ({
  title,
  file: 'camera.spec.ts',
  line,
  tags,
  tests: [{ projectName: project, expectedStatus: 'passed', results }]
});
const report = (specs: unknown[], errors: unknown[] = []): JsonReport => ({ suites: [{ specs: [], suites: [{ specs }] }], errors } as unknown as JsonReport);

test('lee el estado, la cadencia del adjunto y el veredicto de cada @gpu, también en suites anidadas, y deja fuera los que no lo son', () => {
  const rows = gpuRows(
    report([
      spec('AC-24 @gpu', 94, 'desktop', [result('passed', SMOOTH)]),
      spec('AC-25 @gpu', 109, 'desktop', [result('failed', BIMODAL, { error: 'Error: expect(received).toBeLessThan(expected)' })]),
      spec('AC-24 @mobile @gpu', 101, 'mobile', [result('timedOut', SMOOTH)]),
      spec('AC-1 sin gpu', 10, 'desktop', [result('failed', SMOOTH)], [])
    ])
  );
  expect(rows.map((r) => [r.where, r.project, r.status, r.cadence?.okShare, r.verdict])).toEqual([
    ['camera.spec.ts:94', 'desktop', 'passed', 1, 'verde'],
    ['camera.spec.ts:109', 'desktop', 'failed', BIMODAL.okShare, CADENCE_NOT_VERIFIED],
    ['camera.spec.ts:101', 'mobile', 'timedOut', 1, 'rojo']
  ]);
  expect(rows[0].durationS).toBe(12);
  expect(rows[0].failure).toBeNull();
  expect(rows[1].failure).toBe('Error: expect(received).toBeLessThan(expected)'); // la 1.ª línea, sin los colores
});

test('sin el adjunto, la cadencia sale de la línea del log; sin ninguna de las 2, o sin resultado, es un rojo sin cadencia', () => {
  const rows = gpuRows(
    report([
      spec('A @gpu', 1, 'desktop', [result('failed', BIMODAL, { attach: false })]),
      spec('B @gpu', 2, 'desktop', [{ status: 'failed', duration: 1, attachments: [], stdout: [] }]),
      spec('C @gpu', 3, 'desktop', [])
    ])
  );
  expect(rows[0].cadence).toEqual({ okShare: 0.25, p50: 16.7, p90: 100, max: 100, fps: 22.5, intervals: 600 });
  expect(rows.map((r) => r.verdict)).toEqual([CADENCE_NOT_VERIFIED, 'rojo sin cadencia', 'rojo sin cadencia']);
});

test('con reintentos, cuenta el último resultado', () => {
  const [row] = gpuRows(report([spec('A @gpu', 1, 'desktop', [result('failed', SMOOTH), result('passed', SMOOTH)])]));
  expect(row.verdict).toBe('verde');
});

test('el job cae con un rojo de verdad, con un error del informe o sin ningún @gpu; no con un NO VERIFICADO por cadencia', () => {
  const nv = gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('passed', SMOOTH)]), spec('B @gpu', 2, 'desktop', [result('failed', BIMODAL, { error: 'Error: timeout' })])]), 24);
  expect(nv.fail).toBe(false);
  expect(nv.text).toContain(`2 tests (la lista de la decisión 4 son 21) · verdes 1 · ${CADENCE_NOT_VERIFIED} 1 · rojos 0 · saltados 0 · 24 min desde el checkout (la vara: 30)`);
  expect(nv.text).toContain('| 2 | desktop | camera.spec.ts:2 B @gpu | failed | 25 | 16.7 | 100 | 100 | 22.5 | 600 | 12 | NO VERIFICADO por cadencia |');
  // La salvaguarda de §5: la aserción que cae, para que QA aplique la regla de las que no dependen del ritmo de frames
  expect(nv.text).toContain('- camera.spec.ts:2 B @gpu [desktop], NO VERIFICADO por cadencia: Error: timeout · 25.0 % del tiempo en frames de ≤ 34 ms');
  expect(nv.text).toContain('Salvaguarda: sin run de referencia de la versión anterior (la primera referencia es el run de la 1.4)');
  expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('failed', SMOOTH)])])).fail).toBe(true);
  expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('passed', SMOOTH)])], [{ message: 'Error: config\n  at x' }])).fail).toBe(true);
  expect(gpuSummary(report([])).fail).toBe(true);
  expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('passed', SMOOTH)])]), 31).text).toContain('31 min desde el checkout: pasa de 30 min, vuelve a producto (decisión 4)');
});

test('la salvaguarda: un verde de la versión anterior que ahora da NO VERIFICADO vuelve a producto; uno que ya lo era, no', () => {
  const previous = report([spec('A @gpu', 1, 'desktop', [result('passed', SMOOTH)]), spec('B @gpu', 2, 'desktop', [result('failed', BIMODAL)])]);
  const now = report([spec('A @gpu', 1, 'desktop', [result('failed', BIMODAL)]), spec('B @gpu', 2, 'desktop', [result('failed', BIMODAL)])]);
  const s = gpuSummary(now, undefined, previous);
  expect(s.fail).toBe(false);
  expect(s.text).toContain(`**Salvaguarda: 1 verdes en la versión anterior dan ahora ${CADENCE_NOT_VERIFIED}; vuelven a producto con el run:** camera.spec.ts:1 A @gpu [desktop]`);
  expect(gpuSummary(previous, undefined, previous).text).toContain(`Salvaguarda: ningún verde de la versión anterior da ahora ${CADENCE_NOT_VERIFIED}`);
});
