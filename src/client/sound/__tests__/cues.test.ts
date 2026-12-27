/** @jest-environment jsdom */
// AC-298: qué suceso da qué sonido, en qué frame y cuántos. Con el VfxDirector de verdad: el sonido se pide en el mismo sitio
// en que se dibuja su efecto (el fogonazo, el número de daño, la salpicadura). AC-302: lo atrasado, con el GameClient de verdad
import * as THREE from 'three';
import { S2C } from '../../../game/protocol';
import { GameEvent, ServerFrame, ShipSnapshot, Welcome } from '../../../game/types';
import { GameClient } from '../../game-client';
import { GameRuntime, VfxDirector } from '../../runtime';
import { cueOf, resultKind, SoundKind } from '../cues';
import { isLate } from '../mix';

const ME = 'mine';
const PLAYER = 'u1';
const at = (x: number, z: number) => ({ x, z });
const volley = (shipId: string, targetId: string, hits: number, cannons = 4): Extract<GameEvent, { type: 'volley' }> => ({ type: 'volley', shipId, targetId, from: at(0, 0), to: at(40, 0), duration: 0.5, hits, cannons });
const impact = (byShipId: string, shipId: string, hits: number, damage = hits * 30): GameEvent => ({ type: 'impact', shipId, byShipId, damage, hits, misses: 4 - hits, pos: at(40, 0) });
const loot = (playerId: string, source: 'kill' | 'wreck' | 'pvp', gold = 60): GameEvent => ({ type: 'loot', playerId, gold, pos: at(5, 5), source });

describe('AC-298: la regla, suceso a suceso', () => {
  test('andanada: 1 cañonazo donde está quien dispara; propio si la disparas o la recibes', () => {
    expect(cueOf(volley('a', 'b', 2), ME, PLAYER)).toEqual({ kind: 'cannon', own: false, x: 0, z: 0 });
    expect(cueOf(volley(ME, 'b', 2), ME, PLAYER)).toMatchObject({ kind: 'cannon', own: true });
    expect(cueOf(volley('a', ME, 0), ME, PLAYER)).toMatchObject({ kind: 'cannon', own: true });
  });
  test('su resultado: impacto si acierta alguna bala; si no, salpicadura', () => {
    expect([0, 1, 10].map(resultKind)).toEqual(['splash', 'hit', 'hit']);
  });
  test('hundimiento: 1, y propio solo el tuyo, no el que hundes', () => {
    const sunk = (shipId: string, byShipId: string | null): GameEvent => ({ type: 'sunk', shipId, byShipId, pos: at(7, 8) });
    expect(cueOf(sunk('a', ME), ME, PLAYER)).toEqual({ kind: 'sink', own: false, x: 7, z: 8 });
    expect(cueOf(sunk(ME, 'a'), ME, PLAYER)).toEqual({ kind: 'sink', own: true, x: 7, z: 8 });
  });
  test('botín: el tuyo, de un hundimiento, de otro jugador o de unos restos; el de otro no suena', () => {
    for (const s of ['kill', 'wreck', 'pvp'] as const) {
      expect(cueOf(loot(PLAYER, s), ME, PLAYER)).toMatchObject({ kind: 'coin', own: true });
      expect(cueOf(loot('u2', s), ME, PLAYER)).toBeNull();
    }
    expect(cueOf(loot(PLAYER, 'pvp', 0), ME, PLAYER)).toBeNull(); // sin oro no hay cobro
  });
  test('(c) nada más suena', () => {
    const silent: GameEvent[] = [
      { type: 'xp', playerId: PLAYER, xp: 30, pos: at(0, 0), source: 'kill' },
      { type: 'respawn', shipId: ME },
      { type: 'wreck', wreckId: 'w', pos: at(0, 0), gold: 5, expiresAt: 9 },
      { type: 'wreckGone', wreckId: 'w' },
      { type: 'captain', shipId: 'c', sector: 'ne' as never, pos: at(0, 0) },
      { type: 'captainDown', shipId: 'c', names: [], more: 0, pos: at(0, 0) },
      // AC-307 (a): el Galeón aparece y escapa sin sonar; su andanada y su hundimiento suenan como los de cualquiera
      { type: 'galleon', shipId: 'g', sector: 'NE', pos: at(0, 0) },
      { type: 'galleonGone', shipId: 'g' },
      { type: 'galleonDown', shipId: 'g', names: ['Ana'], more: 0, pos: at(0, 0) }
    ];
    expect(silent.map((e) => cueOf(e, ME, PLAYER))).toEqual(silent.map(() => null));
  });
});

// ---- Con el director de VFX: un runtime mínimo que anota lo que se pinta y lo que suena, con el frame de cada cosa ----
interface Heard {
  frame: number;
  kind: SoundKind;
  own: boolean;
  late: boolean;
}

function stage(ids = ['a', 'b', ME]) {
  let frame = 0;
  const drawn: { frame: number; what: string }[] = [];
  const heard: Heard[] = [];
  const fx: Record<string, unknown> = { time: 0, balls: { begin() {}, push() {}, end() {} } };
  const effects = new Proxy(fx, {
    get: (t, p: string) => (p in t ? t[p] : () => void drawn.push({ frame, what: p })),
    set: (t, p: string, v) => ((t[p] = v), true)
  });
  const socket = new THREE.Vector3(1, 1, 0);
  const views = new Map(
    ids.map((id, i) => [
      id,
      {
        id,
        ship: { id, x: i * 40, z: 0, heading: 0, hp: 100, maxHp: 800, state: 'alive' },
        model: { sockets: { cannonsPort: Array(4).fill(socket), cannonsStbd: Array(4).fill(socket), label: { x: 0, y: 10, z: 0 } }, recipe: { L: 20, B: 5, F: 1.6, cannonScale: 1 }, extras: { sb_radius: 10 } },
        mesh: { matrix: new THREE.Matrix4() },
        heel: 1,
        lastDamagedAt: 0,
        hitAt: 0
      }
    ])
  );
  const rt = {
    src: { myShipId: ME, player: { id: PLAYER }, welcome: null, getShip: (id: string) => views.get(id)?.ship },
    view: (id: string) => views.get(id),
    views,
    effects,
    mobile: false,
    lowQuality: false,
    ppm: 5,
    camUp: new THREE.Vector3(0, 1, 0),
    inView: () => true,
    onOwnVolley() {},
    shake() {},
    clearClickMarker() {},
    vfxCounters: { hits: 0, splashes: 0 },
    floating: { spawn: (kind: string) => drawn.push({ frame, what: `text:${kind}` }) },
    playSound: (kind: SoundKind, own: boolean, _x: number, _z: number, late = 0) => heard.push({ frame, kind, own, late: isLate(late) })
  };
  const director = new VfxDirector(rt as unknown as GameRuntime);
  return {
    drawn,
    heard,
    views,
    kinds: () => heard.map((h) => h.kind),
    // Un frame de render: primero los sucesos, como runtime.frame, y luego las balas
    tick(events: (GameEvent | [GameEvent, number])[] = [], dt = 1 / 60) {
      frame++;
      for (const e of events) (Array.isArray(e) ? director.onEvent(e[0], e[1]) : director.onEvent(e));
      director.updateFlights(frame * 16);
      (fx.time as number) += dt;
    },
    run(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 60); i++) this.tick();
    }
  };
}
const frameOf = (list: { frame: number; what: string }[], what: string) => list.find((d) => d.what === what)?.frame;

describe('AC-298 (a) y (b): los sonidos de una lista de sucesos', () => {
  test('andanada con aciertos: 1 cañonazo con el primer fogonazo y 1 impacto en el frame de su número, aunque lleguen 4 balas', () => {
    const s = stage();
    s.tick([volley('a', 'b', 3)]);
    s.run(0.48);
    s.tick([impact('a', 'b', 3)]);
    s.run(1);
    expect(s.kinds()).toEqual(['cannon', 'hit']);
    expect(s.heard[0].frame).toBe(frameOf(s.drawn, 'muzzle'));
    expect(s.heard[1].frame).toBe(frameOf(s.drawn, 'text:others'));
    expect(s.drawn.filter((d) => d.what === 'muzzle')).toHaveLength(4);
  });

  test('andanada sin aciertos: 1 cañonazo y 1 salpicadura, al llegar la primera bala', () => {
    const s = stage();
    s.tick([volley('a', 'b', 0)]);
    s.run(0.6);
    s.tick([impact('a', 'b', 0)]);
    s.run(1);
    expect(s.kinds()).toEqual(['cannon', 'splash']);
    expect(s.heard[1].frame).toBe(frameOf(s.drawn, 'splash'));
    expect(s.drawn.filter((d) => d.what === 'splash')).toHaveLength(4);
  });

  test('con aciertos y fallos en la misma andanada, solo el impacto', () => {
    const s = stage();
    s.tick([volley(ME, 'b', 1)]);
    s.run(0.5);
    s.tick([impact(ME, 'b', 1)]);
    s.run(1);
    expect(s.kinds()).toEqual(['cannon', 'hit']);
    expect(s.heard.every((h) => h.own)).toBe(true);
  });

  test('un impacto sin su andanada (disparada antes de llegar): suena con su número; sin aciertos no se pinta agua ni suena', () => {
    const s = stage();
    s.tick([impact('a', 'b', 2), impact('a', 'b', 0)]);
    s.run(1);
    expect(s.kinds()).toEqual(['hit']);
  });

  test('andanada con aciertos contra un barco que se hunde antes de que llegue: sin número de daño, sin impacto (GDD §18; AC-33)', () => {
    const s = stage();
    s.tick([volley('a', 'b', 2)]);
    s.run(2.5);
    expect(s.kinds()).toEqual(['cannon']);
  });

  test('un combate entero: mismo número y mismo tipo que sus sucesos', () => {
    const s = stage();
    s.tick([volley(ME, 'b', 2)]);
    s.run(0.5);
    s.tick([impact(ME, 'b', 2)]);
    s.run(1);
    s.tick([volley('b', ME, 0)]);
    s.run(0.5);
    s.tick([impact('b', ME, 0)]);
    s.run(1);
    s.tick([volley(ME, 'b', 4)]);
    s.run(0.5);
    s.tick([impact(ME, 'b', 4), { type: 'sunk', shipId: 'b', byShipId: ME, pos: at(40, 0) }, loot(PLAYER, 'kill'), loot('u2', 'kill'), { type: 'xp', playerId: PLAYER, xp: 30, pos: at(40, 0), source: 'kill' }]);
    s.run(1);
    s.tick([loot(PLAYER, 'wreck', 15), { type: 'wreckGone', wreckId: 'w' }]);
    const count = (k: SoundKind) => s.kinds().filter((x) => x === k).length;
    expect([count('cannon'), count('hit'), count('splash'), count('sink'), count('coin')]).toEqual([3, 2, 1, 1, 2]);
    expect(s.heard).toHaveLength(9);
  });
});

describe('AC-302: tras 20 s sin frames, lo de hace más de 0,5 s no suena y lo nuevo sí', () => {
  test('una andanada atrasada no suena, ni su resultado; la siguiente sí', () => {
    const s = stage();
    s.tick([[volley('a', 'b', 0), 12], [volley('b', 'a', 2), 11], [impact('b', 'a', 2), 10.5]]);
    s.run(1);
    expect(s.heard.filter((h) => !h.late)).toEqual([]);
    s.tick([[volley('a', 'b', 0), 0.02]]);
    s.run(1);
    expect(s.heard.filter((h) => !h.late).map((h) => h.kind)).toEqual(['cannon', 'splash']);
  });

  test('GameClient dice cuánto llega tarde cada suceso', () => {
    let wall = 10_000;
    jest.spyOn(performance, 'now').mockImplementation(() => wall);
    const client = new GameClient({ url: 'http://localhost:1', auth: async () => ({}) });
    const deliver = (event: string, arg: unknown) => client.socket.listeners(event).forEach((l) => l(arg));
    deliver(S2C.welcome, { playerId: PLAYER, shipId: ME, time: 10, snapshotRate: 10 } as Partial<Welcome>);
    const got: { t: number; late: number }[] = [];
    client.onEvent((e, late) => got.push({ t: (e as { gold: number }).gold, late }));
    const ship: ShipSnapshot = { id: ME, k: 'player', c: 'sloop', n: 'Yo', o: PLAYER, x: 0, z: 0, h: 0, s: 0, hp: 800, mhp: 800, st: 'alive', t: null, r: false, pu: 0 };
    deliver(S2C.frame, { t: 10, full: true, s: [ship] } as ServerFrame);
    const send = (t: number) => deliver(S2C.frame, { t, e: [loot(PLAYER, 'wreck', t)] } as unknown as ServerFrame);
    // Con frames: a su hora
    wall = 11_000;
    send(11);
    for (; wall < 11_400; wall += 16) client.update(wall);
    expect(got.map((g) => g.t)).toEqual([11]);
    expect(got[0].late).toBeLessThanOrEqual(0.02);
    // La pestaña se oculta 20 s: los sucesos llegan y no hay frames
    for (let t = 12; t <= 31; t++) {
      wall = t * 1000;
      send(t);
    }
    wall = 31_500;
    client.update(wall);
    const back = got.slice(1);
    expect(back.map((g) => g.t)).toEqual(Array.from({ length: 20 }, (_, i) => 12 + i));
    expect(back.filter((g) => !isLate(g.late)).map((g) => g.t)).toEqual([31]);
    expect(back[0].late).toBeGreaterThan(19);
    client.dispose();
    jest.restoreAllMocks();
  });
});
