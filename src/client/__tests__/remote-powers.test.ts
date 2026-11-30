// AC-277 (c) (BACKLOG; VFX-SPEC §17.0): el poder de un barco ajeno vale desde el primer frame que trae `pw`, sin esperar a que
// la interpolación alcance esa muestra (game-client.ts, interpolate). La posición y los demás campos discretos siguen con el
// retraso de interpolación de siempre (INTERPOLATION_DELAY_MS)
import { INTERPOLATION_DELAY_MS, POWER_DURATION, SNAPSHOT_RATE } from '../../game/constants';
import { S2C } from '../../game/protocol';
import { ServerFrame, ShipSnapshot } from '../../game/types';
import { GameClient } from '../game-client';

const FULL: ShipSnapshot = { id: 'other', k: 'player', c: 'sloop', n: 'Otro', o: 'u2', x: 0, z: 0, h: 0, s: 0, hp: 800, mhp: 800, st: 'alive', t: null, r: false, pu: 0, lv: 1, uf: 0, fa: 'none' };

describe('AC-277 (c): el poder de otro barco, desde el frame que trae pw', () => {
  let clock = 0;
  let now: jest.SpyInstance;
  let client: GameClient;
  const deliver = (f: ServerFrame) => client.socket.listeners(S2C.frame).forEach((l) => l(f));
  beforeEach(() => {
    now = jest.spyOn(performance, 'now').mockImplementation(() => clock);
    client = new GameClient({ url: 'http://localhost:1', auth: async () => ({}) });
  });
  afterEach(() => {
    client.dispose();
    now.mockRestore();
  });

  test('en el primer update tras recibirlo, el barco ya lleva pw; su posición y su vida siguen con el retraso de interpolación', () => {
    const interval = 1 / SNAPSHOT_RATE;
    // 2 s de snapshots quietos, recibidos a los 20 ms de su t
    for (let k = 0; k <= 20; k++) {
      const t = 100 + k * interval;
      clock = t * 1000 + 20;
      deliver(k === 0 ? { t, full: true, s: [FULL] } : { t, s: [{ id: 'other', x: k }] });
      client.update(clock);
    }
    const t1 = 100 + 21 * interval;
    const end = t1 + POWER_DURATION;
    clock = t1 * 1000 + 20;
    deliver({ t: t1, s: [{ id: 'other', x: 21, hp: 700, pw: { w: end } }] });
    clock += 1; // el frame siguiente
    client.update(clock);
    const ship = client.getShip('other')!;
    // La interpolación aún pinta la muestra anterior: 100 ms por detrás
    expect((clock / 1000 - INTERPOLATION_DELAY_MS / 1000) < t1).toBe(true);
    expect(ship.hp).toBe(800);
    expect(ship.x).toBeLessThan(21);
    // El poder, ya
    expect(ship.powers).toEqual({ w: end });
  });

  test('al hundirse, el fin del poder que llega con el hundimiento vale también desde ese frame', () => {
    clock = 100_020;
    deliver({ t: 100, full: true, s: [{ ...FULL, pw: { w: 110 } }] });
    client.update(clock);
    expect(client.getShip('other')!.powers).toEqual({ w: 110 });
    clock = 100_120;
    deliver({ t: 100.1, s: [{ id: 'other', st: 'sinking', pw: { w: 100.1 } }] });
    client.update(clock + 1);
    expect(client.getShip('other')!.powers).toEqual({ w: 100.1 });
  });
});
