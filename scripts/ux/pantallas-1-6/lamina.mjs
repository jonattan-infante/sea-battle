// Compone las láminas de la 1.6 con las capturas de capturas.mjs: D154 (Opciones en móviles pequeños, O-367), D155 (el aviso
// de P en la pantalla de niveles, O-361) y la referencia de O-359 (niveles en apaisado). Las cifras salen de las medidas.
//   UX_GAME=<build e2e, por sus fuentes> UX_PW=<package.json con playwright-core> UX_OUT=<dir de capturas.mjs> \
//   node scripts/ux/pantallas-1-6/lamina.mjs [D154|D155|O359]...
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gameFonts } from './textos.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const OUT = resolve(process.env.UX_OUT);
const { chromium } = createRequire(resolve(process.env.UX_PW ?? join(process.env.UX_GAME, 'package.json')))('playwright-core');
const M = Object.fromEntries(['opciones', 'aviso', 'apaisado'].map((k) => [k, existsSync(join(OUT, `medidas-${k}.json`)) ? JSON.parse(readFileSync(join(OUT, `medidas-${k}.json`), 'utf8')) : null]));
const n = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
const CSS = `${gameFonts()}
* { box-sizing: border-box; margin: 0; padding: 0; } body { width: 1950px; padding: 40px; background: #f2e6c8; color: #2b1d0e; font: 500 18px/1.5 Barlow; }
h1 { font-size: 34px; font-weight: 600; line-height: 1.2; } h2 { margin: 34px 0 10px; font-size: 24px; font-weight: 600; color: #6b3a1a; } p { max-width: 1500px; } p + p { margin-top: 4px; }
.row { display: flex; gap: 36px; align-items: flex-start; } figcaption { margin-bottom: 6px; font-size: 16px; font-weight: 600; color: #5c4a33; } .now figcaption { color: #8c1c1c; }
.crop { position: relative; overflow: hidden; border-radius: 4px; } .crop img { position: absolute; max-width: none; }
.pin { position: absolute; width: 26px; height: 26px; border-radius: 50%; background: #1f6f8b; box-shadow: 0 0 0 2px #fbf4e2; color: #fff; font: 700 15px/26px Barlow; text-align: center; } .pin.bad { background: #a23b2a; }
.keys { list-style: none; display: grid; gap: 10px; } .keys li { position: relative; padding-left: 38px; } .keys .pin { left: 2px; top: 1px; }
.box { position: absolute; border: 2px dashed #ff7a7a; } .tag { position: absolute; padding: 0 7px; border-radius: 4px; background: #07121b; color: #ffb3b3; font: 600 15px/24px Barlow; white-space: nowrap; }
table { border-collapse: collapse; font-size: 17px; } td, th { padding: 6px 14px; border: 1px solid #d8c59a; text-align: left; } th { background: #fbf4e2; font-weight: 600; } .gray { filter: grayscale(1); }`;
// Un recorte (x, y, ancho, alto en px CSS) de una captura de w px de ancho, a la escala k; extra, en px ya escalados
const crop = (file, w, [x, y, cw, ch], k = 1, extra = '') =>
  `<div class="crop" style="width:${cw * k}px;height:${ch * k}px"><img src="${pathToFileURL(join(OUT, `${file}.png`))}" style="width:${w * k}px;left:${-x * k}px;top:${-y * k}px">${extra}</div>`;
const fig = (cap, body, cls = '') => `<figure class="${cls}"><figcaption>${cap}</figcaption>${body}</figure>`;
const pin = (i, x, y, bad = '') => `<b class="pin ${bad}" style="left:${x - 13}px;top:${y - 13}px">${i}</b>`;
const li = (i, t, bad = '') => `<li><b class="pin ${bad}">${i}</b>${t}</li>`;

function D154() {
  const m = M.opciones, A = m['320x568'], B = m['360x640'];
  const centre = (w, h, k, tag) => `<div class="box" style="left:${w * 0.45 * k}px;top:${h * 0.45 * k}px;width:${w * 0.1 * k}px;height:${h * 0.1 * k}px"></div>${tag ? `<span class="tag" style="left:${w * 0.57 * k}px;top:${h * 0.5 * k - 12}px">${tag}</span>` : ''}`;
  const k1 = 1.5, k2 = 1.35;
  const a = A.hoy.con_sonido, b = A.nuevo.con_sonido, c = B.hoy.con_sonido, d = B.nuevo.con_sonido;
  const right = (r) => [r[0] + r[2], r[1] + r[3] / 2];
  const crops = (w, h, s) => { const y = m[`${w}x${h}`].nuevo.con_sonido.panel[1] - 8; return crop(`opciones-${w}x${h}-nuevo-${s}`, w, [0, y, w, h - y], 584 / w); };
  const states = [['on', 'Con sonido, en 60'], ['off', 'Silenciado'], ['foco', 'Con el foco en el volumen']];
  const row = (s) => { const h = m[s].hoy.con_sonido, x = m[s].nuevo.con_sonido; const f = (r) => `${n(r.panel[2])} × ${n(r.panel[3])}`; const g = (r) => (r.central_tapado ? `tapa ${n(r.central_tapado[1])} de alto` : `a ${n(r.central_hueco)} px`); return `<tr><td>${s.replace('x', '×')}</td><td>${f(h)}</td><td>${f(x)}</td><td>${g(h)}</td><td>${g(x)}</td></tr>`; };
  return `<h1>D154 · Opciones en móviles pequeños (O-367)</h1>
<p>En 320×568 los controles caben enteros, y en 360×640 el panel deja libre tu barco. En los 3 tamaños de siempre no cambia nada.</p>
<p>Capturas reales de la 1.5.0. «Nuevo» es la misma pantalla con los estilos y textos de la spec aplicados encima: aún no está construido.</p>
<h2>1 · 320×568 (×1,5)</h2>
<div class="row">${fig('Hoy', crop('opciones-320x568-hoy-on', 320, [0, 0, 320, 568], k1, centre(320, 568, k1) + pin(1, 300 * k1, (a.mas[1] - 12) * k1, 'bad') + pin(2, (a.camaras[0][0] + 118) * k1, (a.camaras[0][1] - 4) * k1, 'bad')), 'now')}
${fig('Nuevo', crop('opciones-320x568-nuevo-on', 320, [0, 0, 320, 568], k1, centre(320, 568, k1) + pin(3, 26 * k1, (b.interruptor[1] + 56) * k1) + pin(4, (b.numero[0] + b.numero[2] / 2) * k1, (b.interruptor[1] + 56) * k1) + pin(5, (b.camaras[0][0] + 104) * k1, (b.camaras[0][1] - 4) * k1)))}
<ul class="keys" style="margin-top:32px;width:820px">
${li(1, `<b>Hoy, el + se sale ${n(right(a.mas)[0] - 320)} px</b> por la derecha.`, 'bad')}
${li(2, `<b>Hoy, «Centrada» toca su círculo:</b> se pisan ${n(-a.nombre_a_circulo[0])} px.`, 'bad')}
${li(3, `<b>El interruptor toma la forma que ya tiene en 844×390:</b> altavoz y palanca arriba, «Sonido» debajo. Mide ${n(b.interruptor[2])} × ${n(b.interruptor[3])}.`)}
${li(4, `<b>El volumen se queda con lo demás:</b> − y + de ${n(b.mas[2])} × ${n(b.mas[3])} y el número de ${n(b.numero[2])} × ${n(b.numero[3])}. El + acaba a ${n(320 - right(b.mas)[0])} px del borde.`)}
${li(5, `<b>«Centrada» queda a ${n(b.nombre_a_circulo[0])} px de su círculo:</b> icono de 22 en vez de 26 y nombre a 15 px en vez de 16.`)}
<li>En rojo, la caja del centro, donde va tu barco. Aquí no se pedía, pero también queda libre: el panel baja de ${n(a.panel[3])} a ${n(b.panel[3])} px de alto.</li></ul></div>
<h2>2 · 360×640 (×1,35)</h2>
<div class="row">${fig('Hoy', crop('opciones-360x640-hoy-on', 360, [0, 0, 360, 640], k2, centre(360, 640, k2, c.central_tapado ? `tapa ${n(c.central_tapado[1])} px` : '')), 'now')}
${fig('Nuevo', crop('opciones-360x640-nuevo-on', 360, [0, 0, 360, 640], k2, centre(360, 640, k2, `libre: a ${n(d.central_hueco)} px`)))}
<ul class="keys" style="margin-top:32px;width:800px">
<li><b>Se va el rótulo «Cámara»,</b> como ya pasa en 844×390: las 2 tarjetas se explican solas. Ahorra 26 px.</li>
<li><b>Las descripciones son las de 844×390,</b> «La cámara sigue siempre a tu barco.» y «Arrastra para mover la vista.»: 2 líneas en vez de 3. Ahorra 19,5 px.</li>
<li><b>La fila del sonido no cambia:</b> a 360 px de ancho ya cabía.</li>
<li><b>Vale para toda ventana de menos de 700 px de alto.</b> A partir de ahí, el panel de siempre ya deja 16 px hasta el centro, como en escritorio.</li></ul></div>
<h2>3 · Los 3 estados: nada se mueve al cambiar</h2>
<div class="row" style="flex-wrap:wrap;gap:20px 36px">${states.map(([s, t]) => fig(`320×568 · ${t}`, crops(320, 568, s))).join('')}${states.map(([s, t]) => fig(`360×640 · ${t}`, crops(360, 640, s))).join('')}</div>
<h2>4 · Medidas</h2>
<div class="row"><table><tr><th>Pantalla</th><th>Panel, hoy</th><th>Panel, nuevo</th><th>Centro, hoy</th><th>Centro, nuevo</th></tr>${['320x568', '360x640', '1440x900', '390x844', '844x390', '375x667', '390x664', '360x800'].map(row).join('')}</table>
<div style="width:820px"><p><b>1440×900, 390×844 y 844×390 no cambian:</b> son los 3 tamaños de AC-205.</p><p><b>375×667 y 390×664 ganan sitio:</b> el primero es un iPhone SE, y el segundo, un iPhone 14 con la barra de Safari. Hoy el panel casi roza el centro.</p>
<p style="color:#8c1c1c;margin-top:14px"><b>En contra.</b> En pantallas bajas, «Centrada» pierde «como antes» y «Libre», «Centrar vuelve al barco», igual que en 844×390. Con 320 px, «Sonido» va a 10 px, como los botones táctiles.</p></div></div>`;
}

function D155() {
  const m = M.aviso, D = m['1440x900'], c = D.nuevo.aviso.caja, k = 0.64;
  const spot = (r, kk, col = '#1f6f8b') => `<div style="position:absolute;left:${(r[0] - 5) * kk}px;top:${(r[1] - 5) * kk}px;width:${(r[2] + 10) * kk}px;height:${(r[3] + 10) * kk}px;border:3px solid ${col};border-radius:8px"></div>`;
  const near = [c[0] - 45, c[1] - 62, 450, 122], kk = 900 / 450;
  const bottom = (s, w, h) => crop(`aviso-${s}-nuevo`, w, [0, 0, w, h], 1, spot(m[s].nuevo.aviso.caja, 1));
  return `<h1>D155 · Con los niveles abiertos y bajo fuego, P dice por qué no abre el puerto (O-361)</h1>
<p>El motivo sale dentro del panel, abajo, donde el Astillero ya pone sus avisos. Los niveles siguen abiertos.</p>
<p>Capturas reales de la 1.5.0, con un combate en marcha dentro de la zona segura. «Nuevo» lleva encima el aviso con los estilos de la spec: aún no está construido.</p>
<h2>1 · Escritorio, 1440×900, justo después de pulsar P (×0,64)</h2>
<div class="row" style="gap:26px">${fig('Hoy: el aviso sale detrás del panel y no se ve', crop('aviso-1440x900-hoy', 1440, [0, 0, 1440, 900], k, spot([D.hoy.aviso_caja.x, D.hoy.aviso_caja.y, D.hoy.aviso_caja.width, D.hoy.aviso_caja.height], k, '#ff7a7a')), 'now')}
${fig('Nuevo: el mismo aviso, dentro', crop('aviso-1440x900-nuevo', 1440, [0, 0, 1440, 900], k, spot(c, k)))}</div>
<p style="margin-top:8px">En rojo, dónde está hoy el aviso. En azul, dónde pasa a estar. Los marcos no son parte del diseño.</p>
<h2>2 · De cerca (×2)</h2>
<div class="row" style="gap:36px;flex-wrap:wrap">${fig('Bajo fuego, dentro de la zona segura', crop('aviso-1440x900-fuego10', 1440, near, kk))}
${fig('Lo mismo, en grises', `<div class="gray">${crop('aviso-1440x900-fuego10', 1440, near, kk)}</div>`)}
${fig('Fuera de la zona segura', crop('aviso-1440x900-zona', 1440, near, kk))}
${fig('Con el guardado caído', crop('aviso-1440x900-guardar', 1440, near, kk))}</div>
<p style="margin-top:10px">Son los 3 motivos de hoy, con las mismas palabras. Los 3 quedaban tapados, así que se arreglan los 3.</p>
<h2>3 · En móvil, con un teclado conectado</h2>
<div class="row" style="gap:40px">${fig('390×844', bottom('390x844', 390, 844))}
<div>${fig('844×390', bottom('844x390', 844, 390))}<div class="row" style="margin-top:22px;gap:30px">${fig('320×568: en 2 líneas', crop('aviso-320x568-nuevo', 320, [0, 230, 320, 338], 1, `<div style="position:absolute;inset:0;transform:translateY(-230px)">${spot(m['320x568'].nuevo.aviso.caja, 1)}</div>`))}
<p style="width:490px;margin-top:26px">Tocando no se llega: con los niveles abiertos, el velo cubre el botón Puerto. Solo pasa con teclado.</p></div></div>
<div style="width:520px"><h2 style="margin-top:0">Cómo se porta</h2><ul style="padding-left:20px;display:grid;gap:8px">
<li>Dura 3,5 s. Otra <b>P</b> pone los segundos al día y vuelve a empezar: nunca hay 2.</li>
<li>No sale además detrás, en la columna de avisos.</li>
<li>Deja pasar el clic a lo que tapa.</li>
<li>Al cerrar los niveles se va con ellos.</li>
<li>Si el puerto ya puede abrir, <b>P</b> lo abre, como hoy.</li></ul>
<h2>En contra</h2><p style="color:#8c1c1c">Mientras dura, tapa la parte de abajo de la última fila: en escritorio, del nivel 17 al 19, lo que va bajo la XP.</p></div></div>`;
}

function O359() {
  const m = M.apaisado, pair = (s, w, h, k) => `<div class="row" style="gap:30px">${fig('Hoy', crop(`apaisado-${s}-xp-5-hoy`, w, [0, 0, w, h], k), 'now')}${fig('Nuevo', crop(`apaisado-${s}-xp-5-nuevo`, w, [0, 0, w, h], k))}</div>`;
  const row = (s) => { const [a, b] = ['hoy', 'nuevo'].map((w) => m[s][`xp-5-${w}`]); const f = (r) => `${r.lista_visible} px · ${r.actual_entera ? 'entera' : 'cortada'}`; return `<tr><td>${s.replace('x', '×')}</td><td>${f(a)}</td><td>${f(b)}</td><td>${n(b.propio[2])} y ${n(b.lista[2])}</td><td>${b.recortados.length + (m[s].peor_caso?.recortados.length ?? 0)}</td></tr>`; };
  return `<h1>O-359 · Niveles en un móvil apaisado de menos de 700 px de ancho</h1>
<p>Referencia para construir y medir, no una lámina nueva: es la forma de 844×390 de D78, que Jonattan ya aprobó, aplicada también a pantallas más estrechas.</p>
<h2>1 · 667×375 (×1,38)</h2>${pair('667x375', 667, 375, 1.38)}
<h2>2 · 568×320 (×1,6)</h2>${pair('568x320', 568, 320, 1.6)}
<div class="row" style="margin-top:28px;gap:30px">${fig('568×320 con el texto más largo de cada sitio (×1,6)', crop('apaisado-568x320-peor', 568, [0, 0, 568, 320], 1.6))}
<div><table><tr><th>Pantalla</th><th>Lista a la vista y fila actual, hoy</th><th>Nuevo</th><th>Columnas</th><th>Textos recortados</th></tr>${['667x375', '640x360', '568x320', '740x360', '844x390'].map(row).join('')}</table>
<p style="margin-top:12px;width:880px">740×360 y 844×390 no cambian. A 568 px, la tarjeta oscura baja de 296 a 254 px para que las celdas no corten «Te faltan 5500 XP», y lo que falta va en 2 líneas.</p></div></div>`;
}

const FILES = { D154: ['D154-opciones-moviles-pequenos.png', D154], D155: ['D155-niveles-motivo-puerto.png', D155], O359: ['O359-niveles-apaisado-referencia.png', O359] };
const browser = await chromium.launch({ channel: 'chromium', args: ['--font-render-hinting=none'] });
const reg = join(HERE, 'medidas.json');
const all = existsSync(reg) ? JSON.parse(readFileSync(reg, 'utf8')) : {};
try {
  for (const id of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(FILES)) {
    const [file, make] = FILES[id];
    const html = join(OUT, `${id}.html`);
    writeFileSync(html, `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${make()}</body></html>`);
    const page = await browser.newPage({ viewport: { width: 1950, height: 1000 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(html).href);
    await page.evaluate(() => document.fonts.ready);
    const out = join(ROOT, 'docs/game/art', file);
    await page.screenshot({ path: out, fullPage: true });
    const png = readFileSync(out);
    (all.laminas ??= {})[id] = { archivo: file, px: [png.readUInt32BE(16), png.readUInt32BE(20)], bytes: png.length, sha256: createHash('sha256').update(png).digest('hex'), desborda: await page.evaluate(() => document.documentElement.scrollWidth > 1950) };
    console.log(JSON.stringify(all.laminas[id]));
    await page.close();
  }
  Object.assign(all, Object.fromEntries(Object.entries(M).filter(([, v]) => v)));
  writeFileSync(reg, JSON.stringify(all, null, 1) + '\n');
} finally { await browser.close(); }
