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

const key = (r: GpuRow) => `${r.project}|${r.where}|${r.title}`;

// Lo que cuenta como verificado en la versión: verde, o verificado en frames (O-312, caso i). NO VERIFICADO, por cadencia o por
// una anotación del caso (ii)
const isVerified = (v: GpuVerdict | undefined) => v === 'verde' || v === FRAMES_VERIFIED;
const isNotVerified = (v: GpuVerdict) => v === CADENCE_NOT_VERIFIED || v === NOTE_NOT_VERIFIED;

// La salvaguarda de §5: un @gpu verificado en el run de (d) de la versión anterior que ahora da NO VERIFICADO vuelve a producto
// con el run, antes del botón. Sin run de referencia (la 1.4 es la primera), el resumen lo dice
export function regressions(rows: GpuRow[], previous: JsonReport): GpuRow[] {
  const before = new Map(gpuRows(previous).map((r) => [key(r), r.verdict]));
  return rows.filter((r) => isNotVerified(r.verdict) && isVerified(before.get(key(r))));
}

// El resumen para el log y el del paso: la tabla de cada test y si el job cae. Cae con un rojo de verdad (también sin
// cadencia, o si un test agota su tiempo), con un error del informe o sin ningún @gpu; un NO VERIFICADO, por cadencia o por anotación, no lo tumba. Con `previous` (el
// informe del run de (d) de la versión anterior), da la salvaguarda
export function gpuSummary(report: JsonReport, minutes?: number, previous?: JsonReport): { text: string; fail: boolean } {
  const rows = gpuRows(report);
  const count = (v: GpuVerdict) => rows.filter((r) => r.verdict === v).length;
  const reds = rows.filter((r) => isRed(r.verdict)).length;
  // O-312: los que pasan con una anotación, solo si los hay
  const noted = ([FRAMES_VERIFIED, NOTE_NOT_VERIFIED] as const).map((v) => (count(v) ? `${v} ${count(v)} · ` : '')).join('');
  const errors = (report.errors ?? []).map((e) => (e.message ?? '').split('\n')[0]);
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const n = (x: number | null | undefined) => (x === null || x === undefined ? '—' : String(Math.round(x * 10) / 10));
  const lines = [
    '### AC-235 (d): los @gpu en macos-15',
    '',
    `${rows.length} tests (la lista de la decisión 4 son 21) · verdes ${count('verde')} · ${noted}${CADENCE_NOT_VERIFIED} ${count(CADENCE_NOT_VERIFIED)} · rojos ${reds} · saltados ${count('saltado')}` +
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
  // de frames es un rojo de verdad aunque la cadencia no pase la vara: lo aplica QA mientras O-281 y O-283 no las marquen)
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
  if (previous) {
    const back = regressions(rows, previous);
    lines.push(
      '',
      back.length
        ? `**Salvaguarda: ${back.length} verdes en la versión anterior dan ahora ${[...new Set(back.map((r) => r.verdict))].join(' o ')}; vuelven a producto con el run:** ${back.map((r) => cell(`${r.where} ${r.title} [${r.project}]`)).join('; ')}`
        : `Salvaguarda: ningún verde de la versión anterior da ahora ${CADENCE_NOT_VERIFIED} ni ${NOTE_NOT_VERIFIED}`
    );
  } else lines.push('', 'Salvaguarda: sin run de referencia de la versión anterior (la primera referencia es el run de la 1.4)');
  return { text: lines.join('\n'), fail: reds > 0 || errors.length > 0 || rows.length === 0 };
}
