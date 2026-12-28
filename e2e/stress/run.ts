// Arnés de estrés, fase A de AC-142 (docs/game/BACKLOG.md, H-904): build de producción en local con Postgres temporal y
// 20 bots con usuario de prueba (testUser, guardan progreso) durante 10 min medidos en tiempo real.
// Orden de la corrida:
// 1. Ruido, según N, los núcleos de nproc (producto, 2026-11-29: la oficial va en un runner de la CI): N ≥ 4; carga de 1 min
//    ≤ N/2 antes de arrancar el servidor; control con un solo bot quieto en el puerto (con NPC) durante una ventana entera
//    de métricas del servidor, con el event loop en p99 ≤ 5 ms; otra vez carga ≤ N/2 antes de los demás bots; y ≤ mín(10,
//    N − 1) en cada minuto medido. Con 12 núcleos, 6 y 10. Va con un bot porque sin jugadores el servidor no registra métricas.
// 2. Bots (bot.ts): 10 PvP y 10 PvE, que intercambian el rol a mitad de la medida, y el cliente 21 a la vez.
// 3. Calentamiento de ≥ 60 s; la medida empieza en la siguiente línea «📈 Métricas» del servidor (server/metrics.ts), así
//    que cada minuto medido es exactamente una ventana del servidor. Carga ≤ 10 en cada minuto.
// 4. Fin: los bots vuelven al puerto, sueltan su objetivo y esperan, parados, a que caduque su marca de bajo fuego (O-257:
//    el barco sigue 10 s en el mundo tras desconectarse, AC-96). Cada uno da su último frame solo así; se desconectan y 5 s
//    después se compara cada fila de la BD con ese último frame. El log da, por bot, la hora, la marca y el objetivo.
// Todo lo del proceso sale de las líneas «📈 Métricas» del propio servidor (server/metrics.ts), las mismas que AC-143 lee
// del log de Railway. Deja en qa-artifacts/stress/<fecha>/ stress.json, resumen.md, orders.jsonl, server.log y run.log,
// con una línea por minuto de cada métrica. Sale con 0 (APROBADO), 1 (RECHAZADO) o 2 (NO VERIFICADO).
// Variables (humo): STRESS_BOTS (20), STRESS_MINUTES (10), STRESS_WINDOW_S (60; se pasa al servidor como
// SEA_BATTLE_METRICS_MS), STRESS_WARMUP_S (60), STRESS_SEED (1) y STRESS_NOISE=report (no corta por ruido; lo anota y el
// veredicto queda NO VERIFICADO). Con otros valores que los del AC, nunca sale APROBADO.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { Client } from 'pg';
import { io as ioClient } from 'socket.io-client';
import { startTempCluster, TempCluster } from '../../server/__tests__/pg/cluster';
import { MetricsLine, parseMetricsLine } from '../../server/metrics';
import { parseProgress, progressKey, progressOf } from '../../server/progress';
import { MAX_PLAYERS } from '../../src/game/constants';
import { C2S, S2C } from '../../src/game/protocol';
import type { PlayerView } from '../../src/game/types';
import { OwnServer, startOwnServer } from '../own-server';
import { Bot, ExitState, OrderRecord, REPAIR_GAP_MS, repairGaps } from './bot';
import { seedStressRows, STRESS_START_STOCK } from './seed';
import { bucket, galleonPresence, h1Closure, r1, r2, roundSummary, summarize, Summary } from './stats';
import { AC142, evaluate, LoadWait, Measured, MIN_CORES, noiseBounds, ServerMinute, START_WAIT_EVERY_MS, START_WAIT_MAX_MS, sumUnknownRejections, waitForQuietLoad } from './thresholds';

const ROOT = path.join(__dirname, '..', '..');
const JOIN_TIMEOUT_MS = 30_000;
const JOIN_STAGGER_MS = 200;
const HOME_TIMEOUT_MS = 120_000; // al puerto, soltar el objetivo y esperar los 10 s de la marca (O-257), también tras hundirse
const SETTLE_AFTER_STOP_MS = 5000; // AC-142: la BD se compara 5 s después de parar los bots

interface Config {
  bots: number;
  minutes: number;
  windowS: number;
  warmupS: number;
  seed: number;
  noiseAbort: boolean;
}

class NotVerified extends Error {}

function numEnv(name: string, def: number, min: number, max: number): number {
  const raw = process.env[name];
  const v = raw === undefined || raw === '' ? def : Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${name}=${raw}: debe estar entre ${min} y ${max}`);
  return v;
}

function readConfig(): Config {
  return {
    bots: numEnv('STRESS_BOTS', MAX_PLAYERS, 2, MAX_PLAYERS),
    minutes: numEnv('STRESS_MINUTES', AC142.minutes, 1, 60),
    windowS: numEnv('STRESS_WINDOW_S', 60, 5, 60),
    warmupS: numEnv('STRESS_WARMUP_S', 60, 0, 600),
    seed: numEnv('STRESS_SEED', 1, 0, 2 ** 31),
    noiseAbort: process.env.STRESS_NOISE !== 'report'
  };
}

const isOfficial = (c: Config) => c.bots === MAX_PLAYERS && c.minutes === AC142.minutes && c.windowS === 60 && c.warmupS >= 60;
const pad = (n: number) => String(n).padStart(2, '0');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uptime = () => execFileSync('uptime', { encoding: 'utf8' }).trim();
// N de la regla de ruido: los núcleos que da nproc (los que el proceso puede usar); si no hay nproc, los de Node
function cores(): number {
  try {
    const n = Number(execFileSync('nproc', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    if (Number.isInteger(n) && n > 0) return n;
  } catch {
    // sin nproc
  }
  return os.availableParallelism();
}
// La imagen del runner de GitHub (ImageOS e ImageVersion); en otra máquina, «local»
const runnerImage = () => (process.env.ImageOS ? `${process.env.ImageOS} ${process.env.ImageVersion ?? '?'}` : 'local');
const load1 = () => os.loadavg()[0];

function gitSha(): string {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return dirty ? `${sha} (con cambios sin commitear)` : sha;
  } catch {
    return 'desconocido (sin git)';
  }
}

async function main(): Promise<number> {
  const cfg = readConfig();
  for (const f of ['dist/server/index.js', '.next-e2e/BUILD_ID']) {
    if (!fs.existsSync(path.join(ROOT, f))) throw new Error(`Falta ${f}: ejecuta \`npm run build:e2e\` (npm run test:stress ya lo hace)`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = path.join(ROOT, 'qa-artifacts', 'stress', stamp);
  fs.mkdirSync(outDir, { recursive: true });
  const runLog = fs.createWriteStream(path.join(outDir, 'run.log'));
  const log = (msg: string) => {
    console.log(msg);
    if (!runLog.writableEnded) runLog.write(msg + '\n');
  };
  const serverLog = fs.createWriteStream(path.join(outDir, 'server.log'));
  const official = isOfficial(cfg);
  const sha = gitSha();

  log(`AC-142 · ${cfg.bots} bots · ${cfg.minutes} × ${cfg.windowS} s medidos · calentamiento ${cfg.warmupS} s${official ? '' : ' · CORRIDA CORTA (nunca APROBADO)'}`);
  const n = cores();
  const nb = noiseBounds(n);
  log(`SHA ${sha} · node ${process.version} · N ${n} (nproc) · ${os.cpus()[0]?.model ?? '?'} × ${os.cpus().length} · ${(os.totalmem() / 2 ** 30).toFixed(1)} GB · imagen ${runnerImage()}`);
  log(`Regla de ruido con N ${n}: N ≥ ${MIN_CORES}, carga ≤ ${nb.startLoadMax} al arrancar y ≤ ${nb.minuteLoadMax} en cada minuto medido`);

  const noise = { cores: n, startLoad: 0, minuteLoads: [] as number[], controlEldP99: 0 };
  let startWait: LoadWait | null = null; // O-266
  const uptimes: { when: string; uptime: string }[] = [];
  const noteUptime = (when: string) => {
    const u = uptime();
    uptimes.push({ when, uptime: u });
    log(`uptime (${when}): ${u}`);
  };
  const checkStartLoad = (when: string) => {
    noteUptime(when);
    noise.startLoad = Math.max(noise.startLoad, load1());
    if (cfg.noiseAbort && load1() > nb.startLoadMax) throw new NotVerified(`ruido: carga ${load1().toFixed(2)} > ${nb.startLoadMax} (N/2) ${when}; se repite con la máquina más tranquila`);
  };

  let cluster: TempCluster | null = null;
  let server: OwnServer | null = null;
  const bots: Bot[] = [];
  const serverLines: { at: number; m: MetricsLine }[] = [];
  const errorLines: string[] = [];
  let pendingText = '';
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    for (const b of bots) b.stop();
    await server?.kill();
    await cluster?.stop().catch(() => {});
    serverLog.end();
  };
  process.once('SIGINT', () => {
    log('Interrumpido: se cierran los bots, el servidor y Postgres');
    cleanup().finally(() => process.exit(2));
  });

  try {
    if (n < MIN_CORES) throw new NotVerified(`máquina con ${n} núcleos (nproc < ${MIN_CORES}): la corrida no cuenta`);
    // O-266: la carga de 1 min se lee cada ≤ 5 s hasta que es ≤ N/2, como mucho 180 s; la comprobación no cambia
    log(`Esperando a que la carga baje a ≤ ${nb.startLoadMax} (N/2) antes de arrancar el servidor: cada ${START_WAIT_EVERY_MS / 1000} s, como mucho ${START_WAIT_MAX_MS / 1000} s (O-266)`);
    startWait = await waitForQuietLoad(nb.startLoadMax, { load: load1, now: () => performance.now(), sleep });
    log(`Carga al empezar a esperar ${startWait.firstLoad.toFixed(2)} · ${startWait.waitedS} s de espera · arranca con ${startWait.load.toFixed(2)}${startWait.quiet ? '' : ` (sigue > ${nb.startLoadMax} a los ${START_WAIT_MAX_MS / 1000} s)`}`);
    checkStartLoad('antes de arrancar el servidor');
    cluster = await startTempCluster();
    server = await startOwnServer(
      {
        NODE_OPTIONS: '', // sin el cargador de tsx que hereda este proceso: el servidor corre en node pelado, como en Railway
        DATABASE_URL: cluster.url,
        SEA_BATTLE_METRICS_MS: String(cfg.windowS * 1000),
        SEA_BATTLE_GALLEON: '60' // AC-306 (f): con el Galeón del tesoro, el peor caso; con 600 s saldría solo al final de la medida
      },
      (text) => {
        serverLog.write(text);
        const lines = (pendingText + text).split('\n');
        pendingText = lines.pop() ?? '';
        for (const l of lines) {
          if (l.includes('❌')) errorLines.push(l);
          const m = parseMetricsLine(l);
          if (m) serverLines.push({ at: Date.parse(m.at), m });
        }
      }
    );
    log(`Servidor listo en ${server.url} (Postgres temporal, SEA_BATTLE_METRICS_MS=${cfg.windowS * 1000})`);

    // 1. Control: un solo bot quieto en el puerto durante una ventana entera de métricas del servidor
    const W = cfg.windowS * 1000;
    const t0 = performance.now();
    const wallStart = Date.now();
    const wall = (at: number) => wallStart + at;
    const half = Math.floor(cfg.bots / 2);
    for (let i = 0; i < cfg.bots; i++) {
      const id = `stress-${pad(i + 1)}`;
      bots.push(new Bot({ index: i + 1, url: server.url, name: `Bot ${pad(i + 1)}`, userId: `test-${id}`, auth: { testUser: id }, role: i < half ? 'pvp' : 'pve', seed: cfg.seed * 1000 + i, t0 }));
    }
    // #151 (producto, 2026-12-06): cada bot entra con la munición especial en su tope (e2e/stress/seed.ts). La fila va antes del
    // primer bot; la tabla ya la creó la migración del servidor al arrancar
    await seedStressRows(cluster.url, bots.map((b) => b.userId));
    log(`Fila inicial de los ${bots.length} bots (#151): v: 4 con ${STRESS_START_STOCK.calibrated} de calibrada, ${STRESS_START_STOCK.light} de ligera y ${STRESS_START_STOCK.powder} de Pólvora y ${STRESS_START_STOCK.wind} de Viento; el oro y los barcos de un jugador nuevo`);
    const controlBot = bots[0];
    controlBot.quiet = true;
    controlBot.start();
    const controlFrom = Date.now();
    const control = await waitFor(() => serverLines.find((l) => l.m.jugadores === 1 && l.at - l.m.s * 1000 >= controlFrom - 50), 2 * W + 10_000);
    if (!control) throw new NotVerified('el servidor no registró la ventana de control con un bot');
    noise.controlEldP99 = control.m.eld_p99_ms;
    log(`Control con un bot quieto en el puerto (${control.m.s} s): event loop p99 ${control.m.eld_p99_ms} ms, máx ${control.m.eld_max_ms} ms (cota del p99: ${AC142.controlEldP99Ms})`);
    if (cfg.noiseAbort && noise.controlEldP99 > AC142.controlEldP99Ms) throw new NotVerified(`ruido: el control dio p99 ${noise.controlEldP99} ms > ${AC142.controlEldP99Ms}`);
    checkStartLoad('antes de los bots');

    // 2. Los demás bots
    controlBot.quiet = false;
    for (const b of bots.slice(1)) {
      b.start();
      await sleep(JOIN_STAGGER_MS);
    }
    const joinDeadline = performance.now() + JOIN_TIMEOUT_MS;
    while (bots.some((b) => !b.joined) && performance.now() < joinDeadline) await sleep(100);
    if (bots.some((b) => !b.joined)) throw new NotVerified(`solo ${bots.filter((b) => b.joined).length} de ${bots.length} bots entraron en ${JOIN_TIMEOUT_MS / 1000} s`);
    const joinedWall = Date.now();
    // #151: el primer frame de cada bot tiene que traer la fila inicial; si no, la carga no es la decidida
    const firstDeadline = performance.now() + JOIN_TIMEOUT_MS;
    while (bots.some((b) => !b.firstMe) && performance.now() < firstDeadline) await sleep(100);
    const unseeded = bots.filter((b) => b.firstMe?.stock.calibrated !== STRESS_START_STOCK.calibrated || b.firstMe?.stock.light !== STRESS_START_STOCK.light);
    if (unseeded.length) throw new NotVerified(`la fila inicial no llegó al primer frame de ${unseeded.map((b) => b.name).join(', ')}`);
    log(`Primer frame de los ${bots.length}: ${STRESS_START_STOCK.calibrated} de calibrada y ${STRESS_START_STOCK.light} de ligera en todos`);
    log(`${bots.length} bots dentro (${bots.filter((b) => b.role === 'pvp').length} PvP, ${bots.filter((b) => b.role === 'pve').length} PvE); calentamiento`);

    // 3. Medida: empieza en la primera línea del servidor tras el calentamiento
    const startLine = await waitFor(() => serverLines.find((l) => l.m.jugadores > 0 && l.at >= joinedWall + cfg.warmupS * 1000), cfg.warmupS * 1000 + 2 * W + 10_000);
    if (!startLine) throw new NotVerified('el servidor no registró métricas tras el calentamiento');
    const measureStart = startLine.at;
    const measureEnd = measureStart + cfg.minutes * W;
    for (const b of bots) b.armStops();
    const goldAt = new Map<string, GoldAt>(bots.map((b) => [b.userId, { start: b.me?.gold ?? null, swap: null, end: null }])); // #151
    log(`Medida desde ${new Date(measureStart).toISOString()} (${((measureStart - joinedWall) / 1000).toFixed(0)} s de calentamiento)`);

    let roleSwap = false;
    const client21 = { tried: false, full: false, entered: false };
    const swapAt = measureStart + Math.floor(cfg.minutes / 2) * W;
    // #151 (d): las cargas de las 2 especiales de cada bot al cambiar de rol y al acabar la medida
    const specialStock = new Map<string, SpecialStock>(bots.map((b) => [b.userId, { swap: null, end: null }]));
    const swapTimer = setTimeout(() => {
      for (const b of bots) specialStock.get(b.userId)!.swap = specialCharges(b);
      for (const b of bots) goldAt.get(b.userId)!.swap = b.me?.gold ?? null;
      for (const b of bots) b.setRole(b.role === 'pvp' ? 'pve' : 'pvp');
      roleSwap = true;
      log(`Intercambio de roles (${new Date().toISOString()})`);
      if (cfg.bots === MAX_PLAYERS) tryClient21(server!.url).then((r) => Object.assign(client21, r, { tried: true }));
    }, Math.max(0, swapAt - Date.now()));

    // Una línea por minuto con cada métrica, a medida que el servidor registra las suyas
    let harnessCpu = process.cpuUsage();
    let logged = 0;
    const minutesData: { server: MetricsLine; load: number; harnessCpuPct: number }[] = [];
    const deadline = measureEnd + W + 15_000;
    while (logged < cfg.minutes && Date.now() < deadline) {
      const lines = serverLines.filter((l) => l.at > measureStart + 500 && l.at <= measureEnd + 500);
      while (logged < lines.length && logged < cfg.minutes) {
        const cpu = process.cpuUsage(harnessCpu);
        harnessCpu = process.cpuUsage();
        const load = load1();
        noise.minuteLoads.push(load);
        minutesData.push({ server: lines[logged].m, load, harnessCpuPct: ((cpu.user + cpu.system) / 1000 / W) * 100 });
        noteUptime(`minuto ${logged + 1}`);
        log(minuteLine(logged, minutesData[logged], bots, measureStart, W, wall));
        logged++;
      }
      await sleep(250);
    }
    clearTimeout(swapTimer);
    for (const b of bots) specialStock.get(b.userId)!.end = specialCharges(b);
    for (const b of bots) goldAt.get(b.userId)!.end = b.me?.gold ?? null;

    // 4. Al puerto, sin objetivo ni marca (O-257), desconexión y comparación de la BD con el último frame
    for (const b of bots) b.homing = true;
    const homeDeadline = performance.now() + HOME_TIMEOUT_MS;
    while (bots.some((b) => !b.ready) && performance.now() < homeDeadline) await sleep(250);
    const lastMeAt = Date.now();
    const lastMe = new Map<string, PlayerView | null>(bots.map((b) => [b.userId, b.lastMe()]));
    const exits = new Map<string, ExitState>(bots.map((b) => [b.userId, b.exitState()]));
    for (const b of bots) log(exitLine(b, lastMe.get(b.userId) ?? null, exits.get(b.userId)!, lastMeAt));
    for (const b of bots) b.stop();
    await sleep(SETTLE_AFTER_STOP_MS);
    const progress = await compareProgress(cluster.url, lastMe);
    log(`Progreso guardado: ${progress.matched} de ${progress.total} filas iguales al último frame${progress.mismatches.length ? ` (${progress.mismatches.join('; ')})` : ''}${progress.notReady.length ? `; sin último frame, por no estar listos: ${progress.notReady.join(', ')}` : ''}`);
    await sleep(500);
    await cleanup();

    const result = analyze({ cfg, official, sha, bots, minutesData, measureStart, measureEnd, swapAt, W, wall, noise, startWait, uptimes, errorLines, progress, roleSwap, client21, exits, lastMeAt, specialStock, goldAt });
    fs.writeFileSync(path.join(outDir, 'stress.json'), JSON.stringify(result, null, 1));
    fs.writeFileSync(path.join(outDir, 'resumen.md'), summaryMarkdown(result));
    fs.writeFileSync(
      path.join(outDir, 'orders.jsonl'),
      bots.flatMap((b, idx) => b.orders.map((o) => JSON.stringify({ bot: idx + 1, ...o, wall: new Date(wall(o.at)).toISOString(), latencyMs: o.latencyMs === undefined ? undefined : r1(o.latencyMs) }))).join('\n') + '\n'
    );
    log('');
    log(summaryMarkdown(result));
    log(`Artefactos: ${path.relative(ROOT, outDir)}/ (stress.json, resumen.md, orders.jsonl, server.log, run.log)`);
    return result.verdict === 'APROBADO' ? 0 : result.verdict === 'RECHAZADO' ? 1 : 2;
  } catch (err) {
    await cleanup();
    const notVerified = err instanceof NotVerified;
    log(`${notVerified ? 'NO VERIFICADO' : 'ERROR'}: ${(err as Error).message}`);
    fs.writeFileSync(path.join(outDir, 'stress.json'), JSON.stringify({ verdict: 'NO VERIFICADO', reason: (err as Error).message, config: cfg, sha, noise, startWait, uptimes }, null, 1));
    log(`Artefactos: ${path.relative(ROOT, outDir)}/`);
    return 2;
  } finally {
    runLog.end();
  }
}

async function waitFor<T>(get: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = get();
    if (v !== undefined || Date.now() > end) return v;
    await sleep(200);
  }
}

// Cliente 21 (AC-12): con los 20 dentro, intenta entrar y debe recibir «Servidor lleno»
async function tryClient21(url: string): Promise<{ full: boolean; entered: boolean }> {
  const c = ioClient(url, { transports: ['websocket'], reconnection: false, auth: { testUser: 'stress-21' } });
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ full: false, entered: false }), 5000);
      c.on('connect', () => c.emit(C2S.join, { name: 'Bot 21' }));
      c.on(S2C.full, () => {
        clearTimeout(timer);
        resolve({ full: true, entered: false });
      });
      c.on(S2C.welcome, () => {
        clearTimeout(timer);
        resolve({ full: false, entered: true });
      });
    });
  } finally {
    c.disconnect();
  }
}

// O-257: el log de cada bot al guardar su último frame: la hora, si estaba listo, su marca de bajo fuego y su objetivo
function exitLine(b: Bot, me: PlayerView | null, e: ExitState, at: number): string {
  const mark = e.uf === null ? 'sin barco' : e.uf <= e.serverT ? `marca ${r1(e.uf)} s, caducada (servidor ${r1(e.serverT)} s)` : `MARCA ${r1(e.uf)} s, activa (servidor ${r1(e.serverT)} s)`;
  return `Último frame de ${b.name} (${b.userId}) a las ${new Date(at).toISOString()}: ${me ? 'listo' : 'NO LISTO, sin último frame'} · ${mark} · objetivo ${e.target ?? 'ninguno'} · ${e.distance === null ? '—' : `${e.distance} m del puerto`} · velocidad ${e.speed ?? '—'} · ${e.state ?? 'sin barco'}`;
}

// AC-142 con O-257: solo los bots listos dieron último frame; el resto queda fuera de la comparación y se dice
async function compareProgress(url: string, lastMe: Map<string, PlayerView | null>) {
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const { rows } = await db.query('SELECT user_id, state FROM player_progress WHERE user_id = ANY($1)', [[...lastMe.keys()]]);
    const byUser = new Map(rows.map((r) => [r.user_id as string, parseProgress(r.state)]));
    const mismatches: string[] = [];
    const notReady: string[] = [];
    let matched = 0;
    for (const [userId, me] of lastMe) {
      if (!me) {
        notReady.push(userId);
        continue;
      }
      const row = byUser.get(userId);
      const want = progressOf({ gold: me.gold, xp: me.xp, ships: me.ships, activeShip: me.activeShip, families: me.families, family: me.family, stock: me.stock });
      if (row && progressKey(row) === progressKey(want)) matched++;
      else mismatches.push(`${userId}: BD ${row ? `${row.gold} de oro, ${row.activeShip}` : 'sin fila'} frente a frame ${want.gold} de oro, ${want.activeShip}`);
    }
    return { matched, ready: lastMe.size - notReady.length, total: lastMe.size, mismatches, notReady };
  } finally {
    await db.end();
  }
}

// ---- Por minuto ----

function windowOf(bots: Bot[], measureStart: number, W: number, wall: (at: number) => number, w: number) {
  const from = measureStart + w * W;
  const inWin = (at: number) => wall(at) >= from && wall(at) < from + W;
  const orders = bots.flatMap((b) => b.orders).filter((o) => inWin(o.at));
  const responded = orders.filter((o) => o.outcome === 'respondida' || o.outcome === 'rechazada');
  const perBot = bots.map((b) => {
    const frames = b.framesAt.filter(inWin).length;
    const bytes = b.framesAt.reduce((a, at, i) => a + (inWin(at) ? b.frameBytes[i] : 0), 0);
    return { msgs: frames / (W / 1000), kbps: bytes / 1024 / (W / 1000), fired: b.volleysAt.some(inWin) };
  });
  return {
    orders: responded.length,
    latency: summarize(responded.map((o) => o.latencyMs!)),
    lost: orders.filter((o) => o.outcome === 'perdida').length,
    rejected: orders.filter((o) => o.outcome === 'rechazada').length,
    worstMsgs: Math.max(...perBot.map((p) => p.msgs)),
    worstKbps: Math.max(...perBot.map((p) => p.kbps)),
    firing: perBot.filter((p) => p.fired).length,
    pvp: bots.reduce((n, b) => n + b.pvpDeathsAt.filter(inWin).length, 0),
    npc: bots.reduce((n, b) => n + b.npcKillsAt.filter(inWin).length, 0),
    purchases: bots.reduce((n, b) => n + b.purchasesAt.filter(inWin).length, 0)
  };
}

function minuteLine(w: number, d: { server: MetricsLine; load: number; harnessCpuPct: number }, bots: Bot[], measureStart: number, W: number, wall: (at: number) => number): string {
  const s = d.server;
  const b = windowOf(bots, measureStart, W, wall, w);
  return (
    `[min ${pad(w + 1)}] servidor: ticks ${s.ticks} (perdidos ${s.perdidos}) · step p99 ${s.step_p99_ms} ms · loop p99 ${s.eld_p99_ms} / máx ${s.eld_max_ms} ms · ELU ${s.elu} · CPU ${s.cpu_pct} % · heap mín ${s.heap_min_mb} MB · RSS mín ${s.rss_min_mb} MB · heapTotal ${s.heap_total_mb} MB · externa mín ${s.external_min_mb} MB` +
    ` | bots: órdenes ${b.orders} (p95 ${b.latency ? r1(b.latency.p95) : '—'}, máx ${b.latency ? r1(b.latency.max) : '—'} ms; perdidas ${b.lost}, rechazadas ${b.rejected}) · peor bot ${r2(b.worstMsgs)} msg/s, ${r2(b.worstKbps)} KB/s · disparan ${b.firing}/${bots.length} · hundidos PvP ${b.pvp}, NPC ${b.npc} · compras ${b.purchases}` +
    ` | carga ${d.load.toFixed(2)} · CPU de los bots ${d.harnessCpuPct.toFixed(1)} %`
  );
}

// ---- Análisis ----

// #151 (d): las cargas de calibrada y de ligera de un bot; null sin frame propio
interface SpecialCharges {
  calibrated: number;
  light: number;
}
interface SpecialStock {
  swap: SpecialCharges | null;
  end: SpecialCharges | null;
}
// #151: el oro de un bot al empezar la medida, al cambiar de rol y al acabarla; null sin frame propio
interface GoldAt {
  start: number | null;
  swap: number | null;
  end: number | null;
}
const specialCharges = (b: Bot): SpecialCharges | null => (b.me ? { calibrated: b.me.stock.calibrated, light: b.me.stock.light } : null);

interface AnalyzeInput {
  cfg: Config;
  official: boolean;
  sha: string;
  bots: Bot[];
  minutesData: { server: MetricsLine; load: number; harnessCpuPct: number }[];
  measureStart: number;
  measureEnd: number;
  swapAt: number; // #151 (d): el cambio de rol, que parte la medida en 2 mitades
  W: number;
  wall: (at: number) => number;
  noise: Measured['noise'];
  startWait: LoadWait | null; // O-266
  uptimes: { when: string; uptime: string }[];
  errorLines: string[];
  progress: { matched: number; ready: number; total: number; mismatches: string[]; notReady: string[] };
  roleSwap: boolean;
  client21: { tried: boolean; full: boolean; entered: boolean };
  exits: Map<string, ExitState>;
  lastMeAt: number;
  specialStock: Map<string, SpecialStock>;
  goldAt: Map<string, GoldAt>;
}

type Result = ReturnType<typeof analyze>;

function analyze(i: AnalyzeInput) {
  const { bots, measureStart, measureEnd, W, wall } = i;
  const inRun = (o: OrderRecord) => wall(o.at) >= measureStart && wall(o.at) < measureEnd;
  const orders = bots.flatMap((b) => b.orders).filter(inRun);
  const responded = orders.filter((o) => o.outcome === 'respondida' || o.outcome === 'rechazada');
  const response = summarize(responded.map((o) => o.latencyMs!));
  const seconds = (measureEnd - measureStart) / 1000;
  const n = i.cfg.minutes;
  const perBot = bots.map((b) => {
    const at = b.framesAt.map(wall);
    const frames = bucket(at, measureStart, W, n);
    const bytes = bucket(at, measureStart, W, n, b.frameBytes);
    const volleys = bucket(b.volleysAt.map(wall), measureStart, W, n);
    const own = b.orders.filter(inRun);
    const kinds = ['attack', 'repair', 'respawn', 'buy', 'moveTo'] as const;
    // O-259: intenciones y rechazos de los pertrechos en los 10 min medidos
    const stores = b.storesSent.filter((x) => wall(x.at) >= measureStart && wall(x.at) < measureEnd);
    const refusals = b.storesRefusals.filter((x) => wall(x.at) >= measureStart && wall(x.at) < measureEnd);
    const countBy = <T>(list: T[], key: (x: T) => string) => list.reduce<Record<string, number>>((acc, x) => ({ ...acc, [key(x)]: (acc[key(x)] ?? 0) + 1 }), {});
    return {
      bot: b.name,
      finalRole: b.role,
      joinMs: b.joinMs === null ? null : r1(b.joinMs),
      messagesPerSecond: r2(frames.reduce((a, x) => a + x, 0) / seconds),
      kbPerSecond: r2(bytes.reduce((a, x) => a + x, 0) / 1024 / seconds),
      worstMinuteMessagesPerSecond: r2(Math.max(...frames) / (W / 1000)),
      worstMinuteKbPerSecond: r2(Math.max(...bytes) / 1024 / (W / 1000)),
      firingMinutes: volleys.filter((v) => v > 0).length,
      // O-265, criterio 3: los huecos de ≥ 90 s sin órdenes medidas que empiezan con un repair, en los 10 min medidos
      repairGaps: repairGaps(b.orders.map((o) => ({ kind: o.kind, at: wall(o.at) })), measureStart, measureEnd).map((g) => ({ at: new Date(g.at).toISOString(), s: Math.round(g.ms / 1000), next: g.next })),
      ordersPerSecond: r2(b.sentAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length / seconds),
      overBucket: b.overBucket,
      measured: Object.fromEntries(
        kinds.map((k) => {
          const list = own.filter((o) => o.kind === k);
          const c = (x: OrderRecord['outcome']) => list.filter((o) => o.outcome === x).length;
          return [k, { respondida: c('respondida'), rechazada: c('rechazada'), perdida: c('perdida'), anulada: c('anulada'), excedeCubeta: c('excede-cubeta') }];
        })
      ),
      ruleRejections: b.ruleRejections,
      unknownRejections: b.unknownRejections, // AC-280 d: avisos que el bot no sabe leer
      stores: {
        use: stores.filter((x) => (x.kind === 'usePower' || x.kind === 'selectAmmo') && !x.forced).length, // O-259: sin la forzada
        intents: stores.length,
        usePower: stores.filter((x) => x.kind === 'usePower' && !x.forced).length,
        // Producto (oficial del #137): los usos en combate y los de fuera (el Viento del de PvE al navegar), por separado
        usePowerCombat: stores.filter((x) => x.kind === 'usePower' && !x.forced && x.combat !== false).length,
        usePowerNav: stores.filter((x) => x.kind === 'usePower' && !x.forced && x.combat === false).length,
        forcedUsePower: stores.filter((x) => x.forced).length,
        selectAmmo: stores.filter((x) => x.kind === 'selectAmmo').length,
        buy: stores.filter((x) => x.kind === 'buy').length,
        // O-303 (QA-105): las compras de Viento respondidas y los Vientos al navegar que no salieron por no tener cargas
        windPurchases: b.windPurchasesAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length,
        windWithoutCharges: b.windWithoutChargesAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length,
        ammoPurchases: b.ammoPurchasesAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length, // #151 (H1)
        byId: countBy(stores, (x) => `${x.kind}:${x.id}`),
        specialVolleys: b.specialVolleysAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length,
        refusals: refusals.length,
        refusalsByKey: countBy(refusals, (x) => x.key)
      },
      // #151 (d): por mitad (antes y después del cambio de rol), los usos (sin la forzada), los combates empezados (su objetivo
      // pasa de ninguno a uno), las andanadas especiales y las compras de munición; y las cargas de las 2 especiales al cambiar
      // de rol y al acabar la medida
      halves: [
        [measureStart, i.swapAt],
        [i.swapAt, measureEnd]
      ].map(([from, to]) => {
        const inHalf = (t: number) => t >= from && t < to;
        const used = b.storesSent.filter((x) => inHalf(wall(x.at)) && !x.forced);
        return {
          use: used.filter((x) => x.kind === 'usePower' || x.kind === 'selectAmmo').length,
          usePower: used.filter((x) => x.kind === 'usePower').length,
          selectAmmo: used.filter((x) => x.kind === 'selectAmmo').length,
          combats: b.combatsAt.map(wall).filter(inHalf).length,
          specialVolleys: b.specialVolleysAt.map(wall).filter(inHalf).length,
          ammoPurchases: b.ammoPurchasesAt.map(wall).filter(inHalf).length,
          goldEarned: b.goldEarned.filter((g) => inHalf(wall(g.at))).reduce((a, g) => a + g.gold, 0) // #151
        };
      }),
      specialStock: i.specialStock.get(b.userId) ?? { swap: null, end: null },
      goldAt: i.goldAt.get(b.userId) ?? { start: null, swap: null, end: null }, // #151
      lastMe: { at: new Date(i.lastMeAt).toISOString(), ...i.exits.get(b.userId)! }, // O-257
      pvpDeaths: b.pvpDeathsAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length,
      npcKills: b.npcKillsAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length,
      purchases: b.purchasesAt.map(wall).filter((t) => t >= measureStart && t < measureEnd).length,
      disconnects: b.disconnects.map((d) => ({ at: new Date(wall(d.at)).toISOString(), reason: d.reason })),
      unsavedFrames: b.unsavedAt.length,
      connectErrors: b.connectErrors,
      gold: b.me?.gold ?? null
    };
  });
  // AC-306 (f): el Galeón se envía a todos, así que basta el bot que más frames recibió
  const witness = bots.reduce((a, b) => (b.framesAt.length > a.framesAt.length ? b : a));
  const galleon = galleonPresence(witness.galleons.map((g) => ({ id: g.id, from: wall(g.from), to: wall(g.to) })), measureStart, W, n);
  const minutes: ServerMinute[] = i.minutesData.map((d) => ({
    lostTicks: d.server.perdidos,
    eldP99: d.server.eld_p99_ms,
    eldMax: d.server.eld_max_ms,
    stepP99: d.server.step_p99_ms,
    elu: d.server.elu,
    heapMinMb: d.server.heap_min_mb,
    rssMinMb: d.server.rss_min_mb,
    heapTotalMb: d.server.heap_total_mb,
    externalMinMb: d.server.external_min_mb,
    cpuPct: d.server.cpu_pct
  }));
  const measured: Measured = {
    noise: i.noise,
    response: response && { n: response.n, p95: response.p95, max: response.max },
    lostOrders: orders.filter((o) => o.outcome === 'perdida').length,
    disconnects: perBot.reduce((a, b) => a + b.disconnects.length, 0),
    client21: { tried: i.client21.tried, full: i.client21.full },
    minutes,
    messagesPerSecond: Math.max(...perBot.map((b) => b.messagesPerSecond)),
    kbPerSecond: Math.max(...perBot.map((b) => b.kbPerSecond)),
    errorLines: i.errorLines.length,
    unsavedFrames: perBot.reduce((a, b) => a + b.unsavedFrames, 0),
    unknownRejections: sumUnknownRejections(perBot),
    progress: { matched: i.progress.matched, ready: i.progress.ready, total: i.progress.total },
    load: {
      pvpSinkings: perBot.reduce((a, b) => a + b.pvpDeaths, 0),
      npcSinkings: perBot.reduce((a, b) => a + b.npcKills, 0),
      purchases: perBot.reduce((a, b) => a + b.purchases, 0),
      minFiringMinutes: Math.min(...perBot.map((b) => b.firingMinutes)),
      roleSwap: i.roleSwap,
      minStoresUse: Math.min(...perBot.map((b) => b.stores.use)),
      minSpecialVolleys: Math.min(...perBot.map((b) => b.stores.specialVolleys)),
      storesRefusals: perBot.reduce((a, b) => a + b.stores.refusals, 0),
      storesRefusalKeys: new Set(perBot.flatMap((b) => Object.keys(b.stores.refusalsByKey))).size,
      galleonMinutes: galleon.windows
    }
  };
  const ev = evaluate(measured, AC142);
  let verdict = ev.verdict;
  let reason = ev.reason;
  if (!i.official && verdict !== 'RECHAZADO') {
    verdict = 'NO VERIFICADO';
    reason = `corrida corta, no es la del AC${reason ? ` (${reason})` : ''}`;
  }
  const botMinutes = (bots.length * seconds) / 60;
  return {
    version: 2,
    ac: 'AC-142',
    startStock: STRESS_START_STOCK, // #151: la fila inicial de cada bot (e2e/stress/seed.ts)
    startedAt: new Date(measureStart).toISOString(),
    sha: i.sha,
    config: i.cfg,
    official: i.official,
    environment: { node: process.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model ?? '?', cpus: os.cpus().length, cores: i.noise.cores, memGb: r1(os.totalmem() / 2 ** 30), runnerImage: runnerImage() },
    verdict,
    reason,
    noise: ev.noise,
    startWait: i.startWait, // O-266
    checks: ev.checks,
    load: ev.load,
    measured: { ...measured, response: roundSummary(response) },
    // Ritmos por bot y minuto, para extrapolar los mínimos de carga desde una corrida corta
    rates: {
      pvpSinkingsPerBotMinute: r2(measured.load.pvpSinkings / botMinutes),
      npcSinkingsPerBotMinute: r2(measured.load.npcSinkings / botMinutes),
      purchasesPerBotMinute: r2(measured.load.purchases / botMinutes),
      ordersPerBotSecond: r2(perBot.reduce((a, b) => a + b.ordersPerSecond, 0) / bots.length),
      maxOrdersPerBotSecond: Math.max(...perBot.map((b) => b.ordersPerSecond))
    },
    // Anuladas (O1): el servidor aceptó el attack y una regla lo terminó en el tick siguiente, sin aviso (O-26); van aparte,
    // con su motivo, y no entran ni en la respuesta ni en las perdidas
    cancelled: {
      total: orders.filter((o) => o.outcome === 'anulada').length,
      reasons: orders.filter((o) => o.outcome === 'anulada').reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.reason ?? '?']: (acc[o.reason ?? '?'] ?? 0) + 1 }), {})
    },
    galleon, // AC-306 (f)
    uptimes: i.uptimes,
    errorLines: i.errorLines.slice(0, 50),
    progressMismatches: i.progress.mismatches,
    progressNotReady: i.progress.notReady,
    client21: i.client21,
    perMinute: i.minutesData.map((d, w) => {
      const b = windowOf(bots, measureStart, W, wall, w);
      return {
        minute: w + 1,
        server: d.server,
        load1: r2(d.load),
        harnessCpuPct: r1(d.harnessCpuPct),
        bots: { ...b, latency: roundSummary(b.latency), worstMsgs: r2(b.worstMsgs), worstKbps: r2(b.worstKbps) }
      };
    }),
    bots: perBot,
    // #151, cierre de H1 (producto, 2026-12-06): dato, no veredicto de AC-142
    h1Closure: h1Closure(perBot.map((b) => b.halves))
  };
}

function summaryMarkdown(r: Result): string {
  const fmt = (s: Summary | null | undefined) => (s ? `p50 ${s.p50} · p95 ${s.p95} · p99 ${s.p99} · máx ${s.max} ms (n ${s.n})` : '—');
  const row = (c: { label: string; value: number; op: string; limit: number; pass: boolean }) => `| ${c.label} | ${c.value} | ${c.op} ${c.limit} | ${c.pass ? 'ok' : 'FUERA'} |`;
  const lines = [
    `# Estrés del servidor (AC-142) — ${r.verdict}`,
    '',
    `${r.startedAt} · SHA ${r.sha} · node ${r.environment.node} · ${r.config.bots} bots · ${r.config.minutes} × ${r.config.windowS} s${r.official ? '' : ' · corrida corta'}`,
    `Máquina: N ${r.environment.cores} (nproc) · ${r.environment.cpu} × ${r.environment.cpus} · ${r.environment.memGb} GB · imagen ${r.environment.runnerImage}`,
    r.reason ? `Motivo: ${r.reason}` : '',
    '',
    '## Ruido de la máquina',
    '',
    '| Criterio | Valor | Cota | |',
    '|---|---|---|---|',
    ...r.noise.map(row),
    '',
    r.startWait
      ? `Espera de la carga antes de arrancar (O-266): ${r.startWait.firstLoad.toFixed(2)} al empezar, ${r.startWait.waitedS} s de espera, arranca con ${r.startWait.load.toFixed(2)} (cota N/2 = ${noiseBounds(r.environment.cores).startLoadMax}; lee cada ${START_WAIT_EVERY_MS / 1000} s, como mucho ${START_WAIT_MAX_MS / 1000} s).`
      : '',
    '',
    '## Cotas',
    '',
    '| Criterio | Valor | Cota | |',
    '|---|---|---|---|',
    ...r.checks.map(row),
    '',
    `Respuesta a una orden: ${fmt(r.measured.response)}. Cliente 21: ${r.client21.tried ? (r.client21.full ? '«Servidor lleno»' : r.client21.entered ? 'ENTRÓ' : 'sin respuesta') : 'no se intentó'}.`,
    `Anuladas (no cuentan en la respuesta ni como perdidas): ${r.cancelled.total}${r.cancelled.total ? ` (${Object.entries(r.cancelled.reasons).map(([k, n]) => `${k}: ${n}`).join(' · ')})` : ''}.`,
    '',
    '## Carga (el «dado»)',
    '',
    '| Criterio | Valor | Mínimo | |',
    '|---|---|---|---|',
    ...r.load.map(row),
    '',
    `Galeón del tesoro (SEA_BATTLE_GALLEON=60, AC-306 f): ${r.galleon.galleons} salieron o seguían a flote en la medida, ${r.galleon.afloatS} s a flote, en ${r.galleon.windows} de ${r.config.minutes} minutos.`,
    '',
    `Ritmos por bot y minuto: hundimientos PvP ${r.rates.pvpSinkingsPerBotMinute}, de NPC ${r.rates.npcSinkingsPerBotMinute}, compras ${r.rates.purchasesPerBotMinute}; órdenes por bot y segundo ${r.rates.ordersPerBotSecond} (el que más, ${r.rates.maxOrdersPerBotSecond}).`,
    '',
    '## Por minuto',
    '',
    '| Min | Ticks (perdidos) | step p99 | loop p99 / máx | ELU | CPU % | heap mín | RSS mín | heapTotal | externa mín | Órdenes | p95 / máx | Perdidas | Peor msg/s | Peor KB/s | Disparan | PvP | NPC | Compras | Carga |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...r.perMinute.map(
      (m) =>
        `| ${m.minute} | ${m.server.ticks} (${m.server.perdidos}) | ${m.server.step_p99_ms} | ${m.server.eld_p99_ms} / ${m.server.eld_max_ms} | ${m.server.elu} | ${m.server.cpu_pct} | ${m.server.heap_min_mb} | ${m.server.rss_min_mb} | ${m.server.heap_total_mb} | ${m.server.external_min_mb} | ${m.bots.orders} | ${m.bots.latency ? `${m.bots.latency.p95} / ${m.bots.latency.max}` : '—'} | ${m.bots.lost} | ${m.bots.worstMsgs} | ${m.bots.worstKbps} | ${m.bots.firing} | ${m.bots.pvp} | ${m.bots.npc} | ${m.bots.purchases} | ${m.load1} |`
    ),
    '',
    '## Por bot',
    '',
    `Huecos de ≥ ${REPAIR_GAP_MS / 1000} s sin órdenes medidas que empiezan con un repair (O-265, criterio 3; «fin» si no hubo otra orden antes del final de la ventana): ${r.bots.reduce((a, b) => a + b.repairGaps.length, 0)} en total.`,
    '',
    '| Bot | Rol final | msg/s | KB/s | Min. con disparos | Huecos tras repair | Hundido por jugador | NPC hundidos | Compras | Excede cubeta | Desc. | Oro |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...r.bots.map(
      (b) =>
        `| ${b.bot} | ${b.finalRole} | ${b.messagesPerSecond} | ${b.kbPerSecond} | ${b.firingMinutes} | ${b.repairGaps.length ? b.repairGaps.map((g) => `${g.s} s → ${g.next}`).join(', ') : '0'} | ${b.pvpDeaths} | ${b.npcKills} | ${b.purchases} | ${b.overBucket} | ${b.disconnects.length} | ${b.gold ?? '—'} |`
    ),
    '',
    '## Pertrechos por bot (O-259) y último frame (O-257)',
    '',
    'En los 10 min medidos. Uso: usePower y selectAmmo, sin el usePower rechazado a propósito (como mucho 1 por minuto); el usePower, en combate o navegando (el Viento del de PvE sin objetivo atacado, a más de 150 m de su destino). Viento: las compras de Viento respondidas (el de PvE lo repone, como el de PvP, con los 200 de los 2 lotes: O-303 se retiró en el #151) y los Vientos al navegar que no salieron por no tener cargas (como mucho 1 cada 5 s). Rechazos D146: los de los pertrechos que el bot reconoce con refusalOf, sin «Tu barco no está a flote». Último frame: la marca de bajo fuego y el objetivo al guardarlo.',
    '',
    `Total de los ${r.bots.length}: ${r.measured.load.storesRefusals} rechazos de D146 reconocidos, de ${r.measured.load.storesRefusalKeys} claves (${Object.entries(r.bots.reduce<Record<string, number>>((acc, b) => { for (const [k, n] of Object.entries(b.stores.refusalsByKey)) acc[k] = (acc[k] ?? 0) + n; return acc; }, {})).map(([k, n]) => `${k} ${n}`).join(', ') || '—'}); avisos desconocidos ${r.measured.unknownRejections}.`,
    '',
    '| Bot | Uso | usePower en combate | usePower navegando | selectAmmo | A propósito | buy | Compras de Viento | Viento sin cargas | Andanadas especiales | Rechazos D146 | Desconocidos | Último frame | Marca (s) / servidor (s) | Objetivo |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...r.bots.map(
      (b) =>
        `| ${b.bot} | ${b.stores.use} | ${b.stores.usePowerCombat} | ${b.stores.usePowerNav} | ${b.stores.selectAmmo} | ${b.stores.forcedUsePower} | ${b.stores.buy} | ${b.stores.windPurchases} | ${b.stores.windWithoutCharges} | ${b.stores.specialVolleys} | ${b.stores.refusals}${b.stores.refusals ? ` (${Object.entries(b.stores.refusalsByKey).map(([k, n]) => `${k} ${n}`).join(', ')})` : ''} | ${Object.values(b.unknownRejections).reduce((a, n) => a + n, 0)} | ${b.lastMe.ready ? 'listo' : 'NO LISTO'} | ${b.lastMe.uf === null ? '—' : r1(b.lastMe.uf)} / ${r1(b.lastMe.serverT)} | ${b.lastMe.target ?? 'ninguno'} |`
    ),
    '',
    ...halvesMarkdown(r)
  ];
  return lines.filter((l, idx) => l !== '' || lines[idx - 1] !== '').join('\n') + '\n';
}

// #151 (d): los pertrechos de cada bot por mitad, y las cargas de las 2 especiales al cambiar de rol y al final
function halvesMarkdown(r: Result): string[] {
  const h = Math.floor(r.config.minutes / 2);
  const [a, b] = [`1-${h}`, `${h + 1}-${r.config.minutes}`];
  const pair = (x: Result['bots'][number], k: keyof Result['bots'][number]['halves'][number]) => `${x.halves[0][k]} / ${x.halves[1][k]}`;
  const charges = (c: SpecialCharges | null) => (c ? `${c.calibrated} / ${c.light}` : '—');
  const started = (x: Result['bots'][number]) => (r.measured.load.roleSwap ? (x.finalRole === 'pvp' ? 'pve' : 'pvp') : x.finalRole);
  return [
    '## Pertrechos por mitad (#151)',
    '',
    `Mitades: los minutos ${a} y ${b} medidos; el rol cambia entre las 2. Uso: usePower y selectAmmo, sin el usePower rechazado a propósito. Combates empezados: el objetivo del bot pasa de ninguno a uno en sus frames. Cargas: calibrada / ligera al cambiar de rol y al acabar la medida.`,
    '',
    `Fila inicial de cada bot (#151): ${r.startStock.calibrated} de calibrada, ${r.startStock.light} de ligera, ${r.startStock.powder} de Pólvora y ${r.startStock.wind} de Viento.`,
    '',
    `**Cierre del cambio** (producto, 2026-12-06; dato, no veredicto de AC-142): andanadas especiales de los ${r.bots.length}: ${r.h1Closure.specialVolleys[0]} en los minutos ${a} y ${r.h1Closure.specialVolleys[1]} en los ${b}, **${r.h1Closure.secondHalfPct === null ? '—' : `${r.h1Closure.secondHalfPct} %`}** de la 1.ª mitad (≥ 50 %). Bots con ≥ 1 compra de munición: ${r.h1Closure.botsWithAmmoPurchase} de ${r.bots.length} (dato). Oro ganado por los ${r.bots.length}: ${r.bots.reduce((s, x) => s + x.halves[0].goldEarned, 0)} en los minutos ${a} y ${r.bots.reduce((s, x) => s + x.halves[1].goldEarned, 0)} en los ${b}.`,
    '',
    `| Bot | Empieza en | Uso ${a} / ${b} | usePower ${a} / ${b} | selectAmmo ${a} / ${b} | Combates empezados ${a} / ${b} | Andanadas especiales ${a} / ${b} | Compras de munición ${a} / ${b} | Cargas al cambiar de rol | Cargas al final | Oro ganado ${a} / ${b} | Oro al empezar / al cambiar / al final |`,
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...r.bots.map(
      (x) =>
        `| ${x.bot} | ${started(x)} | ${pair(x, 'use')} | ${pair(x, 'usePower')} | ${pair(x, 'selectAmmo')} | ${pair(x, 'combats')} | ${pair(x, 'specialVolleys')} | ${pair(x, 'ammoPurchases')} | ${charges(x.specialStock.swap)} | ${charges(x.specialStock.end)} | ${pair(x, 'goldEarned')} | ${x.goldAt.start ?? '—'} / ${x.goldAt.swap ?? '—'} / ${x.goldAt.end ?? '—'} |`
    )
  ];
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(2);
  }
);
