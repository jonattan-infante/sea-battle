// Lo que comparten los e2e del sonido (sound.spec.ts y sound-options.spec.ts): el registro del motor, el oído y la consola
import type { Page } from '@playwright/test';
import type { SoundKind } from '../src/client/sound/cues';
import type { Outcome, SoundRecord } from '../src/client/sound/engine';
import { envNoise } from './helpers';

export const SILENCE = 1e-4; // −80 dB

export type Stats = { context: string; on: boolean; volume: number; masterGain: number; prepared: number; bytes: number; preparation: { at: number; ms: number }; wakeMs: number; active: number; maxActive: number; counts: Record<SoundKind, Partial<Record<Outcome, number>>>; log: SoundRecord[] };
export const stats = (page: Page) => page.evaluate(() => window.__SEA_BATTLE__!.sound()!.stats() as unknown) as Promise<Stats>;

// El oído: el pico de la señal que sale hacia los altavoces, cada 20 ms. Con el audio parado no sale nada
export type Heard = { at: number; peak: number }[];
export async function installEar(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __heard: { at: number; peak: number }[] };
    w.__heard = [];
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    (AudioNode.prototype as unknown as { connect: typeof connect }).connect = function (to: AudioNode) {
      if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const ctx = this.context;
        const ear = ctx.createAnalyser();
        ear.fftSize = 1024; // 21 ms
        const data = new Float32Array(ear.fftSize);
        connect.call(this, ear);
        setInterval(() => {
          ear.getFloatTimeDomainData(data);
          w.__heard.push({ at: performance.now(), peak: ctx.state === 'running' ? data.reduce((m, v) => Math.max(m, Math.abs(v)), 0) : 0 });
        }, 20);
      }
      return connect.call(this, to);
    };
  });
}
export const heard = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);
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
