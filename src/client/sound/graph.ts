// El grafo de Web Audio (E22): los búferes, la mezcla con su limitador y cómo empieza y se corta un sonido. Es el mismo en
// partida (engine.ts) y fuera de tiempo real (renderMix, para AC-299 c y para el .wav que escucha Jonattan)
import { SOUND_KINDS, SoundKind } from './cues';
import { ceiling, planVoices } from './mix';
import { masterGain } from './settings';
import { SAMPLE_RATE, synthesize } from './synth';

export type SoundBank = Record<SoundKind, AudioBuffer>;

// Uno por página: salir del juego y volver a entrar no los prepara otra vez (AC-303 c). Un AudioBuffer se puede crear sin
// AudioContext, así que están listos antes del primer gesto. null: este navegador no tiene Web Audio
let bank: SoundBank | null = null;
export const preparation = { at: 0, ms: 0 }; // cuándo acabó de prepararlos y cuánto tardó, para las pruebas
export function soundBank(): SoundBank | null {
  if (bank || typeof AudioContext === 'undefined' || typeof AudioBuffer === 'undefined') return bank;
  const start = performance.now();
  const made: Partial<SoundBank> = {};
  for (const kind of SOUND_KINDS) {
    const samples = synthesize(kind);
    const b = new AudioBuffer({ length: samples.length, numberOfChannels: 1, sampleRate: SAMPLE_RATE });
    b.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    made[kind] = b;
  }
  bank = made as SoundBank;
  preparation.at = performance.now();
  preparation.ms = preparation.at - start;
  return bank;
}

// El limitador son 2 piezas. Un compresor baja las sumas que pasan de −1 dB, sin tocar un sonido solo; tarda unos
// milisegundos, y lo que se le escapa lo para el techo (ceiling), que no deja salir ninguna muestra a ±1
const THRESHOLD_DB = -1;
const RATIO = 20;
// El compresor sube solo la señal: (1 / su ganancia a 0 dB)^0,6 (Web Audio API, «Computing the makeup gain»). Se le quita
const MAKEUP = 10 ** ((-THRESHOLD_DB * (1 - 1 / RATIO) * 0.6) / 20);
const CEILING_RANGE = 4; // la curva cubre de −4 a 4; más allá, su extremo
const CEILING_POINTS = 4097; // impar: el 0 cae en un punto

export function buildMixer(ctx: BaseAudioContext, level: number): { input: AudioNode; master: GainNode } {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = THRESHOLD_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = RATIO;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  const trim = ctx.createGain();
  trim.gain.value = 1 / MAKEUP / CEILING_RANGE;
  const top = ctx.createWaveShaper();
  const curve = new Float32Array(CEILING_POINTS);
  for (let i = 0; i < curve.length; i++) curve[i] = ceiling(((2 * i) / (curve.length - 1) - 1) * CEILING_RANGE);
  top.curve = curve;
  const master = ctx.createGain(); // el volumen, después del limitador: en silencio no pasa ni su cola
  master.gain.value = level;
  limiter.connect(trim).connect(top).connect(master).connect(ctx.destination);
  return { input: limiter, master };
}

export interface VoiceNodes {
  source: AudioBufferSourceNode;
  level: GainNode;
}

export function startVoice(ctx: BaseAudioContext, input: AudioNode, buffer: AudioBuffer, gain: number, rate: number, at: number): VoiceNodes {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const level = ctx.createGain();
  level.gain.value = gain;
  source.connect(level).connect(input);
  source.start(at);
  return { source, level };
}

// Cortar en seco chasquea: baja en 5 ms. Quien ocupa el sitio empieza después, así que nunca suenan 13
export const CUT_S = 0.005;
export function cutVoice(v: VoiceNodes, at: number): void {
  v.level.gain.setTargetAtTime(0, at, CUT_S / 5);
  v.source.stop(at + CUT_S);
}

export type MixCue = { kind: SoundKind; own: boolean; d: number; t: number; rate?: number };

// Mezcla una lista de sonidos con su hora (s) y su distancia (m), con las reglas del juego
export async function renderMix(cues: readonly MixCue[], seconds: number, volume: number): Promise<Float32Array> {
  const sounds = soundBank();
  if (!sounds) return new Float32Array(0);
  const ctx = new OfflineAudioContext(1, Math.round(seconds * SAMPLE_RATE), SAMPLE_RATE);
  const { input } = buildMixer(ctx, masterGain({ on: true, volume }));
  const lengths = Object.fromEntries(SOUND_KINDS.map((k) => [k, sounds[k].duration])) as Record<SoundKind, number>;
  const taken = new Set<number>(); // instantes en que alguien perdió su sitio
  const planned = planVoices(cues, lengths).filter((v) => v.end > v.start);
  for (const v of planned) if (v.cut) taken.add(v.end);
  for (const v of planned) {
    const nodes = startVoice(ctx, input, sounds[v.kind], v.gain, v.rate, v.start + (taken.has(v.start) ? CUT_S : 0));
    if (v.cut) cutVoice(nodes, v.end);
  }
  return (await ctx.startRendering()).getChannelData(0);
}
