// U6-a (ART-DIRECTION §16.1): portada de la landing generada con el motor. Arranca un servidor invitado en el
// puerto 3200, abre Chrome con GPU (con PW_CHANNEL=chromium, el Chromium de Playwright, como en playwright.config.ts),
// pone la cámara de presentación (40°, ppm = 1,6·ppm₀) con la escena sintética 'hero' (src/client/synthetic-scene.ts) y
// escribe public/landing-hero.webp (1920×1080, ≤ 220 KB) y public/landing-hero-mobile.webp (828×1792, ≤ 120 KB). Sin
// dependencias nuevas: WebP con el codificador del canvas de Chrome (Playwright no exporta WebP). Copias PNG sin pérdida,
// con y sin efectos, en qa-artifacts/render/.
// D152: la escena se ensaya una vez y solo se captura con las islas y los barcos en GLB y con su textura KTX2; si falta algo,
// falla, para no publicar las versiones sencillas. La espuma y las partículas llevan azar: 2 corridas no dan los mismos bytes.
//
// Por defecto usa el build de producción de .next-e2e (`npm run qa:hero` lo genera antes). Con QA_HERO_DEV=1
// arranca el servidor de desarrollo (sin build). QA_HERO_ONLY=<archivo .webp> regenera solo esa imagen. Siempre cierra Chrome y el servidor, también si falla.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_HERO_PORT ?? 3200);
const DEV = process.env.QA_HERO_DEV === '1';
const BASE = `http://localhost:${PORT}`;
const PREVIEWS = path.join(ROOT, 'qa-artifacts', 'render');

// Los mismos argumentos que playwright.config.ts: Metal en macOS y EGL en Linux
const GPU_ARGS = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'];

const SHOTS = [
  // Escritorio a 2× y reducido a la mitad: suaviza la jarcia, los bordes y las juntas de la textura del terreno
  { file: 'landing-hero.webp', viewport: { width: 1920, height: 1080 }, scale: 2, size: [1920, 1080], maxBytes: 220 * 1024 },
  // 414×896 CSS a 2× = 828×1792: el layout vertical del juego (reserva de HUD de móvil) con la densidad de un teléfono
  { file: 'landing-hero-mobile.webp', viewport: { width: 414, height: 896 }, scale: 2, size: [828, 1792], maxBytes: 120 * 1024 }
];

async function healthy() {
  try {
    return (await fetch(`${BASE}/healthz`)).ok;
  } catch {
    return false;
  }
}

async function startServer() {
  if (await healthy()) throw new Error(`El puerto ${PORT} ya está ocupado: no reutilizo un servidor ajeno`);
  const env = { ...process.env, AUTH_BYPASS: '1', SEA_BATTLE_NPCS: '0', PORT: String(PORT) };
  const child = DEV
    ? spawn('npx', ['tsx', 'server/index.ts'], { cwd: ROOT, env: { ...env, NODE_ENV: 'development' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true })
    : spawn('node', ['dist/server/index.js'], { cwd: ROOT, env: { ...env, NODE_ENV: 'production', NEXT_DIST_DIR: '.next-e2e' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  child.stderr.on('data', (d) => process.stderr.write(d));
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`El servidor terminó con código ${child.exitCode}`);
    if (await healthy()) return child;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('El servidor no respondió en 90 s');
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM'); // grupo completo: npx → tsx → node
  } catch {
    child.kill('SIGTERM');
  }
}

async function shoot(browser, shot) {
  const context = await browser.newContext({ viewport: shot.viewport, deviceScaleFactor: shot.scale });
  try {
    const page = await context.newPage();
    page.on('dialog', (d) => void d.dismiss());
    // El primer acceso compila la ruta en modo desarrollo
    await page.goto(`${BASE}/game`, { timeout: 120_000 });
    await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 120_000 });
    await page.evaluate(() => {
      const rt = window.__SEA_BATTLE__.runtime();
      rt.setCameraPreset('presentation');
      rt.startScene('hero'); // el ensayo: pide los GLB de sus barcos
    });
    await page.waitForFunction(() => {
      const rt = window.__SEA_BATTLE__.runtime();
      const ktx2 = (map) => map?.isCompressedTexture === true;
      const isles = [...rt.islandRoots.values()];
      const shapes = new Set(rt.islandList.map((c) => c.id.split('.')[0]));
      let ready = isles.length === shapes.size && rt.views.size > 0;
      for (const root of isles) root.traverse((o) => { if (o.isMesh && !ktx2(o.material.map)) ready = false; });
      for (const v of rt.views.values()) if (!ktx2(v.mesh.material.map)) ready = false;
      return ready;
    }, null, { timeout: 30_000 }).catch(() => { throw new Error(`${shot.file}: las islas o los barcos no llegaron en GLB con su KTX2 en 30 s`); });
    await page.evaluate(() => {
      window.__heroScene = window.__SEA_BATTLE__.runtime().startScene('hero');
    });
    // La coreografía vive en la escena (HERO_CAPTURE_S): se captura en el primer frame que llega a ese instante
    const capture = await page.evaluate(async () => {
      const rt = window.__SEA_BATTLE__.runtime();
      const scene = window.__heroScene;
      await new Promise((resolve) => {
        const tick = () => (scene.serverTime() >= scene.spec.captureAt ? resolve() : requestAnimationFrame(tick));
        tick();
      });
      const png = rt.captureImage('image/png');
      const info = rt.lastFrameInfo();
      // El mismo frame sin efectos y las bocas de la banda de la Fragata (px CSS), para medir el humo (VFX-21, D152)
      rt.setVfxVisible(false);
      const plain = rt.captureImage('image/png');
      rt.setVfxVisible(true);
      const frigate = rt.views.get('hero-frigate');
      const muzzles = frigate.model.sockets.cannonsPort.map((p) => {
        const w = p.clone().applyMatrix4(frigate.mesh.matrixWorld);
        const at = { sx: 0, sy: 0 };
        rt.projectInto(w.x, w.y, w.z, at);
        return [at.sx, at.sy];
      });
      return { png, plain, muzzles, at: scene.serverTime(), info, stats: rt.stats() };
    }, null);
    if (!capture.png) throw new Error('captureImage devolvió null');
    // Un único frame, codificado con calidades decrecientes hasta caber en el presupuesto
    const encoded = await page.evaluate(async ({ png, plain, size, maxBytes }) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = size;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return { canvas, width: img.naturalWidth, height: img.naturalHeight };
      };
      const { canvas, ...from } = await load(png);
      const plainPng = (await load(plain)).canvas.toDataURL('image/png');
      const bytes = (url) => {
        const b64 = url.slice(url.indexOf(',') + 1);
        return (b64.length * 3) / 4 - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
      };
      for (let q = 0.95; q >= 0.3; q -= 0.05) {
        const url = canvas.toDataURL('image/webp', q);
        if (!url.startsWith('data:image/webp')) return { error: 'El navegador no codifica WebP' };
        if (bytes(url) <= maxBytes) return { url, png: canvas.toDataURL('image/png'), plain: plainPng, quality: Math.round(q * 100) / 100, ...from };
      }
      return { error: `Ninguna calidad ≥ 0,3 cabe en ${maxBytes} bytes` };
    }, { png: capture.png, plain: capture.plain, size: shot.size, maxBytes: shot.maxBytes });
    if (encoded.error) throw new Error(`${shot.file}: ${encoded.error}`);
    const [w, h] = [shot.viewport.width * shot.scale, shot.viewport.height * shot.scale];
    if (encoded.width !== w || encoded.height !== h) {
      throw new Error(`${shot.file}: el lienzo mide ${encoded.width}×${encoded.height}, se esperaba ${w}×${h}`);
    }
    const webp = Buffer.from(encoded.url.slice(encoded.url.indexOf(',') + 1), 'base64');
    fs.writeFileSync(path.join(ROOT, 'public', shot.file), webp);
    const preview = (ext, data) => fs.writeFileSync(path.join(PREVIEWS, shot.file.replace('.webp', ext)), data);
    preview('.png', Buffer.from(encoded.png.slice(encoded.png.indexOf(',') + 1), 'base64'));
    preview('-sin-vfx.png', Buffer.from(encoded.plain.slice(encoded.plain.indexOf(',') + 1), 'base64'));
    preview('.json', JSON.stringify({ at: capture.at, viewport: shot.viewport, ppm: capture.stats.ppm, muzzles: capture.muzzles }));
    return { file: shot.file, width: shot.size[0], height: shot.size[1], bytes: webp.length, maxBytes: shot.maxBytes, quality: encoded.quality, at: capture.at, ...capture.info, ppm: capture.stats.ppm, ppm0: capture.stats.ppm0 };
  } finally {
    await context.close();
  }
}

let server = null;
let browser = null;
try {
  fs.mkdirSync(PREVIEWS, { recursive: true });
  server = await startServer();
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true, args: GPU_ARGS });
  const results = [];
  const only = process.env.QA_HERO_ONLY;
  const shots = SHOTS.filter((shot) => !only || shot.file === only);
  if (!shots.length) throw new Error(`QA_HERO_ONLY=${only}: las imágenes son ${SHOTS.map((shot) => shot.file).join(' y ')}`);
  for (const shot of shots) results.push(await shoot(browser, shot));
  for (const r of results) {
    console.log(`${r.file}: ${r.width}×${r.height} · ${(r.bytes / 1024).toFixed(1)} KB (máx. ${r.maxBytes / 1024} KB) · calidad ${r.quality} · t = ${r.at.toFixed(3)} s · ppm ${r.ppm.toFixed(3)} = ${(r.ppm / r.ppm0).toFixed(2)}·ppm₀ · ${r.calls} draw calls · ${r.triangles} triángulos`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopServer(server);
}
