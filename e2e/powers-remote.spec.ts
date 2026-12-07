// AC-277 (c) (BACKLOG, AC-277; GDD §7b, «Red» y «Qué debe comunicar», punto 1; VFX-SPEC §17.0, §17.3 y VFX-29;
// ART-DIRECTION D130 a D134): otro cliente con el barco en su área de interés ve el efecto del poder desde el primer frame
// tras la activación, y los últimos 3 s se distinguen. El criterio, en la adenda «AC-277 (c): el "primer frame" es el primero
// tras recibir el mensaje que trae `pw`» (BACKLOG, producto, 2026-11-30): (1) en B, el efecto sale en el primer frame de
// render tras recibir el mensaje con `pw`; (2) en los últimos 3 s, A y B en la misma fase (± 1 frame de cada página) con el
// factor 4 de α, y con reduced motion α fijo a la mitad; (3) el fin, con el reloj del servidor ≥ `pw`, en A y en B.
// 2 contextos en un servidor propio con el escenario "pertrechos": A activa el Viento y, 6 s después, la Pólvora; B lo mira a
// 40 m, y pasa a prefers-reduced-motion entre el fin del Viento y los últimos 3 s de la Pólvora. Lo que se lee, en cada frame
// del runtime de las 2 páginas: lo que pinta el canvas (el uniform uWind de las velas de A y el α de cada halo en P_CONTACT)
// y la 3.ª fila de la placa. Todo se cuenta en frames (la regla de O-157), así que vale con cualquier cadencia; los ms van al
// log
import fs from 'fs';
import { Browser, expect, Page, test } from '@playwright/test';
import { PERTRECHOS } from '../server/scenarios';
import { INTERPOLATION_DELAY_MS, POWER_DURATION, SNAPSHOT_RATE } from '../src/game/constants';
import { NOT_VERIFIED } from './cadence';
import { cadence, describeCadence, syncDue } from './frame-rule';
import { clerkSettled, closePwWelcome, enterGame, me, waitFor } from './helpers';
import { sailTo } from './net';
import { OwnServer, startOwnServer } from './own-server';

// Las cifras de la letra (VFX-SPEC §17.0 y §17.1), escritas aquí y no importadas de src/client/vfx/powers.ts: un cambio en el
// código que se aparte de la letra tiene que caer aquí
const HALO_ALPHA = 0.75; // α0 del halo = 0,75 · m
const DIM = 0.25; // m en la fase apagada de los últimos 3 s
const ENDING_S = 3;
const ENTRY_S = 0.2;
const EXIT_S = 0.3;
const REDUCED = 0.5; // con prefers-reduced-motion, fijo durante los últimos 3 s
// m(t): onda cuadrada de 2 Hz atada al fin, o fija con reduced motion
const m = (left: number, reduced: boolean) => (left > ENDING_S ? 1 : reduced ? REDUCED : (2 * left) % 1 >= 0.5 ? 1 : DIM);
const PHASE_S = 0.25; // cada fase de los últimos 3 s

type Power = 'w' | 'p';
const POWERS: Power[] = ['w', 'p'];
const NAME = { w: 'Viento', p: 'Pólvora' } as const;

// Un frame del runtime, leído justo después de runtime.frame(): el barco observado (el de A) en la página
interface PowerFrame {
  p: number; // performance.now() al empezar el frame
  wall: number; // performance.timeOrigin + p: el mismo reloj en las 2 páginas
  t: number; // el serverTime() con el que updateShips calculó la intensidad de este frame
  got: Record<Power, number>; // el fin de cada poder en la última muestra recibida (0 sin él)
  shown: Record<Power, number>; // el fin de cada poder en la muestra que pinta la interpolación (render.powers)
  level: Record<Power, number>; // view.wind y view.powder
  u: number; // el uniform uWind del material del barco (velas, D130)
  halo: Record<Power, number>; // α del halo de cada poder en P_CONTACT, centrado en el barco (−1 sin halo)
  plate: Record<Power, number>; // la 3.ª fila de la placa (D134): 0 sin el poder, 1 con él, 2 con is-ending
  rm: boolean; // prefers-reduced-motion en este frame (runtime.reducedMotion)
}
interface Receipt {
  at: number; // performance.now() al recibir el frame del servidor
  t: number; // f.t, el reloj del servidor de ese frame
  end: Record<Power, number>;
}
interface Recording {
  frames: PowerFrame[];
  recv: Receipt[];
  done: boolean;
}

async function player(browser: Browser, server: OwnServer): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.addInitScript(() => {
    localStorage.setItem('sea-battle-guest-id', `ac277${Math.random().toString(36).slice(2, 10)}`);
    localStorage.setItem('sea-battle-hints', '3'); // pistas vistas
  });
  await enterGame(page, server.url);
  await closePwWelcome(page); // la bienvenida (D143) estorbaría las teclas; su test es el de AC-261 (f)
  return page;
}

async function sailToPost(page: Page, post: { x: number; z: number }): Promise<void> {
  await sailTo(page, post.x, post.z);
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 3 && Math.abs((s as unknown as { speed?: number }).speed ?? 0) < 0.5, 60_000, 250);
}

// Graba cada frame del runtime de la página hasta 1 s después del fin del último poder de `shipId` (o 90 s de tope)
async function record(page: Page, shipId: string): Promise<void> {
  await page.evaluate((id) => {
    type Fx = { uWind: { value: number } };
    type View = { ship: { x: number; z: number; powers: { w?: number; p?: number } | null }; wind: number; powder: number; mesh: { material: { userData: { fx: Fx } } } };
    type Sample = { t: number; snap: { pw?: { w?: number; p?: number } } };
    type Client = {
      serverTime(n?: number): number;
      onFrame(l: (f: { t: number; s?: { id: string; pw?: { w?: number; p?: number } }[] }) => void): () => void;
      entities: Map<string, { samples: Sample[] }>;
    };
    type Rt = {
      client: Client;
      views: Map<string, View>;
      effects: { contact: { count: number; data: { arrays: Float32Array[] } } };
      frame(state: unknown, dt: number): void;
      updateShips(now: number): void;
      reducedMotion: boolean;
    };
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as Rt;
    const client = rt.client;
    const rec = { frames: [] as unknown[], recv: [] as unknown[], done: false };
    (window as unknown as { __AC277__: typeof rec }).__AC277__ = rec;

    // El serverTime() de updateShips: la primera llamada dentro de él (runtime.ts, updateShips)
    const serverTime = client.serverTime;
    let capture = false;
    let t = NaN;
    client.serverTime = (n?: number) => {
      const v = serverTime.call(client, n);
      if (capture) {
        t = v;
        capture = false;
      }
      return v;
    };
    const updateShips = rt.updateShips;
    rt.updateShips = (now: number) => {
      capture = true;
      updateShips.call(rt, now);
    };
    const off = client.onFrame((f) => {
      for (const d of f.s ?? []) if (d.id === id && 'pw' in d) rec.recv.push({ at: performance.now(), t: f.t, end: { w: d.pw?.w ?? 0, p: d.pw?.p ?? 0 } });
    });
    const plateOf = (power: string) => {
      const el = document.querySelector(`[data-plate][data-ship-id="${id}"] .wo-pw[data-power="${power}"]`);
      return el ? (el.classList.contains('is-ending') ? 2 : 1) : 0;
    };
    const until = performance.now() + 90_000;
    const frame = rt.frame;
    rt.frame = (state: unknown, dt: number) => {
      const p = performance.now();
      t = NaN;
      frame.call(rt, state, dt);
      const view = rt.views.get(id);
      const samples = client.entities.get(id)?.samples ?? [];
      const last = samples[samples.length - 1]?.snap.pw;
      const halo = { w: -1, p: -1 };
      if (view) {
        const c = rt.effects.contact;
        const [f, , h, col] = c.data.arrays;
        for (let i = 0; i < c.count; i++) {
          if (h[i * 4] <= 0) continue; // la espuma de contacto, no un halo
          if (Math.hypot(f[i * 4] - view.ship.x, f[i * 4 + 1] - view.ship.z) > 0.05) continue;
          halo[col[i * 3] > col[i * 3 + 1] ? 'p' : 'w'] = f[i * 4 + 3]; // #FF8A3D tiene más rojo que verde; #3FE0D0, al revés
        }
      }
      rec.frames.push({
        p,
        wall: performance.timeOrigin + p,
        t,
        got: { w: last?.w ?? 0, p: last?.p ?? 0 },
        shown: { w: view?.ship.powers?.w ?? 0, p: view?.ship.powers?.p ?? 0 },
        level: { w: view?.wind ?? 0, p: view?.powder ?? 0 },
        u: view?.mesh.material.userData.fx.uWind.value ?? 0,
        halo,
        plate: { w: plateOf('wind'), p: plateOf('powder') },
        rm: rt.reducedMotion
      });
      const ends = [last?.w ?? 0, last?.p ?? 0];
      if ((ends.every((e) => e > 0) && t > Math.max(...ends) + 1) || p > until) {
        rec.done = true;
        delete (rt as Partial<Rt>).frame; // vuelve el del prototipo
        delete (rt as Partial<Rt>).updateShips;
        client.serverTime = serverTime;
        off();
      }
    };
  }, shipId);
}

const recording = (page: Page) => page.evaluate(() => (window as unknown as { __AC277__: Recording }).__AC277__);

// La salida tras el fin natural (VFX-SPEC §17.0 y §17.3; adenda de AC-277 c, «El destello al final del poder»): baja en
// 300 ms, con el reloj del servidor, desde el nivel de la fase de los últimos 250 ms (la apagada: 0,25, o 0,5 con reduced
// motion), y nunca sube
const exitLevel = (afterEnd: number, reduced: boolean) => (reduced ? REDUCED : DIM) * Math.max(0, 1 - afterEnd / EXIT_S);

// Los frames con el reloj del servidor de updateShips. Uno sin él es uno en que el runtime no movió los barcos (en pausa)
const drawn = (r: Recording) => r.frames.filter((f) => Number.isFinite(f.t));

// Lo que comprueba la letra en una página, para un poder; devuelve las líneas del log
function checkPower(label: string, r: Recording, k: Power, end: number, remote: boolean): string[] {
  const frames = drawn(r);
  const act = end - POWER_DURATION;
  const ctx = (i: number) => `${label} ${NAME[k]}, frame ${i} (t ${frames[i]?.t.toFixed(3)}, fin ${end.toFixed(3)}): ${JSON.stringify(frames[i])}`;
  const log: string[] = [];

  // La red: el mensaje que trae el fin es el primero tras la activación (≤ 1 intervalo de snapshot)
  const receipt = r.recv.find((x) => x.end[k] === end);
  expect(receipt, `${label} ${NAME[k]}: un mensaje del servidor con el fin ${end}`).toBeDefined();
  const lag = receipt!.t - act;
  expect(lag, `${label} ${NAME[k]}: el snapshot que trae pw, a ${lag.toFixed(3)} s de la activación`).toBeGreaterThanOrEqual(-1e-6);
  expect(lag, `${label} ${NAME[k]}: el snapshot que trae pw, a ${lag.toFixed(3)} s de la activación`).toBeLessThanOrEqual(1 / SNAPSHOT_RATE + 1e-6);

  // (1) R, el primer frame de render que empieza tras recibirlo; S, el primero en que render.powers lo lleva; E, el primero con
  // el efecto en el canvas: la intensidad, el halo y, con el Viento, las velas (uWind > 0). Antes de E, nada
  const R = frames.findIndex((f) => f.p >= receipt!.at);
  const S = frames.findIndex((f) => f.shown[k] === end);
  const E = frames.findIndex((f) => f.level[k] > 0 && f.halo[k] > 0 && (k === 'p' || f.u > 0));
  expect(R, `${label} ${NAME[k]}: un frame tras recibirlo`).toBeGreaterThanOrEqual(0);
  expect(E, `${label} ${NAME[k]}: un frame con el efecto`).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < E; i++) {
    expect(frames[i].level[k], ctx(i)).toBe(0);
    expect(frames[i].halo[k], ctx(i)).toBe(-1);
  }
  log.push(`${NAME[k]}: snapshot a ${(lag * 1000).toFixed(0)} ms de la activación · recibido antes del frame ${R}, en render.powers en el ${S}, efecto en el ${E} (${(frames[E].p - receipt!.at).toFixed(0)} ms tras recibirlo; ${((frames[E].t - act) * 1000).toFixed(0)} ms de la activación en el reloj del servidor; la interpolación va ${INTERPOLATION_DELAY_MS} ms por detrás)`);
  if (remote) expect(E, `${label} ${NAME[k]}: el efecto en el primer frame de render tras recibir el mensaje que trae pw (R = ${R}, S = ${S})`).toBe(R);

  // Desde E, en cada frame: la intensidad con la entrada y m(t), el halo a 0,75 · intensidad y las velas; tras el fin, la salida
  let ending = -1;
  let after = -1;
  const phases = new Set<number>();
  for (let i = E; i < frames.length; i++) {
    const f = frames[i];
    const left = end - f.t;
    const since = f.t - act;
    if (left <= 0) {
      if (after < 0) after = i;
      const exit = exitLevel(-left, f.rm);
      expect(f.level[k], ctx(i)).toBeCloseTo(exit, 6);
      if (exit === 0) expect(f.halo[k], ctx(i)).toBe(-1);
      else expect(f.halo[k], ctx(i)).toBeCloseTo(HALO_ALPHA * exit, 4);
      if (k === 'w') expect(f.u, ctx(i)).toBe(f.level.w);
      continue;
    }
    if (left <= ENDING_S && ending < 0) ending = i;
    if (since < ENTRY_S) {
      expect(f.level[k], ctx(i)).toBeGreaterThan(0);
      expect(f.level[k], ctx(i)).toBeLessThanOrEqual(m(left, f.rm));
    } else {
      const frac = (2 * left) % 1;
      const edge = left <= ENDING_S && !f.rm && (Math.abs(frac - 0.5) < 1e-6 || frac < 1e-6 || frac > 1 - 1e-6);
      if (!edge) {
        expect(f.level[k], ctx(i)).toBe(m(left, f.rm));
        if (left <= ENDING_S) phases.add(m(left, f.rm));
      }
    }
    expect(f.halo[k], ctx(i)).toBeCloseTo(HALO_ALPHA * f.level[k], 4);
    if (k === 'w') expect(f.u, ctx(i)).toBe(f.level.w);
  }
  expect(ending, `${label} ${NAME[k]}: frames en los últimos 3 s`).toBeGreaterThanOrEqual(0);
  expect(after, `${label} ${NAME[k]}: frames tras el fin`).toBeGreaterThanOrEqual(0);

  // (3) El fin, en el primer frame con el reloj del servidor ≥ pw: el nivel no sube respecto al frame anterior (y es ≤ 0,25 en
  // el fin natural sin reduced motion), desde ahí no sube en ningún frame, y es 0 en el primero con el reloj ≥ pw + 0,3 s
  const zero = frames.findIndex((f) => f.t >= end + EXIT_S);
  expect(frames[after].level[k], ctx(after)).toBeLessThanOrEqual(frames[after - 1].level[k]);
  if (!frames[after].rm) expect(frames[after].level[k], ctx(after)).toBeLessThanOrEqual(DIM);
  for (let i = after + 1; i < frames.length; i++) expect(frames[i].level[k], ctx(i)).toBeLessThanOrEqual(frames[i - 1].level[k]);
  expect(zero, `${label} ${NAME[k]}: un frame con el reloj ≥ pw + 0,3 s`).toBeGreaterThan(after);
  expect(frames[zero].level[k], ctx(zero)).toBe(0);
  expect(frames[zero].halo[k], ctx(zero)).toBe(-1);
  log.push(`${NAME[k]}, fin: ${frames[after - 1].level[k]} en el último frame antes (left ${(end - frames[after - 1].t).toFixed(3)} s) → ${frames[after].level[k].toFixed(4)} en el primero con el reloj ≥ pw (frame ${after}) → 0 en el ${zero}, sin subir`);

  // (2) Los últimos 3 s se distinguen (VFX-29): las 2 fases con el α de pico en un factor 4 (± 15 %), o con reduced motion α
  // fijo a la mitad. Con frames de ≥ 250 ms una fase puede caer entre 2 frames: entonces solo vale lo de cada frame, arriba
  const lastS = frames.filter((f) => f.t > end - ENDING_S && f.t < end);
  const reduced = lastS.some((f) => f.rm);
  const c = cadence(lastS);
  const alphas = lastS.filter((f) => f.t - act >= ENTRY_S).map((f) => f.halo[k]);
  const ratio = Math.max(...alphas) / Math.min(...alphas);
  log.push(`${NAME[k]}, últimos 3 s${reduced ? ' con reduced motion' : ''}: fases ${[...phases].sort().join(' y ')}, α del halo de ${Math.min(...alphas).toFixed(4)} a ${Math.max(...alphas).toFixed(4)} (× ${ratio.toFixed(2)}) · ${describeCadence(c)}`);
  if (reduced) {
    expect(lastS.every((f) => f.rm), `${label} ${NAME[k]}: reduced motion en todos los frames de los últimos 3 s`).toBe(true);
    expect([...phases], `${label} ${NAME[k]}: con reduced motion, m fijo a la mitad`).toEqual([REDUCED]);
    for (const a of alphas) expect(a, `${label} ${NAME[k]}: con reduced motion, α fijo a la mitad`).toBeCloseTo(HALO_ALPHA * REDUCED, 4);
  } else if (c.max < 250) {
    expect([...phases].sort(), `${label} ${NAME[k]}: las 2 fases en los últimos 3 s`).toEqual([DIM, 1]);
    expect(Math.abs(ratio / 4 - 1), `${label} ${NAME[k]}: α de pico × 4 (± 15 %)`).toBeLessThanOrEqual(0.15);
  } else {
    const why = `${label} ${NAME[k]}: las 2 fases de los últimos 3 s NO VERIFICADAS (frames de hasta ${c.max.toFixed(0)} ms ≥ 250 ms; cada frame sí se comprueba) · ${describeCadence(c)}`;
    console.log(why);
    test.info().annotations.push({ type: NOT_VERIFIED, description: why }); // O-312 (ii): no es una cota en ms
  }

  // La placa (D134), con su refresco de 10 Hz (la regla (b) de O-157 con el margen de O-158): entra, pasa a is-ending con los
  // últimos 3 s y sale tras el fin, sin volver atrás
  const P = frames.findIndex((f) => f.plate[k] > 0);
  const Pend = frames.findIndex((f) => f.plate[k] === 2);
  const Pout = frames.findIndex((f, i) => i > P && f.plate[k] === 0);
  log.push(`${NAME[k]}, placa: entra en el frame ${P} (efecto en el ${E}, debido ≤ ${syncDue(frames, E)}), is-ending en el ${Pend} (últimos 3 s desde el ${ending}, debido ≤ ${syncDue(frames, ending)}), sale en el ${Pout} (fin en el ${after}, debido ≤ ${syncDue(frames, after)})`);
  expect(P, `${label} ${NAME[k]}: la placa con el poder, no antes que el canvas`).toBeGreaterThanOrEqual(E);
  expect(P, `${label} ${NAME[k]}: la placa entra en ≤ el debido`).toBeLessThanOrEqual(syncDue(frames, E));
  expect(Pend, `${label} ${NAME[k]}: la placa en is-ending en ≤ el debido`).toBeGreaterThanOrEqual(ending);
  expect(Pend, `${label} ${NAME[k]}: la placa en is-ending en ≤ el debido`).toBeLessThanOrEqual(syncDue(frames, ending));
  expect(Pout, `${label} ${NAME[k]}: la placa sin el poder tras el fin`).toBeGreaterThanOrEqual(after);
  expect(Pout, `${label} ${NAME[k]}: la placa sin el poder en ≤ el debido`).toBeLessThanOrEqual(syncDue(frames, after));
  for (let i = P; i < Pout; i++) expect(frames[i].plate[k], ctx(i)).toBe(i < Pend ? 1 : 2); // sin volver atrás
  return log;
}

// (2) y (3), la fase entre A y B: en cada frontera de fase de los últimos 3 s (fin − 2,75 s, fin − 2,5 s, … fin − 0,25 s) y en
// el fin, el primer frame de cada página con su reloj del servidor ya pasado. Las 2 páginas lo pintan a ± 1 frame de cada
// una: |pared de B − pared de A| ≤ el frame de A + el de B, los que acaban en esa frontera. No depende de la cadencia
function phaseAgreement(ra: Recording, rb: Recording, end: number, fromLeft: number): { worst: number; line: string } {
  const [fa, fb] = [drawn(ra), drawn(rb)];
  const at = (fs: PowerFrame[], b: number) => {
    const i = fs.findIndex((f) => f.t >= b);
    return i > 0 ? { wall: fs[i].wall, gap: fs[i].p - fs[i - 1].p } : null;
  };
  const parts: string[] = [];
  let worst = -Infinity;
  for (let left = fromLeft; left >= -1e-9; left -= PHASE_S) {
    const b = end - left;
    const [xa, xb] = [at(fa, b), at(fb, b)];
    expect(xa && xb, `un frame tras fin − ${left.toFixed(2)} s en A y en B`).toBeTruthy();
    const diff = xb!.wall - xa!.wall;
    const tol = xa!.gap + xb!.gap;
    worst = Math.max(worst, Math.abs(diff) - tol);
    parts.push(`${left.toFixed(2)} s: ${diff.toFixed(0)} ms (± ${tol.toFixed(0)})`);
    expect(Math.abs(diff), `A y B a ± 1 frame de cada página en fin − ${left.toFixed(2)} s`).toBeLessThanOrEqual(tol);
  }
  return { worst, line: parts.join(' · ') };
}

test.describe('AC-277 (c): otro cliente ve los poderes', () => {
  let server: OwnServer;
  test.beforeAll(async () => {
    server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
  });
  test.afterAll(async () => {
    await server?.kill();
  });

  test('el Viento y la Pólvora de A, en B desde el primer frame tras recibir el mensaje; los últimos 3 s, en fase en A y en B y fijos con reduced motion; el fin, con el reloj del servidor', async ({ browser }) => {
    test.setTimeout(240_000);
    const [a, b] = [await player(browser, server), await player(browser, server)];
    try {
      // A y B a 40 m, quietos, cada uno en la pantalla del otro (el halo solo se dibuja en la vista, runtime.ts)
      const atA = { x: PERTRECHOS.post.x - 20, z: PERTRECHOS.post.z };
      const atB = { x: PERTRECHOS.post.x + 20, z: PERTRECHOS.post.z };
      await sailTo(a, atA.x, atA.z);
      await sailTo(b, atB.x, atB.z);
      await sailToPost(a, atA);
      await sailToPost(b, atB);
      const idA = (await me(a))!.id;
      // O-295: la ventana (~30 s) no cruza el repintado de Clerk en ninguna de las 2 páginas
      for (const [p, label] of [[a, 'AC-277 (c) A'], [b, 'AC-277 (c) B']] as const) await clerkSettled(p, label);
      for (const p of [a, b]) await record(p, idA);
      // A activa el Viento y, 6 s después, la Pólvora, con las teclas (GDD §5): la Pólvora empieza con el Viento activo y el fin
      // del Viento cae con los 2 halos (concéntricos, §17.3)
      await a.keyboard.press('1');
      await a.waitForTimeout(6000);
      await a.keyboard.press('2');
      // B pasa a reduced motion cuando ya acabó la salida del Viento y antes de los últimos 3 s de la Pólvora (≈ 2,6 s de margen)
      const bClock = () => b.evaluate(() => ({ t: window.__SEA_BATTLE__!.serverTime(), recv: (window as unknown as { __AC277__: Recording }).__AC277__.recv }));
      const windEnd = (x: { recv: Receipt[] }) => x.recv.find((y) => y.end.w > 0)?.end.w ?? Infinity;
      await waitFor(bClock, (x) => x.t >= windEnd(x) + EXIT_S + 0.1, 30_000, 100);
      await b.emulateMedia({ reducedMotion: 'reduce' });
      for (const p of [a, b]) await waitFor(() => recording(p), (r) => r.done, 60_000, 500);
      const [ra, rb] = [await recording(a), await recording(b)];
      // Los frames grabados, para QA: en test-results/<test>/ac277c-frames.json
      const dump = test.info().outputPath('ac277c-frames.json');
      fs.writeFileSync(dump, JSON.stringify({ a: ra, b: rb }));
      await test.info().attach('ac277c-frames.json', { path: dump, contentType: 'application/json' });
      const ends = { w: rb.recv.find((x) => x.end.w > 0)?.end.w ?? 0, p: rb.recv.find((x) => x.end.p > 0)?.end.p ?? 0 };
      console.log(`AC-277 (c): fin del Viento ${ends.w.toFixed(3)} y de la Pólvora ${ends.p.toFixed(3)} (reloj del servidor) · A ${describeCadence(cadence(ra.frames))} · B ${describeCadence(cadence(rb.frames))}`);
      expect(ends.w).toBeGreaterThan(0);
      expect(ends.p).toBeGreaterThan(ends.w);
      const rmFrom = drawn(rb).find((f) => f.rm);
      expect(rmFrom, 'B con reduced motion antes de los últimos 3 s de la Pólvora').toBeDefined();
      expect(rmFrom!.t, 'B con reduced motion antes de los últimos 3 s de la Pólvora').toBeLessThan(ends.p - ENDING_S);
      expect(rmFrom!.t, 'B con reduced motion después de la salida del Viento').toBeGreaterThan(ends.w + EXIT_S);
      for (const k of POWERS) {
        for (const line of checkPower('B (otro cliente)', rb, k, ends[k], true)) console.log(`AC-277 (c) B · ${line}`);
        for (const line of checkPower('A (el propio)', ra, k, ends[k], false)) console.log(`AC-277 (c) A · ${line}`);
      }

      // (2) y (3): la misma fase en A y en B. El Viento, en cada frontera de los últimos 3 s y en el fin; la Pólvora, en el fin
      // (en sus últimos 3 s B va con reduced motion, sin fases)
      const offset = (r: Recording) => {
        const d = drawn(r).map((f) => f.t * 1000 - f.wall).sort((x, y) => x - y);
        return d[Math.floor(d.length / 2)];
      };
      console.log(`AC-277 (c): relojes del servidor de A y B a ${Math.abs(offset(ra) - offset(rb)).toFixed(1)} ms`);
      const wind = phaseAgreement(ra, rb, ends.w, ENDING_S - PHASE_S);
      console.log(`AC-277 (c) Viento, de B a A en cada frontera de fase y en el fin: ${wind.line}`);
      const powder = phaseAgreement(ra, rb, ends.p, 0);
      console.log(`AC-277 (c) Pólvora, de B a A en el fin: ${powder.line}`);
    } finally {
      for (const p of [a, b]) await p.context().close();
    }
  });
});
