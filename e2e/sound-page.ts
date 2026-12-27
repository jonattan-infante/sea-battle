// Lo que comparten los e2e del sonido (sound.spec.ts y sound-options.spec.ts): el registro del motor, el oído y la consola
import type { Page } from '@playwright/test';
import type { SoundKind } from '../src/client/sound/cues';
import type { Outcome, SoundRecord } from '../src/client/sound/engine';
import { envNoise, waitFor } from './helpers';

export const SILENCE = 1e-4; // −80 dB

export type Stats = { context: string; on: boolean; volume: number; masterGain: number; prepared: number; bytes: number; preparation: { at: number; ms: number }; wakeMs: number; active: number; maxActive: number; counts: Record<SoundKind, Partial<Record<Outcome, number>>>; log: SoundRecord[] };
export const stats = (page: Page) => page.evaluate(() => window.__SEA_BATTLE__!.sound()!.stats() as unknown) as Promise<Stats>;

// El oído: el pico de la señal que sale hacia los altavoces, cada 20 ms. Con el audio parado no sale nada. Son 2:
// - Un AudioWorklet, en el hilo del audio, que oye todas las muestras aunque el hilo de la página esté parado. En la CI (WebGL
//   por software) un frame lo para hasta 800 ms y el oro suena 450: con solo el temporizador, sonaba y no se oía (run 51892670800)
// - Un analizador con un temporizador, en el hilo de la página: cubre los primeros ms, mientras el worklet se carga
// El worklet dice además cuándo vuelve a correr el audio tras estar parado (__woke), y __states guarda cada cambio de estado
export type Heard = { at: number; peak: number }[];
export async function installEar(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __heard: { at: number; peak: number }[]; __heardTo: number; __woke: number[]; __states: { at: number; state: string }[] };
    w.__heard = [];
    w.__woke = [];
    w.__states = [];
    w.__heardTo = -Infinity;
    // En el hilo del audio no hay performance.now(): la hora de cada tramo va en Date.now()
    const clockOffset = performance.now() - Date.now();
    const tap = `registerProcessor('ear', class extends AudioWorkletProcessor {
      peak = 0;
      blocks = 0;
      last = Date.now();
      process([input]) {
        const now = Date.now();
        if (now - this.last > 1000) this.port.postMessage({ woke: now });
        if (now - this.last > 100 && this.blocks) { // se paró a mitad de un tramo: lo que oyó es de entonces, no de ahora
          this.port.postMessage({ at: this.last, peak: this.peak });
          this.peak = this.blocks = 0;
        }
        this.last = now;
        for (const channel of input) for (const v of channel) this.peak = Math.max(this.peak, Math.abs(v));
        if (++this.blocks === 8) { // 1024 muestras: 21 ms
          this.port.postMessage({ at: Date.now(), peak: this.peak });
          this.peak = this.blocks = 0;
        }
        return true;
      }
    })`;
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    (AudioNode.prototype as unknown as { connect: typeof connect }).connect = function (to: AudioNode) {
      if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const ctx = this.context;
        ctx.addEventListener('statechange', () => w.__states.push({ at: performance.now(), state: ctx.state }));
        const ear = ctx.createAnalyser();
        ear.fftSize = 1024; // 21 ms
        const data = new Float32Array(ear.fftSize);
        connect.call(this, ear);
        setInterval(() => {
          ear.getFloatTimeDomainData(data);
          w.__heard.push({ at: performance.now(), peak: ctx.state === 'running' ? data.reduce((m, v) => Math.max(m, Math.abs(v)), 0) : 0 });
        }, 20);
        void ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([tap], { type: 'text/javascript' }))).then(() => {
          const worklet = new AudioWorkletNode(ctx, 'ear', { numberOfOutputs: 0 });
          worklet.port.onmessage = ({ data: m }: MessageEvent<{ at: number; peak: number; woke?: number }>) => {
            if (m.woke) return void w.__woke.push(m.woke + clockOffset);
            w.__heardTo = m.at + clockOffset;
            w.__heard.push({ at: w.__heardTo, peak: m.peak });
          };
          connect.call(this, worklet);
        });
      }
      return connect.call(this, to);
    };
  });
}
export const heard = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);
// Espera a que el oído del hilo del audio haya oído hasta ahora, y devuelve ese ahora. Con el audio en marcha
export async function earCaughtUp(page: Page): Promise<number> {
  const now = await clock(page);
  await waitFor(() => page.evaluate(() => (window as unknown as { __heardTo: number }).__heardTo), (to) => to >= now, 5000, 20);
  return now;
}
export const clock = (page: Page) => page.evaluate(() => performance.now());
export const peakIn = (h: Heard, from: number, to: number) => h.filter((x) => x.at >= from && x.at <= to).reduce((m, x) => Math.max(m, x.peak), 0);

export function watchConsole(page: Page) {
  const all: string[] = [];
  page.on('console', (m) => {
    if (!envNoise(m.text())) all.push(`${m.type()}: ${m.text()}`);
  });
  // Aquí también sin el ruido de Clerk: si su carga vence durante el test, sale como excepción (H-2, QA-78; run 51886465355)
  page.on('pageerror', (e) => {
    if (!envNoise(e.message)) all.push(`pageerror: ${e.message}`);
  });
  return { audio: () => all.filter((t) => /audio|autoplay|user gesture|decode|sound/i.test(t)), errors: () => all.filter((t) => /^(error|pageerror)/.test(t)) };
}
