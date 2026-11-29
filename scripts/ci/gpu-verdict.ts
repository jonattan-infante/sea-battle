// CI (job gpu-tests de ci.yml, AC-235 d): el veredicto por test de los @gpu en el runner macOS, del informe JSON de
// Playwright (e2e/gpu-verdict.ts). Sale con 1 si hay un rojo de verdad; un NO VERIFICADO por cadencia no lo tumba.
// GPU_T0 (segundos desde la época, al empezar el job) da los minutos frente a la vara de 30 de la decisión 4
//   npx tsx scripts/ci/gpu-verdict.ts <informe.json>
import fs from 'fs';
import { gpuSummary, JsonReport } from '../../e2e/gpu-verdict';

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.log(`AC-235 (d): no hay informe JSON de Playwright (${file ?? 'sin ruta'}): no hay medida`);
  process.exit(1);
}
const t0 = Number(process.env.GPU_T0);
const minutes = Number.isFinite(t0) && t0 > 0 ? Math.round((Date.now() / 1000 - t0) / 60) : undefined;
const { text, fail } = gpuSummary(JSON.parse(fs.readFileSync(file, 'utf8')) as JsonReport, minutes);
console.log(text);
process.exitCode = fail ? 1 : 0;
