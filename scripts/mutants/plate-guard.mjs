// O-343 y AC-76 (a) (BACKLOG, «O-343 con D151…», §2): los mutantes de la guarda de D151, uno a uno. Cada uno cambia la fuente con
// sustituciones exactas (cada texto tiene que estar 1 sola vez: si no, el script para), corre plate-drift.test.ts y dice qué tests
// caen y por qué aserción (la línea del test, sacada de la pila del fallo). Al terminar, o si algo falla, deja los archivos como estaban.
// M1 a M5 son los 5 mutantes de AC-76 (a); O1 y O2, los 2 de AC-292 (a) (O-347). No hay M6: ese nombre es el del arnés de AC-290
// («QA-146…» §2). Uso, desde la raíz del repo: node scripts/mutants/plate-guard.mjs [M1 O1 …]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OVERLAYS = 'src/client/overlays.ts';
const ART = 'src/client/art.ts';
const TEST = 'src/client/__tests__/plate-drift.test.ts';

const MUTANTS = [
  { id: 'M0', name: 'sin mutar (todo tiene que pasar)', edits: [] },
  {
    id: 'M1',
    name: 'sin la guarda: el código de la 1.4.1 y el control de QA (la llamada quitada)',
    edits: [[OVERLAYS, '    this.guard();\n  }\n', '  }\n']]
  },
  {
    id: 'M2',
    name: 'la guarda en el orden inverso',
    edits: [[OVERLAYS, 'for (const plate of this.order) this.guardPlate(', 'for (const plate of [...this.order].reverse()) this.guardPlate(']]
  },
  {
    id: 'M3',
    name: 'la que devuelve una placa a un paso anterior entre pasadas (si el paso anterior vuelve a quedar libre)',
    edits: [
      [
        OVERLAYS,
        `    if (minBoxSep(box[0], box[1], box[2], box[3], drawn) >= LABEL.guardPx) {
      drawn.push(box[0], box[1], box[2], box[3]);`,
        `    if (minBoxSep(box[0], box[1], box[2], box[3], drawn) >= LABEL.guardPx) {
      const l = plate.side === 'below' ? DY_STEPS : DY_STEPS_UP;
      const i = l.indexOf(plate.dy);
      const y = i > 0 ? Math.round(plate.ay + l[i - 1]) : NaN;
      if (plate.mode === 'full' && i > 0 && !nearBlock(box[0], y, box[2], box[3], LABEL.hudHidePx, this.blocks) && minBoxSep(box[0], y, box[2], box[3], drawn) >= LABEL.gapPx) {
        plate.dy = l[i - 1];
        plate.sy = box[1] = y;
        plate.root.style.transform = \`translate3d(\${plate.sx}px, \${y}px, 0) translateX(-50%)\`;
      }
      drawn.push(box[0], box[1], box[2], box[3]);`
      ]
    ]
  },
  { id: 'M4', name: 'el umbral de 0 px en vez de 1', edits: [[ART, '  guardPx: 1,', '  guardPx: 0,']] },
  {
    id: 'M5',
    name: 'la que compacta u oculta la del objetivo',
    edits: [[OVERLAYS, 'this.guardPlate(plate, plate.priority >= 2)', 'this.guardPlate(plate, plate.priority >= 1)']]
  },
  {
    id: 'O1',
    name: 'AC-292: sin el arreglo de O-347 (sync() no reinicia onScreen, el código de la 1.4.1)',
    edits: [[OVERLAYS, '      free.onScreen = false;\n', '']]
  },
  {
    id: 'O2',
    name: 'AC-292: la que no la dibuja en su 1.ª pasada (espera a medirla, y la pasada solo mide las dibujadas)',
    edits: [[OVERLAYS, "const show = plate.mode !== 'hidden' && opacity > 0 && plate.onScreen;", "const show = plate.mode !== 'hidden' && opacity > 0 && plate.onScreen && !plate.sizeDirty;"]]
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

const rows = [];
const testLines = fs.readFileSync(TEST, 'utf8').split('\n');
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
    const out = path.join(os.tmpdir(), `plate-guard-${m.id}-${process.pid}.json`);
    const r = spawnSync('npx', ['jest', TEST, '--maxWorkers=2', '--json', `--outputFile=${out}`], { encoding: 'utf8' });
    if (!fs.existsSync(out)) throw new Error(`${m.id}: Jest no dejó resultados\n${r.stderr}`);
    const json = JSON.parse(fs.readFileSync(out, 'utf8'));
    fs.rmSync(out, { force: true });
    const failed = [];
    for (const file of json.testResults) {
      if (file.status === 'failed' && file.assertionResults.length === 0) failed.push({ test: '(el archivo no corre)', by: strip(file.message).split('\n').find((l) => l.trim()) ?? '' });
      for (const a of file.assertionResults) {
        if (a.status !== 'failed') continue;
        const msg = strip(a.failureMessages.join('\n'));
        // La línea del test que falla, de la pila: plate-drift.test.ts:<línea>:<columna>
        const at = /plate-drift\.test\.ts:(\d+):\d+/.exec(msg);
        const by = at ? `:${at[1]} ${testLines[Number(at[1]) - 1].trim()}` : '(sin línea en la pila)';
        failed.push({ test: a.title, by, matcher: msg.split('\n').find((l) => l.includes('expect(')) ?? msg.split('\n')[0] });
      }
    }
    rows.push({ m, failed, total: json.numTotalTests, passed: json.numPassedTests });
    console.log(`\n${m.id} · ${m.name}: ${failed.length ? `CAE (${failed.length} de ${json.numTotalTests} tests)` : `pasa (${json.numPassedTests} de ${json.numTotalTests})`}`);
    for (const f of failed) console.log(`  ✕ ${f.test}\n      ${f.by}  ·  ${(f.matcher ?? '').trim()}`);
  }
} finally {
  restore();
}

// Un mutante que sobrevive, o un fallo que no es de aserción, deja el script en rojo; M0 tiene que pasar entero
const bad = rows.filter(({ m, failed }) => (m.id === 'M0' ? failed.length > 0 : failed.length === 0 || failed.some((f) => !f.matcher?.includes('expect('))));
console.log(`\n${rows.length} corridas: ${bad.length ? `${bad.map((r) => r.m.id).join(', ')} fuera de lo esperado` : 'M0 pasa y cada mutante cae por aserción'}`);
process.exit(bad.length ? 1 : 0);
