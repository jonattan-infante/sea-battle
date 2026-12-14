// O-281 (QA-101 §9; BACKLOG, fila de O-281): cada ronda de input-toggle.spec.ts sale OK, FALLA o NO VERIFICADA. Una ronda con
// menos de 10 frames en su ventana es NO VERIFICADA, y sus condiciones funcionales se siguen asertando: si alguna cae, es FALLA
// con los frames que sean. Las NO VERIFICADAS del test van a 1 anotación NOT_VERIFIED (O-312, caso ii), que el veredicto de (d)
// lee como NO VERIFICADO por anotación
import { CADENCE_NOT_VERIFIED, cadenceStats, FRAME_FREE_FAIL, gpuVerdict, NOT_VERIFIED, NOTE_NOT_VERIFIED, notVerifiedNotes } from '../cadence';
import { failedChecks, FRAME_FREE_CHECKS, frameFreeFailNote, ROUND_FAILED, ROUND_NOT_VERIFIED, ROUND_OK, roundVerdict, unverifiedRoundsNote } from '../frame-rule';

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

  test('las marcadas son las intenciones, el servidor (con reparando y sin reparar) y la secuencia; no la latencia ni lo muestreado tras 50 ms', () => {
    expect([...FRAME_FREE_CHECKS].sort()).toEqual(['intenciones', 'reparando', 'secuencia', 'servidor', 'sin reparar']);
    for (const c of ['latencia', 'cambios tras 50 ms', 'fuera del estado final', 'Δ']) expect(FRAME_FREE_CHECKS).not.toContain(c);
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
