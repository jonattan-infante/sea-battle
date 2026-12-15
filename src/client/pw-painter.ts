// Los pintores de los pertrechos (1.4; ART-DIRECTION «Pertrechos (1.4)», D136, D137 y D141): las 4 ranuras de la barra, los
// botones Viento y Pólvora táctiles y el botón Munición. React pinta lo fijo (icono, tecla y nombre); el estado, las cargas,
// los segundos y el barrido los escribe por ref el ticker del HUD, solo cuando cambian: 0 commits de React por segundo con un
// poder activo (AC-281 b). Los atributos son los de la tabla «Atributos para el e2e». Sin React: el HUD los monta en un
// useLayoutEffect y el test los monta sobre un DOM de jsdom con un ticker propio (`add`).
//
// O-333 (arreglo T): un pintor solo está en el ticker mientras su vista cambia con el reloj, es decir, con su poder activo o
// en enfriamiento (los segundos y el barrido) o con una intención de munición sin confirmar (vence sola a los 1,5 s, DT-01).
// Fuera de eso, su vista solo depende de entradas que llegan por eventos: el `player` del store, si el barco propio está a
// flote, el `pw` del último estado del barco propio y la intención de munición. Cuando cambia alguna, el pintor vuelve al
// ticker y repinta en el frame siguiente; sin cambios, el ticker no lo llama
import type { PowerId, StockId } from '../game/constants';
import type { PwKind } from '../game/pertrechos-texts';
import type { GameClient } from './game-client';
import { addTicker } from './hud-logic';
import { useHud } from './hud-store';
import { AmmoButtonView, AmmoButtonViewer, AmmoSlotViewer, PowerSlotViewer, powerEnd, SlotView } from './pertrechos';

type Ref<T> = { readonly current: T | null };
type AddTicker = (tick: (now: number) => void) => () => void;

export interface PwRefs {
  root: Ref<HTMLButtonElement>;
  stock: Ref<HTMLSpanElement>;
  count: Ref<HTMLSpanElement>;
  sweep?: Ref<HTMLSpanElement>; // solo en las ranuras de la barra
}

export interface AmmoButtonRefs {
  root: Ref<HTMLButtonElement>;
  label: Ref<HTMLSpanElement>;
  stock: Ref<HTMLSpanElement>;
}

// Los 3 iconos del botón Munición, montados todos: se enseña uno y cambiar de munición no pasa por React
export const AMMO_ICONS: readonly PwKind[] = ['normal', 'calibrated', 'light'];

function setAttr(el: HTMLElement, name: string, value: string | null) {
  if (value === null) el.removeAttribute(name);
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

// La vista de un pertrecho ahora mismo: las cargas y el enfriamiento de la vista privada, el fin del poder del último estado
// del barco propio (sin el retraso de interpolación) y la munición con la intención pendiente. null si no cambió desde el
// frame anterior: el ticker la pide en cada frame y, sin un temporizador en marcha, no se construye nada (O-333)
type SlotViewer = PowerSlotViewer | AmmoSlotViewer;

function newSlotViewer(kind: StockId): SlotViewer {
  return kind === 'wind' || kind === 'powder' ? new PowerSlotViewer(kind) : new AmmoSlotViewer(kind);
}

function pwView(viewer: SlotViewer, client: GameClient, now: number): SlotView | null {
  const s = useHud.getState();
  if (viewer instanceof PowerSlotViewer) return viewer.view(s.player, s.me?.state === 'alive', client.ownPowers(), client.serverTime(now));
  return viewer.view(s.player, client.myAmmo(now));
}

// Un pintor en el ticker solo mientras lo necesita: `paint` devuelve si necesita el frame siguiente. wake() lo vuelve a apuntar
// para el frame siguiente (varias veces seguidas valen por una) y stop() lo quita para siempre
function onDemand(paint: (now: number) => boolean, add: AddTicker): { wake: () => void; stop: () => void } {
  let off: (() => void) | null = null;
  let stopped = false;
  const tick = (now: number) => {
    if (paint(now) || !off) return;
    off();
    off = null;
  };
  return {
    wake: () => {
      if (!off && !stopped) off = add(tick);
    },
    stop: () => {
      stopped = true;
      off?.();
      off = null;
    }
  };
}

// Despierta al pintor cuando cambia una de sus entradas que no son el reloj. power: el poder de la ranura (null en las
// municiones), que además mira si el barco propio está a flote y el fin de su poder en el último estado del barco. El reloj
// del servidor no hace falta: sin el poder activo ni en enfriamiento, la vista no depende de él, y para que vuelva a
// depender tiene que cambiar el `pw` propio (se activa) o el `player` (el enfriamiento de la vista privada)
function watchInputs(client: GameClient, power: PowerId | null, wake: () => void): () => void {
  const offs = [
    useHud.subscribe((s, prev) => {
      if (s.player !== prev.player || (power !== null && (s.me?.state === 'alive') !== (prev.me?.state === 'alive'))) wake();
    })
  ];
  if (power === null) offs.push(client.onAmmoIntent(wake));
  else {
    let end = powerEnd(client.ownPowers(), power);
    offs.push(
      client.onFrame(() => {
        const next = powerEnd(client.ownPowers(), power);
        if (next === end) return;
        end = next;
        wake();
      })
    );
  }
  return () => offs.forEach((off) => off());
}

// Monta un pintor: pinta ya y, si su vista va a cambiar con el reloj, sigue en el ticker; si no, espera a sus entradas
function mount(client: GameClient, power: PowerId | null, paint: (now: number) => boolean, add: AddTicker): () => void {
  const ticker = onDemand(paint, add);
  if (paint(performance.now())) ticker.wake();
  const unwatch = watchInputs(client, power, ticker.wake);
  return () => {
    unwatch();
    ticker.stop();
  };
}

// Una ranura de la barra o un botón Viento o Pólvora táctil. Devuelve la función que lo desmonta
export function mountPwPainter(kind: StockId, client: GameClient, refs: PwRefs, add: AddTicker = addTicker): () => void {
  const power = kind === 'wind' || kind === 'powder';
  const viewer = newSlotViewer(kind);
  let key = '';
  let sweep = -1;
  // Las municiones dependen del reloj mientras haya una intención sin confirmar; los poderes, con el poder activo o en
  // enfriamiento. Sin el botón todavía, se reintenta en el frame siguiente
  const paint = (now: number): boolean => {
    const el = refs.root.current;
    if (!el) return true;
    const v = pwView(viewer, client, now);
    if (!v) return !power && client.ammoPending(now);
    const timed = v.state === 'active' || v.state === 'cooldown';
    draw(el, v, timed);
    return timed || (!power && client.ammoPending(now));
  };
  const draw = (el: HTMLButtonElement, v: SlotView, timed: boolean) => {
    const sw = refs.sweep?.current;
    if (sw && timed && Math.abs(v.sweep - sweep) > 0.004) {
      sweep = v.sweep;
      sw.style.setProperty('--p', v.sweep.toFixed(3));
    }
    const k = `${v.state}|${v.seconds}|${v.ending}|${v.stock}|${v.title}`;
    if (k === key) return;
    key = k;
    el.classList.toggle('is-power-active', v.state === 'active');
    el.classList.toggle('is-ending', v.ending);
    el.classList.toggle('is-loaded', v.state === 'loaded');
    el.dataset.stock = String(v.stock);
    setAttr(el, 'data-power-state', v.state === 'active' ? 'active' : null);
    setAttr(el, 'data-power-seconds', timed ? String(v.seconds) : null);
    setAttr(el, 'data-power-ending', v.ending ? '' : null);
    const blocked = v.state === 'cooldown' || v.state === 'empty';
    setAttr(el, 'aria-disabled', blocked ? 'true' : null);
    setAttr(el, 'data-power-block', blocked ? v.state : null);
    if (!power) {
      setAttr(el, 'aria-pressed', v.state === 'loaded' ? 'true' : 'false');
      setAttr(el, 'data-ammo-loaded', v.state === 'loaded' ? '' : null);
    }
    el.title = v.title;
    const stock = refs.stock.current;
    if (stock) {
      stock.textContent = power ? `×${v.stock}` : String(v.stock);
      stock.classList.toggle('is-zero', v.stock === 0);
    }
    const count = refs.count.current;
    if (count) {
      count.textContent = timed ? String(v.seconds) : '';
      count.hidden = !timed;
    }
    if (!timed && sw) {
      sweep = -1;
      sw.style.removeProperty('--p');
    }
  };
  return mount(client, power ? kind : null, paint, add);
}

// El botón Munición táctil (D141; AC-274 c): enseña la cargada (icono, nombre corto y andanadas)
export function mountAmmoButtonPainter(client: GameClient, refs: AmmoButtonRefs, add: AddTicker = addTicker): () => void {
  const viewer = new AmmoButtonViewer(); // O-333: la vista, solo si cambia la cargada o sus cargas
  let key = '';
  const paint = (now: number): boolean => {
    const el = refs.root.current;
    if (!el) return true;
    const v = viewer.view(useHud.getState().player, client.myAmmo(now));
    if (v) draw(el, v);
    return client.ammoPending(now);
  };
  const draw = (el: HTMLButtonElement, v: AmmoButtonView) => {
    const k = `${v.ammo}|${v.stock}`;
    if (k === key) return;
    key = k;
    for (const kind of AMMO_ICONS) el.classList.toggle(`pw-${kind}`, kind === v.ammo);
    el.classList.toggle('is-loaded', v.ammo !== 'normal');
    el.dataset.ammo = v.ammo;
    el.setAttribute('aria-label', v.aria);
    el.querySelectorAll<SVGElement>('[data-ammo-icon]').forEach((svg) => {
      svg.style.display = svg.dataset.ammoIcon === v.ammo ? '' : 'none';
    });
    const label = refs.label.current;
    if (label) label.textContent = v.label;
    const stock = refs.stock.current;
    if (stock) {
      stock.textContent = String(v.stock);
      stock.hidden = v.ammo === 'normal';
    }
  };
  return mount(client, null, paint, add);
}
