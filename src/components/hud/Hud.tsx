'use client';
// HUD (ART-DIRECTION §12). React solo pinta cuando cambian los datos del store; lo que avanza con el reloj
// (recarga, protección, cuenta atrás) se actualiza por ref desde un único requestAnimationFrame.
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { FamilyChoice, PlayerShipClass, PowerId, REPAIR_RATE, REPAIR_RATE_UNDER_FIRE, ShipFamily, SpecialAmmoId, StockId } from '../../game/constants';
import { rankLabel, rankOf } from '../../game/xp';
import type { GameClient } from '../../client/game-client';
import { HINTS } from '../../client/hints';
import {
  addTicker,
  DANGER_TEXT,
  hudSignals,
  isLowHp,
  levelText,
  portBlock,
  portBlockReason,
  PortBlockReason,
  rangeText,
  targetTypeLine,
  underFireSeconds,
  xpFill,
  XpProgress,
  xpNumbers,
  xpProgress,
  zoneSlotOf
} from '../../client/hud-logic';
import { dismissPwWelcome, MeHud, openPwWelcome, Relation, startPwWelcomeTimer, TargetHud, useHud } from '../../client/hud-store';
import { AmmoButtonViewer, AmmoSlotViewer, PowerSlotViewer, PW_KEYS, SlotView } from '../../client/pertrechos';
import { PW_SHORT, PwKind } from '../../game/pertrechos-texts';
import { isArrowCode } from '../../client/key-bindings';
import { useOptions } from '../../client/options-store';
import { HUD_BLOCKS_EVENT } from '../../client/overlays';
import { RankBadge } from './badges';
import FeedText from './FeedText';
import { Alert, Close, CloudOff, Coins, Crosshair, Flame, PwIcon, Recenter, Sailboat, Shield, ShieldOff, Stop, Store, Swords, Target, Wrench } from './icons';
import Minimap, { ViewRect } from './Minimap';
import { KeyCap, OptionsButton, OptionsPanel, useKeyText } from './OptionsPanel';
import { useHudLayout, useTouchButtons } from './layout';
import RelationIcon from './RelationIcon';
import Shop from './Shop';
import { DeathOverlay } from './Overlays';

export interface HudActions {
  toggleAttack: () => void;
  cycleTarget: (backwards?: boolean) => void;
  toggleRepair: () => void;
  stop: () => void;
  togglePort: () => void;
  deselect: () => void;
  respawn: () => void;
  buy: (itemId: string, ship?: PlayerShipClass) => void; // una mejora lleva su barco (1.3)
  selectShip: (classId: PlayerShipClass) => void;
  buyFamily: (family: ShipFamily) => void; // 1.3 (AC-222, AC-225): el botón espera la respuesta (D101)
  selectFamily: (family: FamilyChoice) => void; // 1.3 (AC-223)
  // Pertrechos (1.4; AC-273 y AC-274): las teclas 1 a 4, las ranuras de la barra y los botones táctiles. Sin cargas, en
  // enfriamiento o ya activo no envían nada: el aviso dice por qué (D139)
  usePower: (power: PowerId) => void;
  pressAmmo: (ammo: SpecialAmmoId) => void; // 3 y 4: la carga, o con ella ya cargada vuelve la rasa
  cycleAmmo: () => void; // el botón Munición: la siguiente con cargas
  retry: () => void;
  retryLoad: () => Promise<boolean>; // AC-131: true si entra al mundo con su progreso; un solo intento a la vez
  exit: () => Promise<boolean>; // false si el servidor no responde en 2 s (AC-126): no se sale de la partida
}

const RELATION_COLOR: Record<Relation, string> = {
  self: 'var(--rel-self)',
  player: 'var(--rel-player)',
  pirate: 'var(--rel-pirate)',
  merchant: 'var(--rel-merchant)'
};

const pct = (v: number, max: number) => `${Math.max(0, Math.min(100, (v / Math.max(1, max)) * 100))}%`;
const fmt = (n: number) => n.toLocaleString('es-ES');
const fmtRate = (r: number) => `${(r * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %/s`;


// ---------- Panel del jugador ----------

// Barra de XP (§12.9): 200 × 4 bajo la vida en escritorio y franja en el borde inferior del bloque en móvil. Los números
// («1240 / 2000 XP») no caben en el panel: van en el title y en el nombre accesible de la barra (D76). Al ganar XP el
// relleno avanza en 400 ms (CSS) y brilla 300 ms (Web Animations, en el commit del cambio). Con una subida de nivel el
// relleno se monta de nuevo (key): la barra del nivel nuevo empieza ahí y no retrocede animada desde el nivel anterior
function XpBar({ progress, xp }: { progress: XpProgress; xp: number }) {
  const fillRef = useRef<HTMLDivElement>(null);
  const lastXp = useRef(xp);
  useEffect(() => {
    const gained = xp > lastXp.current;
    lastXp.current = xp;
    if (!gained || typeof fillRef.current?.animate !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    fillRef.current.animate([{ filter: 'brightness(1.4)' }, { filter: 'brightness(1)' }], { duration: 300, easing: 'ease-out' });
  }, [xp]);
  return (
    <div
      className="hud-xp"
      data-testid="player-xp"
      data-level={progress.level}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={progress.span ?? 1}
      aria-valuenow={progress.span === null ? 1 : progress.into}
      aria-label={xpNumbers(progress)}
      title={xpNumbers(progress)}
    >
      <div key={progress.level} ref={fillRef} className="hud-xp__fill" style={{ width: `${(xpFill(progress) * 100).toFixed(2)}%` }} />
    </div>
  );
}

function PlayerPanel({ client }: { client: GameClient }) {
  const me = useHud((s) => s.me);
  const xp = useHud((s) => s.player?.xp ?? 0);
  const layout = useHudLayout();
  const shieldRef = useRef<HTMLSpanElement>(null);
  const baseRef = useRef<HTMLSpanElement>(null);
  const reloadRef = useRef<HTMLSpanElement>(null);

  // Protección y recarga cambian cada segundo: por ref, sin commits de React
  useEffect(() => {
    if (!me) return;
    // null fuerza la primera escritura: el DOM puede venir de un ticker anterior
    let lastShield: string | null = null;
    let lastReload: string | null = null;
    return addTicker((now) => {
      const remaining = me.protectedUntil - client.serverTime(now);
      const shield = me.action === 'idle' && me.state === 'alive' && remaining > 0 ? `Protegido ${Math.ceil(remaining)} s` : '';
      if (shield !== lastShield && shieldRef.current && baseRef.current) {
        lastShield = shield;
        shieldRef.current.textContent = shield;
        shieldRef.current.style.display = shield ? '' : 'none';
        baseRef.current.style.display = shield ? 'none' : '';
      }
      if (me.action === 'firing' && reloadRef.current) {
        const left = Math.max(0, hudSignals.reloadMs - (now - hudSignals.lastVolleyAt)) / 1000;
        const text = left.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        if (text !== lastReload) {
          lastReload = text;
          reloadRef.current.textContent = text;
        }
      }
    });
  }, [me, client]);

  if (!me) return null;
  const low = isLowHp(me);
  let base: React.ReactNode = 'Listo';
  let tone = '';
  if (me.state !== 'alive') base = 'Hundido';
  else if (me.action === 'repairing') {
    tone = me.underFire ? 'is-repair is-slow' : 'is-repair';
    base = <><Wrench size={12} /> Reparando +{fmtRate(me.underFire ? REPAIR_RATE_UNDER_FIRE : REPAIR_RATE)}</>;
  } else if (low) {
    tone = 'is-low';
    base = <><Alert size={12} /> Vida baja</>;
  } else if (me.action === 'firing') {
    tone = 'is-firing';
    base = <><Swords size={12} /> Atacando · <span ref={reloadRef}>0,0</span> s</>;
  } else if (me.action === 'armed') base = <><Swords size={12} /> Fuera de alcance</>;

  // Nivel, insignia y XP (1.1; GDD §14, ART-DIRECTION §12.9, D76). «Nivel 12» («Nivel máximo» en el 20): en escritorio a
  // la derecha de la línea de estado, con la fila del nombre como en la 1.0; en 390×844 junto a la vida, y en 844×390 en
  // la fila del nombre
  const progress = xpProgress(xp);
  const desktop = layout === 'desktop';
  const level = <span className="hud-player__level" data-testid="player-level">{levelText(progress)}</span>;
  const xpBar = <XpBar progress={progress} xp={xp} />;
  return (
    <section className={`panel hud-player ${low ? 'is-low' : ''}`} data-testid="player-frame" data-hud-block="">
      <div className="hud-class-icon">
        <Sailboat size={30} />
        <span className="hud-player__badge" data-testid="player-badge" data-rank={progress.rank} aria-label={rankLabel(progress.rank)} role="img">
          <RankBadge rank={progress.rank} size={desktop ? 24 : 18} />
        </span>
      </div>
      <div className="hud-player__body">
        <div className="hud-player__name">
          <strong data-testid="player-name">{me.name}</strong>
          {desktop && <span className="hud-player__class" data-testid="player-class">{me.classLabel}</span>}
          {layout === 'landscape' && level}
        </div>
        <div className="hud-player__hp">
          <div className="bar" data-testid="player-hp">
            <div className="bar__fill" style={{ width: pct(me.hp, me.maxHp), background: 'var(--ui-ok)' }} />
            <span className="bar__text" data-testid="player-hp-text">{fmt(me.hp)}/{fmt(me.maxHp)}</span>
          </div>
          {layout === 'portrait' && level}
        </div>
        {desktop && xpBar}
        <div className="hud-player__foot">
          <div className={`hud-status ${tone}`} data-testid="action-state" data-state={me.action}>
            <span ref={baseRef}>{base}</span>
            <span ref={shieldRef} className="hud-status is-shield" style={{ display: 'none' }} data-testid="protection" />
          </div>
          {desktop && level}
        </div>
      </div>
      {!desktop && <div className="hud-xp-strip">{xpBar}</div>}
    </section>
  );
}

// ---------- Panel del objetivo ----------

// "Tipo · actitud" (§12.1)
function attitudeOf(target: TargetHud): string {
  if (target.relation === 'pirate') return 'hostil';
  if (target.relation === 'merchant') return 'pasivo';
  if (target.relation === 'self') return 'tu barco';
  return target.attackable ? 'jugador · PvP' : 'jugador · no atacable';
}

function TargetPanel({ actions }: { actions: HudActions }) {
  const target = useHud((s) => s.target);
  const layout = useHudLayout();
  if (!target) return null;
  const color = RELATION_COLOR[target.relation];
  // Otro jugador (1.1, AC-153; GDD §14, «Panel de objetivo»): su insignia delante de «Balandra · Nivel 13 · Teniente».
  // En móvil esa línea va la última, bajo la distancia, y el panel crece a 70 de alto (CSS, D75)
  const player = target.relation === 'player' && target.level !== null;
  // NPC demasiado fuerte (AC-189, §12.10): la marca sustituye a «<clase> · hostil» y, en móvil, ocupa esa misma última línea
  const danger = !player && target.danger;
  const range = rangeText(target);
  return (
    <section
      className={`panel hud-target ${player ? 'is-player' : ''} ${danger ? 'is-danger' : ''}`}
      data-testid="target-frame"
      data-target-id={target.id}
      data-hud-block=""
    >
      <div className="hud-target__icon" style={{ color }}><RelationIcon relation={target.relation} classId={target.classId} /></div>
      <div className="hud-target__body">
        <div className="hud-target__name" style={{ color }} data-testid="target-name">{target.name}</div>
        {player ? (
          <div className="hud-target__meta is-player" data-testid="target-type">
            <RankBadge rank={rankOf(target.level!)} size={layout === 'desktop' ? 16 : 12} />
            <span>{targetTypeLine(target.classId, target.level!)}</span>
          </div>
        ) : danger ? (
          <div className="hud-target__meta is-danger" data-testid="target-type">
            <Alert size={12} />
            <span>{DANGER_TEXT}</span>
          </div>
        ) : (
          <div className="hud-target__meta" data-testid="target-type">{target.classLabel} · {attitudeOf(target)}</div>
        )}
        <div className="bar bar--sm" data-testid="target-hp">
          <div className="bar__fill" style={{ width: pct(target.hp, target.maxHp), background: color }} />
        </div>
        <div className="hud-target__row">
          {target.state === 'alive' ? (
            <>
              <span data-testid="target-distance">{target.distance} m</span>
              {/* D140: con la Bala ligera cargada, su icono va tras la distancia */}
              {target.rangeAmmo && (
                <span className="pw-light hud-target__ammo" data-testid="range-ammo" aria-label="Bala ligera cargada" role="img">
                  <PwIcon kind="light" size={12} />
                </span>
              )}
              {target.relation !== 'self' && (
                <span className={range === '✓ En alcance' ? 'in-range' : 'out-range'} data-testid="target-range">
                  · {range}
                </span>
              )}
            </>
          ) : (
            <span className="out-range">Hundido</span>
          )}
        </div>
      </div>
      <button type="button" className="hud-target__close" onClick={actions.deselect} aria-label="Deseleccionar (Esc)" title="Deseleccionar (Esc)">
        <Close size={16} />
      </button>
    </section>
  );
}

// ---------- Oro ----------

function GoldPanel() {
  const gold = useHud((s) => s.player?.gold ?? 0);
  const gain = useHud((s) => s.goldGain);
  return (
    <section className="panel hud-gold" data-testid="player-gold-panel" data-hud-block="">
      <span className="hud-gold__coin"><Coins size={20} /></span>
      <strong data-testid="player-gold">{fmt(gold)}</strong>
      {gain && <span key={gain.id} className="hud-gold__gain">+{fmt(gain.amount)}</span>}
    </section>
  );
}

// ---------- Toasts, aviso de zona y feed ----------

// La cuenta de bajo fuego (D128): N = ceil(uf − serverTime), escrita por ref desde el ticker del HUD solo cuando cambia el
// entero, sin commits de React. React no pinta ni el texto ni el atributo: la primera escritura va en el layout effect, en
// el mismo commit que muestra el elemento y antes de pintar. holder recibe data-under-fire-seconds (solo el hueco de aviso:
// bajo fuego hay exactamente uno en la página). element: el estado que pinta el elemento; al cambiar, el elemento es otro
// (cada estado lleva su key) y la cuenta se escribe de nuevo en él
function useFireCountdown(
  client: GameClient,
  until: number,
  active: boolean,
  count: React.RefObject<HTMLElement | null>,
  format: (n: number) => string,
  holder?: React.RefObject<HTMLElement | null>,
  element = ''
) {
  useLayoutEffect(() => {
    if (!active) return;
    let last = -1;
    const write = (now: number) => {
      const n = underFireSeconds(until, client.serverTime(now));
      if (n === last) return;
      last = n;
      if (count.current) count.current.textContent = format(n);
      if (holder?.current) holder.current.dataset.underFireSeconds = String(n);
    };
    write(performance.now());
    return addTicker(write);
  }, [client, until, active, count, format, holder, element]);
}

const secondsText = (n: number) => `${n} s`;
const plainText = (n: number) => String(n);

// Cada aviso visible es un bloque del HUD para las placas (ART-DIRECTION §11.4, D41). Entran y salen de golpe: en el mismo
// commit, antes de pintar, la capa de placas relee las cajas y oculta las que quedan debajo. El aviso de guardado
// (AC-132, D50) va el primero, por encima de «Zona segura», y como ella no caduca ni cuenta en el cupo de toasts
// El hueco de aviso de la zona (D120 a D123) tiene 3 estados y enseña una sola fila: la píldora «Bajo fuego · N s» fuera de
// la zona, «Bajo fuego: la zona aún no te protege · N s» dentro y «Zona segura» sin marca. data-zone-state dice el estado de
// la zona (AC-255) y el número va con aria-hidden: el aria-live de la columna no lee un número por segundo (D128)
function ZoneSlot({ client }: { client: GameClient }) {
  const slot = useHud((s) => zoneSlotOf(s.me));
  const until = useHud((s) => s.me?.underFireUntil ?? 0);
  const holderRef = useRef<HTMLDivElement>(null);
  const countRef = useRef<HTMLSpanElement>(null);
  const marked = slot === 'pill' || slot === 'under-fire';
  useFireCountdown(client, until, marked, countRef, secondsText, holderRef, slot);
  // Al caducar no llega ningún snapshot (O-150): el ticker cambia el estado en el primer frame con serverTime ≥ uf, sin
  // esperar al sync de 10 Hz (AC-254: ≤ 200 ms). Es un solo commit: con la marca apagada, este efecto se desuscribe
  useEffect(() => {
    if (!marked) return;
    return addTicker((now) => {
      if (client.serverTime(now) < until) return;
      const s = useHud.getState();
      if (s.me?.underFireMark && s.me.underFireUntil === until) useHud.setState({ me: { ...s.me, underFireMark: false } });
    });
  }, [client, marked, until]);
  if (slot === 'pill') {
    return (
      <div key="pill" ref={holderRef} className="toast toast--fire" data-testid="under-fire" data-hud-block="">
        <Flame size={16} /><span className="toast__text"><b>Bajo fuego</b></span><span ref={countRef} className="toast__count" aria-hidden="true" />
      </div>
    );
  }
  if (slot === 'under-fire') {
    return (
      <div key="under-fire" ref={holderRef} className="toast toast--zone is-under-fire" data-testid="safe-zone" data-zone-state="under-fire" data-hud-block="">
        <ShieldOff size={16} /><span className="toast__text"><b>Bajo fuego:</b> la zona aún no te protege</span><span ref={countRef} className="toast__count" aria-hidden="true" />
      </div>
    );
  }
  if (slot === 'protected') {
    // Su propia key: nunca reutiliza el nodo de «no te protege», que lleva data-under-fire-seconds escrito por ref
    return <div key="protected" className="toast toast--zone" data-testid="safe-zone" data-zone-state="protected" data-hud-block=""><Shield size={16} /> Zona segura</div>;
  }
  return null;
}

function Toasts({ client }: { client: GameClient }) {
  const toasts = useHud((s) => s.toasts);
  const slot = useHud((s) => zoneSlotOf(s.me));
  const unsaved = useHud((s) => s.saveWarning);
  const feed = useHud((s) => s.feed);
  const blocksKey = `${toasts.map((t) => `${t.id}:${t.text}`).join()}|${feed.map((f) => f.id).join()}|${slot}|${unsaved}`;
  useLayoutEffect(() => {
    window.dispatchEvent(new Event(HUD_BLOCKS_EVENT));
  }, [blocksKey]);
  return (
    <div className="hud-toasts" role="status" aria-live="polite" data-testid="toasts">
      {unsaved && <div className="toast toast--warn toast--unsaved" data-testid="save-warning" data-hud-block=""><CloudOff size={16} /> Progreso sin guardar, reintentando…</div>}
      <ZoneSlot client={client} />
      {/* El aviso de subida de nivel (AC-151) lleva la insignia de 24 px en lugar del icono (§12.9); el del puerto bajo
          fuego, la llama (D125) */}
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast toast--${t.kind} ${t.fire ? 'is-fire' : ''} ${t.pw ? `toast--ammo pw-${t.pw}` : ''}`}
          data-hud-block=""
          data-toast-key={t.key}
          data-pertrecho={t.pw}
        >
          {t.rank && <RankBadge rank={t.rank} size={24} />}
          {t.fire && <Flame size={16} />}
          {t.pw && <PwIcon kind={t.pw} size={16} />}
          {t.pw ? <span className="toast__text">{t.text}</span> : t.text}
        </div>
      ))}
      {/* En móvil el feed no tiene caja propia: sus líneas van como toasts (§12.2). En escritorio miden 0 × 0 y no cuentan */}
      {feed.map((f) => (
        <div key={`f${f.id}`} className={`toast feed-as-toast toast--${f.tone === 'danger' ? 'danger' : f.tone === 'gold' ? 'warn' : 'ok'}`} data-hud-block="">
          <FeedText line={f} />
        </div>
      ))}
    </div>
  );
}

function Feed() {
  const feed = useHud((s) => s.feed);
  return (
    <div className="hud-feed" data-testid="feed" aria-live="polite">
      {feed.map((f) => (
        <div key={f.id} className={`feed-line feed-line--${f.tone}`} data-hud-block="">
          <FeedText line={f} />
        </div>
      ))}
    </div>
  );
}

// ---------- Pertrechos (1.4; ART-DIRECTION «Pertrechos (1.4)», D136, D137 y D141) ----------
// Las ranuras de la barra y los botones táctiles. React pinta lo fijo (icono, tecla y nombre); el estado, las cargas, los
// segundos y el barrido los escribe por ref el ticker del HUD, solo cuando cambian: 0 commits de React por segundo con un
// poder activo (AC-281 b). Los atributos son los de la tabla «Atributos para el e2e»
const POWERS: readonly PowerId[] = ['wind', 'powder'];
const AMMOS: readonly SpecialAmmoId[] = ['calibrated', 'light'];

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

interface PwRefs {
  root: React.RefObject<HTMLButtonElement | null>;
  stock: React.RefObject<HTMLSpanElement | null>;
  count: React.RefObject<HTMLSpanElement | null>;
  sweep?: React.RefObject<HTMLSpanElement | null>;
}

function usePwPainter(kind: StockId, client: GameClient, refs: PwRefs) {
  useLayoutEffect(() => {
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
    return addTicker(paint);
  }, [kind, client, refs]);
}

// D143: mientras se ve la bienvenida, las ranuras (o los botones) nuevas llevan el anillo de oro. Por ref, como el resto de
// clases de estado de la ranura, para que un render no las pise
function useNewRing(ref: React.RefObject<HTMLElement | null>) {
  const open = useHud((s) => s.pwWelcome === 'open');
  useLayoutEffect(() => {
    ref.current?.classList.toggle('is-new', open);
  }, [open, ref]);
}

function PwSlot({ client, kind, alive, onPress }: { client: GameClient; kind: StockId; alive: boolean; onPress: () => void }) {
  const refs = useRef<PwRefs>({ root: React.createRef(), stock: React.createRef(), count: React.createRef(), sweep: React.createRef() }).current;
  usePwPainter(kind, client, refs);
  useNewRing(refs.root);
  return (
    <button
      type="button"
      ref={refs.root}
      className={`slot slot--pw pw-${kind}`}
      disabled={!alive}
      onClick={onPress}
      data-testid={`btn-${kind}`}
      data-pertrecho={kind}
    >
      <span className="slot__key">{PW_KEYS[kind]}</span>
      <span className="slot__icon"><PwIcon kind={kind} size={28} /></span>
      <span className="slot__label">{PW_SHORT[kind]}</span>
      <span className="slot__sweep" ref={refs.sweep} />
      <span className="slot__stock" ref={refs.stock} aria-hidden="true" />
      <span className="slot__count" ref={refs.count} aria-hidden="true" hidden />
    </button>
  );
}

// Viento y Pólvora en táctil (D141): 52 × 52 con el icono de 22, como los de hoy
function MobilePower({ client, power, alive, onPress }: { client: GameClient; power: PowerId; alive: boolean; onPress: () => void }) {
  const refs = useRef<PwRefs>({ root: React.createRef(), stock: React.createRef(), count: React.createRef() }).current;
  usePwPainter(power, client, refs);
  useNewRing(refs.root);
  return (
    <button
      type="button"
      ref={refs.root}
      className={`hud-mobile-btn hud-mobile-btn--pw hud-mobile-btn--${power} pw-${power}`}
      disabled={!alive}
      onClick={onPress}
      data-testid={`m-${power}`}
      data-pertrecho={power}
      data-hud-block=""
      aria-label={PW_SHORT[power]}
    >
      <PwIcon kind={power} size={22} />
      <span className="hud-mobile-btn__label">{PW_SHORT[power]}</span>
      <span className="slot__stock" ref={refs.stock} aria-hidden="true" />
      <span className="slot__count" ref={refs.count} aria-hidden="true" hidden />
    </button>
  );
}

// El botón Munición (D141; AC-274 c): enseña la cargada (icono, nombre corto y andanadas) y un toque pasa a la siguiente con
// cargas. Los 3 iconos están montados y se enseña uno: cambiar de munición no pasa por React
const AMMO_ICONS: readonly PwKind[] = ['normal', 'calibrated', 'light'];

function MobileAmmo({ client, alive, onPress }: { client: GameClient; alive: boolean; onPress: () => void }) {
  const root = useRef<HTMLButtonElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const stock = useRef<HTMLSpanElement>(null);
  useNewRing(root);
  useLayoutEffect(() => {
    const viewer = new AmmoButtonViewer(); // O-333: la vista, solo si cambia la cargada o sus cargas
    let key = '';
    const paint = (now: number) => {
      const el = root.current;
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
      if (label.current) label.current.textContent = v.label;
      if (stock.current) {
        stock.current.textContent = String(v.stock);
        stock.current.hidden = v.ammo === 'normal';
      }
    };
    paint(performance.now());
    return addTicker(paint);
  }, [client]);
  return (
    <button
      type="button"
      ref={root}
      className="hud-mobile-btn hud-mobile-btn--pw hud-mobile-btn--ammo pw-normal"
      disabled={!alive}
      onClick={onPress}
      data-testid="m-ammo"
      data-hud-block=""
      aria-label="Munición: Rasa"
    >
      {AMMO_ICONS.map((kind) => (
        <span key={kind} data-ammo-icon={kind} style={{ display: kind === 'normal' ? undefined : 'none', lineHeight: 0 }}>
          <PwIcon kind={kind} size={22} />
        </span>
      ))}
      <span className="hud-mobile-btn__label" ref={label}>{PW_SHORT.normal}</span>
      <span className="slot__stock" ref={stock} aria-hidden="true" hidden />
    </button>
  );
}

// ---------- Acciones ----------

interface ActionModel {
  attackEnabled: boolean;
  attacking: boolean;
  armed: boolean;
  repairing: boolean;
  repairEnabled: boolean;
  low: boolean;
  alive: boolean;
  portEnabled: boolean;
  portTitle: string;
  portBlock: PortBlockReason | null; // data-port-block (D124)
  underFireUntil: number;
}

function useActionModel(): ActionModel | null {
  const me = useHud((s) => s.me);
  const target = useHud((s) => s.target);
  const unsaved = useHud((s) => s.saveWarning);
  if (!me) return null;
  const alive = me.state === 'alive';
  const attacking = me.action === 'firing' || me.action === 'armed';
  const port = portBlock(me, unsaved);
  return {
    portBlock: portBlockReason(me, unsaved),
    underFireUntil: me.underFireUntil,
    alive,
    attacking,
    armed: me.action === 'armed',
    attackEnabled: alive && (attacking || !!target?.attackable),
    repairing: me.action === 'repairing',
    repairEnabled: alive && (me.action === 'repairing' || me.hp < me.maxHp),
    low: isLowHp(me),
    portEnabled: !port,
    portTitle: port?.title ?? 'Puerto (P)'
  };
}

// Capa de recarga (conic-gradient) y destello de 150 ms en cada andanada, por ref
function useReloadLayer(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) {
      if (ref.current) ref.current.style.background = '';
      return;
    }
    let last = -1;
    return addTicker((now) => {
      const el = ref.current;
      if (!el) return;
      const p = Math.min(1, (now - hudSignals.lastVolleyAt) / hudSignals.reloadMs);
      const deg = Math.round((1 - p) * 360);
      if (deg !== last) {
        last = deg;
        el.style.background = deg > 0 ? `conic-gradient(rgba(6, 17, 26, 0.85) ${deg}deg, transparent 0)` : '';
      }
      el.parentElement?.classList.toggle('is-flash', now - hudSignals.lastVolleyAt < 150);
    });
  }, [ref, active]);
}

// Puerto bajo fuego (D124): la cuenta «N» sobre el icono y la llama de 12 px, al 100 %; el icono y la palabra, desactivados
// como hoy. La cuenta va por ref (D128), sin data-under-fire-seconds, que solo lleva el hueco de aviso
function PortFire({ client, until }: { client: GameClient; until: number }) {
  const countRef = useRef<HTMLSpanElement>(null);
  useFireCountdown(client, until, true, countRef, plainText);
  return (
    <>
      <span className="slot__fire"><Flame size={12} /></span>
      <span ref={countRef} className="slot__count" aria-hidden="true" data-testid="port-fire-count" />
    </>
  );
}

function ActionBar({ client, actions }: { client: GameClient; actions: HudActions }) {
  const m = useActionModel();
  const keys = useOptions((s) => s.keys); // la ranura de Detener enseña su tecla asignada (AC-208)
  const stopKey = useKeyText('stop');
  const reloadRef = useRef<HTMLSpanElement>(null);
  useReloadLayer(reloadRef, !!m?.attacking);
  if (!m) return null;
  const fire = m.portBlock === 'under-fire';
  return (
    <nav className="panel hud-actions" aria-label="Acciones" data-testid="action-bar" data-hud-block="">
      <button
        type="button"
        className={`slot ${m.attacking && !m.armed ? 'is-active' : ''} ${m.armed ? 'is-armed' : ''}`}
        disabled={!m.attackEnabled}
        onClick={actions.toggleAttack}
        title={m.attackEnabled ? 'Atacar / cancelar (Espacio)' : 'Selecciona un objetivo atacable'}
        data-testid="btn-attack"
      >
        <span className="slot__reload" ref={reloadRef} />
        <span className="slot__key">Esp</span>
        <span className="slot__icon"><Crosshair size={28} /></span>
        <span className="slot__label">Atacar</span>
      </button>
      <button
        type="button"
        className={`slot ${m.repairing ? 'is-active' : ''} ${m.low && !m.repairing ? 'is-pulse' : ''}`}
        disabled={!m.repairEnabled}
        onClick={actions.toggleRepair}
        title={m.repairEnabled ? 'Reparar (R)' : 'El casco ya está intacto'}
        data-testid="btn-repair"
      >
        <span className="slot__key">R</span>
        <span className="slot__icon">{m.low && !m.repairing ? <Alert size={28} /> : <Wrench size={28} />}</span>
        <span className="slot__label">Reparar</span>
      </button>
      <button type="button" className="slot" disabled={!m.alive} onClick={() => actions.cycleTarget(false)} title="Siguiente objetivo (Tab)" data-testid="btn-target">
        <span className="slot__key">Tab</span>
        <span className="slot__icon"><Target size={28} /></span>
        <span className="slot__label">Objetivo</span>
      </button>
      <button type="button" className="slot" disabled={!m.alive} onClick={actions.stop} title={`Detener (${stopKey})`} data-testid="btn-stop">
        <span className={`slot__key ${isArrowCode(keys.stop) ? 'slot__key--icon' : ''}`}><KeyCap code={keys.stop} /></span>
        <span className="slot__icon"><Stop size={28} /></span>
        <span className="slot__label">Detener</span>
      </button>
      {/* DT-02 (AC-66): fuera de la zona, con la BD caída (AC-132) o bajo fuego (AC-253), se ve desactivado con
          aria-disabled y no con disabled, para que el clic o el toque lleguen a togglePort y muestren el aviso con el motivo */}
      <button
        type="button"
        className={`slot ${fire ? 'is-under-fire' : ''}`}
        aria-disabled={!m.portEnabled}
        onClick={actions.togglePort}
        title={m.portTitle}
        data-testid="btn-port"
        data-port-block={m.portBlock ?? undefined}
      >
        <span className="slot__key">P</span>
        <span className="slot__icon"><Store size={28} /></span>
        <span className="slot__label">Puerto</span>
        {fire && <PortFire client={client} until={m.underFireUntil} />}
      </button>
      {/* D136: un separador de 2 px y las 4 ranuras de los pertrechos, con las teclas 1 a 4 de izquierda a derecha */}
      <span className="hud-actions__sep" aria-hidden="true" />
      {POWERS.map((p) => <PwSlot key={p} client={client} kind={p} alive={m.alive} onPress={() => actions.usePower(p)} />)}
      {AMMOS.map((a) => <PwSlot key={a} client={client} kind={a} alive={m.alive} onPress={() => actions.pressAmmo(a)} />)}
    </nav>
  );
}

function MobileButtons({ client, actions }: { client: GameClient; actions: HudActions }) {
  const m = useActionModel();
  const reloadRef = useRef<HTMLSpanElement>(null);
  useReloadLayer(reloadRef, !!m?.attacking);
  if (!m) return null;
  const fire = m.portBlock === 'under-fire';
  return (
    <>
      <button type="button" className={`hud-mobile-btn hud-mobile-btn--attack ${m.attacking ? 'is-active' : ''}`} disabled={!m.attackEnabled} onClick={actions.toggleAttack} data-testid="m-attack" data-hud-block="" aria-label="Atacar">
        <span className="slot__reload" ref={reloadRef} />
        <Crosshair size={28} />
        Atacar
      </button>
      <button type="button" className="hud-mobile-btn hud-mobile-btn--target" disabled={!m.alive} onClick={() => actions.cycleTarget(false)} data-testid="m-target" data-hud-block="" aria-label="Objetivo">
        <Target size={22} />
        Objetivo
      </button>
      <button type="button" className={`hud-mobile-btn hud-mobile-btn--repair ${m.repairing ? 'is-active' : ''} ${m.low && !m.repairing ? 'is-pulse' : ''}`} disabled={!m.repairEnabled} onClick={actions.toggleRepair} data-testid="m-repair" data-hud-block="" aria-label="Reparar">
        <Wrench size={22} />
        Reparar
      </button>
      <button
        type="button"
        className={`hud-mobile-btn hud-mobile-btn--port ${fire ? 'is-under-fire' : ''}`}
        aria-disabled={!m.portEnabled}
        onClick={actions.togglePort}
        data-testid="m-port"
        data-hud-block=""
        data-port-block={m.portBlock ?? undefined}
        aria-label="Puerto"
        title={m.portEnabled ? 'Puerto' : m.portTitle}
      >
        <Store size={22} />
        <span className="hud-mobile-btn__label">Puerto</span>
        {fire && <PortFire client={client} until={m.underFireUntil} />}
      </button>
      {POWERS.map((p) => <MobilePower key={p} client={client} power={p} alive={m.alive} onPress={() => actions.usePower(p)} />)}
      <MobileAmmo client={client} alive={m.alive} onPress={actions.cycleAmmo} />
    </>
  );
}

// ---------- Vista libre (E13, ART-DIRECTION §12.8, D89) ----------

// Centrar: solo existe en vista libre (AC-119) y entra con un fundido de 150 ms. Vuelve la cámara al barco, como C. Es un
// bloque del HUD: las placas y los indicadores de borde lo esquivan, y la pista también (AC-110). En escritorio va bajo el
// minimapa con la tecla; en táctil es un botón de 52 × 52 con la palabra debajo, como Reparar (globals.css)
function RecenterButton({ onRecenter }: { onRecenter?: () => void }) {
  const free = useHud((s) => s.freeView) && !!onRecenter;
  const centerCode = useOptions((s) => s.keys.center); // la caja de Centrar enseña su tecla asignada (AC-208)
  const centerKey = useKeyText('center');
  useLayoutEffect(() => {
    window.dispatchEvent(new Event(HUD_BLOCKS_EVENT));
  }, [free]);
  if (!free) return null;
  return (
    <button type="button" className="panel hud-recenter" onClick={onRecenter} data-testid="recenter" data-hud-block="" aria-label="Centrar" title={`Centrar (${centerKey})`}>
      <Recenter size={22} />
      <span className="hud-recenter__label">Centrar</span>
      <kbd className="hud-recenter__key"><KeyCap code={centerCode} /></kbd>
    </button>
  );
}

// ---------- Pistas de primera sesión (AC-79; textos en src/client/hints.ts) ----------

// AC-105: la pista no tapa la placa propia, la del objetivo ni los toasts, y desde la vista libre (AC-110), tampoco el
// botón Centrar ni los indicadores de borde. Tiene dos ranuras, bajo el barco y sobre él (CSS `.is-alt`), y cambia de
// ranura cuando se cruza con uno de esos elementos; si las dos se cruzan, se oculta (`.is-hidden`) mientras dure el cruce.
// Las placas y los indicadores se mueven con la cámara: se revisa por ref a ≤ 10 Hz y solo mientras hay pista. Los
// toasts y Centrar entran de golpe: además se recoloca en el mismo commit en el que aparecen (O-1, QA-4).
const overlaps = (a: DOMRect, b: DOMRect) => a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function hintObstacles(): HTMLElement[] {
  const els = Array.from(document.querySelectorAll<HTMLElement>('[data-plate][data-relation="self"], [data-testid="toasts"] > .toast, [data-testid="recenter"], [data-edge-chip]'));
  const selected = useHud.getState().selectedId;
  if (selected) els.push(...Array.from(document.querySelectorAll<HTMLElement>(`[data-plate][data-ship-id="${CSS.escape(selected)}"]`)));
  return els;
}

function placeHint(el: HTMLElement) {
  const obstacles = hintObstacles().map((o) => o.getBoundingClientRect());
  const covers = () => obstacles.some((o) => overlaps(el.getBoundingClientRect(), o));
  let hidden = false;
  if (covers()) {
    el.classList.toggle('is-alt');
    if (covers()) {
      el.classList.toggle('is-alt');
      hidden = true;
    }
  }
  el.classList.toggle('is-hidden', hidden);
}

function Hint() {
  const hint = useHud((s) => s.hint);
  // Cambia solo cuando entra o sale un toast (o una línea del feed, que en móvil es un toast) o Centrar: pocas veces por minuto
  const toastKey = useHud((s) => `${s.toasts.map((t) => `${t.id}:${t.text}`).join()}|${s.feed.map((f) => f.id).join()}|${zoneSlotOf(s.me)}|${s.saveWarning}|${s.freeView}`);
  const ref = useRef<HTMLDivElement>(null);
  const visible = hint !== null && hint < HINTS.length;

  useEffect(() => {
    if (!visible) return;
    let last = 0;
    return addTicker((now) => {
      if (now - last < 100) return;
      last = now;
      if (ref.current) placeHint(ref.current);
    });
  }, [visible]);

  // El toast nuevo ya está en el DOM (mismo commit) y aún no se ha pintado: la pista no lo pisa ni un frame
  useLayoutEffect(() => {
    if (visible && ref.current) placeHint(ref.current);
  }, [visible, toastKey]);

  if (!visible) return null;
  return (
    <div ref={ref} className="panel hud-hint" data-testid="hint" data-hint={hint}>
      <Compass16 /> <span className="hint-mouse">{HINTS[hint].mouse}</span>
      <span className="hint-touch">{HINTS[hint].touch}</span>
    </div>
  );
}

function Compass16() {
  return <Target size={16} />;
}

// ---------- Bienvenida a los pertrechos (1.4; D143, AC-261 f, PT-10) ----------
// Un panel del HUD sin modal: sale cuando no queda ninguna pista de primera sesión (usan el mismo hueco) y se cierra con ✕,
// con el primer uso de un pertrecho, al abrir el puerto o a los 20 s (hud-store). Es un bloque del HUD: las placas que tapa
// se ocultan (D39). El texto de escritorio lleva las teclas; el de táctil es más corto (pertrechos.css)
const WELCOME_KEYS: readonly [string, StockId][] = [['1', 'wind'], ['2', 'powder'], ['3', 'calibrated'], ['4', 'light']];

function PwWelcome() {
  const state = useHud((s) => s.pwWelcome);
  const hint = useHud((s) => s.hint);
  const entryShown = useHud((s) => s.entryShown); // sin la portada de la entrada delante (AC-261 f)
  useEffect(() => {
    if (state === 'waiting' && hint === null && entryShown) openPwWelcome();
  }, [state, hint, entryShown]);
  const open = state === 'open';
  useLayoutEffect(() => {
    window.dispatchEvent(new Event(HUD_BLOCKS_EVENT));
    if (!open) return;
    // O-258: los 20 s empiezan en el primer frame después de montarse el panel, que es el primero que lo pinta
    const frame = requestAnimationFrame(startPwWelcomeTimer);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  if (!open) return null;
  return (
    <aside className="pw-welcome pw-welcome--down" role="status" data-testid="pw-welcome" data-hud-block="">
      <div className="pw-welcome__title"><PwIcon kind="powder" size={16} /> Pertrechos nuevos</div>
      <div className="pw-welcome__text pw-welcome__text--wide">Te regalamos 1 carga de cada poder y 20 andanadas de cada munición especial. Hay más en el puerto.</div>
      <div className="pw-welcome__text pw-welcome__text--touch">1 carga de cada poder y 20 andanadas de cada munición, de regalo. Hay más en el puerto.</div>
      <div className="pw-welcome__keys">
        {WELCOME_KEYS.map(([key, kind]) => (
          <span key={kind} className={`pw-welcome__key pw-${kind}`}>
            <kbd>{key}</kbd>
            <span style={{ color: 'var(--pw)', lineHeight: 0 }}><PwIcon kind={kind} size={16} /></span>
          </span>
        ))}
      </div>
      <button type="button" className="pw-welcome__close" aria-label="Cerrar" onClick={dismissPwWelcome}><Close size={16} /></button>
    </aside>
  );
}

// ---------- Raíz ----------

export default function Hud({
  client,
  actions,
  islands,
  viewRect,
  onMinimapView,
  onRecenter
}: {
  client: GameClient;
  actions: HudActions;
  islands: { id: string; x: number; z: number; radius: number }[];
  viewRect?: () => ViewRect | null;
  onMinimapView?: (x: number, z: number) => void; // vista libre (E13): el minimapa centra la vista
  onRecenter?: () => void; // vista libre (E13): Centrar vuelve al seguimiento
}) {
  const dead = useHud((s) => s.me?.state !== undefined && s.me.state !== 'alive');
  const shopOpen = useHud((s) => s.shopOpen);
  const touch = useTouchButtons(); // O-333: los botones táctiles, solo donde se ven (layout.ts)
  return (
    <>
      <div className={`hud ${dead ? 'is-dead' : ''}`} data-testid="hud">
        <PlayerPanel client={client} />
        <TargetPanel actions={actions} />
        <GoldPanel />
        <OptionsButton />
        <Minimap client={client} islands={islands} viewRect={viewRect} onView={onMinimapView} />
        <Toasts client={client} />
        <Feed />
        <ActionBar client={client} actions={actions} />
        {touch && <MobileButtons client={client} actions={actions} />}
        <RecenterButton onRecenter={onRecenter} />
        <Hint />
        <PwWelcome />
      </div>
      {shopOpen && <Shop actions={actions} />}
      <OptionsPanel />
      <DeathOverlay client={client} actions={actions} />
    </>
  );
}

export type { MeHud, TargetHud };
