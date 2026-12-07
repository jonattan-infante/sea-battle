// AC-235 (d) (decisión 4 de «QA-90, QA-91 y QA-92», con la vara única de O-280): los @gpu corren en el runner macOS de (a), y
// cada uno escribe en el log la cadencia de su corrida, con el registro de rAF de e2e/cadence.ts. Los specs con algún @gpu toman `test` de
// aquí y no de @playwright/test. Solo cambia el contexto de un test @gpu: registra los frames de todas sus páginas (también
// tras navegar) y, al cerrarse, da la cadencia y el veredicto al log y como adjunto «cadence» del informe JSON, que lee
// scripts/ci/gpu-verdict.ts. El veredicto: verde; rojo sin pasar la vara (menos del 90 % del tiempo en frames de ≤ 34 ms),
// NO VERIFICADO por cadencia; rojo pasándola, rojo de verdad; uno que agota su tiempo, rojo siempre (O-322). Uno que pasa con algo anotado como NO VERIFICADA sale verificado en
// frames o NO VERIFICADO por anotación, según el tipo (O-312, e2e/cadence.ts). Los tests sin @gpu no cambian
import { test as base } from '@playwright/test';
import { CADENCE_ATTACHMENT, CADENCE_LOG, CADENCE_MAX_MS, CADENCE_OK_SHARE, cadenceStats, describeStats, GpuCadence, gpuVerdict, recordFrames } from './cadence';

const BINDING = '__seaBattleFrameGaps';

const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export const test = base.extend({
  context: async ({ context }, use, testInfo) => {
    if (!testInfo.tags.includes('@gpu')) return use(context);
    const gaps: number[] = [];
    await context.exposeBinding(BINDING, (_source, batch: number[]) => {
      gaps.push(...batch);
    });
    await context.addInitScript(recordFrames, { flush: BINDING });
    await use(context);
    // Lo que cada página aún no había mandado (menos de 1 s); una página colgada no frena el cierre
    for (const page of context.pages()) {
      const rest = await withTimeout(page.evaluate(() => ((window as unknown as { __SEA_BATTLE_TAKE_FRAME_GAPS__?: () => number[] }).__SEA_BATTLE_TAKE_FRAME_GAPS__?.() ?? [])), 2_000, [] as number[]);
      gaps.push(...rest);
    }
    const cadence: GpuCadence = { ...cadenceStats(gaps), maxMs: CADENCE_MAX_MS, okShareMin: CADENCE_OK_SHARE };
    const verdict = gpuVerdict(testInfo.status ?? 'passed', testInfo.expectedStatus, cadence, testInfo.annotations);
    console.log(`${CADENCE_LOG} [${testInfo.project.name}] ${testInfo.title}: ${describeStats(cadence)} · ${testInfo.status} → ${verdict}`);
    await testInfo.attach(CADENCE_ATTACHMENT, { body: JSON.stringify(cadence), contentType: 'application/json' });
  }
});
