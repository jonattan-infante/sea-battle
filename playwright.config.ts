// Harness e2e, de rendimiento y de capturas. Corre contra un build de producción propio en .next-e2e
// (`npm run build:e2e`; los scripts test:e2e, test:perf y qa:capture ya lo hacen).
// Servidores: invitado con NPC (3100), invitado sin NPC para medir reposo y con 2 000 de oro (3101), sin invitado (3102)
// y escenario determinista de capturas (3103). Ninguno fija el mapa ni el I2: corren lo de por defecto, el mapa 1.1 con el
// I2 (AC-210). Un spec que necesite la palanca de E-1 (SEA_BATTLE_MAP=1.0 o SEA_BATTLE_I2=0) la pide con startOwnServer.
// Los 3 de invitado van sin el Galeón del tesoro (SEA_BATTLE_GALLEON=0, AC-306 e): viven más de 10 min, y un barco más
// cambiaría pruebas que no hablan de él. En el de Clerk ningún test juega.
import { defineConfig, devices } from '@playwright/test';

// PW_PORT_BASE permite correr una copia aislada del harness en paralelo sin chocar con otra corrida (por defecto 3100).
// Los servidores propios de los specs (e2e/own-server.ts) usan el rango [PW_PORT_BASE + 500, PW_PORT_BASE + 599]
// (3600–3699 por defecto), o [PW_OWN_PORT_BASE, PW_OWN_PORT_BASE + 99] si se fija; nunca un puerto que Chrome bloquee.
const BASE = Number(process.env.PW_PORT_BASE ?? 3100);
export const PORTS = { game: BASE, empty: BASE + 1, auth: BASE + 2, showcase: BASE + 3 } as const;

// AC-234: el servidor sin invitado (3102) puede ir con otro build, E2E_AUTH_DIST_DIR. La CI compila 2: el de invitado
// (.next-e2e, el de los demás servidores y los propios de los specs) con una clave de Clerk de producción ficticia de un
// host .invalid, para que ninguna carga de página de invitado pida nada a la Frontend API de Clerk (el handshake del dev
// browser, O-160, ni clerk-js), y el de Clerk (.next-e2e-clerk) con la de desarrollo, solo para los tests @clerk. La
// clave publicable se fija al compilar (Next mete NEXT_PUBLIC_* en el bundle, también en el del middleware). Sin la
// variable, los 4 servidores usan .next-e2e, como siempre
const AUTH_DIST_DIR = process.env.E2E_AUTH_DIST_DIR || '.next-e2e';

const server = (port: number, env: string, distDir = '.next-e2e') => ({
  command: `${env} PORT=${port} NEXT_DIST_DIR=${distDir} NODE_ENV=production node dist/server/index.js`,
  url: `http://localhost:${port}/healthz`,
  reuseExistingServer: false, // nunca reutilizar un servidor ajeno o viejo: si el puerto está ocupado, fallar
  timeout: 60_000,
  stdout: 'ignore' as const,
  stderr: 'pipe' as const
});

// Chrome del sistema con GPU (Metal en macOS): con SwiftShader el WebGL por software satura la CPU. En Linux (la CI de
// GitHub) no hay GPU ni Metal: WebGL por llvmpipe, el OpenGL por software de Mesa, por EGL sin superficie (EGL_PLATFORM=
// surfaceless en ci.yml). Con el juego da unas 3 veces los frames del SwiftShader de Chrome (PR #45). Sin
// --enable-unsafe-swiftshader, para no caer en SwiftShader sin avisar; ci.yml comprueba además que el WebGL sea llvmpipe
const GPU_ARGS =
  process.platform === 'darwin'
    ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist']
    : ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'];
// AC-234, el control: E2E_BLOCK_CLERK_FAPI=1 hace que el navegador no pueda resolver la Frontend API de Clerk de
// desarrollo (*.clerk.accounts.dev). Los tests de invitado pasan igual y los @clerk que la necesitan caen. Solo el
// navegador: los servidores y @clerk/testing (Backend API, desde Node) no cambian
const CLERK_FAPI_BLOCK = process.env.E2E_BLOCK_CLERK_FAPI === '1' ? ['--host-resolver-rules=MAP *.clerk.accounts.dev ~NOTFOUND'] : [];
// PW_CHANNEL elige el navegador: por defecto, el Chrome del sistema (el Mac y la CI). En una máquina sin él (un Linux sin
// Chrome), PW_CHANNEL=chromium usa el Chromium de Playwright (`npx playwright install chromium`), con los mismos argumentos
export const chrome = {
  channel: process.env.PW_CHANNEL || 'chrome',
  launchOptions: { args: [...GPU_ARGS, ...CLERK_FAPI_BLOCK] }
};

// AC-234: E2E_TRACE=network guarda la traza de cada test (no solo de los que fallan), sin capturas de pantalla: lo que se
// mira es su red (scripts/ci/clerk_fapi.py). Con snapshots: Playwright 1.56 solo graba la red de la traza si los graba
// (playwright-core/lib/server/trace/recorder/tracing.js, `if (options.snapshots) this._harTracer.start(…)`). Pesa: guarda
// los cuerpos de las respuestas, salvo los scripts
const TRACE = process.env.E2E_TRACE === 'network' ? ({ mode: 'on', screenshots: false, snapshots: true, sources: false } as const) : ('retain-on-failure' as const);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts', // los .test.ts de __tests__/ son de Jest (H-30: rompían la carga con 0 tests)
  testIgnore: 'remote/**', // contra un despliegue real: playwright.remote.config.ts
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  // O-334: el repo es público, y los informes que sube la CI también. En la CI, Playwright 1.56 mete por defecto en los
  // metadatos del informe (JSON, blob y HTML) el autor y el committer del commit, con su correo, y el diff contra la base del
  // PR (playwright/lib/plugins/gitCommitInfoPlugin.js). Sin ellos queda metadata.ci: el SHA y los enlaces del commit, del PR y
  // del run. redact_clerk.py check lo comprueba antes de subir nada
  captureGitInfo: { commit: false, diff: false },
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${PORTS.game}`,
    trace: TRACE,
    screenshot: 'only-on-failure'
  },
  webServer: [
    server(PORTS.game, 'AUTH_BYPASS=1 SEA_BATTLE_GALLEON=0'),
    server(PORTS.empty, 'AUTH_BYPASS=1 SEA_BATTLE_GALLEON=0 SEA_BATTLE_NPCS=0 SEA_BATTLE_SCENARIO=shipyard'),
    server(PORTS.auth, '', AUTH_DIST_DIR),
    server(PORTS.showcase, 'AUTH_BYPASS=1 SEA_BATTLE_GALLEON=0 SEA_BATTLE_NPCS=0 SEA_BATTLE_SCENARIO=showcase')
  ],
  projects: [
    { name: 'desktop', use: { ...chrome, viewport: { width: 1440, height: 900 } }, grepInvert: /@mobile/ },
    {
      name: 'mobile',
      use: { ...chrome, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent },
      grep: /@mobile/
    }
  ]
});
