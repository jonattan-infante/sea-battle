// DT-16: reglas del despliegue automático en .github/workflows/ci.yml que actionlint no mira. Staging solo con la
// etiqueta «staging» y nunca desde un fork (el secreto RAILWAY_TOKEN no debe llegar a código ajeno, y varios PR abiertos
// no deben pisarse staging); verify siempre corre (H-29); permisos mínimos (solo el job de prod escribe, para el tag y la
// release); acciones fijadas
import fs from 'fs';
import path from 'path';
import { MIGRATIONS } from '../db/migrate';

const CI = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const CODE = CI.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n'); // sin los comentarios

// El bloque de cada job: desde «  <nombre>:» hasta el siguiente job (los nombres pueden llevar cifras, como e2e)
function job(name: string): string {
  const start = CI.search(new RegExp(`^  ${name}:$`, 'm'));
  if (start < 0) throw new Error(`no hay job ${name}`);
  const rest = CI.slice(start + 1);
  const next = rest.search(/^ {2}[a-z][a-z0-9-]*:$/m);
  return next < 0 ? rest : rest.slice(0, next);
}

describe('despliegue automático (DT-16)', () => {
  test('deploy-staging: solo PR hacia main desde este repo, con la etiqueta staging, al ponerla o en un push posterior', () => {
    const staging = job('deploy-staging');
    expect(CI).toMatch(/^ {2}pull_request:\n {4}#[^\n]*\n {4}types: \[opened, synchronize, reopened, labeled\]$/m);
    expect(staging).toContain("github.event.pull_request.base.ref == 'main'");
    expect(staging).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(staging).toContain("contains(github.event.pull_request.labels.*.name, 'staging')");
    expect(staging).toContain("((github.event.action == 'labeled' && github.event.label.name == 'staging') || github.event.action == 'synchronize')");
    expect(staging).toMatch(/needs: verify/);
    expect(staging).toMatch(/group: staging\n\s+cancel-in-progress: false/);
  });

  // H-29 (QA-19): verify corre en todos los eventos del PR, sin ningún if. GitHub cuenta un job saltado como «Success» y
  // no bloquea la fusión aunque sea un check obligatorio (docs.github.com, «Using conditions to control job execution»):
  // con un if, poner una etiqueta cualquiera en un PR con verify en rojo lo dejaría fusionable en main
  test('verify no tiene ninguna línea if: (un check obligatorio saltado cuenta como verde)', () => {
    expect(job('verify').split('\n').filter((l) => /^\s*(-\s+)?if:/.test(l))).toEqual([]);
  });

  test('deploy-production: solo push a main, tras verify, en el entorno production', () => {
    const prod = job('deploy-production');
    expect(prod).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(prod).toMatch(/needs: verify/);
    expect(prod).toMatch(/environment:\n\s+name: production/);
    expect(prod).toMatch(/group: production\n\s+cancel-in-progress: false/);
  });

  // El token se prueba en solo lectura antes de desplegar: si no puede leer, el job para sin tocar Railway
  test.each([
    ['deploy-staging', 'staging'],
    ['deploy-production', 'production']
  ])('%s prueba el token (token_check.py) antes de desplegar', (name, env) => {
    const steps = job(name);
    const check = steps.indexOf(`token_check.py --env ${env}`);
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(steps.indexOf(`deploy.py --env ${env}`));
  });

  test('permisos mínimos: lectura por defecto y escritura solo en deploy-production', () => {
    expect(CI).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(CODE.match(/contents: write/g)).toHaveLength(1);
    expect(job('deploy-production')).toMatch(/permissions:\n\s+contents: write/);
  });

  test('las acciones van fijadas a una versión exacta', () => {
    const uses = [...CI.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) expect(ref).toMatch(/@(v\d+\.\d+\.\d+|[0-9a-f]{40})$/);
  });

  test('el secreto solo va a los pasos que lo usan, nunca a un echo', () => {
    expect(CI).not.toMatch(/echo[^\n]*RAILWAY_TOKEN/);
    for (const line of CI.split('\n').filter((l) => l.includes('secrets.RAILWAY_TOKEN'))) expect(line.trim()).toBe('RAILWAY_TOKEN: ${{ secrets.RAILWAY_TOKEN }}');
  });

  // AC-231 (f): después del deploy del proveedor, el job pide /healthz con curl a la URL pública y comprueba cómo arrancó
  // (commit, migraciones aplicadas y versión del esquema) sin el token ni la API del proveedor. En prod, antes del tag
  test.each([
    ['deploy-staging', 'staging', 'https://sea-battle-staging.up.railway.app', 'github.event.pull_request.head.sha', 'check_deploy.py --env staging'],
    ['deploy-production', 'production', 'https://seabattle.jonattan.dev', 'github.sha', '- name: Tag y release de GitHub']
  ])('%s comprueba por /healthz cómo arrancó (AC-231): tras el deploy, con su URL y su SHA, sin nada del proveedor', (name, env, url, sha, next) => {
    const block = job(name);
    const at = block.indexOf('- name: Cómo arrancó, por /healthz (AC-231)');
    expect(at).toBeGreaterThan(block.indexOf(`deploy.py --env ${env} --sha "$SHA" --url ${url}`));
    expect(at).toBeLessThan(block.indexOf(next));
    const rest = block.slice(at + 1);
    const step = rest.slice(0, rest.search(/\n {6}- /) < 0 ? undefined : rest.search(/\n {6}- /));
    expect(step).toContain(`URL: ${url}`);
    expect(step).toContain(`SHA: \${{ ${sha} }}`);
    expect(step).toMatch(/\n\s+EXPECTED_COMMIT: \S/);
    expect(step).toContain("EXPECTED_MIGRATIONS: '[]'");
    expect(step).toContain('git show "$SHA:server/db/migrate.ts"');
    expect(step).toMatch(/curl --fail [^\n]*"\$URL\/healthz"/);
    expect(step).toContain(`scripts/ci/check_healthz.py --commit "$EXPECTED_COMMIT" --migrations "$EXPECTED_MIGRATIONS" --env ${env} --attempt "$RUN_ATTEMPT" --migrate-ts`);
    expect(step).toContain('RUN_ATTEMPT: ${{ github.run_attempt }}'); // la regla del re-run de prod (AC-231 f), por env y sin secretos
    expect(step).not.toMatch(/secrets\.|RAILWAY|scripts\/railway/);
    // En prod, lo esperado es siempre el commit desplegado. En staging no se fija aquí: la corrida forzada en rojo de
    // AC-231 pone un SHA falso con un commit temporal del PR, y verify tiene que pasar para que el job llegue a correr
    if (env === 'production') expect(step).toContain('EXPECTED_COMMIT: ${{ github.sha }}');
  });

  test('check_healthz.py lee de server/db/migrate.ts la misma versión mayor que MIGRATIONS (AC-231 f)', () => {
    const { spawnSync } = jest.requireActual('child_process') as typeof import('child_process');
    const out = spawnSync('python3', ['-B', 'scripts/ci/check_healthz.py', '--schema-version', '--migrate-ts', 'server/db/migrate.ts'], { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8' });
    expect({ status: out.status, stderr: out.stderr }).toEqual({ status: 0, stderr: '' });
    expect(Number(out.stdout.trim())).toBe(Math.max(...MIGRATIONS.map((m) => m.version)));
  });
});

// El e2e de Playwright en los PR: la selección de `npm run test:e2e` menos @gpu, el secreto de Clerk solo en el paso de
// los tests, cada shard cancela solo su corrida anterior del mismo PR, y los artefactos (el repo es público) se tapan y se
// comprueban antes de subirlos, y caducan a los 7 días
describe('e2e de Playwright en los PR', () => {
  const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  const steps = (name: string) => job(name).split(/\n {6}- /);
  const step = (name: string, title: string) => {
    const found = steps(name).filter((s) => s.startsWith(`name: ${title}`));
    expect(found).toHaveLength(1);
    return found[0];
  };

  test('la selección de npm run test:e2e menos @gpu, en tantos shards como la matriz, con un reintento', () => {
    const e2e = job('e2e');
    const grep = PKG.scripts['test:e2e'].match(/--grep-invert "([^"]+)"/)?.[1];
    expect(grep).toBe('@perf|@capture|@soak'); // los turnos de QA en el Mac: @gpu sí corre allí
    expect(e2e).toContain(`--grep-invert "${grep}|@gpu"`);
    const shards = e2e.match(/shard: \[([\d, ]+)\]/)?.[1].split(',').length;
    expect(e2e).toContain(`--shard=\${{ matrix.shard }}/${shards} `);
    expect(e2e).toContain('--retries=1');
  });

  test('solo en PR (no al poner una etiqueta) y con permiso de solo lectura', () => {
    expect(job('e2e')).toContain("if: github.event_name == 'pull_request' && github.event.action != 'labeled'");
    for (const name of ['e2e', 'e2e-report']) expect(job(name)).toMatch(/permissions:\n\s+contents: read\n/);
  });

  test('el secreto de Clerk solo llega al paso de los tests, con la clave ficticia de reserva, y nunca a un echo', () => {
    const e2e = job('e2e');
    expect(job('e2e-report')).not.toMatch(/secrets\./);
    expect([...e2e.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1])).toEqual(['E2E_CLERK_SECRET_KEY', 'E2E_CLERK_SECRET_KEY', 'E2E_CLERK_SECRET_KEY']);
    const withValue = steps('e2e').filter((s) => /&& secrets\.E2E_CLERK_SECRET_KEY \|\|/.test(s));
    expect(withValue).toHaveLength(1);
    expect(withValue[0]).toMatch(/^name: e2e \(shard/);
    expect(withValue[0]).toContain("CLERK_SECRET_KEY: ${{ secrets.E2E_CLERK_SECRET_KEY != '' && vars.E2E_CLERK_PUBLISHABLE_KEY != '' && secrets.E2E_CLERK_SECRET_KEY || 'sk_live_dummy' }}");
    expect(e2e).toMatch(/NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: \$\{\{ secrets\.E2E_CLERK_SECRET_KEY != '' && vars\.E2E_CLERK_PUBLISHABLE_KEY != '' && vars\.E2E_CLERK_PUBLISHABLE_KEY \|\| 'pk_live_[A-Za-z0-9]+' \}\}/);
    expect(CODE).not.toMatch(/echo[^\n]*CLERK|set -x/);
  });

  test('cada shard tiene su grupo de concurrencia por PR y cancela la corrida anterior', () => {
    expect(job('e2e')).toContain("format('e2e-pr-{0}-{1}', github.event.pull_request.number, matrix.shard)");
    expect(job('e2e')).toMatch(/cancel-in-progress: true/);
  });

  test('la salida de los tests pasa por redact_clerk.py, con pipefail para no perder su código de salida', () => {
    const run = step('e2e', 'e2e (shard');
    expect(run).toContain('shell: bash');
    expect(run).toMatch(/2>&1 \| python3 -u scripts\/ci\/redact_clerk\.py stream$/m);
  });

  test('nada se sube sin tapar y comprobar antes, y todo caduca a los 7 días', () => {
    const e2e = steps('e2e');
    const check = e2e.findIndex((s) => s.includes('redact_clerk.py check blob-report test-results'));
    expect(e2e.findIndex((s) => s.includes('redact_clerk.py redact blob-report test-results'))).toBe(check - 1);
    expect(e2e[check]).toContain('id: clean');
    const uploads = e2e.map((s, i) => [s, i] as const).filter(([s]) => s.includes('actions/upload-artifact'));
    expect(uploads).toHaveLength(2);
    for (const [s, i] of uploads) {
      expect(i).toBeGreaterThan(check);
      expect(s).toContain("steps.clean.outcome == 'success'");
    }
    const report = steps('e2e-report');
    const reportCheck = report.findIndex((s) => s.includes('redact_clerk.py check playwright-report e2e-results.json'));
    const reportUpload = report.findIndex((s) => s.includes('actions/upload-artifact'));
    expect(reportCheck).toBeGreaterThan(-1);
    expect(reportUpload).toBeGreaterThan(reportCheck);
    expect(report[reportUpload]).not.toMatch(/\bif:/); // si la comprobación falla, el paso no corre
    for (const [s] of [...uploads, [report[reportUpload], 0] as const]) expect(s).toMatch(/retention-days: 7$/m);
  });
});

// AC-235: lo que medía el Mac, en runners hospedados de GitHub. Corre en el PR de una versión (como deploy-staging) y a
// mano, nunca en cada PR; ac235 decide qué. (a) la sonda de GPU del macOS arm64; (b) AC-90 relativo; (e) la entrada contra
// staging, tras deploy-staging; (f) las capturas de Clerk, tapadas. Ningún secreto de Railway, y los de Clerk solo en
// el paso que los usa
describe('AC-235: lo que medía el Mac, en la CI', () => {
  const JOBS = ['ac235', 'gpu-probe', 'ac90-relative', 'clerk-captures', 'entry-staging', 'entry-staging-mac'];
  const stepsOf = (name: string) => job(name).split(/\n {6}- /);

  test('ac235: el PR de una versión (hacia main, desde este repo, con la etiqueta staging) o a mano; nunca cualquier PR', () => {
    const gate = job('ac235');
    expect(gate).toContain("(github.event_name == 'workflow_dispatch' && inputs.mac != 'no')");
    for (const clause of [
      "github.event.pull_request.base.ref == 'main'",
      'github.event.pull_request.head.repo.full_name == github.repository',
      "contains(github.event.pull_request.labels.*.name, 'staging')",
      "((github.event.action == 'labeled' && github.event.label.name == 'staging') || github.event.action == 'synchronize')"
    ])
      expect(gate).toContain(clause);
    expect(gate).toMatch(/permissions: \{\}/);
    for (const name of JOBS.slice(1, 4)) expect(job(name)).toMatch(/^ {4}needs: ac235$/m);
    for (const name of ['ac90-relative', 'clerk-captures']) expect(job(name)).toContain("if: needs.ac235.outputs.all == 'true'");
    expect(CI).toMatch(/^ {6}mac:\n[\s\S]*?options: \['no', probe, all\]\n {8}default: 'no'$/m);
  });

  test('(a) en macos-15, con la clasificación de gpu_probe.py y sin fallar si no hay GPU real', () => {
    const probe = job('gpu-probe');
    expect(probe).toContain('runs-on: macos-15');
    expect(probe).toContain('npx tsx scripts/ci/gpu-probe.ts | tee "$RUNNER_TEMP/gpu.jsonl"');
    expect(probe).toContain('python3 -B scripts/ci/gpu_probe.py < "$RUNNER_TEMP/gpu.jsonl"');
    expect(probe).toContain('gpu_real: ${{ steps.probe.outputs.gpu_real }}');
  });

  test('(b) frente al tag anterior, en Linux y en el macOS de (a), con el A/A antes del A/B y las trazas subidas', () => {
    const b = job('ac90-relative');
    expect(b).toContain('runner: [ubuntu-26.04, macos-15]');
    expect(b).toContain('fetch-depth: 0');
    expect(b).toContain(`tag="\${BASELINE:-$(git tag -l 'v*' --sort=-v:refname | grep -vxF "v\${version}" | head -1)}"`);
    expect(b).toContain('git worktree add --detach "$RUNNER_TEMP/base" "$tag"');
    expect(b).toContain('AC90_OUT="$RUNNER_TEMP/ac90" npx tsx scripts/ci/ac90-relative.ts');
    expect(b).toContain('python3 -B scripts/ci/ac90_relative.py "$RUNNER_TEMP/ac90"');
    expect(b).not.toMatch(/secrets\./);
    expect(b).toContain('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk_live_Y2xlcmsuZ2hhLWUyZS5zZWEtYmF0dGxlLmludmFsaWQk');
    const script = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'ci', 'ac90-relative.ts'), 'utf8');
    expect(script).toContain("['aa', 'A'], ['aa', 'A2'], ['aa', 'A'], ['aa', 'A2'], ['aa', 'A'], ['aa', 'A2'],");
    expect(script).toContain("['ab', 'A'], ['ab', 'B'], ['ab', 'A'], ['ab', 'B'], ['ab', 'A'], ['ab', 'B']");
    expect(script).toContain("startScene('standard', { cannonLevel: 3, families: true })");
  });

  test('(e) tras deploy-staging, con staging en el SHA del PR, Linux primero y el macOS solo si Linux cae', () => {
    const e = job('entry-staging');
    expect(e).toMatch(/^ {4}needs: \[ac235, deploy-staging\]$/m);
    expect(e).toContain("if: needs.ac235.outputs.staging == 'true' && needs.deploy-staging.result == 'success'");
    expect(e).toContain('test "$commit" = "$SHA"');
    expect(e).toContain("AC227_RUNS: '20'");
    expect(e).toContain('REMOTE_STAGING_HOSTS: sea-battle-staging.up.railway.app');
    const mac = job('entry-staging-mac');
    expect(mac).toContain("if: ${{ !cancelled() && needs.entry-staging.result == 'failure' }}");
    expect(mac).toContain('runs-on: macos-15');
    const gate = job('ac235');
    expect(gate).toContain('if [ "$EVENT" = pull_request ]; then all=true; staging=true;'); // a mano, nunca (e)
  });

  test('los secretos de Clerk solo en el paso que los usa, salida por redact_clerk.py, y nada se sube sin tapar y comprobar', () => {
    for (const name of ['clerk-captures', 'entry-staging', 'entry-staging-mac']) {
      const steps = stepsOf(name);
      const withSecret = steps.filter((s) => /secrets\./.test(s));
      expect(withSecret).toHaveLength(1);
      expect(withSecret[0]).toContain('CLERK_SECRET_KEY: ${{ secrets.E2E_CLERK_SECRET_KEY }}');
      expect(withSecret[0]).toContain('shell: bash');
      expect(withSecret[0]).toMatch(/2>&1 \| python3 -u scripts\/ci\/redact_clerk\.py stream$/m);
      const check = steps.findIndex((s) => s.includes('redact_clerk.py check'));
      expect(steps[check - 1]).toContain('redact_clerk.py redact');
      const uploads = steps.map((s, i) => [s, i] as const).filter(([s]) => s.includes('actions/upload-artifact'));
      expect(uploads.length).toBeGreaterThan(0);
      for (const [s, i] of uploads) {
        expect(i).toBeGreaterThan(check);
        expect(s).toContain("steps.clean.outcome == 'success'");
        expect(s).toMatch(/retention-days: 7$/m);
        expect(s).not.toContain('.auth');
      }
    }
    for (const name of JOBS) expect(job(name)).not.toMatch(/RAILWAY|contents: write/);
  });
});
