// Anchos de texto con las fuentes del juego (las de la build de UX_GAME), y contraste del aviso de D155 sobre el papel.
//   UX_GAME=<build e2e> UX_PW=<package.json con playwright-core> node scripts/ux/pantallas-1-6/textos.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME = resolve(process.env.UX_GAME);
export function gameFonts(game = GAME) {
  const dir = join(game, '.next-e2e/static/css');
  return readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), 'utf8').match(/@font-face\{[^}]*\}/g) ?? [])
    .map((r) => r.replace(/\/_next\/static/g, pathToFileURL(join(game, '.next-e2e/static')).href)).join('\n');
}
const lum = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const over = (top, a, under) => top.map((v, i) => v * a + under[i] * (1 - a));
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 10) / 10; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium } = createRequire(resolve(process.env.UX_PW ?? join(GAME, 'package.json')))('playwright-core');
  const T = [
    ['Bajo fuego: el puerto abre tras 10 s sin disparos', '500 14px Barlow'],
    ['El puerto solo abre en la zona segura', '500 14px Barlow'],
    ['La tienda no está disponible: no podemos guardar', '500 14px Barlow'],
    ['Centrada', '600 16px Barlow'], ['Centrada', '600 15px Barlow'],
    ['Demasiado fuerte para tu barco', '600 12px Barlow'], ['Demasiado fuerte para tu barco', '600 11px Barlow'],
    ['Pasivo · Demasiado fuerte para tu barco', '600 12px Barlow'], ['Pasivo · Demasiado fuerte para tu barco', '600 11px Barlow'],
    ['Pasivo · muy fuerte para tu barco', '600 12px Barlow'], ['Pasivo · muy fuerte para tu barco', '600 11px Barlow'],
    ['Galeón del tesoro · pasivo', '500 12px Barlow'],
    ['¡Galeón del tesoro en el noroeste, sector B10!', '500 14px Barlow'], ['El Galeón del tesoro ha escapado', '500 13px Barlow'],
    ['El Galeón del tesoro ha caído: MMMMMMMMMMMMMMMM, MMMMMMMMMMMMMMMM, MMMMMMMMMMMMMMMM y 9 más', '500 13px Barlow'],
    ['El Galeón del tesoro ha caído: Barbarroja, Capitana Ana y Marinero 7', '500 13px Barlow']
  ];
  const browser = await chromium.launch({ channel: 'chromium', args: ['--font-render-hinting=none'] });
  const page = await browser.newPage();
  writeFileSync(join(process.env.UX_OUT, 'textos.html'), `<style>${gameFonts()}</style>`);
  await page.goto(pathToFileURL(join(process.env.UX_OUT, 'textos.html')).href);
  const anchos = await page.evaluate(async (list) => {
    const c = document.createElement('canvas').getContext('2d');
    for (const [t, f] of list) await document.fonts.load(f, t);
    return list.map(([t, f]) => { c.font = f; return { texto: t, fuente: f, ancho: Math.round(c.measureText(t).width * 10) / 10 }; });
  }, T);
  await browser.close();
  const contraste = {};
  for (const [n, bg] of [['tarjeta', '#fbf4e2'], ['papel', '#f2e6c8'], ['nivel actual', '#f3d98c'], ['tarjeta oscura', '#0b1a24']]) {
    const b = over(hex('#0b1a24'), 0.85, hex(bg));
    contraste[n] = { texto: ratio(hex('#f5f1e6'), b), llama: ratio(hex('#ff7a7a'), b), borde_oro: ratio(hex('#f2c14e'), b), fondo_contra_papel: ratio(b, hex(bg)) };
  }
  const out = { anchos, contraste };
  writeFileSync(join(HERE, 'textos.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(JSON.stringify(out, null, 1));
}
