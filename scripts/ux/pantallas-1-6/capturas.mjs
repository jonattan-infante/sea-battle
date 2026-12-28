// Capturas del juego real con los retoques de la 1.6 pintados encima (O-367, O-361 y O-359; ART-DIRECTION §20.10 y §12.11).
// Arranca una build de producción ya hecha, entra como invitado, captura el «hoy», aplica los .css de esta carpeta y los
// cambios de marcado que pide la spec, y captura y mide el «después». No cambia el juego: todo pasa en la página abierta.
//   UX_GAME=<copia de una build e2e: dist/, .next-e2e/, public/, node_modules/> UX_PW=<package.json con playwright-core> \
//   UX_OUT=<dir de las capturas> node scripts/ux/pantallas-1-6/capturas.mjs [opciones|aviso|apaisado]...
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const GAME = resolve(process.env.UX_GAME);
const OUT = resolve(process.env.UX_OUT);
const { chromium } = createRequire(resolve(process.env.UX_PW ?? join(GAME, 'package.json')))('playwright-core');
const parts = process.argv.length > 2 ? process.argv.slice(2) : ['opciones', 'aviso', 'apaisado'];
const css = (f) => readFileSync(join(HERE, f), 'utf8');
// levels.css con los 2 bloques de móvil sustituidos por niveles-apaisado.css, y el aviso al final
const LEVELS = (() => {
  const src = readFileSync(join(ROOT, 'src/styles/levels.css'), 'utf8');
  const from = src.indexOf('/* 390×844: la hoja de 82dvh'), to = src.indexOf('@media (prefers-reduced-motion');
  if (from < 0 || to < from) throw new Error('levels.css ya no tiene los bloques que sustituye niveles-apaisado.css');
  return src.slice(0, from) + css('niveles-apaisado.css') + src.slice(to) + css('niveles-aviso.css');
})();
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer(scenario, port) {
  const env = { ...process.env, AUTH_BYPASS: '1', NEXT_DIST_DIR: '.next-e2e', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', CLERK_SECRET_KEY: 'sk_live_dummy', SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: scenario, PORT: String(port) };
  const child = spawn(process.execPath, ['dist/server/index.js'], { cwd: GAME, env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`el servidor terminó al arrancar (${child.exitCode})`);
    try { if ((await fetch(`http://localhost:${port}/healthz`)).ok) return { url: `http://localhost:${port}`, stop: () => child.kill('SIGKILL') }; } catch { /* aún no escucha */ }
    await sleep(500);
  }
  child.kill('SIGKILL');
  throw new Error('el servidor no arrancó en 60 s');
}

async function enter(browser, url, { w, h, touch }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: touch ? 2 : 1, isMobile: touch, hasTouch: touch });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3'));
  await page.goto(`${url}/game`);
  await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 120_000 });
  const welcome = page.getByTestId('pw-welcome');
  try { await welcome.waitFor({ state: 'visible', timeout: 4000 }); await welcome.getByRole('button', { name: 'Cerrar' }).click(); } catch { /* sin bienvenida */ }
  return page;
}
const sail = async (page, x, z) => {
  await page.evaluate(([a, b]) => window.__SEA_BATTLE__.runtime().client.moveTo(a, b), [x, z]);
  await page.waitForFunction(([a, b]) => { const m = window.__SEA_BATTLE__.me(); return m && Math.hypot(m.x - a, m.z - b) < 4; }, [x, z], { timeout: 90_000 });
};
const size = async (page, w, h) => { await page.setViewportSize({ width: w, height: h }); await sleep(700); };
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });

// ---------- Medidas ----------
const measureOptions = () => {
  const r1 = (v) => Math.round(v * 10) / 10;
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(r1); };
  const one = (id) => box(document.querySelector(`[data-testid="${id}"]`));
  const range = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g; };
  const panel = document.querySelector('.options'), p = panel.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  const [cx0, cy0, cx1, cy1] = [W * 0.45, H * 0.45, W * 0.55, H * 0.55];
  const over = [Math.min(p.right, cx1) - Math.max(p.left, cx0), Math.min(p.bottom, cy1) - Math.max(p.top, cy0)];
  return {
    panel: box(panel), cerrar: one('options-close'), camaras: [...document.querySelectorAll('.options__camera')].map(box),
    interruptor: one('sound-switch'), menos: one('volume-down'), numero: one('volume'), mas: one('volume-up'),
    central_tapado: over.every((v) => v > 0) ? over.map(r1) : 0,
    central_hueco: r1(W < 700 ? p.top - cy1 : H < 500 ? cx0 - p.right : p.left - cx1),
    nombre_a_circulo: [...document.querySelectorAll('.options__camera')].map((c) => r1(c.querySelector('.options__radio').getBoundingClientRect().left - range(c.querySelector('.options__camera-name')).getBoundingClientRect().right)),
    lineas: [...document.querySelectorAll('.options__camera-text')].map((e) => new Set([...range(e).getClientRects()].map((c) => Math.round(c.y))).size),
    texto_a_borde: [...document.querySelectorAll('.options__camera')].map((c) => r1(c.getBoundingClientRect().bottom - range(c.querySelector('.options__camera-text')).getBoundingClientRect().bottom)),
    nombre_sonido_a_palanca: r1(document.querySelector('.options__switch').getBoundingClientRect().left - range(document.querySelector('.options__mute-name')).getBoundingClientRect().right),
    fuera: [...panel.querySelectorAll('button, [role=slider]')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > W || r.top < 0 || r.bottom > H; }).map((e) => e.getAttribute('data-testid')),
    desplaza: panel.scrollHeight > panel.clientHeight, desborda: panel.scrollWidth > panel.clientWidth
  };
};
const measureLevels = () => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10); };
  const q = (id) => document.querySelector(`[data-testid="${id}"]`);
  const panel = q('levels-panel'), list = q('levels-list'), l = list.getBoundingClientRect(), now = document.querySelector('.levels__cell.is-current');
  const c = now.getBoundingClientRect(), notice = q('levels-notice');
  const texts = [...panel.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const lines = (e) => { const g = document.createRange(); g.selectNodeContents(e); return new Set([...g.getClientRects()].map((r) => Math.round(r.y))).size; };
  const hit = (e) => { const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return t?.closest('[data-testid]')?.getAttribute('data-testid') ?? null; };
  return {
    panel: box(panel), propio: box(q('levels-own')), lista: box(list), lista_visible: list.clientHeight, lista_total: list.scrollHeight,
    celda_actual: box(now), actual_entera: c.top >= l.top - 0.5 && c.bottom <= l.bottom + 0.5, columnas: getComputedStyle(q('levels-panel').querySelector('.levels__body')).flexDirection === 'row' ? 2 : 1,
    celda_ancho: box(now)[2], insignia: box(q('levels-own-badge').firstElementChild)[2],
    lineas_lo_que_falta: [...panel.querySelectorAll('.levels__own-next p')].map(lines),
    propio_sobra: Math.round((q('levels-own').getBoundingClientRect().bottom - panel.querySelector('.levels__own-next').getBoundingClientRect().bottom) * 10) / 10,
    recortados: texts.filter((e) => { const k = (e.closest('.levels__cell, .levels__rank, .levels__own, header, .shop__notice') ?? panel).getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect(); return (e.clientWidth && e.scrollWidth > e.clientWidth) || r.right > k.right + 0.5 || r.bottom > k.bottom + 0.5; }).map((e) => e.textContent),
    pagina: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
    aviso: notice && { caja: box(notice), lineas: lines(notice.querySelector('.toast__text') ?? notice), texto: notice.textContent, debajo: hit(notice) }
  };
};

// ---------- Los retoques, como los pide la spec ----------
const TEXTS = ['La cámara sigue siempre a tu barco.', 'Arrastra para mover la vista.'];
async function newOptions(page) {
  await page.evaluate(({ css, texts }) => {
    if (!document.getElementById('ux-opciones')) document.head.append(Object.assign(document.createElement('style'), { id: 'ux-opciones', textContent: css }));
    if (!matchMedia('(max-width: 699.98px) and (max-height: 699.98px)').matches) return; // useShortSheet
    document.querySelector('.options > .options__heading')?.style.setProperty('display', 'none');
    document.querySelectorAll('.options__camera-text').forEach((e, i) => (e.textContent = texts[i]));
  }, { css: css('opciones-compactas.css'), texts: TEXTS });
}
const newLevels = (page) => page.evaluate((text) => {
  if (document.getElementById('ux-niveles')) return;
  for (const s of document.styleSheets) for (let i = s.cssRules.length - 1; i >= 0; i--) if (/\.levels|\.hud-player__open/.test(s.cssRules[i].cssText)) s.deleteRule(i);
  document.head.append(Object.assign(document.createElement('style'), { id: 'ux-niveles', textContent: text }));
}, LEVELS);
const setNotice = (page, kind, text, fire) => page.evaluate(({ kind, text, fire }) => {
  document.querySelector('[data-testid=levels-notice]')?.remove();
  const e = document.createElement('div');
  e.className = `toast toast--${kind} ${fire ? 'is-fire' : ''} shop__notice levels__notice`;
  e.setAttribute('role', 'status');
  e.dataset.testid = 'levels-notice';
  e.style.animation = 'none';
  if (fire) e.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';
  e.append(fire ? Object.assign(document.createElement('span'), { className: 'toast__text', textContent: text }) : text);
  document.querySelector('[data-testid=levels-panel]').append(e);
}, { kind, text, fire });

// ---------- Las 3 partes ----------
const medidas = {};
const save = () => { for (const [k, v] of Object.entries(medidas)) writeFileSync(join(OUT, `medidas-${k}.json`), JSON.stringify(v, null, 1) + '\n'); };

async function opciones(browser) {
  const m = (medidas.opciones = {});
  const srv = await startServer('shipyard', 5731);
  try {
    const sizes = { touch: [[320, 568, 1], [360, 640, 1], [390, 844], [844, 390], [375, 667], [390, 664], [360, 800], [344, 882], [667, 375]], desk: [[1440, 900]] };
    for (const kind of ['touch', 'desk']) {
      const touch = kind === 'touch';
      const page = await enter(browser, srv.url, { w: touch ? 390 : 1440, h: touch ? 844 : 900, touch });
      await sail(page, 0, 92); // en el agua, frente al puerto: que se vea qué tapa el panel
      for (const [w, h, states] of sizes[kind]) {
        await size(page, w, h);
        const r = (m[`${w}x${h}`] = {});
        for (const when of ['hoy', 'nuevo']) {
          const hit = (id) => (touch ? page.getByTestId(id).tap() : page.getByTestId(id).click());
          await hit('options-button');
          await page.getByTestId('options-panel').waitFor();
          if (when === 'nuevo') await newOptions(page);
          await sleep(300);
          r[when] = { con_sonido: await page.evaluate(measureOptions) };
          if (states) {
            await shot(page, `opciones-${w}x${h}-${when}-on`);
            await hit('sound-switch'); await sleep(150);
            r[when].silenciado = await page.evaluate(measureOptions); await shot(page, `opciones-${w}x${h}-${when}-off`);
            await hit('sound-switch'); await page.getByTestId('volume').focus(); await sleep(150);
            r[when].foco = await page.evaluate(measureOptions); await shot(page, `opciones-${w}x${h}-${when}-foco`);
          }
          await page.keyboard.press('Escape');
          await page.getByTestId('options-panel').waitFor({ state: 'detached' });
        }
        await page.evaluate(() => document.getElementById('ux-opciones')?.remove());
        save();
      }
      await page.context().close();
    }
  } finally { srv.stop(); }
}

async function aviso(browser) {
  const m = (medidas.aviso = {});
  const srv = await startServer('under-fire', 5732);
  try {
    for (const [touch, sizes] of [[false, [[1440, 900]]], [true, [[390, 844], [844, 390], [360, 640], [320, 568], [667, 375], [568, 320]]]]) {
      const page = await enter(browser, srv.url, { w: sizes[0][0], h: sizes[0][1], touch });
      await sail(page, 0, 70); // dentro de la zona, a tiro del mercante que no se hunde: disparar mantiene la marca
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await page.waitForFunction(() => window.__SEA_BATTLE__.hud().me?.underFireMark === true, null, { timeout: 30_000 });
      for (const [w, h] of sizes) {
        await size(page, w, h);
        const r = (m[`${w}x${h}`] = {});
        await page.keyboard.press('KeyN');
        await page.getByTestId('levels-panel').waitFor();
        await page.keyboard.press('KeyP');
        const toast = page.locator('[data-toast-key="port-under-fire"]');
        await toast.waitFor({ state: 'attached', timeout: 5000 });
        const text = await toast.textContent();
        await sleep(250);
        r.hoy = { texto: text, aviso_encima: await toast.evaluate((e) => { const b = e.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('[data-testid]')?.getAttribute('data-testid') ?? null; }), aviso_caja: await toast.boundingBox(), abierta: await page.getByTestId('levels-panel').count() === 1 };
        await shot(page, `aviso-${w}x${h}-hoy`);
        await page.keyboard.press('KeyN');
        await newLevels(page);
        await page.keyboard.press('KeyN'); // se vuelve a abrir con el CSS nuevo: el grupo actual se coloca al abrir
        await page.getByTestId('levels-panel').waitFor();
        await page.waitForFunction(() => !document.querySelector('[data-toast-key="port-under-fire"]'), null, { timeout: 6000 }); // con el cambio, no sale en la columna
        await setNotice(page, 'danger', text, true);
        await sleep(200);
        r.nuevo = await page.evaluate(measureLevels);
        await shot(page, `aviso-${w}x${h}-nuevo`);
        await setNotice(page, 'danger', 'Bajo fuego: el puerto abre tras 10 s sin disparos', true); r.peor = (await page.evaluate(measureLevels)).aviso; await shot(page, `aviso-${w}x${h}-fuego10`);
        await setNotice(page, 'warn', 'El puerto solo abre en la zona segura', false); r.zona = (await page.evaluate(measureLevels)).aviso; await shot(page, `aviso-${w}x${h}-zona`);
        await setNotice(page, 'danger', 'La tienda no está disponible: no podemos guardar', false); r.sin_guardar = (await page.evaluate(measureLevels)).aviso; await shot(page, `aviso-${w}x${h}-guardar`);
        await page.evaluate(() => document.querySelector('[data-testid=levels-notice]').remove());
        await page.keyboard.press('KeyN');
        await page.getByTestId('levels-panel').waitFor({ state: 'detached' });
        await page.reload(); // vuelve el CSS de hoy
        await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 120_000 });
        if ([w, h].join() !== sizes.at(-1).join()) {
          await sail(page, 0, 70);
          await page.keyboard.press('Tab'); await page.keyboard.press('Space');
          await page.waitForFunction(() => window.__SEA_BATTLE__.hud().me?.underFireMark === true, null, { timeout: 30_000 });
        }
        save();
      }
      await page.context().close();
    }
  } finally { srv.stop(); }
}

async function apaisado(browser) {
  const m = (medidas.apaisado = {});
  for (const [i, scenario] of ['xp-5', 'xp-12'].entries()) {
    const srv = await startServer(scenario, 5733 + i);
    try {
      const page = await enter(browser, srv.url, { w: 667, h: 375, touch: true });
      for (const when of ['hoy', 'nuevo']) {
        if (when === 'nuevo') await newLevels(page);
        for (const [w, h] of [[667, 375], [568, 320], [640, 360], [740, 360], [844, 390], [390, 844], [375, 667], [320, 568]]) {
          await size(page, w, h);
          await page.keyboard.press('KeyN');
          await page.getByTestId('levels-panel').waitFor();
          await sleep(200);
          const r = ((m[`${w}x${h}`] ??= {})[`${scenario}-${when}`] = await page.evaluate(measureLevels));
          delete r.aviso;
          if (h < 380 || w > 700) await shot(page, `apaisado-${w}x${h}-${scenario}-${when}`);
          if (when === 'nuevo' && scenario === 'xp-12' && w > h) {
            // El peor caso de cada texto (§12.11), aunque no coincidan en una misma XP
            await page.evaluate(() => {
              const set = (id, t) => (document.querySelector(`[data-testid="${id}"]`).textContent = t);
              set('levels-title-own', 'Contramaestre · Nivel 12'); set('levels-numbers', '5499 / 5500 XP'); set('levels-next-rank', 'Te faltan 1900 XP para Contramaestre (nivel 9)');
              document.querySelector('.levels__cell.is-next .levels__status').textContent = 'Te faltan 5500 XP';
            });
            const p = await page.evaluate(measureLevels);
            m[`${w}x${h}`].peor_caso = { recortados: p.recortados, lineas_lo_que_falta: p.lineas_lo_que_falta, propio_sobra: p.propio_sobra };
            if (w === 568) await shot(page, `apaisado-${w}x${h}-peor`);
          }
          await page.keyboard.press('KeyN');
          await page.getByTestId('levels-panel').waitFor({ state: 'detached' });
        }
      }
      save();
      await page.context().close();
    } finally { srv.stop(); }
  }
}

const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] });
try {
  for (const p of parts) { console.log(p); await { opciones, aviso, apaisado }[p](browser); save(); }
} finally { await browser.close(); }
