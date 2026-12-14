// Pertrechos del lado del cliente (1.4; GDD §7b; ART-DIRECTION «Pertrechos (1.4)», D136 a D141): qué hace cada tecla y cada
// botón, por qué una ranura está desactivada y los textos que la explican. Sin DOM ni React, para probarlo con Jest. Solo
// decide qué enseñar y si vale la pena enviar la intención: el servidor vuelve a validarla (usePower y selectAmmo, world.ts)
import {
  AmmoId,
  CANNON_LEVELS,
  NORMAL_AMMO,
  POWER_COOLDOWN,
  POWER_DURATION,
  PowerId,
  SHIP_CLASSES,
  SPECIAL_AMMO_IDS,
  SpecialAmmoId,
  STOCK_IDS,
  StockId,
  UPGRADE_LEVELS,
  WIND_SPEED_FACTOR
} from '../game/constants';
import { noChargesText, powerActiveText, powerCooldownText, powerSeconds, PW_NAMES, PW_SHORT, refusalOf } from '../game/pertrechos-texts';
import { effectiveRange, isPower, levelsOf, stockLot, stockMax, stockPrice, volleyAccuracy, volleyDamage } from '../game/stats';
import type { PlayerView, ShipSnapshot } from '../game/types';

// Los nombres (D139), los textos de los rechazos y la regla de los segundos (PT-3) viven en src/game/pertrechos-texts.ts, que
// comparten el servidor, el cliente y el bot de estrés (D146)

// Las teclas fijas de cada pertrecho (AC-273; FIXED_KEYS de key-bindings.ts), en el orden de la barra (D136)
export const PW_KEYS: Record<StockId, string> = { wind: '1', powder: '2', calibrated: '3', light: '4' };

// El orden del botón Munición en móvil (AC-274 c): rasa → calibrada → ligera → rasa
const AMMO_CYCLE: readonly AmmoId[] = [NORMAL_AMMO, ...SPECIAL_AMMO_IDS];

// `pw` del snapshot usa claves cortas (w, p; GDD §13)
export function powerEnd(pw: ShipSnapshot['pw'] | undefined, power: PowerId): number {
  return (power === 'wind' ? pw?.w : pw?.p) ?? 0;
}

// ---- Por qué no se activa un poder (el orden de usePower en world.ts) ----

export type PowerBlock = 'dead' | 'active' | 'cooldown' | 'empty';

export interface PowerFacts {
  alive: boolean;
  stock: number;
  end: number; // fin del efecto (`pw`), tiempo de servidor; 0 sin activar
  cooldownEnd: number; // fin del enfriamiento (`cd` de la vista privada); 0 sin activar
  serverTime: number;
}

export function powerBlock(f: PowerFacts): PowerBlock | null {
  if (!f.alive) return 'dead';
  if (f.serverTime < f.end) return 'active';
  if (f.serverTime < f.cooldownEnd) return 'cooldown';
  if (f.stock < 1) return 'empty';
  return null;
}

export function powerFacts(power: PowerId, player: PlayerView | null, pw: ShipSnapshot['pw'] | undefined, alive: boolean, serverTime: number): PowerFacts {
  return { alive: alive && !!player, stock: player?.stock[power] ?? 0, end: powerEnd(pw, power), cooldownEnd: player?.cd[power] ?? 0, serverTime };
}

// ---- Textos (D139 y D146) ----

// El aviso de una pulsación que no hace nada, con la causa y qué hacer (D139): el mismo texto que daría el servidor (D146)
export function powerRefusal(power: PowerId, block: Exclude<PowerBlock, 'dead'>, seconds: number): string {
  if (block === 'active') return powerActiveText(power);
  if (block === 'cooldown') return powerCooldownText(power, seconds);
  return noChargesText(power);
}

// Un rechazo de un pertrecho que llega del servidor (una carrera: el estado del cliente iba un tick por detrás) se pinta como el
// del cliente, con el icono del pertrecho y la clave de los pertrechos (D146, punto 3 del contrato). «Tu barco no está a flote»
// y el tope de la tienda siguen su camino: el aviso de error y la línea de la tienda
export function serverPwRefusal(text: string): StockId | null {
  const refusal = refusalOf(text);
  return refusal?.id && refusal.key !== 'stock-full' ? refusal.id : null;
}

// AC-271 y D139: el aviso de «se acabó la munición». No es un rechazo: solo lo genera el cliente
export const ammoOutText = (ammo: SpecialAmmoId) => `Se acabó la ${PW_NAMES[ammo]}: vuelve la bala rasa`;

// ---- Munición ----

// Escritorio (AC-273 b): la tecla de una munición la carga, y con ella ya cargada, vuelve la rasa
export function ammoForKey(pressed: SpecialAmmoId, current: AmmoId): AmmoId {
  return current === pressed ? NORMAL_AMMO : pressed;
}

// Móvil (AC-274 c): la siguiente con cargas en el orden rasa → calibrada → ligera → rasa; la rasa siempre tiene
export function nextAmmo(current: AmmoId, stock: Record<StockId, number>): AmmoId {
  const i = AMMO_CYCLE.indexOf(current);
  for (let k = 1; k <= AMMO_CYCLE.length; k++) {
    const a = AMMO_CYCLE[(i + k) % AMMO_CYCLE.length];
    if (a === NORMAL_AMMO || stock[a] >= 1) return a;
  }
  return NORMAL_AMMO;
}

// La munición se acabó entre 2 estados del servidor (AC-271): estaba cargada una especial y ahora va la rasa con 0 cargas de
// aquella. Cambiar a la rasa a mano deja cargas, así que no cuenta
export function ammoRanOut(prev: Pick<PlayerView, 'am' | 'stock'> | null | undefined, next: Pick<PlayerView, 'am' | 'stock'>): SpecialAmmoId | null {
  if (!prev || prev.am === NORMAL_AMMO || next.am !== NORMAL_AMMO) return null;
  return next.stock[prev.am] < 1 ? prev.am : null;
}

// La munición con la que sale la próxima andanada: la cargada si le quedan cargas; si no, la rasa (loadedAmmo de world.ts)
export function loadedAmmo(am: AmmoId, player: Pick<PlayerView, 'stock'> | null): AmmoId {
  return am !== NORMAL_AMMO && player && player.stock[am] >= 1 ? am : NORMAL_AMMO;
}

// ---- Lo que enseña cada ranura y cada botón (D137, D141; PT-3) ----

export type SlotState = 'ready' | 'active' | 'cooldown' | 'empty' | 'loaded';

export interface SlotView {
  state: SlotState;
  stock: number;
  seconds: number; // segundos del activo o del enfriamiento; 0 en los demás estados
  ending: boolean; // los últimos 3 s del activo (D133)
  sweep: number; // --p del barrido: lo que queda del activo (se vacía) o lo que va del enfriamiento (se llena)
  title: string;
}

export function powerSlot(power: PowerId, f: PowerFacts): SlotView {
  const block = powerBlock(f);
  const key = PW_KEYS[power];
  if (block === 'active') {
    const seconds = powerSeconds(f.end, f.serverTime);
    return { state: 'active', stock: f.stock, seconds, ending: f.end - f.serverTime <= 3, sweep: clamp01((f.end - f.serverTime) / POWER_DURATION), title: `${PW_NAMES[power]}: quedan ${seconds} s` };
  }
  if (block === 'cooldown') {
    const seconds = powerSeconds(f.cooldownEnd, f.serverTime, POWER_COOLDOWN);
    return { state: 'cooldown', stock: f.stock, seconds, ending: false, sweep: clamp01(1 - (f.cooldownEnd - f.serverTime) / POWER_COOLDOWN), title: powerCooldownText(power, seconds) };
  }
  if (block === 'empty') return { state: 'empty', stock: f.stock, seconds: 0, ending: false, sweep: 0, title: noChargesText(power) };
  return { state: 'ready', stock: f.stock, seconds: 0, ending: false, sweep: 0, title: `${PW_NAMES[power]} (${key})` };
}

export function ammoSlot(ammo: SpecialAmmoId, stock: number, loaded: AmmoId): SlotView {
  const key = PW_KEYS[ammo];
  if (stock < 1) return { state: 'empty', stock: 0, seconds: 0, ending: false, sweep: 0, title: noChargesText(ammo) };
  if (loaded === ammo) return { state: 'loaded', stock, seconds: 0, ending: false, sweep: 0, title: `${PW_NAMES[ammo]} cargada: ${stock} andanadas. Pulsa ${key} para volver a la rasa` };
  return { state: 'ready', stock, seconds: 0, ending: false, sweep: 0, title: `${PW_NAMES[ammo]} (${key}): ${stock} andanadas` };
}

// El botón Munición (D141): enseña la cargada con su nombre corto y sus andanadas; su aria-label empieza por «Munición»
export interface AmmoButtonView {
  ammo: AmmoId;
  label: string;
  stock: number; // 0 con la rasa (sin pastilla)
  aria: string;
}

export function ammoButton(loaded: AmmoId, stock: Record<StockId, number>): AmmoButtonView {
  if (loaded === NORMAL_AMMO || stock[loaded] < 1) return { ammo: NORMAL_AMMO, label: PW_SHORT.normal, stock: 0, aria: `Munición: ${PW_SHORT.normal}` };
  return { ammo: loaded, label: PW_SHORT[loaded], stock: stock[loaded], aria: `Munición: ${PW_SHORT[loaded]}, ${stock[loaded]}` };
}

// ---- Las vistas en el ticker del HUD, solo cuando cambian (O-333) ----
// El ticker llama a los pintores de las ranuras y de los botones en cada frame. Sin un temporizador en marcha, su vista solo
// depende de unos pocos primitivos (a flote, cargas, fines del poder y del enfriamiento, munición cargada): si no cambian,
// no se construye nada, ni objetos ni cadenas. Con un poder activo o en enfriamiento, la vista cambia con el reloj (los
// segundos y el barrido) y se construye en cada frame, como en la 1.4.0. El pintor sigue comparando la vista con la que
// escribió, así que una vista nueva igual a la anterior no toca el DOM
type GateInput = number | string | boolean;

class ViewGate {
  private primed = false;
  private timed = false;
  private a: GateInput = 0;
  private b: GateInput = 0;
  private c: GateInput = 0;
  private d: GateInput = 0;

  // ¿Hay que construir la vista? Sí la primera vez, con un temporizador en marcha ahora o en el frame anterior (para pintar
  // su fin) y si cambia alguna entrada. Argumentos fijos y no un array: comparar no asigna memoria
  open(timed: boolean, a: GateInput, b: GateInput, c: GateInput = 0, d: GateInput = 0): boolean {
    const same = this.primed && !timed && !this.timed && a === this.a && b === this.b && c === this.c && d === this.d;
    this.primed = true;
    this.timed = timed;
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    return !same;
  }
}

const NO_STOCK: Readonly<Record<StockId, number>> = Object.freeze({ wind: 0, powder: 0, calibrated: 0, light: 0 });

// La ranura de un poder: powerSlot con powerFacts, solo si cambia. meAlive: el barco propio a flote (me.state del HUD)
export class PowerSlotViewer {
  private readonly gate = new ViewGate();

  constructor(
    readonly power: PowerId,
    private readonly build: typeof powerSlot = powerSlot
  ) {}

  view(player: PlayerView | null, meAlive: boolean, pw: ShipSnapshot['pw'] | undefined, serverTime: number): SlotView | null {
    const power = this.power;
    // Las mismas entradas que powerFacts, sin construir el objeto
    const alive = meAlive && !!player;
    const stock = player?.stock[power] ?? 0;
    const end = powerEnd(pw, power);
    const cooldownEnd = player?.cd[power] ?? 0;
    // La vista depende del reloj solo con el poder activo o en enfriamiento (powerBlock: 'active' o 'cooldown')
    const timed = alive && (serverTime < end || serverTime < cooldownEnd);
    if (!this.gate.open(timed, alive, stock, end, cooldownEnd)) return null;
    return this.build(power, { alive, stock, end, cooldownEnd, serverTime });
  }
}

// La ranura de una munición especial: ammoSlot con la munición cargada, solo si cambia. myAmmo: la de GameClient.myAmmo
export class AmmoSlotViewer {
  private readonly gate = new ViewGate();

  constructor(
    readonly ammo: SpecialAmmoId,
    private readonly build: typeof ammoSlot = ammoSlot
  ) {}

  view(player: PlayerView | null, myAmmo: AmmoId): SlotView | null {
    const stock = player?.stock[this.ammo] ?? 0;
    const loaded = loadedAmmo(myAmmo, player);
    if (!this.gate.open(false, stock, loaded)) return null;
    return this.build(this.ammo, stock, loaded);
  }
}

// El botón Munición (táctil): ammoButton con la cargada, solo si cambia. Solo lo cambian la cargada y sus cargas
export class AmmoButtonViewer {
  private readonly gate = new ViewGate();

  constructor(private readonly build: typeof ammoButton = ammoButton) {}

  view(player: PlayerView | null, myAmmo: AmmoId): AmmoButtonView | null {
    const stocks = player?.stock ?? NO_STOCK;
    const loaded = loadedAmmo(myAmmo, player);
    if (!this.gate.open(false, loaded, loaded === NORMAL_AMMO ? 0 : stocks[loaded])) return null;
    return this.build(loaded, stocks);
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

// ---- La pestaña Pertrechos del Astillero (D142; AC-262; GDD §7b, punto 8) ----
// Las cifras salen de las constantes y de los niveles del barco activo, no de una copia del texto: con la Fragata con Cañones
// N3 y Velas N3, «Precisión 80 % → 95 %» y «Alcance 80 → 95 m · daño 48 → 38»

export interface PwEffect {
  label: string;
  from: string;
  to: string; // con la unidad: «15 m/s», «95 %», «95 m»
}

export interface PwCard {
  id: StockId;
  title: string;
  effects: PwEffect[];
  power: boolean; // la línea de uso: «Dura 15 s · otra vez a los 45 s» o «1 carga por andanada, acierte o no»
  price: number;
  lotText: string; // «1 carga», «20 andanadas»
  have: number;
  max: number;
  unit: string; // «cargas» o «andanadas»
  full: boolean; // «Lleno»: el lote pasaría del tope
  missing: number; // «Te faltan N»; 0 si le llega el oro
}

const dec = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 1 });

export function pwCards(player: Pick<PlayerView, 'activeShip' | 'ships' | 'stock' | 'gold'>): PwCard[] {
  const levels = levelsOf(player, player.activeShip);
  const cannon = CANNON_LEVELS[levels.cannons - 1];
  const speed = SHIP_CLASSES[player.activeShip].maxSpeed * UPGRADE_LEVELS.sails.multipliers[levels.sails - 1];
  const pct = (a: number) => `${Math.round(a * 100)} %`;
  const effects: Record<StockId, PwEffect[]> = {
    wind: [{ label: 'Velocidad', from: dec(speed), to: `${dec(speed * WIND_SPEED_FACTOR)} m/s` }],
    powder: [{ label: 'Daño por bala', from: String(cannon.damage), to: String(volleyDamage(cannon.damage, NORMAL_AMMO, true)) }],
    calibrated: [{ label: 'Precisión', from: pct(cannon.accuracy), to: pct(volleyAccuracy(cannon.accuracy, 'calibrated')) }],
    light: [
      { label: 'Alcance', from: String(cannon.range), to: `${effectiveRange(cannon.range, 'light')} m` },
      { label: 'daño', from: String(cannon.damage), to: String(volleyDamage(cannon.damage, 'light', false)) }
    ]
  };
  return STOCK_IDS.map((id) => {
    const power = isPower(id);
    const lot = stockLot(id);
    const have = player.stock[id] ?? 0;
    const max = stockMax(id);
    const price = stockPrice(id);
    return {
      id,
      title: PW_NAMES[id],
      effects: effects[id],
      power,
      price,
      lotText: power ? `${lot} ${lot === 1 ? 'carga' : 'cargas'}` : `${lot} andanadas`,
      have,
      max,
      unit: power ? 'cargas' : 'andanadas',
      full: have + lot > max,
      missing: Math.max(0, price - player.gold)
    };
  });
}

// El barco de las cifras, en la línea de arriba: «Cifras de tu Fragata»
export const pwShipName = (classId: string) => SHIP_CLASSES[classId]?.label ?? classId;
