// O-348 y O-349 (BACKLOG, «O-333 tras QA-153…», §2 y §3): los mutantes de AC-294 (el caso (d) en la capa), del contador de pasadas y
// de AC-295 (el juicio por pasadas del arnés), uno a uno; y los de O-353 (§2.3), K1 a K4. Como plate-guard.mjs: cada uno cambia la fuente con sustituciones exactas
// (cada texto tiene que estar 1 sola vez: si no, el script para), corre los tests de Jest que lo vigilan y dice qué tests caen y por qué
// aserción (la línea del test, sacada de la pila del fallo). Al terminar, o si algo falla, deja los archivos como estaban.
// Uso, desde la raíz del repo: node scripts/mutants/plate-passes.mjs [A1 J1 …]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OVERLAYS = 'src/client/overlays.ts';
const SWINGS = 'e2e/plate-swings.ts';
const DRIFT = 'src/client/__tests__/plate-drift.test.ts';
const SWINGS_TEST = 'e2e/__tests__/plate-swings.test.ts';
const FRAMES_TEST = 'e2e/__tests__/plate-frames.test.ts';

const MUTANTS = [
  { id: 'M0', name: 'sin mutar (todo tiene que pasar)', tests: [DRIFT, SWINGS_TEST, FRAMES_TEST], edits: [] },
  {
    id: 'A1',
    name: 'AC-294: sin el arreglo (chooseSide descarta el «hidden» del caso (d), el código de de2c9ea)',
    tests: [DRIFT],
    edits: [[OVERLAYS, "now, choice === 'hidden' && cur.side !== 'below');", 'now, false);']]
  },
  {
    id: 'A2',
    name: 'AC-294: aplica el «hidden» del caso (d) también desde abajo (la variante ancha: oculta la placa a la vista aunque no cambie de sitio)',
    tests: [DRIFT],
    edits: [[OVERLAYS, "now, choice === 'hidden' && cur.side !== 'below');", "now, choice === 'hidden');\n    if (choice === 'hidden' && plate.display && !plate.hud) this.setHud(plate, true, now);"]]
  },
  {
    id: 'C1',
    name: 'O-349: el contador sube en cada frame, no en cada pasada',
    tests: [DRIFT],
    edits: [
      [OVERLAYS, '  private declutter(now: number): void {\n    this.passes++;\n', '  private declutter(now: number): void {\n'],
      [OVERLAYS, '  frame(now: number): void {\n    if (now - this.lastTick >= 1000 / LABEL.declutterHz) {', '  frame(now: number): void {\n    this.passes++;\n    if (now - this.lastTick >= 1000 / LABEL.declutterHz) {']
    ]
  },
  {
    id: 'C2',
    name: 'O-349: el contador no sube (la capa que no pasa, vista por el e2e)',
    tests: [DRIFT],
    edits: [[OVERLAYS, '  private declutter(now: number): void {\n    this.passes++;\n', '  private declutter(now: number): void {\n']]
  },
  {
    id: 'J1',
    name: 'AC-295: el juicio en ms (el de antes): (b1) sin la condición de la pasada, y «oculta» con la muestra de los 150 ms',
    tests: [SWINGS_TEST],
    edits: [[SWINGS, '=> passes > since.passes || t - since.t >= PASS_WAIT_MS;', '=> passes > since.passes || t - since.t >= PASS_WAIT_MS || true;']]
  },
  {
    id: 'J2',
    name: 'AC-295: sin el límite (2 000 ms desde O-353; con la capa que no pasa, el contador quieto, (b1) no cae nunca)',
    tests: [SWINGS_TEST],
    edits: [[SWINGS, '=> passes > since.passes || t - since.t >= PASS_WAIT_MS;', '=> passes > since.passes || (t - since.t >= PASS_WAIT_MS && false);']]
  },
  {
    id: 'K1',
    name: 'O-353 (QA154-2): la regla 1 con la caja compacta (no usa la completa de la última lectura sin compactar)',
    tests: [SWINGS_TEST],
    edits: [[SWINGS, 'body: [m.geo.body[0], m.geo.body[1], full[0], full[1]]', 'body: m.geo.body']]
  },
  {
    id: 'K2',
    name: 'O-353 (QA154-2): juzga el cambio de una compacta sin la caja completa',
    tests: [SWINGS_TEST],
    edits: [[SWINGS, '      if (judged && c.compactSkip) why = null;\n      else if (judged && c.dist)', '      if (judged && c.dist)']]
  },
  {
    id: 'K3',
    name: 'O-353 (QA154-3): la «oculta» que deshace la 1.ª pasada sigue sin juzgar (el código de e12fe0a)',
    tests: [SWINGS_TEST],
    edits: [[SWINGS, 'const undone = !!c.undone && !c.dist && !!c.distAt;', 'const undone = !!c.undone && !c.dist && !!c.distAt && c.t < 0;']]
  },
  {
    id: 'K4',
    name: 'O-353: el límite de AC-295, 1 000 ms en vez de 2 000',
    tests: [SWINGS_TEST],
    edits: [[SWINGS, 'export const PASS_WAIT_MS = 2000;', 'export const PASS_WAIT_MS = 1000;']]
  }
];

const only = process.argv.slice(2);
const strip = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');
const files = [...new Set(MUTANTS.flatMap((m) => m.edits.map((e) => e[0])))];
const original = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
const restore = () => {
  for (const [f, s] of original) fs.writeFileSync(f, s);
};
process.on('SIGINT', () => {
  restore();
  process.exit(130);
});

const lines = new Map();
const lineOf = (file, n) => {
  if (!lines.has(file)) lines.set(file, fs.readFileSync(file, 'utf8').split('\n'));
  return lines.get(file)[n - 1]?.trim() ?? '';
};

const rows = [];
try {
  for (const m of MUTANTS) {
    if (only.length && !only.includes(m.id)) continue;
    restore();
    for (const [f, from, to] of m.edits) {
      const s = fs.readFileSync(f, 'utf8');
      const n = s.split(from).length - 1;
      if (n !== 1) throw new Error(`${m.id}: el texto a mutar aparece ${n} veces en ${f} (tiene que ser 1): ${JSON.stringify(from.slice(0, 80))}`);
      fs.writeFileSync(f, s.replace(from, to));
    }
    const out = path.join(os.tmpdir(), `plate-passes-${m.id}-${process.pid}.json`);
    const r = spawnSync('npx', ['jest', ...m.tests, '--maxWorkers=2', '--json', `--outputFile=${out}`], { encoding: 'utf8' });
    if (!fs.existsSync(out)) throw new Error(`${m.id}: Jest no dejó resultados\n${r.stderr}`);
    const json = JSON.parse(fs.readFileSync(out, 'utf8'));
    fs.rmSync(out, { force: true });
    const failed = [];
    for (const file of json.testResults) {
      if (file.status === 'failed' && file.assertionResults.length === 0) failed.push({ test: '(el archivo no corre)', by: strip(file.message).split('\n').find((l) => l.trim()) ?? '' });
      const rel = path.relative(process.cwd(), file.name);
      const base = path.basename(rel).replace(/\./g, '\\.');
      for (const a of file.assertionResults) {
        if (a.status !== 'failed') continue;
        const msg = strip(a.failureMessages.join('\n'));
        // La línea del test que falla, de la pila: <archivo>.test.ts:<línea>:<columna>
        const at = new RegExp(`${base}:(\\d+):\\d+`).exec(msg);
        const by = at ? `${path.basename(rel)}:${at[1]} ${lineOf(rel, Number(at[1]))}` : '(sin línea en la pila)';
        failed.push({ test: a.title, by, matcher: msg.split('\n').find((l) => l.includes('expect(')) ?? msg.split('\n')[0] });
      }
    }
    rows.push({ m, failed, total: json.numTotalTests, passed: json.numPassedTests });
    console.log(`\n${m.id} · ${m.name}: ${failed.length ? `CAE (${failed.length} de ${json.numTotalTests} tests)` : `pasa (${json.numPassedTests} de ${json.numTotalTests})`}`);
    for (const f of failed) console.log(`  x ${f.test}\n      ${f.by}  ·  ${(f.matcher ?? '').trim()}`);
  }
} finally {
  restore();
}

// Un mutante que sobrevive, o un fallo que no es de aserción, deja el script en rojo; M0 tiene que pasar entero
const bad = rows.filter(({ m, failed }) => (m.id === 'M0' ? failed.length > 0 : failed.length === 0 || failed.some((f) => !f.matcher?.includes('expect('))));
console.log(`\n${rows.length} corridas: ${bad.length ? `${bad.map((r) => r.m.id).join(', ')} fuera de lo esperado` : 'M0 pasa y cada mutante cae por aserción'}`);
process.exit(bad.length ? 1 : 0);
