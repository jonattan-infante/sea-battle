// Lámina D153 (AC-300; ART-DIRECTION §20.9): la sección Sonido del panel de Opciones. Pinta el panel con el globals.css del
// repo y opciones-sonido.css (panel.mjs) sobre capturas reales del juego, lo mide en el navegador y compone la lámina.
//   UX_FONTS=<dir con Barlow-{Medium,SemiBold,Bold}.woff2, las latinas de next/font> \
//   UX_CAPS=<dir de capturas de `npm run qa:capture`> UX_PW=<package.json de un clon con node_modules> \
//   node scripts/ux/opciones-sonido/lamina.mjs [dir de salida]
// Las capturas son desktop-combat.png, mobile-combat.png y mobile-landscape-pertrechos-D-movil.png de la 1.4.2. Escribe
// D153-opciones-sonido.png en docs/game/art/ (o en el dir de salida) y medidas.json al lado de este guion.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { medidasColor } from './color.mjs';
import { fontCss, pageHtml, ROOT } from './panel.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(process.env.UX_PW ?? join(ROOT, 'package.json')))('playwright-core');
const FONTS = resolve(process.env.UX_FONTS);
const CAPS = resolve(process.env.UX_CAPS);
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/game/art'));
const TMP = mkdtempSync(join(tmpdir(), 'd153-'));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const n = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

const SIZES = {
  desk: { w: 1440, h: 900, bg: 'desktop-combat.png' },
  port: { w: 390, h: 844, bg: 'mobile-combat.png' },
  land: { w: 844, h: 390, bg: 'mobile-landscape-pertrechos-D-movil.png' }
};
const ON = { on: true, volume: 60 };
const FRAMES = {
  hoy: { sound: null },
  on: { sound: ON },
  off: { sound: { on: false, volume: 60 } },
  foco: { sound: ON, focus: true },
  aviso: { sound: ON, notice: true, only: 'desk' },
  min: { sound: { on: true, volume: 10 }, only: 'desk' },
  max: { sound: { on: true, volume: 100 }, only: 'desk' }
};
// Otras ventanas, solo para medir: un iPhone 14 en Safari (el de los descriptores de Playwright), un móvil de 360 y 2 portátiles
const EXTRA = [[390, 664], [360, 800], [750, 340], [1536, 730], [1366, 633]];

const measure = () => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100); };
  const one = (s) => { const e = document.querySelector(s); return e ? box(e) : null; };
  const o = document.querySelector('.options');
  return {
    panel: box(o),
    camaras: [...document.querySelectorAll('.options__camera')].map(box),
    descripciones: [...document.querySelectorAll('.options__camera-text')].map((e) => {
      const g = document.createRange();
      g.selectNodeContents(e);
      const rects = [...g.getClientRects()];
      return { lineas: new Set(rects.map((c) => Math.round(c.y))).size, ancho: Math.round(Math.max(...rects.map((c) => c.width)) * 10) / 10 };
    }),
    sonido: one('.options__mute'), menos: one('[data-testid=volume-down]'), nivel: one('[data-testid=volume]'), mas: one('[data-testid=volume-up]'),
    restablecer: one('.options__reset'),
    barras: [...document.querySelectorAll('.options__bar')].map((e) => box(e)[3]),
    desplaza: o.scrollHeight > o.clientHeight, desborda: o.scrollWidth > o.clientWidth
  };
};
// Separación entre el panel y la caja del 10 % central (AC-205), por el lado del panel
const gap = (w, h, [x, y, pw]) => Math.round((w < 700 ? y - h * 0.55 : h < 500 ? w * 0.45 - (x + pw) : x - w * 0.55) * 10) / 10;

const browser = await chromium.launch({ args: ['--font-render-hinting=none'] });
const shots = {};
const medidas = { fuente: 'scripts/ux/opciones-sonido/lamina.mjs', capturas: {}, tamanos: {}, otras_ventanas: {}, color: medidasColor() };
try {
  await Promise.all(Object.entries(SIZES).map(async ([key, { w, h, bg }]) => {
    medidas.capturas[bg] = sha(join(CAPS, bg));
    const names = Object.keys(FRAMES).filter((k) => !FRAMES[k].only || FRAMES[k].only === key);
    const m = (medidas.tamanos[`${w}x${h}`] = Object.fromEntries(names.map((k) => [k, null])));
    await Promise.all(names.map(async (name) => {
      const f = FRAMES[name];
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
      const html = join(TMP, `${key}-${name}.html`);
      writeFileSync(html, pageHtml({ w, h, bg: join(CAPS, bg), sound: f.sound, notice: f.notice, fonts: FONTS }));
      await page.goto(pathToFileURL(html).href);
      await page.evaluate(() => document.fonts.ready);
      if (f.focus) await page.getByTestId('volume').focus();
      const r = await page.evaluate(measure);
      m[name] = { ...r, al_10_por_ciento_central: gap(w, h, r.panel) };
      shots[`${key}-${name}`] = join(TMP, `${key}-${name}.png`);
      await page.screenshot({ path: shots[`${key}-${name}`] });
      await page.close();
    }));
  }));
  await Promise.all(EXTRA.map(async ([w, h]) => {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    const m = (medidas.otras_ventanas[`${w}x${h}`] = {});
    for (const name of ['hoy', 'on']) {
      const html = join(TMP, `x-${w}x${h}-${name}.html`);
      writeFileSync(html, pageHtml({ w, h, sound: FRAMES[name].sound, fonts: FONTS }));
      await page.goto(pathToFileURL(html).href);
      await page.evaluate(() => document.fonts.ready);
      const { panel, desplaza, desborda, descripciones, restablecer } = await page.evaluate(measure);
      m[name] = { panel, al_10_por_ciento_central: gap(w, h, panel), desplaza, desborda, lineas: descripciones.map((d) => d.lineas), restablecer };
    }
    await page.close();
  }));

  // ---- La lámina ----
  const worst = (min) => n(Math.min(...Object.values(medidas.color.contraste).filter((c) => c.minimo === min).flatMap((c) => [...c.escritorio, ...c.tactil])));
  const T = medidas.tamanos;
  // Un recorte (x, y, ancho, alto en px CSS) de un marco, a la escala k; extra: lo que se dibuja encima, en px del recorte
  const crop = (id, [x, y, w, h], k = 1, extra = '') => {
    const s = SIZES[id.split('-')[0]];
    return `<div class="crop" style="width:${w * k}px;height:${h * k}px"><img src="${pathToFileURL(shots[id])}" style="width:${s.w * k}px;left:${-x * k}px;top:${-y * k}px">${extra}</div>`;
  };
  const fig = (cap, body) => `<figure><figcaption>${cap}</figcaption>${body}</figure>`;
  const pin = (i, x, y) => `<b class="pin" style="left:${x - 12}px;top:${y - 12}px">${i}</b>`;
  const centre = (s, x0, y0, label) =>
    `<div class="centre" style="left:${s.w * 0.45 - x0}px;top:${s.h * 0.45 - y0}px;width:${s.w * 0.1}px;height:${s.h * 0.1}px"></div>${label}`;
  const d = T['1440x900'].on;
  const mid = ([x, y, w, h]) => [x + w / 2, y + h / 2];
  const states = [['on', 'Con sonido, en 60'], ['off', 'Silenciado: el 60 sigue a la vista, apagado'], ['foco', 'Con el foco en el volumen']];
  const kDesk = 600 / 440, kPort = 600 / 390, kLand = 600 / 400;
  const closeBox = [d.sonido[0] - 12, d.sonido[1] - 10, 408, 60];
  const kClose = 916 / 408;
  const close = [['on', 'Con sonido, en 60'], ['off', 'Silenciado'], ['foco', 'Con el foco'], ['min', 'En 10: − apagado'], ['max', 'En 100: + apagado']];
  const P = T['390x844'], L = T['844x390'];
  const lamina = `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>${fontCss(FONTS)}
* { box-sizing: border-box; margin: 0; padding: 0; } body { width: 1950px; padding: 40px; background: #f2e6c8; color: #2b1d0e; font: 500 18px/1.5 Barlow; }
h1 { font-size: 34px; font-weight: 600; line-height: 1.2; } h2 { margin: 34px 0 10px; font-size: 24px; font-weight: 600; color: #6b3a1a; } p { max-width: 1500px; } p + p { margin-top: 4px; }
.row { display: flex; gap: 35px; align-items: flex-start; } figcaption { margin-bottom: 6px; font-size: 16px; font-weight: 600; color: #5c4a33; }
.crop { position: relative; overflow: hidden; border-radius: 4px; } .crop img { position: absolute; max-width: none; }
.pin { position: absolute; width: 24px; height: 24px; border-radius: 50%; background: #1f6f8b; box-shadow: 0 0 0 2px #fbf4e2; color: #fff; font: 700 14px/24px Barlow; text-align: center; }
.keys { list-style: none; display: grid; gap: 8px; } .keys li { position: relative; padding-left: 36px; } .keys .pin { left: 2px; top: 2px; }
.centre { position: absolute; border: 2px dashed #ff7a7a; } .tag { position: absolute; padding: 0 6px; border-radius: 4px; background: #07121b; color: #ffb3b3; font: 600 14px/22px Barlow; white-space: nowrap; }
.gray { filter: grayscale(1); } .grid { display: grid; grid-template-columns: repeat(3, 600px); gap: 22px 35px; } .two { display: grid; grid-template-columns: 916px 916px; gap: 14px 38px; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 0 60px; } .cols ul { padding-left: 20px; } .cols h2 { margin-top: 24px; } .cons { color: #8c1c1c; }
</style></head><body>
<h1>Opciones: el sonido</h1>
<p>Una fila nueva bajo la cámara: un interruptor y el volumen, de 10 a 100, con − y +. El resto de la pantalla no cambia.</p>
<p>Capturas reales de la 1.4.2 con lo nuevo pintado encima con los estilos del juego. Aún no está construido. A tamaño real, salvo donde se diga.</p>
<h2>1 · En la pantalla, con sonido y en 60</h2>
<div class="row" style="gap:40px">${fig('Escritorio, 1440×900', crop('desk-on', [0, 0, 1440, 900], 1,
    pin(1, d.sonido[0] - 24, mid(d.sonido)[1]) + pin(2, d.mas[0] + d.mas[2] + 6, d.mas[1] - 6) + pin(3, mid(d.nivel)[0], d.nivel[1] + d.nivel[3] + 14)))}
${fig('Móvil, 390×844', crop('port-on', [0, 0, 390, 844]))}</div>
<div class="row" style="margin-top:22px;gap:40px">${fig('Móvil apaisado, 844×390', crop('land-on', [0, 0, 844, 390]))}
<ul class="keys" style="margin-top:30px;width:960px"><li><b class="pin">1</b>El interruptor. Con sonido, el altavoz tiene ondas y el interruptor está lleno, a la derecha. Sin sonido, el altavoz va tachado y el interruptor, vacío y a la izquierda.</li>
<li><b class="pin">2</b>− y + cambian el volumen de 10 en 10. Al soltar suena un cañonazo a ese volumen, para ajustarlo de oído; silenciado, no.</li>
<li><b class="pin">3</b>El volumen, en número y en 10 barras: 6 llenas son 60. En silencio, el número va en gris y las barras, huecas.</li></ul></div>
<h2>2 · Los 3 estados en los 3 tamaños</h2>
<div class="grid">${states.map(([s, cap]) => fig(`Escritorio · ${cap} (×1,4)`, crop(`desk-${s}`, [800, 56, 440, 300], kDesk))).join('')}
${states.map(([s, cap]) => fig(`Móvil · ${cap} (×1,5)`, crop(`port-${s}`, [0, 536, 390, 308], kPort))).join('')}
${states.map(([s, cap]) => fig(`Apaisado · ${cap} (×1,5)`, crop(`land-${s}`, [4, 80, 400, 306], kLand))).join('')}</div>
<p style="margin-top:12px">El foco llega al tocar −, + o las barras. Mientras el anillo se ve, las flechas cambian el volumen y no mueven la vista. Se va al pulsar otra cosa o al cerrar el panel.</p>
<h2>3 · De cerca, en color y en grises (×2,2)</h2>
<div class="two">${close.map(([s, cap]) => fig(cap, crop(`desk-${s}`, closeBox, kClose)) + fig(`${cap}, en grises`, `<div class="gray">${crop(`desk-${s}`, closeBox, kClose)}</div>`)).join('')}</div>
<h2>4 · Lo que se recoloca en el móvil para que quepa</h2>
<div class="row" style="gap:24px">${['hoy', 'on'].map((s) => fig(s === 'hoy' ? 'Móvil, hoy' : 'Móvil, con sonido', crop(`port-${s}`, [0, 370, 390, 474], 1,
    centre(SIZES.port, 0, 370, `<span class="tag" style="left:228px;top:104px">${n(P[s].al_10_por_ciento_central)} px hasta el panel</span>`)))).join('')}
${['hoy', 'on'].map((s) => fig(s === 'hoy' ? 'Apaisado, hoy' : 'Apaisado, con sonido', crop(`land-${s}`, [0, 0, 500, 390], 1,
    centre(SIZES.land, 0, 0, `<span class="tag" style="left:345px;top:222px">${n(L[s].al_10_por_ciento_central)} px hasta el panel</span>`)))).join('')}</div>
<p style="margin-top:12px">En rojo, la caja del centro donde va tu barco, que el panel no puede tapar. <b>Móvil:</b> las 2 cámaras pasan a ir una al lado de la otra, como en escritorio, y la hoja solo crece ${n(P.on.panel[3] - P.hoy.panel[3])} px. <b>Apaisado:</b> el panel mide lo mismo que hoy; las descripciones de la cámara se quedan en 1 línea, y el título, en «Opciones».</p>
<div class="cols"><div><h2>Medidas</h2><ul>
<li>Panel: escritorio, 424 × ${n(d.panel[3])} (hoy, 600); móvil, 390 × ${n(P.on.panel[3])} (hoy, 285); apaisado, 264 × 290 (igual que hoy).</li>
<li>La fila: 40 px de alto en escritorio y 48 en táctil. − y +, 40 × 40 y 48 × 48.</li>
<li>Contraste sobre espuma, océano y arena: el peor texto da ${worst(4.5)} (mínimo, 4,5) y la peor pieza, ${worst(3)} (mínimo, 3).</li></ul>
<h2>La otra forma</h2><p>Un deslizador: se arrastra de 100 a 10 de una vez. En el apaisado cada paso mediría unos 15 px, menos que un dedo, y el dedo taparía el valor.</p></div>
<div class="cons"><h2 style="color:inherit">En contra</h2><ul><li>De 60 a 10 son 5 toques. Para callarlo de golpe está el interruptor.</li>
<li>Tocar las barras no cambia el volumen: un toque que falla el + por poco no puede ponerlo a 100.</li>
<li>En el apaisado, «Centrada» pierde «como antes» y «Libre», «Centrar vuelve al barco».</li>
<li>En escritorio el panel baja ${n(d.panel[3] - 600)} px más. En una ventana de menos de 728 px de alto se desplaza por dentro.</li></ul></div></div>
</body></html>`;
  writeFileSync(join(TMP, 'lamina.html'), lamina);
  const page = await browser.newPage({ viewport: { width: 1950, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(join(TMP, 'lamina.html')).href);
  await page.evaluate(() => document.fonts.ready);
  const out = join(OUT, 'D153-opciones-sonido.png');
  await page.screenshot({ path: out, fullPage: true });
  const png = readFileSync(out);
  medidas.lamina = { archivo: 'D153-opciones-sonido.png', px: [png.readUInt32BE(16), png.readUInt32BE(20)], bytes: png.length, sha256: sha(out) };
  writeFileSync(join(HERE, 'medidas.json'), JSON.stringify(medidas, null, 1) + '\n');
  console.log(JSON.stringify(medidas.lamina));
} finally {
  await browser.close();
  rmSync(TMP, { recursive: true, force: true });
}
