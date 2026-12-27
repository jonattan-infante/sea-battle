// O-200 (BACKLOG, triaje de QA-86 a QA-88, decisión 5, y la fila 5 de la 1.4.2) y O-354: los mutantes de las condiciones de validez
// de AC-287 (a), uno a uno. Como plate-passes.mjs: cada uno cambia la fuente con sustituciones exactas (cada texto tiene que estar 1 sola
// vez: si no, el script para), corre el test aseverado de ac287-sink.test.ts (test:map11, unos 5 min por corrida en 1 worker; con 4 a la vez, 8-10) y dice si
// cae y por qué. Un mutante solo cuenta como muerto si cae por su condición de validez (`by`: el tope de O-200 o las islas de O-354), no
// por la cota ni por la otra. Al terminar, o si algo falla, deja el archivo como estaba.
// Uso, desde la raíz del repo: node scripts/mutants/ac287-validity.mjs [M0 V1 V2 V3]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SINK = 'src/game/__map11__/ac287-sink.test.ts';
const ASSERTED = 'en las 18 parejas';
const CAPPED = 'al tope de 120 s sin hundir';
const ISLANDS = 'cambian sin las islas';

const MUTANTS = [
  { id: 'M0', name: 'sin mutar (tiene que pasar)', edits: [] },
  {
    id: 'V1',
    name: 'el arranque de antes de O-200: la ligera contra la Cañonera arranca a 50 m, junto a I4, y no la hunde (el falso verde de QA-87)',
    by: CAPPED,
    // Desde O-354 el resto ya no arranca junto a I4: el sitio de antes va aquí, solo para esa ligera
    edits: [
      [SINK, "const row3 = kite && npc === 'gunboat';", 'const row3 = false;'],
      [SINK, 'const { x, z } = START;', "const { x, z } = kite && npc === 'gunboat' ? { x: 260, z: -330 } : START;"]
    ]
  },
  {
    id: 'V2',
    name: 'una pareja que no hunde en el brazo sin pertrecho: la Fragata N3 no ataca al mercante sin pertrechos',
    by: CAPPED,
    edits: [[SINK, "  attack(world, 'a', foe.id);\n", "  if (!(side.label === 'Fragata N3' && npc === 'merchant' && store === 'none')) attack(world, 'a', foe.id);\n"]]
  },
  {
    id: 'V3',
    name: 'el arranque de antes de O-354: todas menos la ligera contra la Cañonera, con el NPC en (260, −330), a 31 m del borde de I4',
    by: ISLANDS,
    edits: [[SINK, 'const { x, z } = START;', 'const { x, z } = row3 ? START : { x: 260, z: -330 };']]
  }
];

const only = process.argv.slice(2);
const strip = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');
const original = fs.readFileSync(SINK, 'utf8');
const restore = () => fs.writeFileSync(SINK, original);
process.on('SIGINT', () => {
  restore();
  process.exit(130);
});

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
    const out = path.join(os.tmpdir(), `ac287-validity-${m.id}-${process.pid}.json`);
    const started = Date.now();
    const r = spawnSync('npx', ['jest', SINK, '--testMatch', '**/__map11__/**/*.test.ts', '-t', ASSERTED, '--maxWorkers=1', '--json', `--outputFile=${out}`], { encoding: 'utf8' });
    if (!fs.existsSync(out)) throw new Error(`${m.id}: Jest no dejó resultados\n${r.stderr}`);
    const json = JSON.parse(fs.readFileSync(out, 'utf8'));
    fs.rmSync(out, { force: true });
    const failed = [];
    for (const file of json.testResults) {
      if (file.status === 'failed' && file.assertionResults.length === 0) failed.push({ test: '(el archivo no corre)', why: strip(file.message).split('\n').find((l) => l.trim()) ?? '' });
      for (const a of file.assertionResults) {
        if (a.status !== 'failed') continue;
        const msg = strip(a.failureMessages.join('\n'));
        // Las líneas de la pareja que cae, del diff de toEqual([]): «+   "Balandra N1 vs gunboat, light: medida inválida (…)"»
        const pairs = msg.split('\n').filter((l) => /^\s*\+\s+"/.test(l)).map((l) => l.trim().replace(/^\+\s+/, ''));
        failed.push({ test: a.title, matcher: msg.split('\n').find((l) => l.includes('expect(')) ?? msg.split('\n')[0], pairs });
      }
    }
    const min = ((Date.now() - started) / 60000).toFixed(1);
    rows.push({ m, failed });
    console.log(`\n${m.id} · ${m.name}: ${failed.length ? 'CAE' : 'pasa'} (${min} min)`);
    // Las líneas del log de la Cañonera con la ligera (las de O-200), del console.log de Jest
    for (const l of strip(r.stderr).split('\n').filter((x) => /^\s*AC-287 .* vs gunboat, light/.test(x))) console.log(`  · ${l.trim()}`);
    for (const f of failed) {
      console.log(`  x ${f.test}\n      ${(f.matcher ?? '').trim()}`);
      for (const p of f.pairs ?? []) console.log(`      ${p}`);
    }
  }
} finally {
  restore();
}

// M0 tiene que pasar; cada mutante, caer por aserción y con al menos una pareja por su condición de validez
const bad = rows.filter(({ m, failed }) =>
  m.id === 'M0' ? failed.length > 0 : !failed.some((f) => f.matcher?.includes('expect(') && f.pairs?.some((p) => p.includes(m.by)))
);
console.log(`\n${rows.length} corridas: ${bad.length ? `${bad.map((r) => r.m.id).join(', ')} fuera de lo esperado` : 'M0 pasa y cada mutante cae por su condición de validez'}`);
process.exit(bad.length ? 1 : 0);
