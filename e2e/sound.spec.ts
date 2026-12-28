// Sonido (E22, GDD §18): AC-298, AC-299 (c), AC-301, AC-302 y AC-303, con el Web Audio de verdad y la política de reproducción
// de serie del navegador. El control de Opciones (AC-300) va en sound-options.spec.ts. Lo que suena se lee de 2 sitios: el registro del motor
// (window.__SEA_BATTLE__.sound().stats()) y la señal que llega a la salida, con un analizador puesto justo antes de ella
import { chromium, expect, Page, test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { chrome, PORTS } from '../playwright.config';
import { EDGE_ATTACK } from '../server/scenarios';
import { fleetCombat } from '../src/client/sound/__tests__/fleet';
import { SOUND_KINDS, SoundKind } from '../src/client/sound/cues';
import type { MixCue } from '../src/client/sound/graph';
import { planVoices } from '../src/client/sound/mix';
import { SAMPLE_RATE, synthesize } from '../src/client/sound/synth';
import { createRng } from '../src/game/vec';
import { NOT_VERIFIED_MS } from './cadence';
import { cadence, msAsserted, msBound } from './frame-rule';
import { clickWater, closePwWelcome, commits, enterGame, entryOf, installCommitCounter, me, slowFrames, trackSocket, waitFor } from './helpers';
import { intentNames, sailTo } from './net';
import { startOwnServer } from './own-server';
import { clock, earCaughtUp, heard, installEar, peakIn, SILENCE, stats, watchConsole } from './sound-page';

// Sin traza: la de Playwright evalúa en la página como si fuera un gesto del jugador, y con eso el navegador ya deja sonar
// (navigator.userActivation.hasBeenActive es true sin haber tocado nada). Ver untouched()
test.use({ trace: 'off' });

const EMPTY = `http://localhost:${PORTS.empty}`;
const SETTLED = 0.5; // s: el limitador, ya en su sitio
const MIN_FRAMES = 6; // con menos, no se sabe a cuántos fps va: O-371 mira los frames

// Un cobro propio que llega por el socket, como si lo mandara el servidor: un suceso cuando el test lo necesita
const PAY_ME = () => {
  const { client } = window.__SEA_BATTLE__!.runtime();
  const ship = client.getShip(client.myShipId)!;
  const frame = { t: client.serverTime(), e: [{ type: 'loot', playerId: client.player!.id, gold: 1, pos: { x: ship.x, z: ship.z }, source: 'wreck' }] };
  client.socket.listeners('frame').forEach((l: (f: unknown) => void) => l(frame));
  return performance.now();
};
const payMe = (page: Page) => page.evaluate(PAY_ME);
// Un cobro nuevo suena, y se oye. Se espera a cada cosa, sin plazos fijos: en la CI un frame puede tardar 800 ms. Si el frame que
// lo reparte llega más de 0,5 s tarde, el motor lo descarta (AC-302) y se cobra otra vez, pero solo si de verdad llegó tarde
// Devuelve cuántas veces llegó tarde
async function nextCoinSounds(page: Page): Promise<number> {
  const from = await earCaughtUp(page);
  let outcome = '';
  let late = 0;
  for (let i = 0; i < 5 && outcome !== 'played'; i++) {
    const paidAt = await payMe(page);
    const coin = (await waitFor(async () => (await stats(page)).log.find((r) => r.kind === 'coin' && r.at >= paidAt), (r) => !!r, 5000, 20))!;
    outcome = coin.outcome;
    if (outcome === 'late') {
      late++;
      expect(coin.at - paidAt, 'descartado por tarde sin haber llegado tarde').toBeGreaterThan(500);
    } else expect(outcome).toBe('played');
  }
  expect(outcome).toBe('played');
  await expect.poll(async () => peakIn(await heard(page), from, Infinity), { timeout: 3000 }).toBeGreaterThan(0.05);
  return late;
}

// El agua donde estos tests hacen clic, a (260, 120) px del barco. El barco del test anterior sigue 10 s en el mundo
// (DISCONNECT_GRACE), y si salió del mismo amarre está justo ahí: el clic lo seleccionaría en vez de navegar
const WATER = { dx: 260, dy: 120 };
const WATER_FREE = () => {
  const { screen } = window.__SEA_BATTLE__!.me() as { screen: { sx: number; sy: number } };
  return window.__SEA_BATTLE__!.runtime().pick(screen.sx + 260, screen.sy + 120, false) === null;
};
async function sailAway(page: Page): Promise<void> {
  await waitFor(() => page.evaluate(WATER_FREE), (free) => free, 15_000, 100);
  await clickWater(page, WATER.dx, WATER.dy);
}

// Leer la página sin tocarla. page.evaluate y waitForFunction de Playwright cuentan como un gesto del jugador (userGesture: true
// en playwright-core/lib/server/chromium/crExecutionContext.js:77): con ellos, el navegador ya dejaría sonar y la prueba del
// primer gesto no probaría nada
async function untouched(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return async <T>(f: () => T | Promise<T>): Promise<T> => {
    const r = await cdp.send('Runtime.evaluate', { expression: `(${f.toString()})()`, returnByValue: true, awaitPromise: true, userGesture: false });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  };
}

// Una andanada propia que llega por el socket: su cañonazo suena en el frame de su fogonazo. Deja la hora de los 2 en
// window.__shots, con la de cada frame (WATCH_SHOTS). drawnIn y t: la marca de tiempo del frame, la misma para todo lo que pasa en él
type Shots = { asked: number[]; drawn: number[]; drawnIn: number[]; frames: { t: number; p: number }[]; gestureAt?: number; mark?: { at: number; context: string } };
const WATCH_SHOTS = () => {
  const w = window as unknown as { __shots: Shots; __shoot: () => void };
  const shots: Shots = (w.__shots = { asked: [], drawn: [], drawnIn: [], frames: [] });
  const rt = window.__SEA_BATTLE__!.runtime();
  const { client } = rt;
  const muzzle = rt.effects.muzzle.bind(rt.effects) as (...a: unknown[]) => void;
  (rt.effects as unknown as { muzzle: typeof muzzle }).muzzle = (...a) => {
    if (shots.drawn.length < shots.asked.length) {
      shots.drawn.push(performance.now());
      shots.drawnIn.push(document.timeline.currentTime as number);
    }
    muzzle(...a);
  };
  const tick = (t: number) => {
    shots.frames.push({ t, p: performance.now() });
    if (shots.gestureAt !== undefined && !shots.mark && rt.clickMarker) shots.mark = { at: performance.now(), context: rt.sound!.stats().context };
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  w.__shoot = () => {
    const ship = client.getShip(client.myShipId)!;
    const from = { x: ship.x, z: ship.z };
    const volley = { type: 'volley', shipId: ship.id, targetId: ship.id, from, to: { x: from.x + 50, z: from.z }, duration: 5, hits: 4, cannons: 4 };
    shots.asked.push(performance.now());
    client.socket.listeners('frame').forEach((l: (f: unknown) => void) => l({ t: client.serverTime() - 0.05, e: [volley] }));
  };
};
const SHOTS = () => {
  const s = window.__SEA_BATTLE__!.sound()!.stats();
  const { context, wakeMs } = s;
  return { ...(window as unknown as { __shots: Shots }).__shots, context, wakeMs, cannons: s.log.filter((r) => r.kind === 'cannon').map((r) => ({ at: r.at, outcome: r.outcome })) };
};

// La pestaña oculta de verdad: document.hidden, su evento y ningún frame. window.__hide(true) la oculta
const HIDEABLE = () => {
  const w = window as unknown as { __hide: (v: boolean) => void };
  const native = window.requestAnimationFrame.bind(window);
  let hidden = false;
  let waiting: FrameRequestCallback[] = [];
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  window.requestAnimationFrame = (cb) => native((t) => (hidden ? void waiting.push(cb) : cb(t)));
  w.__hide = (v) => {
    hidden = v;
    document.dispatchEvent(new Event('visibilitychange'));
    if (v) return;
    const run = waiting;
    waiting = [];
    for (const cb of run) native(cb);
  };
};

test.describe('Sonido (E22)', () => {
  test('AC-298 y AC-303 (a), (c) y (d): un combate contra un pirata hasta cobrar suena lo que pasa, a su hora y una vez', async ({ page }) => {
    test.setTimeout(180_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'edge-attack' });
    try {
      const downloads: string[] = [];
      page.on('response', (r) => {
        if (r.request().resourceType() === 'media' || /audio/i.test(r.headers()['content-type'] ?? '')) downloads.push(r.url());
      });
      await installEar(page);
      const net = trackSocket(page);
      await enterGame(page, server.url);
      const before = await stats(page);
      expect(before).toMatchObject({ prepared: 5, active: 0 });
      expect(before.bytes).toBeLessThanOrEqual(1.5e6);
      const { firstFrameAt } = await entryOf(page);
      console.log(`AC-303 (c): los 5 listos a los ${before.preparation.at.toFixed(0)} ms de la carga (${before.preparation.ms.toFixed(1)} ms de trabajo); el primer frame, a los ${firstFrameAt.toFixed(0)}`);
      expect(before.preparation.at).toBeLessThan(firstFrameAt);
      // El primer gesto (Shift no hace nada en el juego), el audio en marcha y el contador van antes de zarpar. La protección de
      // entrada dura 15 s: en una máquina lenta, el pirata dispara en cuanto el barco se pone a tiro. Con el contador puesto al
      // llegar, esa andanada no se contaba y su salpicadura sí (run 51904761311). El primer gesto va en los 2 tests siguientes
      await page.keyboard.press('Shift');
      await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
      expect((await stats(page)).log).toEqual([]);
      // Los sucesos recibidos y lo que se dibuja con cada uno, con su frame y su hora
      await page.evaluate(() => {
        const rt = window.__SEA_BATTLE__!.runtime();
        type Mark = { what: string; at: number; frame: number };
        const w = window as unknown as { __events: { type: string; hits?: number; mine?: boolean }[]; __drawn: Mark[] };
        w.__events = [];
        w.__drawn = [];
        const mark = (what: string) => w.__drawn.push({ what, at: performance.now(), frame: rt.vfxClock.frames });
        rt.client.onEvent((e) => {
          w.__events.push({ type: e.type, hits: 'hits' in e ? e.hits : undefined, mine: 'playerId' in e ? e.playerId === rt.client.player?.id : undefined });
          if (e.type === 'sunk') mark('sink');
        });
        const fx = rt.effects as unknown as Record<string, (...a: unknown[]) => unknown>;
        for (const [name, what] of [['muzzle', 'cannon'], ['splash', 'splash']]) {
          const draw = fx[name].bind(rt.effects);
          fx[name] = (...a) => (mark(what), draw(...a));
        }
        const texts = rt.floating as unknown as { spawn: (kind: string, ...a: unknown[]) => unknown };
        const spawn = texts.spawn.bind(texts);
        texts.spawn = (kind, ...a) => {
          if (kind === 'gold') mark('coin');
          else if (['dealt', 'heavy', 'taken', 'others'].includes(kind)) mark('hit');
          return spawn(kind, ...a);
        };
      });
      const t0 = await clock(page);
      const post = { x: EDGE_ATTACK.pirate.x, z: EDGE_ATTACK.pirate.z - EDGE_ATTACK.standoff };
      await sailTo(page, post.x, post.z);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3, 60_000, 200);
      // Como el jugador: Tab lo selecciona y Espacio lo ataca
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      type Ev = { type: string; hits?: number; mine?: boolean };
      const events = () => page.evaluate(() => (window as unknown as { __events: Ev[] }).__events);
      await waitFor(events, (l) => l.some((e) => e.type === 'loot' && !!e.mine), 90_000, 200);
      await sailTo(page, EDGE_ATTACK.pirate.x, EDGE_ATTACK.pirate.z); // y ahora los restos
      await waitFor(events, (l) => l.filter((e) => e.type === 'loot' && e.mine).length === 2, 40_000, 200);
      await page.waitForTimeout(4000);
      const s = await stats(page);
      const got = await events();
      const drawn = await page.evaluate(() => (window as unknown as { __drawn: { what: string; at: number; frame: number }[] }).__drawn);
      const log = s.log.filter((r) => r.at >= t0);
      const count = (k: SoundKind) => log.filter((r) => r.kind === k).length;
      const received = {
        cannon: got.filter((e) => e.type === 'volley').length,
        hit: got.filter((e) => e.type === 'impact' && e.hits! > 0).length,
        splash: got.filter((e) => e.type === 'volley' && e.hits === 0).length,
        sink: got.filter((e) => e.type === 'sunk').length,
        coin: got.filter((e) => e.type === 'loot' && e.mine).length
      };
      const sounds = Object.fromEntries(SOUND_KINDS.map((k) => [k, count(k)]));
      const lags = log.map((r) => {
        const effect = drawn.find((d) => d.what === r.kind && d.frame === r.frame);
        return { kind: r.kind, at: r.at - t0, ms: effect ? r.at - effect.at : null };
      });
      const cost = new Map<number, number>();
      for (const r of log) cost.set(r.frame, (cost.get(r.frame) ?? 0) + r.ms);
      console.log(
        `AC-298: recibido ${JSON.stringify(received)} · suena ${JSON.stringify(sounds)} · sonido − efecto: máx ${Math.max(...lags.map((l) => l.ms ?? Infinity)).toFixed(1)} ms · ` +
          `AC-303: ${s.prepared} preparados, ${s.bytes} B, máx ${s.maxActive} a la vez, ${s.active} activos a los 4 s; el frame que más gasta, ${Math.max(...cost.values()).toFixed(2)} ms`
      );
      // Antes de las aserciones: si cae, el log dice qué sonido llegó tarde
      for (const l of lags) if (l.ms === null || l.ms > 50) console.log(`AC-298, más de 50 ms: ${l.kind} a los ${l.at.toFixed(0)} ms de t0, ${l.ms === null ? 'sin su efecto en el mismo frame' : `${l.ms.toFixed(1)} ms después de su efecto`}`);
      expect(sounds).toEqual(received);
      expect(received.sink).toBe(1);
      expect(received.coin).toBe(2);
      expect(received.hit).toBeGreaterThan(0);
      // Todos tienen su efecto en su mismo frame y empiezan ≤ 50 ms después de él
      expect(lags.filter((l) => l.ms === null)).toEqual([]);
      for (const l of lags) expect(l.ms!).toBeLessThanOrEqual(50);
      // Con el audio en marcha, ninguno se pierde
      expect(log.filter((r) => r.outcome !== 'played').map((r) => [r.kind, r.outcome])).toEqual([]);
      expect(peakIn(await heard(page), t0, Infinity)).toBeGreaterThan(0.05);
      // AC-303: 5 preparados todavía, 0 activos a los 4 s, 0 descargas y ningún mensaje de sonido
      expect(s).toMatchObject({ prepared: 5, active: 0, context: 'running' });
      expect(downloads).toEqual([]);
      expect([...new Set(intentNames(net))].sort()).toEqual(['attack', 'join', 'moveTo']);
    } finally {
      await server.kill();
    }
  });

  // O-371. Entrando directo a /game, el audio se crea después del primer gesto. Cada caso, en un navegador recién abierto: el
  // servicio de audio del navegador arranca con el primer audio de todas sus páginas, y eso es lo que costaba. En cualquier
  // equipo, que suene. Y a su hora, con una sola regla por caso (QA179-1): a ≥ 30 fps, los ms (msBound), sin mirar los frames,
  // porque a 60 fps caben 2 en los 50 ms; por debajo, 1 frame en medio como mucho. A los 0 ms se dispara dentro del clic: el
  // fogonazo sale en el mismo frame que la marca, y el audio aún no existe. Si el frame que lo dibuja llega más de 0,5 s tarde,
  // no suena (AC-302), con audio o sin él: solo entonces se repite el caso
  test('AC-298: entrando directo a /game, lo que ocurre 0, 20, 40 y 60 ms después del primer clic suena en ≤ 50 ms, y no se pierde', async () => {
    test.setTimeout(600_000);
    const left = [0, 20, 40, 60];
    for (let tries = 1; left.length > 0; tries++) {
      const [after] = left;
      const browser = await chromium.launch({ channel: chrome.channel, args: chrome.launchOptions.args });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await installEar(page);
        await page.goto(`${EMPTY}/game`);
        const read = await untouched(page);
        await waitFor(() => read(() => window.__SEA_BATTLE__?.ready() === true), (ok) => ok, 120_000, 100);
        await waitFor(() => read(WATER_FREE), (free) => free, 15_000, 100);
        await read(WATCH_SHOTS);
        await page.waitForTimeout(1500); // la entrada, ya quieta
        expect(await read(SHOTS)).toMatchObject({ context: 'none', cannons: [] });
        await read(`() => {
          const { __shots, __shoot } = window;
          window.addEventListener('pointerup', () => { __shots.gestureAt = performance.now(); ${after ? `setTimeout(__shoot, ${after})` : '__shoot()'}; }, { capture: true, once: true });
        }` as unknown as () => void);
        const { sx, sy } = await read(() => (window.__SEA_BATTLE__!.me() as { screen: { sx: number; sy: number } }).screen);
        await page.mouse.click(sx + WATER.dx, sy + WATER.dy);
        await waitFor(() => read(SHOTS), (x) => x.cannons.length > 0 && !!x.mark, 10_000, 20);
        await page.waitForTimeout(1000); // si se repitiera, ya habría salido
        const x = await read(SHOTS);
        const loudAt = (await heard(page)).find((h) => h.at >= x.asked[0] && h.peak > 1e-3)?.at;
        const [drawn] = x.drawn;
        const { at, outcome } = x.cannons[0];
        const between = x.frames.filter((f) => f.t > x.drawnIn[0] && f.p < at).length;
        const label = `AC-298, a los ${after} ms del primer clic`;
        console.log(
          `${label}: «${outcome}» ${(at - drawn).toFixed(1)} ms después de su fogonazo, con ${between} frames en medio; se oye a los ${((loudAt ?? NaN) - drawn).toFixed(0)}; ` +
            `crear el audio costó ${x.wakeMs.toFixed(1)} ms; la marca, a los ${(x.mark!.at - x.gestureAt!).toFixed(0)} ms, con el audio en «${x.mark!.context}»`
        );
        if (outcome === 'late' && x.drawnIn[0] - x.asked[0] > 400 && tries < 8) continue; // el frame tardó, no el audio
        left.shift();
        expect(x.cannons.map((c) => c.outcome)).toEqual(['played']);
        expect(loudAt).toBeDefined();
        const c = cadence(x.frames.filter((f) => f.p > x.gestureAt! - 1000 && f.p < at + 1000));
        msBound(label, at - drawn, 50, c, MIN_FRAMES);
        if (!msAsserted(c, MIN_FRAMES)) expect(between, `${label}: frames entre su fogonazo y el sonido`).toBeLessThanOrEqual(1);
      } finally {
        await browser.close();
      }
    }
  });

  // O-370. Con un frame cada 100 o 200 ms, el clic cae recién pintado un frame: la marca tarda casi uno entero
  for (const ms of [100, 200]) {
    test(`AC-14 y AC-301: con un frame cada ${ms} ms, la marca del primer clic se pinta con el audio sin crear, y lo siguiente suena`, async ({ page }) => {
      test.setTimeout(180_000);
      await installEar(page);
      await slowFrames(page, ms);
      await page.goto(`${EMPTY}/game`);
      const read = await untouched(page);
      await waitFor(() => read(() => window.__SEA_BATTLE__?.ready() === true), (ok) => ok, 120_000, 100);
      await waitFor(() => read(WATER_FREE), (free) => free, 15_000, 100);
      await read(WATCH_SHOTS);
      await read(() => window.addEventListener('pointerup', () => ((window as unknown as { __shots: Shots }).__shots.gestureAt = performance.now()), { capture: true, once: true }));
      const { sx, sy } = await read(() => (window.__SEA_BATTLE__!.me() as { screen: { sx: number; sy: number } }).screen);
      await page.mouse.move(sx + WATER.dx, sy + WATER.dy);
      await read(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
      await page.mouse.down();
      await page.mouse.up();
      const { mark, gestureAt } = await waitFor(() => read(SHOTS), (x) => !!x.mark, 10_000, 20);
      const markMs = mark!.at - gestureAt!;
      console.log(`AC-14, un frame cada ${ms} ms: la marca, a los ${markMs.toFixed(0)} ms del clic, con el audio en «${mark!.context}»`);
      // Sin ningún frame en 250 ms, el audio se crea igual: en una máquina que no da ni ese ritmo, esto no dice nada
      if (markMs <= 240) expect(mark!.context).toBe('none');
      else test.info().annotations.push({ type: NOT_VERIFIED_MS, description: `AC-14, un frame cada ${ms} ms: la marca tardó ${markMs.toFixed(0)} ms, más de los 250 de espera` });
      await waitFor(() => read(SHOTS), (x) => x.context === 'running', 5000, 20);
      await nextCoinSounds(page);
    });
  }

  test('AC-301: antes del primer gesto no suena nada ni hay avisos; ese gesto navega y el suceso siguiente suena', async ({ page }) => {
    test.setTimeout(150_000);
    const out = watchConsole(page);
    await installEar(page);
    const net = trackSocket(page);
    await page.goto(`${EMPTY}/game`);
    const read = await untouched(page);
    await waitFor(() => read(() => window.__SEA_BATTLE__?.ready() === true), (ok) => ok, 120_000, 100);
    await read(PAY_ME);
    await page.waitForTimeout(700);
    const before = await read(() => {
      const s = window.__SEA_BATTLE__!.sound()!.stats();
      return { active: navigator.userActivation.hasBeenActive, context: s.context, coin: s.counts.coin, heard: (window as unknown as { __heard: unknown[] }).__heard.length };
    });
    expect(before).toEqual({ active: false, context: 'none', coin: { locked: 1 }, heard: 0 });
    // En qué estado está el audio cuando se pinta la marca del destino de ese clic (AC-14)
    const at = await read(() => {
      const rt = window.__SEA_BATTLE__!.runtime();
      const w = window as unknown as { __mark?: { ms: number; context: string } };
      const onUp = () => {
        const from = performance.now();
        const poll = () => {
          if (rt.clickMarker) w.__mark = { ms: performance.now() - from, context: rt.sound!.stats().context };
          else requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      };
      window.addEventListener('pointerup', onUp, { capture: true, once: true });
      return { now: performance.now(), screen: (window.__SEA_BATTLE__!.me() as { screen: { sx: number; sy: number } }).screen };
    });
    await waitFor(() => read(WATER_FREE), (free) => free, 15_000, 100);
    net.reset();
    await page.mouse.click(at.screen.sx + WATER.dx, at.screen.sy + WATER.dy); // el primer gesto, de verdad
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await waitFor(async () => intentNames(net), (n) => n.includes('moveTo'), 3000, 50); // el clic hace lo suyo
    // La marca se ve en el frame siguiente al clic, que puede llegar después que el audio y que el moveTo
    const mark = (await waitFor(() => page.evaluate(() => (window as unknown as { __mark?: { ms: number; context: string } }).__mark), (m) => !!m, 5000, 20))!;
    // O-369: antes de comprobar el oro. Si no suena, el dato de la marca ya está en el log
    console.log(`AC-301: marca del destino a los ${mark.ms.toFixed(0)} ms, con el audio en «${mark.context}»; crearlo después costó ${(await stats(page)).wakeMs.toFixed(1)} ms`);
    if (mark.ms <= 200) expect(mark.context).toBe('none'); // crearlo puede bloquear el hilo: va después de la marca (O-370)
    await page.waitForTimeout(700);
    const t1 = await earCaughtUp(page);
    expect(peakIn(await heard(page), at.now, t1)).toBeLessThan(SILENCE); // lo de antes no suena después
    const late = await nextCoinSounds(page);
    const loud = peakIn(await heard(page), t1, Infinity);
    console.log(`AC-301: pico antes ${peakIn(await heard(page), 0, t1)}, tras el suceso siguiente ${loud.toFixed(3)}, con ${late} «late»; mensajes de audio en la consola: ${out.audio().length}`);
    expect(loud).toBeGreaterThan(0.05);
    expect(out.audio()).toEqual([]);
  });

  test('AC-301, el control: crear el audio sin gesto sí deja un aviso en la consola, y este test lo vería', async ({ page }) => {
    const out = watchConsole(page);
    await page.goto(EMPTY);
    const read = await untouched(page);
    await read(() => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      tone.connect(ctx.destination);
      tone.start();
    });
    await waitFor(async () => out.audio(), (l) => l.length > 0, 5000, 50);
    console.log(`AC-301, el control: ${out.audio()[0].slice(0, 140)}`);
    expect(await read(() => navigator.userActivation.hasBeenActive)).toBe(false);
  });

  test('AC-301: entrando desde la portada, el audio se crea tras el telón, y no suena hasta el primer gesto en el juego', async ({ page }) => {
    const out = watchConsole(page);
    await installEar(page);
    await page.goto(EMPTY);
    await page.getByTestId('cta-guest').click();
    await page.waitForFunction(() => window.__SEA_BATTLE__?.ready() === true, null, { timeout: 120_000 });
    await payMe(page);
    await page.waitForTimeout(500);
    const before = await stats(page);
    expect(before.context).toBe('suspended');
    expect(before.counts.coin).toEqual({ locked: 1 });
    expect(peakIn(await heard(page), 0, Infinity)).toBeLessThan(SILENCE);
    await sailAway(page);
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await nextCoinSounds(page);
    const after = await stats(page);
    console.log(`AC-301 desde la portada: crear el audio, ${before.wakeMs.toFixed(1)} ms tras el telón; suena ${JSON.stringify(after.counts.coin)}, pico ${peakIn(await heard(page), 0, Infinity).toFixed(3)}`);
    expect(after.counts.coin).toMatchObject({ locked: 1, played: 1 });
    expect(peakIn(await heard(page), 0, Infinity)).toBeGreaterThan(0.05);
    expect(out.audio()).toEqual([]);
  });

  test('AC-301: sin Web Audio, el juego sigue igual, en silencio y con 0 errores', async ({ page }) => {
    const out = watchConsole(page);
    await page.addInitScript(() => {
      delete (window as unknown as Record<string, unknown>).AudioContext;
      delete (window as unknown as Record<string, unknown>).webkitAudioContext;
    });
    const net = trackSocket(page);
    await enterGame(page, EMPTY);
    const from = (await me(page))!;
    await sailAway(page);
    await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - from.x, s.z - from.z) > 2, 10_000);
    await payMe(page);
    await page.waitForTimeout(500);
    expect(await stats(page)).toMatchObject({ context: 'none', prepared: 0, active: 0 });
    expect(intentNames(net)).toContain('moveTo');
    expect(out.errors()).toEqual([]);
    expect(out.audio()).toEqual([]);
  });

  test('AC-302: con la pestaña oculta se calla en ≤ 250 ms; al volver a los 20 s, lo viejo no suena y lo nuevo sí, sin otro gesto', async ({ page }) => {
    test.setTimeout(90_000);
    await installEar(page);
    await page.addInitScript(HIDEABLE);
    await enterGame(page, EMPTY);
    await sailAway(page);
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await earCaughtUp(page);
    await page.evaluate(() => window.__SEA_BATTLE__!.sound()!.play('sink', true, 0)); // 2,7 s: seguiría sonando
    await page.waitForTimeout(500);
    const hide = (v: boolean) => page.evaluate((x) => ((window as unknown as { __hide: (v: boolean) => void }).__hide(x), performance.now()), v);
    const hiddenAt = await hide(true);
    await page.waitForTimeout(600);
    const h = await heard(page);
    const lastLoud = Math.max(...h.filter((x) => x.peak >= SILENCE).map((x) => x.at));
    expect(peakIn(h, hiddenAt - 200, hiddenAt)).toBeGreaterThan(0.01);
    expect(lastLoud - hiddenAt).toBeLessThanOrEqual(250);
    expect((await stats(page)).active).toBe(0);
    // Mientras no hay frames siguen llegando sucesos: uno cada 2 s, y el último justo antes de volver
    for (let i = 0; i < 9; i++) {
      await payMe(page);
      await page.waitForTimeout(2000);
    }
    const waited = await clock(page);
    await page.waitForTimeout(Math.max(0, 20_000 - (waited - hiddenAt)));
    await payMe(page);
    const backAt = await hide(false);
    const back = await waitFor(() => stats(page), (s) => Object.values(s.counts.coin).reduce((a, b) => a + b, 0) === 10, 5000, 20);
    await page.waitForTimeout(600);
    await nextCoinSounds(page);
    const after = await stats(page);
    console.log(
      `AC-302: callado a los ${(lastLoud - hiddenAt).toFixed(0)} ms de ocultarla; ${((backAt - hiddenAt) / 1000).toFixed(1)} s oculta; al volver ${JSON.stringify(back.counts.coin)}; ` +
        `con otro suceso ${JSON.stringify(after.counts.coin)}; pico al volver ${peakIn(await heard(page), backAt, Infinity).toFixed(3)}`
    );
    expect(back.counts.coin).toEqual({ late: 9, played: 1 });
    expect(after.context).toBe('running');
    expect(peakIn(await heard(page), backAt, Infinity)).toBeGreaterThan(0.05);
  });

  // O-366. El audio tarda unos ms en arrancar, y lo que se pide mientras tanto espera. Con un hundimiento esperando, se calla
  test('AC-300 (a) y AC-302: silenciar u ocultar la pestaña mientras el audio arranca calla lo que ya se había pedido', async ({ page }) => {
    test.setTimeout(120_000);
    await installEar(page);
    await page.addInitScript(HIDEABLE);
    await enterGame(page, EMPTY);
    await page.keyboard.press('Shift');
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await earCaughtUp(page);
    for (const way of ['ocultar', 'silenciar'] as const) {
      for (const ms of [0, 1, 3, 5, 20]) {
        const r = await page.evaluate(
          async ([way, ms]) => {
            const sound = window.__SEA_BATTLE__!.sound()!;
            const wait = (t: number) => new Promise((r) => setTimeout(r, t));
            const quiet = (v: boolean) => (way === 'ocultar' ? (window as unknown as { __hide: (v: boolean) => void }).__hide(v) : sound.setMix({ on: !v, volume: 60 }));
            quiet(true);
            await wait(300);
            const before = sound.stats().context;
            quiet(false);
            const from = performance.now();
            sound.play('sink', true, 0);
            if (ms > 0) await wait(ms);
            const during = sound.stats().context;
            quiet(true);
            const quietAt = performance.now();
            await wait(250);
            const after = sound.stats();
            await wait(200);
            quiet(false);
            await wait(150); // si algo del hundimiento quedara en el grafo, saldría ahora
            const coinAt = performance.now();
            sound.play('coin', true, 0);
            await wait(600);
            return { before, during, real: quietAt - from, after: after.context, active: after.active, quietAt, coinAt, outcome: sound.stats().log.slice(-1)[0].outcome };
          },
          [way, ms] as const
        );
        const h = await heard(page);
        // Si el audio llegó a arrancar, lo que ya se oía baja con su fundido: 40 ms. El hilo del audio arranca unos ms antes de
        // que la página lo sepa, así que solo a los 0 ms es seguro que no había empezado
        const quietPeak = peakIn(h, r.quietAt + (ms === 0 && r.during !== 'running' ? 0 : 40), r.coinAt);
        console.log(`O-366, ${way} a los ${r.real.toFixed(1)} ms (audio «${r.during}»): pico ${quietPeak} (${peakIn(h, r.quietAt, r.quietAt + 40).toFixed(4)} en los 40 ms del fundido), y a los 250 ms «${r.after}»; al volver, la moneda ${peakIn(h, r.coinAt, Infinity).toFixed(3)}`);
        expect(r).toMatchObject({ before: 'suspended', after: 'suspended', active: 0, outcome: 'played' });
        expect(quietPeak).toBe(0);
        expect(peakIn(h, r.coinAt, Infinity)).toBeGreaterThan(0.05);
      }
    }
  });

  // O-368. Que despierte a tiempo lo dice el hilo del audio (window.__woke), y no el de la página
  test('AC-298: en reposo el audio se para a los 10 s, y el disparo siguiente lo despierta en ≤ 50 ms, 3 veces', async ({ page }) => {
    test.setTimeout(150_000);
    await installEar(page);
    await enterGame(page, EMPTY);
    await closePwWelcome(page);
    await page.keyboard.press('Shift');
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await earCaughtUp(page);
    let quietFrom = await clock(page);
    await page.evaluate(WATCH_SHOTS);
    for (let i = 1; i <= 3; i++) {
      await page.waitForTimeout(9000 - ((await clock(page)) - quietFrom));
      expect((await stats(page)).context).toBe('running');
      await waitFor(() => stats(page), (s) => s.context === 'suspended', 5000, 20);
      const stoppedAt = (await page.evaluate(() => (window as unknown as { __states: { at: number; state: string }[] }).__states)).filter((x) => x.state === 'suspended').slice(-1)[0].at;
      const idle = stoppedAt - quietFrom;
      await page.waitForTimeout(8000); // la salida de audio del equipo también se duerme, unos segundos después
      await page.evaluate(() => (window as unknown as { __shoot: () => void }).__shoot());
      await waitFor(() => page.evaluate(SHOTS), (x) => x.cannons.length === i, 5000, 20);
      await page.waitForTimeout(1300); // el cañonazo dura 1,05 s
      const x = await page.evaluate(SHOTS);
      const drawn = x.drawn[i - 1];
      const woke = (await page.evaluate(() => (window as unknown as { __woke: number[] }).__woke)).find((t) => t >= drawn - 5);
      console.log(`O-368, ciclo ${i}: parado a los ${(idle / 1000).toFixed(1)} s sin sonar nada; el cañonazo, «${x.cannons[i - 1].outcome}»; el audio corre ${((woke ?? NaN) - drawn).toFixed(0)} ms después del fogonazo; pico ${peakIn(await heard(page), drawn, Infinity).toFixed(3)}`);
      const near = (at: number) => cadence(x.frames.filter((f) => f.p > at - 500 && f.p < at + 500));
      msBound(`O-368, ciclo ${i}: sin sonar nada hasta parar`, idle, 11_000, near(stoppedAt));
      expect(x.cannons[i - 1].outcome).toBe('played');
      expect(x.cannons[i - 1].at - drawn).toBeLessThanOrEqual(50);
      expect(woke).toBeDefined();
      expect(peakIn(await heard(page), drawn, Infinity)).toBeGreaterThan(0.05);
      msBound(`O-368, ciclo ${i}: del fogonazo al audio en marcha`, woke! - drawn, 50, near(drawn));
      quietFrom = x.cannons[i - 1].at + 1050;
    }
  });

  test('AC-303 (a) y (b): 20 sonidos con el juego en reposo: 0 commits de React y 0 mensajes', async ({ page }) => {
    await installCommitCounter(page);
    const net = trackSocket(page);
    await enterGame(page, EMPTY);
    await closePwWelcome(page);
    await page.keyboard.press('Shift'); // un gesto que no hace nada en el juego
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await page.waitForTimeout(2000);
    net.reset();
    // Todo dentro de la página: los commits de otra cosa (Clerk a los 15 s) no caben en esta ventana de 1 s
    const c0 = await commits(page);
    await page.evaluate(async (kinds) => {
      const sound = window.__SEA_BATTLE__!.sound()!;
      for (let i = 0; i < 20; i++) {
        sound.play(kinds[i % kinds.length], i % 2 === 0, 50);
        await new Promise((r) => setTimeout(r, 50));
      }
    }, [...SOUND_KINDS]);
    expect((await commits(page)) - c0).toBe(0);
    expect(net.sent).toEqual([]);
    const s = await stats(page);
    expect(Object.values(s.counts).reduce((n, c) => n + (c.played ?? 0), 0)).toBeGreaterThanOrEqual(12);
    expect(s.maxActive).toBeLessThanOrEqual(12);
  });

  test('AC-299 (c): con 12 a la vez y el volumen a 100, ninguna muestra de la mezcla llega a ±1', async ({ page }) => {
    await enterGame(page, EMPTY);
    const twelve = (kind: (i: number) => SoundKind): MixCue[] => Array.from({ length: 12 }, (_, i) => ({ kind: kind(i), own: true, d: 0, t: SETTLED }));
    const fleet = (spread: boolean): MixCue[] => {
      const { cues, center } = fleetCombat(10, { spread });
      return cues.map((c) => ({ kind: c.kind, own: c.own, d: Math.hypot(c.x - center.x, c.z - center.z), t: SETTLED + c.t }));
    };
    // El compresor de Chrome arranca con su detector a 0 y atenúa los primeros ~100 ms: antes de eso, el caso sería más fácil
    const cases: [string, MixCue[], number][] = [
      ...SOUND_KINDS.map((k) => [`12 ${k}`, twelve(() => k), 3.7] as [string, MixCue[], number]),
      ['12 mezclados', twelve((i) => SOUND_KINDS[i % 5]), 3.7],
      ['20 jugadores y 13 NPC a la vez', fleet(false), 11.5],
      ['20 jugadores y 13 NPC, repartidos', fleet(true), 11.5]
    ];
    for (const [name, list, seconds] of cases) {
      const m = await mixPeak(page, list, seconds);
      console.log(`AC-299 (c) ${name}: pico ${m.peak.toFixed(4)}; ${(100 * m.squashed).toFixed(3)} % de las muestras por encima de 0,9`);
      expect(m.peak).toBeGreaterThan(0.4);
      expect(m.peak).toBeLessThan(1);
    }
    // Un sonido solo sale como es: el limitador no lo toca
    const alone = await mixPeak(page, [{ kind: 'cannon', own: true, d: 0, t: SETTLED }], 1.7);
    expect(Math.abs(alone.peak - 0.9)).toBeLessThanOrEqual(0.01);
  });

  // Lo que escucha Jonattan (AC-304): los 5 sonidos seguidos y 10 s de un combate de 20 jugadores ya empezado, con la mezcla del
  // juego y el volumen a 100 (el juego sale en 60)
  test('AC-304: sonidos.wav @capture', async ({ page }) => {
    await enterGame(page, EMPTY);
    const rng = createRng(22);
    const list: MixCue[] = [];
    let t = 0.3;
    for (const [kind, gap] of [['cannon', 1.7], ['hit', 1.2], ['splash', 1.3], ['sink', 3.4], ['coin', 1.4]] as const) {
      list.push({ kind, own: true, d: 0, t });
      t += gap;
    }
    const start = t;
    const { cues, center } = fleetCombat(10, { spread: true });
    for (const c of cues) list.push({ kind: c.kind, own: c.own, d: Math.hypot(c.x - center.x, c.z - center.z), t: start + c.t, rate: 0.95 + rng() * 0.1 });
    const seconds = start + 12;
    const base64 = await page.evaluate(
      async ([mix, s]) => {
        const samples = await window.__SEA_BATTLE__!.sound()!.renderMix(mix, s, 100);
        const pcm = new Int16Array(samples.length);
        for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(samples[i] * 32767);
        const bytes = new Uint8Array(pcm.buffer);
        let text = '';
        for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(text);
      },
      [list, seconds] as const
    );
    const pcm = Buffer.from(base64, 'base64');
    const head = Buffer.alloc(44);
    head.write('RIFF', 0);
    head.writeUInt32LE(36 + pcm.length, 4);
    head.write('WAVEfmt ', 8);
    head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); // PCM
    head.writeUInt16LE(1, 22); // mono
    head.writeUInt32LE(SAMPLE_RATE, 24);
    head.writeUInt32LE(SAMPLE_RATE * 2, 28);
    head.writeUInt16LE(2, 32);
    head.writeUInt16LE(16, 34);
    head.write('data', 36);
    head.writeUInt32LE(pcm.length, 40);
    const file = path.join(__dirname, '..', 'qa-artifacts', 'release-1-5', 'sonidos.wav');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.concat([head, pcm]));
    const lengths = Object.fromEntries(SOUND_KINDS.map((k) => [k, synthesize(k).length / SAMPLE_RATE])) as Record<SoundKind, number>;
    const fight = planVoices(list, lengths).filter((v) => v.start >= start);
    const peaks = Array.from({ length: 20 }, (_, i) => {
      let peak = 0;
      for (let k = Math.round((start + i / 2) * SAMPLE_RATE); k < (start + (i + 1) / 2) * SAMPLE_RATE; k++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(k * 2)) / 32767);
      return peak;
    });
    console.log(
      `AC-304: ${file}, ${(pcm.length / 2 / SAMPLE_RATE).toFixed(1)} s; el combate empieza en ${start.toFixed(1)} s: ${cues.length} sonidos pedidos, ` +
        `${fight.filter((v) => v.end === v.start).length} sin sitio y ${fight.filter((v) => v.cut && v.end > v.start).length} cortados por el tope; pico por 0,5 s: ${peaks.map((p) => p.toFixed(2)).join(' ')}`
    );
    for (const p of peaks) expect(p).toBeGreaterThan(0.1); // un combate, no salvas con silencio entre medias
    expect(pcm.length / 2).toBe(Math.round(seconds * SAMPLE_RATE));
  });
});

const mixPeak = (page: Page, list: MixCue[], seconds: number) =>
  page.evaluate(
    async ([mix, s]) => {
      const samples = await window.__SEA_BATTLE__!.sound()!.renderMix(mix, s, 100);
      let peak = 0;
      let over = 0;
      for (const v of samples) {
        peak = Math.max(peak, Math.abs(v));
        if (Math.abs(v) > 0.9) over++;
      }
      return { peak, squashed: over / samples.length };
    },
    [list, seconds] as const
  );
