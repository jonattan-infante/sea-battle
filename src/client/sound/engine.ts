// El reproductor (E22, AC-299 a AC-303; GDD §18): Web Audio detrás de play(). No conoce React ni la red, y no hace nada por frame:
// solo trabaja cuando algo suena, cuando el jugador toca los ajustes y al ocultar o mostrar la pestaña.
// El AudioContext no se crea antes del primer gesto del jugador en la página: el navegador no deja, y lo dice en la consola.
// El primero de todos bloquea el hilo mientras el navegador arranca su servicio de audio: 41-77 ms medidos, y una vez 730. Por
// eso el servicio se arranca antes, al entrar (warmUp), y el AudioContext se crea después del frame del gesto, que tiene que
// pintar lo suyo (AC-14). En reposo, el audio se para, y lo despierta el sonido siguiente
import { SOUND_KINDS, SoundKind } from './cues';
import { buildMixer, CUT_S, cutVoice, MixCue, preparation, renderMix, SoundBank, soundBank, startVoice, VoiceNodes } from './graph';
import { cueGain, isLate, LATE_S, Voice, VoicePool } from './mix';
import { masterGain, SoundSettings } from './settings';

// Al soltar, no al pulsar: el juego navega y selecciona al soltar
const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const;
const NO_FRAME_MS = 250; // sin ningún frame tras el gesto, el audio se crea igual, a tiempo para lo que espera (LATE_S)
const IDLE_MS = 10_000; // sin nada sonando, el audio se para
const PITCH = 0.05; // cada repetición varía el tono ±5 %
const FADE_TAU = 0.005; // s: el volumen llega a su valor en unos 25 ms, sin chasquido
export const SETTLE_MS = 40; // 8 veces eso: del volumen de antes ya no queda nada
const SUSPEND_MS = 80; // después del fundido: el navegador suelta la salida de audio
const LOG_SIZE = 256;

// Qué pasó con cada sonido pedido. played: sonó; full: los 12 sitios eran de otros que suenan más; far: a 200 m o más; late:
// de hace más de 0,5 s; off: silenciado; hidden: pestaña oculta; locked: sin gesto todavía, o el navegador no deja
export type Outcome = 'played' | 'full' | 'far' | 'late' | 'off' | 'hidden' | 'locked';

export interface SoundRecord {
  at: number; // performance.now()
  frame: number; // el del runtime (vfxClock.frames)
  kind: SoundKind;
  own: boolean;
  gain: number;
  outcome: Outcome;
  ms: number; // lo que costó pedirlo
}

// ¿Hubo ya un gesto en esta página? undefined: el navegador no lo dice
const userActivated = () => (navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;

interface LiveVoice extends Voice {
  at: number;
  nodes: VoiceNodes | null;
}

export class SoundEngine {
  private readonly bank: SoundBank | null = soundBank();
  private ctx: AudioContext | null = null;
  private mixer: ReturnType<typeof buildMixer> | null = null;
  private broken = false; // el navegador no dejó crear el AudioContext
  private gestured = false;
  private disposed = false;
  private wokenAt = -Infinity; // ms en que se pidió arrancar el audio
  private wakeMs = 0; // lo que costó crear el AudioContext
  private stopped = false; // lo último que se le pidió al audio: parar o arrancar. ctx.state va por detrás
  private idle = false; // parado por reposo
  private suspendTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined; // puesto: el audio está a punto de crearse
  private wakeFrame = 0;
  private readonly waiting: ((since: number) => void)[] = []; // lo que se pide mientras tanto
  private cuts = 0;
  private maxActive = 0;
  private readonly pool = new VoicePool<LiveVoice>((v) => this.cut(v));
  private readonly log: SoundRecord[] = [];
  private readonly counts = Object.fromEntries(SOUND_KINDS.map((k) => [k, {}])) as Record<SoundKind, Partial<Record<Outcome, number>>>;

  constructor(private settings: SoundSettings) {
    // En la fase de captura: el gesto sigue su camino y hace lo suyo en el juego
    for (const g of GESTURES) window.addEventListener(g, this.onGesture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', this.refresh);
    // Quien entra con un clic en la portada ya hizo su gesto en la página: el audio se crea aquí, tras el telón de la entrada.
    // Sigue parado, y sin sonar, hasta su primer gesto en el juego
    if (!settings.on || !this.bank) return;
    if (userActivated() !== true) this.warmUp();
    else if (this.open()) this.stop();
  }

  // Preguntar por los dispositivos arranca el servicio de audio del navegador sin bloquear, sin gesto, sin permisos y sin
  // avisos. La respuesta no se usa. Donde no se pueda, el audio se crea igual, solo que tarda más: que falle, que lance o que
  // no devuelva una promesa (una extensión que la cambie) no puede dejar sin juego
  private async warmUp(): Promise<void> {
    try {
      await (navigator as Partial<Navigator>).mediaDevices?.enumerateDevices?.();
    } catch {}
  }

  // d: metros al centro de la vista. late: s de retraso del suceso. frame: para el registro
  play(kind: SoundKind, own: boolean, d: number, late = 0, frame = -1): void {
    const start = performance.now();
    if (this.wakeTimer !== undefined) {
      this.waiting.push((since) => this.play(kind, own, d, late + (performance.now() - Math.max(start, since)) / 1000, frame));
      return;
    }
    const gain = cueGain(own, d);
    const outcome = this.tryPlay(kind, own, gain, late, start);
    this.counts[kind][outcome] = (this.counts[kind][outcome] ?? 0) + 1;
    if (this.log.length >= LOG_SIZE) this.log.shift();
    this.log.push({ at: start, frame, kind, own, gain, outcome, ms: performance.now() - start });
  }

  private tryPlay(kind: SoundKind, own: boolean, gain: number, late: number, now: number): Outcome {
    if (!this.settings.on) return 'off';
    if (document.hidden) return 'hidden';
    if (isLate(late)) return 'late';
    if (gain <= 0) return 'far';
    const { ctx, mixer, bank } = this;
    if (this.idle) this.start();
    // Recién pedido, el audio tarda unos milisegundos en arrancar: lo que se pide mientras tanto espera
    if (!ctx || !mixer || !bank || (ctx.state !== 'running' && now - this.wokenAt > LATE_S * 1000)) return 'locked';
    const voice: LiveVoice = { kind, own, gain, at: now, nodes: null };
    const cuts = this.cuts;
    if (!this.pool.add(voice)) return 'full';
    clearTimeout(this.idleTimer);
    const at = ctx.currentTime + (this.cuts > cuts ? CUT_S : 0);
    const nodes = startVoice(ctx, mixer.input, bank[kind], gain, 1 + (Math.random() * 2 - 1) * PITCH, at);
    nodes.source.onended = () => {
      this.pool.release(voice);
      nodes.level.disconnect();
      this.idleLater();
    };
    voice.nodes = nodes;
    this.maxActive = Math.max(this.maxActive, this.pool.size);
    return 'played';
  }

  private cut(v: LiveVoice): void {
    this.cuts++;
    if (!v.nodes || !this.ctx) return;
    cutVoice(v.nodes, this.ctx.currentTime);
    if (this.ctx.state !== 'running') v.nodes.level.disconnect(); // si no, los ms de su corte sonarían al arrancar
  }

  // El conmutador y el volumen de Opciones (sound-store.ts)
  setMix(settings: SoundSettings): void {
    this.settings = settings;
    this.refresh();
  }

  private readonly onGesture = () => {
    // Esc, por ejemplo, no cuenta como gesto para el navegador: intentarlo dejaría un aviso en la consola
    if (userActivated() === false) return;
    this.gestured = true;
    // También después del primero: en iOS, al volver a la página el audio espera un toque
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.refresh();
    } else if (this.wakeTimer === undefined && this.settings.on && this.bank && !this.broken) {
      // Después de pintar el frame del gesto, dure lo que dure: con un plazo fijo, un frame más largo pintaría la marca tarde
      this.wakeTimer = setTimeout(() => this.wake(0), NO_FRAME_MS);
      this.wakeFrame = requestAnimationFrame(() => {
        if (this.wakeTimer === undefined) return;
        clearTimeout(this.wakeTimer);
        this.wakeTimer = setTimeout(() => this.wake(performance.now()), 0);
      });
    }
  };

  // since: desde cuándo cuenta la espera de lo pedido. Lo que se pide en el frame del gesto se ve al acabar ese frame, así que
  // cuenta desde ahí: si no, un primer disparo que compila shaders durante más de 0,5 s se quedaría sin su cañonazo
  private wake(since: number): void {
    cancelAnimationFrame(this.wakeFrame);
    this.wakeTimer = undefined;
    this.refresh();
    for (const ask of this.waiting.splice(0)) ask(since);
  }

  // false: el navegador no deja
  private open(): boolean {
    if (this.ctx) return true;
    if (!this.bank || this.broken) return false;
    const start = performance.now();
    try {
      this.ctx = new AudioContext();
      this.mixer = buildMixer(this.ctx, masterGain(this.settings));
    } catch {
      this.broken = true;
      return false;
    }
    this.wakeMs = performance.now() - start;
    this.ctx.onstatechange = () => {
      if (this.ctx?.state !== 'running') return;
      if (this.stopped) return this.stop(); // se pidió parar mientras arrancaba, y el navegador arrancó igual
      // Lo que esperaba desde hace más de 0,5 s ya no suena
      const now = performance.now();
      this.pool.evictIf((v) => now - v.at > LATE_S * 1000);
      this.idleLater();
    };
    return true;
  }

  private start(): void {
    this.stopped = this.idle = false;
    this.wokenAt = performance.now();
    this.ctx!.resume().catch(() => {}); // sin permiso, lo intenta el gesto siguiente
  }

  private stop(): void {
    this.stopped = true;
    clearTimeout(this.idleTimer);
    this.ctx!.suspend().catch(() => {});
  }

  // El plazo del reposo empieza cuando acaba lo último que sonaba
  private idleLater(): void {
    clearTimeout(this.idleTimer);
    if (this.stopped || this.pool.size > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idle = true;
      this.stop();
    }, IDLE_MS);
  }

  // El volumen general. En marcha, con un fundido; parado o arrancando no suena nada, y va de golpe: el fundido se oiría después
  private setLevel(level: number): void {
    const { gain } = this.mixer!.master;
    const { state, currentTime } = this.ctx!;
    if (state === 'running') return void gain.setTargetAtTime(level, currentTime, FADE_TAU);
    gain.cancelScheduledValues(0);
    gain.setValueAtTime(level, currentTime);
  }

  // Pone el audio como tiene que estar: en marcha si hay sonido, la pestaña se ve y ya hubo un gesto; si no, callado y parado.
  // En reposo sigue parado: lo despierta un sonido
  private readonly refresh = () => {
    if (this.disposed) return;
    clearTimeout(this.suspendTimer);
    if (!this.settings.on || document.hidden || !this.gestured) return this.quiet();
    if (!this.open()) return;
    this.setLevel(masterGain(this.settings));
    if (this.idle || (this.ctx!.state === 'running' && !this.stopped)) return;
    this.start();
  };

  private quiet(): void {
    if (!this.ctx || this.stopped) return;
    this.setLevel(0);
    this.pool.evictIf(() => true);
    if (this.ctx.state === 'running') this.suspendTimer = setTimeout(() => this.stop(), SUSPEND_MS);
    else this.stop(); // arrancando: no ha salido nada, así que no hay fundido que esperar
  }

  // Para las pruebas, por el puente (window.__SEA_BATTLE__.sound): el estado, las cuentas y los últimos sonidos pedidos
  stats() {
    const prepared = this.bank ? Object.values(this.bank) : [];
    return {
      context: this.ctx?.state ?? 'none',
      ...this.settings,
      masterGain: masterGain(this.settings),
      prepared: prepared.length,
      bytes: prepared.reduce((n, b) => n + b.length * 4, 0),
      preparation: { ...preparation },
      wakeMs: this.wakeMs,
      active: this.pool.size,
      maxActive: this.maxActive,
      counts: this.counts,
      log: [...this.log]
    };
  }

  // Para las pruebas: la mezcla de una lista de sonidos, fuera de tiempo real (AC-299 c y sonidos.wav)
  renderMix(cues: readonly MixCue[], seconds: number, volume = 100): Promise<Float32Array> {
    return renderMix(cues, seconds, volume);
  }

  dispose(): void {
    this.disposed = this.stopped = true;
    clearTimeout(this.suspendTimer);
    clearTimeout(this.idleTimer);
    clearTimeout(this.wakeTimer);
    cancelAnimationFrame(this.wakeFrame);
    this.wakeTimer = undefined;
    for (const g of GESTURES) window.removeEventListener(g, this.onGesture, { capture: true });
    document.removeEventListener('visibilitychange', this.refresh);
    if (this.ctx) {
      this.ctx.onstatechange = null;
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.mixer = null;
  }
}
