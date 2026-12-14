// E21 en el navegador (BACKLOG AC-262, AC-271, AC-273 a AC-276, AC-278 y AC-279; ART-DIRECTION «Pertrechos (1.4)», D136 a D146
// y las reglas PT-1 a PT-3, PT-6, PT-7, PT-12 y PT-13; VFX-SPEC §17.6, VFX-30 y VFX-32). Servidor propio con el escenario
// "pertrechos" (la Fragata con todo a N3, las
// cargas de la lámina C y un mercante quieto a 90 m del puesto) o "pertrechos-out" (Viento y Bala ligera a 0 y 1 andanada de
// calibrada). Las pistas de primera sesión van vistas, como en las capturas; la bienvenida (D143), si sale, se cierra.
// Lo que controla el HUD se cuenta en frames (la regla de O-157 y O-158): los ms van al log y solo se asertan a ≥ 30 fps
import { Browser, expect, Page, test } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { PERTRECHOS } from '../server/scenarios';
import { pwCards } from '../src/client/pertrechos';
import { POWER_COOLDOWN, POWER_DURATION } from '../src/game/constants';
import { noChargesText, powerActiveText, PW_SHORT, stockFullText } from '../src/game/pertrechos-texts';
import type { PlayerView } from '../src/game/types';
import { cadence, msBound } from './frame-rule';
import { clerkSettled, closePwWelcome, DebugShip, enterGame, glbBeforeEntry, installCommitCounter, commits, me, MIN_FRAME_MS, ships, slowFrames, trackSocket, waitFor } from './helpers';
import { intents, intentNames, Net, sailTo, volleysBy } from './net';
import { OwnServer, startOwnServer } from './own-server';

const PW_INTENTS = new Set(['usePower', 'selectAmmo']);
const pwIntents = (net: Net) => intents(net).filter((i) => PW_INTENTS.has(i.name));

// Lo que lee el test del cliente: el estado privado, el fin de los poderes propios, el reloj del servidor y el alcance del círculo
type Probe = { am: string; stock: Record<string, number>; cd: Record<string, number>; pw: { w?: number; p?: number } | null; t: number; range: number; target: string | null };
const probe = (page: Page) =>
  page.evaluate((): Probe => {
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
      client: { player: { am: string; stock: Record<string, number>; cd: Record<string, number> }; ownPowers(): { w?: number; p?: number } | undefined; serverTime(): number; myTargetId(): string | null };
      effectiveRangeM(): number;
    };
    const p = rt.client.player;
    return { am: p.am, stock: { ...p.stock }, cd: { ...p.cd }, pw: rt.client.ownPowers() ?? null, t: rt.client.serverTime(), range: rt.effectiveRangeM(), target: rt.client.myTargetId() };
  });

async function enter(page: Page, server: OwnServer): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // pistas vistas
  await enterGame(page, server.url);
  await closePwWelcome(page); // la bienvenida (D143) estorbaría las cajas y los clics; su test es el de AC-261 (f)
}

const merchantOf = async (page: Page): Promise<DebugShip> => (await ships(page)).find((s) => s.kind === 'merchant')!;

async function sailToPost(page: Page, post: { x: number; z: number }): Promise<void> {
  await sailTo(page, post.x, post.z);
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3 && Math.abs((s as unknown as { speed?: number }).speed ?? 0) < 0.5, 60_000, 250);
}

async function pressAndSettle(page: Page, key: string, ms = 250): Promise<void> {
  await page.keyboard.press(key);
  await page.waitForTimeout(ms);
}

const pwToast = (page: Page) => page.locator('[data-toast-key="pertrechos"]');

// PT-12 (D146): una carrera forzada. La intención sale sin la comprobación del cliente (GameApp), como si su estado fuera un
// tick por detrás, y el rechazo llega del servidor
type RaceClient = { client: { usePower(p: string): void; buy(itemId: string): void } };
const forceUsePower = (page: Page, power: string) => page.evaluate((p) => (window.__SEA_BATTLE__!.runtime() as unknown as RaceClient).client.usePower(p), power);
const forceBuy = (page: Page, itemId: string) => page.evaluate((id) => (window.__SEA_BATTLE__!.runtime() as unknown as RaceClient).client.buy(id), itemId);

// PT-13 (D146, lámina G): el alto del aviso y sus líneas, con las palabras de cada línea medidas con un Range por palabra
async function toastLines(page: Page, sel: string): Promise<{ height: number; lines: string[] }> {
  return page.locator(sel).evaluate((el) => {
    const text = el.querySelector('.toast__text') ?? el;
    const node = text.firstChild!;
    const words: { top: number; word: string }[] = [];
    const re = /\S+/g;
    const content = node.textContent ?? '';
    for (let m = re.exec(content); m; m = re.exec(content)) {
      const r = document.createRange();
      r.setStart(node, m.index);
      r.setEnd(node, m.index + m[0].length);
      words.push({ top: Math.round(r.getBoundingClientRect().top), word: m[0] });
    }
    const tops = [...new Set(words.map((w) => w.top))].sort((a, b) => a - b);
    return { height: el.getBoundingClientRect().height, lines: tops.map((t) => words.filter((w) => w.top === t).map((w) => w.word).join(' ')) };
  });
}

async function checkToastFits(page: Page, sel: string, size: '1440x900' | '390x844' | '844x390'): Promise<void> {
  const { height, lines } = await toastLines(page, sel);
  console.log(`PT-13 (${size}): ${height} px, ${lines.length} líneas ${JSON.stringify(lines)}`);
  if (size === '844x390') {
    expect(height).toBeLessThanOrEqual(55);
    expect(lines.length).toBeLessThanOrEqual(2);
    if (lines.length === 2) expect(lines[1].split(' ').length).toBeGreaterThanOrEqual(2);
  } else {
    expect(Math.abs(height - 36)).toBeLessThanOrEqual(1);
    expect(lines).toHaveLength(1);
  }
}

// PT-13: la línea de aviso de la tienda con un texto de stockFullText no se recorta
async function checkShopNoticeFits(page: Page, text: string, size: string): Promise<void> {
  const notice = page.getByTestId('shop-notice');
  await expect(notice).toHaveText(text);
  const box = await notice.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  console.log(`PT-13 tienda (${size}): «${text}» ${box.scroll} ≤ ${box.client}`);
  expect(box.scroll).toBeLessThanOrEqual(box.client);
}

// El color de la recarga de la placa propia (PT-6): el del conic-gradient mientras recarga
// O-262 (QA-96; BACKLOG, «Aceptación y triaje de QA-96»): un número de daño vive DAMAGE_TEXT.durationMs (900 ms) y se oculta
// él solo en el frame de su fin (FloatingTextLayer.frame). Un expect.poll que mira cada ~1 s puede no ver ninguno, y con la
// recarga de ~3 s en fase no ve ninguno (run 46314719194). Por eso la capa de números se observa desde antes de que empiecen
// las andanadas: cada número que pasa a visible con el barril, con su hora (performance.now()) y su texto
type BarrelSeen = { t: number; text: string };
async function watchBarrels(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __BARRELS__: BarrelSeen[] };
    w.__BARRELS__ = [];
    const layer = document.querySelector<HTMLElement>('.wo-float')?.parentElement;
    if (!layer) throw new Error('sin la capa de números (.wo-float)');
    const seen = new WeakMap<HTMLElement, string>(); // el texto ya apuntado de cada elemento del pool mientras sigue visible
    const scan = () => {
      for (const root of Array.from(layer.querySelectorAll<HTMLElement>('.wo-float'))) {
        const pf = root.querySelector<HTMLElement>('[data-testid="float-powder"]');
        const text = root.querySelector('.wo-float__pop')?.textContent ?? '';
        if (root.style.display !== 'block' || !pf || pf.style.display === 'none') {
          seen.delete(root);
          continue;
        }
        if (seen.get(root) === text) continue;
        seen.set(root, text);
        w.__BARRELS__.push({ t: performance.now(), text });
      }
    };
    new MutationObserver(scan).observe(layer, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style'] });
    scan();
  });
}

const reloadColor = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector<HTMLElement>('[data-plate][data-relation="self"] .wo-reload');
    if (!r || !r.classList.contains('is-visible')) return null;
    return /rgb\(\d+, \d+, \d+\)/.exec(getComputedStyle(r).backgroundImage)?.[0] ?? null;
  });

test.describe('Pertrechos, escritorio ("pertrechos")', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  // PT-1 (O-227): la barra de escritorio, 418, 808, 604 × 76 con 9 ranuras de 56 × 56 y el separador en 751 (± 1 px)
  test('PT-1: la barra de 9 ranuras en 1440×900', async ({ page }) => {
    await enter(page, server);
    const m = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('.hud-actions')!;
      const r = (e: Element) => {
        const b = e.getBoundingClientRect();
        return [b.x, b.y, b.width, b.height];
      };
      return { bar: r(bar), slots: [...bar.querySelectorAll('.slot')].map(r), sep: [...bar.querySelectorAll('.hud-actions__sep')].map(r) };
    });
    console.log(`PT-1: barra ${JSON.stringify(m.bar)} · separador ${JSON.stringify(m.sep)} · ranuras x ${m.slots.map((b) => b[0]).join(', ')}`);
    const near = (got: number[], want: number[], what: string) => want.forEach((v, i) => expect(Math.abs(got[i] - v), `${what}[${i}]`).toBeLessThanOrEqual(1));
    near(m.bar, [418, 808, 604, 76], 'barra');
    expect(m.slots).toHaveLength(9);
    [431, 495, 559, 623, 687, 761, 825, 889, 953].forEach((x, i) => near(m.slots[i], [x, m.slots[i][1], 56, 56], `ranura ${i + 1}`));
    expect(m.sep).toHaveLength(1);
    expect(Math.abs(m.sep[0][0] - 751)).toBeLessThanOrEqual(1);
  });

  test('AC-273 (a) a (e) y AC-279: teclas, clics, el ataque sigue y el círculo con la Bala ligera', async ({ page }) => {
    test.setTimeout(150_000);
    const net = trackSocket(page);
    await enter(page, server);
    await sailToPost(page, PERTRECHOS.post);
    const merchant = await merchantOf(page);
    await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
    const range = page.getByTestId('target-range');

    // AC-279 con la rasa: el círculo en 80 m y «Fuera de alcance» a 90 m
    await expect(range).toContainText('Fuera de alcance');
    expect((await probe(page)).range).toBe(80);
    await expect(page.getByTestId('range-ammo')).toHaveCount(0);

    // AC-272 (d): el encuadre no cambia al cargar la Bala ligera (ppm₀ es el de AC-24 con los cañones sin munición especial)
    const ppm0 = () => page.evaluate(() => window.__SEA_BATTLE__!.runtime().stats().ppm0);
    const ppm0Normal = await ppm0();
    // AC-273 (b): 3 con la rasa → calibrated; 3 otra vez → normal; 3 → calibrated; 4 con la calibrada → light
    net.reset();
    for (const k of ['3', '3', '3', '4']) await pressAndSettle(page, k, 150);
    await waitFor(() => probe(page), (p) => p.am === 'light');
    expect(pwIntents(net).map((i) => (i.data as { ammo: string }).ammo)).toEqual(['calibrated', 'normal', 'calibrated', 'light']);

    // AC-279 con la ligera: 95 m, «En alcance», su icono tras la distancia (D140) y la pastilla junto al barco (D138, PT-6)
    await expect(range).toContainText('En alcance');
    expect((await probe(page)).range).toBe(95);
    await expect(page.getByTestId('range-ammo')).toBeVisible();
    const chip = page.locator('[data-plate][data-relation="self"] [data-testid="ammo-chip"]');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('data-ammo', 'light');
    await expect(chip).toHaveText('20');
    await expect(page.getByTestId('btn-light')).toHaveAttribute('aria-pressed', 'true');
    console.log(`AC-279: ligera → círculo ${(await probe(page)).range} m y «${(await range.innerText()).trim()}» · AC-272 (d): ppm₀ ${ppm0Normal} con la rasa y ${await ppm0()} con la ligera`);
    expect(await ppm0()).toBe(ppm0Normal);

    // Atacar con la ligera; AC-273 (e): ninguna pulsación cancela el ataque
    await page.keyboard.press('Space');
    await waitFor(() => probe(page), (p) => p.target === merchant.id);
    net.reset();

    // AC-273 (a): 1 envía 1 usePower, y mantenerla no lo repite
    await page.keyboard.down('1');
    await page.keyboard.down('1');
    await page.keyboard.down('1');
    await page.keyboard.up('1');
    await page.waitForTimeout(400);
    expect(pwIntents(net)).toEqual([{ name: 'usePower', data: { power: 'wind' } }]);
    const wind = page.getByTestId('btn-wind');
    await expect(wind).toHaveAttribute('data-power-state', 'active');

    // AC-273 (c): el Viento ya activo no envía nada y la ranura y el aviso dicen por qué
    net.reset();
    await pressAndSettle(page, '1', 400);
    expect(pwIntents(net)).toEqual([]);
    expect(await wind.getAttribute('title')).toMatch(/^Viento a favor: quedan \d+ s$/);
    await expect(page.locator('[data-toast-key="pertrechos"]')).toHaveText('Viento a favor ya está activo');

    // AC-273 (d): un clic en cada ranura hace lo que su tecla: la Pólvora y la calibrada
    net.reset();
    await page.getByTestId('btn-powder').click();
    const powderAt = await page.evaluate(() => performance.now()); // la Pólvora dura POWER_DURATION desde aquí (o poco antes)
    await page.getByTestId('btn-calibrated').click();
    await page.waitForTimeout(400);
    expect(pwIntents(net)).toEqual([
      { name: 'usePower', data: { power: 'powder' } },
      { name: 'selectAmmo', data: { ammo: 'calibrated' } }
    ]);
    // (e): sigue atacando el mismo objetivo, sin cancelAttack, stop ni moveTo
    expect(intentNames(net).filter((n) => !PW_INTENTS.has(n))).toEqual([]);
    expect((await probe(page)).target).toBe(merchant.id);
    // VFX-31 (§17.4): con la Pólvora activa, el número de daño lleva el barril delante. Con la calibrada (80 m) el mercante, a
    // 90 m, queda fuera de alcance: se vuelve a la ligera (95 m) para que haya andanadas
    // O-262: la capa de números se observa desde antes de pulsar 4, y se aserta ≥ 1 número con el barril visible dentro de los
    // 15 s de la Pólvora. La espera mira lo ya apuntado, que no caduca, y no el DOM pasajero
    await watchBarrels(page);
    await page.keyboard.press('4');
    await waitFor(() => probe(page), (p) => p.am === 'light');
    const barrels = await waitFor(() => page.evaluate(() => (window as unknown as { __BARRELS__: BarrelSeen[] }).__BARRELS__), (b) => b.length > 0, POWER_DURATION * 1000, 100);
    const firstMs = barrels[0].t - powderAt;
    console.log(`VFX-31: ${barrels.length} número(s) con el barril (${barrels.map((b) => b.text).join(' ')}); el primero a ${firstMs.toFixed(0)} ms de activar la Pólvora`);
    expect(barrels.length, 'un número con el barril visible').toBeGreaterThan(0);
    expect(firstMs, 'dentro de los 15 s de la Pólvora').toBeLessThanOrEqual(POWER_DURATION * 1000);
  });

  test('AC-276 y AC-273 (c) en enfriamiento: Viento activo, Pólvora en enfriamiento y la calibrada cargada con 13; la ranura cambia en el frame del fin', async ({ page }) => {
    test.setTimeout(150_000);
    await installCommitCounter(page);
    const net = trackSocket(page);
    await enter(page, server);
    // La Pólvora primero: 15 s después queda en enfriamiento (hasta los 45 s de su activación)
    await page.keyboard.press('2');
    const powder = page.getByTestId('btn-powder');
    await expect(powder).toHaveAttribute('data-power-state', 'active');
    await expect(powder).toHaveAttribute('data-power-block', 'cooldown', { timeout: 20_000 });

    // AC-273 (c) en enfriamiento (O-227) y PT-12: ni la tecla ni el clic envían nada; el aviso y el `title` dicen cuánto falta,
    // con el género de la Pólvora (D146, O-226)
    net.reset();
    await pressAndSettle(page, '2', 300);
    await powder.click({ force: true }); // aria-disabled: el clic llega y dice por qué
    await page.waitForTimeout(300);
    expect(pwIntents(net)).toEqual([]);
    await expect(powder).toHaveAttribute('aria-disabled', 'true');
    const toastText = await pwToast(page).innerText();
    // Los segundos y el `title` en la misma lectura: los escribe el mismo pintor del HUD, y cambian cada segundo
    const slot = await powder.evaluate((e) => ({ seconds: Number(e.getAttribute('data-power-seconds')), title: e.getAttribute('title') }));
    console.log(`AC-273 (c) en enfriamiento: aviso «${toastText}» · title «${slot.title}» · ranura ${slot.seconds} s`);
    expect(toastText).toMatch(/^Pólvora fina: lista en \d+ s$/);
    expect(Math.abs(Number(/(\d+) s$/.exec(toastText)![1]) - slot.seconds)).toBeLessThanOrEqual(1);
    expect(slot.title).toBe(`Pólvora fina: lista en ${slot.seconds} s`);
    await expect(pwToast(page)).toHaveAttribute('data-pertrecho', 'powder');
    // O-295: la cuenta del Viento (sus commits) y el fin de la ranura, con Clerk fuera de `loading`. Va antes de activarlo
    await clerkSettled(page, 'AC-276');
    await page.keyboard.press('1');
    await page.keyboard.press('3');
    const wind = page.getByTestId('btn-wind');
    await expect(wind).toHaveAttribute('data-power-state', 'active');
    await expect(page.getByTestId('btn-calibrated')).toHaveAttribute('aria-pressed', 'true');

    // Lo que ve, frente al servidor (PT-3): cargas, segundos ± 1 s, enfriamiento y munición con sus 13 andanadas
    const snap = await page.evaluate(() => {
      const attr = (id: string, a: string) => document.querySelector(`[data-testid="${id}"]`)!.getAttribute(a);
      const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { ownPowers(): { w?: number }; player: { cd: Record<string, number> }; serverTime(): number } };
      const t = rt.client.serverTime();
      return {
        windSeconds: Number(attr('btn-wind', 'data-power-seconds')),
        windStock: attr('btn-wind', 'data-stock'),
        windServer: Math.ceil(rt.client.ownPowers().w! - t),
        powderBlock: attr('btn-powder', 'data-power-block'),
        powderDisabled: attr('btn-powder', 'aria-disabled'),
        powderSeconds: Number(attr('btn-powder', 'data-power-seconds')),
        powderServer: Math.ceil(rt.client.player.cd.powder - t),
        calibrated: attr('btn-calibrated', 'data-stock'),
        loaded: attr('btn-calibrated', 'data-ammo-loaded')
      };
    });
    console.log(`AC-276: ${JSON.stringify(snap)}`);
    expect(Math.abs(snap.windSeconds - snap.windServer)).toBeLessThanOrEqual(1);
    expect(snap.windStock).toBe('2');
    expect(snap).toMatchObject({ powderBlock: 'cooldown', powderDisabled: 'true', calibrated: '13', loaded: '' });
    expect(Math.abs(snap.powderSeconds - snap.powderServer)).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-plate][data-relation="self"] [data-testid="ammo-chip"]')).toHaveText('13');
    await expect(page.locator('[data-plate][data-relation="self"] .wo-pw[data-power="wind"]')).toHaveText('Viento');

    // Los segundos bajan de 1 en 1 y la cuenta no pasa por React (AC-281 b: ≤ 1 commit/s)
    const before = await commits(page);
    const rec = await page.evaluate(
      () =>
        new Promise<{ seconds: number[]; frames: { p: number; t: number; state: string | null }[]; end: number; ms: number }>((resolve) => {
          const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { ownPowers(): { w?: number }; serverTime(): number } };
          const end = rt.client.ownPowers().w!;
          const el = document.querySelector('[data-testid="btn-wind"]')!;
          const seconds: number[] = [];
          const frames: { p: number; t: number; state: string | null }[] = [];
          const start = performance.now();
          const loop = (p: number) => {
            const t = rt.client.serverTime();
            const s = el.getAttribute('data-power-seconds');
            const state = el.getAttribute('data-power-state');
            if (state === 'active' && s && Number(s) !== seconds[seconds.length - 1]) seconds.push(Number(s));
            if (t > end - 1.5) frames.push({ p, t, state });
            if (t > end + 0.6) resolve({ seconds, frames, end, ms: performance.now() - start });
            else requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
        })
    );
    const after = await commits(page);
    // ≈ 15 s de cuenta y el cambio de estado al acabar; el sync del HUD no cambia nada en reposo (AC-281 b: ≤ 1 commit/s)
    const span = Math.ceil(rec.ms / 1000);
    console.log(`AC-276: segundos ${rec.seconds.join(' ')} · commits durante la cuenta ${after - before}`);
    expect(after - before).toBeLessThanOrEqual(span);
    for (let i = 1; i < rec.seconds.length; i++) expect(rec.seconds[i]).toBe(rec.seconds[i - 1] - 1);
    // El fin (O-157 a): la ranura deja de estar activa en el primer frame con serverTime ≥ fin, o en el siguiente
    const first = rec.frames.findIndex((f) => f.t >= rec.end);
    const changed = rec.frames.findIndex((f) => f.state !== 'active');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(changed - first).toBeLessThanOrEqual(1);
    expect(changed).toBeGreaterThanOrEqual(first);
    // Los ≤ 200 ms, con la vara única (O-280) de msBound: en la ventana del último frame que empieza antes del fin al final del
    // frame en que cambia la ranura (la marca del siguiente), como O-270 (a). Con 3 frames de mínimo (producto, 2026-11-30): la
    // ventana tiene 3 o 4, y con los 6 de siempre no se asertaría nunca. Sin la condición del frame de más de 100 ms: con 3-4
    // frames, uno solo de más de 34 ms ya deja la vara por debajo del 90 %
    const ms = (rec.frames[changed].t - rec.end) * 1000;
    const slotWindow = rec.frames.slice(Math.max(0, first - 1), Math.min(rec.frames.length, changed + 2));
    console.log(`AC-276: la ranura cambió ${ms.toFixed(0)} ms después del fin (frames ${first} → ${changed})`);
    msBound('AC-276: la ranura tras el fin (≤ 200 ms)', ms, 200, cadence(slotWindow), 3);
    await expect(wind).toHaveAttribute('data-power-block', 'cooldown');
  });

  test('AC-273 (f): con el Astillero abierto y con Opciones abierto, 1 y 2 activan los poderes y el panel sigue abierto; PT-12: el rechazo del servidor', async ({ page }) => {
    const net = trackSocket(page);
    await enter(page, server);
    await page.keyboard.press('p');
    await expect(page.getByTestId('shop')).toBeVisible();
    net.reset();
    await pressAndSettle(page, '1', 500);
    expect(pwIntents(net)).toEqual([{ name: 'usePower', data: { power: 'wind' } }]);
    await expect(page.getByTestId('btn-wind')).toHaveAttribute('data-power-state', 'active');
    await expect(page.getByTestId('shop')).toBeVisible();

    // PT-12 (D146): una carrera forzada con la tienda abierta. El rechazo del servidor sale como el del cliente: aviso warn de
    // los pertrechos con su icono, en la columna del HUD y no dentro de la tienda, y nunca un aviso de error
    await expect(pwToast(page)).toHaveCount(0);
    await forceUsePower(page, 'wind');
    await expect(pwToast(page)).toHaveText(powerActiveText('wind'));
    await expect(pwToast(page)).toHaveClass(/toast--warn/);
    await expect(pwToast(page)).toHaveClass(/toast--ammo/);
    await expect(pwToast(page)).toHaveAttribute('data-pertrecho', 'wind');
    await expect(pwToast(page).locator('svg')).toHaveCount(1);
    await expect(page.locator('.toast--danger')).toHaveCount(0);
    await expect(page.getByTestId('shop-notice')).toHaveCount(0);
    await checkToastFits(page, '[data-toast-key="pertrechos"]', '1440x900');

    // AC-273 (f) con el panel de Opciones abierto (O-227)
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shop')).toBeHidden();
    await page.getByTestId('options-button').click();
    await expect(page.getByTestId('options-panel')).toBeVisible();
    net.reset();
    await pressAndSettle(page, '2', 500);
    expect(pwIntents(net)).toEqual([{ name: 'usePower', data: { power: 'powder' } }]);
    await expect(page.getByTestId('btn-powder')).toHaveAttribute('data-power-state', 'active');
    await expect(page.getByTestId('options-panel')).toBeVisible();
  });

  // PT-6 (O-227): la recarga de la placa propia toma el color de la munición cargada: #E6F6FF la calibrada, #F07FE0 la ligera
  // y el oro de siempre con la rasa. A 70 m del mercante, dentro de los 80 de la calibrada
  test('PT-6: la recarga de la placa con la calibrada, la ligera y la rasa', async ({ page }) => {
    test.setTimeout(150_000);
    await enter(page, server);
    await sailToPost(page, { x: PERTRECHOS.merchant.x + 70, z: PERTRECHOS.merchant.z });
    const merchant = await merchantOf(page);
    await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
    await page.keyboard.press('3');
    await waitFor(() => probe(page), (p) => p.am === 'calibrated');
    await page.keyboard.press('Space');
    const colors: Record<string, string> = {};
    for (const [key, ammo, want] of [
      [null, 'calibrated', 'rgb(230, 246, 255)'],
      ['4', 'light', 'rgb(240, 127, 224)'],
      ['4', 'normal', 'rgb(242, 193, 78)']
    ] as const) {
      if (key) await page.keyboard.press(key);
      await waitFor(() => probe(page), (p) => p.am === ammo);
      await expect.poll(() => reloadColor(page), { timeout: 15_000 }).toBe(want);
      colors[ammo] = want;
    }
    console.log(`PT-6: recarga ${JSON.stringify(colors)}`);
  });

  test('AC-275: el bucle sin pertrechos envía 0 usePower y 0 selectAmmo', async ({ page }) => {
    test.setTimeout(120_000);
    const net = trackSocket(page);
    await enter(page, server);
    const self = (await me(page))!;
    await page.mouse.click(self.screen!.sx, self.screen!.sy - 120); // navegar
    await page.waitForTimeout(300);
    await sailToPost(page, { x: PERTRECHOS.post.x + 20, z: PERTRECHOS.post.z });
    await page.keyboard.press('Tab'); // seleccionar
    await expect(page.getByTestId('target-frame')).toBeVisible();
    await page.keyboard.press('Space'); // atacar
    await page.waitForTimeout(500);
    await page.keyboard.press('r'); // reparar
    await page.keyboard.press('s');
    await page.keyboard.press('p'); // puerto (fuera de la zona: el aviso)
    await page.waitForTimeout(500);
    console.log(`AC-275: intenciones ${[...new Set(intentNames(net))].join(', ')}`);
    expect(intentNames(net).length).toBeGreaterThan(0);
    expect(pwIntents(net)).toEqual([]);
  });
});

test.describe('Pertrechos sin cargas ("pertrechos-out")', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos-out' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  test('AC-273 (c) sin cargas y AC-271: la última calibrada vuelve a la rasa sin cortar el ataque, con su aviso', async ({ page }) => {
    test.setTimeout(150_000);
    const net = trackSocket(page);
    await enter(page, server);
    const wind = page.getByTestId('btn-wind');
    const light = page.getByTestId('btn-light');
    await expect(wind).toHaveAttribute('data-power-block', 'empty');
    await expect(wind).toHaveAttribute('aria-disabled', 'true');
    await expect(wind).toHaveAttribute('title', 'Sin cargas de Viento: cómpralas en el puerto');
    await expect(light).toHaveAttribute('data-power-block', 'empty');
    await expect(light).toHaveAttribute('title', 'Sin Bala ligera: cómprala en el puerto');
    net.reset();
    await pressAndSettle(page, '1');
    await pressAndSettle(page, '4');
    await light.click({ force: true }); // aria-disabled (como Puerto, AC-66): el clic llega y dice por qué
    await page.waitForTimeout(300);
    expect(pwIntents(net)).toEqual([]);
    await expect(page.locator('[data-toast-key="pertrechos"]')).toHaveText('Sin Bala ligera: cómprala en el puerto');
    // PT-13: uno de los avisos más largos (271 px, lámina G) en 1 línea de 36 px
    await pressAndSettle(page, '1');
    await expect(pwToast(page)).toHaveText(noChargesText('wind'));
    await checkToastFits(page, '[data-toast-key="pertrechos"]', '1440x900');

    // AC-271: a 70 m (dentro de los 80 de la rasa y la calibrada), la calibrada con 1 andanada y al ataque
    await sailToPost(page, { x: PERTRECHOS.merchant.x + 70, z: PERTRECHOS.merchant.z });
    const merchant = await merchantOf(page);
    await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
    await page.keyboard.press('3');
    await waitFor(() => probe(page), (p) => p.am === 'calibrated');
    // El instante en que llega el estado con la rasa y 0 cargas, y el del aviso en el DOM, contados en frames
    await page.evaluate(() => {
      const w = window as unknown as { __frame: number; __out?: { t: number; f: number }; __toast?: { t: number; f: number } };
      w.__frame = 0;
      const tick = () => {
        w.__frame++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { onPlayer(l: (p: { am: string; stock: Record<string, number> }) => void): () => void } };
      rt.client.onPlayer((p) => {
        if (!w.__out && p.am === 'normal' && p.stock.calibrated === 0) w.__out = { t: performance.now(), f: w.__frame };
      });
      new MutationObserver(() => {
        if (!w.__toast && document.querySelector('[data-toast-key="ammo-out"]')) w.__toast = { t: performance.now(), f: w.__frame };
      }).observe(document.querySelector('[data-testid="toasts"]')!, { childList: true, subtree: true });
    });
    // O-295: la regla en frames del aviso de la calibrada agotada, con Clerk fuera de `loading`
    await clerkSettled(page, 'AC-271');
    net.reset();
    await page.keyboard.press('Space');
    const out = await waitFor(() => probe(page), (p) => p.stock.calibrated === 0 && p.am === 'normal', 20_000);
    expect(out.target).toBe(merchant.id); // el ataque sigue
    await expect(page.locator('[data-toast-key="ammo-out"]')).toHaveText('Se acabó la Bala calibrada: vuelve la bala rasa');
    await expect(page.getByTestId('btn-calibrated')).toHaveAttribute('data-power-block', 'empty');
    await expect(page.locator('[data-plate][data-relation="self"] [data-testid="ammo-chip"]')).toBeHidden();
    const t = await page.evaluate(() => {
      const w = window as unknown as { __out: { t: number; f: number }; __toast: { t: number; f: number } };
      return { ms: w.__toast.t - w.__out.t, frames: w.__toast.f - w.__out.f };
    });
    console.log(`AC-271: aviso ${t.ms.toFixed(0)} ms y ${t.frames} frames después del estado con la rasa`);
    expect(t.frames).toBeLessThanOrEqual(1);
    // La andanada siguiente sale con la rasa (sin `am`) y no hubo selectAmmo
    const myId = (await me(page))!.id;
    await waitFor(async () => volleysBy(net, myId), (v) => v.length >= 2, 20_000, 250);
    const volleys = volleysBy(net, myId) as { am?: string }[];
    expect(volleys[0].am).toBe('c');
    expect(volleys[1].am).toBeUndefined();
    expect(pwIntents(net)).toEqual([]);
  });

  // PT-13 (D146, lámina G): «Sin cargas de Viento: cómpralas en el puerto» (271 px) en 1 línea en 390×844 y en 2 igualadas
  // en 844×390 (text-wrap: balance), con al menos 2 palabras en la 2.ª
  test('PT-13 @mobile: el aviso largo de un pertrecho cabe en 390×844 y en 844×390', async ({ page }) => {
    await enter(page, server);
    const wind = page.getByTestId('m-wind');
    await wind.tap({ force: true }); // aria-disabled: el toque llega y dice por qué
    await expect(pwToast(page)).toHaveText(noChargesText('wind'));
    await checkToastFits(page, '[data-toast-key="pertrechos"]', '390x844');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    await wind.tap({ force: true });
    await expect(pwToast(page)).toHaveText(noChargesText('wind'));
    await checkToastFits(page, '[data-toast-key="pertrechos"]', '844x390');
  });

  test('AC-274 (c) @mobile: el botón Munición salta la ligera sin cargas', async ({ page }) => {
    const net = trackSocket(page);
    await enter(page, server);
    const ammo = page.getByTestId('m-ammo');
    await expect(ammo).toHaveAttribute('aria-label', 'Munición: Rasa');
    net.reset();
    await ammo.tap();
    await expect(ammo).toHaveAttribute('aria-label', 'Munición: Calibrada, 1');
    await ammo.tap();
    await expect(ammo).toHaveAttribute('aria-label', 'Munición: Rasa');
    await page.waitForTimeout(300);
    expect(pwIntents(net).map((i) => (i.data as { ammo: string }).ammo)).toEqual(['calibrated', 'normal']);
  });
});

test.describe('Pertrechos, móvil @mobile ("pertrechos")', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  type Box = { x: number; y: number; width: number; height: number };
  const PT2 = {
    '390x844': { 'm-wind': [80, 704], 'm-powder': [140, 704], 'm-ammo': [200, 704] },
    '844x390': { 'm-wind': [76, 326], 'm-powder': [136, 326], 'm-ammo': [196, 326] }
  } as const;

  async function checkBoxes(page: Page, size: keyof typeof PT2): Promise<void> {
    const others = ['m-attack', 'm-target', 'm-repair', 'm-port', 'options-button', 'player-frame', 'minimap'];
    const boxes: Record<string, Box> = {};
    for (const id of [...Object.keys(PT2[size]), ...others]) {
      const b = await page.getByTestId(id).boundingBox();
      if (b) boxes[id] = b;
    }
    console.log(`AC-274 (${size}): ${Object.entries(boxes).map(([id, b]) => `${id} ${Math.round(b.width)}×${Math.round(b.height)}@${Math.round(b.x)},${Math.round(b.y)}`).join(' · ')}`);
    for (const [id, [x, y]] of Object.entries(PT2[size])) {
      const b = boxes[id];
      expect(b, id).toBeTruthy();
      // PT-2: en su sitio, de 52 × 52 (± 1 px)
      expect(Math.abs(b.x - x), `${id} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(b.y - y), `${id} y`).toBeLessThanOrEqual(1);
      expect(Math.abs(b.width - 52)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.height - 52)).toBeLessThanOrEqual(1);
      if (size === '844x390') expect(b.x + b.width <= 264 || b.x >= 580, `${id} fuera del centro libre`).toBe(true);
      // AC-274 (a): a ≥ 8 px de cualquier otra caja del HUD y sin solapes
      for (const [other, o] of Object.entries(boxes)) {
        if (other === id) continue;
        const gapX = Math.max(o.x - (b.x + b.width), b.x - (o.x + o.width));
        const gapY = Math.max(o.y - (b.y + b.height), b.y - (o.y + o.height));
        expect(Math.max(gapX, gapY), `${id} a ${other}`).toBeGreaterThanOrEqual(8 - 0.5);
      }
    }
  }

  test('AC-274 (a) y PT-2: los 3 botones en 390×844 y en 844×390', async ({ page }) => {
    await enter(page, server);
    await checkBoxes(page, '390x844');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    await checkBoxes(page, '844x390');
  });

  test('AC-274 (b) a (d) y AC-276: cada toque, 1 intención; Munición pasa a la siguiente; no navega ni selecciona', async ({ page }) => {
    const net = trackSocket(page);
    await enter(page, server);
    net.reset();
    await page.getByTestId('m-wind').tap();
    const wind = page.getByTestId('m-wind');
    await expect(wind).toHaveAttribute('data-power-state', 'active');
    const seconds = Number(await wind.getAttribute('data-power-seconds'));
    expect(seconds).toBeGreaterThanOrEqual(13);
    expect(seconds).toBeLessThanOrEqual(15);
    await expect(wind).toHaveAttribute('data-stock', '2');
    const ammo = page.getByTestId('m-ammo');
    for (const label of ['Munición: Calibrada, 13', 'Munición: Ligera, 20', 'Munición: Rasa']) {
      await ammo.tap();
      await expect(ammo).toHaveAttribute('aria-label', label);
    }
    await page.waitForTimeout(400);
    expect(pwIntents(net)).toEqual([
      { name: 'usePower', data: { power: 'wind' } },
      { name: 'selectAmmo', data: { ammo: 'calibrated' } },
      { name: 'selectAmmo', data: { ammo: 'light' } },
      { name: 'selectAmmo', data: { ammo: 'normal' } }
    ]);
    // (d): ni moveTo ni objetivo
    expect(intentNames(net).filter((n) => !PW_INTENTS.has(n))).toEqual([]);
    expect(await page.evaluate(() => (window.__SEA_BATTLE__!.hud() as { selectedId: string | null }).selectedId)).toBeNull();
  });

  // AC-275 en móvil (O-227): el bucle de la 1.3 con los botones táctiles (navegar, Objetivo, Atacar, Reparar y Puerto) envía 0
  // usePower y 0 selectAmmo
  test('AC-275 @mobile: el bucle sin pertrechos envía 0 usePower y 0 selectAmmo', async ({ page }) => {
    test.setTimeout(120_000);
    const net = trackSocket(page);
    await enter(page, server);
    const self = (await me(page))!;
    await page.touchscreen.tap(self.screen!.sx - 120, self.screen!.sy); // navegar
    await page.waitForTimeout(300);
    await sailToPost(page, { x: PERTRECHOS.post.x + 20, z: PERTRECHOS.post.z });
    await page.getByTestId('m-target').tap(); // seleccionar
    await expect(page.getByTestId('target-frame')).toBeVisible();
    await page.getByTestId('m-attack').tap(); // atacar
    await page.waitForTimeout(500);
    await page.getByTestId('m-repair').tap({ force: true }); // reparar (con el casco intacto, el aviso)
    await page.getByTestId('m-port').tap({ force: true }); // puerto (fuera de la zona: el aviso)
    await page.waitForTimeout(500);
    const names = [...new Set(intentNames(net))];
    console.log(`AC-275 (móvil): intenciones ${names.join(', ')}`);
    expect(names).toEqual(expect.arrayContaining(['moveTo', 'attack']));
    expect(pwIntents(net)).toEqual([]);
  });
});

// AC-262 (D142, PT-9): la pestaña Pertrechos en los 3 tamaños, con las cifras del barco activo frente a las constantes (pwCards,
// la misma función que pinta la tienda, con los niveles y el oro que da el servidor), con 2 barcos distintos: la Fragata con
// todo a N3 ("pertrechos") y la Balandra a nivel 1 (el servidor "shipyard" del harness)
async function checkShopTab(page: Page, label: string): Promise<void> {
  await page.keyboard.press('p').catch(() => {});
  if (!(await page.getByTestId('shop').isVisible())) await page.getByTestId(label.startsWith('1440') ? 'btn-port' : 'm-port').click();
  await expect(page.getByTestId('shop')).toBeVisible();
  await page.getByTestId('tab-pertrechos').click();
  await expect(page.getByTestId('pw-tab')).toBeVisible();
  const player = (await page.evaluate(() => window.__SEA_BATTLE__!.player())) as PlayerView;
  const want = pwCards(player);
  for (const c of want) {
    const effect = c.effects.map((e) => `${e.label} ${e.from} → ${e.to}`).join(' · ');
    await expect(page.getByTestId(`pw-effect-${c.id}`)).toHaveText(effect);
    await expect(page.getByTestId(`pw-stock-${c.id}`)).toHaveText(`${c.have.toLocaleString('es-ES')} / ${c.max.toLocaleString('es-ES')} ${c.unit}`);
    // O-225: la duración y el enfriamiento salen de las constantes, no de una copia del texto
    await expect(page.getByTestId(`pw-use-${c.id}`)).toHaveText(c.power ? `Dura ${POWER_DURATION} s · otra vez a los ${POWER_COOLDOWN} s` : '1 carga por andanada, acierte o no');
    if (c.full) await expect(page.getByTestId(`pw-full-${c.id}`)).toHaveText('Lleno');
    else {
      const card = page.getByTestId(`pw-card-${c.id}`);
      await expect(card.locator('.card__price')).toHaveText(String(c.price));
      await expect(card.locator('.pw-lot')).toHaveText(`· ${c.lotText}`);
      if (c.missing > 0) {
        await expect(card.locator('.card__why')).toHaveText(`Te faltan ${c.missing}`);
        await expect(page.getByTestId(`buy-${c.id}`)).toBeDisabled();
      }
    }
  }
  await expect(page.locator('.pw-intro')).toContainText('Opcionales:');
  await checkPwHints(page, label);
  // Ningún texto recortado y, en escritorio, el panel dentro de 880 × 672 (D85)
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="pw-tab"] .card__stats, [data-testid="pw-tab"] .card__title, [data-testid="pw-tab"] .card__foot, .pw-intro, .pw-section')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.textContent)
  );
  expect(clipped, `${label}: textos recortados`).toEqual([]);
  const panel = (await page.locator('.shop').boundingBox())!;
  console.log(`AC-262 (${label}, ${player.activeShip}): panel ${Math.round(panel.width)} × ${Math.round(panel.height)} · ${want.map((c) => `${c.id} ${c.effects.map((e) => `${e.from}→${e.to}`).join('/')}`).join(' · ')}`);
  if (label.startsWith('1440')) {
    expect(panel.width).toBeLessThanOrEqual(880);
    expect(panel.height).toBeLessThanOrEqual(672);
  }
}

// PT-14 (D148, O-332): el rótulo de las 2 secciones. En escritorio, las teclas; con el HUD táctil (la media query de los 3
// botones, que en 390×844 y 844×390 siempre se cumple), los botones que hay en pantalla, sin ninguna tecla. Los literales van
// copiados de la tabla de D148 a propósito: el test lee lo que ve el jugador, no la constante que pinta la tienda
const PW_HINTS = {
  keys: ['· se activan con 1 y 2', '· se carga con 3 y 4; la bala rasa es infinita'],
  touch: ['· se activan con los botones Viento y Pólvora', '· se carga con el botón de la munición: cada toque cambia de bala. La bala rasa es infinita']
} as const;
// Topes del alto de .pw-section: [Poderes, Munición especial]. Munición especial ocupa 2 líneas en 390×844 y 1 en los otros 2
// tamaños; Poderes, 1 en los 3. Cada línea mide 21 px y no 20: el <small> de 13 px, alineado por la línea base dentro del
// bloque de 15/20, estira 1 px la caja de la línea (con el texto de la 1.4.0 también: 21 y 42 en 390×844). PT-14 dice ≤ 41
// («2 líneas de 20»); se asierta lo que pide, el número de líneas: ≤ 42 (2 × 21), y 3 líneas darían 63
const PW_SECTION_MAX: Record<string, [number, number]> = { '1440×900': [21, 21], '390×844': [21, 42], '844×390': [21, 21] };

// Con expect.soft, para que un fallo de un tamaño no esconda el del otro (el control de la 1.4.0 cae en los 2 táctiles)
async function checkPwHints(page: Page, label: string): Promise<void> {
  const touch = !label.startsWith('1440');
  const seen = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="pw-tab"] .pw-section')].map((s) => ({
      text: s.querySelector<HTMLElement>('small')!.innerText.replace(/\s+/g, ' ').trim(),
      bold: [...s.querySelectorAll<HTMLElement>('small b')].filter((b) => b.getClientRects().length > 0).map((b) => b.innerText),
      height: s.getBoundingClientRect().height
    }))
  );
  console.log(`PT-14 (${label}): ${seen.map((s) => `«${s.text}» ${s.height.toFixed(1)} px`).join(' · ')}`);
  expect(seen, `${label}: las 2 secciones`).toHaveLength(2);
  expect.soft(seen.map((s) => s.text), `${label}: rótulos de las secciones`).toEqual([...PW_HINTS[touch ? 'touch' : 'keys']]);
  if (touch) {
    for (const s of seen) expect.soft(s.text, `${label}: ninguna tecla en táctil`).not.toMatch(/\b[1-4]\b/);
    expect.soft(seen[0].bold, `${label}: los 2 <b> de Poderes`).toEqual([PW_SHORT.wind, PW_SHORT.powder]);
  } else expect.soft(seen.flatMap((s) => s.bold), `${label}: sin <b> visibles en escritorio`).toEqual([]);
  const [powers, ammo] = PW_SECTION_MAX[label];
  expect.soft(seen[0].height, `${label}: alto de Poderes`).toBeLessThanOrEqual(powers);
  expect.soft(seen[1].height, `${label}: alto de Munición especial`).toBeLessThanOrEqual(ammo);
}

test.describe('AC-262: la pestaña Pertrechos', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  test('1440×900: la Fragata y la Balandra; comprar sube las cargas sin cerrar la tienda', async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, server);
    await checkShopTab(page, '1440×900');
    await page.getByTestId('buy-wind').click();
    await expect(page.getByTestId('pw-stock-wind')).toHaveText('4 / 5 cargas');
    await expect(page.getByTestId('shop-gold')).toContainText('150');
    await expect(page.getByTestId('shop')).toBeVisible();
    await expect(page.getByTestId('pw-card-calibrated').locator('.card__why')).toHaveText('Te faltan 150');
    // El tope (O-227): con 5 de 5, el sello «Lleno» y sin botón de comprar; checkShopTab lo mira con c.full
    await page.getByTestId('buy-wind').click();
    await expect(page.getByTestId('pw-stock-wind')).toHaveText('5 / 5 cargas');
    await expect(page.getByTestId('pw-full-wind')).toHaveText('Lleno');
    await expect(page.getByTestId('buy-wind')).toHaveCount(0);
    await expect(page.getByTestId('shop-gold')).toHaveText(/^\s*50$/);
    await checkShopTab(page, '1440×900');
    // PT-12 y PT-13: una compra que pasaría del tope (carrera forzada) da el texto de D146 en la línea de la tienda, sin recortar
    await forceBuy(page, 'power:wind');
    await checkShopNoticeFits(page, stockFullText('wind'), '1440×900');
    // El otro barco: la Balandra a nivel 1 del servidor "shipyard"
    await page.keyboard.press('Escape');
    await page.addInitScript(() => localStorage.setItem('sea-battle-guest-id', `pw${Math.random().toString(36).slice(2, 10)}`));
    await enterGame(page, `http://localhost:${PORTS.empty}`);
    await closePwWelcome(page);
    await checkShopTab(page, '1440×900');
  });

  test('390×844 y 844×390 @mobile', async ({ page }) => {
    test.setTimeout(120_000);
    await enter(page, server);
    await checkShopTab(page, '390×844');
    // Hasta el tope y una compra de más (carrera forzada): PT-13, la línea de la tienda no recorta el texto de D146
    for (const n of [4, 5]) {
      await page.getByTestId('buy-wind').tap();
      await expect(page.getByTestId('pw-stock-wind')).toHaveText(`${n} / 5 cargas`);
    }
    await forceBuy(page, 'power:wind');
    await checkShopNoticeFits(page, stockFullText('wind'), '390×844');
    await page.getByTestId('shop').locator('.shop__close').tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    await checkShopTab(page, '844×390'); // con el Viento en el tope: el sello «Lleno»
    await forceBuy(page, 'power:wind');
    await checkShopNoticeFits(page, stockFullText('wind'), '844×390');
  });
});

// AC-261 (f) y PT-10 (D143): la bienvenida sin modal. El invitado lleva los pertrechos de bienvenida en cada entrada; sale
// cuando no queda ninguna pista, nunca con una a la vez, en las cajas de D143 (± 4 px de alto) con la flecha hacia las
// ranuras nuevas (que llevan el anillo de oro), y se va con ✕, el primer usePower o selectAmmo, al abrir el puerto o a los
// 20 s (± 0,5 s). Un MutationObserver apunta cuándo entra y sale el panel y si coincide con la pista
test.describe('AC-261 (f): la bienvenida a los pertrechos', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  // O-301 (QA-105): shownAt es el primer frame tras montarse el panel (el rAF que sigue al montaje), que es donde el juego
  // empieza los 20 s desde O-258 (Hud.tsx, PwWelcome → startPwWelcomeTimer), como el test retenido de abajo. Fecharlo al
  // montarse sumaba a los 20 s lo que tardara ese frame (636 ms de más en la CI del #137). Se fecha con la hora a la que corre
  // el callback, que es cuando el juego arma su setTimeout de 20 s, y no con la marca del frame (frameAt): en un frame lento,
  // lo que corre antes en ese frame (el render de la escena) separa las 2 horas. Contando desde la marca, el control con
  // E2E_MIN_FRAME_MS=1000 dio 20,42 s en la CI, a 80 ms del tope (run 46524795904). mountedAt y frameAt quedan para el log
  type Watch = { mountedAt: number; frameAt: number; shownAt: number; hiddenAt: number; together: boolean };
  const watchWelcome = (page: Page) =>
    page.addInitScript(() => {
      const w = { mountedAt: 0, frameAt: 0, shownAt: 0, hiddenAt: 0, together: false };
      (window as unknown as { __pwWelcome: typeof w }).__pwWelcome = w;
      const check = () => {
        const panel = document.querySelector('[data-testid="pw-welcome"]');
        if (panel && !w.mountedAt) {
          w.mountedAt = performance.now();
          requestAnimationFrame((t) => Object.assign(w, { frameAt: t, shownAt: performance.now() }));
        }
        if (!panel && w.shownAt > 0 && !w.hiddenAt) w.hiddenAt = performance.now();
        if (panel && document.querySelector('[data-testid="hint"]')) w.together = true;
      };
      new MutationObserver(check).observe(document, { childList: true, subtree: true });
    });
  const watched = (page: Page) => page.evaluate(() => (window as unknown as { __pwWelcome: Watch }).__pwWelcome);

  // La caja del panel y el centro de su flecha (::after, left = --arrow, margin-left −6 y 12 de ancho)
  const welcomeBox = (page: Page) =>
    page.getByTestId('pw-welcome').evaluate((el) => {
      const r = el.getBoundingClientRect();
      const after = getComputedStyle(el, '::after');
      const close = el.querySelector('.pw-welcome__close')!.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, arrow: r.left + parseFloat(after.left), close: { w: close.width, h: close.height } };
    });
  // Las que se ven: en táctil, las ranuras de la barra están montadas pero ocultas (en escritorio, los botones táctiles no se
  // montan desde O-333)
  const newRings = (page: Page) => page.locator('.is-new:visible').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid).sort());

  async function checkBox(page: Page, label: string, want: { left: number; right: number; top: number; bottom: number; arrow: number }) {
    const b = await welcomeBox(page);
    console.log(`AC-261 (f) ${label}: ${Math.round(b.left)}..${Math.round(b.right)} × ${Math.round(b.top)}..${Math.round(b.bottom)}, flecha en x ${Math.round(b.arrow)}, ✕ ${b.close.w}×${b.close.h}`);
    expect(Math.abs(b.left - want.left), 'izquierda').toBeLessThanOrEqual(1);
    expect(Math.abs(b.right - want.right), 'derecha').toBeLessThanOrEqual(1);
    expect(Math.abs(b.bottom - want.bottom), 'abajo').toBeLessThanOrEqual(1);
    expect(Math.abs(b.top - want.top), 'arriba (depende del texto)').toBeLessThanOrEqual(4);
    expect(Math.abs(b.arrow - want.arrow), 'flecha').toBeLessThanOrEqual(1);
    return b;
  }

  test('1440×900: sale sin pistas, en su caja con las 4 ranuras marcadas, y se va con ✕, con la tecla 1, al abrir el puerto y a los 20 s', async ({ page }) => {
    test.setTimeout(180_000);
    const net = trackSocket(page);
    // El control de O-301: con E2E_MIN_FRAME_MS, el primer frame tras montarse el panel se retrasa. slowFrames cuenta desde el
    // frame anterior y no desde el montaje, así que el retraso es menor que el freno (0,90-0,99 s a 1000 ms, QA-115) y puede ser
    // 0: se corre a 1500 y se mira en el log el retraso de cada pasada. Va antes que watchWelcome, para que la medida use los
    // mismos frames que la página
    if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS);
    await watchWelcome(page);
    await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3'));
    // Cada carga, un invitado nuevo: el servidor da los de bienvenida al que no está en memoria (una recarga dentro del margen
    // de salida reencuentra al mismo jugador y conserva lo que tenía, server/game-server.ts)
    await page.addInitScript(() => localStorage.setItem('sea-battle-guest-id', `pw${Math.random().toString(36).slice(2, 10)}`));
    await enterGame(page, server.url);
    const welcome = page.getByTestId('pw-welcome');
    await expect(welcome).toBeVisible();
    await expect(welcome).toHaveAttribute('data-hud-block', '');
    await expect(welcome).toHaveAttribute('role', 'status');
    await expect(welcome.locator('.pw-welcome__title')).toHaveText('Pertrechos nuevos');
    await expect(welcome.locator('.pw-welcome__text--wide')).toHaveText('Te regalamos 1 carga de cada poder y 20 andanadas de cada munición especial. Hay más en el puerto.');
    await expect(welcome.locator('.pw-welcome__text--touch')).toBeHidden();
    await expect(welcome.locator('.pw-welcome__key kbd')).toHaveText(['1', '2', '3', '4']);
    await checkBox(page, '1440×900', { left: 662, right: 1022, top: 686, bottom: 796, arrow: 885 });
    expect(await newRings(page)).toEqual(['btn-calibrated', 'btn-light', 'btn-powder', 'btn-wind']);
    // ✕
    await welcome.getByRole('button', { name: 'Cerrar' }).click();
    await expect(welcome).toBeHidden();
    expect(await newRings(page)).toEqual([]);

    // Otra entrada (otro invitado): vuelve a salir; el primer usePower la cierra
    await page.reload();
    await expect(welcome).toBeVisible();
    net.reset();
    await page.keyboard.press('1');
    await expect(welcome).toBeHidden();
    await expect.poll(() => pwIntents(net).map((i) => i.name)).toEqual(['usePower']);

    // Al abrir el puerto (el jugador entra en el puesto)
    await page.reload();
    await expect(welcome).toBeVisible();
    await page.getByTestId('btn-port').click();
    await expect(page.getByTestId('shop')).toBeVisible();
    await expect(welcome).toBeHidden();
    await page.keyboard.press('Escape');

    // A los 20 s (± 0,5 s) sin tocar nada
    await page.reload();
    await expect(welcome).toBeVisible();
    await expect(welcome).toBeHidden({ timeout: 25_000 });
    const w = await watched(page);
    const lasted = w.hiddenAt - w.shownAt;
    console.log(`AC-261 (f): primer frame a ${(w.frameAt - w.mountedAt).toFixed(0)} ms de montarse y su callback ${(w.shownAt - w.frameAt).toFixed(0)} ms después (E2E_MIN_FRAME_MS ${MIN_FRAME_MS}); a los ${(lasted / 1000).toFixed(2)} s del callback se fue sola (${((w.hiddenAt - w.frameAt) / 1000).toFixed(2)} s desde la marca del frame, ${((w.hiddenAt - w.mountedAt) / 1000).toFixed(2)} s desde el montaje)`);
    expect(w.shownAt).toBeGreaterThan(0);
    expect(Math.abs(lasted - 20_000)).toBeLessThanOrEqual(500);
    expect(w.together).toBe(false);
  });

  // Decisión de producto del 2026-11-29 (BACKLOG, AC-261 f, punto 7): los 20 s cuentan desde el primer frame en que la
  // bienvenida se ve, no desde el Welcome. La entrada se retiene 22 s con glbBeforeEntry: el GLB de la Balandra (el barco del
  // invitado sin escenario, y el que la portada prevé para un invitado nuevo) tarda 22 s y falla, con el tope de la entrada a
  // 40 s. La bienvenida no está en el DOM mientras la portada tapa el juego, sale al quitarse y se va sola a los 20 s ± 0,5
  // contados desde su primer frame visible (el rAF que sigue a montarse)
  test('con la entrada retenida 22 s, sale al quitarse la portada y se va a los 20 s desde que se ve', async ({ page }) => {
    test.setTimeout(150_000);
    const HOLD_MS = 22_000;
    const sloop = await startOwnServer({ SEA_BATTLE_NPCS: '0' });
    try {
      // O-258: con E2E_MIN_FRAME_MS, el primer frame tras montarse el panel se retrasa, menos que el freno (como en el control de
      // O-301, arriba). Va antes que el resto de scripts de inicio, para que la medida use los mismos frames que la página
      if (MIN_FRAME_MS > 0) await slowFrames(page, MIN_FRAME_MS);
      await page.route('**/hold-entry.glb', async (route) => {
        await new Promise((r) => setTimeout(r, HOLD_MS));
        await route.abort();
      });
      await glbBeforeEntry(page, '/hold-entry.glb', 40_000);
      await page.addInitScript(() => {
        const w = { mountedAt: 0, shownAt: 0, hiddenAt: 0, coverGoneAt: 0, underCover: false };
        (window as unknown as { __hold: typeof w }).__hold = w;
        const check = () => {
          const panel = document.querySelector('[data-testid="pw-welcome"]');
          const covered = [...document.querySelectorAll<HTMLElement>('[data-testid="loading"]')].some((c) => !c.hidden);
          if (!covered && !w.coverGoneAt && document.querySelector('.game-root [data-testid="loading"]')) w.coverGoneAt = performance.now();
          if (panel && covered) w.underCover = true;
          if (panel && !w.shownAt) {
            w.mountedAt = performance.now();
            w.shownAt = -1;
            requestAnimationFrame((t) => (w.shownAt = t));
          }
          if (!panel && w.shownAt > 0 && !w.hiddenAt) w.hiddenAt = performance.now();
        };
        new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
      });
      await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3'));
      await enterGame(page, sloop.url);
      const welcome = page.getByTestId('pw-welcome');
      await expect(welcome).toBeVisible();
      await expect(welcome).toBeHidden({ timeout: 30_000 });
      const w = await page.evaluate(() => (window as unknown as { __hold: { mountedAt: number; shownAt: number; hiddenAt: number; coverGoneAt: number; underCover: boolean } }).__hold);
      const lasted = w.hiddenAt - w.shownAt;
      console.log(`AC-261 (f) con la entrada retenida: portada fuera a los ${(w.coverGoneAt / 1000).toFixed(2)} s · bienvenida visible ${((w.shownAt - w.coverGoneAt) / 1000).toFixed(2)} s después (primer frame a ${(w.shownAt - w.mountedAt).toFixed(0)} ms de montarse; E2E_MIN_FRAME_MS ${MIN_FRAME_MS}) · se fue a los ${(lasted / 1000).toFixed(2)} s · bajo la portada ${w.underCover}`);
      expect(w.coverGoneAt).toBeGreaterThanOrEqual(20_000); // la portada tapó el juego ≥ 20 s
      expect(w.underCover).toBe(false);
      expect(w.shownAt).toBeGreaterThanOrEqual(w.coverGoneAt);
      expect(Math.abs(lasted - 20_000)).toBeLessThanOrEqual(500);
    } finally {
      await sloop.kill();
    }
  });

  test('con una pista pendiente espera; sale al completarla y nunca a la vez que ella', async ({ page }) => {
    test.setTimeout(120_000);
    await watchWelcome(page);
    await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '2')); // queda la de atacar
    await enterGame(page, server.url);
    await expect(page.getByTestId('hint')).toBeVisible();
    await page.waitForTimeout(2000);
    await expect(page.getByTestId('pw-welcome')).toHaveCount(0);
    const merchant = await merchantOf(page);
    await page.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
    await page.keyboard.press('Space'); // atacar completa la última pista
    await expect(page.getByTestId('hint')).toHaveCount(0);
    await expect(page.getByTestId('pw-welcome')).toBeVisible();
    expect((await watched(page)).together).toBe(false);
  });

  test('390×844 y 844×390 @mobile: en sus cajas, con el texto corto, los 3 botones marcados y ✕ de 48 × 48', async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3'));
    await enterGame(page, server.url);
    const welcome = page.getByTestId('pw-welcome');
    await expect(welcome).toBeVisible();
    await expect(welcome.locator('.pw-welcome__text--touch')).toHaveText('1 carga de cada poder y 20 andanadas de cada munición, de regalo. Hay más en el puerto.');
    await expect(welcome.locator('.pw-welcome__text--wide')).toBeHidden();
    await expect(welcome.locator('.pw-welcome__keys')).toBeHidden();
    let b = await checkBox(page, '390×844', { left: 16, right: 314, top: 590, bottom: 692, arrow: 166 });
    expect([b.close.w, b.close.h]).toEqual([48, 48]);
    expect(await newRings(page)).toEqual(['m-ammo', 'm-powder', 'm-wind']);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    b = await checkBox(page, '844×390', { left: 12, right: 264, top: 156, bottom: 258, arrow: 162 });
    expect([b.close.w, b.close.h]).toEqual([48, 48]);
    await welcome.getByRole('button', { name: 'Cerrar' }).tap();
    await expect(welcome).toBeHidden();
  });
});

// VFX-30 y AC-278 (O-227, con la adenda de producto a QA-90): un tercero ve la andanada especial con su tipo. 2 contextos: A
// dispara al mercante (un NPC) y B, a ≤ 300 m y sin ser el blanco, apunta cada `volley` de A y las balas que su runtime pone en
// vuelo en ese instante (flightKinds, después del VfxDirector, que se suscribió antes). Lo que vería el blanco ya lo cubre el
// Jest de AC-278 (`am` y `pf` para todos los clientes). B ve el mismo tipo que A con la calibrada, la ligera y la Pólvora; A
// dibuja la estela especial en todas las balas y B, solo en las centrales (VFX-SPEC §17.5). La medida en píxeles de VFX-30
// (L*, manchas, h_ab) es de QA con la máscara del spec
test.describe('VFX-30: un tercero ve las andanadas especiales', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  type Seen = { am: string; pf: boolean; cannons: number; flights: { am: string; pf: boolean; special: boolean }[] };

  async function player(browser: Browser): Promise<Page> {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.addInitScript(() => localStorage.setItem('sea-battle-guest-id', `vfx${Math.random().toString(36).slice(2, 10)}`));
    await enter(page, server);
    return page;
  }

  test('el tirador y un tercero a ≤ 300 m ven la calibrada, la ligera y la Pólvora de una andanada a un NPC', async ({ browser }) => {
    test.setTimeout(240_000);
    const [a, b] = [await player(browser), await player(browser)];
    try {
      // A a 70 m del mercante (dentro de los 80 m de la calibrada y de la rasa); B a 40 m de A y a 110 m del mercante
      const atA = { x: PERTRECHOS.merchant.x + 70, z: PERTRECHOS.merchant.z };
      const atB = { x: PERTRECHOS.post.x + 20, z: PERTRECHOS.post.z };
      await sailTo(a, atA.x, atA.z);
      await sailTo(b, atB.x, atB.z);
      await sailToPost(a, atA);
      await sailToPost(b, atB);
      const idA = (await me(a))!.id;
      const merchant = await merchantOf(a);
      const posB = (await me(b))!;
      expect(Math.hypot(posB.x - merchant.x, posB.z - merchant.z)).toBeLessThanOrEqual(300);
      for (const p of [a, b])
        await p.evaluate((shooter) => {
          const w = window as unknown as { __vfx30: unknown[] };
          w.__vfx30 = [];
          const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
            client: { onEvent(l: (e: { type: string; shipId: string; am?: string; pf?: boolean; cannons: number }) => void): () => void };
            flightKinds(id: string): { am: string; pf: boolean; special: boolean }[];
          };
          rt.client.onEvent((e) => {
            if (e.type === 'volley' && e.shipId === shooter) w.__vfx30.push({ am: e.am ?? '', pf: e.pf === true, cannons: e.cannons, flights: rt.flightKinds(shooter) });
          });
        }, idA);
      const seen = (p: Page) => p.evaluate(() => (window as unknown as { __vfx30: Seen[] }).__vfx30);
      await a.evaluate((id) => window.__SEA_BATTLE__!.select(id), merchant.id);
      const kinds = [
        { name: 'calibrada', keys: ['3'], am: 'c', pf: false },
        { name: 'ligera', keys: ['4'], am: 'l', pf: false },
        { name: 'Pólvora', keys: ['4', '2'], am: '', pf: true }
      ];
      let attacking = false;
      for (const k of kinds) {
        for (const key of k.keys) await a.keyboard.press(key);
        if (!attacking) {
          await a.keyboard.press('Space');
          attacking = true;
        }
        const views: Record<string, Seen> = {};
        for (const [role, p] of [['tirador', a], ['tercero', b]] as const) {
          const v = await waitFor(() => seen(p), (list) => list.some((x) => x.am === k.am && x.pf === k.pf), 30_000, 100);
          views[role] = v.filter((x) => x.am === k.am && x.pf === k.pf)[0];
        }
        console.log(`VFX-30 ${k.name}: ${Object.entries(views).map(([role, v]) => `${role} ${v.flights.length}/${v.cannons} balas, ${v.flights.filter((f) => f.special).length} con estela`).join(' · ')}`);
        for (const [role, v] of Object.entries(views)) {
          expect(v.flights.length, role).toBe(v.cannons);
          expect(v.flights.every((f) => f.am === k.am && f.pf === k.pf), `${role}: el mismo tipo en todas las balas`).toBe(true);
          const special = v.flights.filter((f) => f.special).length;
          if (role === 'tercero') {
            expect(special, role).toBeGreaterThan(0);
            expect(special, role).toBeLessThan(v.cannons);
          } else expect(special, role).toBe(v.cannons);
        }
      }
    } finally {
      for (const p of [a, b]) await p.context().close();
    }
  });
});
