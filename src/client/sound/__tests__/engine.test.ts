/** @jest-environment jsdom */
// El reproductor (AC-300 a, AC-301, AC-302 y AC-303 c y d) con un Web Audio de mentira que cuenta lo que se le pide y lleva su
// propio reloj. Lo que suena de verdad lo prueba e2e/sound.spec.ts
import { ceiling, MAX_VOICES } from '../mix';
import { SAMPLE_RATE } from '../synth';

// Aquí solo importa cuánto dura cada uno; las muestras las prueba synth.test.ts
jest.mock('../synth', () => {
  const seconds = { cannon: 1.05, hit: 0.45, splash: 0.7, sink: 2.7, coin: 0.45 };
  return { SAMPLE_RATE: 48_000, synthesize: (k: keyof typeof seconds) => new Float32Array(Math.round(seconds[k] * 48_000)) };
});

type Engine = InstanceType<typeof import('../engine').SoundEngine>;

let now = 0;
const contexts: FakeContext[] = [];
let resumes: 'at-once' | 'never' = 'at-once';
let creationMs = () => 0; // lo que bloquea el hilo crear un AudioContext
let suspends: 'always' | 'only-running' = 'always'; // only-running: el navegador ignora suspend() mientras arranca

class FakeParam {
  calls: [string, number, number?][] = [];
  value = 1;
  setTargetAtTime(v: number, t: number) {
    this.calls.push(['target', v, t]);
    this.value = v;
  }
  setValueAtTime(v: number, t: number) {
    this.calls.push(['set', v, t]);
    this.value = v;
  }
  cancelScheduledValues() {
    this.calls = [];
  }
}
class FakeNode {
  to: FakeNode | null = null;
  unplugged = false;
  connect(n: FakeNode) {
    this.to = n;
    return n;
  }
  disconnect() {
    this.unplugged = true;
  }
  gain = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  curve: Float32Array | null = null;
}
class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  playbackRate = new FakeParam();
  onended: (() => void) | null = null;
  startAt = NaN;
  stopAt = Infinity;
  constructor(readonly ctx: FakeContext) {
    super();
  }
  start(t: number) {
    this.startAt = t;
    this.ctx.sources.push(this);
  }
  stop(t: number) {
    this.stopAt = Math.min(this.stopAt, t);
  }
  endAt() {
    return Math.min(this.stopAt, this.startAt + this.buffer!.length / SAMPLE_RATE / this.playbackRate.value);
  }
}
class FakeBuffer {
  static made = 0;
  length: number;
  constructor(o: { length: number }) {
    this.length = o.length;
    FakeBuffer.made++;
  }
  copyToChannel() {}
}
class FakeContext {
  state: 'suspended' | 'running' | 'closed' | 'interrupted' = 'suspended';
  currentTime = 0;
  baseLatency = 0.01;
  destination = new FakeNode();
  sources: FakeSource[] = [];
  onstatechange: (() => void) | null = null;
  constructor() {
    now += creationMs();
    contexts.push(this);
  }
  set(state: FakeContext['state']) {
    this.state = state;
    this.onstatechange?.();
  }
  resume() {
    if (resumes === 'at-once') this.set('running');
    return Promise.resolve();
  }
  suspend() {
    if (suspends === 'always' || this.state === 'running') this.set('suspended');
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
  gains: FakeNode[] = [];
  createGain() {
    const g = new FakeNode();
    this.gains.push(g);
    return g;
  }
  // El volumen general: el 2.º que crea buildMixer
  master() {
    return this.gains[1].gain;
  }
  createDynamicsCompressor() {
    return new FakeNode();
  }
  createWaveShaper() {
    return new FakeNode();
  }
  createBufferSource() {
    return new FakeSource(this);
  }
  // Los que suenan en este instante, o en cuanto arranque
  sounding() {
    return this.sources.filter((s) => !s.to!.unplugged && s.startAt <= this.currentTime && s.endAt() > this.currentTime);
  }
  advance(seconds: number) {
    now += seconds * 1000;
    if (this.state !== 'running') return;
    const before = this.currentTime;
    this.currentTime += seconds;
    for (const s of this.sources) if (s.endAt() > before && s.endAt() <= this.currentTime) s.onended?.();
  }
}

const w = window as unknown as Record<string, unknown>;
let SoundEngine: typeof import('../engine').SoundEngine;
let engine: Engine;
let hidden = false;

const setHidden = (v: boolean) => {
  hidden = v;
  document.dispatchEvent(new Event('visibilitychange'));
};
// Un gesto y lo que tarda en pedirse el audio después
const gesture = (type = 'pointerup') => {
  window.dispatchEvent(new Event(type));
  now += 60;
  jest.advanceTimersByTime(60);
};
// ms que pasan, para el motor y para sus temporizadores
const pass = (ms: number) => {
  now += ms;
  jest.advanceTimersByTime(ms);
};
// Los frames, a mano: solo se pinta al llamar a lo que devuelve
const holdFrames = () => {
  let queue: FrameRequestCallback[] = [];
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => queue.push(cb));
  return () => {
    const run = queue;
    queue = [];
    for (const cb of run) cb(now);
  };
};
const activation = (hasBeenActive: boolean) => Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive } });
const outcomes = () => engine.stats().log.map((r) => r.outcome);
const wait = async (seconds: number) => {
  contexts[contexts.length - 1]?.advance(seconds);
  await jest.advanceTimersByTimeAsync(seconds * 1000);
};
// Lo mismo a pasos de 50 ms: cada sonido acaba a su hora, y los plazos que cuentan desde ahí, también
const live = async (seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 20); i++) await wait(0.05);
};

beforeEach(async () => {
  jest.resetModules();
  jest.useFakeTimers({ doNotFake: ['performance'] });
  now = 1000;
  hidden = false;
  resumes = 'at-once';
  suspends = 'always';
  creationMs = () => 0;
  contexts.length = 0;
  FakeBuffer.made = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  w.AudioContext = FakeContext;
  w.AudioBuffer = FakeBuffer;
  ({ SoundEngine } = await import('../engine'));
  engine = new SoundEngine({ on: true, volume: 60 });
});
afterEach(() => {
  engine.dispose();
  delete (navigator as unknown as Record<string, unknown>).userActivation;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('AC-301: el primer gesto', () => {
  test('antes de él no se crea ningún AudioContext y no suena nada; después, lo siguiente sí y lo anterior no', () => {
    engine.play('cannon', true, 0);
    engine.play('hit', false, 10);
    expect(contexts).toHaveLength(0);
    gesture();
    expect(contexts).toHaveLength(1);
    expect(contexts[0].sources).toHaveLength(0);
    engine.play('cannon', true, 0);
    expect(contexts[0].sources).toHaveLength(1);
    expect(outcomes()).toEqual(['locked', 'locked', 'played']);
  });

  test.each(['pointerup', 'touchend', 'click', 'keydown'])('vale con %s', (type) => {
    gesture(type);
    expect(contexts).toHaveLength(1);
  });

  test('si el navegador aún no lo cuenta como gesto (Esc, el inicio de un toque), no se intenta: ni aviso en la consola', () => {
    activation(false);
    gesture('keydown');
    expect(contexts).toHaveLength(0);
    activation(true);
    gesture('keydown');
    expect(contexts).toHaveLength(1);
  });

  // Crear el AudioContext puede bloquear el hilo decenas de ms, y ese clic tiene que pintar la marca del destino (AC-14)
  test('no se crea dentro del gesto, sino después de su frame; lo que ocurre mientras tanto espera y suena', () => {
    const frame = holdFrames();
    window.dispatchEvent(new Event('pointerup'));
    window.dispatchEvent(new Event('click'));
    expect(contexts).toHaveLength(0);
    pass(12);
    frame();
    engine.play('cannon', true, 0);
    engine.play('hit', true, 0, 0.6); // ya venía tarde
    expect(contexts).toHaveLength(0); // dentro del frame, tampoco: aún no se ha pintado
    pass(1);
    expect(contexts).toHaveLength(1);
    expect(engine.stats().log.map((x) => [x.kind, x.outcome])).toEqual([['cannon', 'played'], ['hit', 'late']]);
  });

  test('quien llega con un clic en la portada lo tiene creado al entrar, parado y sin sonar hasta su primer gesto en el juego', () => {
    activation(true);
    engine.dispose();
    engine = new SoundEngine({ on: true, volume: 60 });
    expect(contexts).toHaveLength(1);
    expect(contexts[0].state).toBe('suspended');
    engine.play('cannon', true, 0);
    expect(contexts[0].sources).toHaveLength(0);
    window.dispatchEvent(new Event('pointerup'));
    expect(contexts[0].state).toBe('running'); // reanudarlo no bloquea: en el mismo gesto
    engine.play('cannon', true, 0);
    expect(outcomes()).toEqual(['locked', 'played']);
    expect(contexts).toHaveLength(1);
  });

  test('sin gesto, ni ocultar y mostrar la pestaña ni los ajustes guardados crean el AudioContext', () => {
    setHidden(true);
    setHidden(false);
    engine.setMix({ on: true, volume: 80 });
    expect(contexts).toHaveLength(0);
    gesture();
    expect(contexts).toHaveLength(1);
    expect(engine.stats().masterGain).toBeCloseTo(0.64, 6);
  });

  test('los gestos siguientes no crean nada más', () => {
    for (let i = 0; i < 20; i++) gesture();
    expect(contexts).toHaveLength(1);
  });

  test('mientras arranca, el suceso siguiente espera; si tarda más de 0,5 s, ya no suena', async () => {
    resumes = 'never';
    gesture();
    engine.play('cannon', true, 0);
    now += 100;
    contexts[0].set('running');
    expect(contexts[0].sounding()).toHaveLength(1);
    contexts[0].set('interrupted'); // iOS, al salir de la página
    now += 5000;
    engine.play('hit', true, 0);
    expect(outcomes()).toEqual(['played', 'locked']);
  });

  test('si el audio tarda 2 s en arrancar, lo que esperaba ya no suena', () => {
    resumes = 'never';
    gesture();
    engine.play('sink', true, 0);
    now += 2000;
    contexts[0].set('running');
    expect(engine.stats().active).toBe(0);
    expect(contexts[0].sources[0].stopAt).toBeLessThanOrEqual(0.01);
  });

  test('sin Web Audio, o si no deja crearlo, el juego sigue en silencio y sin errores', () => {
    delete w.AudioContext;
    const mute = new SoundEngine({ on: true, volume: 60 });
    gesture();
    expect(() => mute.play('cannon', true, 0)).not.toThrow();
    expect(mute.stats()).toMatchObject({ context: 'none', active: 0 });
    mute.dispose();
    w.AudioContext = class {
      constructor() {
        throw new Error('no');
      }
    };
    const refused = new SoundEngine({ on: true, volume: 60 });
    expect(() => gesture()).not.toThrow();
    expect(() => refused.play('cannon', true, 0)).not.toThrow();
    expect(refused.stats().active).toBe(0);
    refused.dispose();
  });
});

describe('AC-299 y AC-302: lo que se pide', () => {
  test('cada sonido lleva su ganancia y ±5 % de tono; lejos o tarde, no se crea', () => {
    gesture();
    for (let i = 0; i < 12; i++) engine.play('coin', true, 500);
    const rates = contexts[0].sources.map((s) => s.playbackRate.value);
    expect(Math.min(...rates)).toBeGreaterThanOrEqual(0.95);
    expect(Math.max(...rates)).toBeLessThanOrEqual(1.05);
    expect(new Set(rates).size).toBeGreaterThan(6);
    engine.play('cannon', false, 200);
    engine.play('cannon', true, 0, 0.6);
    expect(outcomes().slice(-2)).toEqual(['far', 'late']);
    expect(engine.stats().log.slice(-2)[0].gain).toBe(0);
  });

  test('nunca hay más de 12 sonando: el que entra espera a que acabe el que sale', async () => {
    gesture();
    for (let i = 0; i < 40; i++) {
      engine.play('sink', i % 3 === 0, 60 + i);
      expect(contexts[0].sounding().length).toBeLessThanOrEqual(MAX_VOICES);
      await wait(0.004);
      expect(contexts[0].sounding().length).toBeLessThanOrEqual(MAX_VOICES);
      expect(engine.stats().active).toBeLessThanOrEqual(MAX_VOICES);
    }
    expect(engine.stats().active).toBe(MAX_VOICES);
  });

  test('el techo de la mezcla: hasta 0,9 no toca nada y nunca llega a 1', () => {
    for (const x of [0, 0.1, 0.5, 0.9]) expect([ceiling(x), ceiling(-x)]).toEqual([x, -x]);
    let last = 0;
    for (let x = 0; x <= 12; x += 0.01) {
      const y = ceiling(x);
      expect(y).toBeLessThan(0.99);
      expect(y).toBeGreaterThanOrEqual(last);
      last = y;
    }
  });
});

describe('AC-300 (a): silencio', () => {
  test('al silenciar no suena nada en ≤ 100 ms, tampoco lo que ya sonaba, y al volver el volumen es el de antes', async () => {
    gesture();
    engine.play('sink', true, 0);
    await wait(0.3);
    expect(contexts[0].sounding()).toHaveLength(1);
    engine.setMix({ on: false, volume: 60 });
    await wait(0.1);
    expect(contexts[0].sounding()).toHaveLength(0);
    expect(engine.stats().active).toBe(0);
    engine.play('cannon', true, 0);
    expect(outcomes().slice(-1)).toEqual(['off']);
    engine.setMix({ on: true, volume: 60 });
    expect(contexts[0].state).toBe('running');
    engine.play('cannon', true, 0);
    expect(outcomes().slice(-1)).toEqual(['played']);
    expect(engine.stats().masterGain).toBeCloseTo(0.36, 6);
  });

  test('silenciado desde el principio, no se crea el AudioContext; al dar sonido, sí', () => {
    const muted = new SoundEngine({ on: false, volume: 60 });
    engine.dispose();
    gesture();
    expect(contexts).toHaveLength(0);
    muted.setMix({ on: true, volume: 60 });
    expect(contexts).toHaveLength(1);
    muted.dispose();
  });
});

describe('AC-302: pestaña oculta', () => {
  test('oculta, en ≤ 250 ms no suena nada; al volver, lo nuevo suena sin otro gesto', async () => {
    gesture();
    engine.play('sink', true, 0);
    await wait(0.2);
    setHidden(true);
    await wait(0.25);
    expect(contexts[0].sounding()).toHaveLength(0);
    expect(contexts[0].state).toBe('suspended');
    engine.play('cannon', true, 0);
    await wait(20);
    setHidden(false);
    expect(contexts[0].state).toBe('running');
    engine.play('cannon', true, 0, 19);
    engine.play('hit', true, 0, 0.1);
    expect(outcomes()).toEqual(['played', 'hidden', 'late', 'played']);
    expect(contexts[0].sounding()).toHaveLength(1);
  });

  test('ocultar y volver enseguida no la deja parada', async () => {
    gesture();
    setHidden(true);
    setHidden(false);
    await wait(1);
    expect(contexts[0].state).toBe('running');
  });

  test('si el navegador no deja reanudar solo (iOS), lo hace el toque siguiente', async () => {
    gesture();
    setHidden(true);
    await wait(1);
    resumes = 'never';
    setHidden(false);
    await wait(1);
    engine.play('hit', true, 0);
    expect(outcomes()).toEqual(['locked']);
    resumes = 'at-once';
    gesture('touchend');
    engine.play('hit', true, 0);
    expect(outcomes()).toEqual(['locked', 'played']);
  });
});

describe('O-370 y O-371: el primer gesto, con frames largos y con el audio frío', () => {
  test.each([100, 200])('con un frame cada %d ms, la marca se pinta con el audio aún sin crear, y el suceso siguiente suena', (ms) => {
    const frame = holdFrames();
    window.dispatchEvent(new Event('pointerup'));
    pass(ms);
    expect(engine.stats().context).toBe('none');
    frame(); // aquí se pinta la marca
    expect(engine.stats().context).toBe('none');
    engine.play('cannon', true, 0); // lo que trae ese mismo frame
    pass(1);
    expect(engine.stats().context).toBe('running');
    engine.play('hit', true, 0);
    expect(outcomes()).toEqual(['played', 'played']);
  });

  test('un primer disparo que ocupa el frame 700 ms suena al pintarse: la espera cuenta desde que se ve', () => {
    const frame = holdFrames();
    window.dispatchEvent(new Event('pointerup'));
    pass(10);
    engine.play('cannon', true, 0);
    frame();
    now += 700; // el resto del frame, que ocupa el hilo
    pass(1);
    expect(outcomes()).toEqual(['played']);
  });

  test('si no llega ningún frame, el audio se crea igual, a tiempo de que suene lo que esperaba; y la espera cuenta', () => {
    holdFrames();
    window.dispatchEvent(new Event('pointerup'));
    engine.play('cannon', true, 0);
    engine.play('hit', true, 0, 0.4); // con la espera, pasa de 0,5 s
    pass(400);
    expect(contexts).toHaveLength(1);
    expect(outcomes()).toEqual(['played', 'late']);
    pass(5000);
    expect(contexts).toHaveLength(1);
  });

  // Lo que bloquea al crear el primer AudioContext es que el navegador arranca su servicio de audio. Preguntarle por los
  // dispositivos lo arranca antes, sin bloquear, sin permisos y sin gesto
  describe('el servicio de audio se arranca al entrar', () => {
    const devices = (value: unknown) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value });
    afterEach(() => delete (navigator as unknown as Record<string, unknown>).mediaDevices);

    // Los costes, medidos en Chromium 141: 41 ms o más en frío, y 2 con el servicio ya en marcha
    test.each([0, 20, 40, 60])('a 60 fps, lo que ocurre %d ms después del primer gesto empieza en ≤ 50 ms', async (ms) => {
      let warm = false;
      creationMs = () => (warm ? 2 : 41);
      devices({ enumerateDevices: () => Promise.resolve([]).finally(() => (warm = true)) });
      engine.dispose();
      engine = new SoundEngine({ on: true, volume: 60 });
      await jest.advanceTimersByTimeAsync(100);
      const frame = holdFrames();
      const from = now;
      window.dispatchEvent(new Event('pointerup'));
      let asked = NaN;
      for (; now < from + 300; pass(1)) {
        if (now % 16 !== 0) continue;
        frame();
        if (asked >= 0 || now < from + ms) continue;
        asked = now; // en el frame en que se dibuja su fogonazo, que con el primer disparo ocupa el hilo unos 28 ms (medido)
        engine.play('cannon', true, 0);
        now += 28;
      }
      expect(outcomes()).toEqual(['played']);
      expect(engine.stats().log[0].at - asked).toBeLessThanOrEqual(50);
    });

    test('sin gesto y sin crear nada; silenciado o desde la portada, no hace falta', () => {
      const enumerateDevices = jest.fn(() => Promise.resolve([]));
      devices({ enumerateDevices });
      new SoundEngine({ on: false, volume: 60 }).dispose();
      expect(enumerateDevices).toHaveBeenCalledTimes(0);
      new SoundEngine({ on: true, volume: 60 }).dispose();
      expect(enumerateDevices).toHaveBeenCalledTimes(1);
      expect(contexts).toHaveLength(0);
      activation(true);
      new SoundEngine({ on: true, volume: 60 }).dispose();
      expect(enumerateDevices).toHaveBeenCalledTimes(1);
      expect(contexts).toHaveLength(1);
    });

    test.each([
      ['no está (http, navegadores viejos)', undefined],
      ['no sabe hacerlo', {}],
      ['dice que no', { enumerateDevices: () => Promise.reject(new Error('no')) }],
      // QA179-2: el estándar no lo permite, pero una extensión puede cambiar la función
      ['lanza un error al preguntarle', { enumerateDevices: () => { throw new Error('no'); } }],
      ['no devuelve una promesa', { enumerateDevices: () => undefined }]
    ])('si el navegador %s, el juego sigue igual, sin errores, y el audio se crea con el gesto', async (_, value) => {
      const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      try {
        devices(value);
        engine.dispose();
        engine = new SoundEngine({ on: true, volume: 60 });
        await jest.advanceTimersByTimeAsync(10);
        gesture();
        engine.play('cannon', true, 0);
        expect(outcomes()).toEqual(['played']);
        await new Promise(jest.requireActual<typeof import('timers')>('timers').setImmediate); // Node avisa del rechazo sin atender al acabar el turno
        expect(unhandled).not.toHaveBeenCalled();
        expect(errors).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  test('al salir del juego antes de ese frame, no se crea', () => {
    const frame = holdFrames();
    window.dispatchEvent(new Event('pointerup'));
    engine.dispose();
    frame();
    pass(1000);
    expect(contexts).toHaveLength(0);
  });
});

describe('O-366: callar mientras el audio arranca', () => {
  const ways: [string, (quiet: boolean) => void][] = [
    ['ocultar la pestaña', (quiet) => setHidden(quiet)],
    ['silenciar', (quiet) => engine.setMix({ on: !quiet, volume: 60 })]
  ];
  const browsers = ['always', 'only-running'] as const;
  for (const [name, quiet] of ways) {
    for (const browser of browsers) {
      test.each([0, 1, 3, 5, 20])(`${name} %d ms después de volver (suspend: ${browser}): no suena nada, y a los 250 ms está parado`, async (ms) => {
        gesture();
        quiet(true);
        await wait(1);
        resumes = 'never'; // el audio tarda en arrancar
        suspends = browser;
        quiet(false);
        engine.play('sink', true, 0);
        await wait(ms / 1000);
        quiet(true);
        const [ctx] = contexts;
        // Aunque llegue a arrancar un instante, sale a volumen 0 desde la primera muestra
        expect(ctx.master().calls).toEqual([['set', 0, ctx.currentTime]]);
        expect(engine.stats().active).toBe(0);
        if (ctx.state !== 'running' && browser === 'only-running') ctx.set('running'); // arranca después de pedirle que pare
        await wait(0.25);
        expect(ctx.state).toBe('suspended');
        expect(ctx.sounding()).toHaveLength(0);
        // Y al volver, lo nuevo suena
        resumes = 'at-once';
        quiet(false);
        expect(ctx.state).toBe('running');
        expect(ctx.master().value).toBeCloseTo(0.36, 6);
        engine.play('cannon', true, 0);
        expect(outcomes()).toEqual(['played', 'played']);
        expect(ctx.sounding()).toHaveLength(1);
      });
    }
  }
});

describe('O-368: el audio se para en reposo', () => {
  test('10 s después del último sonido está parado antes de 1 s, y el siguiente lo despierta sin otro gesto; 3 veces', async () => {
    gesture();
    const [ctx] = contexts;
    for (let i = 1; i <= 3; i++) {
      engine.play('sink', true, 0);
      expect(ctx.state).toBe('running');
      expect(ctx.sounding()).toHaveLength(1);
      await live(2.9); // acaba (2,7 s, ±5 %)
      expect(engine.stats().active).toBe(0);
      await live(9.5);
      expect(ctx.state).toBe('running');
      await live(1.4);
      expect(ctx.state).toBe('suspended');
      await live(30);
      expect(outcomes()).toEqual(Array(i).fill('played'));
    }
    expect(contexts).toHaveLength(1);
  });

  test('sin haber sonado nunca nada, también; y con algo sonando cada 5 s, no', async () => {
    gesture();
    for (let i = 0; i < 6; i++) {
      engine.play('coin', true, 0);
      await live(5);
      expect(contexts[0].state).toBe('running');
    }
    engine.dispose();
    engine = new SoundEngine({ on: true, volume: 60 });
    gesture();
    await live(10.9);
    expect(contexts[1].state).toBe('suspended');
  });

  // QA179-4: el plazo que ya corría se cancela al sonar algo; si no, vencería a mitad del hundimiento
  test('un hundimiento a los 9,6 s de silencio suena entero, y el plazo vuelve a contar desde que acaba', async () => {
    gesture();
    const [ctx] = contexts;
    engine.play('coin', true, 0);
    while (engine.stats().active > 0) await wait(0.05);
    await live(9.6);
    expect(ctx.state).toBe('running');
    const from = ctx.currentTime;
    engine.play('sink', true, 0);
    while (engine.stats().active > 0) {
      expect(ctx.state).toBe('running');
      await wait(0.05);
    }
    expect(ctx.currentTime - from).toBeGreaterThan(2.5); // dura 2,7 s, ±5 %
    expect(ctx.sources[1].stopAt).toBe(Infinity); // nadie lo cortó
    await live(9.5);
    expect(ctx.state).toBe('running');
    await live(1);
    expect(ctx.state).toBe('suspended');
    expect(outcomes()).toEqual(['played', 'played']);
  });

  test('en reposo no lo despiertan ni un clic, ni un suceso que no suena, ni ocultar y volver', async () => {
    gesture();
    await live(11);
    gesture();
    engine.play('cannon', false, 300);
    engine.play('cannon', true, 0, 0.6);
    setHidden(true);
    await live(1);
    setHidden(false);
    expect(contexts[0].state).toBe('suspended');
    engine.play('cannon', true, 0);
    expect(contexts[0].state).toBe('running');
    expect(outcomes()).toEqual(['far', 'late', 'played']);
  });

  test('si al despertar el navegador no lo deja (iOS), lo hace el toque siguiente', async () => {
    gesture();
    await live(11);
    resumes = 'never';
    engine.play('cannon', true, 0);
    now += 600;
    engine.play('cannon', true, 0);
    expect(outcomes()).toEqual(['played', 'locked']);
    resumes = 'at-once';
    window.dispatchEvent(new Event('touchend'));
    expect(contexts[0].state).toBe('running');
    expect(engine.stats().active).toBe(0); // lo de hace 0,6 s ya no suena
    engine.play('hit', true, 0);
    expect(outcomes().slice(-1)).toEqual(['played']);
  });

  test('el volumen que se cambia en reposo ya está puesto cuando suena el cañonazo de prueba', async () => {
    gesture();
    await live(11);
    engine.setMix({ on: true, volume: 100 });
    expect(contexts[0].state).toBe('suspended');
    expect(contexts[0].master().calls).toEqual([['set', 1, contexts[0].currentTime]]);
  });
});

describe('AC-303 (c) y (d): coste', () => {
  test('los 5 se preparan una vez por página, antes del gesto, y disparar no prepara nada', async () => {
    expect(FakeBuffer.made).toBe(5);
    gesture();
    for (let i = 0; i < 200; i++) {
      engine.play('cannon', i % 2 === 0, 50);
      await wait(0.3);
    }
    const other = new SoundEngine({ on: true, volume: 60 }); // salir del juego y volver a entrar
    expect(FakeBuffer.made).toBe(5);
    expect(other.stats()).toMatchObject({ prepared: 5 });
    expect(other.stats().bytes).toBeLessThanOrEqual(1.5e6);
    other.dispose();
  });

  test('4 s después del último hay 0 activos', async () => {
    gesture();
    for (const k of ['cannon', 'hit', 'splash', 'sink', 'coin'] as const) engine.play(k, true, 0);
    expect(engine.stats().active).toBe(5);
    await wait(4);
    expect(engine.stats().active).toBe(0);
  });

  test('el registro no crece sin fin, y las cuentas sí siguen', () => {
    gesture();
    for (let i = 0; i < 1000; i++) engine.play('cannon', false, 300);
    expect(engine.stats().log).toHaveLength(256);
    expect(engine.stats().counts.cannon).toEqual({ far: 1000 });
  });

  test('al salir del juego cierra el audio y deja de escuchar', () => {
    gesture();
    engine.dispose();
    expect(contexts[0].state).toBe('closed');
    gesture();
    setHidden(true);
    setHidden(false);
    expect(contexts).toHaveLength(1);
    expect(() => engine.play('cannon', true, 0)).not.toThrow();
  });
});

describe('Las funciones del control de Opciones (AC-300): sound-store', () => {
  test('silenciar y cambiar el volumen se guardan y llegan al motor; probar suena a ese volumen, y silenciado no', async () => {
    const { startSound, useSound } = await import('../sound-store');
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    engine.dispose();
    engine = startSound(storage);
    expect(useSound.getState()).toMatchObject({ on: true, volume: 60 });
    expect(data.size).toBe(0); // nada que guardar hasta que el jugador elige
    gesture();
    useSound.getState().setVolume(30);
    expect(engine.stats().masterGain).toBeCloseTo(0.09, 6);
    expect(engine.stats().log).toHaveLength(0); // mover el volumen no suena por sí solo
    useSound.getState().testSound();
    jest.advanceTimersByTime(39);
    expect(engine.stats().log).toHaveLength(0); // espera a que el volumen de antes se haya ido
    jest.advanceTimersByTime(1);
    expect(engine.stats().log.map((r) => [r.kind, r.own, r.outcome])).toEqual([['cannon', true, 'played']]);
    useSound.getState().testSound(); // y si se silencia en esa espera, no suena
    useSound.getState().setOn(false);
    expect(useSound.getState()).toMatchObject({ on: false, volume: 30 });
    useSound.getState().testSound();
    jest.advanceTimersByTime(100);
    expect(outcomes()).toEqual(['played']);
    expect(JSON.parse(data.get('sea-battle-sound')!)).toEqual({ v: 1, on: false, volume: 30 });
    useSound.getState().setVolume(35); // no es un paso: no cambia nada
    expect(useSound.getState().volume).toBe(30);
    expect([...data.keys()]).toEqual(['sea-battle-sound']);
  });
});
