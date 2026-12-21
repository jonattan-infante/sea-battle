// D152: capturas de la portada real para la lámina y las medidas de contraste.
//   PW_CHANNEL=chromium node scripts/ux/portada-fondo/capturas.mjs <dir de salida>
// Sirve el build de .next-e2e (npm run build:e2e) en el puerto 3200, sin AUTH_BYPASS: la portada de prod, con solo «Zarpar».
// Por tamaño deja <tamaño>.png, <tamaño>-sin-texto.png (el fondo con su velo) y las cajas del texto en cajas.json.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = process.argv[2];
const BASE = 'http://localhost:3200';
const SIZES = { '1440x900': [{ width: 1440, height: 900 }, 1], '390x844': [{ width: 390, height: 844 }, 2], '844x390': [{ width: 844, height: 390 }, 2] };
const GPU = process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'];
const up = () => fetch(`${BASE}/healthz`).then((r) => r.ok, () => false);

if (await up()) throw new Error('El puerto 3200 ya está ocupado');
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(path.join(ROOT, '.next-e2e/cache/images'), { recursive: true, force: true }); // next/image guarda la versión anterior por URL
const env = { ...process.env, PORT: '3200', NODE_ENV: 'production', NEXT_DIST_DIR: '.next-e2e' };
delete env.AUTH_BYPASS;
const server = spawn('node', ['dist/server/index.js'], { cwd: ROOT, env, stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 100 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200));
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', args: GPU });
  const boxes = {};
  await Promise.all(Object.entries(SIZES).map(async ([key, [viewport, deviceScaleFactor]]) => {
    const page = await (await browser.newContext({ viewport, deviceScaleFactor })).newPage();
    const res = await page.goto(`${BASE}/`, { waitUntil: 'load' });
    if (!res.ok()) throw new Error(`HTTP ${res.status()}`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(OUT, `${key}.png`) });
    const texts = { logo: '.landing__logo', lema: '.landing__tagline', cta: '.cta' };
    boxes[key] = await page.evaluate((t) => Object.fromEntries(Object.entries(t).map(([k, sel]) => {
      const r = document.createRange();
      r.selectNodeContents(document.querySelector(sel));
      return [k, [...r.getClientRects()].map((b) => [b.x, b.y, b.width, b.height])];
    })), texts);
    await page.addStyleTag({ content: '.landing__content { visibility: hidden !important; }' });
    await page.screenshot({ path: path.join(OUT, `${key}-sin-texto.png`) });
  }));
  fs.writeFileSync(path.join(OUT, 'cajas.json'), JSON.stringify(Object.fromEntries(Object.entries(boxes).sort()), null, 1));
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
