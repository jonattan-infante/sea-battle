// AC-235 (d): el veredicto por test leído del informe JSON de Playwright (la forma de playwright/lib/reporters/json.js 1.56:
// tags sin la @, el cuerpo de los adjuntos en base64 y el stdout por entradas), con la vara única de O-280 y la salvaguarda
import fs from 'fs';
import path from 'path';
import { CADENCE_NOT_VERIFIED, cadenceStats, describeStats, FRAMES_VERIFIED, gpuVerdict, NOT_VERIFIED, NOT_VERIFIED_MS, NOTE_NOT_VERIFIED, TIMEOUT_RED } from '../cadence';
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
  expect(rows[0].failures).toEqual([]);
  expect(rows[1].failures).toEqual(['Error: expect(received).toBeLessThan(expected)']); // la 1.ª línea, sin los colores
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
  expect(nv.text).toContain('- camera.spec.ts:2 B @gpu [desktop], NO VERIFICADO por cadencia · 25.0 % del tiempo en frames de ≤ 34 ms');
  expect(nv.text).toContain('frames de ≤ 34 ms (vara ≥ 90 %), p50 16.7 / p90 100 / máx. 100 ms, 22.5 fps, 600 intervalos\n  - Error: timeout\n'); // O-305: debajo, una por línea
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

// O-305 (QA-106; «Aceptación de QA-106», §2): con expect.soft caen varias aserciones, y la salvaguarda 2 necesita todas. El
// resumen da la 1.ª línea de cada error de los que no salen verdes, una por línea. Con el informe real del run 46337978636
// (hud-plates :322 y :349, 2 errores cada uno), recortado en fixtures/
describe('O-305: el resumen da cada aserción que cae', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const real = require('./fixtures/gpu-report-46337978636-hud-plates.json') as JsonReport;
  const AD20 = 'Error: AD-20: 0 commits de React durante el recorrido';

  test('las filas llevan la 1.ª línea de cada error, en orden', () => {
    const rows = gpuRows(real);
    expect(rows.map((r) => [r.where, r.project, r.failures])).toEqual([
      ['hud-plates.spec.ts:322', 'desktop', ['Error: action-bar: vuelta en ≤ 250 ms', AD20]],
      ['hud-plates.spec.ts:349', 'mobile', [AD20, 'Error: aviso 1: la placa vuelve en ≤ 250 ms cuando el aviso sale']]
    ]);
  });

  test('el resumen da las 2 de cada test, una por línea', () => {
    const lines = gpuSummary(real).text.split('\n');
    for (const [where, errs] of [
      ['hud-plates.spec.ts:322', ['Error: action-bar: vuelta en ≤ 250 ms', AD20]],
      ['hud-plates.spec.ts:349', [AD20, 'Error: aviso 1: la placa vuelve en ≤ 250 ms cuando el aviso sale']]
    ] as const) {
      const at = lines.findIndex((l) => l.startsWith(`- ${where} `));
      expect(at).toBeGreaterThanOrEqual(0);
      expect(lines.slice(at + 1, at + 3)).toEqual(errs.map((e) => `  - ${e}`));
    }
  });

  test('un resultado sin errors[] (solo error) da esa línea; sin ninguno, «sin mensaje de error»', () => {
    const rows = gpuRows(
      report([
        spec('A @gpu', 1, 'desktop', [{ status: 'failed', duration: 1, attachments: [], stdout: [], error: { message: 'Error: solo error\n  at x' } }]),
        spec('B @gpu', 2, 'desktop', [{ status: 'failed', duration: 1, attachments: [], stdout: [] }])
      ])
    );
    expect(rows.map((r) => r.failures)).toEqual([['Error: solo error'], []]);
    expect(gpuSummary(report([spec('B @gpu', 2, 'desktop', [{ status: 'failed', duration: 1, attachments: [], stdout: [] }])])).text).toContain('  - sin mensaje de error');
  });
});

// O-312 (QA-112 §7; la decisión, en BACKLOG, «Aceptación de QA-111 (#152), rechazo de QA-112 (#153) y triaje de O-312», §3): un @gpu
// que pasa con una anotación «NO VERIFICADA» no es un verde sin más. (i) Si es de una cota en ms y el test aserta su regla en frames,
// cuenta como verificado; (ii) si deja una aserción sin nada equivalente, NO VERIFICADO, y va a «Límites conocidos»
describe('O-312: las anotaciones de un @gpu que pasa', () => {
  // D25 a 150 ms por frame (QA-112 r7), el informe real recortado: pasa sin asertar el mínimo de bocanadas
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const r7 = require('./fixtures/gpu-report-qa112-r7-d25-150.json') as JsonReport;
  const D25 = 'D25: el mínimo de bocanadas (12) NO VERIFICADO: las 10 muestras tienen algún frame de más de 100 ms en sus 3,4 s (el peor, 167 ms)';
  const MS = 'AD-32 1440×900 · minimap: vuelta en 180 ms NO VERIFICADA (la cota de 250 ms solo se aserta a ≥ 30 fps)';
  const noted = (status: string, notes: { type: string; description?: string }[], c: Stats | null = SMOOTH) => ({ ...result(status, c), annotations: notes });
  const ms = { type: NOT_VERIFIED_MS, description: MS };
  const puffs = { type: NOT_VERIFIED, description: D25 };

  test('(a) D25 de r7 sale NO VERIFICADO, en una fila propia con su caso y el texto de su anotación; no tumba el job', () => {
    expect(gpuRows(r7).map((r) => [r.where, r.status, r.verdict, r.notes])).toEqual([['damage-vfx.spec.ts:108', 'passed', NOTE_NOT_VERIFIED, [{ text: D25, inFrames: false }]]]);
    const s = gpuSummary(r7);
    expect(s.fail).toBe(false);
    expect(s.text).toContain(`1 tests (la lista de la decisión 4 son 21) · verdes 0 · ${NOTE_NOT_VERIFIED} 1 · `);
    const row = s.text.split('\n').find((l) => l.startsWith('| damage-vfx.spec.ts:108 D25'))!;
    expect(row).toContain(`| desktop | (ii) sin nada equivalente: a «Límites conocidos» | ${D25} | ${NOTE_NOT_VERIFIED} |`);
  });

  test('(b) una cota en ms cuyo test aserta la regla en frames sale verificado en frames, en su fila y con su texto', () => {
    const rep = report([spec('AD-32 @gpu', 322, 'desktop', [noted('passed', [ms], BIMODAL)]), spec('AC-24 @gpu', 94, 'desktop', [noted('passed', [])])]);
    expect(gpuRows(rep).map((r) => r.verdict)).toEqual([FRAMES_VERIFIED, 'verde']);
    const s = gpuSummary(rep);
    expect(s.fail).toBe(false);
    expect(s.text).toContain(`verdes 1 · ${FRAMES_VERIFIED} 1 · ${CADENCE_NOT_VERIFIED} 0`);
    expect(s.text).toContain(`| camera.spec.ts:322 AD-32 @gpu | desktop | (i) cota en ms, con su regla en frames asertada | ${MS} | ${FRAMES_VERIFIED} |`);
    expect(s.text).not.toContain('| camera.spec.ts:94 AC-24 @gpu | desktop | ('); // sin anotación, sin fila propia
  });

  test('basta una del caso (ii) para que no cuente, y una anotación sin clasificar es del caso (ii)', () => {
    const rows = gpuRows(
      report([
        spec('A @gpu', 1, 'desktop', [noted('passed', [ms, puffs])]),
        spec('B @gpu', 2, 'desktop', [noted('passed', [{ type: 'NO VERIFICADO', description: 'otra' }])]),
        spec('C @gpu', 3, 'desktop', [noted('passed', [{ type: 'issue', description: 'ajena' }])])
      ])
    );
    expect(rows.map((r) => [r.verdict, r.notes.length])).toEqual([[NOTE_NOT_VERIFIED, 2], [NOTE_NOT_VERIFIED, 1], ['verde', 0]]);
  });

  test('un test que cae se decide por su estado y su cadencia, como antes; con reintentos cuentan las anotaciones del último', () => {
    const rows = gpuRows(
      report([
        spec('A @gpu', 1, 'desktop', [noted('failed', [ms], SMOOTH)]),
        spec('B @gpu', 2, 'desktop', [noted('failed', [puffs], BIMODAL)]),
        spec('C @gpu', 3, 'desktop', [noted('failed', [puffs]), noted('passed', [])])
      ])
    );
    expect(rows.map((r) => r.verdict)).toEqual(['rojo', CADENCE_NOT_VERIFIED, 'verde']);
    expect(gpuVerdict('skipped', 'skipped', null, [puffs])).toBe('saltado');
  });

  test('la salvaguarda de §5: un verde o un verificado en frames de la versión anterior que ahora es NO VERIFICADO por anotación vuelve a producto', () => {
    const one = (notes: { type: string; description?: string }[]) => report([spec('A @gpu', 1, 'desktop', [noted('passed', notes)])]);
    for (const before of [one([]), one([ms])])
      expect(gpuSummary(one([puffs]), undefined, before).text).toContain(`**Salvaguarda: 1 verdes en la versión anterior dan ahora ${NOTE_NOT_VERIFIED}; vuelven a producto con el run:** camera.spec.ts:1 A @gpu [desktop]`);
    expect(gpuSummary(one([ms]), undefined, one([])).text).toContain('Salvaguarda: ningún verde de la versión anterior da ahora');
    expect(gpuSummary(one([puffs]), undefined, one([puffs])).text).toContain('Salvaguarda: ningún verde de la versión anterior da ahora');
  });

  // Cada anotación dice su caso con su tipo. Las de los @gpu: D25, el (ii); la vuelta de AD-32, que aserta siempre su regla en
  // frames, el (i). Ninguna escribe el tipo a mano
  test('los specs anotan con los 2 tipos, y D25 y AD-32 con el suyo', () => {
    const dir = path.join(__dirname, '..');
    const typesOf = (f: string) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/annotations\.push\(\{ type: ([^,]+),/g)].map((m) => m[1]);
    expect(typesOf('damage-vfx.spec.ts')).toEqual(['NOT_VERIFIED']);
    expect(typesOf('hud-plates.spec.ts')).toEqual(['NOT_VERIFIED_MS']);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) for (const t of typesOf(f)) expect([f, t]).toEqual([f, expect.stringMatching(/^NOT_VERIFIED(_MS)?$/)]);
  });
});

// O-322 (producto, 2026-12-07; BACKLOG, «O-322: un @gpu que agota su tiempo es un rojo, también sin la vara de cadencia»): con el
// informe real del run 47743440802, recortado. AC-119 agotó sus 120 s en una sola espera, y el job salía en verde
describe('O-322: un @gpu que agota su tiempo es rojo', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const real = require('./fixtures/gpu-report-47743440802-timeout.json') as JsonReport;
  const READ = 'Agotan su tiempo: ';

  test('AC-119 (timedOut, sin la vara) sale rojo con su texto y tumba el job; AC-14 (failed, sin la vara) sigue NO VERIFICADO', () => {
    expect(gpuRows(real).map((r) => [r.where, r.status, Math.round(r.cadence!.okShare! * 1000) / 10, r.verdict])).toEqual([
      ['free-view.spec.ts:261', 'timedOut', 37.7, TIMEOUT_RED],
      ['gameplay.spec.ts:62', 'failed', 24.7, CADENCE_NOT_VERIFIED]
    ]);
    const s = gpuSummary(real);
    expect(s.fail).toBe(true);
    expect(s.text).toContain(`verdes 0 · ${CADENCE_NOT_VERIFIED} 1 · rojos 1 · saltados 0`);
    const lines = s.text.split('\n');
    const at = lines.findIndex((l) => l.startsWith('- free-view.spec.ts:261 AC-119'));
    expect(lines[at]).toContain(`[desktop], ${TIMEOUT_RED} · 37.7 % del tiempo`);
    expect(lines[at + 1]).toBe('  - Test timeout of 120000ms exceeded.');
  });

  test('el resumen explica la regla junto a la vara y, solo si hay un timedOut, remite a cómo se lee', () => {
    const rule = (t: string) => t.split('\n').find((l) => l.startsWith('La vara única (O-280)'))!;
    const s = gpuSummary(real).text;
    expect(rule(s)).toContain('Uno que no acaba, porque agota su tiempo o se interrumpe, es rojo también sin la vara (O-322)');
    expect(s).toContain(`**${READ}free-view.spec.ts:261 AC-119`);
    expect(s).toContain('§2 de «O-322» en BACKLOG.md');
    expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('timedOut', SMOOTH)])])).text).toContain(`**${READ}camera.spec.ts:1 A @gpu [desktop]`);
    expect(gpuSummary(report([spec('A @gpu', 1, 'desktop', [result('failed', BIMODAL)])])).text).not.toContain(READ);
  });
});
