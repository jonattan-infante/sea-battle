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

  test('en PR (no al poner una etiqueta) o a mano, y con permiso de solo lectura', () => {
    expect(job('changes')).toContain("if: github.event_name == 'pull_request' && github.event.action != 'labeled'");
    expect(job('e2e')).toContain("(github.event_name == 'pull_request' && github.event.action != 'labeled' && needs.changes.outputs.docs_only != 'true') || (github.event_name == 'workflow_dispatch' && inputs.e2e != 'no')");
    for (const name of ['changes', 'e2e', 'e2e-report']) expect(job(name)).toMatch(/permissions:\n\s+contents: read\n/);
  });

  // Un PR que solo trae documentación no corre el e2e (Jonattan, 2026-11-16); verify sí, siempre (H-29). La detección
  // (scripts/ci/docs_only.py, con sus unitarios en test:scripts) compara el commit de prueba de la fusión con la base. Si
  // falla, el e2e corre: lleva !cancelled() y mira que docs_only no sea 'true', nunca que sea 'false'
  test('el e2e se salta en los PR de solo documentación y corre si la detección falla; verify y los deploys no dependen de ella', () => {
    const changes = job('changes');
    expect(changes).toMatch(/fetch-depth: 2\n/);
    expect(changes).toContain('id: files');
    expect(changes).toContain('run: python3 -B scripts/ci/docs_only.py HEAD^1 HEAD');
    expect(changes).toContain('docs_only: ${{ steps.files.outputs.docs_only }}');
    const e2e = job('e2e');
    expect(e2e).toMatch(/^ {4}needs: changes$/m);
    expect(e2e).toContain("if: ${{ !cancelled() && ((github.event_name == 'pull_request' && github.event.action != 'labeled' && needs.changes.outputs.docs_only != 'true') || (github.event_name == 'workflow_dispatch' && inputs.e2e != 'no')) }}");
    // O-186 (QA-85): changes no corre a mano (workflow_dispatch). El if entero va detrás de !cancelled() (sin él, el needs
    // saltado saltaría el e2e de AC-234 sin avisar) y la rama a mano no lee nada de changes
    const cond = e2e.match(/^ {4}if: \$\{\{ (.*) \}\}$/m)?.[1] ?? '';
    expect(cond).toMatch(/^!cancelled\(\) && \(.*\)$/);
    expect(cond.slice(cond.indexOf("(github.event_name == 'workflow_dispatch'"))).not.toContain('needs.');
    expect(CODE).not.toMatch(/docs_only == 'false'/);
    expect(job('e2e-report')).toContain("if: ${{ !cancelled() && needs.e2e.result != 'skipped' }}");
    expect(job('verify')).not.toMatch(/needs:/);
    for (const name of ['deploy-staging', 'deploy-production']) expect(job(name)).toMatch(/^ {4}needs: verify$/m);
    expect(CODE).not.toMatch(/paths-ignore|^\s+paths:/m); // un filtro de rutas del workflow dejaría verify esperando en main (anclada: O-185)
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

// AC-234: los tests de invitado no dependen de la Frontend API de Clerk. 2 builds de e2e: el de invitado, siempre con la
// clave de producción ficticia de un host .invalid (sin handshake del dev browser, O-160, ni clerk-js de *.clerk.accounts.dev),
// y el de Clerk, con la de desarrollo, solo para el servidor sin invitado (PORTS.auth), que es el de los tests @clerk.
// A mano (workflow_dispatch), la traza de red de cada test y el control con la Frontend API bloqueada en el navegador
describe('AC-234: e2e de invitado sin Clerk', () => {
  const ROOT = path.join(__dirname, '..', '..');
  const steps = job('e2e').split(/\n {6}- /);
  const step = (title: string) => {
    const found = steps.filter((s) => s.startsWith(`name: ${title}`));
    expect(found).toHaveLength(1);
    return found[0];
  };
  const FAKE = "'pk_live_Y2xlcmsuZ2hhLWUyZS5zZWEtYmF0dGxlLmludmFsaWQk'";

  test('el build de invitado va con la clave ficticia y el de Clerk, con la de desarrollo en .next-e2e-clerk', () => {
    const guest = step('Build de e2e\n');
    expect(guest).toContain(`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: ${FAKE.slice(1, -1)}\n`);
    expect(guest).toContain('run: npm run build:e2e');
    const clerk = step('Build de e2e de Clerk');
    expect(clerk).toContain(`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: \${{ secrets.E2E_CLERK_SECRET_KEY != '' && vars.E2E_CLERK_PUBLISHABLE_KEY != '' && vars.E2E_CLERK_PUBLISHABLE_KEY || ${FAKE} }}`);
    expect(clerk).toContain('NEXT_DIST_DIR: .next-e2e-clerk');
    expect(clerk).toContain('CLERK_SECRET_KEY: sk_test_solo_para_compilar'); // la secreta de verdad, solo en el paso de los tests
    expect(clerk).toContain('run: npx next build');
    // ninguna clave publicable a nivel de job: cada build lleva la suya
    expect(job('e2e').split(/\n {4}steps:/)[0]).not.toContain('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY');
  });

  test('el servidor sin invitado corre el build de Clerk; los demás y los propios de los specs, el de invitado', () => {
    expect(step('e2e (shard')).toContain('E2E_AUTH_DIST_DIR: .next-e2e-clerk');
    const config = fs.readFileSync(path.join(ROOT, 'playwright.config.ts'), 'utf8');
    expect(config).toContain("const AUTH_DIST_DIR = process.env.E2E_AUTH_DIST_DIR || '.next-e2e';");
    expect(config).toContain("server(PORTS.auth, '', AUTH_DIST_DIR)");
    expect(config.match(/server\(PORTS\.(game|empty|showcase), '[^']*'\)/g)).toHaveLength(3);
    expect(fs.readFileSync(path.join(ROOT, 'e2e', 'own-server.ts'), 'utf8')).toContain("NEXT_DIST_DIR: '.next-e2e'");
  });

  test('trazas de red y Frontend API bloqueada solo a mano; el conteo, solo a mano y con pipefail', () => {
    const run = step('e2e (shard');
    expect(run).toContain("E2E_TRACE: ${{ github.event_name == 'workflow_dispatch' && 'network' || '' }}");
    expect(run).toContain("E2E_BLOCK_CLERK_FAPI: ${{ github.event_name == 'workflow_dispatch' && inputs.e2e == 'clerk-blocked' && '1' || '' }}");
    const count = step('Peticiones a la Frontend API de Clerk por test (AC-234)');
    expect(count).toContain("if: ${{ !cancelled() && github.event_name == 'workflow_dispatch' }}");
    expect(count).toContain('shell: bash');
    expect(count).toContain('run: python3 -B scripts/ci/clerk_fapi.py test-results');
    // antes de taparlas: redact_clerk.py reescribe las trazas
    expect(steps.indexOf(count)).toBeLessThan(steps.findIndex((s) => s.includes('redact_clerk.py redact blob-report test-results')));
    expect(CI).toMatch(/^ {2}workflow_dispatch:\n {4}inputs:\n {6}e2e:\n[\s\S]*?options: \['no', traces, clerk-blocked\]\n {8}default: 'no'$/m);
    const config = fs.readFileSync(path.join(ROOT, 'playwright.config.ts'), 'utf8');
    expect(config).toContain("process.env.E2E_BLOCK_CLERK_FAPI === '1' ? ['--host-resolver-rules=MAP *.clerk.accounts.dev ~NOTFOUND'] : []");
    expect(config).toContain("process.env.E2E_TRACE === 'network' ? ({ mode: 'on', screenshots: false, snapshots: true, sources: false } as const) : ('retain-on-failure' as const)");
  });

  test('un spec que abre el servidor sin invitado (PORTS.auth) marca @clerk sus tests', () => {
    const specs = fs.readdirSync(path.join(ROOT, 'e2e')).filter((f) => f.endsWith('.spec.ts'));
    const withAuth = specs.filter((f) => /PORTS\.auth/.test(fs.readFileSync(path.join(ROOT, 'e2e', f), 'utf8')));
    expect(withAuth.sort()).toEqual(['app-icon.spec.ts', 'auth-gate.spec.ts', 'auth-pages.spec.ts', 'capture.spec.ts', 'gameplay.spec.ts', 'landing.spec.ts']);
    for (const f of withAuth) expect(fs.readFileSync(path.join(ROOT, 'e2e', f), 'utf8')).toContain('@clerk');
  });
});

// AC-235: lo que medía el Mac, en runners hospedados de GitHub. Corre en el PR de una versión (como deploy-staging) y a
// mano, nunca en cada PR; ac235 decide qué. (a) la sonda de GPU del macOS arm64; (b) AC-90 relativo; (e) la entrada contra
// staging, tras deploy-staging; (f) las capturas de Clerk, tapadas. Ningún secreto de Railway, y los de Clerk solo en
// el paso que los usa
describe('AC-235: lo que medía el Mac, en la CI', () => {
  // *Cambiado a propósito con la 1.4 (decisiones 2 y 4 de «QA-90, QA-91 y QA-92»):* (e) solo en macOS, sin
  // entry-staging-mac, y (d), los @gpu en macOS (gpu-tests)
  const JOBS = ['ac235', 'gpu-probe', 'ac90-relative', 'clerk-captures', 'entry-staging', 'gpu-tests', 'gpu-tests-relaunch'];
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
    // entry: (e) a mano; gpu: solo (d), para su run de prueba
    expect(CI).toMatch(/^ {6}mac:\n[\s\S]*?options: \['no', probe, all, entry, gpu\]\n {8}default: 'no'$/m);
    // O-186 (QA-85): un solo workflow_dispatch, con e2e (AC-234) primero y después mac y baseline. *Cambiado a propósito con
    // AC-142 en la CI:* al final, stress. *Cambiado a propósito con O-306 (a):* gpu_control, el control de la salvaguarda de (d)
    expect(CI.match(/^ {2}workflow_dispatch:$/gm)).toHaveLength(1);
    const dispatch = CI.slice(CI.indexOf('\n  workflow_dispatch:\n'), CI.indexOf('\npermissions:'));
    expect([...dispatch.matchAll(/^ {6}([a-z0-9_]+):$/gm)].map((m) => m[1])).toEqual(['e2e', 'mac', 'baseline', 'gpu_control', 'stress']);
    expect(dispatch).toMatch(/^ {6}gpu_control:\n.*\n {8}type: boolean\n {8}default: false$/m);
  });

  test('(a) en macos-15, con la clasificación de gpu_probe.py y sin fallar si no hay GPU real', () => {
    const probe = job('gpu-probe');
    expect(probe).toContain("if: needs.ac235.outputs.probe == 'true'"); // todo menos mac=gpu
    expect(probe).toContain('runs-on: macos-15');
    expect(probe).toContain('npx tsx scripts/ci/gpu-probe.ts | tee "$RUNNER_TEMP/gpu.jsonl"');
    expect(probe).toContain('python3 -B scripts/ci/gpu_probe.py < "$RUNNER_TEMP/gpu.jsonl"');
    expect(probe).toContain('gpu_real: ${{ steps.probe.outputs.gpu_real }}');
  });

  test('(b) frente al tag anterior, solo en el macOS de (a), con el método v3 y las trazas subidas', () => {
    const b = job('ac90-relative');
    // O-187 (QA-85; producto, 2026-11-29): Linux con llvmpipe sale de (b)
    expect(b).toMatch(/^ {4}runs-on: macos-15$/m);
    expect(b).not.toMatch(/matrix|ubuntu|llvmpipe|runner\.os/);
    expect(b).toContain('fetch-depth: 0');
    expect(b).toContain(`tag="\${BASELINE:-$(git tag -l 'v*' --sort=-v:refname | grep -vxF "v\${version}" | head -1)}"`);
    expect(b).toContain('git worktree add --detach "$RUNNER_TEMP/base" "$tag"');
    expect(b).toContain('AC90_OUT="$RUNNER_TEMP/ac90" npx tsx scripts/ci/ac90-relative.ts');
    expect(b).toContain('python3 -B scripts/ci/ac90_relative.py "$RUNNER_TEMP/ac90"');
    // Informativo en la 1.4 (decisión de Jonattan del 2026-11-30): el A/B es dato; el paso no lleva cota ni alarma
    expect(b).toContain('- name: Dato de AC-235 (b), informativo');
    expect(b).not.toMatch(/1,10 ×|FALLA si no/);
    expect(b).not.toContain('continue-on-error');
    expect(b).not.toMatch(/secrets\./);
    expect(b).toContain('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk_live_Y2xlcmsuZ2hhLWUyZS5zZWEtYmF0dGxlLmludmFsaWQk');
    const script = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'ci', 'ac90-relative.ts'), 'utf8');
    // Método v3 (O-188; producto, 2026-11-29): el orden de los bloques (fases intercaladas y orden alterno dentro del par)
    // lo da ac90_relative.py --plan, con sus unitarios, y la repetición la decide --retry-check, sin repetir el calentamiento
    expect(script).toContain("python(['--plan', String(PAIRS)])");
    expect(script).toContain("python(['--retry-check', path.join(OUT, '1')])");
    expect(script).toContain('if (!(PAIRS >= 6 && BLOCK_S >= 30 && WARMUP_S >= 300))');
    expect(script).toContain("Number(process.env.AC90_WARMUP_S ?? 300)");
    // V2, el control positivo, solo en una rama desechable: por defecto 0, y el job no lo enciende
    expect(script).toContain('Number(process.env.AC90_B_EXTRA_MS ?? 0)');
    // El freno de V2 va como texto (tsx envuelve las funciones con nombre en __name, que no existe en la página: el freno no
    // corría) y el arnés comprueba en cada bloque B que corrió
    expect(script).toContain('page.addInitScript({ content: burnScript(B_EXTRA_MS) })');
    expect(script).not.toMatch(/addInitScript\(\(/);
    expect(script).toContain("throw new Error(`V2: el freno de ${B_EXTRA_MS} ms no corrió en el bloque");
    expect(b).not.toContain('AC90_B_EXTRA_MS');
    expect(script).toContain("startScene('standard', { cannonLevel: 3, families: true })");
  });

  // *Cambiado a propósito con la 1.4 (decisión 2 de «QA-90, QA-91 y QA-92»):* (e) corre siempre en el runner macOS de (a),
  // sin Linux primero, con la cadencia al log: (e3) da NO VERIFICADO sin relanzar si las ventanas del brazo B no pasan la
  // vara única (O-280), y un rojo de (e1) se lee con la cadencia de su ventana (O-307 b). A mano (mac=entry), contra el commit
  // que sirva staging, para probar el job; el veredicto es el del PR de la versión
  test('(e) solo en macos-15, tras deploy-staging en el PR de la versión o a mano con mac=entry, con el SHA de staging al empezar y al terminar', () => {
    const e = job('entry-staging');
    expect(CI).not.toMatch(/^ {2}entry-staging-mac:$/m);
    expect(e).toMatch(/^ {4}runs-on: macos-15$/m);
    expect(e).not.toMatch(/llvmpipe|libegl|EGL_PLATFORM/);
    expect(e).toMatch(/^ {4}needs: \[ac235, deploy-staging\]$/m);
    expect(e).toContain("if: ${{ !cancelled() && needs.ac235.outputs.staging == 'true' && (needs.deploy-staging.result == 'success' || github.event_name == 'workflow_dispatch') }}");
    expect(e).toContain("AC227_RUNS: '20'");
    expect(e).toContain('REMOTE_STAGING_HOSTS: sea-battle-staging.up.railway.app');
    // O-189 (QA-85): un push durante la medida cancela la que esté en curso, en vez de lanzar otra con el mismo usuario
    // QA a la vez, y el SHA de staging se comprueba al empezar y al terminar
    expect(e).toMatch(/^ {4}concurrency:\n {6}group: entry-staging\n {6}cancel-in-progress: true$/m);
    const steps = e.split(/\n {6}- /);
    const measure = steps.findIndex((x) => x.startsWith('name: La entrada contra staging'));
    const before = steps.findIndex((x) => x.startsWith('name: Staging sirve el SHA del PR'));
    expect(before).toBeLessThan(measure);
    expect(steps[before]).toContain('SHA: ${{ github.event.pull_request.head.sha }}');
    expect(steps[before]).toContain('test "$commit" = "$SHA"');
    expect(steps[before]).toContain('if [ -z "$SHA" ]; then SHA="$commit";'); // a mano, el que sirva staging
    expect(steps[before]).toContain('echo "STAGING_SHA=${SHA}" >> "$GITHUB_ENV"');
    expect(steps[measure + 1]).toMatch(/^name: Staging sigue en el SHA del PR\n/);
    expect(steps[measure + 1]).toContain('test "$commit" = "$STAGING_SHA"');
    // (e) partido en 3 (decisión de Jonattan del 2026-11-30): un solo intento; (e3) sin la vara es NO VERIFICADO sin relanzar.
    // *Cambiado a propósito:* antes se relanzaba una vez por cadencia. El resumen da las líneas de (e1), (e2) y (e3)
    expect(steps[measure]).not.toContain('for attempt');
    expect(steps[measure]).not.toContain('NO VERIFICADO por cadencia');
    expect(steps[measure]).toContain(`grep -E '^AC-235 \\((e1|e2|e3)\\)|^AC-235 \\(e\\): control' "$RUNNER_TEMP/entry.log"`);
    expect(steps[measure]).toContain('exit "$code"');
    const gate = job('ac235');
    expect(gate).toContain('if [ "$EVENT" = pull_request ]; then all=true; staging=true;');
    expect(gate).toContain('[ "$MAC" = entry ] && staging=true || staging=false;'); // a mano, solo con mac=entry
  });

  // AC-235 (d) (decisión 4): los @gpu en el runner macOS de (a), aunque la sonda dé paravirtual, con la cadencia de cada test
  // al log y el veredicto de gpu-verdict.ts (un NO VERIFICADO por cadencia no tumba el job; un rojo de verdad, sí)
  test('(d) los @gpu en macos-15 sin depender de la sonda, sin reintentos, con el veredicto por test y sin secretos', () => {
    const d = job('gpu-tests');
    expect(d).toMatch(/^ {4}needs: ac235$/m); // no gpu-probe: corre aunque dé paravirtual
    expect(d).toContain("if: needs.ac235.outputs.gpu == 'true'");
    expect(d).toMatch(/^ {4}runs-on: macos-15$/m);
    // Sin los comentarios del job siguiente, que job() arrastra (el de ac90-relative cita llvmpipe)
    expect(d.split('\n').filter((l) => !/^ {2}#/.test(l)).join('\n')).not.toMatch(/llvmpipe|ubuntu|EGL_PLATFORM|secrets\./);
    expect(d).toContain('for flag in --use-angle=metal --enable-gpu-rasterization --ignore-gpu-blocklist; do grep -q -- "$flag" "$RUNNER_TEMP/webgl.txt"; done');
    expect(d).toContain('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk_live_Y2xlcmsuZ2hhLWUyZS5zZWEtYmF0dGxlLmludmFsaWQk');
    const steps = stepsOf('gpu-tests');
    const run = steps.findIndex((x) => x.startsWith('name: Los @gpu (AC-235 d)'));
    expect(steps[run]).toContain('npx playwright test --grep @gpu --retries=0 --reporter=list,json ||');
    expect(steps[run]).toContain('PLAYWRIGHT_JSON_OUTPUT_FILE: gpu-report.json');
    expect(steps[run + 1]).toMatch(/^name: Veredicto por test \(AC-235 d\)\n/);
    expect(steps[run + 1]).toContain('shell: bash'); // pipefail: el tee no tapa el código de salida
    // *Cambiado a propósito con O-306 (b):* con el informe de la versión anterior como 2.º argumento
    expect(steps[run + 1]).toContain('npx tsx scripts/ci/gpu-verdict.ts gpu-report.json "$PREVIOUS" | tee -a "$GITHUB_STEP_SUMMARY"');
    expect(d).toMatch(/retention-days: 7$/m);
    // La sonda de GPU de los GPU_ARGS de darwin: los 3 flags de Metal de AC-204 (d)
    const config = fs.readFileSync(path.join(__dirname, '..', '..', 'playwright.config.ts'), 'utf8');
    expect(config).toContain("? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist']");
    const gate = job('ac235');
    expect(gate).toContain('then all=true; staging=true; gpu=true; probe=true;'); // en el PR de la versión
    expect(gate).toContain('case "$MAC" in all|gpu) gpu=true ;; *) gpu=false ;; esac; [ "$MAC" = gpu ] && probe=false || probe=true;');
    // Los specs con @gpu toman test de e2e/gpu-cadence.ts, que deja la cadencia de cada uno
    const e2e = path.join(__dirname, '..', '..', 'e2e');
    for (const f of fs.readdirSync(e2e).filter((n) => n.endsWith('.spec.ts'))) {
      const src = fs.readFileSync(path.join(e2e, f), 'utf8');
      if (/test\([`'"][^\n]*@gpu/.test(src)) expect([f, src.includes("import { test } from './gpu-cadence';")]).toEqual([f, true]);
    }
  });

  // O-306 (producto, «Aceptación de QA-106», §2): (b) la referencia de la salvaguarda es el informe de (d) de la versión
  // anterior, guardado en docs/game/qa/; (a) si salta, gpu-tests-relaunch relanza una vez, en otro macos-15, solo los tests que
  // la hacen saltar, y su veredicto, con el informe del 1.er intento, manda a producto solo el que repite NO VERIFICADO
  test('O-306: (d) recibe el informe de la versión anterior y, si la salvaguarda salta, relanza esos tests una vez en otro macos-15', () => {
    const steps = stepsOf('gpu-tests');
    const prev = steps.findIndex((s) => s.startsWith('name: El informe de (d) de la versión anterior (O-306 b)'));
    expect(prev).toBeGreaterThan(-1);
    expect(prev).toBeLessThan(steps.findIndex((s) => s.startsWith('name: Los @gpu (AC-235 d)')));
    expect(steps[prev]).toContain('id: previous');
    expect(steps[prev]).toContain(`sed -nE 's/^gpu-report-([0-9]+[.][0-9]+[.][0-9]+)[.]json$/\\1/p' | { grep -vxF "$version" || true; } | sort -t. -k1,1n -k2,2n -k3,3n | tail -1`);
    expect(steps[prev]).toContain('BASELINE: ${{ inputs.baseline }}');
    // Una referencia que no existe o no se lee no tumba el paso: lo dice gpu-verdict.ts (readReference), sin inventar ninguna
    expect(steps[prev]).not.toContain('test -f');
    // El control de O-306 (a), solo a mano: la misma referencia con todos los @gpu en verde
    expect(steps[prev]).toContain('CONTROL: ${{ inputs.gpu_control }}');
    expect(steps[prev]).toContain('if [ "$CONTROL" = true ]; then path="control:${path}";');
    // La referencia de la versión siguiente a la 1.4 está en el repo (C4 de la 1.4.0)
    expect(fs.existsSync(path.join(__dirname, '..', '..', 'docs', 'game', 'qa', 'gpu-report-1.4.0.json'))).toBe(true);
    const d = job('gpu-tests');
    expect(d).toContain('previous: ${{ steps.previous.outputs.path }}');
    expect(d).toContain('relaunch: ${{ steps.verdict.outputs.relaunch }}');
    const verdict = steps.find((s) => s.startsWith('name: Veredicto por test (AC-235 d)'))!;
    expect(verdict).toContain('id: verdict');
    expect(verdict).toContain('PREVIOUS: ${{ steps.previous.outputs.path }}');

    const r = job('gpu-tests-relaunch');
    expect(r).toMatch(/^ {4}needs: gpu-tests$/m);
    expect(r).toContain("if: ${{ !cancelled() && needs.gpu-tests.outputs.relaunch != '' }}");
    expect(r).toMatch(/^ {4}runs-on: macos-15$/m);
    // El mismo entorno que gpu-tests: los 3 flags de Metal, el build con la clave ficticia y sin secretos
    expect(r.split('\n').filter((l) => !/^ {2}#/.test(l)).join('\n')).not.toMatch(/llvmpipe|ubuntu|EGL_PLATFORM|secrets\./);
    expect(r).toContain('for flag in --use-angle=metal --enable-gpu-rasterization --ignore-gpu-blocklist; do grep -q -- "$flag" "$RUNNER_TEMP/webgl.txt"; done');
    expect(r).toContain('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk_live_Y2xlcmsuZ2hhLWUyZS5zZWEtYmF0dGxlLmludmFsaWQk');
    // O-335: el informe del 1.er intento va en su artefacto, tras su propia comprobación, sin depender de las trazas
    const report = steps.find((s) => s.includes('actions/upload-artifact') && s.includes('name: gpu-tests-macos-15'))!;
    expect(report).toMatch(/^ {10}path: gpu-report\.json$/m);
    expect(report).toContain("if: ${{ !cancelled() && steps.clean-report.outcome == 'success' }}");
    expect(steps.find((s) => s.includes('id: clean-report'))).toMatch(/^ {8}run: python3 scripts\/ci\/redact_clerk\.py check gpu-report\.json$/m);
    const rs = stepsOf('gpu-tests-relaunch');
    const first = rs.findIndex((s) => s.includes('actions/download-artifact'));
    expect(rs[first]).toContain('id: first');
    expect(rs[first]).toContain('name: gpu-tests-macos-15');
    expect(rs[first]).toContain('path: first');
    // O-335: si no está, lo dice en el resumen, manda a producto los que saltaron sin relanzar, y el job cae
    expect(rs[first + 1]).toMatch(/^name: Sin el informe del 1\.er intento \(O-335\)\n/);
    expect(rs[first + 1]).toContain("if: ${{ failure() && steps.first.outcome == 'failure' }}");
    expect(rs[first + 1]).toContain('RELAUNCH: ${{ needs.gpu-tests.outputs.relaunch }}');
    expect(rs[first + 1]).toContain('Vuelven a producto, sin relanzar, los que hicieron saltar la salvaguarda:** ${RELAUNCH}"; } | tee -a "$GITHUB_STEP_SUMMARY"');
    expect(rs[first + 1]).toMatch(/^ {10}exit 1$/m);
    const run = rs.findIndex((s) => s.startsWith('name: Los @gpu que hacen saltar la salvaguarda, otra vez (O-306 a)'));
    expect(run).toBeGreaterThan(first);
    expect(rs[run]).toContain('RELAUNCH: ${{ needs.gpu-tests.outputs.relaunch }}');
    expect(rs[run]).toContain('npx playwright test $RELAUNCH --grep @gpu --retries=0 --reporter=list,json ||');
    expect(rs[run + 1]).toContain('PREVIOUS: ${{ needs.gpu-tests.outputs.previous }}');
    expect(rs[run + 1]).toContain('npx tsx scripts/ci/gpu-verdict.ts gpu-report.json "$PREVIOUS" first/gpu-report.json | tee -a "$GITHUB_STEP_SUMMARY"');
    expect(rs[run + 1]).toContain('shell: bash'); // pipefail: el tee no tapa el código de salida
  });

  // O-340 (QA-138 §3, R6): con continue-on-error en la descarga del 1.er intento, «Sin el informe» no correría y el resumen no
  // daría los tests que vuelven a producto. Como en stress: ni en el job ni en ninguno de sus pasos
  test('O-340: gpu-tests-relaunch no lleva continue-on-error, ni en el job ni en sus pasos', () => {
    const code = job('gpu-tests-relaunch').split('\n').filter((l) => !l.trim().startsWith('#'));
    expect(code.filter((l) => l.includes('continue-on-error'))).toEqual([]);
  });

  // O-306 (a), del lead: el relanzamiento no frena ni cambia ningún deploy. Ningún needs: lo nombra, y los deploys no miran (d)
  test('ningún job depende de gpu-tests-relaunch, y los deploys no dependen de (d)', () => {
    const needs = [...CI.matchAll(/^ {4}needs:.*(?:\n(?! {0,4}[A-Za-z_][\w-]*:).*)*/gm)].map((m) => m[0].replace(/(^|\s)#.*$/gm, '').trim());
    expect(needs.filter((n) => /\bgpu-tests-relaunch\b/.test(n))).toEqual([]);
    expect(CI).not.toMatch(/\bneeds\.gpu-tests-relaunch\b/);
    for (const name of ['deploy-staging', 'deploy-production', 'entry-staging']) expect([name, /gpu-tests/.test(job(name))]).toEqual([name, false]);
  });

  // La lista de RELAUNCH llega a la línea de comandos sin comillas (son varios argumentos): antes, su forma se comprueba en bash
  test('O-306 (a): la lista que se relanza solo pasa si es archivo:línea de e2e/', () => {
    const { spawnSync } = jest.requireActual('child_process') as typeof import('child_process');
    const step = stepsOf('gpu-tests-relaunch').find((s) => s.includes('[[ "$RELAUNCH" =~'))!;
    const guard = step.match(/^ {10}(\[\[ "\$RELAUNCH" =~ .+ \]\])$/m)![1];
    const ok = (v: string) => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', guard], { env: { PATH: process.env.PATH ?? '', RELAUNCH: v } as unknown as NodeJS.ProcessEnv }).status === 0;
    expect(['e2e/hud-plates.spec.ts:446', 'e2e/hud-plates.spec.ts:446 e2e/input-toggle.spec.ts:300'].map(ok)).toEqual([true, true]);
    expect(['', 'e2e/a.spec.ts:1; touch x', 'e2e/a.spec.ts:1 $(id)', '../x.spec.ts:1', 'e2e/a.spec.ts', 'e2e/a.spec.ts:1 --config=x'].map(ok)).toEqual([false, false, false, false, false, false]);
  });

  test('los secretos de Clerk solo en el paso que los usa, salida por redact_clerk.py, y nada se sube sin tapar y comprobar', () => {
    for (const name of ['clerk-captures', 'entry-staging']) {
      const steps = stepsOf(name);
      const withSecret = steps.filter((s) => /secrets\./.test(s));
      expect(withSecret).toHaveLength(1);
      expect(withSecret[0]).toContain('CLERK_SECRET_KEY: ${{ secrets.E2E_CLERK_SECRET_KEY }}');
      expect(withSecret[0]).toContain('shell: bash');
      // (e) guarda además la salida ya tapada en RUNNER_TEMP, que no se sube, para el resumen de (e1), (e2) y (e3)
      expect(withSecret[0]).toMatch(/2>&1 \| python3 -u scripts\/ci\/redact_clerk\.py stream( \| tee "\$RUNNER_TEMP\/entry\.log")?$/m);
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

  // QA-108, m12 (producto, «Aceptación de QA-108 y QA-113»): (b) es informativo (decisión de Jonattan). Si otro job dependiera
  // de ac90-relative, (b) volvería a frenarlo sin una decisión. Vale para needs: x, needs: [a, x] y la lista en bloque. O-328
  // (QA-124 §3, A5 a A7): el valor de needs: llega hasta la siguiente clave del job, así que cuenta también la lista en bloque
  // con un comentario en medio o sin sangrar, y la de corchetes en varias líneas. Sin los comentarios
  test('ningún job depende de ac90-relative: ningún needs: lo nombra', () => {
    const needs = [...CI.matchAll(/^ {4}needs:.*(?:\n(?! {0,4}[A-Za-z_][\w-]*:).*)*/gm)].map((m) => m[0].replace(/(^|\s)#.*$/gm, '').trim());
    expect(needs.length).toBeGreaterThan(0);
    expect(needs.filter((n) => /\bac90-relative\b/.test(n))).toEqual([]);
    expect(CI).not.toMatch(/\bneeds\.ac90-relative\b/);
  });
});

// AC-232 (c): test:map11 dentro de verify, el único check obligatorio del ruleset de main (O-175), cuando el PR toca el
// balance: src/game/, package.json, package-lock.json o este workflow (O-176). Siempre en el PR de la versión, en un push y
// a mano; ante la duda, corre. Los 2 pasos van sin if (H-29). La detección se ejecuta aquí de verdad, con bash y git, sobre
// repos temporales
describe('AC-232 (c): test:map11 dentro de verify cuando el PR toca el balance', () => {
  const { spawnSync } = jest.requireActual('child_process') as typeof import('child_process');
  const os = jest.requireActual('os') as typeof import('os');
  const steps = job('verify').split(/\n {6}- /);
  const index = (title: string) => {
    const found = steps.map((s, i) => [s, i] as const).filter(([s]) => s.startsWith(`name: ${title}`));
    expect(found).toHaveLength(1);
    return found[0][1];
  };
  const detect = index('¿Toca el balance? (AC-232 c)');
  const run = index('AC-232 (b) y AC-173 (b), si el PR toca el balance (npm run test:map11)');
  // El bloque run: | del paso de detección, sin su sangría (y sin los comentarios del paso siguiente)
  const lines = steps[detect].split('\n');
  const from = lines.indexOf('        run: |') + 1;
  const end = lines.findIndex((l, i) => i >= from && l !== '' && !l.startsWith(' '.repeat(10)));
  const script = lines.slice(from, end < 0 ? undefined : end).map((l) => l.slice(10)).join('\n');

  test('2 pasos de verify, sin if, después del build; un solo test:map11 en todo el workflow y ningún job aparte', () => {
    expect(job('verify')).toMatch(/- uses: actions\/checkout@v5\.1\.0\n {8}with:\n(?: {10}#[^\n]*\n)? {10}fetch-depth: 2\n/);
    expect(detect).toBeGreaterThan(index('Build (Next + servidor)'));
    expect(run).toBe(detect + 1);
    expect(steps[detect]).toContain('id: map11');
    expect(steps[detect]).toContain('shell: bash');
    expect(steps[run]).toContain('RUN: ${{ steps.map11.outputs.run }}');
    expect(steps[run]).toContain(`if [ "$RUN" = false ]; then`);
    expect(steps[run]).toContain('npm run test:map11 -- --ci --maxWorkers=2');
    expect(CODE.match(/^\s+npm run test:map11/gm)).toHaveLength(1); // la orden, no el nombre del paso
    expect(CI).not.toMatch(/^ {2}map11(-paths)?:$/m);
    expect(CODE).not.toMatch(/run == 'true'|RUN" = true/); // corre salvo que diga false, nunca solo si dice true
    const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(PKG.scripts['test:map11']).toBe('jest --testMatch "**/__map11__/**/*.test.ts"');
    // Los 2 de AC-232 (b) y AC-173 (b) tienen que estar; la lista queda abierta, para los que añada E21 (O-196)
    expect(fs.readdirSync(path.join(__dirname, '..', '..', 'src', 'game', '__map11__'))).toEqual(expect.arrayContaining(['ac164-line-curve.test.ts', 'ac173b-economy.test.ts']));
    // O-196 (QA-86): con test:map11 dentro, verify tiene un tope de 35 min (≥ 50 % sobre el peor caso estimado con E21)
    expect(job('verify')).toMatch(/^ {4}timeout-minutes: 35$/m);
  });

  const BASE = ['src/game/stats.ts', 'src/game/__map11__/ac164-line-curve.test.ts', 'docs/game/BACKLOG.md', 'server/index.ts', 'package.json', 'package-lock.json', '.github/workflows/ci.yml'];
  function decide(event: string, baseRef: string, change: string[] | null): { run: string; log: string } {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ac232c-'));
    try {
      const git = (...args: string[]) => {
        const out = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
        expect(out.status).toBe(0);
      };
      git('init', '-q', '-b', 'main');
      for (const f of BASE) {
        fs.mkdirSync(path.join(repo, path.dirname(f)), { recursive: true });
        fs.writeFileSync(path.join(repo, f), `${f}\n`);
      }
      git('add', '-A');
      git('commit', '-q', '-m', 'base');
      if (change) {
        for (const f of change) fs.appendFileSync(path.join(repo, f), 'cambio\n');
        git('commit', '-q', '-am', 'pr');
      }
      const output = path.join(repo, 'github-output');
      fs.writeFileSync(output, '');
      const env = { PATH: process.env.PATH ?? '', HOME: repo, EVENT: event, BASE_REF: baseRef, GITHUB_OUTPUT: output } as unknown as NodeJS.ProcessEnv;
      // Como GitHub con shell: bash (bash --noprofile --norc -eo pipefail)
      const out = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { cwd: repo, encoding: 'utf8', env });
      expect({ status: out.status, stderr: out.stderr.replace(/^fatal:.*\n?/gm, '') }).toEqual({ status: 0, stderr: '' });
      return { run: fs.readFileSync(output, 'utf8'), log: out.stdout };
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }

  test.each([
    ['src/game/stats.ts, que world.ts importa (O-176)', ['src/game/stats.ts']],
    ['un test de __map11__', ['src/game/__map11__/ac164-line-curve.test.ts']],
    ['package.json (el script test:map11)', ['package.json']],
    ['package-lock.json', ['package-lock.json']],
    ['el propio workflow', ['.github/workflows/ci.yml']],
    ['docs y src/game a la vez', ['docs/game/BACKLOG.md', 'src/game/stats.ts']]
  ])('un PR hacia otra rama que toca %s corre test:map11', (_, change) => {
    const { run, log } = decide('pull_request', 'feat/release-1-3-1', change);
    expect(run).toBe('run=true\n');
    expect(log).toContain('git diff --quiet: 1');
  });

  test.each([
    ['solo docs', ['docs/game/BACKLOG.md']],
    ['solo el servidor', ['server/index.ts']]
  ])('un PR hacia otra rama que toca %s no corre test:map11', (_, change) => {
    const { run, log } = decide('pull_request', 'feat/release-1-3-1', change);
    expect(run).toBe('run=false\n');
    expect(log).toContain('git diff --quiet: 0');
  });

  test.each([
    ['el PR de la versión (hacia main)', 'pull_request', 'main'],
    ['un push', 'push', ''],
    ['a mano', 'workflow_dispatch', '']
  ])('%s corre test:map11 siempre, aunque solo traiga docs', (_, event, baseRef) => {
    expect(decide(event, baseRef, ['docs/game/BACKLOG.md']).run).toBe('run=true\n');
  });

  test('si git no puede comparar (sin el 1.er padre: la detección cae), corre', () => {
    const { run, log } = decide('pull_request', 'feat/release-1-3-1', null);
    expect(run).toBe('run=true\n');
    expect(log).toMatch(/git diff --quiet: 12[89]/);
  });
});

// AC-142 en un runner de la CI (producto, 2026-11-29): la corrida de test:stress, solo a mano, con el comando de siempre
describe('AC-142: el job stress', () => {
  const stress = () => job('stress');
  const stepsOf = () => stress().split(/\n {6}- /);

  test('solo a mano, con el input stress (no, smoke, official o control), nunca en un PR ni en un push, y sin secretos', () => {
    expect(stress()).toMatch(/^ {4}if: github.event_name == 'workflow_dispatch' && inputs.stress != 'no'$/m);
    expect(CI).toMatch(/^ {6}stress:\n[\s\S]*?options: \['no', smoke, official, control\]\n {8}default: 'no'$/m);
    expect(stress()).not.toMatch(/^ {4}needs:/m);
    expect(stress()).toMatch(/permissions:\n\s+contents: read/);
    expect(stress()).not.toContain('secrets.'); // O-268 (b)
  });

  // El if: de un job, entero (también el bloque plegado de «if: >-») y con los espacios normalizados
  const ifOf = (name: string): string => {
    const lines = job(name).split('\n');
    const at = lines.findIndex((l) => /^ {4}if:/.test(l));
    expect(at).toBeGreaterThan(-1);
    const head = lines[at].replace(/^ {4}if:\s*/, '');
    if (!/^>-?$/.test(head)) return head.replace(/\s+/g, ' ').trim();
    const end = lines.findIndex((l, i) => i > at && !/^ {6}/.test(l));
    return lines.slice(at + 1, end < 0 ? undefined : end).join(' ').replace(/\s+/g, ' ').trim();
  };

  // O-268 (b): la expresión entera de los 2 if: de deploy, con igualdad. Cambiar una condición de deploy obliga a cambiar
  // este test a propósito (la regla de deploys de CLAUDE.md): un «|| inputs.stress == 'official'» añadido cae aquí
  test('un dispatch no despliega: el if: de deploy-staging y el de deploy-production, enteros', () => {
    for (const name of ['deploy-staging', 'deploy-production']) expect(job(name)).not.toContain('workflow_dispatch');
    expect(ifOf('deploy-staging')).toBe(
      "github.event_name == 'pull_request' && github.event.pull_request.base.ref == 'main' && github.event.pull_request.head.repo.full_name == github.repository && contains(github.event.pull_request.labels.*.name, 'staging') && ((github.event.action == 'labeled' && github.event.label.name == 'staging') || github.event.action == 'synchronize')"
    );
    expect(ifOf('deploy-production')).toBe("github.event_name == 'push' && github.ref == 'refs/heads/main'");
  });

  test('comprueba el SHA y el árbol limpio antes de instalar nada, y otra vez el árbol tras el build', () => {
    const steps = stepsOf();
    const sha = steps.findIndex((x) => x.includes('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"'));
    expect(sha).toBeGreaterThan(-1);
    expect(steps[sha]).toContain('test -z "$(git status --porcelain)"');
    expect(sha).toBeLessThan(steps.findIndex((x) => x.includes('run: npm ci')));
    const build = steps.find((x) => x.includes('npm run build:e2e'))!;
    expect(build).toContain('test -z "$(git status --porcelain)"');
  });

  test('Node de .nvmrc (24), Postgres 16 por PG_BIN y la máquina (nproc, CPU, memoria e imagen) en el resumen', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', '.nvmrc'), 'utf8').trim()).toBe('24');
    expect(stress()).toContain('node-version-file: .nvmrc');
    expect(stress()).toContain('postgresql-16');
    expect(stress()).toContain('/usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y'); // la imagen no deja el PGDG en apt
    expect(stress()).toContain('pg_bin=/usr/lib/postgresql/16/bin');
    expect(stress()).toContain('echo "PG_BIN=${pg_bin}" >> "$GITHUB_ENV"');
    for (const fact of ['nproc', 'Model name', 'free -g', 'ImageOS', 'ImageVersion']) expect(stress()).toContain(fact);
  });

  test('el comando de siempre con AUTH_BYPASS=1; la oficial y el control, sin variables STRESS_*; el humo, 2 min', () => {
    const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(PKG.scripts['test:stress']).toBe('npm run build:e2e && tsx e2e/stress/run.ts');
    expect(stress()).toMatch(/AUTH_BYPASS: '1'/);
    expect(stress()).toContain('npx tsx e2e/stress/run.ts');
    const code = stress().split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect([...code.matchAll(/STRESS_[A-Z_]+/g)].map((m) => m[0])).toEqual(['STRESS_MINUTES']);
    expect(code).toContain('if [ "$MODE" = smoke ]; then export STRESS_MINUTES=2; fi');
  });

  test('official pasa solo con APROBADO; control, solo RECHAZADO por memoria-externa', () => {
    expect(stress()).toContain('official) test "$code" -eq 0 ;;');
    expect(stress()).toContain('r["verdict"] == "RECHAZADO" and "memoria-externa" in red');
  });

  // O-267 (QA-97): el humo prueba el job, así que solo pasa si el arnés llegó a evaluar: salida 2, stress.json con checks (el
  // análisis corrió) y el motivo de corrida corta. Se ejecuta la rama smoke) del case, como GitHub con shell: bash
  const { spawnSync } = jest.requireActual('child_process') as typeof import('child_process');
  const os = jest.requireActual('os') as typeof import('os');
  const evaluated = { verdict: 'NO VERIFICADO', reason: 'corrida corta, no es la del AC', checks: [{ id: 'respuesta-p95', pass: true }] };
  function smoke(code: number, result: object | null): number | null {
    const branch = stress().match(/^ {12}smoke\) (.+) ;;$/m);
    expect(branch).not.toBeNull();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'o267-'));
    try {
      if (result) fs.writeFileSync(path.join(dir, 'stress.json'), JSON.stringify(result));
      const env = { PATH: process.env.PATH ?? '', code: String(code), dir: `${dir}/` } as unknown as NodeJS.ProcessEnv;
      return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', branch![1]], { encoding: 'utf8', env }).status;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  test.each<[string, number, object | null]>([
    ['salida 0', 0, evaluated],
    ['salida 1 (RECHAZADO)', 1, { ...evaluated, verdict: 'RECHAZADO', reason: 'memoria-externa' }],
    ['salida 2 sin checks (un ERROR del arnés)', 2, { verdict: 'NO VERIFICADO', reason: 'no arrancó el clúster temporal de Postgres' }],
    ['salida 2 y checks vacíos (nada que evaluar)', 2, { ...evaluated, checks: [] }],
    ['salida 2 con checks y otro motivo', 2, { ...evaluated, reason: 'máquina con 2 núcleos (< 4): la corrida no cuenta' }],
    ['salida 2 sin stress.json', 2, null]
  ])('el humo cae con %s', (_, code, result) => {
    expect(smoke(code, result)).not.toBe(0);
  });

  test('el humo pasa con salida 2, checks y el motivo de corrida corta', () => {
    expect(smoke(2, evaluated)).toBe(0);
  });

  test('sube qa-artifacts/stress/ con el log, aunque la corrida falle, y caduca a los 7 días', () => {
    const steps = stepsOf();
    expect(stress()).toContain('cp "$RUNNER_TEMP/stress.log" "$dir"');
    const upload = steps.find((x) => x.includes('actions/upload-artifact'))!;
    expect(upload).toContain('if: ${{ !cancelled() }}');
    expect(upload).toContain('path: qa-artifacts/stress/');
    expect(upload).toMatch(/retention-days: 7$/m);
  });

  // QA-114, Q1 (producto, «Las 2 observaciones: 2 expect en el #150», con el dato de QA-124 §4): el case es el veredicto del
  // paso. Un comando detrás del esac deja la salida del paso en la suya, y un humo malo sale en verde. El run: acaba en esac,
  // o en un exit $? justo detrás del esac, que propaga la salida del case
  test('el veredicto es lo último del paso: su run: acaba en esac, o en un exit $? justo detrás, y nada lo ignora', () => {
    const verdict = stepsOf().filter((s) => s.includes('case "$MODE" in'));
    expect(verdict).toHaveLength(1);
    const lines = verdict[0].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    const [prev, last] = lines.slice(-2);
    expect(last === 'esac' || (/^exit "?\$\?"?$/.test(last) && prev === 'esac') ? 'acaba en el case' : `acaba en «${last}»`).toBe('acaba en el case');
    // O-328 (QA-124 §3, B7): con continue-on-error, en el paso o en el job, una corrida mala no tumba el job, sea cual sea su rama
    expect(stress()).not.toContain('continue-on-error');
  });

  // QA-114, Q4: O-268 (b), el job no usa secretos con ninguna sintaxis: ni secrets.X, ni secrets['X'], ni toJSON(secrets). O-328
  // (QA-124 §3, C4): tampoco en mayúsculas, porque GitHub lee los nombres de los contextos sin distinguirlas
  test('sin secretos con ninguna sintaxis: ninguna palabra secrets en el job', () => {
    expect(stress()).not.toMatch(/\bsecrets\b/i);
  });
});

// O-334 (producto, «O-334: los informes de Playwright que sube la CI llevan el correo del autor»): ningún artefacto de
// Playwright que sube la CI lleva un correo ni el diff del commit. Las 2 configuraciones que usa la CI no los capturan, y cada
// job que sube uno pasa antes redact_clerk.py check, que cae con un correo o con el diff (sus unitarios, con el control, en
// scripts/ci/test_redact_clerk.py), sobre todo lo que sube. Si cae, no se sube nada
describe('O-334: sin correos ni el diff del commit en los artefactos de Playwright', () => {
  const ROOT = path.join(__dirname, '..', '..');
  const JOBS = ['e2e', 'e2e-report', 'gpu-tests', 'gpu-tests-relaunch', 'clerk-captures', 'entry-staging'];

  test('playwright.config.ts y playwright.remote.config.ts no capturan el commit ni el diff', () => {
    for (const f of ['playwright.config.ts', 'playwright.remote.config.ts'])
      expect([f, fs.readFileSync(path.join(ROOT, f), 'utf8').includes('captureGitInfo: { commit: false, diff: false }')]).toEqual([f, true]);
  });

  // O-335: un job puede comprobar por separado lo que sube en artefactos distintos (gpu-tests: el informe y las trazas). Cada
  // subida va detrás de las comprobaciones que cubren lo que sube y solo si salen bien: o sin if: (solo si todo lo anterior
  // salió bien), o con steps.<id>.outcome == 'success' de cada una; nunca solo !cancelled()
  test('cada job que sube un artefacto de Playwright comprueba antes todo lo que sube, y sube solo si sale bien', () => {
    for (const name of JOBS) {
      const steps = job(name).split(/\n {6}- /);
      const checks = steps
        .map((s, i) => ({ i, id: s.match(/^ {8}id: (\S+)$/m)?.[1], args: s.match(/python3 scripts\/ci\/redact_clerk\.py check (.+)$/m)?.[1].split(' ') }))
        .filter((c): c is { i: number; id: string | undefined; args: string[] } => c.args !== undefined);
      expect([name, checks.length > 0]).toEqual([name, true]);
      const uploads = steps.map((s, i) => [s, i] as const).filter(([s]) => s.includes('actions/upload-artifact'));
      expect([name, uploads.length > 0]).toEqual([name, true]);
      for (const [s, i] of uploads) {
        const cond = s.match(/^ {8}if: (.+)$/m)?.[1];
        const gated = cond === undefined ? checks.filter((c) => c.i < i) : checks.filter((c) => c.i < i && c.id && cond.includes(`steps.${c.id}.outcome == 'success'`));
        expect([name, i, gated.length > 0]).toEqual([name, i, true]);
        const checked = gated.flatMap((c) => c.args);
        // Lo que sube (path: x, o la lista de path: |), por su primera carpeta, está entre lo comprobado por esas
        const block = s.match(/^ {10}path: \|\n((?: {12}.+\n?)+)/m)?.[1].split('\n').map((l) => l.trim()).filter(Boolean);
        const paths = block ?? [s.match(/^ {10}path: (.+)$/m)![1]];
        for (const p of paths) expect([name, p, checked.includes(p.split('/')[0])]).toEqual([name, p, true]);
      }
    }
  });
});
