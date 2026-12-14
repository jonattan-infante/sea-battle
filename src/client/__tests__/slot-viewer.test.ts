// O-333: el ticker del HUD llama a los pintores de las ranuras de los pertrechos en cada frame. Sin un temporizador en marcha,
// la vista de una ranura solo se construye cuando cambia alguna de sus entradas; con el poder activo o en enfriamiento, en
// cada frame (los segundos y el barrido cambian con el reloj). Y nunca se pierde un cambio: la última vista construida es
// siempre la que daría el camino de la 1.4.0 (powerSlot con powerFacts, ammoSlot y ammoButton con loadedAmmo)
import { AmmoId, NORMAL_AMMO, POWER_COOLDOWN, POWER_DURATION, PowerId, SpecialAmmoId, StockId } from '../../game/constants';
import type { PlayerView, ShipSnapshot } from '../../game/types';
import { AmmoButtonViewer, AmmoSlotViewer, ammoButton, ammoSlot, loadedAmmo, PowerSlotViewer, powerFacts, powerSlot } from '../pertrechos';

type Stock = Record<StockId, number>;
const stockOf = (s: Partial<Stock> = {}): Stock => ({ wind: 1, powder: 1, calibrated: 20, light: 20, ...s });
const playerOf = (p: { stock?: Partial<Stock>; cd?: PlayerView['cd']; am?: AmmoId } = {}): PlayerView =>
  ({ stock: stockOf(p.stock), cd: p.cd ?? {}, am: p.am ?? NORMAL_AMMO }) as PlayerView;

// Cuenta las vistas construidas sin cambiar lo que devuelven
function counted<F extends (...args: never[]) => unknown>(f: F): { fn: F; calls: () => number } {
  let n = 0;
  const fn = ((...args: Parameters<F>) => {
    n++;
    return f(...args);
  }) as F;
  return { fn, calls: () => n };
}

describe('O-333: la ranura de un poder solo construye su vista si cambian sus entradas', () => {
  test('lista y quieta: 1 vista en 600 frames, aunque el reloj avance', () => {
    const build = counted(powerSlot);
    const viewer = new PowerSlotViewer('wind', build.fn);
    const player = playerOf();
    const first = viewer.view(player, true, undefined, 100);
    expect(first).toEqual(powerSlot('wind', powerFacts('wind', player, undefined, true, 100)));
    for (let i = 1; i < 600; i++) expect(viewer.view(player, true, undefined, 100 + i / 60)).toBeNull();
    expect(build.calls()).toBe(1);
  });

  test('sin cargas, hundido o sin jugador: también 1 vista mientras nada cambia', () => {
    for (const [player, alive] of [[playerOf({ stock: { wind: 0 } }), true], [playerOf(), false], [null, true]] as const) {
      const build = counted(powerSlot);
      const viewer = new PowerSlotViewer('wind', build.fn);
      for (let i = 0; i < 120; i++) viewer.view(player, alive, undefined, 50 + i / 60);
      expect(build.calls()).toBe(1);
    }
  });

  test('activo y en enfriamiento: una vista por frame, y al acabar 1 más que lo devuelve a «lista»', () => {
    const build = counted(powerSlot);
    const viewer = new PowerSlotViewer('powder', build.fn);
    const t0 = 200;
    const player = playerOf({ stock: { powder: 2 }, cd: { powder: t0 + POWER_COOLDOWN } });
    const pw: ShipSnapshot['pw'] = { p: t0 + POWER_DURATION };
    const frames = Math.ceil(POWER_COOLDOWN * 60);
    let last = null;
    for (let i = 0; i < frames; i++) {
      last = viewer.view(player, true, pw, t0 + i / 60);
      expect(last).not.toBeNull();
    }
    expect(build.calls()).toBe(frames);
    const ready = viewer.view(player, true, pw, t0 + POWER_COOLDOWN + 0.01);
    expect(ready?.state).toBe('ready');
    expect(viewer.view(player, true, pw, t0 + POWER_COOLDOWN + 0.02)).toBeNull();
    expect(build.calls()).toBe(frames + 1);
  });

  test('cada entrada cuenta: cargas, enfriamiento, fin del poder y estar a flote', () => {
    const build = counted(powerSlot);
    const viewer = new PowerSlotViewer('wind', build.fn);
    viewer.view(playerOf(), true, undefined, 10);
    expect(viewer.view(playerOf({ stock: { wind: 3 } }), true, undefined, 10.1)?.stock).toBe(3);
    expect(viewer.view(playerOf({ stock: { wind: 3 } }), false, undefined, 10.2)).not.toBeNull();
    expect(viewer.view(playerOf({ stock: { wind: 3 } }), true, undefined, 10.3)).not.toBeNull();
    // Un fin ya pasado (el de un poder acabado) no pone temporizador, pero sí cambia la entrada
    expect(viewer.view(playerOf({ stock: { wind: 3 } }), true, { w: 5 }, 10.4)).not.toBeNull();
    expect(viewer.view(playerOf({ stock: { wind: 3 }, cd: { wind: 6 } }), true, { w: 5 }, 10.5)).not.toBeNull();
    expect(viewer.view(playerOf({ stock: { wind: 3 }, cd: { wind: 6 } }), true, { w: 5 }, 10.6)).toBeNull();
    expect(build.calls()).toBe(6);
  });
});

describe('O-333: las ranuras de munición y el botón Munición', () => {
  test('ranura de munición: 1 vista mientras no cambian las cargas ni la cargada', () => {
    const build = counted(ammoSlot);
    const viewer = new AmmoSlotViewer('calibrated', build.fn);
    const player = playerOf();
    for (let i = 0; i < 300; i++) viewer.view(player, NORMAL_AMMO);
    expect(build.calls()).toBe(1);
    expect(viewer.view(player, 'calibrated')?.state).toBe('loaded');
    expect(viewer.view(playerOf({ stock: { calibrated: 19 }, am: 'calibrated' }), 'calibrated')?.stock).toBe(19);
    expect(viewer.view(playerOf({ stock: { calibrated: 19 }, am: 'calibrated' }), 'calibrated')).toBeNull();
    expect(build.calls()).toBe(3);
  });

  test('botón Munición: 1 vista mientras nada cambia, también sin jugador', () => {
    for (const player of [playerOf(), null]) {
      const build = counted(ammoButton);
      const viewer = new AmmoButtonViewer(build.fn);
      for (let i = 0; i < 300; i++) viewer.view(player, NORMAL_AMMO);
      expect(build.calls()).toBe(1);
    }
    const build = counted(ammoButton);
    const viewer = new AmmoButtonViewer(build.fn);
    viewer.view(playerOf(), NORMAL_AMMO);
    expect(viewer.view(playerOf(), 'light')?.ammo).toBe('light');
    expect(viewer.view(playerOf({ stock: { light: 4 } }), 'light')?.stock).toBe(4);
    // Las cargas de otra munición no cambian el botón
    expect(viewer.view(playerOf({ stock: { light: 4, calibrated: 7 } }), 'light')).toBeNull();
    expect(build.calls()).toBe(3);
  });
});

// Una partida inventada, frame a frame: cargas que suben y bajan, poderes que se activan y acaban, munición que se carga, se
// gasta y vuelve a la rasa, y hundimientos. En cada frame, la última vista construida es la del camino de la 1.4.0
describe('O-333: nunca se pierde un cambio (frente al camino de la 1.4.0)', () => {
  function* game(seed: number) {
    let r = seed;
    const rnd = () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    let t = 1000;
    let stock = stockOf();
    let cd: PlayerView['cd'] = {};
    let pw: ShipSnapshot['pw'] | undefined;
    let am: AmmoId = NORMAL_AMMO;
    let alive = true;
    let player: PlayerView | null = playerOf({ stock, cd, am });
    for (let i = 0; i < 8_000; i++) {
      t += 1 / 60;
      const x = rnd();
      let changed = false;
      if (x < 0.0015) {
        const power: PowerId = rnd() < 0.5 ? 'wind' : 'powder';
        if (stock[power] > 0) {
          stock = { ...stock, [power]: stock[power] - 1 };
          cd = { ...cd, [power]: t + POWER_COOLDOWN };
          pw = { ...pw, [power === 'wind' ? 'w' : 'p']: t + POWER_DURATION };
          changed = true;
        }
      } else if (x < 0.003) {
        stock = { ...stock, [(['wind', 'powder', 'calibrated', 'light'] as const)[Math.floor(rnd() * 4)]]: Math.floor(rnd() * 3) };
        changed = true;
      } else if (x < 0.005) {
        am = (['normal', 'calibrated', 'light'] as const)[Math.floor(rnd() * 3)] as AmmoId;
        changed = true;
      } else if (x < 0.006) alive = !alive;
      else if (x < 0.0065) player = player ? null : playerOf({ stock, cd, am });
      if (player && changed) player = playerOf({ stock, cd, am });
      yield { t, player, pw, am, alive };
    }
  }

  test.each([1, 2, 3])('semilla %i: poderes, munición y botón', (seed) => {
    const powers = (['wind', 'powder'] as const).map((p) => ({ p, v: new PowerSlotViewer(p), last: null as ReturnType<typeof powerSlot> | null }));
    const ammos = (['calibrated', 'light'] as const).map((a: SpecialAmmoId) => ({ a, v: new AmmoSlotViewer(a), last: null as ReturnType<typeof ammoSlot> | null }));
    const button = { v: new AmmoButtonViewer(), last: null as ReturnType<typeof ammoButton> | null };
    let built = 0;
    let frames = 0;
    const seen = new Set<string>();
    for (const f of game(seed)) {
      frames++;
      for (const s of powers) {
        const v = s.v.view(f.player, f.alive, f.pw, f.t);
        if (v) (s.last = v), built++;
        expect(s.last).toEqual(powerSlot(s.p, powerFacts(s.p, f.player, f.pw, f.alive, f.t)));
        seen.add(s.last!.state);
      }
      for (const s of ammos) {
        const v = s.v.view(f.player, f.am);
        if (v) (s.last = v), built++;
        expect(s.last).toEqual(ammoSlot(s.a, f.player?.stock[s.a] ?? 0, loadedAmmo(f.am, f.player)));
        seen.add(s.last!.state);
      }
      const v = button.v.view(f.player, f.am);
      if (v) (button.last = v), built++;
      expect(button.last).toEqual(ammoButton(loadedAmmo(f.am, f.player), f.player?.stock ?? stockOf({ wind: 0, powder: 0, calibrated: 0, light: 0 })));
    }
    // La partida pasa por todos los estados, y se construye menos que una vista por pintor y frame (la 1.4.0 construía las
    // 5 en cada frame)
    expect([...seen].sort()).toEqual(['active', 'cooldown', 'empty', 'loaded', 'ready']);
    expect(built).toBeLessThan(frames * 5);
  });
});
