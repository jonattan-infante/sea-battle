// Estado del HUD (React). Solo guarda datos que cambian por eventos o entradas, a ≤ 10 Hz y solo si cambian.
// Los contadores que avanzan con el reloj (protección, muerte, recarga) se pintan por ref, no aquí (AC-83).
import { create } from 'zustand';
import { ShipKind } from '../game/constants';
import { PlayerView, ShipState } from '../game/types';
import type { Rank } from '../game/xp';
import type { ConnectionState } from './game-client';
import { PORT_FIRE_TOAST_KEY, SHOP_UNAVAILABLE, type PortBlock, type Reward } from './hud-logic';
import type { PwKind } from '../game/pertrechos-texts';
import { familyDoneText, familyResolved, FAMILY_BUY_FAILED, FAMILY_SELECT_FAILED, FAMILY_TIMEOUT_MS, FamilyIntent, routeNotice } from './shop-logic';
import type { Notice } from '../game/types';

export type Relation = 'self' | 'player' | 'pirate' | 'merchant';
export type ActionState = 'idle' | 'armed' | 'firing' | 'repairing';

export interface MeHud {
  shipId: string;
  name: string;
  classId: string;
  classLabel: string;
  hp: number;
  maxHp: number;
  state: ShipState;
  inSafeZone: boolean;
  protectedUntil: number; // tiempo de servidor (s)
  action: ActionState;
  underFire: boolean; // dañado en los últimos 3 s (reparación al 1,5 %/s); no es la marca de la zona (O-151)
  // Marca de bajo fuego de la zona segura (E20, GDD §11): el instante en que caduca (`uf`, tiempo de servidor; 0 sin marca),
  // que cambia como mucho una vez por andanada, y si está activa, que cambia al aparecer y al caducar con el reloj del
  // cliente (O-150). La cuenta que corre no pasa por aquí: se pinta por ref (D128)
  underFireUntil: number;
  underFireMark: boolean;
}

export interface TargetHud {
  id: string;
  name: string;
  kind: ShipKind;
  relation: Relation;
  classId: string;
  classLabel: string;
  hp: number;
  maxHp: number;
  state: ShipState;
  distance: number; // m, redondeada hacia arriba (AC-31, 1.1): la que se muestra
  inRange: boolean;
  attackable: boolean;
  level: number | null; // nivel de un jugador (1.1, AC-153); null en los NPC
  danger: boolean; // marca de peligro de un NPC a flote (AC-189): cambia con el barco, las mejoras, el objetivo o su hundimiento, nunca con la vida
  rangeAmmo: 'light' | null; // 1.4 (D140): la Bala ligera cargada alarga el alcance, y su icono va tras la distancia
}

// achievement: el aviso de subida de nivel (ART-DIRECTION §12.9, «logro»), con la insignia del rango en lugar del icono.
// key: un aviso nuevo con la misma clave sustituye al visible en lugar de apilarse (D125, el del puerto bajo fuego); fire:
// lleva la llama delante del texto; pw: el icono de un pertrecho en su color (1.4, D139: «se acabó» y los rechazos)
export interface Toast {
  id: number;
  kind: 'info' | 'ok' | 'warn' | 'danger' | 'achievement';
  text: string;
  rank?: Rank;
  key?: string;
  fire?: true;
  pw?: PwKind;
}
export interface ToastOptions {
  key?: string;
  fire?: boolean;
  pw?: PwKind;
}

// reward: las partes de una línea de botín (AC-152), para truncar solo el nombre y pintar la XP en su color
export interface FeedLine {
  id: number;
  text: string;
  tone: 'ok' | 'danger' | 'gold' | 'info';
  reward?: Reward;
}

// El aviso dentro del Astillero (O-48; `.shop__notice`): ok o peligro, como los toasts
export interface ShopNotice {
  id: number;
  kind: 'ok' | 'danger';
  text: string;
}

interface HudState {
  connection: ConnectionState;
  reconnectAttempt: number;
  me: MeHud | null;
  player: PlayerView | null;
  selectedId: string | null;
  target: TargetHud | null;
  shopOpen: boolean;
  levelsOpen: boolean; // la pantalla de niveles e insignias (AC-190): nunca a la vez que la tienda
  levelsNotice: PortBlock['toast'] | null; // el motivo de P dentro de ella (O-361, D155): uno a la vez
  toasts: Toast[];
  feed: FeedLine[];
  hint: number | null; // pista de primera sesión (0 navegar, 1 seleccionar, 2 atacar)
  goldGain: { id: number; amount: number } | null;
  killedBy: { name: string; relation: Relation } | null;
  saveWarning: boolean; // aviso persistente de AC-132 (D50): la BD no guarda; no es un toast
  shopNotice: ShopNotice | null; // el aviso dentro del Astillero (O-48): uno a la vez
  familyIntent: FamilyIntent | null; // la compra o el cambio de familia que espera al servidor (D101)
  freeView: boolean; // vista libre (E13): solo cambia al entrar o salir, nunca por frame (el botón Centrar)
  // La bienvenida a los pertrechos (1.4; D143, AC-261 f): «waiting» desde la entrada con los de bienvenida hasta que no queda
  // ninguna pista de primera sesión; «open» mientras se ve; «none» sin ella o ya cerrada en esta entrada
  pwWelcome: 'none' | 'waiting' | 'open';
  // La portada de la entrada (AC-193 c) ya no tapa el juego. La bienvenida no se abre antes: sus 20 s cuentan desde el primer
  // frame en que se ve (AC-261 f, decisión de producto del 2026-11-29). Cambia 1 vez por página
  entryShown: boolean;
  select: (id: string | null) => void;
  setShopOpen: (open: boolean) => void;
  setLevelsOpen: (open: boolean) => void;
  setFreeView: (free: boolean) => void;
  pushToast: (kind: Toast['kind'], text: string, rank?: Rank, options?: ToastOptions) => void;
  dismissToast: (id: number) => void;
  pushFeed: (tone: FeedLine['tone'], text: string, reward?: Reward) => void;
}

// La tarjeta de muerte o el aviso de desconexión están en pantalla (el de Overlays.tsx no sale con 'connected',
// 'connecting' ni 'full'): mandan sobre el panel de opciones (AC-205) y la pantalla de niveles (AC-190 a)
export function overlayShown(h: { player: { death?: unknown } | null; connection: ConnectionState }): boolean {
  return !!h.player?.death || (h.connection !== 'connected' && h.connection !== 'connecting' && h.connection !== 'full');
}

let nextId = 1;
export const TOAST_MS = 3500; // ART-DIRECTION §12.5
export const ACHIEVEMENT_MS = 5000; // el aviso de nivel es un logro y pasa pocas veces (§12.9)
export const MAX_TOASTS = 3;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

function scheduleDismiss(id: number, kind: Toast['kind']) {
  clearTimeout(toastTimers.get(id));
  toastTimers.set(id, setTimeout(() => useHud.getState().dismissToast(id), kind === 'achievement' ? ACHIEVEMENT_MS : TOAST_MS));
}
let shopNoticeTimer: ReturnType<typeof setTimeout> | undefined;
let familyTimer: ReturnType<typeof setTimeout> | undefined;
let levelsNoticeTimer: ReturnType<typeof setTimeout> | undefined;
const FEED_MS = 5000; // AC-78
const MAX_FEED = 4;

export const useHud = create<HudState>((set) => ({
  connection: 'connecting',
  reconnectAttempt: 0,
  me: null,
  player: null,
  selectedId: null,
  target: null,
  shopOpen: false,
  levelsOpen: false,
  levelsNotice: null,
  toasts: [],
  feed: [],
  hint: null,
  goldGain: null,
  killedBy: null,
  saveWarning: false,
  shopNotice: null,
  familyIntent: null,
  freeView: false,
  pwWelcome: 'none',
  entryShown: false,
  select: (id) => set({ selectedId: id }),
  // Al cerrar el Astillero, su aviso se va con él y no pasa a la columna del HUD, y la familia en espera se olvida (O-48)
  setShopOpen: (open) => {
    if (!open) {
      clearTimeout(shopNoticeTimer);
      clearTimeout(familyTimer);
    }
    // Abrir el puerto cierra la bienvenida de los pertrechos (D143): ya está donde se compran
    set(open ? { shopOpen: true, levelsOpen: false, ...(useHud.getState().pwWelcome === 'open' ? { pwWelcome: 'none' as const } : {}) } : { shopOpen: false, shopNotice: null, familyIntent: null });
  },
  // Se abre en cualquier sitio, también en combate, y cierra la tienda; hundido o desconectado, no (AC-190 a)
  setLevelsOpen: (open) => {
    const s = useHud.getState();
    if (open && overlayShown(s)) return;
    if (open && s.shopOpen) s.setShopOpen(false);
    set({ levelsOpen: open, levelsNotice: null }); // su aviso se va con ella, y siempre se abre sin él
  },
  setFreeView: (free) => set((s) => (s.freeView === free ? s : { freeView: free })),
  pushToast: (kind, text, rank, options) => {
    // AC-127: un aviso con el mismo texto que uno visible no se apila; se queda en su sitio y su vida vuelve a empezar. Con
    // clave (D125), lo mismo con el visible de su clave, que toma el texto nuevo
    const key = options?.key;
    const same = useHud.getState().toasts.find((t) => (key ? t.key === key : t.text === text));
    if (same) {
      const pw = options?.pw;
      if (same.kind !== kind || same.text !== text || same.pw !== pw) set((s) => ({ toasts: s.toasts.map((t) => (t.id === same.id ? { ...t, kind, text, pw } : t)) }));
      scheduleDismiss(same.id, kind);
      return;
    }
    const id = nextId++;
    const toast: Toast = { id, kind, text };
    if (rank) toast.rank = rank;
    if (key) toast.key = key;
    if (options?.fire) toast.fire = true;
    if (options?.pw) toast.pw = options.pw;
    set((s) => ({ toasts: [...s.toasts, toast].slice(-MAX_TOASTS) }));
    scheduleDismiss(id, kind);
  },
  dismissToast: (id) => {
    clearTimeout(toastTimers.get(id));
    toastTimers.delete(id);
    set((s) => (s.toasts.some((t) => t.id === id) ? { toasts: s.toasts.filter((t) => t.id !== id) } : s));
  },
  pushFeed: (tone, text, reward) => {
    const id = nextId++;
    set((s) => ({ feed: [...s.feed, reward ? { id, tone, text, reward } : { id, tone, text }].slice(-MAX_FEED) }));
    setTimeout(() => useHud.setState((s) => (s.feed.some((f) => f.id === id) ? { feed: s.feed.filter((f) => f.id !== id) } : s)), FEED_MS);
  }
}));

// Por qué P no abre el puerto. A la columna del HUD o, con la pantalla de niveles abierta, dentro de ella, porque la columna
// queda detrás del velo (O-361; §12.11, D155): el mismo aviso con el texto al día y otros 3,5 s. Si ese motivo ya estaba en la
// columna, de antes de abrirla, se quita: no sale 2 veces
export function showPortBlock(notice: PortBlock['toast']): void {
  const { kind, text, fire } = notice;
  const s = useHud.getState();
  if (!s.levelsOpen) return s.pushToast(kind, text, undefined, fire && { key: PORT_FIRE_TOAST_KEY, fire });
  clearTimeout(levelsNoticeTimer);
  useHud.setState({ levelsNotice: notice, toasts: s.toasts.filter((t) => (fire ? t.key !== PORT_FIRE_TOAST_KEY : t.text !== text)) });
  levelsNoticeTimer = setTimeout(() => useHud.setState({ levelsNotice: null }), TOAST_MS);
}

// AC-132 (D50, ART-DIRECTION §12.5): el aviso aparece en la misma llamada en que llega el estado del servidor y se queda
// al menos 3 s, para que un corte de un instante no parpadee. Al confirmarse la escritura se quita y en su lugar sale el
// toast de éxito; Puerto vuelve en ese mismo commit, porque se deriva de saveWarning
export const SAVE_WARNING_MIN_MS = 3000;
// El aviso se pinta en el commit que sigue a la llegada del estado, unos ms después: con 50 ms de margen, medido en el DOM
// nunca dura menos de 3 s (sin margen, el e2e midió 2 999,9 ms)
export const SAVE_WARNING_HOLD_MS = SAVE_WARNING_MIN_MS + 50;
export const SAVED_TEXT = 'Progreso guardado';
let warningSince = 0;
let warningExit: ReturnType<typeof setTimeout> | undefined;

function clearSaveWarning() {
  warningExit = undefined;
  useHud.setState({ saveWarning: false });
  useHud.getState().pushToast('ok', SAVED_TEXT);
}

export function syncUnsaved(unsaved: boolean, now = performance.now()): void {
  if (unsaved) {
    clearTimeout(warningExit);
    warningExit = undefined;
    if (useHud.getState().saveWarning) return;
    warningSince = now;
    // La franja manda: el aviso del Astillero con su mismo texto se quita al aparecer (O-48)
    useHud.setState((s) => ({ saveWarning: true, ...(s.shopNotice?.text === SHOP_UNAVAILABLE ? { shopNotice: null } : {}) }));
    return;
  }
  if (!useHud.getState().saveWarning || warningExit !== undefined) return;
  const left = warningSince + SAVE_WARNING_HOLD_MS - now;
  if (left <= 0) clearSaveWarning();
  else warningExit = setTimeout(clearSaveWarning, left);
}

export function resetSaveWarning(): void {
  clearTimeout(warningExit);
  warningExit = undefined;
  if (useHud.getState().saveWarning) useHud.setState({ saveWarning: false });
}

// Compara superficialmente para no notificar a React si nada cambió
export function sameShallow<T extends object>(a: T | null, b: T | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a) as (keyof T)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
}

// ---- El Astillero (O-48, D101) ----

// Un aviso dentro del Astillero: sustituye al que haya y dura 3,5 s desde el último (§12.5)
export function pushShopNotice(kind: ShopNotice['kind'], text: string): void {
  clearTimeout(shopNoticeTimer);
  const id = nextId++;
  useHud.setState({ shopNotice: { id, kind, text } });
  shopNoticeTimer = setTimeout(() => useHud.setState((s) => (s.shopNotice?.id === id ? { shopNotice: null } : s)), TOAST_MS);
}

function endFamilyIntent(): void {
  clearTimeout(familyTimer);
  useHud.setState({ familyIntent: null });
}

// Cada aviso del servidor (client.onNotice): a la columna del HUD o dentro del Astillero (shop-logic.ts, routeNotice)
export function noticeArrived(n: Notice): void {
  const s = useHud.getState();
  const route = routeNotice(n, s);
  if (route.clearIntent) endFamilyIntent();
  if (route.to === 'toast') s.pushToast(route.kind, route.text);
  else if (route.to === 'shop') pushShopNotice(route.kind, route.text);
}

// La compra o el cambio de familia sale hacia el servidor: su botón se apaga hasta la respuesta, y sin ella en 5 s vuelve con
// el aviso de error (D94, D101)
export function startFamilyIntent(intent: FamilyIntent): void {
  clearTimeout(familyTimer);
  useHud.setState({ familyIntent: intent });
  familyTimer = setTimeout(() => {
    if (useHud.getState().familyIntent !== intent) return;
    useHud.setState({ familyIntent: null });
    pushShopNotice('danger', intent.kind === 'buy' ? FAMILY_BUY_FAILED : FAMILY_SELECT_FAILED);
  }, FAMILY_TIMEOUT_MS);
}

// El estado del jugador (client.onPlayer): un cambio de familia no trae aviso del servidor, así que se resuelve aquí, en la
// misma llamada en que llega la familia nueva (el sello y el aviso, en el mismo commit)
export function familyArrived(player: Pick<PlayerView, 'family' | 'families'>): void {
  const intent = useHud.getState().familyIntent;
  if (!intent || !familyResolved(intent, player)) return;
  endFamilyIntent();
  pushShopNotice('ok', familyDoneText(intent.family));
}

// ---- La bienvenida a los pertrechos (1.4; ART-DIRECTION D143, AC-261 f, PT-10) ----
// Sale una vez por entrada con los pertrechos de bienvenida (Welcome.starter: jugador nuevo, fila v: 1 a v: 3 o invitado),
// cuando no queda ninguna pista de primera sesión y la portada de la entrada ya se quitó, y se cierra con ✕, con el primer uso
// de un pertrecho, al abrir el puerto o a los 20 s desde que se ve (AC-261 f: no desde el Welcome, que llega con la portada
// puesta; en una entrada lenta, el tiempo se lo comía la portada). Los 20 s cuentan desde el primer frame con el panel
// montado (O-258): no al pasar a «open», porque en una máquina lenta ese primer frame tarda ~0,5 s. Sin modal: no para el juego
export const PW_WELCOME_MS = 20_000;
let pwWelcomeTimer: ReturnType<typeof setTimeout> | undefined;
let pwWelcomeShown = false; // ya salió en esta entrada: una reconexión (otra bienvenida del servidor) no la repite
let pwWelcomeArmed = false; // su temporizador ya arrancó en esta apertura: otro frame no lo reinicia

export function pwWelcomeArrived(starter: boolean): void {
  if (pwWelcomeShown || useHud.getState().pwWelcome !== 'none') return;
  if (starter) useHud.setState({ pwWelcome: 'waiting' });
}

// El runtime la llama al quitar la portada de la entrada (GameRuntime.hideEntryCover)
export function entryCoverGone(): void {
  if (!useHud.getState().entryShown) useHud.setState({ entryShown: true });
}

export function openPwWelcome(): void {
  const s = useHud.getState();
  if (s.pwWelcome !== 'waiting' || !s.entryShown) return;
  pwWelcomeShown = true;
  pwWelcomeArmed = false;
  clearTimeout(pwWelcomeTimer);
  useHud.setState({ pwWelcome: 'open' });
}

// PwWelcome (Hud.tsx) la llama en el primer requestAnimationFrame después de montarse el panel (O-258): ahí empiezan los 20 s
export function startPwWelcomeTimer(): void {
  if (pwWelcomeArmed || useHud.getState().pwWelcome !== 'open') return;
  pwWelcomeArmed = true;
  pwWelcomeTimer = setTimeout(dismissPwWelcome, PW_WELCOME_MS);
}

export function dismissPwWelcome(): void {
  clearTimeout(pwWelcomeTimer);
  pwWelcomeArmed = false;
  if (useHud.getState().pwWelcome !== 'none') useHud.setState({ pwWelcome: 'none' });
}

// Solo para los unitarios: vuelve al estado de una página recién cargada
export function resetPwWelcome(): void {
  clearTimeout(pwWelcomeTimer);
  pwWelcomeShown = false;
  pwWelcomeArmed = false;
  useHud.setState({ pwWelcome: 'none', entryShown: false });
}
