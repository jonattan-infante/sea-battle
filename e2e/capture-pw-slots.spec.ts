// O-333, arreglo T (BACKLOG «O-333 antes del 1.er punto…», §4, condición 4): las ranuras de los pertrechos antes y después
// del arreglo, en 1440×900 (las 4 de la barra) y en 390×844 (los 3 botones táctiles), en reposo, con el Viento activo (12 s)
// y en enfriamiento (28 s). Cada estado se congela en el frame en que la ranura del Viento enseña esos segundos.
// - Escribe en qa-artifacts/o333-t/<O333T_LABEL>/ una captura de cada ranura y state.json con su HTML (sin el valor del
//   barrido) y el --p del barrido.
// - Con O333T_BASE=<otra etiqueta>, compara con aquella: el HTML igual, los bytes de cada PNG iguales y el --p a ≤ 0,02
//   (la ranura se congela en el frame del cambio de segundo o en el siguiente: hasta 1 frame de diferencia).
// - Para que la captura dependa solo de la ranura, el lienzo WebGL y las capas de placas, números e indicadores se ocultan. El
//   barrido cubre la ranura entera (inset: 0): durante la captura su --p se fija al valor nominal del estado (12/15 activo,
//   1 − 28/45 en enfriamiento) y después se restaura; el --p real se compara aparte.
// Uso: QA-T de la descripción del PR (build:e2e del SHA de antes y del de después, con este spec en los 2)
import fs from 'node:fs';
import path from 'node:path';
import { Browser, expect, Page, test } from '@playwright/test';
import { POWER_COOLDOWN, POWER_DURATION } from '../src/game/constants';
import { closePwWelcome, enterGame } from './helpers';
import { OwnServer, startOwnServer } from './own-server';

const LABEL = process.env.O333T_LABEL || 'actual';
const BASE = process.env.O333T_BASE || '';
const ROOT = path.join(__dirname, '..', 'qa-artifacts', 'o333-t');
const OUT = path.join(ROOT, LABEL);

const SIZES = [
  { name: 'desktop', width: 1440, height: 900, mobile: false, ids: ['btn-wind', 'btn-powder', 'btn-calibrated', 'btn-light'], wind: 'btn-wind' },
  { name: 'mobile', width: 390, height: 844, mobile: true, ids: ['m-wind', 'm-powder', 'm-ammo'], wind: 'm-wind' }
] as const;
type Size = (typeof SIZES)[number];

// Lo que se compara de cada ranura: su HTML sin el valor del barrido, y el barrido aparte
type SlotState = { html: string; p: string };
type States = Record<string, SlotState>;

async function newPage(browser: Browser, vp: Size): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: vp.mobile ? 2 : 1 });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // pistas vistas
  await page.addInitScript(() => localStorage.setItem('sea-battle-guest-id', `o333t${Math.random().toString(36).slice(2, 10)}`));
  return page;
}

// Congela el bucle de frames (como capture-pertrechos.spec) en el 1.er frame en que la ranura cumple `want` (atributo: valor;
// null: sin el atributo), o en el siguiente. Sin `want`, en el frame siguiente
const freezeWhen = (page: Page, id: string, want: Record<string, string | null> = {}) =>
  page.evaluate(
    ([id, want]) =>
      new Promise<void>((resolve) => {
        const raf = window.requestAnimationFrame.bind(window);
        const check = () => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          if (!el || !Object.entries(want).every(([a, v]) => el.getAttribute(a) === v)) {
            raf(check);
            return;
          }
          const queued: FrameRequestCallback[] = [];
          window.requestAnimationFrame = (cb) => (queued.push(cb), 0);
          (window as unknown as { __thaw: () => void }).__thaw = () => {
            window.requestAnimationFrame = raf;
            queued.splice(0).forEach((cb) => raf(cb));
          };
          resolve();
        };
        raf(check);
      }),
    [id, want] as const
  );
const thaw = (page: Page) => page.evaluate(() => (window as unknown as { __thaw: () => void }).__thaw());

// nominalP: el --p con el que se captura un barrido en marcha (el valor nominal del estado)
async function capture(page: Page, vp: Size, state: string, states: States, nominalP = ''): Promise<void> {
  for (const id of vp.ids) {
    const slot = page.getByTestId(id);
    await expect(slot).toBeVisible();
    const key = `${vp.name}-${state}-${id}`;
    states[key] = await slot.evaluate((el, nominal) => {
      const sw = el.querySelector<HTMLElement>('.slot__sweep');
      const p = sw?.style.getPropertyValue('--p') ?? '';
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelector<HTMLElement>('.slot__sweep')?.style.removeProperty('--p');
      if (sw && p !== '' && nominal !== '') sw.style.setProperty('--p', nominal);
      return { html: clone.outerHTML, p };
    }, nominalP);
    await slot.screenshot({ path: path.join(OUT, `${key}.png`), animations: 'disabled' });
    const p = states[key].p;
    if (p !== '') await slot.evaluate((el, real) => el.querySelector<HTMLElement>('.slot__sweep')?.style.setProperty('--p', real), p);
  }
}

test.describe('O-333 (arreglo T): las ranuras de los pertrechos, antes y después @capture', () => {
  let server: OwnServer;
  const states: States = {};
  test.beforeAll(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
    fs.writeFileSync(path.join(OUT, 'state.json'), JSON.stringify(states, null, 1));
  });

  for (const vp of SIZES) {
    test(`reposo, Viento activo y en enfriamiento en ${vp.name} (${vp.width}×${vp.height})`, async ({ browser }) => {
      test.setTimeout(180_000);
      const page = await newPage(browser, vp);
      try {
        await enterGame(page, server.url);
        await closePwWelcome(page);
        await page.addStyleTag({ content: '.game-root canvas, .layer-labels, .layer-floating, .layer-chips { visibility: hidden !important; }' });
        await page.waitForTimeout(1000);
        await freezeWhen(page, vp.wind, { 'data-power-state': null, 'data-power-block': null });
        await capture(page, vp, 'reposo', states);
        await thaw(page);
        await page.keyboard.press('1');
        await freezeWhen(page, vp.wind, { 'data-power-state': 'active', 'data-power-seconds': '12' });
        await capture(page, vp, 'activo', states, (12 / POWER_DURATION).toFixed(3));
        await thaw(page);
        await freezeWhen(page, vp.wind, { 'data-power-block': 'cooldown', 'data-power-seconds': '28' });
        await capture(page, vp, 'enfriamiento', states, (1 - 28 / POWER_COOLDOWN).toFixed(3));
        await thaw(page);
      } finally {
        await page.context().close();
      }
    });
  }

  test('comparación con O333T_BASE', async () => {
    test.skip(!BASE, 'sin O333T_BASE: solo captura');
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, BASE, 'state.json'), 'utf8')) as States;
    const now = states;
    const keys = Object.keys(base).sort();
    expect(Object.keys(now).sort()).toEqual(keys);
    const rows: string[] = [];
    for (const k of keys) {
      const png = fs.readFileSync(path.join(ROOT, BASE, `${k}.png`)).equals(fs.readFileSync(path.join(OUT, `${k}.png`)));
      const html = base[k].html === now[k].html;
      const dp = base[k].p === '' && now[k].p === '' ? 0 : Math.abs(Number(base[k].p) - Number(now[k].p));
      rows.push(`${k}: PNG ${png ? 'igual' : 'DISTINTO'} · HTML ${html ? 'igual' : 'DISTINTO'} · --p ${base[k].p || '—'} / ${now[k].p || '—'} (Δ ${dp.toFixed(3)})`);
    }
    console.log(`O-333 T, ${BASE} → ${LABEL}:\n${rows.join('\n')}`);
    for (const k of keys) {
      expect.soft(now[k].html, `${k}: HTML`).toBe(base[k].html);
      expect.soft(fs.readFileSync(path.join(OUT, `${k}.png`)).equals(fs.readFileSync(path.join(ROOT, BASE, `${k}.png`))), `${k}: PNG`).toBe(true);
      if (base[k].p !== '' || now[k].p !== '') expect.soft(Math.abs(Number(base[k].p) - Number(now[k].p)), `${k}: --p`).toBeLessThanOrEqual(0.02);
    }
  });
});
