// AC-235 (d) (decisión 4 de «QA-90, QA-91 y QA-92», con la vara única de O-280 y la salvaguarda de §5 de «Decisiones de
// Jonattan del 2026-11-30»): el veredicto por test de los @gpu en el runner macOS, leído del informe JSON de Playwright
// (reporter json): el estado de cada test, la cadencia que adjunta e2e/gpu-cadence.ts («cadence»; si falta, la línea del
// log) y sus anotaciones «NO VERIFICADA» (O-312). Lo usa scripts/ci/gpu-verdict.ts en el job gpu-tests de ci.yml
import {
  CADENCE_ATTACHMENT,
  CADENCE_NOT_VERIFIED,
  CadenceStats,
  describeStats,
  FRAMES_VERIFIED,
  GpuCadence,
  gpuVerdict,
  GpuVerdict,
  isRed,
  Note,
  NOTE_NOT_VERIFIED,
  notVerifiedNotes
} from './cadence';

// Lo que usa de la forma del informe (playwright/lib/reporters/json.js, 1.56): los tags van sin la @ y el cuerpo de un
// adjunto, en base64
interface JsonResult {
  status?: string;
  duration: number;
  attachments?: { name: string; body?: string }[];
  stdout?: ({ text: string } | { buffer: string })[];
  errors?: { message?: string }[];
  error?: { message?: string };
  annotations?: Note[];
}
interface JsonTest {
  projectName: string;
  expectedStatus: string;
  results: JsonResult[];
}
interface JsonSpec {
  title: string;
  file: string;
  line: number;
  tags?: string[];
  tests: JsonTest[];
}
interface JsonSuite {
  specs?: JsonSpec[];
  suites?: JsonSuite[];
}
export interface JsonReport {
  suites?: JsonSuite[];
  errors?: { message?: string }[];
}

export interface GpuRow {
  project: string;
  file: string; // relativo a testDir (e2e/)
  where: string; // archivo:línea
  title: string;
  status: string;
  durationS: number;
  cadence: CadenceStats | null;
  verdict: GpuVerdict;
  // La 1.ª línea de cada error de un test que no sale como se esperaba, en orden (salvaguarda de §5: QA las lee en el log).
  // Con expect.soft cae más de una (O-305); vacío si sale bien o no hay mensaje
  failures: string[];
  // O-312: lo que el test deja anotado como NO VERIFICADA, y si es del caso (i) (la cota en ms, con su regla en frames asertada)
  notes: { text: string; inFrames: boolean }[];
}

const stdoutText = (r: JsonResult) => (r.stdout ?? []).map((s) => ('text' in s ? s.text : Buffer.from(s.buffer, 'base64').toString('utf8'))).join('');
// Sin los códigos de color de la terminal, que el reporter json deja en los mensajes
const firstLine = (m: string | undefined) => (m ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').find((l) => l.trim())?.trim() ?? null;
// O-305: cada error del resultado (errors, el de cada aserción que cae) o, sin la lista, el único (error)
const failuresOf = (r: JsonResult | undefined): string[] =>
  (r?.errors?.length ? r.errors : r?.error ? [r.error] : []).map((e) => firstLine(e.message)).filter((l): l is string => l !== null);

function cadenceOf(r: JsonResult | undefined): CadenceStats | null {
  if (!r) return null;
  const att = r.attachments?.find((a) => a.name === CADENCE_ATTACHMENT && a.body);
  if (att) {
    const c = JSON.parse(Buffer.from(att.body!, 'base64').toString('utf8')) as GpuCadence;
    return { intervals: c.intervals, okShare: c.okShare, p50: c.p50, p90: c.p90, max: c.max, fps: c.fps };
  }
  // La línea del log (describeStats): «74.0 % del tiempo en frames de ≤ 34 ms (vara ≥ 90 %), p50 16.7 / p90 100 / máx. 280 ms, 26.8 fps, 1038 intervalos»
  const m = /([\d.]+) % del tiempo en frames de ≤ \d+ ms \(vara[^)]*\), p50 (\S+) \/ p90 (\S+) \/ máx\. (\S+) ms, (\S+) fps, (\d+) intervalos/.exec(stdoutText(r));
  return m ? { okShare: Number(m[1]) / 100, p50: Number(m[2]), p90: Number(m[3]), max: Number(m[4]), fps: Number(m[5]), intervals: Number(m[6]) } : null;
}

export function gpuRows(report: JsonReport): GpuRow[] {
  const rows: GpuRow[] = [];
  const walk = (suite: JsonSuite) => {
    for (const spec of suite.specs ?? []) {
      if (!(spec.tags ?? []).includes('gpu') && !/@gpu\b/.test(spec.title)) continue;
      for (const t of spec.tests) {
        const last = t.results[t.results.length - 1]; // sin reintentos (--retries=0) hay uno; si no, el último
        const status = last?.status ?? 'skipped'; // sin resultado: no llegó a correr
        const cadence = cadenceOf(last);
        const notes = last?.annotations ?? [];
        rows.push({
          project: t.projectName,
          file: spec.file,
          where: `${spec.file}:${spec.line}`,
          title: spec.title,
          status,
          durationS: Math.round((last?.duration ?? 0) / 1000),
          cadence,
          verdict: gpuVerdict(status, t.expectedStatus, cadence, notes),
          failures: status === t.expectedStatus ? [] : failuresOf(last),
          notes: notVerifiedNotes(notes)
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report.suites ?? []) walk(s);
  return rows;
}

// O-306 (c): la clave es proyecto, archivo y título, sin la línea. Un test que cambia de línea entre versiones (porque otro
// entra encima, por ejemplo) se sigue comparando
const key = (r: GpuRow) => `${r.project}|${r.file}|${r.title}`;

// Lo que cuenta como verificado en la versión: verde, o verificado en frames (O-312, caso i). NO VERIFICADO, por cadencia o por
// una anotación del caso (ii)
const isVerified = (v: GpuVerdict | undefined) => v === 'verde' || v === FRAMES_VERIFIED;
const isNotVerified = (v: GpuVerdict) => v === CADENCE_NOT_VERIFIED || v === NOTE_NOT_VERIFIED;

// La salvaguarda de §5: salta con un @gpu verificado en el run de (d) de la versión anterior que ahora da NO VERIFICADO. Sin run
// de referencia (la 1.4 es la primera), el resumen lo dice. O-373: verificado en el 1.er intento o en su relanzamiento, que
// readReference suma a la referencia (el mismo test sale entonces 2 veces, y basta 1)
export function regressions(rows: GpuRow[], previous: JsonReport): GpuRow[] {
  const before = new Set(gpuRows(previous).filter((r) => isVerified(r.verdict)).map(key));
  return rows.filter((r) => isNotVerified(r.verdict) && before.has(key(r)));
}

// O-306 (a): si la salvaguarda salta, se relanza una vez el job de (d), y vuelve a producto solo el test que repite NO
// VERIFICADO. De los que saltaron, los que no salen verificados al relanzar, con su veredicto en el relanzamiento. Uno que no
// llegó a correr en él tampoco se descarta
export function repeated(tripped: GpuRow[], relaunch: GpuRow[]): { row: GpuRow; again: GpuVerdict | undefined }[] {
  const again = new Map(relaunch.map((r) => [key(r), r.verdict]));
  return tripped.map((row) => ({ row, again: again.get(key(row)) })).filter((x) => !isVerified(x.again));
}

// Qué relanzar: archivo:línea desde la raíz del repo, una vez cada uno. Es el mismo commit, así que la línea vale. Cada proyecto
// solo toma los suyos (el grep de @mobile de playwright.config.ts): con los 2, se relanzan los mismos tests
export const relaunchLocations = (rows: GpuRow[]): string[] => [...new Set(rows.map((r) => `e2e/${r.where}`))];

// O-306 (b): la referencia de la salvaguarda, del 2.º argumento de scripts/ci/gpu-verdict.ts: la ruta del informe de (d) de la
// versión anterior. Sin ruta, o si no se puede leer o no tiene ningún @gpu, da el motivo (un texto) y la salvaguarda no
// inventa ninguna. Con «control:<ruta>», el control de O-306 (a): ese informe con todos los @gpu en verde, así que cada NO
// VERIFICADO de ahora la hace saltar y se relanza
// O-373: si junto a la referencia está el informe de su relanzamiento (relaunchReportOf), se suma a ella: sin él, un test que salió
// NO VERIFICADO y se verificó al relanzar no haría saltar la salvaguarda en la versión siguiente. Que falte es normal (la salvaguarda
// no saltó en esa versión); si está y no se puede leer, no hay referencia, como con el principal
export const CONTROL_PREFIX = 'control:';
export const relaunchReportOf = (file: string): string => file.replace(/\.json$/, '-relaunch.json');
export function readReference(arg: string, readFile: (file: string) => string): JsonReport | string {
  const control = arg.startsWith(CONTROL_PREFIX);
  const file = control ? arg.slice(CONTROL_PREFIX.length) : arg;
  if (!file) return 'no hay ningún informe de (d) de otra versión en docs/game/qa/';
  const report = readReport(file, readFile);
  if (typeof report === 'string') return report;
  if (control) return allGreen(report);
  const relaunch = readReport(relaunchReportOf(file), readFile, true);
  if (typeof relaunch === 'string') return relaunch;
  return relaunch ? { ...report, suites: [...report.suites!, ...relaunch.suites!] } : report;
}
// Un informe de (d), o el motivo de que no valga. Con `optional`, null si el archivo no existe
function readReport(file: string, readFile: (file: string) => string): JsonReport | string;
function readReport(file: string, readFile: (file: string) => string, optional: true): JsonReport | string | null;
function readReport(file: string, readFile: (file: string) => string, optional = false): JsonReport | string | null {
  let report: JsonReport;
  try {
    report = JSON.parse(readFile(file)) as JsonReport;
  } catch (e) {
    if (optional && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return `no se puede leer ${file}: ${firstLine((e as Error).message) ?? 'sin mensaje'}`;
  }
  return Array.isArray(report?.suites) && gpuRows(report).length ? report : `${file} no es un informe de (d): no tiene ningún @gpu`;
}
const allGreen = (report: JsonReport): JsonReport => {
  const walk = (suite: JsonSuite): JsonSuite => ({
    ...suite,
    specs: suite.specs?.map((spec) => ({ ...spec, tests: spec.tests.map((t) => ({ ...t, expectedStatus: 'passed', results: [{ status: 'passed', duration: 0 }] })) })),
    suites: suite.suites?.map(walk)
  });
  return { ...report, suites: report.suites?.map(walk) };
};

// El resumen para el log y el del paso: la tabla de cada test y si el job cae. Cae con un rojo de verdad (también sin
// cadencia, o si un test agota su tiempo), con un error del informe o sin ningún @gpu; un NO VERIFICADO, por cadencia o por anotación, no lo tumba. Con `previous` (el
// informe del run de (d) de la versión anterior), da la salvaguarda y, si salta, qué relanzar (`relaunch`); si es un texto, es
// el motivo de que no haya referencia (readReference). Con `firstRun` también, `report` es el relanzamiento (O-306 a): la
// salvaguarda salta con el 1.er intento, y vuelve a producto solo el que repite en `report`
export function gpuSummary(
  report: JsonReport,
  minutes?: number,
  previous?: JsonReport | string,
  firstRun?: JsonReport
): { text: string; fail: boolean; relaunch: string[] } {
  const rows = gpuRows(report);
  const count = (v: GpuVerdict) => rows.filter((r) => r.verdict === v).length;
  const reds = rows.filter((r) => isRed(r.verdict)).length;
  // O-312: los que pasan con una anotación, solo si los hay
  const noted = ([FRAMES_VERIFIED, NOTE_NOT_VERIFIED] as const).map((v) => (count(v) ? `${v} ${count(v)} · ` : '')).join('');
  const errors = (report.errors ?? []).map((e) => (e.message ?? '').split('\n')[0]);
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const n = (x: number | null | undefined) => (x === null || x === undefined ? '—' : String(Math.round(x * 10) / 10));
  const lines = [
    `### AC-235 (d): los @gpu en macos-15${firstRun ? ', relanzados por la salvaguarda (O-306 a)' : ''}`,
    '',
    `${rows.length} tests${firstRun ? ' relanzados' : ' (la lista de la decisión 4 son 21)'} · verdes ${count('verde')} · ${noted}${CADENCE_NOT_VERIFIED} ${count(CADENCE_NOT_VERIFIED)} · rojos ${reds} · saltados ${count('saltado')}` +
      (minutes === undefined ? '' : ` · ${minutes} min desde el checkout${minutes > 30 ? ': pasa de 30 min, vuelve a producto (decisión 4)' : ' (la vara: 30)'}`),
    '',
    'La vara única (O-280): un rojo es de verdad si ≥ 90 % del tiempo del test va en frames de ≤ 34 ms; si no, NO VERIFICADO por cadencia. Uno que no acaba, porque agota su tiempo o se interrumpe, es rojo también sin la vara (O-322).',
    '',
    '| # | Proyecto | Test | Estado | % del tiempo en frames ≤ 34 ms | p50 (ms) | p90 (ms) | Máx. (ms) | fps | Intervalos | Duración (s) | Veredicto |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r, i) =>
        `| ${i + 1} | ${r.project} | ${cell(`${r.where} ${r.title}`)} | ${r.status} | ${r.cadence?.okShare == null ? '—' : n(r.cadence.okShare * 100)} | ${n(r.cadence?.p50)} | ${n(r.cadence?.p90)} | ${n(r.cadence?.max)} | ${n(r.cadence?.fps)} | ${r.cadence?.intervals ?? 0} | ${r.durationS} | ${r.verdict} |`
    ),
    ...errors.map((e) => `\nError del informe: ${cell(e)}`)
  ];
  if (!rows.length) lines.push('', 'Ningún @gpu en el informe: no hay medida');
  // O-312: los que pasan con algo anotado como NO VERIFICADA, en su fila, con su caso y el texto de la anotación
  const pending = rows.filter((r) => r.verdict === FRAMES_VERIFIED || r.verdict === NOTE_NOT_VERIFIED);
  if (pending.length) {
    lines.push('', '**Pasan con una medida sin verificar** (O-312):', '', '| Test | Proyecto | Caso | Anotación | Veredicto |', '|---|---|---|---|---|');
    for (const r of pending)
      for (const n of r.notes)
        lines.push(`| ${cell(`${r.where} ${r.title}`)} | ${r.project} | ${n.inFrames ? '(i) cota en ms, con su regla en frames asertada' : '(ii) sin nada equivalente: a «Límites conocidos»'} | ${cell(n.text)} | ${r.verdict} |`);
  }
  // La salvaguarda de §5: las aserciones que caen en cada uno que cae (un rojo en una aserción que no depende del ritmo
  // de frames es un rojo de verdad aunque la cadencia no pase la vara). Las que O-281 marca con FRAME_FREE_FAIL ya salen
  // rojas; las demás las lee QA mientras O-283 no las marque
  const failed = rows.filter((r) => isRed(r.verdict) || r.verdict === CADENCE_NOT_VERIFIED);
  if (failed.length) {
    lines.push('', '**Las aserciones que caen** (salvaguarda de §5: QA aplica la regla de las aserciones que no dependen del ritmo de frames):', '');
    // O-305: la 1.ª línea de cada error, una por línea, debajo de su test
    for (const r of failed) {
      lines.push(`- ${cell(`${r.where} ${r.title}`)} [${r.project}], ${r.verdict} · ${describeStats(r.cadence)}`);
      lines.push(...(r.failures.length ? r.failures : ['sin mensaje de error']).map((f) => `  - ${cell(f)}`));
    }
  }
  // O-322: en qué se fue el tiempo lo lee QA
  const timedOut = rows.filter((r) => r.status === 'timedOut');
  if (timedOut.length)
    lines.push(
      '',
      `**Agotan su tiempo: ${timedOut.map((r) => cell(`${r.where} ${r.title} [${r.project}]`)).join('; ')}.** Antes de relanzar, QA mira en la traza y en el log en qué se fue el tiempo, y decide la causa con §2 de «O-322» en BACKLOG.md: una sola espera con ≥ 50 % del tope del test es un rojo de verdad`
    );
  let relaunch: string[] = [];
  if (typeof previous === 'string') lines.push('', `Salvaguarda: sin run de referencia de la versión anterior, porque ${previous}. No se inventa ninguna: no salta`);
  else if (previous) {
    const name = (r: GpuRow) => cell(`${r.where} ${r.title} [${r.project}]`);
    const tripped = regressions(firstRun ? gpuRows(firstRun) : rows, previous);
    const verdicts = [...new Set(tripped.map((r) => r.verdict))].join(' o ');
    if (!tripped.length) lines.push('', `Salvaguarda: ningún verde de la versión anterior da ahora ${CADENCE_NOT_VERIFIED} ni ${NOTE_NOT_VERIFIED}`);
    else if (!firstRun) {
      relaunch = relaunchLocations(tripped);
      lines.push('', `**Salvaguarda: ${tripped.length} verdes en la versión anterior dan ahora ${verdicts}. Se relanzan una vez (O-306 a), y vuelve a producto solo el que lo repita:** ${tripped.map(name).join('; ')}`);
    } else {
      const back = repeated(tripped, rows);
      const cleared = tripped.filter((r) => !back.some((b) => b.row === r));
      lines.push(
        '',
        back.length
          ? `**Salvaguarda, tras relanzar (O-306 a): no salen verificados ${back.length} de ${tripped.length}; vuelven a producto con los 2 runs:** ${back.map((b) => `${name(b.row)}, ${b.again ?? 'no llegó a correr'}`).join('; ')}`
          : `Salvaguarda, tras relanzar (O-306 a): ninguno lo repite (saltaron ${tripped.length}); no vuelve ninguno a producto`
      );
      if (back.length && cleared.length) lines.push('', `Salen verificados al relanzar, y no vuelven: ${cleared.map(name).join('; ')}`);
    }
  } else lines.push('', 'Salvaguarda: sin run de referencia de la versión anterior (la primera referencia es el run de la 1.4)');
  return { text: lines.join('\n'), fail: reds > 0 || errors.length > 0 || rows.length === 0, relaunch };
}
