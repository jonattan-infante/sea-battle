// AC-142: cotas, ruido de la máquina y carga mínima. Reglas del veredicto:
// - ruido (carga > 6 al empezar o > 10 en un minuto, o control con event loop p99 > 5 ms): NO VERIFICADO, nunca RECHAZADO;
// - con el ruido dentro, una cota roja es RECHAZADO aunque falte carga (menos carga solo puede esconder un fallo);
// - todo en verde con la carga incompleta: NO VERIFICADO; todo en verde con la carga completa: APROBADO
import { AC142, evaluate, Measured, MIN_CORES, noiseBounds, ServerMinute, START_WAIT_EVERY_MS, START_WAIT_MAX_MS, sumUnknownRejections, waitForQuietLoad } from '../thresholds';

const minute = (o: Partial<ServerMinute> = {}): ServerMinute => ({
  lostTicks: 0,
  eldP99: 2,
  eldMax: 15,
  stepP99: 0.6,
  elu: 0.12,
  heapMinMb: 60,
  rssMinMb: 150,
  heapTotalMb: 90,
  externalMinMb: 4.5,
  cpuPct: 12,
  ...o
});

const ok = (): Measured => ({
  noise: { cores: 12, startLoad: 3, minuteLoads: Array(10).fill(5), controlEldP99: 1.2 },
  response: { n: 400, p95: 95, max: 140 },
  lostOrders: 0,
  disconnects: 0,
  client21: { tried: true, full: true },
  minutes: Array.from({ length: 10 }, () => minute()),
  messagesPerSecond: 10,
  kbPerSecond: 6,
  errorLines: 0,
  unsavedFrames: 0,
  unknownRejections: 0,
  progress: { matched: 20, ready: 20, total: 20 },
  load: { pvpSinkings: 25, npcSinkings: 60, purchases: 14, minFiringMinutes: 9, roleSwap: true, minStoresUse: 12, minSpecialVolleys: 3, storesRefusals: 60, storesRefusalKeys: 2, galleonMinutes: 8 }
});

const failed = (r: ReturnType<typeof evaluate>) => [...r.noise, ...r.checks, ...r.load].filter((c) => !c.pass).map((c) => c.id);

describe('veredicto de AC-142', () => {
  test('todo dentro y la carga completa: APROBADO', () => {
    const r = evaluate(ok(), AC142);
    expect(failed(r)).toEqual([]);
    expect(r.verdict).toBe('APROBADO');
  });

  test.each([
    ['respuesta-p95', (m: Measured) => (m.response = { n: 400, p95: 151, max: 200 })],
    ['respuesta-max', (m: Measured) => (m.response = { n: 400, p95: 100, max: 301 })],
    ['ordenes-perdidas', (m: Measured) => (m.lostOrders = 1)],
    ['desconexiones', (m: Measured) => (m.disconnects = 1)],
    ['cliente-21', (m: Measured) => (m.client21 = { tried: true, full: false })],
    ['ticks-perdidos', (m: Measured) => (m.minutes[3] = minute({ lostTicks: 2 }))],
    ['event-loop-p99', (m: Measured) => (m.minutes[7] = minute({ eldP99: 21 }))],
    ['event-loop-max', (m: Measured) => (m.minutes[0] = minute({ eldMax: 101 }))],
    ['tick-p99', (m: Measured) => (m.minutes[9] = minute({ stepP99: 4.2 }))],
    ['utilizacion', (m: Measured) => (m.minutes[5] = minute({ elu: 0.51 }))],
    ['mensajes-por-segundo', (m: Measured) => (m.messagesPerSecond = 10.01)],
    ['kb-por-segundo', (m: Measured) => (m.kbPerSecond = 12.1)],
    ['heap-crecimiento', (m: Measured) => (m.minutes[0] = minute({ heapMinMb: 39 }))], // 60 − 39 = 21 MB, sin tocar la pendiente 5–10
    ['errores', (m: Measured) => (m.errorLines = 1)],
    ['unsaved', (m: Measured) => (m.unsavedFrames = 3)],
    ['avisos-desconocidos', (m: Measured) => (m.unknownRejections = 1)], // AC-280 d (O-202): un aviso que el bot no sabe leer
    ['progreso', (m: Measured) => (m.progress = { matched: 19, ready: 20, total: 20 })]
  ])('una cota roja (%s) con la carga dentro de los límites: RECHAZADO', (id, breakIt) => {
    const m = ok();
    breakIt(m);
    const r = evaluate(m, AC142);
    expect(r.verdict).toBe('RECHAZADO');
    expect(failed(r)).toEqual([id]);
  });

  test('pendiente del heap en los minutos 5–10 > 1 MB/min: RECHAZADO', () => {
    const m = ok();
    m.minutes = Array.from({ length: 10 }, (_, i) => minute({ heapMinMb: i < 4 ? 60 : 60 + (i - 3) * 1.5 }));
    const r = evaluate(m, AC142);
    expect(failed(r)).toEqual(['heap-pendiente']);
    expect(r.verdict).toBe('RECHAZADO');
  });

  test('memoria externa que crece más de 10 MB de los minutos 3–5 a los 8–10: RECHAZADO', () => {
    const m = ok();
    m.minutes = Array.from({ length: 10 }, (_, i) => minute({ externalMinMb: 4.5 + Math.max(0, i - 2) * 2.5 })); // 4,5 → 17
    const r = evaluate(m, AC142);
    expect(failed(r)).toEqual(['memoria-externa']);
    expect(r.checks.find((c) => c.id === 'memoria-externa')!.value).toBe(12.5);
  });

  test('crecer justo 10 MB de memoria externa no es rojo (≤)', () => {
    const m = ok();
    m.minutes = Array.from({ length: 10 }, (_, i) => minute({ externalMinMb: i >= 7 ? 14.5 : 4.5 }));
    expect(failed(evaluate(m, AC142))).toEqual([]);
  });

  test('el escalón de V8 (heapTotal y RSS +14 MB en el minuto 8) con la memoria externa plana no es rojo: el RSS no tiene cota', () => {
    const m = ok();
    m.minutes = Array.from({ length: 10 }, (_, i) => minute({ rssMinMb: i >= 7 ? 164 : 150, heapTotalMb: i >= 7 ? 104 : 90 }));
    expect(failed(evaluate(m, AC142))).toEqual([]);
  });

  test('un pico de ~2 min (minutos 8 y 9) no es rojo: el mínimo de la ventana de 3 min lo salta', () => {
    const m = ok();
    m.minutes = Array.from({ length: 10 }, (_, i) => minute({ externalMinMb: i === 7 || i === 8 ? 30 : 4.5 }));
    expect(failed(evaluate(m, AC142))).toEqual([]);
  });

  test('CPU de los minutos 9–10 por encima de 1,2 × la de los minutos 1–2: RECHAZADO', () => {
    const m = ok();
    m.minutes[8] = minute({ cpuPct: 15 });
    m.minutes[9] = minute({ cpuPct: 15 }); // 15 > 12 × 1,2 = 14,4
    expect(failed(evaluate(m, AC142))).toEqual(['cpu-deriva']);
  });

  test('cota roja con la carga incompleta: RECHAZADO igualmente', () => {
    const m = ok();
    m.lostOrders = 2;
    m.load.purchases = 3;
    expect(evaluate(m, AC142).verdict).toBe('RECHAZADO');
  });

  test.each([
    ['carga-pvp', (m: Measured) => (m.load.pvpSinkings = 19)],
    ['carga-npc', (m: Measured) => (m.load.npcSinkings = 39)],
    ['carga-compras', (m: Measured) => (m.load.purchases = 9)],
    ['carga-disparos', (m: Measured) => (m.load.minFiringMinutes = 7)],
    ['carga-roles', (m: Measured) => (m.load.roleSwap = false)],
    ['carga-cliente-21', (m: Measured) => (m.client21 = { tried: false, full: false })],
    ['carga-pertrechos', (m: Measured) => (m.load.minStoresUse = 9)], // O-259: ≥ 10 intenciones de uso por bot
    ['carga-andanadas-especiales', (m: Measured) => (m.load.minSpecialVolleys = 0)], // O-259: ≥ 1 andanada especial por bot
    ['carga-rechazos-pertrechos', (m: Measured) => (m.load.storesRefusals = 19)], // O-259: ≥ 20 rechazos de D146 en total
    ['carga-claves-rechazos', (m: Measured) => (m.load.storesRefusalKeys = 1)], // O-259: de ≥ 2 claves distintas
    ['carga-galeon', (m: Measured) => (m.load.galleonMinutes = 4)], // AC-306 (f): ≥ 5 de los 10 minutos con un Galeón a flote
    ['listos', (m: Measured) => (m.progress = { matched: 19, ready: 19, total: 20 })] // O-257: un bot sin dar su último frame
  ])('todo en verde con la carga incompleta (%s): NO VERIFICADO', (id, breakIt) => {
    const m = ok();
    breakIt(m);
    const r = evaluate(m, AC142);
    expect(r.verdict).toBe('NO VERIFICADO');
    expect(failed(r)).toEqual([id]);
    expect(r.reason).toMatch(/carga insuficiente/);
  });

  test.each([
    ['ruido-arranque', (m: Measured) => (m.noise.startLoad = 6.5)],
    ['ruido-minuto', (m: Measured) => (m.noise.minuteLoads[6] = 10.4)],
    ['ruido-control', (m: Measured) => (m.noise.controlEldP99 = 5.2)]
  ])('ruido de la máquina (%s): NO VERIFICADO aunque haya rojos', (id, breakIt) => {
    const m = ok();
    breakIt(m);
    m.minutes[2] = minute({ eldMax: 250 });
    const r = evaluate(m, AC142);
    expect(r.verdict).toBe('NO VERIFICADO');
    expect(r.reason).toMatch(/ruido/);
    expect(failed(r)).toContain(id);
  });

  test('sin los 10 minutos del servidor: NO VERIFICADO en verde, RECHAZADO con un rojo de lo que sí se mide', () => {
    const short = ok();
    short.minutes = short.minutes.slice(0, 5);
    const r = evaluate(short, AC142);
    expect(r.verdict).toBe('NO VERIFICADO');
    expect(r.reason).toMatch(/5 de 10 minutos/);
    expect(r.checks.map((c) => c.id)).not.toContain('heap-pendiente'); // necesita los minutos 5–10
    short.minutes[2] = minute({ eldMax: 130 });
    expect(evaluate(short, AC142).verdict).toBe('RECHAZADO');
  });

  test('sin órdenes medidas o sin minutos del servidor no hay veredicto', () => {
    const none = ok();
    none.response = null;
    expect(evaluate(none, AC142).verdict).toBe('NO VERIFICADO');
    const empty = ok();
    empty.minutes = [];
    expect(evaluate(empty, AC142).verdict).toBe('NO VERIFICADO');
  });
});

// AC-280 (d), O-217 (QA-89): la suma de los bots que alimenta la cota avisos-desconocidos (run.ts). Con 2 bots o más: un
// aviso de un bot que no es el primero también cuenta y deja la corrida en RECHAZADO
describe('sumUnknownRejections (AC-280 d)', () => {
  test('suma los avisos desconocidos de todos los bots y de todos los textos', () => {
    expect(sumUnknownRejections([])).toBe(0);
    expect(sumUnknownRejections([{ unknownRejections: {} }, { unknownRejections: {} }])).toBe(0);
    expect(sumUnknownRejections([{ unknownRejections: {} }, { unknownRejections: { a: 1 } }, { unknownRejections: { a: 2, b: 1 } }])).toBe(4);
  });

  test('1 aviso del segundo bot: la cota avisos-desconocidos en rojo y la corrida RECHAZADO', () => {
    const r = evaluate({ ...ok(), unknownRejections: sumUnknownRejections([{ unknownRejections: {} }, { unknownRejections: { 'Un aviso nuevo': 1 } }]) }, AC142);
    expect([r.verdict, failed(r)]).toEqual(['RECHAZADO', ['avisos-desconocidos']]);
  });
});

// AC-142 en un runner de la CI (producto, 2026-11-29): la regla de ruido depende de N, los núcleos de la máquina (nproc). Con
// N < 4, NO VERIFICADO por máquina; antes de arrancar, carga ≤ N/2; en cada minuto, ≤ mín(10, N − 1). Con 12, como antes
describe('la regla de ruido según los núcleos (N)', () => {
  test.each([
    [12, 6, 10],
    [16, 8, 10],
    [8, 4, 7],
    [5, 2.5, 4], // O-268 (a): un N impar, sin redondear N/2
    [4, 2, 3],
    [3, 1.5, 2]
  ])('con %i núcleos: ≤ %d al arrancar y ≤ %d en cada minuto', (cores, start, minute) => {
    expect(noiseBounds(cores)).toEqual({ startLoadMax: start, minuteLoadMax: minute });
  });

  test('con 12 núcleos, las cotas de siempre (6 y 10)', () => {
    const r = evaluate(ok(), AC142);
    expect(r.noise.map((c) => [c.id, c.limit])).toEqual([
      ['ruido-nucleos', MIN_CORES],
      ['ruido-arranque', 6],
      ['ruido-minuto', 10],
      ['ruido-control', AC142.controlEldP99Ms]
    ]);
  });

  test('con 4 núcleos: carga 2 al arrancar y 3 en cada minuto, APROBADO; 3,2 en un minuto o 2,5 al arrancar, NO VERIFICADO', () => {
    const m = ok();
    m.noise = { cores: 4, startLoad: 2, minuteLoads: Array(10).fill(3), controlEldP99: 1.2 };
    expect(evaluate(m, AC142).verdict).toBe('APROBADO');
    m.noise.minuteLoads[4] = 3.2;
    expect([evaluate(m, AC142).verdict, failed(evaluate(m, AC142))]).toEqual(['NO VERIFICADO', ['ruido-minuto']]);
    m.noise.minuteLoads[4] = 3;
    m.noise.startLoad = 2.5;
    expect([evaluate(m, AC142).verdict, failed(evaluate(m, AC142))]).toEqual(['NO VERIFICADO', ['ruido-arranque']]);
  });

  // O-268 (a), QA-97: sin un N impar ni N = 3, viven Math.floor(cores / 2) y MIN_CORES = 3
  test('con 5 núcleos (N impar): carga 2,5 al arrancar y 4 en cada minuto, APROBADO; 2,6 al arrancar, NO VERIFICADO', () => {
    const m = ok();
    m.noise = { cores: 5, startLoad: 2.5, minuteLoads: Array(10).fill(4), controlEldP99: 1.2 };
    expect(evaluate(m, AC142).verdict).toBe('APROBADO');
    m.noise.startLoad = 2.6;
    expect([evaluate(m, AC142).verdict, failed(evaluate(m, AC142))]).toEqual(['NO VERIFICADO', ['ruido-arranque']]);
  });

  test('con 3 núcleos, NO VERIFICADO por máquina: el mínimo es 4, literal', () => {
    const m = ok();
    m.noise = { cores: 3, startLoad: 0.5, minuteLoads: Array(10).fill(1), controlEldP99: 1.2 };
    const r = evaluate(m, AC142);
    expect(r.verdict).toBe('NO VERIFICADO');
    expect(r.reason).toMatch(/máquina con 3 núcleos \(< 4\)/);
    expect(failed(r)).toEqual(['ruido-nucleos']);
    expect(r.noise.find((c) => c.id === 'ruido-nucleos')?.limit).toBe(4);
  });

  test('con menos de 4 núcleos, NO VERIFICADO por máquina, nunca RECHAZADO aunque haya rojos', () => {
    const m = ok();
    m.noise = { cores: 2, startLoad: 0.5, minuteLoads: Array(10).fill(1), controlEldP99: 1.2 };
    m.minutes[3] = minute({ eldMax: 250 });
    const r = evaluate(m, AC142);
    expect(r.verdict).toBe('NO VERIFICADO');
    expect(r.reason).toMatch(/máquina con 2 núcleos/);
    expect(failed(r)).toEqual(['ruido-nucleos', 'event-loop-max']);
  });
});

// O-257 (QA-95): la fila de la BD se compara con el último frame solo si el bot lo dio listo (en la zona, parado, sin objetivo
// ni marca). Una fila distinta de un bot listo es un fallo del servidor; un bot que no llegó listo no tiene con qué comparar
describe('progreso y bots listos (O-257)', () => {
  test('una fila distinta de un bot listo: RECHAZADO por progreso, aunque otro no llegara listo', () => {
    const m = ok();
    m.progress = { matched: 18, ready: 19, total: 20 };
    const r = evaluate(m, AC142);
    expect([r.verdict, failed(r)]).toEqual(['RECHAZADO', ['progreso', 'listos']]);
  });

  test('los 20 listos y las 20 filas iguales: la cota de progreso en verde con 0 que faltan', () => {
    const r = evaluate(ok(), AC142);
    expect(r.checks.find((c) => c.id === 'progreso')).toMatchObject({ value: 0, limit: 0, pass: true });
    expect(r.load.find((c) => c.id === 'listos')).toMatchObject({ value: 20, limit: 20, pass: true });
  });
});

// O-266 (QA-97): antes de la comprobación «antes de arrancar el servidor», la carga de 1 min se lee cada ≤ 5 s hasta que
// es ≤ N/2, con un tope de 180 s. La cota y el punto de la comprobación no cambian. Reloj y carga falsos, con N = 4
describe('O-266: la espera a que baje la carga antes de arrancar', () => {
  function fakeIo(loads: number[]) {
    let t = 1_000_000;
    const t0 = t;
    const readsAt: number[] = [];
    return {
      readsAt,
      t0,
      now: () => t,
      load: () => {
        readsAt.push(t - t0);
        return loads[Math.min(readsAt.length - 1, loads.length - 1)];
      },
      // Cada sueño avanza el reloj (≤ 5 s) y nunca pasa del tope: un bucle sin tope cae aquí por aserción en lugar de colgar
      // Jest (con sueños de 0 ms, las promesas resueltas no dejan correr ni su timeout)
      sleep: async (ms: number) => {
        expect(ms).toBeGreaterThan(0);
        expect(ms).toBeLessThanOrEqual(START_WAIT_EVERY_MS);
        t += ms;
        expect(t - t0).toBeLessThanOrEqual(START_WAIT_MAX_MS);
      }
    };
  }

  test('con 2,6, 2,3 y 1,9 arranca en la 3.ª lectura y apunta la espera', async () => {
    const io = fakeIo([2.6, 2.3, 1.9]);
    const w = await waitForQuietLoad(noiseBounds(4).startLoadMax, io);
    expect(w).toEqual({ firstLoad: 2.6, waitedS: 10, load: 1.9, quiet: true, reads: 3 });
    expect(io.readsAt).toEqual([0, 5_000, 10_000]);
  });

  test('con 2,5 fija da la carga alta a los 180 s, ni antes ni después', async () => {
    const io = fakeIo([2.5]);
    const w = await waitForQuietLoad(noiseBounds(4).startLoadMax, io);
    expect(START_WAIT_MAX_MS).toBe(180_000);
    expect(w).toMatchObject({ firstLoad: 2.5, waitedS: 180, load: 2.5, quiet: false });
    expect(io.readsAt[io.readsAt.length - 1]).toBe(180_000);
    expect(io.now() - io.t0).toBe(180_000);
  });

  test('ya tranquila, no espera', async () => {
    const io = fakeIo([1.2]);
    expect(await waitForQuietLoad(2, io)).toEqual({ firstLoad: 1.2, waitedS: 0, load: 1.2, quiet: true, reads: 1 });
  });
});
