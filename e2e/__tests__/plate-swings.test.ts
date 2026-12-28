// AC-290 (b), la alarma de vaivenes (BACKLOG, «AC-290: la alarma con el log de dev, y A con una regla medible (O-321)», §2): los
// 4 sitios, el cambio justificado y el vaivén legítimo de e2e/plate-swings.ts, con casos escritos a mano. Las distancias de ship-1
// son las del log de dev del 2026-12-13 en 390×844 (BACKLOG, misma sección, §1)
import { alarm, b1Step, B1Step, Box, Change, describeEntry, Distances, distances, dueFrame, exitTimings, freeElsewhere, fullBodyBefore, hadPass, HiddenSample, PassPlate, PassReading, PASS_WAIT_MS, SiteGeometry, sites, Site, State, StateChange, timed, timedVerdict, toChange, unjustified } from '../plate-swings';
import fs from 'node:fs';
import path from 'node:path';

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

// ---- AC-295 (BACKLOG, «O-333 tras QA-153…», §3): (b1) y la regla 3 juzgadas por las pasadas de la capa ----
// Los 2 casos instrumentados de QA-152 §2 (qa-artifacts/release-1-4/o348/ci del clon principal), en 390×844, con las cajas y los
// bloques del log de la capa. La geometría de cada placa sale de sus 4 cajas en la pasada: abajo, arriba y el borde cercano de los
// costados, a una distancia fija del centro del casco. El contador de pasadas no está en el log: P es el de la última pasada antes de
// ocultarse (cualquier valor sirve; solo cuenta si sube)
const TOP_BAR: Box = [0, 0, 390, 52];
const HUD_390: Box[] = [TOP_BAR, [323.4, 6, 58.6, 40], [16, 704, 52, 52], [286, 60, 88, 88], [302, 756, 72, 72], [234, 776, 52, 52], [322, 684, 52, 52], [16, 776, 52, 52], [80, 704, 52, 52], [140, 704, 52, 52], [200, 704, 52, 52]];
const AVISO: Box = [117, 156, 156, 36];
const P = 441;
// ship-2 (run-49713122150-job1.log:492-497): placa de 68 × 35; abajo, 27,1 px por debajo del casco; arriba acaba 30,7 px por encima; los
// costados, a 24,8 px. ship-13 (run-49711565612-job1.log:553-570): 73 × 35; 19,4, 30,7 y 37,9 px
const geo2 = (x: number, y: number): SiteGeometry => ({ body: [0, 0, 68, 35], hull: [x, y], belowTop: y + 27.1, aboveBottom: y - 30.7, off: 24.8 });
const geo13 = (x: number, y: number): SiteGeometry => ({ body: [0, 0, 73, 35], hull: [x, y], belowTop: y + 19.4, aboveBottom: y - 30.7, off: 37.9 });
const screen = (blocks: Box[]) => ({ W: 390, H: 844, blocks });
const reading = (t: number, passes: number, blocks: Box[]): PassReading => ({ t, passes, ...screen(blocks) });
const plateAt = (g: SiteGeometry, hud: boolean, since: PassPlate['since'] = null): PassPlate => ({ ...g, hud, since });
// (b1) de una placa en lecturas seguidas: el veredicto de cada una
const b1Of = (series: [PassPlate, PassReading][]): B1Step['verdict'][] => {
  let room: B1Step['room'] = null;
  return series.map(([p, r]) => {
    const step = b1Step(room, p, r);
    room = step.room;
    return step.verdict;
  });
};

describe('AC-295: (b1) y la regla 3, juzgadas por las pasadas de la capa', () => {
  test('hadPass: ≥ 1 pasada desde que se ocultó, o ≥ 2 000 ms sin ninguna (O-353)', () => {
    const since = { t: 5000, passes: P };
    expect([hadPass(since, 5100, P), hadPass(since, 5100, P + 1), hadPass(since, 5000 + PASS_WAIT_MS - 1, P), hadPass(since, 5000 + PASS_WAIT_MS, P)]).toEqual([false, true, false, true]);
  });

  test('(1) ship-2, (b1) de la firma: oculta por D41 a los 44,177 s, con 2 lecturas antes de la pasada de los 44,367 s, que la saca a un costado a 28,8 px', () => {
    const blocks = [...HUD_390, AVISO];
    // El casco de la lectura que cayó (b1 a los 44,241 s: «casco (166, 111) … abajo -17 px · izquierda 24 px · derecha 24 px · arriba -7 px»)
    // y el de la anterior, que cayó entre la ocultación y esa (a ≤ 64 ms, QA-152 §2), sin ninguna pasada en medio
    const since = { t: 44177, passes: P };
    const r1 = reading(44210, P, blocks);
    const r2 = reading(44241, P, blocks);
    const q = plateAt(geo2(167, 110), true, since);
    const p = plateAt(geo2(166, 111), true, since);
    // La premisa: es el (b1) que cae con el juicio en ms (oculta en las 2 lecturas, con los 2 costados a ≥ 17 px y dentro)
    const d = distances(p, r2);
    expect([d.sites.abajo.d, d.sites.izquierda.d, d.sites.derecha.d, d.sites.arriba.d].map(Math.round)).toEqual([-17, 24, 24, -7]);
    expect(b1Of([[q, r1], [p, r2]])).toEqual([null, 'sin pasada']);
    // La pasada de los 44,367 s la saca a la derecha, a 28,8 px. Si no la hubiera sacado, la lectura siguiente, ya con la pasada, cuenta
    const after = plateAt(geo2(161.9, 115.8), true, since);
    expect(distances(after, reading(44367, P + 1, blocks)).sites.derecha.d).toBeCloseTo(28.8, 1);
    expect(b1Of([[q, r1], [p, r2], [after, reading(44441, P + 1, blocks)]])).toEqual([null, 'sin pasada', 'cuenta']);
  });

  // O-362 (QA-169 §4.1): las lecturas de la traza del flaky del run 50815050533, shard 9 (flaky-ac290/lecturas.json), con los mismos
  // bloques. La única pasada mientras está oculta, la 274 (44,376 s), la ve a 13,2 px, sin sitio; las 2 lecturas siguientes la ven a
  // 17,0 px, y la pasada 275 (44,744 s) la saca a la derecha
  describe('O-362: (b1) cuenta desde la 1.ª lectura con sitio', () => {
    const blocks = [...HUD_390, AVISO];
    const since = { t: 44235.7, passes: 273 };
    const hidden = (y: number) => plateAt(geo2(161.1, y), true, since);
    const side = (y: number) => distances(geo2(161.1, y), screen(blocks)).sites.derecha.d;
    const series: [PassPlate, PassReading][] = [
      [hidden(91.3), reading(44235.9, 273, blocks)],
      [hidden(98.5), reading(44313, 273, blocks)],
      [hidden(104.04), reading(44510.6, 274, blocks)],
      [hidden(104.04), reading(44710.7, 274, blocks)]
    ];

    test('ship-2 a los 44,7 s: la pasada de antes de tener sitio no cuenta', () => {
      // La premisa: en la pasada 274 no había sitio, en las 2 lecturas sí, y desde que se ocultó hubo una pasada (la regla de antes)
      expect([side(100.23), side(104.04)].map((d) => d.toFixed(1))).toEqual(['13.2', '17.0']);
      expect(hadPass(since, 44710.7, 274)).toBe(true);
      expect(b1Of(series)).toEqual([null, null, null, 'sin pasada']);
      expect(b1Of([...series, [plateAt(geo2(154.5, 112.9), false), reading(44910.9, 275, blocks)]])).toEqual([null, null, null, 'sin pasada', null]);
    });

    test('si la pasada 275, ya con sitio, no la hubiera sacado, la lectura siguiente cuenta', () => {
      expect(b1Of([...series, [hidden(112.9), reading(44910.9, 275, blocks)]])).toEqual([null, null, null, 'sin pasada', 'cuenta']);
    });

    test('la cuenta empieza otra vez si pierde el sitio, si se ve entre medias o si se oculta de nuevo', () => {
      const room = (t: number, passes: number, s = since): [PassPlate, PassReading] => [plateAt(geo2(161.1, 110), true, s), reading(t, passes, blocks)];
      const tight: [PassPlate, PassReading] = [hidden(98.5), reading(44800, 275, blocks)];
      const seen: [PassPlate, PassReading] = [plateAt(geo2(161.1, 110), false), reading(44800, 275, blocks)];
      for (const between of [tight, seen]) expect(b1Of([room(44600, 274), between, room(45000, 276), room(45200, 276), room(45400, 277)])).toEqual([null, null, null, 'sin pasada', 'cuenta']);
      const again = { t: 44700, passes: 275 };
      expect(b1Of([room(44600, 274), room(44800, 275, again), room(45000, 275, again), room(45200, 276, again)])).toEqual([null, null, 'sin pasada', 'cuenta']);
    });

    test('una placa oculta desde antes de empezar a mirar (sin since) se juzga igual', () => {
      const p = plateAt(geo2(161.1, 110), true);
      expect(b1Of([[p, reading(200, 1, blocks)], [p, reading(400, 1, blocks)], [p, reading(600, 2, blocks)]])).toEqual([null, 'sin pasada', 'cuenta']);
    });
  });

  test('(1) ship-13, la regla 3: oculta a los 33,013 s a 7,0 px, y la pasada de los 33,227 s la lleva arriba, a 30,5 px', () => {
    const m = (x: number, y: number) => ({ geo: geo13(x, y), screen: screen(HUD_390) });
    // La muestra de los 150 ms (33,163 s), antes de la pasada: el casco entre el de la pasada de los 32,926 s y el de la de 33,227 s
    const at150: HiddenSample = { t: 33163, passes: P, kind: '150 ms', ...m(253.4, 699.0) };
    const changes: StateChange[] = [
      { t: 30000, id: 'ship-13', state: 'izquierda', hull: [236, 689], passes: P - 20, at: m(236.1, 688.8) },
      { t: 33013, id: 'ship-13', state: 'oculta', hull: [250, 697], passes: P, at: m(249.4, 697), samples: [at150], firstPassMs: 214 },
      { t: 33227, id: 'ship-13', state: 'arriba', hull: [255, 700], passes: P + 1, at: m(254.9, 699.9) }
    ];
    // La premisa: la caja de la izquierda a 7,0 px al ocultarse, y arriba a 30,6 px en la pasada; con la muestra de los 150 ms (el juicio
    // en ms), «oculta» no está justificada: arriba ya cabía
    expect(distances(changes[1].at!.geo, changes[1].at!.screen).sites.izquierda.d).toBeCloseTo(7.0, 0);
    expect(distances(changes[2].at!.geo, changes[2].at!.screen).sites.arriba.d).toBeCloseTo(30.6, 0);
    expect(unjustified('izquierda', 'oculta', distances(at150.geo, at150.screen))).toMatch(/^pasa a oculta con arriba a/);
    // Con el juicio por pasadas: la 1.ª pasada la sacó, así que «oculta» no se juzga, y la entrada en arriba está justificada
    const a = alarm(changes.map((c) => toChange(c)));
    expect(a.unjustified.map((u) => `${u.entry.state}: ${u.entry.why}`)).toEqual([]);
    expect(a.timelines.get('ship-13')!.map((e) => e.state)).toEqual(['izquierda', 'oculta', 'arriba']);
  });

  test('(2) la capa que no pasa: con el contador quieto, una placa oculta con un costado libre da (b1) desde los 2 000 ms (O-353)', () => {
    const blocks = [...HUD_390, AVISO];
    const since = { t: 0, passes: P };
    const p = plateAt(geo2(166, 111), true, since);
    const verdicts = b1Of([0, 400, 800, 1200, 1600, 2000, 2400].map((t) => [p, reading(t, P, blocks)]));
    expect(verdicts).toEqual([null, 'sin pasada', 'sin pasada', 'sin pasada', 'sin pasada', 'cuenta', 'cuenta']);
  });

  test('la regla 3 con la pasada: si la placa sigue oculta tras ella, se juzga con esa muestra; en el límite (2 000 ms), si no llega ninguna', () => {
    const m = (x: number, y: number) => ({ geo: geo13(x, y), screen: screen(HUD_390) });
    const hide = (samples: HiddenSample[]): StateChange => ({ t: 0, id: 'ship-13', state: 'oculta', hull: [250, 697], passes: P, at: m(249.4, 697), samples });
    // Arriba libre en la muestra de la pasada: «oculta» no está justificada (la capa tuvo su pasada y no la sacó)
    expect(toChange(hide([{ t: 150, passes: P, kind: '150 ms', ...m(253.4, 699) }, { t: 120, passes: P + 1, kind: 'pasada', ...m(253.4, 699) }])).dist?.sites.arriba.d).toBeGreaterThan(17);
    // Sin pasada, la del límite; con solo la de 150 ms, ninguna
    expect(toChange(hide([{ t: 150, passes: P, kind: '150 ms', ...m(250, 697) }, { t: PASS_WAIT_MS, passes: P, kind: 'límite', ...m(260, 700) }])).dist?.sites.arriba.d).toBeCloseTo(distances(geo13(260, 700), screen(HUD_390)).sites.arriba.d, 6);
    expect(toChange(hide([{ t: 150, passes: P, kind: '150 ms', ...m(250, 697) }])).dist).toBeNull();
  });
});

// ---- O-353 (BACKLOG, «O-333 tras QA-153…» §2.3; QA-154 §8): los 3 huecos del arnés que dejó el job de 32 del #194 ----
// Los 2 casos reales salen de los artefactos del job (e2e/__tests__/fixtures/qa154-placas.json): ship-1 del job 7, #4 (844×390), y
// ship-13 del job 8, #1 (390×844)
interface Qa154Reading extends PassReading {
  plates: (PassPlate & { id: string; compact: boolean; body: Box })[];
}
const qa154 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/qa154-placas.json'), 'utf8')) as {
  ship1: { changes: StateChange[]; readings: Qa154Reading[] };
  ship13: { changes: StateChange[] };
};

describe('O-353: la regla 1 con la placa compacta, la «oculta» que deshace la 1.ª pasada y el límite de 2 000 ms', () => {
  test('QA154-2, ship-1 a los 104,77 s: la regla 1 se juzga con la caja completa de la última lectura sin compactar', () => {
    const { readings } = qa154.ship1;
    // La página apunta `compact` desde O-353; en los datos de QA-154 sale de la lectura siguiente al cambio (104,968 s)
    const after = readings.find((r) => r.t > 104771.8)!.plates[0];
    expect(after.compact).toBe(true);
    const changes: StateChange[] = qa154.ship1.changes.map((c) => ({ ...c, compact: Math.abs(c.t - 104771.8) < 1 }));
    const change = changes[1];
    // La premisa: con la caja compacta (56 × 8), abajo queda a 21,7 px del botón [196, 326, 52, 52], y la regla 1 no la justifica
    expect(change.at!.geo.body.slice(2)).toEqual([56, 8]);
    expect(unjustified('abajo', 'derecha', distances(change.at!.geo, change.at!.screen))).toMatch(/^deja abajo con su caja a 21\.7 px/);
    // Con la caja completa de la última lectura sin compactar (68 × 35, a los 104,768 s), abajo se monta en el botón: justificado
    const full = fullBodyBefore(readings, change);
    expect(full).toEqual([68, 35]);
    const a = alarm(changes.map((c) => toChange(c, c.compact ? fullBodyBefore(readings, c) : null)));
    expect(a.unjustified.map((u) => `${u.entry.state}: ${u.entry.why}`)).toEqual([]);
    expect(a.timelines.get('ship-1')!.map((e) => e.state)).toEqual(['abajo', 'derecha']);
  });

  // Con la caja compacta fallan la regla 1 (abajo a 21,7 px) y también la 2 (abajo, antes en el orden, parece libre): sin la caja
  // completa no se puede juzgar el cambio, y va al log, como las compactas en (b3)
  test('QA154-2: el cambio de una placa compacta sin ninguna lectura sin compactar antes no se juzga, y lo dice', () => {
    const changes: StateChange[] = qa154.ship1.changes.map((c) => ({ ...c, compact: Math.abs(c.t - 104771.8) < 1 }));
    expect(fullBodyBefore([], changes[1])).toBeNull();
    // La regla 2 sola (desde «oculta» no se mira la 1) también cae con la caja compacta
    expect(unjustified('oculta', 'derecha', distances(changes[1].at!.geo, changes[1].at!.screen))).toMatch(/abajo a 21\.7 px antes en el orden/);
    const a = alarm(changes.map((c) => toChange(c, null)));
    expect(a.unjustified).toEqual([]);
    const e = a.timelines.get('ship-1')![1];
    expect(e.compactSkip).toBe(true);
    expect(describeEntry(e)).toContain('compacta sin una lectura completa antes: no se juzga');
  });

  test('QA154-3, ship-13 a los 9,93 s: la «oculta» que deshace la 1.ª pasada juzga la salida con las distancias al ocultarse, y su vaivén se juzga', () => {
    const changes = qa154.ship13.changes;
    // La premisa: la 1.ª pasada llegó a los 276 ms y la sacó a la derecha; la única muestra, la de 150 ms, es de antes de la pasada
    expect(changes.map((c) => c.state)).toEqual(['abajo', 'oculta', 'derecha', 'abajo']);
    expect(changes[1].firstPassMs).toBeCloseTo(275.6, 1);
    expect(changes[1].samples!.map((x) => [x.kind, x.passes])).toEqual([['150 ms', changes[1].passes]]);
    const a = alarm(changes.map((c) => toChange(c)));
    const tl = a.timelines.get('ship-13')!;
    // (i) la salida de abajo, con abajo a 3,6 px al ocultarse: justificada; (ii) la «oculta» cuenta como juzgada
    expect(tl[1]).toMatchObject({ state: 'oculta', why: null, undone: true });
    // (iii) el vaivén (vuelve a abajo a los 11,49 s) se juzga: legítimo, no «sin distancias»
    expect(a.swings.map((x) => [x.id, x.state, Math.round(x.t), x.legit])).toEqual([['ship-13', 'abajo', 11487, true]]);
    expect(a.unjustified).toEqual([]);
  });

  test('QA154-3: si la salida no estaba justificada al ocultarse, la «oculta» deshecha cae por la regla 1', () => {
    const changes = qa154.ship13.changes.map((c, i) => (i === 1 ? { ...c, at: { ...c.at!, screen: { ...c.at!.screen, blocks: [] } } } : c));
    const a = alarm(changes.map((c) => toChange(c)));
    expect(a.unjustified.map((u) => `${u.entry.state}: ${u.entry.why}`)).toEqual([expect.stringMatching(/^oculta: deja abajo con su caja a .* al ocultarse/)]);
  });

  test('el límite de 2 000 ms: una «oculta» con un costado libre y la 1.ª pasada a los 1 200 ms queda «sin pasada» antes de ella', () => {
    const blocks = [...HUD_390, AVISO];
    const since = { t: 0, passes: P };
    const p = plateAt(geo2(166, 111), true, since);
    // Con el límite de 1 000 ms de AC-295 contaba (b1); con 2 000 ms, no
    expect(PASS_WAIT_MS).toBe(2000);
    expect(b1Of([[p, reading(0, P, blocks)], [p, reading(1100, P, blocks)]])).toEqual([null, 'sin pasada']);
    // Tras la pasada de los 1 200 ms, si la placa siguiera oculta con sitio, sí cuenta
    expect(b1Of([[p, reading(0, P, blocks)], [p, reading(1100, P, blocks)], [p, reading(1300, P + 1, blocks)]])).toEqual([null, 'sin pasada', 'cuenta']);
  });
});
