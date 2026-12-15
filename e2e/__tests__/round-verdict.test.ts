// O-281 (QA-101 §9; BACKLOG, fila de O-281): cada ronda de input-toggle.spec.ts sale OK, FALLA o NO VERIFICADA. Una ronda con
// menos de 10 frames en su ventana es NO VERIFICADA, y sus condiciones funcionales se siguen asertando: si alguna cae, es FALLA
// con los frames que sean. Las NO VERIFICADAS del test van a 1 anotación NOT_VERIFIED (O-312, caso ii), que el veredicto de (d)
// lee como NO VERIFICADO por anotación. Desde O-344, su motivo da las cuentas de sus intentos: cortos y con el Δ fuera
import { CADENCE_NOT_VERIFIED, cadenceStats, FRAME_FREE_FAIL, gpuVerdict, NOT_VERIFIED, NOTE_NOT_VERIFIED, notVerifiedNotes } from '../cadence';
import { failedChecks, FRAME_FREE_CHECKS, frameFreeFailNote, GAP_CHECK, ROUND_FAILED, ROUND_NOT_VERIFIED, ROUND_OK, roundVerdict, unverifiedRoundsNote, withAttempts } from '../frame-rule';

const MIN = 10;

describe('O-281 (a): el veredicto de una ronda', () => {
  test('todas las condiciones y 10 frames o más: OK', () => {
    expect(roundVerdict([], 10, MIN)).toBe(ROUND_OK);
    expect(roundVerdict([], 31, MIN)).toBe(ROUND_OK);
  });

  test('todas las condiciones y menos de 10 frames: NO VERIFICADA, no FALLA', () => {
    expect(roundVerdict([], 9, MIN)).toBe(ROUND_NOT_VERIFIED);
    expect(roundVerdict([], 0, MIN)).toBe(ROUND_NOT_VERIFIED);
  });

  test('una condición funcional que cae: FALLA, también con menos de 10 frames (el mutante de la intención doble con E2E_MIN_FRAME_MS=700)', () => {
    expect(roundVerdict(['intenciones'], 30, MIN)).toBe(ROUND_FAILED);
    expect(roundVerdict(['intenciones'], 1, MIN)).toBe(ROUND_FAILED);
    expect(roundVerdict(['latencia', 'secuencia'], 0, MIN)).toBe(ROUND_FAILED);
  });
});

describe('O-281 (a): las condiciones que caen, por su nombre', () => {
  test('en el orden en que se dan, y ninguna si se cumplen todas', () => {
    expect(failedChecks({ Δ: true, intenciones: false, servidor: true, latencia: false })).toEqual(['intenciones', 'latencia']);
    expect(failedChecks({ Δ: true, intenciones: true })).toEqual([]);
  });
});

describe('O-281 (b): la anotación del test y lo que lee el veredicto de (d)', () => {
  const rounds = [
    { verdict: ROUND_OK, line: 'retardo 0 ms · Δ 80 · 30 frames', repeats: { short: 0, gapOff: 0 } },
    { verdict: ROUND_NOT_VERIFIED, line: 'retardo 0 ms · Δ 120 · 7 frames', repeats: { short: 3, gapOff: 0 } },
    { verdict: ROUND_NOT_VERIFIED, line: 'retardo 100 ms · Δ 300 · 1 frames', repeats: { short: 2, gapOff: 1 } }
  ] as const;

  test('sin rondas NO VERIFICADAS, ninguna anotación', () => {
    expect(unverifiedRoundsNote('AC-125 (Espacio ×2)', [rounds[0]], MIN, 500)).toBeNull();
  });

  test('con alguna, 1 sola anotación NOT_VERIFIED (caso ii) que cuenta las rondas y da cada una con sus frames', () => {
    const note = unverifiedRoundsNote('AC-125 (Espacio ×2)', rounds, MIN, 500)!;
    expect(note.type).toBe(NOT_VERIFIED);
    expect(note.description).toContain('AC-125 (Espacio ×2): 2 de 3 rondas NO VERIFICADAS');
    expect(note.description).toContain(`corto: < ${MIN} frames en 500 ms`);
    expect(note.description).toContain('retardo 0 ms · Δ 120 · 7 frames');
    expect(note.description).toContain('retardo 100 ms · Δ 300 · 1 frames');
    expect(note.description).not.toContain('Δ 80');
    expect(notVerifiedNotes([note])).toEqual([{ text: note.description, inFrames: false }]);
  });

  test('el test que pasa con esa anotación sale NO VERIFICADO por anotación en (d), y sin ella, verde', () => {
    const note = unverifiedRoundsNote('AC-128 (a)', rounds, MIN, 500)!;
    expect(gpuVerdict('passed', 'passed', null, [note])).toBe(NOTE_NOT_VERIFIED);
    expect(gpuVerdict('passed', 'passed', null, [])).toBe('verde');
  });
});

// O-281 (b), con la salvaguarda de (d) (BACKLOG.md:4510): «un rojo en una aserción que no depende del ritmo de frames (una intención
// de más, un cruce en px² o la secuencia de estados) es un rojo de verdad aunque la cadencia no pase la vara». La latencia, los
// cambios tras 50 ms y el «fuera del estado final» se miden desde los 50 ms de la pulsación y dependen del ritmo: no se marcan
describe('O-281 (b): las aserciones que no dependen de los frames, marcadas para (d)', () => {
  const BAD = cadenceStats(Array.from({ length: 600 }, (_, i) => (i % 3 === 0 ? 100 : 16.7))); // no pasa la vara (25 %)
  const fail = (failed: string[]) => [{ failed, line: 'retardo 0 ms, Δ 80 ms: 3 frames' }];

  // O-338 (BACKLOG, «QA-135 (#179: O-331 y O-281) y QA-136 (#180: O-332 y O-329)», §3): suma «selección», «panel» y «aviso», que
  // se leen del estado final (el store y el DOM al acabar la ronda, y el aviso que llega por la red), y nada más
  test('las marcadas son las intenciones, el servidor (con reparando y sin reparar), la secuencia, y desde O-338 la selección, el panel y el aviso; no la latencia ni lo muestreado tras 50 ms', () => {
    expect([...FRAME_FREE_CHECKS].sort()).toEqual(['aviso', 'intenciones', 'panel', 'reparando', 'secuencia', 'selección', 'servidor', 'sin reparar']);
    for (const c of ['latencia', 'cambios tras 50 ms', 'fuera del estado final', GAP_CHECK, 'casco', 'objetivo', 'sin destino', 'fuera de "firing"']) expect(FRAME_FREE_CHECKS).not.toContain(c);
  });

  test.each(['selección', 'panel', 'aviso'])('O-338: una ronda con < 10 frames que solo cae en «%s» es FALLA, anota FRAME_FREE_FAIL y (d) da rojo con la cadencia mala', (check) => {
    expect(roundVerdict([check], 3, MIN)).toBe(ROUND_FAILED);
    const note = frameFreeFailNote('AC-125 (Esc ×2)', fail([check]))!;
    expect(note.type).toBe(FRAME_FREE_FAIL);
    expect(note.description).toContain(`cae en ${check}`);
    expect(gpuVerdict('failed', 'passed', BAD, [note])).toBe('rojo');
  });

  test('una ronda que cae solo en condiciones sin marcar no anota nada', () => {
    expect(frameFreeFailNote('AC-125 (Espacio ×2)', fail(['latencia', 'cambios tras 50 ms', 'fuera del estado final']))).toBeNull();
    expect(frameFreeFailNote('AC-125 (Espacio ×2)', [])).toBeNull();
  });

  test('una que cae en alguna marcada anota FRAME_FREE_FAIL con la ronda y solo las marcadas', () => {
    const note = frameFreeFailNote('AC-125 (Espacio ×2)', fail(['intenciones', 'latencia']))!;
    expect(note.type).toBe(FRAME_FREE_FAIL);
    expect(note.description).toBe('AC-125 (Espacio ×2): retardo 0 ms, Δ 80 ms: 3 frames, cae en intenciones');
    expect(notVerifiedNotes([note])).toEqual([]); // no es una anotación de NO VERIFICADA
  });

  test('intención de más con la cadencia mala: rojo de verdad en (d) (el mutante de la intención doble con E2E_MIN_FRAME_MS=700)', () => {
    const note = frameFreeFailNote('AC-125 (Espacio ×2)', fail(['intenciones']))!;
    expect(gpuVerdict('failed', 'passed', BAD, [note])).toBe('rojo');
  });

  test('latencia alta con la cadencia mala: NO VERIFICADO por cadencia, como hoy', () => {
    expect(frameFreeFailNote('AC-125 (Espacio ×2)', fail(['latencia']))).toBeNull();
    expect(gpuVerdict('failed', 'passed', BAD, [])).toBe(CADENCE_NOT_VERIFIED);
  });

  test('cambios tras 50 ms con la cadencia mala: NO VERIFICADO por cadencia', () => {
    expect(frameFreeFailNote('AC-125 (Espacio ×2)', fail(['cambios tras 50 ms']))).toBeNull();
    expect(gpuVerdict('failed', 'passed', BAD, [])).toBe(CADENCE_NOT_VERIFIED);
  });

  test('la marca no cambia nada si el test pasa, ni tapa una anotación de NO VERIFICADA', () => {
    const nv = unverifiedRoundsNote('AC-128 (a)', [{ verdict: ROUND_NOT_VERIFIED, line: 'x', repeats: { short: 3, gapOff: 0 } }], MIN, 500)!;
    expect(gpuVerdict('passed', 'passed', BAD, [nv])).toBe(NOTE_NOT_VERIFIED);
  });
});

// O-337 (BACKLOG, «QA-135 (#179: O-331 y O-281) y QA-136 (#180: O-332 y O-329)», §3), con la precisión sobre el #184 (QA-140,
// §2 y §3 de su sección en BACKLOG, con el paso 1 que añadió producto): los 3 intentos de una ronda se reparten entre el Δ y los
// frames, y cada intento se juzga en este orden. (1) Si cae una condición marcada (FRAME_FREE_CHECKS), FALLA aunque el Δ haya
// caído. (2) Si cae el Δ, no se juzga más y se repite. (3) Si cae otra condición, FALLA, tenga los frames que tenga (O-281 a: así
// I2 y E2 siguen en rojo a 700 ms). (4) Con < 10 frames, se repite. (5) Si no, OK. Una FALLA no se repite, y si ningún intento
// acaba en OK ni en FALLA, la ronda queda NO VERIFICADA, también con el Δ caído en los 3. El registro da cada intento con su
// medida (el Δ real y los frames) y su estado
describe('O-337: los intentos de una ronda', () => {
  type A = { failed: string[]; frames: number };
  // Corre una secuencia fija de intentos y cuenta cuántos se usaron
  const run = async (seq: A[]) => {
    let used = 0;
    const r = await withAttempts(async () => seq[used++], MIN, 3);
    return { ...r, used };
  };
  const ok: A = { failed: [], frames: 30 };
  const short: A = { failed: [], frames: 7 };
  const gap: A = { failed: [GAP_CHECK], frames: 30 };

  test('2 cortos y 1 bueno: OK, en 3 intentos', async () => {
    const r = await run([short, short, ok]);
    expect([r.verdict, r.used, r.failed]).toEqual([ROUND_OK, 3, []]);
    expect(r.tries).toEqual(['7 frames → corto', '7 frames → corto', '30 frames → OK']);
  });

  test('3 cortos: NO VERIFICADA, y no hay un 4.º intento', async () => {
    const r = await run([short, short, short, ok]);
    expect([r.verdict, r.used, r.last.frames, r.failed]).toEqual([ROUND_NOT_VERIFIED, 3, 7, []]);
  });

  test('1 corto con una condición caída: FALLA, sin repetir (cae el mutante que repite también una FALLA)', async () => {
    const r = await run([{ failed: ['intenciones'], frames: 5 }, ok]);
    expect([r.verdict, r.used, r.failed]).toEqual([ROUND_FAILED, 1, ['intenciones']]);
    expect(r.tries).toEqual(['5 frames → FALLA (intenciones)']);
  });

  test('una FALLA con frames de sobra tampoco se repite', async () => {
    const r = await run([{ failed: ['selección'], frames: 30 }, ok]);
    expect([r.verdict, r.used, r.failed]).toEqual([ROUND_FAILED, 1, ['selección']]);
  });

  test('el primero bueno: OK, sin repetir', async () => {
    const r = await run([ok, short]);
    expect([r.verdict, r.used]).toEqual([ROUND_OK, 1]);
    expect(r.tries).toEqual(['30 frames → OK']);
  });

  test('el Δ fuera de tolerancia se repite, sin juzgar sus condiciones sin marcar, y comparte los 3 intentos', async () => {
    expect(await run([{ failed: [GAP_CHECK, 'latencia'], frames: 30 }, ok])).toMatchObject({ verdict: ROUND_OK, used: 2, failed: [] });
    expect(await run([gap, short, ok])).toMatchObject({ verdict: ROUND_OK, used: 3, tries: ['30 frames → Δ fuera', '7 frames → corto', '30 frames → OK'] });
  });

  test('corto, corto y el Δ caído en el 3.º: NO VERIFICADA, no FALLA por el Δ', async () => {
    const r = await run([short, { failed: [], frames: 3 }, gap, ok]);
    expect([r.verdict, r.used, r.failed]).toEqual([ROUND_NOT_VERIFIED, 3, []]);
    expect(r.tries).toEqual(['7 frames → corto', '3 frames → corto', '30 frames → Δ fuera']);
  });

  // La precisión sobre el #184 (QA-140, punto (a) de su §4, con la corrección del lead): el único cambio frente a O-337 es que
  // el Δ caído en los 3 intentos da NO VERIFICADA, no FALLA (Δ)
  describe('precisión sobre el #184 (QA-140)', () => {
    test('Δ caído con las intenciones caídas → FALLA (cae el mutante que evalúa el Δ antes que las condiciones marcadas)', async () => {
      const r = await run([{ failed: [GAP_CHECK, 'intenciones', 'latencia'], frames: 1 }, ok]);
      expect([r.verdict, r.used, r.failed]).toEqual([ROUND_FAILED, 1, ['intenciones']]);
      expect(r.tries).toEqual(['1 frames → FALLA (intenciones), con el Δ fuera']);
    });

    test.each([...FRAME_FREE_CHECKS])('Δ caído con «%s» caída, una condición marcada → FALLA en ese intento', async (check) => {
      expect(await run([{ failed: [GAP_CHECK, check], frames: 30 }, ok])).toMatchObject({ verdict: ROUND_FAILED, used: 1, failed: [check] });
    });

    test('Δ caído con solo condiciones sin marcar caídas → se repite', async () => {
      expect(await run([{ failed: [GAP_CHECK, 'latencia', 'cambios tras 50 ms', 'objetivo'], frames: 30 }, ok])).toMatchObject({ verdict: ROUND_OK, used: 2, failed: [] });
    });

    test('Δ, Δ, Δ → NO VERIFICADA', async () => {
      expect(await run([gap, gap, gap, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, failed: [] });
    });

    test('corto, corto, corto con una condición caída en el 1.º → FALLA en el 1.º', async () => {
      expect(await run([{ failed: ['intenciones'], frames: 1 }, short, short])).toMatchObject({ verdict: ROUND_FAILED, used: 1, failed: ['intenciones'] });
    });

    test('corto, corto, corto sin condiciones caídas → NO VERIFICADA', async () => {
      expect(await run([short, short, short, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, failed: [] });
    });

    test('el Δ caído en los 3 intentos: NO VERIFICADA, no FALLA (Δ), sin condiciones caídas (cae el mutante que vuelve a FALLA (Δ))', async () => {
      const r = await run([gap, gap, { failed: [GAP_CHECK, 'latencia'], frames: 4 }, ok]);
      expect([r.verdict, r.used, r.failed]).toEqual([ROUND_NOT_VERIFIED, 3, []]);
      expect(r.tries).toEqual(['30 frames → Δ fuera', '30 frames → Δ fuera', '4 frames → Δ fuera']);
    });

    test('1 intento con el Δ caído y 2 cortos: NO VERIFICADA', async () => {
      expect(await run([gap, short, short, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, failed: [] });
    });

    test('1 con el Δ caído y después 1 válido que pasa: OK', async () => {
      expect(await run([gap, ok])).toMatchObject({ verdict: ROUND_OK, used: 2, failed: [] });
    });

    test('1 válido con una condición caída: FALLA, sin repetir', async () => {
      expect(await run([{ failed: ['servidor'], frames: 30 }, ok])).toMatchObject({ verdict: ROUND_FAILED, used: 1, failed: ['servidor'] });
    });

    // QA140-2 (QA-REPORT-2026-12-14-140): el caso del §4 (a) de producto que cc06eb0 había perdido al quitar «los 4 casos de la
    // regla A». Cae el mutante MD de QA (con el Δ bien, un intento corto en el que solo cae una condición sin marcar se repite)
    test('Δ bien, < 10 frames y la latencia caída: FALLA, sin repetir', async () => {
      const r = await run([{ failed: ['latencia'], frames: 4 }, ok]);
      expect([r.verdict, r.used, r.failed]).toEqual([ROUND_FAILED, 1, ['latencia']]);
      expect(r.tries).toEqual(['4 frames → FALLA (latencia)']);
    });

    // Los otros casos de «los 4 casos de la regla A» y de los tests de 2cfc6fd que cc06eb0 quitó sin sustituto
    test('corto, corto y una condición caída en el 3.º: FALLA en el 3.º', async () => {
      expect(await run([short, short, { failed: ['intenciones'], frames: 6 }, ok])).toMatchObject({ verdict: ROUND_FAILED, used: 3, failed: ['intenciones'] });
    });

    test('Δ, Δ y corto: NO VERIFICADA', async () => {
      expect(await run([gap, gap, short, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, failed: [], tries: ['30 frames → Δ fuera', '30 frames → Δ fuera', '7 frames → corto'] });
    });

    test('Δ, corto y Δ: NO VERIFICADA', async () => {
      expect(await run([gap, short, gap, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, failed: [] });
    });

    test('el Δ caído y después 1 corto con una condición caída: FALLA, sin repetir (E2 e I2 con 700 ms siguen en rojo)', async () => {
      expect(await run([gap, { failed: ['selección', 'panel'], frames: 1 }, ok])).toMatchObject({ verdict: ROUND_FAILED, used: 2, failed: ['selección', 'panel'] });
    });
  });

  test('el registro da la medida de cada intento (el Δ real y los frames) y su estado, si el spec la da', async () => {
    let used = 0;
    const seq: (A & { realGap: number })[] = [{ ...gap, realGap: 131 }, { ...short, realGap: 84 }, { ...ok, realGap: 82 }];
    const r = await withAttempts(async () => seq[used++], MIN, 3, (a) => `Δ real ${a.realGap} ms, ${a.frames} frames`);
    expect(r.tries).toEqual(['Δ real 131 ms, 30 frames → Δ fuera', 'Δ real 84 ms, 7 frames → corto', 'Δ real 82 ms, 30 frames → OK']);
  });
});


// O-344 (QA145-1; BACKLOG, «O-344 (QA145-1): el motivo de una ronda NO VERIFICADA»): la anotación daba siempre «menos de 10 frames»
// como motivo, también en la ronda de QA-145, de 13 frames y con el Δ fuera en sus 3 intentos. Ahora da las cuentas de sus
// intentos, «k cortos de frames y m con el Δ fuera de ±40 ms», que dicen también el motivo de una ronda mixta. Con varias rondas
// NO VERIFICADAS, el encabezado suma sus intentos y cada ronda da los suyos
describe('O-344: el motivo de una ronda NO VERIFICADA, con las cuentas de sus intentos', () => {
  type T = { failed: string[]; frames: number; realGap: number };
  const gapOff = (realGap: number, frames: number): T => ({ failed: [GAP_CHECK], frames, realGap });
  const short = (realGap: number, frames: number): T => ({ failed: [], frames, realGap });
  const ok = (realGap: number): T => ({ failed: [], frames: 30, realGap });
  // Una ronda con sus intentos, y su línea como la da input-toggle.spec.ts (fmtRound)
  const round = async (seq: T[], delay: number, gap: number) => {
    let used = 0;
    const r = await withAttempts(async () => seq[used++], MIN, 3, (a) => `Δ real ${a.realGap} ms, ${a.frames} frames`);
    return { verdict: r.verdict, repeats: r.repeats, line: `retardo ${delay} ms, Δ ${gap} ms: ${r.last.frames} frames${r.tries.length > 1 ? ` (intentos: ${r.tries.join('; ')})` : ''}` };
  };
  // La de QA-145 (c2/gpu-tests-intento-2.log:511): AC-125 con el botón Atacar ×2 en 390×844, retardo 100 ms y Δ 200 ms
  const qa145 = () => round([gapOff(141, 12), gapOff(135, 11), gapOff(296, 13)], 100, 200);
  const mixed = () => round([gapOff(131, 30), short(84, 7), short(82, 3)], 0, 80);
  const okRound = async (gap: number) => round([ok(gap)], 0, gap);
  const HEAD = 'corto: < 10 frames en 500 ms, y sus condiciones funcionales sí se asertan';

  test('withAttempts cuenta los intentos que se repiten: los cortos y los del Δ fuera', async () => {
    expect((await qa145()).repeats).toEqual({ short: 0, gapOff: 3 });
    expect((await mixed()).repeats).toEqual({ short: 2, gapOff: 1 });
    expect((await round([short(80, 7), gapOff(150, 30), ok(82)], 0, 80)).repeats).toEqual({ short: 1, gapOff: 1 }); // OK al 3.º
    expect((await round([{ failed: [GAP_CHECK, 'intenciones'], frames: 30, realGap: 150 }], 0, 80)).repeats).toEqual({ short: 0, gapOff: 0 }); // una FALLA no cuenta
  });

  test('la ronda de QA-145 (3 intentos con el Δ fuera, de 12, 11 y 13 frames) da «0 cortos y 3 con el Δ fuera», y no «menos de 10 frames»', async () => {
    const rounds = [await qa145(), ...(await Promise.all([80, 120, 200, 300, 80, 120, 300].map(okRound)))];
    const note = unverifiedRoundsNote('AC-125 (botón Atacar ×2, 390×844)', rounds, MIN, 500)!;
    expect(note.description).toBe(
      `AC-125 (botón Atacar ×2, 390×844): 1 de 8 rondas NO VERIFICADAS (en sus intentos, 0 cortos de frames y 3 con el Δ fuera de ±40 ms; ${HEAD}): ` +
        'retardo 100 ms, Δ 200 ms: 13 frames (intentos: Δ real 141 ms, 12 frames → Δ fuera; Δ real 135 ms, 11 frames → Δ fuera; Δ real 296 ms, 13 frames → Δ fuera)'
    );
    expect(note.description).not.toContain('menos de');
  });

  test('una ronda mixta da sus 2 cuentas', async () => {
    const note = unverifiedRoundsNote('AC-128 (d)', [await mixed(), await okRound(120)], MIN, 500)!;
    expect(note.description).toContain(`1 de 2 rondas NO VERIFICADAS (en sus intentos, 2 cortos de frames y 1 con el Δ fuera de ±40 ms; ${HEAD}): retardo 0 ms, Δ 80 ms: 3 frames (intentos: `);
  });

  test('con varias, el encabezado suma los intentos de todas y cada ronda da los suyos', async () => {
    const note = unverifiedRoundsNote('AC-125 (Esc ×2)', [await qa145(), await okRound(120), await mixed()], MIN, 500)!;
    expect(note.description).toContain(`2 de 3 rondas NO VERIFICADAS (en sus intentos, 2 cortos de frames y 4 con el Δ fuera de ±40 ms; ${HEAD}): `);
    const parts = note.description.split(' | ');
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(/: retardo 100 ms, Δ 200 ms: 13 frames \(intentos: [^)]*\) → 0 cortos de frames y 3 con el Δ fuera de ±40 ms$/);
    expect(parts[1]).toMatch(/^retardo 0 ms, Δ 80 ms: 3 frames \(intentos: [^)]*\) → 2 cortos de frames y 1 con el Δ fuera de ±40 ms$/);
  });
});
