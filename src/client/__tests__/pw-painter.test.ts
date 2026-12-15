/** @jest-environment jsdom */
// O-333, arreglo T (BACKLOG «O-333 antes del 1.er punto…», §4, condición 1): los pintores de los pertrechos (las 4 ranuras de
// la barra, Viento y Pólvora táctiles y el botón Munición) no corren en cada frame si no hay un temporizador en marcha.
// - Con las entradas quietas, 0 llamadas a los pintores después del 1.er frame.
// - Con un poder activo o en enfriamiento, 1 llamada por frame a los pintores de ese poder.
// - Si cambia el `player` del store, el `pw` propio o la munición, el pintor repinta como tarde en el frame siguiente.
// GameClient real con frames sintéticos (el socket no se conecta), el store real y un DOM de jsdom. El ticker es uno propio
// por pintor, con la forma del de hud-logic.ts (un Set que se recorre en cada frame), para contar las llamadas de cada uno
import { AmmoId, NORMAL_AMMO, POWER_COOLDOWN, POWER_DURATION, StockId } from '../../game/constants';
import { S2C } from '../../game/protocol';
import type { PlayerView, ShipSnapshot, Welcome } from '../../game/types';
import { GameClient } from '../game-client';
import { MeHud, useHud } from '../hud-store';
import { AMMO_ICONS, mountAmmoButtonPainter, mountPwPainter } from '../pw-painter';

const ME = 'me';
const FULL: ShipSnapshot = { id: ME, k: 'player', c: 'sloop', n: 'Yo', o: 'u1', x: 0, z: 0, h: 0, s: 0, hp: 800, mhp: 800, st: 'alive', t: null, r: false, pu: 0 };
const FRAME_MS = 1000 / 60;
const SERVER_EVERY = 6; // un frame del servidor cada 6 frames de pantalla: 10 Hz a 60 fps

type Stock = Record<StockId, number>;
const playerOf = (p: { stock?: Partial<Stock>; cd?: PlayerView['cd']; am?: AmmoId; gold?: number } = {}): PlayerView =>
  ({ shipId: ME, gold: p.gold ?? 100, stock: { wind: 1, powder: 1, calibrated: 20, light: 20, ...p.stock }, cd: p.cd ?? {}, am: p.am ?? NORMAL_AMMO }) as PlayerView;
const meOf = (state: MeHud['state'] = 'alive', hp = 800): MeHud => ({ shipId: ME, state, hp, maxHp: 800 }) as MeHud;

// El ticker del HUD (hud-logic.ts, addTicker), uno por pintor: cuenta cuántas veces llama al suyo
class CountingTicker {
  private readonly ticks = new Set<(now: number) => void>();
  calls = 0;
  readonly add = (tick: (now: number) => void) => {
    this.ticks.add(tick);
    return () => {
      this.ticks.delete(tick);
    };
  };
  frame(now: number): void {
    this.ticks.forEach((t) => {
      this.calls++;
      t(now);
    });
  }
}

const PAINTERS = ['wind', 'powder', 'calibrated', 'light', 'm-wind', 'm-powder', 'm-ammo'] as const;
type Painter = (typeof PAINTERS)[number];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  parent?.appendChild(e);
  return e;
}

// Lo que monta el HUD: las 4 ranuras de la barra (ActionBar) y los 3 botones táctiles (MobileButtons), con sus nodos
function setup() {
  let clock = 1000;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  const client = new GameClient({ url: 'http://localhost:1', auth: async () => ({}) });
  jest.spyOn(client.socket, 'emit').mockImplementation(() => client.socket);
  const deliver = (event: string, payload: unknown) => client.socket.listeners(event).forEach((l) => l(payload));
  const offPlayer = client.onPlayer((player) => useHud.setState({ player })); // como GameApp
  deliver(S2C.welcome, { playerId: 'u1', shipId: ME, time: 10, snapshotRate: 10 } as Partial<Welcome>);
  const serverTime = () => client.serverTime(clock);
  // Un frame del servidor en el instante de ahora: el barco propio (deltas) y, si cambia, la vista privada
  const server = (ship: Partial<ShipSnapshot> = {}, me?: PlayerView, full = false) =>
    deliver(S2C.frame, { t: serverTime(), ...(full ? { full: true } : {}), s: [{ id: ME, ...(full ? FULL : {}), ...ship }], ...(me ? { me } : {}) });
  useHud.setState({ me: meOf(), player: null });
  server({}, playerOf(), true);

  const tickers = Object.fromEntries(PAINTERS.map((p) => [p, new CountingTicker()])) as Record<Painter, CountingTicker>;
  const nodes: Record<string, HTMLButtonElement> = {};
  const unmount: (() => void)[] = [];
  for (const kind of ['wind', 'powder', 'calibrated', 'light'] as const) {
    const root = el('button');
    const sweep = el('span', root);
    const stock = el('span', root);
    const count = el('span', root);
    nodes[kind] = root;
    unmount.push(mountPwPainter(kind, client, { root: { current: root }, sweep: { current: sweep }, stock: { current: stock }, count: { current: count } }, tickers[kind].add));
  }
  for (const kind of ['wind', 'powder'] as const) {
    const root = el('button');
    const stock = el('span', root);
    const count = el('span', root);
    nodes[`m-${kind}`] = root;
    unmount.push(mountPwPainter(kind, client, { root: { current: root }, stock: { current: stock }, count: { current: count } }, tickers[`m-${kind}`].add));
  }
  {
    const root = el('button');
    for (const kind of AMMO_ICONS) el('span', root).dataset.ammoIcon = kind;
    const label = el('span', root);
    const stock = el('span', root);
    nodes['m-ammo'] = root;
    unmount.push(mountAmmoButtonPainter(client, { root: { current: root }, label: { current: label }, stock: { current: stock } }, tickers['m-ammo'].add));
  }

  let frames = 0;
  // Un frame de pantalla: avanza el reloj, cada 6 frames llega uno del servidor con el barco moviéndose (sin cambiar nada de
  // los pertrechos) y el ticker llama a los pintores. Devuelve las llamadas de cada pintor en este frame
  const frame = (): Record<Painter, number> => {
    clock += FRAME_MS;
    frames++;
    if (frames % SERVER_EVERY === 0) server({ x: frames / 10 });
    const before = PAINTERS.map((p) => tickers[p].calls);
    for (const p of PAINTERS) tickers[p].frame(clock);
    return Object.fromEntries(PAINTERS.map((p, i) => [p, tickers[p].calls - before[i]])) as Record<Painter, number>;
  };
  // n frames: la suma de las llamadas de cada pintor
  const run = (n: number): Record<Painter, number> => {
    const sum = Object.fromEntries(PAINTERS.map((p) => [p, 0])) as Record<Painter, number>;
    for (let i = 0; i < n; i++) {
      const f = frame();
      for (const p of PAINTERS) sum[p] += f[p];
    }
    return sum;
  };
  const done = () => {
    unmount.forEach((u) => u());
    offPlayer();
    client.dispose();
    jest.restoreAllMocks();
  };
  return { client, server, serverTime, nodes, frame, run, done };
}

const zeros = Object.fromEntries(PAINTERS.map((p) => [p, 0]));
const each = (n: number, only?: readonly Painter[]) => Object.fromEntries(PAINTERS.map((p) => [p, !only || only.includes(p) ? n : 0]));

let rig: ReturnType<typeof setup>;
beforeEach(() => {
  rig = setup();
});
afterEach(() => rig.done());

describe('O-333 (arreglo T): con las entradas quietas, los pintores no corren', () => {
  test('0 llamadas a los 7 pintores después del 1.er frame, en 10 s con el barco moviéndose y el `me` del HUD cambiando', () => {
    const { nodes, frame, run } = rig;
    // Lo que pintaron al montarse
    expect(nodes.wind.dataset.stock).toBe('1');
    expect(nodes.wind.querySelectorAll('span')[1].textContent).toBe('×1');
    expect(nodes.calibrated.getAttribute('aria-pressed')).toBe('false');
    expect(nodes['m-ammo'].dataset.ammo).toBe(NORMAL_AMMO);
    const first = frame();
    for (const p of PAINTERS) expect(first[p]).toBeLessThanOrEqual(1);
    expect(run(300)).toEqual(zeros);
    // El `me` del HUD cambia a ≤ 10 Hz (la vida, la acción) sin cambiar si está a flote: no es una entrada de los pertrechos
    useHud.setState({ me: meOf('alive', 700) });
    expect(run(299)).toEqual(zeros);
  });
});

describe('O-333 (arreglo T): con un poder activo o en enfriamiento, 1 llamada por frame a sus pintores', () => {
  test('el Viento activo 15 s y en enfriamiento hasta los 45 s: 1 por frame a la ranura y al botón del Viento, 0 a los demás; al acabar, 1 más que lo devuelve a «listo» y después 0', () => {
    const { server, serverTime, nodes, frame, run } = rig;
    run(10);
    const t0 = serverTime();
    // El servidor confirma el Viento: la vista privada (cargas y enfriamiento) y el `pw` del barco, en el mismo frame
    server({ pw: { w: t0 + POWER_DURATION } }, playerOf({ stock: { wind: 0 }, cd: { wind: t0 + POWER_COOLDOWN } }));
    const wake = frame();
    for (const p of PAINTERS) expect(wake[p]).toBe(1); // cambió el `player` del store: todos miran una vez
    expect(nodes.wind.dataset.powerState).toBe('active');
    expect(nodes['m-wind'].dataset.powerState).toBe('active');
    // Activo y en enfriamiento: hasta 1 frame antes del fin del enfriamiento
    const timedFrames = Math.floor(((t0 + POWER_COOLDOWN - serverTime()) * 1000) / FRAME_MS) - 1;
    expect(run(timedFrames)).toEqual(each(timedFrames, ['wind', 'm-wind']));
    expect(nodes.wind.dataset.powerBlock).toBe('cooldown');
    expect(nodes.wind.dataset.powerSeconds).toBe('1');
    // El fin del enfriamiento: la ranura vuelve a «listo» (sin cargas: «empty») y deja de correr
    const end = run(3);
    expect(end.wind).toBeLessThanOrEqual(3);
    expect(nodes.wind.dataset.powerBlock).toBe('empty');
    expect(nodes.wind.hasAttribute('data-power-seconds')).toBe(false);
    expect(nodes.wind.querySelector('span')!.style.getPropertyValue('--p')).toBe('');
    expect(run(120)).toEqual(zeros);
  });
});

describe('O-333 (arreglo T): si cambia una entrada, el pintor repinta como tarde en el frame siguiente', () => {
  test('el `player` del store: compra una carga de Pólvora; y un `player` nuevo que no cambia los pertrechos (el oro) no deja a nadie corriendo', () => {
    const { server, nodes, frame, run } = rig;
    run(30);
    server({}, playerOf({ stock: { powder: 3 } }));
    frame();
    expect(nodes.powder.dataset.stock).toBe('3');
    expect(nodes['m-powder'].querySelector('span')!.textContent).toBe('×3');
    expect(run(60)).toEqual(zeros);
    server({}, playerOf({ stock: { powder: 3 }, gold: 250 }));
    expect(frame()).toEqual(each(1));
    expect(run(60)).toEqual(zeros);
  });

  test('el `pw` propio: llega la Pólvora activa en el barco, sin cambiar la vista privada', () => {
    const { server, serverTime, nodes, frame, run } = rig;
    run(30);
    server({ pw: { p: serverTime() + POWER_DURATION } });
    frame();
    expect(nodes.powder.dataset.powerState).toBe('active');
    expect(nodes['m-powder'].dataset.powerState).toBe('active');
    expect(nodes.wind.hasAttribute('data-power-state')).toBe(false);
    const f = run(30);
    expect(f.powder).toBe(30);
    expect(f.wind).toBe(0);
  });

  test('la munición: la intención de cargar la calibrada se pinta en el frame siguiente, antes de que el servidor la confirme', () => {
    const { client, server, nodes, frame, run } = rig;
    run(30);
    client.selectAmmo('calibrated');
    frame();
    expect(nodes.calibrated.getAttribute('aria-pressed')).toBe('true');
    expect(nodes.calibrated.hasAttribute('data-ammo-loaded')).toBe(true);
    expect(nodes['m-ammo'].dataset.ammo).toBe('calibrated');
    server({}, playerOf({ am: 'calibrated' }));
    run(3);
    expect(nodes.calibrated.getAttribute('aria-pressed')).toBe('true');
    expect(run(60)).toEqual(zeros);
  });

  test('la munición: una intención que el servidor no confirma vence a los 1,5 s y la ranura vuelve a la rasa sola', () => {
    const { client, nodes, frame, run } = rig;
    run(30);
    client.selectAmmo('light');
    frame();
    expect(nodes.light.getAttribute('aria-pressed')).toBe('true');
    expect(nodes['m-ammo'].dataset.ammo).toBe('light');
    run(Math.ceil(1600 / FRAME_MS));
    expect(nodes.light.getAttribute('aria-pressed')).toBe('false');
    expect(nodes['m-ammo'].dataset.ammo).toBe(NORMAL_AMMO);
    expect(run(60)).toEqual(zeros);
  });

  test('a flote: con el Viento en enfriamiento, hundirse lo apaga y reaparecer lo vuelve a contar', () => {
    const { server, serverTime, nodes, frame, run } = rig;
    run(10);
    const t0 = serverTime();
    server({}, playerOf({ cd: { wind: t0 + POWER_COOLDOWN } }));
    frame();
    expect(nodes.wind.dataset.powerBlock).toBe('cooldown');
    useHud.setState({ me: meOf('sinking') });
    frame();
    expect(nodes.wind.hasAttribute('data-power-block')).toBe(false);
    expect(run(60)).toEqual(zeros);
    useHud.setState({ me: meOf('alive') });
    frame();
    expect(nodes.wind.dataset.powerBlock).toBe('cooldown');
    expect(run(10).wind).toBe(10);
  });
});
