// O-193, 2.º síntoma (producto, 2026-12-05): ¿puede el panel del objetivo irse sin enseñar «Hundido»? GameClient real con
// el socket sin conectar (los frames se entregan a mano, como progress-states.test.ts) y un reloj de pared simulado en
// pasos de 100 ms: los frames de red llegan a su hora salvo que el hilo principal esté ocupado, update() corre en cada
// frame de render y la sincronización del HUD cada 100 ms con la condición de GameApp.tsx (DESELECT_SUNK_MS = 1200)
import { SINKING_TIME } from '../../game/constants';
import { S2C } from '../../game/protocol';
import { ServerFrame, ShipSnapshot, Welcome } from '../../game/types';
import { GameClient } from '../game-client';

const DESELECT_SUNK_MS = 1200; // GameApp.tsx
const KILL = 11; // s de servidor: la cañonera llega a 0 y empieza a hundirse
const GONE = KILL + SINKING_TIME; // pasa a dead: ya no viaja en los frames (r)

const gunboat: ShipSnapshot = { id: 'g1', k: 'pirate', c: 'gunboat', n: 'Cañonera', o: null, x: 0, z: 50, h: 0, s: 0, hp: 300, mhp: 600, st: 'alive', t: null, r: false, pu: 0 };

// Los frames del servidor a 10 Hz desde t = 10: completo al entrar, el hundimiento en KILL y la baja en GONE
function serverFrames(): ServerFrame[] {
  const out: ServerFrame[] = [];
  for (let k = 0; k <= 60; k++) {
    const t = Math.round((10 + k / 10) * 10) / 10;
    const f: ServerFrame = { t } as ServerFrame;
    if (k === 0) Object.assign(f, { full: true, s: [gunboat] });
    if (t === KILL) f.s = [{ id: 'g1', hp: 0, st: 'sinking' }];
    if (t === GONE) f.r = ['g1'];
    out.push(f);
  }
  return out;
}

// busy: intervalos de pared [desde, hasta) en s con el hilo principal ocupado: no corre nada (ni red, ni render, ni HUD).
// paused: intervalos sin frames de render (requestAnimationFrame parado), con la red y el HUD a su hora
function play(renderEveryMs: number, busy: [number, number][], paused: [number, number][] = []) {
  let wall = 10_000;
  jest.spyOn(performance, 'now').mockImplementation(() => wall);
  const client = new GameClient({ url: 'http://localhost:1', auth: async () => ({}) });
  const deliver = (event: string, arg: unknown) => client.socket.listeners(event).forEach((l) => l(arg));
  deliver(S2C.welcome, { playerId: 'u1', shipId: 'me', time: 10, snapshotRate: 10 } as Partial<Welcome>);
  const frames = serverFrames();
  const hud: string[] = []; // lo que enseña el panel en cada sincronización: vida, «Hundido» o nada
  let selected: string | null = 'g1';
  let lastRender = -Infinity;
  for (; wall <= 16_000; wall += 100) {
    if (busy.some(([a, b]) => wall >= a * 1000 && wall < b * 1000)) continue;
    while (frames.length && frames[0].t * 1000 <= wall) deliver(S2C.frame, frames.shift());
    const renderPaused = paused.some(([a, b]) => wall >= a * 1000 && wall < b * 1000);
    if (!renderPaused && wall - lastRender >= renderEveryMs) {
      client.update(wall);
      lastRender = wall;
    }
    const sel = selected ? client.getShip(selected) : undefined;
    if (selected && (!sel || (sel.state !== 'alive' && wall - sel.sinkingSince > DESELECT_SUNK_MS))) selected = null;
    hud.push(!selected || !sel ? 'nada' : sel.state === 'alive' ? `vida ${sel.hp}` : 'Hundido');
  }
  client.dispose();
  return hud;
}

afterEach(() => jest.restoreAllMocks());

describe('O-193: el panel del objetivo que se hunde', () => {
  // 4 fps (el caso de producto), 300 ms (su criterio), 1 s y 2,5 s entre frames de render, con la red y el HUD a su hora
  test.each([250, 300, 1000, 2500])('con un frame de render cada %i ms enseña «Hundido» antes de irse', (every) => {
    const hud = play(every, []);
    expect(hud).toContain('Hundido');
    expect(hud.indexOf('Hundido')).toBeLessThan(hud.lastIndexOf('nada'));
  });

  // Lo que decide no es la cadencia media sino que algún frame de render caiga en los ~3 s del hundimiento: con el render
  // parado justo ese tiempo (una pestaña en segundo plano), la red y el HUD a su hora, tampoco sale
  test('diagnóstico: sin frames de render durante todo el hundimiento, tampoco', () => {
    expect(play(300, [], [[KILL - 0.2, GONE + 0.3]])).not.toContain('Hundido');
  });

  test('diagnóstico: con el hilo principal ocupado 3,5 s durante el hundimiento, pasa de la vida a nada sin «Hundido»', () => {
    const hud = play(300, [[KILL - 0.2, GONE + 0.3]]);
    expect(hud).not.toContain('Hundido');
    expect(hud.filter((h, i) => h !== hud[i - 1])).toEqual(['vida 300', 'nada']);
  });
});
