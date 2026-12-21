// Sonido (E22, GDD §18): AC-298, AC-299 (c), AC-301, AC-302 y AC-303, con el Web Audio de verdad y la política de reproducción
// de serie del navegador. El control de Opciones es AC-300. Lo que suena se lee de 2 sitios: el registro del motor
// (window.__SEA_BATTLE__.sound().stats()) y la señal que llega a la salida, con un analizador puesto justo antes de ella
import { expect, Page, test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { PORTS } from '../playwright.config';
import { EDGE_ATTACK } from '../server/scenarios';
import { fleetCombat } from '../src/client/sound/__tests__/fleet';
import { SOUND_KINDS, SoundKind } from '../src/client/sound/cues';
import type { Outcome, SoundRecord } from '../src/client/sound/engine';
import type { MixCue } from '../src/client/sound/graph';
import { planVoices } from '../src/client/sound/mix';
import { SAMPLE_RATE, synthesize } from '../src/client/sound/synth';
import { createRng } from '../src/game/vec';
import { clickWater, closePwWelcome, commits, enterGame, entryOf, envNoise, installCommitCounter, me, trackSocket, waitFor } from './helpers';
import { intentNames, sailTo } from './net';
import { startOwnServer } from './own-server';

// Sin traza: la de Playwright evalúa en la página como si fuera un gesto del jugador, y con eso el navegador ya deja sonar
// (navigator.userActivation.hasBeenActive es true sin haber tocado nada). Ver untouched()
test.use({ trace: 'off' });

const EMPTY = `http://localhost:${PORTS.empty}`;
const SILENCE = 1e-4; // −80 dB
const SETTLED = 0.5; // s: el limitador, ya en su sitio

type Stats = { context: string; prepared: number; bytes: number; preparation: { at: number; ms: number }; wakeMs: number; active: number; maxActive: number; counts: Record<SoundKind, Partial<Record<Outcome, number>>>; log: SoundRecord[] };
const stats = (page: Page) => page.evaluate(() => window.__SEA_BATTLE__!.sound()!.stats() as unknown) as Promise<Stats>;

// El oído: el pico de la señal que sale hacia los altavoces, cada 20 ms. Con el audio parado no sale nada
type Heard = { at: number; peak: number }[];
async function installEar(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __heard: { at: number; peak: number }[] };
    w.__heard = [];
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    (AudioNode.prototype as unknown as { connect: typeof connect }).connect = function (to: AudioNode) {
      if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const ctx = this.context;
        const ear = ctx.createAnalyser();
        ear.fftSize = 1024; // 21 ms
        const data = new Float32Array(ear.fftSize);
        connect.call(this, ear);
        setInterval(() => {
          ear.getFloatTimeDomainData(data);
          w.__heard.push({ at: performance.now(), peak: ctx.state === 'running' ? data.reduce((m, v) => Math.max(m, Math.abs(v)), 0) : 0 });
        }, 20);
      }
      return connect.call(this, to);
    };
  });
}
const heard = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);
const clock = (page: Page) => page.evaluate(() => performance.now());
const peakIn = (h: Heard, from: number, to: number) => h.filter((x) => x.at >= from && x.at <= to).reduce((m, x) => Math.max(m, x.peak), 0);

// Un cobro propio que llega por el socket, como si lo mandara el servidor: un suceso cuando el test lo necesita
const PAY_ME = () => {
  const { client } = window.__SEA_BATTLE__!.runtime();
  const ship = client.getShip(client.myShipId)!;
  const frame = { t: client.serverTime(), e: [{ type: 'loot', playerId: client.player!.id, gold: 1, pos: { x: ship.x, z: ship.z }, source: 'wreck' }] };
  client.socket.listeners('frame').forEach((l: (f: unknown) => void) => l(frame));
  return performance.now();
};
const payMe = (page: Page) => page.evaluate(PAY_ME);

// Leer la página sin tocarla. page.evaluate y waitForFunction de Playwright cuentan como un gesto del jugador (userGesture: true
// en playwright-core/lib/server/chromium/crExecutionContext.js:77): con ellos, el navegador ya dejaría sonar y la prueba del
// primer gesto no probaría nada
async function untouched(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return async <T>(f: () => T): Promise<T> => {
    const r = await cdp.send('Runtime.evaluate', { expression: `(${f.toString()})()`, returnByValue: true, userGesture: false });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  };
}

function watchConsole(page: Page) {
  const all: string[] = [];
  page.on('console', (m) => {
    if (!envNoise(m.text())) all.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => all.push(`pageerror: ${e.message}`));
  return { audio: () => all.filter((t) => /audio|autoplay|user gesture|decode|sound/i.test(t)), errors: () => all.filter((t) => /^(error|pageerror)/.test(t)) };
}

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
      const post = { x: EDGE_ATTACK.pirate.x, z: EDGE_ATTACK.pirate.z - EDGE_ATTACK.standoff };
      await sailTo(page, post.x, post.z);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3, 60_000, 200);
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
      // Como el jugador: Tab lo selecciona y Espacio lo ataca. Es también el primer gesto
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
        return { kind: r.kind, ms: effect ? r.at - effect.at : null };
      });
      const cost = new Map<number, number>();
      for (const r of log) cost.set(r.frame, (cost.get(r.frame) ?? 0) + r.ms);
      console.log(
        `AC-298: recibido ${JSON.stringify(received)} · suena ${JSON.stringify(sounds)} · sonido − efecto: máx ${Math.max(...lags.map((l) => l.ms ?? Infinity)).toFixed(1)} ms · ` +
          `AC-303: ${s.prepared} preparados, ${s.bytes} B, máx ${s.maxActive} a la vez, ${s.active} activos a los 4 s; el frame que más gasta, ${Math.max(...cost.values()).toFixed(2)} ms`
      );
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
    net.reset();
    await page.mouse.click(at.screen.sx + 260, at.screen.sy + 120); // el primer gesto, de verdad
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await waitFor(async () => intentNames(net), (n) => n.includes('moveTo'), 3000, 50); // el clic hace lo suyo
    const mark = await page.evaluate(() => (window as unknown as { __mark?: { ms: number; context: string } }).__mark!);
    if (mark.ms < 50) expect(mark.context).toBe('none'); // crearlo bloquea el hilo: va después de la marca
    await page.waitForTimeout(700);
    const t1 = await clock(page);
    expect(peakIn(await heard(page), at.now, t1)).toBeLessThan(SILENCE); // lo de antes no suena después
    await payMe(page);
    await waitFor(() => stats(page), (s) => s.counts.coin.played === 1, 3000, 20);
    await page.waitForTimeout(300);
    const loud = peakIn(await heard(page), t1, Infinity);
    console.log(
      `AC-301: pico antes ${peakIn(await heard(page), 0, t1)}, tras el suceso siguiente ${loud.toFixed(3)}; mensajes de audio en la consola: ${out.audio().length}; ` +
        `marca del destino a los ${mark.ms.toFixed(0)} ms, con el audio en «${mark.context}»; crearlo después costó ${(await stats(page)).wakeMs.toFixed(1)} ms`
    );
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
    await clickWater(page, 260, 120);
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
    await payMe(page);
    await page.waitForTimeout(400);
    const after = await stats(page);
    console.log(`AC-301 desde la portada: crear el audio, ${before.wakeMs.toFixed(1)} ms tras el telón; suena ${JSON.stringify(after.counts.coin)}, pico ${peakIn(await heard(page), 0, Infinity).toFixed(3)}`);
    expect(after.counts.coin).toEqual({ locked: 1, played: 1 });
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
    await clickWater(page, 260, 120);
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
    // La pestaña oculta de verdad: document.hidden, su evento y ningún frame
    await page.addInitScript(() => {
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
    });
    await enterGame(page, EMPTY);
    await clickWater(page, 260, 120);
    await waitFor(() => stats(page), (s) => s.context === 'running', 5000, 20);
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
    await payMe(page);
    const after = await waitFor(() => stats(page), (s) => (s.counts.coin.played ?? 0) === 2, 3000, 20);
    await page.waitForTimeout(300);
    console.log(
      `AC-302: callado a los ${(lastLoud - hiddenAt).toFixed(0)} ms de ocultarla; ${((backAt - hiddenAt) / 1000).toFixed(1)} s oculta; al volver ${JSON.stringify(back.counts.coin)}; ` +
        `con otro suceso ${JSON.stringify(after.counts.coin)}; pico al volver ${peakIn(await heard(page), backAt, Infinity).toFixed(3)}`
    );
    expect(back.counts.coin).toEqual({ late: 9, played: 1 });
    expect(after.context).toBe('running');
    expect(peakIn(await heard(page), backAt, Infinity)).toBeGreaterThan(0.05);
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
