// Los pintores de los pertrechos (1.4; ART-DIRECTION «Pertrechos (1.4)», D136, D137 y D141): las 4 ranuras de la barra, los
// botones Viento y Pólvora táctiles y el botón Munición. React pinta lo fijo (icono, tecla y nombre); el estado, las cargas,
// los segundos y el barrido los escribe por ref el ticker del HUD, solo cuando cambian: 0 commits de React por segundo con un
// poder activo (AC-281 b). Los atributos son los de la tabla «Atributos para el e2e». Sin React: el HUD los monta en un
// useLayoutEffect y el test los monta sobre un DOM de jsdom con un ticker propio (`add`)
import type { StockId } from '../game/constants';
import type { PwKind } from '../game/pertrechos-texts';
import type { GameClient } from './game-client';
import { addTicker } from './hud-logic';
import { useHud } from './hud-store';
import { AmmoButtonViewer, AmmoSlotViewer, PowerSlotViewer, SlotView } from './pertrechos';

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

// Una ranura de la barra o un botón Viento o Pólvora táctil. Devuelve la función que lo desmonta
export function mountPwPainter(kind: StockId, client: GameClient, refs: PwRefs, add: AddTicker = addTicker): () => void {
  const power = kind === 'wind' || kind === 'powder';
  const viewer = newSlotViewer(kind);
  let key = '';
  let sweep = -1;
  const paint = (now: number) => {
    const el = refs.root.current;
    if (!el) return;
    const v = pwView(viewer, client, now);
    if (!v) return;
    const timed = v.state === 'active' || v.state === 'cooldown';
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
  paint(performance.now());
  return add(paint);
}

// El botón Munición táctil (D141; AC-274 c): enseña la cargada (icono, nombre corto y andanadas)
export function mountAmmoButtonPainter(client: GameClient, refs: AmmoButtonRefs, add: AddTicker = addTicker): () => void {
  const viewer = new AmmoButtonViewer(); // O-333: la vista, solo si cambia la cargada o sus cargas
  let key = '';
  const paint = (now: number) => {
    const el = refs.root.current;
    if (!el) return;
    const v = viewer.view(useHud.getState().player, client.myAmmo(now));
    if (!v) return;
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
  paint(performance.now());
  return add(paint);
}
