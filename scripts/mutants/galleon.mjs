// Mutantes del Galeón del tesoro (1.6; AC-166 a AC-168, AC-202 y AC-306), uno a uno. Como ac287-validity.mjs: cada uno cambia la
// fuente con sustituciones exactas (cada texto tiene que estar 1 sola vez; si no, el script para), corre los tests que lo tienen
// que cazar y dice si cae, en qué test y por qué aserción. Al terminar, o si algo falla, deja los archivos como estaban.
// Sale con 1 si el control (M0) cae o si algún mutante pasa. Uso, desde la raíz del repo: node scripts/mutants/galleon.mjs [M0 A1 …]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORLD = 'src/game/world.ts';
const SERVER = 'server/game-server.ts';
const SIM = 'src/game/__tests__/galleon.test.ts';
const NET = 'server/__tests__/galleon.test.ts';
const CURVE = 'src/game/__tests__/ac60-pinned-curve.test.ts';

// must: el criterio que tiene que cazarlo (está en el nombre del test que cae)
const MUTANTS = [
  { id: 'M0', name: 'sin mutar (tiene que pasar)', tests: [SIM, NET, CURVE], edits: [] },
  { id: 'S1', must: '(a)', name: 'puede haber 2 a la vez', tests: [SIM], edits: [[WORLD, 'if (!clock || [...world.ships.values()].some(isGalleon)) return null;', 'if (!clock) return null;'], [WORLD, '  clock.nextAt = Infinity;\n', '  clock.nextAt = world.time + clock.wait;\n']] },
  { id: 'S2', must: '(a)', name: 'tras escapar, la espera cuenta desde que apareció', tests: [SIM], edits: [[WORLD, '  clock.nextAt = Infinity;\n', '  clock.nextAt = world.time + clock.wait;\n'], [WORLD, '      removeShip(world, ship);\n      restartGalleonClock(world);\n', '      removeShip(world, ship);\n']] },
  { id: 'S3', must: '(b)', name: 'sale en el punto más cercano a un jugador', tests: [SIM], edits: [[WORLD, '  const best = Math.max(...nearest);\n', '  const best = Math.min(...nearest);\n']] },
  { id: 'S4', must: '(b)', name: 'sale aunque haya un jugador a < 150 m', tests: [SIM], edits: [[WORLD, '  if (best < GALLEON_SPAWN_MIN_PLAYER_DISTANCE) return null;\n', '']] },
  { id: 'S5', must: '(b)', name: 'en un empate, siempre el primero', tests: [SIM], edits: [[WORLD, 'return tied[Math.floor(rng() * tied.length)];', 'return tied[0];']] },
  { id: 'S6', must: '(c)', name: 'escapa en el 8.º punto, sin volver al primero', tests: [SIM], edits: [[WORLD, 'if (ai.routeIndex >= ai.route.length) {', 'if (ai.routeIndex >= ai.route.length - 1) {']] },
  { id: 'S7', must: '(d)', name: 'en combate no escapa', tests: [SIM], edits: [[WORLD, 'if (ai.routeIndex >= ai.route.length) {', 'if (ai.routeIndex >= ai.route.length && !ship.attackTargetId) {']] },
  { id: 'S8', must: '(d)', name: 'al escapar paga como si se hundiera', tests: [SIM], edits: [[WORLD, '      removeShip(world, ship);\n      restartGalleonClock(world);\n', '      sinkShip(world, ship, null);\n']] },
  { id: 'S9', must: 'al hundirse, todos reciben', name: 'el aviso de que ha caído, solo a quien está cerca', tests: [NET], edits: [[SERVER, "      case 'galleonDown':\n", '']] },
  { id: 'S10', must: '300 m', name: 'el Galeón solo viaja dentro del área de interés', tests: [NET], edits: [[SERVER, ' || snap.c === GALLEON_CLASS) return true;', ') return true;']] },
  { id: 'S11', must: '(g)', name: 'hundirlo cuenta para el Capitán', tests: [SIM], edits: [[WORLD, '      else restartGalleonClock(world);\n', '      else world.killsSinceBoss += 1;\n']] },
  { id: 'A1', must: '(f)', name: 'dispara al atacable más cercano, sin mirar si es agresor (BACKLOG, AC-167)', tests: [SIM], edits: [[WORLD, '  const inRange = aggressors(world, ship).flatMap((d) => {\n    const s = world.ships.get(d.shipId);\n', '  const inRange = [...world.ships.values()].flatMap((x) => {\n    const d = { at: -Infinity, amount: 0 };\n    const s = world.ships.get(x.id);\n']] },
  { id: 'A2', must: '(d)', name: 'conserva la huida del mercante (BACKLOG, AC-167)', tests: [SIM], edits: [[WORLD, "target.kind === 'merchant' && !isGalleon(target)", "target.kind === 'merchant'"], [WORLD, 'else if (isGalleon(ship)) updateGalleon', "else if (isGalleon(ship) && ship.ai!.state !== 'flee') updateGalleon"]] },
  { id: 'A3', must: '(d)', name: 'con un agresor no acelera', tests: [SIM], edits: [[WORLD, 'aggressors(world, ship).length > 0 ? max : stats.patrolSpeed', 'stats.patrolSpeed']] },
  { id: 'A4', must: '(b)', name: 'conserva el objetivo de antes', tests: [SIM], edits: [[WORLD, '  return inRange.sort(', '  const kept = inRange.find(({ s }) => s.id === ship.attackTargetId);\n  if (kept) return kept.s;\n  return inRange.sort(']] },
  { id: 'A5', must: '(b)', name: 'el que más daño acumula, sin la ventana de 10 s', tests: [SIM], edits: [[WORLD, "inRange.filter(({ d }) => world.time - d.at <= THREAT_WINDOW + EPS).sort(", '[...inRange].sort(']] },
  { id: 'A6', must: '(b)', name: 'elige también entre los agresores a > 60 m', tests: [SIM], edits: [[WORLD, 'isAttackablePlayer(world, s) && distance(s.pos, ship.pos) <= range ?', 'isAttackablePlayer(world, s) ?']] },
  { id: 'A7', must: '(b)', name: 'elige también entre los protegidos', tests: [SIM], edits: [[WORLD, 's && isAttackablePlayer(world, s) && distance', 's && distance']] },
  { id: 'A8', must: '(c)', name: 'un agresor lo es 20 s', tests: [SIM], edits: [[WORLD, 'world.time - d.at <= AGGRESSOR_WINDOW + EPS', 'world.time - d.at <= 20 + EPS']] },
  { id: 'R1', must: 'AC-168 (b)', name: 'aparece con el azar del mundo (BACKLOG, AC-168 b)', tests: [CURVE], edits: [[WORLD, 'galleonStart(world, clock.rng)', 'galleonStart(world, world.rng)']] },
  { id: 'R2', must: '(a) ni aparecer', name: 'dispara con el azar del mundo', tests: [SIM], edits: [[WORLD, 'isGalleon(ship) && world.galleon ? world.galleon.rng : world.rng', 'world.rng']] }
];

const only = process.argv.slice(2);
const strip = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');
const original = new Map([WORLD, SERVER].map((f) => [f, fs.readFileSync(f, 'utf8')]));
const restore = () => original.forEach((text, f) => fs.writeFileSync(f, text));
process.on('SIGINT', () => {
  restore();
  process.exit(130);
});

let bad = 0;
try {
  for (const m of MUTANTS) {
    if (only.length && !only.includes(m.id)) continue;
    restore();
    for (const [f, from, to] of m.edits) {
      const s = fs.readFileSync(f, 'utf8');
      const n = s.split(from).length - 1;
      if (n !== 1) throw new Error(`${m.id}: el texto a mutar aparece ${n} veces en ${f} (tiene que ser 1): ${JSON.stringify(from.slice(0, 80))}`);
      fs.writeFileSync(f, s.replace(from, () => to));
    }
    const out = path.join(os.tmpdir(), `galleon-${m.id}-${process.pid}.json`);
    // La curva entera tarda ~55 s; su test del Galeón, ~17 s
    const args = m.id === 'R1' ? ['-t', 'AC-168'] : [];
    const r = spawnSync('npx', ['jest', ...m.tests, ...args, '--maxWorkers=1', '--json', `--outputFile=${out}`], { encoding: 'utf8' });
    if (!fs.existsSync(out)) throw new Error(`${m.id}: Jest no dejó resultados\n${r.stderr}`);
    const json = JSON.parse(fs.readFileSync(out, 'utf8'));
    fs.rmSync(out, { force: true });
    const failed = [];
    for (const file of json.testResults) {
      if (file.status === 'failed' && file.assertionResults.length === 0) throw new Error(`${m.id}: ${file.name} no corre\n${strip(file.message)}`);
      for (const a of file.assertionResults) {
        if (a.status !== 'failed') continue;
        const msg = strip(a.failureMessages.join('\n'));
        failed.push({ test: a.fullName, assertion: msg.split('\n').find((l) => l.includes('expect(')) ?? null, first: msg.split('\n')[0] });
      }
    }
    // Muerto: cae por una aserción en el test de su criterio, no por una excepción
    const killed = failed.some((f) => f.assertion && m.must && f.test.includes(m.must));
    const good = m.id === 'M0' ? failed.length === 0 && json.numPassedTests > 0 : killed;
    if (!good) bad++;
    console.log(`\n${m.id} · ${m.name}: ${m.id === 'M0' ? (good ? `pasa (${json.numPassedTests} tests)` : 'CAE') : killed ? `CAE en ${m.must}` : 'SOBREVIVE'}`);
    for (const f of failed) console.log(`  x ${f.test.slice(0, 150)}\n      ${(f.assertion ?? f.first).trim()}`);
  }
} finally {
  restore();
}
console.log(`\n${bad ? `${bad} sin cumplir` : 'Todos como tenían que salir'}`);
process.exit(bad ? 1 : 0);
