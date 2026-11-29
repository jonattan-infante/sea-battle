// AC-235 (d): el veredicto por test leído del informe JSON de Playwright (la forma de playwright/lib/reporters/json.js 1.56:
// tags sin la @, el cuerpo de los adjuntos en base64 y el stdout por entradas)
import { CADENCE_NOT_VERIFIED } from '../cadence';
import { gpuRows, gpuSummary, JsonReport } from '../gpu-verdict';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
const result = (status: string, median: number | null, opts: { attach?: boolean; intervals?: number } = {}) => ({
  status,
  duration: 12_345,
  attachments: opts.attach === false ? [] : [{ name: 'cadence', contentType: 'application/json', body: b64({ intervals: opts.intervals ?? 600, median, maxMs: 34 }) }],
  stdout: opts.attach === false ? [{ text: `AC-235 (d) cadencia [desktop] x: mediana entre frames ${median ?? '—'} ms en ${opts.intervals ?? 600} intervalos (vara 34 ms) · ${status} → …\n` }] : []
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
      spec('AC-24 @gpu', 94, 'desktop', [result('passed', 16.7)]),
      spec('AC-25 @gpu', 109, 'desktop', [result('failed', 41.2)]),
      spec('AC-24 @mobile @gpu', 101, 'mobile', [result('timedOut', 16.6)]),
      spec('AC-1 sin gpu', 10, 'desktop', [result('failed', 16.7)], [])
    ])
  );
  expect(rows.map((r) => [r.where, r.project, r.status, r.cadence?.median, r.verdict])).toEqual([
    ['camera.spec.ts:94', 'desktop', 'passed', 16.7, 'verde'],
    ['camera.spec.ts:109', 'desktop', 'failed', 41.2, CADENCE_NOT_VERIFIED],
    ['camera.spec.ts:101', 'mobile', 'timedOut', 16.6, 'rojo']
  ]);
  expect(rows[0].durationS).toBe(12);
});

test('sin el adjunto, la cadencia sale de la línea del log; sin ninguna de las 2, o sin resultado, es un rojo sin cadencia', () => {
  const rows = gpuRows(
    report([
      spec('A @gpu', 1, 'desktop', [result('failed', 50, { attach: false, intervals: 80 })]),
      spec('B @gpu', 2, 'desktop', [{ status: 'failed', duration: 1, attachments: [], stdout: [] }]),
      spec('C @gpu', 3, 'desktop', [])
    ])
  );
  expect(rows.map((r) => [r.cadence, r.verdict])).toEqual([
    [{ median: 50, intervals: 80, maxMs: 34 }, CADENCE_NOT_VERIFIED],
    [null, 'rojo sin cadencia'],
    [null, 'rojo sin cadencia']
  ]);
});

test('con reintentos, cuenta el último resultado', () => {
  const [row] = gpuRows(report([spec('A @gpu', 1, 'desktop', [result('failed', 16.7), result('passed', 16.7)])]));
  expect(row.verdict).toBe('verde');
});

test('el job cae con un rojo de verdad, con un error del informe o sin ningún @gpu; no con un NO VERIFICADO por cadencia', () => {
  const nv = gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('passed', 16.7)]), spec('B @gpu', 2, 'desktop', [result('failed', 80)])]), 24);
  expect(nv.fail).toBe(false);
  expect(nv.text).toContain(`2 tests (la lista de la decisión 4 son 21) · verdes 1 · ${CADENCE_NOT_VERIFIED} 1 · rojos 0 · saltados 0 · 24 min desde el checkout (la vara: 30)`);
  expect(nv.text).toContain('| 2 | desktop | camera.spec.ts:2 B @gpu | failed | 80 | 600 | 12 | NO VERIFICADO por cadencia |');
  expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('failed', 16.7)])])).fail).toBe(true);
  expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('passed', 16.7)])], [{ message: 'Error: config\n  at x' }])).fail).toBe(true);
  expect(gpuSummary(report([])).fail).toBe(true);
  expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('passed', 16.7)])]), 31).text).toContain('31 min desde el checkout: pasa de 30 min, vuelve a producto (decisión 4)');
});
