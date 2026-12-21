// El reproductor (E22, AC-299 a AC-303; GDD §18): Web Audio detrás de play(). No conoce React ni la red, y no hace nada por frame:
// solo trabaja cuando algo suena, cuando el jugador toca los ajustes y al ocultar o mostrar la pestaña.
// El AudioContext se crea con el primer gesto del jugador: antes, el navegador no deja y lo dice en la consola
import { SOUND_KINDS, SoundKind } from './cues';
import { buildMixer, CUT_S, cutVoice, MixCue, preparation, renderMix, SoundBank, soundBank, startVoice, VoiceNodes } from './graph';
import { cueGain, isLate, LATE_S, Voice, VoicePool } from './mix';
import { masterGain, SoundSettings } from './settings';

const GESTURES = ['mousedown', 'pointerup', 'touchend', 'click', 'keydown'] as const;
const PITCH = 0.05; // cada repetición varía el tono ±5 %
const FADE_TAU = 0.005; // s: el volumen llega a su valor en unos 25 ms, sin chasquido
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
  private wakeMs = 0; // lo que costó crear el AudioContext, dentro del primer gesto
  private suspendTimer: ReturnType<typeof setTimeout> | undefined;
  private cuts = 0;
  private maxActive = 0;
  private readonly pool = new VoicePool<LiveVoice>((v) => this.cut(v));
  private readonly log: SoundRecord[] = [];
  private readonly counts = Object.fromEntries(SOUND_KINDS.map((k) => [k, {}])) as Record<SoundKind, Partial<Record<Outcome, number>>>;

  constructor(private settings: SoundSettings) {
    // En la fase de captura: el gesto sigue su camino y hace lo suyo en el juego
    for (const g of GESTURES) window.addEventListener(g, this.onGesture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', this.refresh);
  }

  // d: metros al centro de la vista. late: s de retraso del suceso. frame: para el registro
  play(kind: SoundKind, own: boolean, d: number, late = 0, frame = -1): void {
    const start = performance.now();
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
    // Recién pedido, el audio tarda unos milisegundos en arrancar: lo que se pide mientras tanto espera
    if (!ctx || !mixer || !bank || (ctx.state !== 'running' && now - this.wokenAt > LATE_S * 1000)) return 'locked';
    const voice: LiveVoice = { kind, own, gain, at: now, nodes: null };
    const cuts = this.cuts;
    if (!this.pool.add(voice)) return 'full';
    const at = ctx.currentTime + (this.cuts > cuts ? CUT_S : 0);
    const nodes = startVoice(ctx, mixer.input, bank[kind], gain, 1 + (Math.random() * 2 - 1) * PITCH, at);
    nodes.source.onended = () => {
      this.pool.release(voice);
      nodes.level.disconnect();
    };
    voice.nodes = nodes;
    this.maxActive = Math.max(this.maxActive, this.pool.size);
    return 'played';
  }

  private cut(v: LiveVoice): void {
    this.cuts++;
    if (v.nodes && this.ctx) cutVoice(v.nodes, this.ctx.currentTime);
  }

  // El conmutador y el volumen de Opciones (sound-store.ts)
  setMix(settings: SoundSettings): void {
    this.settings = settings;
    this.refresh();
  }

  private readonly onGesture = () => {
    // Esc o el inicio de un toque no cuentan como gesto para el navegador: intentarlo dejaría un aviso en la consola
    const active = (navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (active && !active.hasBeenActive) return;
    this.gestured = true;
    // También después: en iOS, al volver a la página el audio espera un toque
    if (this.ctx?.state !== 'running') this.refresh();
  };

  // Pone el audio como tiene que estar: en marcha si hay sonido, la pestaña se ve y ya hubo un gesto; si no, callado y parado
  private readonly refresh = () => {
    if (this.disposed || !this.bank || this.broken) return;
    clearTimeout(this.suspendTimer);
    if (!this.settings.on || document.hidden || !this.gestured) return this.quiet();
    const level = masterGain(this.settings);
    if (!this.ctx) {
      const start = performance.now();
      try {
        this.ctx = new AudioContext();
        this.mixer = buildMixer(this.ctx, level);
        this.wakeMs = performance.now() - start;
      } catch {
        this.broken = true;
        return;
      }
      this.ctx.onstatechange = () => {
        // Lo que esperaba desde hace más de 0,5 s ya no suena
        const now = performance.now();
        if (this.ctx?.state === 'running') this.pool.evictIf((v) => now - v.at > LATE_S * 1000);
      };
    }
    this.mixer!.master.gain.setTargetAtTime(level, this.ctx.currentTime, FADE_TAU);
    if (this.ctx.state === 'running') return;
    this.wokenAt = performance.now();
    this.ctx.resume().catch(() => {}); // sin permiso, lo intenta el gesto siguiente
  };

  private quiet(): void {
    const { ctx, mixer } = this;
    if (!ctx || !mixer || ctx.state !== 'running') return;
    mixer.master.gain.setTargetAtTime(0, ctx.currentTime, FADE_TAU);
    this.pool.evictIf(() => true);
    this.suspendTimer = setTimeout(() => void ctx.suspend().catch(() => {}), SUSPEND_MS);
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
    this.disposed = true;
    clearTimeout(this.suspendTimer);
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
