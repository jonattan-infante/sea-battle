// O-281 (QA-101 §9; BACKLOG, fila de O-281): cada ronda de input-toggle.spec.ts sale OK, FALLA o NO VERIFICADA. Una ronda con
// menos de 10 frames en su ventana es NO VERIFICADA, y sus condiciones funcionales se siguen asertando: si alguna cae, es FALLA
// con los frames que sean. Las NO VERIFICADAS del test van a 1 anotación NOT_VERIFIED (O-312, caso ii), que el veredicto de (d)
// lee como NO VERIFICADO por anotación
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
    { verdict: ROUND_OK, line: 'retardo 0 ms · Δ 80 · 30 frames' },
    { verdict: ROUND_NOT_VERIFIED, line: 'retardo 0 ms · Δ 120 · 7 frames' },
    { verdict: ROUND_NOT_VERIFIED, line: 'retardo 100 ms · Δ 300 · 1 frames' }
  ] as const;

  test('sin rondas NO VERIFICADAS, ninguna anotación', () => {
    expect(unverifiedRoundsNote('AC-125 (Espacio ×2)', [rounds[0]], MIN, 500)).toBeNull();
  });

  test('con alguna, 1 sola anotación NOT_VERIFIED (caso ii) que cuenta las rondas y da cada una con sus frames', () => {
    const note = unverifiedRoundsNote('AC-125 (Espacio ×2)', rounds, MIN, 500)!;
    expect(note.type).toBe(NOT_VERIFIED);
    expect(note.description).toContain('AC-125 (Espacio ×2): 2 de 3 rondas NO VERIFICADAS');
    expect(note.description).toContain(`menos de ${MIN} frames en 500 ms`);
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
    const nv = unverifiedRoundsNote('AC-128 (a)', [{ verdict: ROUND_NOT_VERIFIED, line: 'x' }], MIN, 500)!;
    expect(gpuVerdict('passed', 'passed', BAD, [nv])).toBe(NOTE_NOT_VERIFIED);
  });
});

// O-337 (BACKLOG, «QA-135 (#179: O-331 y O-281) y QA-136 (#180: O-332 y O-329)», §3): una ronda corta (< 10 frames) sin ninguna
// condición caída se repite, hasta 3 intentos en total, compartidos con el reintento del Δ, que sigue como antes. Una FALLA no se
// repite. Cuenta el último intento, y el registro da cada uno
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
    expect([r.verdict, r.used]).toEqual([ROUND_OK, 3]);
    expect(r.tries).toEqual(['7 frames', '7 frames', 'OK']);
  });

  test('3 cortos: NO VERIFICADA, y no hay un 4.º intento', async () => {
    const r = await run([short, short, short, ok]);
    expect([r.verdict, r.used, r.last.frames]).toEqual([ROUND_NOT_VERIFIED, 3, 7]);
  });

  test('1 corto con una condición caída: FALLA, sin repetir (cae el mutante que repite también una FALLA)', async () => {
    const r = await run([{ failed: ['intenciones'], frames: 5 }, ok]);
    expect([r.verdict, r.used, r.last.failed]).toEqual([ROUND_FAILED, 1, ['intenciones']]);
    expect(r.tries).toEqual(['FALLA (intenciones)']);
  });

  test('una FALLA con frames de sobra tampoco se repite', async () => {
    const r = await run([{ failed: ['selección'], frames: 30 }, ok]);
    expect([r.verdict, r.used]).toEqual([ROUND_FAILED, 1]);
  });

  test('el primero bueno: OK, sin repetir', async () => {
    const r = await run([ok, short]);
    expect([r.verdict, r.used]).toEqual([ROUND_OK, 1]);
    expect(r.tries).toEqual(['OK']);
  });

  test('el Δ fuera de tolerancia se repite como antes, sin juzgar sus otras condiciones, y comparte los 3 intentos', async () => {
    expect(await run([{ failed: [GAP_CHECK, 'latencia'], frames: 30 }, ok])).toMatchObject({ verdict: ROUND_OK, used: 2 });
    expect(await run([gap, short, ok])).toMatchObject({ verdict: ROUND_OK, used: 3, tries: ['Δ', '7 frames', 'OK'] });
    expect(await run([gap, gap, short, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3 });
  });

  // Corrección de la regla A (O-337, run 49225195789 en móvil a 700 ms): un intento con el Δ caído no es válido y no puede
  // ser FALLA, tampoco el 3.º. Si el último tiene el Δ caído, cuenta el último válido
  test('corto, corto y el Δ caído en el 3.º: NO VERIFICADA con el 2.º, no FALLA por el Δ', async () => {
    const second: A = { failed: [], frames: 3 };
    const r = await run([short, second, gap, ok]);
    expect([r.verdict, r.used, r.last]).toEqual([ROUND_NOT_VERIFIED, 3, second]);
    expect(r.tries).toEqual(['7 frames', '3 frames', 'Δ']);
  });

  test('Δ, corto y Δ: NO VERIFICADA con el corto, el único válido', async () => {
    expect(await run([gap, short, gap])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, last: short });
  });

  test('3 veces el Δ fuera: FALLA por el Δ, como antes', async () => {
    const r = await run([gap, gap, gap, ok]);
    expect([r.verdict, r.used, r.last.failed]).toEqual([ROUND_FAILED, 3, [GAP_CHECK]]);
  });

  // La regla A, aceptada por el lead (2026-12-14): un intento con el Δ caído no es una ronda válida y no puede ser FALLA; «una FALLA
  // nunca se repite» vale para las rondas válidas
  test('los 4 casos de la regla A', async () => {
    // 1. Δ caído: se repite
    expect(await run([gap, ok])).toMatchObject({ verdict: ROUND_OK, used: 2, tries: ['Δ', 'OK'] });
    // 2. Δ bien y otra condición caída: FALLA sin repetir, aunque sea corto
    expect(await run([{ failed: ['latencia'], frames: 4 }, ok])).toMatchObject({ verdict: ROUND_FAILED, used: 1 });
    // 3. Todo bien y < 10 frames: se repite
    expect(await run([short, ok])).toMatchObject({ verdict: ROUND_OK, used: 2, tries: ['7 frames', 'OK'] });
    // 4. Tras el 3.º, el veredicto del último válido: corto, corto y una FALLA da FALLA; Δ, Δ y corto, NO VERIFICADA
    expect(await run([short, short, { failed: ['intenciones'], frames: 6 }, ok])).toMatchObject({ verdict: ROUND_FAILED, used: 3 });
    expect(await run([gap, gap, short, ok])).toMatchObject({ verdict: ROUND_NOT_VERIFIED, used: 3, tries: ['Δ', 'Δ', '7 frames'] });
  });

  test('el registro usa la descripción del intento, si se da', async () => {
    let used = 0;
    const seq: (A & { realGap: number })[] = [{ ...gap, realGap: 131 }, { ...ok, realGap: 82 }];
    const r = await withAttempts(async () => seq[used++], MIN, 3, (a) => (a.failed.includes(GAP_CHECK) ? `Δ real ${a.realGap} ms` : undefined));
    expect(r.tries).toEqual(['Δ real 131 ms', 'OK']);
  });
});
