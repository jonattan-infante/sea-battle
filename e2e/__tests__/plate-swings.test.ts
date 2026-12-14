// AC-290 (b), la alarma de vaivenes (BACKLOG, «AC-290: la alarma con el log de dev, y A con una regla medible (O-321)», §2): los
// 4 sitios, el cambio justificado y el vaivén legítimo de e2e/plate-swings.ts, con casos escritos a mano. Las distancias de ship-1
// son las del log de dev del 2026-12-13 en 390×844 (BACKLOG, misma sección, §1)
import { alarm, Change, Distances, distances, dueFrame, exitTimings, freeElsewhere, sites, Site, State, timed, timedVerdict, unjustified } from '../plate-swings';

// Unas distancias de los 4 sitios (px; 'fuera' si la caja no cabe en la pantalla), con el costado del centro
function dist(d: Partial<Record<Site, number | 'fuera'>>, centre: 'izquierda' | 'derecha' = 'derecha'): Distances {
  const one = (v: number | 'fuera' | undefined) => (v === 'fuera' ? { d: 40, out: true } : { d: v ?? 40, out: false });
  return { sites: { abajo: one(d.abajo), izquierda: one(d.izquierda), derecha: one(d.derecha), arriba: one(d.arriba) }, centre };
}
const ch = (t: number, state: State | 'fuera', d: Distances | null = null, id = 'ship-1'): Change => ({ t, id, state, hull: [0, 0], dist: d });

describe('AC-290: los 4 sitios y sus distancias', () => {
  test('las cajas de abajo, los 2 costados y arriba, y el costado del centro', () => {
    const g = { body: [0, 0, 80, 35] as [number, number, number, number], hull: [300, 400] as [number, number], belowTop: 420, aboveBottom: 360, off: 30 };
    expect(sites(g)).toEqual({ abajo: [260, 420, 80, 35], izquierda: [190, 365, 80, 35], derecha: [330, 365, 80, 35], arriba: [260, 325, 80, 35] });
    const d = distances(g, { W: 1440, H: 900, blocks: [[0, 470, 1440, 40]] });
    expect(d.centre).toBe('derecha'); // casco en la mitad izquierda: el costado del centro es el derecho
    expect(d.sites.abajo).toEqual({ d: 15, out: false });
    expect(d.sites.izquierda.d).toBe(70);
    expect(distances({ ...g, hull: [1000, 400] }, { W: 1440, H: 900, blocks: [] }).centre).toBe('izquierda');
    expect(distances({ ...g, hull: [20, 400] }, { W: 1440, H: 900, blocks: [] }).sites.izquierda.out).toBe(true);
  });
});

describe('AC-290: el cambio justificado (§11.6 con 1 px de redondeo)', () => {
  test('regla 1: deja un sitio visible a < 9 px o fuera, o vuelve abajo a ≥ 15', () => {
    expect(unjustified('abajo', 'derecha', dist({ abajo: 8.9, derecha: 20 }))).toBeNull();
    expect(unjustified('abajo', 'derecha', dist({ abajo: 9, derecha: 20 }))).toMatch(/^deja abajo/);
    expect(unjustified('izquierda', 'abajo', dist({ abajo: 15, izquierda: 30 }))).toBeNull(); // (b)
    expect(unjustified('izquierda', 'abajo', dist({ abajo: 14.9, izquierda: 30 }))).toMatch(/^deja izquierda/);
    expect(unjustified('izquierda', 'arriba', dist({ abajo: 3, izquierda: 'fuera', derecha: 5 }))).toBeNull(); // fuera de la pantalla
  });

  test('regla 2: entra en el primero del orden a ≥ 15 px, con los anteriores a < 17 o fuera', () => {
    expect(unjustified('oculta', 'derecha', dist({ abajo: 16.9, derecha: 15 }))).toBeNull();
    expect(unjustified('oculta', 'derecha', dist({ abajo: 17, derecha: 15 }))).toMatch(/abajo a 17.0 px antes en el orden/);
    // El orden sigue al costado del centro: con el centro a la izquierda, la derecha va después de la izquierda
    expect(unjustified('oculta', 'derecha', dist({ abajo: 3, izquierda: 20, derecha: 20 }, 'izquierda'))).toMatch(/izquierda a 20.0 px antes/);
    expect(unjustified('oculta', 'derecha', dist({ abajo: 3, izquierda: 'fuera', derecha: 20 }, 'izquierda'))).toBeNull();
    expect(unjustified('oculta', 'arriba', dist({ abajo: 3, izquierda: 5, derecha: 5, arriba: 'fuera' }))).toMatch(/^entra en arriba/);
  });

  test('regla 3: pasa a oculta con los 4 sitios a < 17 px o fuera', () => {
    expect(unjustified('abajo', 'oculta', dist({ abajo: 2, izquierda: 16.9, derecha: 'fuera', arriba: -4 }))).toBeNull();
    expect(unjustified('abajo', 'oculta', dist({ abajo: 2, izquierda: 16.9, derecha: 'fuera', arriba: 17 }))).toMatch(/arriba a 17.0 px/);
  });
});

describe('AC-290: el vaivén legítimo', () => {
  // ship-1 en 390×844 (log de dev del 2026-12-13): los 2 vaivenes cruzando el hueco de los botones, con sus distancias
  const ship1 = [
    ch(32_310, 'abajo', dist({ abajo: 41.4 })),
    ch(68_910, 'derecha', dist({ abajo: 4.4, izquierda: 66.4, derecha: 66.4, arriba: 97.1 })),
    ch(71_510, 'arriba', dist({ abajo: -29.5, izquierda: 4.5, derecha: 4.5, arriba: 35.2 })),
    ch(76_310, 'oculta', dist({ abajo: 6.1, izquierda: -31.1, derecha: -31.1, arriba: -0.4 })),
    ch(76_710, 'abajo', dist({ abajo: 16.6, izquierda: -35.6, derecha: -42.8, arriba: -13.5 })),
    ch(77_310, 'oculta', dist({ abajo: -1.1, izquierda: -21.4, derecha: -21.4, arriba: -34.9 }, 'izquierda')),
    ch(78_520, 'izquierda', dist({ abajo: 13.9, izquierda: 12, derecha: -26.1, arriba: -8.2 }, 'izquierda')),
    ch(78_710, 'abajo', dist({ abajo: 20.6, izquierda: 5.8, derecha: -32.3, arriba: -14.8 }, 'izquierda'))
  ];

  test('ship-1: 2 vaivenes, los 2 legítimos (vuelve a oculta tras 0,6 s y a abajo tras 1,4 s), y 1 estado visible de < 0,5 s', () => {
    const a = alarm(ship1);
    expect(a.swings.map((s) => [s.state, s.gapMs, s.legit])).toEqual([
      ['oculta', 600, true],
      ['abajo', 1400, true]
    ]);
    expect(a.changes).toBe(7);
    // Visibles completos: derecha 2,6 s, arriba 4,8, abajo 0,6 e izquierda 0,19 (el último abajo no acaba)
    expect([a.visible.n, a.visible.short]).toEqual([4, 1]);
    // La entrada en la izquierda, medida en la lectura de 200 ms y no en el cambio, queda a 12 px: sin justificar, pero no es parte
    // de ningún vaivén. Por eso el e2e mide en el momento del cambio
    expect(a.timelines.get('ship-1')![6].why).toMatch(/^entra en izquierda con su caja a 12.0 px/);
  });

  test('cae el vaivén con un cambio sin justificar: el lado recalculado en cada pasada (el mutante M6)', () => {
    // En un costado que sigue a 20 px, la placa salta al otro lado al cruzar el casco el centro, y vuelve
    const a = alarm([
      ch(0, 'abajo', dist({})),
      ch(1000, 'derecha', dist({ abajo: 4, derecha: 30 })),
      ch(1500, 'izquierda', dist({ abajo: 4, izquierda: 30, derecha: 20 }, 'izquierda')),
      ch(2200, 'derecha', dist({ abajo: 4, izquierda: 20, derecha: 30 }))
    ]);
    expect(a.swings.map((s) => [s.state, s.legit])).toEqual([['derecha', false]]);
    expect(a.swings[0].leave.why).toMatch(/^deja derecha con su caja a 20.0 px/);
  });

  test('O-342: un cambio sin justificar cuenta aunque no forme vaivén (el salto de lado de M6, suelto)', () => {
    // QA141-1: con M6, la placa salta de la izquierda a la derecha al cruzar el casco el centro, con su caja aún a 58,5 px, y no
    // vuelve en < 2 s: no hay vaivén, pero el cambio no está justificado (regla 1)
    const a = alarm([
      ch(0, 'abajo', dist({})),
      ch(1000, 'izquierda', dist({ abajo: 4, izquierda: 30 }, 'izquierda')),
      ch(11_320, 'derecha', dist({ abajo: 4, izquierda: 58.5, derecha: 30 })),
      ch(20_000, 'abajo', dist({ abajo: 20 }))
    ]);
    expect(a.swings).toEqual([]);
    expect(a.unjustified.map((u) => [u.id, u.entry.state, u.entry.t])).toEqual([['ship-1', 'derecha', 11_320]]);
    expect(a.unjustified[0].entry.why).toMatch(/^deja izquierda con su caja a 58.5 px/);
  });

  test('QA142-1: una ocultación de < 200 ms entre 2 sitios; la salida se juzga con las distancias de la ocultación y la entrada, con las del cambio siguiente (ship-4)', () => {
    // QA-142 §4 (1440×900, corrida 1): ship-4 entra en la izquierda; a los 108,77 s se oculta con la izquierda a 7,4 px de la barra
    // (regla 1) y 84 ms después entra arriba, el primer sitio libre, a 77 px (regla 2). En el 2.º cambio, el casco ya subió 2 px y la
    // izquierda está a 9,4 px: con esas distancias, la salida no estaría justificada
    const hide: Change = { ...ch(108_770, 'oculta', null), distAt: dist({ abajo: -27, izquierda: 7.4, derecha: 7.4, arriba: 75 }, 'izquierda') };
    const a = alarm([
      ch(103_221, 'izquierda', dist({ abajo: 4, izquierda: 99.4 }, 'izquierda')),
      hide,
      ch(108_854, 'arriba', dist({ abajo: -27, izquierda: 9.4, derecha: 9.4, arriba: 77 }, 'izquierda'))
    ]);
    expect(a.shortHides).toBe(1);
    expect(a.timelines.get('ship-1')!.map((e) => e.state)).toEqual(['izquierda', 'arriba']);
    expect(a.unjustified).toEqual([]);
    // La entrada sigue juzgándose con el cambio siguiente: si arriba no cabe en ese momento, cae
    const b = alarm([
      ch(103_221, 'izquierda', dist({ abajo: 4, izquierda: 99.4 }, 'izquierda')),
      hide,
      ch(108_854, 'arriba', dist({ abajo: -27, izquierda: 9.4, derecha: 9.4, arriba: 12 }, 'izquierda'))
    ]);
    expect(b.unjustified.map((u) => u.entry.why)).toEqual([expect.stringMatching(/^entra en arriba con su caja a 12.0 px/)]);
    // Y la salida, con la ocultación: si al ocultarse la izquierda seguía a ≥ 9 px, cae
    const c = alarm([ch(103_221, 'izquierda', dist({ abajo: 4, izquierda: 99.4 }, 'izquierda')), { ...hide, distAt: dist({ abajo: -27, izquierda: 9.4, arriba: 75 }, 'izquierda') }, ch(108_854, 'arriba', dist({ abajo: -27, izquierda: 9.4, arriba: 77 }, 'izquierda'))]);
    expect(c.unjustified.map((u) => u.entry.why)).toEqual([expect.stringMatching(/^deja izquierda con su caja a 9.4 px/)]);
  });

  test('O-342: lo que llega desde «sin dibujar» y los cambios sin distancias no son cambios sin justificar', () => {
    const a = alarm([ch(0, 'abajo', dist({})), ch(1000, 'fuera'), ch(1500, 'derecha', dist({ abajo: 40, derecha: 40 })), ch(5000, 'arriba', null)]);
    expect(a.unjustified).toEqual([]);
  });

  test('cae el vaivén del control (la 1.4.0): se oculta con un costado libre', () => {
    const a = alarm([ch(0, 'abajo', dist({})), ch(1000, 'oculta', dist({ abajo: 3, izquierda: 30 })), ch(1500, 'abajo', dist({ abajo: 16 }))]);
    expect(a.swings.map((s) => [s.state, s.legit])).toEqual([['abajo', false]]);
    expect(a.swings[0].leave.why).toMatch(/^pasa a oculta con izquierda a 30.0 px/);
  });

  test('sin las distancias de un cambio, el vaivén queda sin juzgar (QA vuelve a producto)', () => {
    const a = alarm([ch(0, 'abajo', dist({})), ch(1000, 'derecha', null), ch(1500, 'abajo', dist({ abajo: 16 }))]);
    expect(a.swings.map((s) => s.legit)).toEqual([null]);
  });

  test('una placa que solo pasa por «sin dibujar» no suma cambios (el recuento no baja de 0)', () => {
    const a = alarm([ch(0, 'fuera', null, 'ship-9'), ch(500, 'fuera', null, 'ship-9'), ch(0, 'abajo', dist({})), ch(1000, 'derecha', dist({ abajo: 3 }))]);
    expect(a.changes).toBe(1);
  });

  test('una ocultación de < 200 ms no es un estado, y lo que pasa por «sin dibujar» no se juzga', () => {
    const a = alarm([ch(0, 'abajo', dist({})), ch(1000, 'oculta', dist({ abajo: 3 })), ch(1150, 'abajo', dist({ abajo: 16 })), ch(3000, 'derecha', dist({ abajo: 3 })), ch(3200, 'fuera'), ch(3400, 'abajo', null), ch(3600, 'derecha', dist({ abajo: 3 }))]);
    expect(a.shortHides).toBe(1);
    expect(a.timelines.get('ship-1')!.map((e) => [e.state, e.viaOff])).toEqual([
      ['abajo', false],
      ['derecha', false],
      ['abajo', true],
      ['derecha', false]
    ]);
    // abajo → derecha → (sin dibujar) → abajo → derecha: vuelve a abajo 0,4 s después de dejarlo y a derecha 0,2 s después; lo que
    // llega desde «sin dibujar» no se juzga, y lo demás está justificado
    expect(a.swings.map((s) => [s.state, s.gapMs, s.legit])).toEqual([
      ['abajo', 400, true],
      ['derecha', 200, true]
    ]);
    // Dato (ii): derecha 0,2 s (hasta «sin dibujar») y abajo 0,2 s son visibles de < 0,5 s
    expect([a.visible.n, a.visible.short]).toEqual([2, 2]);
  });
});

describe('AD-32 con D147, punto 3: desde cuándo se mide la salida', () => {
  const step = (t: number, seen: 'below' | 'elsewhere' | null, free: boolean) => ({ t, seen, free });

  test('sin sitio para el test, los pasos ocultos no cuentan: la placa aparece arriba 50 ms después de que cabe', () => {
    const steps = [step(0, 'below', false), ...Array.from({ length: 12 }, (_, i) => step(33 * (i + 1), null, false)), step(400, null, true), step(450, 'elsewhere', true)];
    const [m] = exitTimings(steps);
    expect([m.ms, m.gapMs, m.hiddenSteps, m.noRoomSteps]).toEqual([50, 450, 13, 12]);
    expect(m.ms).toBeLessThanOrEqual(250);
  });

  test('con un costado libre y la placa oculta, el tiempo cuenta desde que cabe el costado, y pasa de 250 ms', () => {
    // La placa espera oculta con un costado libre desde el paso 1 y sale arriba a los 450 ms: el defecto que el punto 3 busca
    const steps = [step(0, 'below', false), ...Array.from({ length: 12 }, (_, i) => step(33 * (i + 1), null, true)), step(450, 'elsewhere', true)];
    const [m] = exitTimings(steps);
    expect([m.ms, m.noRoomSteps]).toEqual([417, 0]);
    expect(m.ms).toBeGreaterThan(250);
  });

  test('si ya había sitio al dejar abajo, el tiempo empieza en el último paso visto abajo; y cada salida se mide aparte', () => {
    const steps = [step(0, 'below', true), step(33, null, true), step(66, 'elsewhere', true), step(99, 'elsewhere', true), step(132, 'below', true), step(165, 'elsewhere', true)];
    expect(exitTimings(steps).map((m) => [m.ms, m.hiddenSteps])).toEqual([
      [66, 1],
      [33, 0]
    ]);
  });

  test('qué sitios cuentan: los 2 costados y arriba, a ≥ 17 px y dentro de la pantalla; abajo no', () => {
    expect(freeElsewhere(dist({ abajo: 40, izquierda: 16.9, derecha: 'fuera', arriba: 5 }))).toBe(false);
    expect(freeElsewhere(dist({ abajo: 3, izquierda: 17, derecha: 'fuera', arriba: 5 }))).toBe(true);
  });
});

describe('AD-32: la vara de un retraso en frames y en ms (la vuelta y el punto 3, O-157 b y O-280)', () => {
  const every = (ms: number, n: number) => Array.from({ length: n }, (_, k) => k * ms);

  test('con la cadencia mala (frames de 100 ms), la placa que llega un frame tarde cae por frames', () => {
    const p = every(100, 12);
    // Debido: el primer frame que empieza > 250 ms después del inicio, el de 300 ms (3 frames); llega en el de 400
    const v = timedVerdict(timed(p, 0, 4, 400, 250), 250, 3);
    expect(v).toEqual({ framesOk: false, msChecked: false, msOk: null });
  });

  test('con la cadencia mala, la placa que llega a tiempo en frames queda NO VERIFICADA en ms, aunque pase de 250', () => {
    const v = timedVerdict(timed(every(100, 12), 0, 3, 300, 250), 250, 3);
    expect(v).toEqual({ framesOk: true, msChecked: false, msOk: null });
  });

  test('con buena cadencia (frames de 17 ms), los ms se asertan: 266 ms caen, y también en frames', () => {
    const p = every(17, 40); // debido: el frame de 255 ms (15)
    const late = timed(p, 0, 16, 266, 250);
    expect(timedVerdict(late, 250, 3)).toEqual({ framesOk: false, msChecked: true, msOk: false });
    expect(timedVerdict(timed(p, 0, 8, 133, 250), 250, 3)).toEqual({ framesOk: true, msChecked: true, msOk: true });
  });

  test('dueFrame: el primer frame que empieza más de la cota después del inicio, o el final de la muestra', () => {
    expect(dueFrame(every(100, 12), 2, 250)).toBe(5);
    expect(dueFrame(every(100, 4), 0, 250)).toBe(3);
    expect(dueFrame(every(100, 3), 0, 250)).toBe(3);
  });
});
