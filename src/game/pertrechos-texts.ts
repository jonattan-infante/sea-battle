// Los textos de los pertrechos (1.4; ART-DIRECTION «Rechazos: textos y contrato (D146)», D139): una sola fuente que importan
// el servidor (usePower, selectAmmo e itemRefusal en world.ts), el cliente (src/client/pertrechos.ts y GameApp) y el bot de
// estrés (e2e/stress/bot.ts). Nadie copia una cadena: el servidor manda el texto completo con su número (el aviso sigue siendo
// { kind, text }), el cliente pinta igual el suyo y el del servidor, y el bot lo reconoce con la inversa, refusalOf.
// TypeScript puro, sin estado al importarse
import { AMMO_STOCK_MAX, NORMAL_AMMO, POWER_DURATION, POWER_IDS, POWER_STOCK_MAX, PowerId, STOCK_IDS, StockId } from './constants';
import { isPower } from './stats';

// Lo que se pinta con su color y su icono: los 4 pertrechos y la bala rasa (el botón Munición con la rasa, D141)
export type PwKind = StockId | typeof NORMAL_AMMO;

// Los nombres de D139: el largo cuando el pertrecho es el sujeto; el corto en la ranura, en el botón y tras «cargas de» (D146)
export const PW_NAMES: Record<PwKind, string> = {
  wind: 'Viento a favor',
  powder: 'Pólvora fina',
  calibrated: 'Bala calibrada',
  light: 'Bala ligera',
  normal: 'Bala rasa'
};
export const PW_SHORT: Record<PwKind, string> = { wind: 'Viento', powder: 'Pólvora', calibrated: 'Calibrada', light: 'Ligera', normal: 'Rasa' };

// Segundos enteros que se enseñan (PT-3, D146): ceil(fin − t), nunca 0 ni más que el total
export const powerSeconds = (end: number, t: number, total = POWER_DURATION) => Math.max(1, Math.min(total, Math.ceil(end - t)));

// El género de cada poder (D146): el Viento a favor es masculino; la Pólvora fina, femenino
const masculine = (p: PowerId) => p === 'wind';

// ---- Los rechazos (la tabla de D146) ----

// El mismo texto que da el servidor a buy, repair, attack…: con el barco hundiéndose o hundido
export const NOT_AFLOAT_TEXT = 'Tu barco no está a flote';

export const powerActiveText = (p: PowerId) => `${PW_NAMES[p]} ya está ${masculine(p) ? 'activo' : 'activa'}`;

// La única con un número: prefijo fijo + entero + « s», para que refusalOf la reconozca sin copiarla
export const cooldownPrefix = (p: PowerId) => `${PW_NAMES[p]}: ${masculine(p) ? 'listo' : 'lista'} en `;
export const powerCooldownText = (p: PowerId, seconds: number) => `${cooldownPrefix(p)}${seconds} s`;

// «Cómpralas», las cargas de un poder; «cómprala», la bala
export const noChargesText = (id: StockId) =>
  isPower(id) ? `Sin cargas de ${PW_SHORT[id]}: cómpralas en el puerto` : `Sin ${PW_NAMES[id]}: cómprala en el puerto`;

// Solo el cliente: el botón Munición con la rasa y 0 de las 2 especiales no tiene a qué pasar (AC-274 c)
export const NO_SPECIAL_AMMO_TEXT = 'Sin munición especial: cómprala en el puerto';

// Un buy que pasaría del tope. Los topes salen de las constantes: si cambian, cambia el texto
export const stockFullText = (id: StockId) =>
  isPower(id) ? `Lleno: tope de ${POWER_STOCK_MAX} cargas de ${PW_SHORT[id]}` : `Lleno: tope de ${AMMO_STOCK_MAX} andanadas de ${PW_NAMES[id]}`;

// ---- La inversa (D146, punto 4 del contrato) ----

export type RefusalKey = 'not-afloat' | 'power-active' | 'power-cooldown' | 'no-charges' | 'stock-full';
export interface Refusal {
  key: RefusalKey;
  id?: StockId;
  seconds?: number;
}

// Las 11 cadenas fijas (1 + 2 + 4 + 4), generadas por las funciones: se comparan con ===
const FIXED: ReadonlyMap<string, Refusal> = new Map<string, Refusal>([
  [NOT_AFLOAT_TEXT, { key: 'not-afloat' }],
  ...POWER_IDS.map((id): [string, Refusal] => [powerActiveText(id), { key: 'power-active', id }]),
  ...STOCK_IDS.map((id): [string, Refusal] => [noChargesText(id), { key: 'no-charges', id }]),
  ...STOCK_IDS.map((id): [string, Refusal] => [stockFullText(id), { key: 'stock-full', id }])
]);
const SECONDS = /^[1-9]\d* s$/;

// ¿De qué rechazo de los pertrechos es este texto? null si no es de ninguno. Con `id`, es de un pertrecho concreto
export function refusalOf(text: string): Refusal | null {
  const fixed = FIXED.get(text);
  if (fixed) return { ...fixed };
  for (const id of POWER_IDS) {
    const prefix = cooldownPrefix(id);
    if (!text.startsWith(prefix)) continue;
    const rest = text.slice(prefix.length);
    if (SECONDS.test(rest)) return { key: 'power-cooldown', id, seconds: parseInt(rest, 10) };
  }
  return null;
}
