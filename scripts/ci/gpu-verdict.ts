// CI (jobs gpu-tests y gpu-tests-relaunch de ci.yml, AC-235 d): el veredicto por test de los @gpu en el runner macOS, del
// informe JSON de Playwright (e2e/gpu-verdict.ts), con la vara única de O-280. Sale con 1 si hay un rojo de verdad; un NO
// VERIFICADO por cadencia no lo tumba. GPU_T0 (segundos desde la época, al empezar el job) da los minutos frente a la vara de
// 30 de la decisión 4. Con un 2.º argumento, la referencia de la salvaguarda de §5 (O-306 b): la ruta del informe de (d) de
// la versión anterior (vacía si no hay; si no se puede leer, el log lo dice y no se inventa ninguna), o «control:<ruta>», el
// control de O-306 (a). O-373: si está su relanzamiento (<referencia>-relaunch.json), se suma a ella, y el log dice si está. Si la
// salvaguarda salta, los tests se relanzan una vez (O-306 a): con GITHUB_OUTPUT, la salida
// «relaunch» lleva sus archivo:línea, separados por espacios (vacía si no salta). Con un 3.er argumento, el informe del 1.er
// intento, <informe> es el relanzamiento, y vuelve a producto solo el que no sale verificado en él
//   npx tsx scripts/ci/gpu-verdict.ts <informe.json> [<referencia> [<informe del 1.er intento.json>]]
import fs from 'fs';
import { CONTROL_PREFIX, gpuSummary, JsonReport, readReference, relaunchReportOf } from '../../e2e/gpu-verdict';

const [file, referenceArg, firstFile] = process.argv.slice(2);
if (!file || !fs.existsSync(file)) {
  console.log(`AC-235 (d): no hay informe JSON de Playwright (${file ?? 'sin ruta'}): no hay medida`);
  process.exit(1);
}
const read = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as JsonReport;
const previous = referenceArg === undefined ? undefined : readReference(referenceArg, (f) => fs.readFileSync(f, 'utf8'));
// Un relanzamiento sin el 1.er intento o sin la referencia no puede decir quién repite. O-340 (QA-138 §5.1): el motivo nombra
// solo lo que falta
const missing = !firstFile
  ? []
  : [
      ...(fs.existsSync(firstFile) ? [] : [`falta el informe del 1.er intento (${firstFile})`]),
      ...(typeof previous === 'object' ? [] : [`falta la referencia (${previous ?? 'sin 2.º argumento'})`])
    ];
if (missing.length) {
  console.log(`AC-235 (d), O-306 (a): ${missing.join(' y ')}: no se sabe quién repite`);
  process.exit(1);
}
if (referenceArg?.startsWith(CONTROL_PREFIX) && typeof previous === 'object')
  console.log(`**Control de O-306 (a):** la referencia es ${referenceArg.slice(CONTROL_PREFIX.length)} con todos los @gpu en verde, así que cada NO VERIFICADO de ahora hace saltar la salvaguarda. No es el veredicto de una versión\n`);
else if (referenceArg && typeof previous === 'object') {
  const relaunched = relaunchReportOf(referenceArg);
  console.log(`La referencia es ${referenceArg}, ${fs.existsSync(relaunched) ? `con su relanzamiento, ${relaunched}` : `sin relanzamiento: no está ${relaunched}`} (O-373)\n`);
}
const t0 = Number(process.env.GPU_T0);
const minutes = Number.isFinite(t0) && t0 > 0 ? Math.round((Date.now() / 1000 - t0) / 60) : undefined;
const { text, fail, relaunch } = gpuSummary(read(file), minutes, previous, firstFile ? read(firstFile) : undefined);
console.log(text);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `relaunch=${relaunch.join(' ')}\n`);
process.exitCode = fail ? 1 : 0;
