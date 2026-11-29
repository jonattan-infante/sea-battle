// AC-235 (d) (decisión 4 de «QA-90, QA-91 y QA-92»): el veredicto por test de los @gpu en el runner macOS, leído del informe
// JSON de Playwright (reporter json): el estado de cada test y la cadencia que adjunta e2e/gpu-cadence.ts («cadence»; si
// falta, la línea del log). Lo usa scripts/ci/gpu-verdict.ts en el job gpu-tests de ci.yml
import { CADENCE_ATTACHMENT, CADENCE_MAX_MS, CADENCE_NOT_VERIFIED, GpuCadence, gpuVerdict, GpuVerdict, isRed } from './cadence';

// Lo que usa de la forma del informe (playwright/lib/reporters/json.js, 1.56): los tags van sin la @ y el cuerpo de un
// adjunto, en base64
interface JsonResult {
  status?: string;
  duration: number;
  attachments?: { name: string; body?: string }[];
  stdout?: ({ text: string } | { buffer: string })[];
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
  cadence: GpuCadence | null;
  verdict: GpuVerdict;
}

const stdoutText = (r: JsonResult) => (r.stdout ?? []).map((s) => ('text' in s ? s.text : Buffer.from(s.buffer, 'base64').toString('utf8'))).join('');

function cadenceOf(r: JsonResult | undefined): GpuCadence | null {
  if (!r) return null;
  const att = r.attachments?.find((a) => a.name === CADENCE_ATTACHMENT && a.body);
  if (att) return JSON.parse(Buffer.from(att.body!, 'base64').toString('utf8')) as GpuCadence;
  const m = /mediana entre frames (\S+) ms en (\d+) intervalos/.exec(stdoutText(r));
  return m ? { median: m[1] === '—' ? null : Number(m[1]), intervals: Number(m[2]), maxMs: CADENCE_MAX_MS } : null;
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
        rows.push({
          project: t.projectName,
          where: `${spec.file}:${spec.line}`,
          title: spec.title,
          status,
          durationS: Math.round((last?.duration ?? 0) / 1000),
          cadence,
          verdict: gpuVerdict(status, t.expectedStatus, cadence?.median ?? NaN)
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report.suites ?? []) walk(s);
  return rows;
}

// El resumen para el log y el del paso: la tabla de cada test y si el job cae. Cae con un rojo de verdad (también sin
// cadencia), con un error del informe o sin ningún @gpu; un NO VERIFICADO por cadencia no lo tumba
export function gpuSummary(report: JsonReport, minutes?: number): { text: string; fail: boolean } {
  const rows = gpuRows(report);
  const count = (v: GpuVerdict) => rows.filter((r) => r.verdict === v).length;
  const reds = rows.filter((r) => isRed(r.verdict)).length;
  const errors = (report.errors ?? []).map((e) => (e.message ?? '').split('\n')[0]);
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const lines = [
    '### AC-235 (d): los @gpu en macos-15',
    '',
    `${rows.length} tests (la lista de la decisión 4 son 21) · verdes ${count('verde')} · ${CADENCE_NOT_VERIFIED} ${count(CADENCE_NOT_VERIFIED)} · rojos ${reds} · saltados ${count('saltado')}` +
      (minutes === undefined ? '' : ` · ${minutes} min desde el checkout${minutes > 30 ? ': pasa de 30 min, vuelve a producto (decisión 4)' : ' (la vara: 30)'}`),
    '',
    '| # | Proyecto | Test | Estado | Mediana entre frames (ms) | Intervalos | Duración (s) | Veredicto |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map((r, i) => `| ${i + 1} | ${r.project} | ${cell(`${r.where} ${r.title}`)} | ${r.status} | ${r.cadence?.median ?? '—'} | ${r.cadence?.intervals ?? 0} | ${r.durationS} | ${r.verdict} |`),
    ...errors.map((e) => `\nError del informe: ${cell(e)}`)
  ];
  if (!rows.length) lines.push('', 'Ningún @gpu en el informe: no hay medida');
  return { text: lines.join('\n'), fail: reds > 0 || errors.length > 0 || rows.length === 0 };
}
