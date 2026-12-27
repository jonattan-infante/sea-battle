'use client';
// Pantalla de niveles e insignias (AC-190; GDD §14; ART-DIRECTION §12.11, D78). Un panel del puerto como la tienda, con lo
// propio en una tarjeta oscura y los 20 niveles en 5 grupos. No envía nada: lee la XP que el cliente ya tiene
// (PlayerView.xp) y solo hay un commit cuando cambia. La abren y la cierran N, Esc y el panel del jugador (GameApp.tsx)
import React, { useCallback, useLayoutEffect, useRef } from 'react';
import { PORT_FIRE_TOAST_KEY, xpFill, xpNumbers, xpProgress } from '../../client/hud-logic';
import { useHud } from '../../client/hud-store';
import { LevelCell, levelGroups, LEVELS_TITLE, levelTitle, nextLevelText, nextRankText, xpText } from '../../client/levels-logic';
import { RankBadge, RankBadgeLarge } from './badges';
import { Check, Close, Flame, Sailboat } from './icons';
import { useHudLayout } from './layout';

const OWN_BADGE = { desktop: 64, portrait: 48, landscape: 56 } as const;
const SCRIM_GUARD_MS = 300; // O-360: el 2.º toque de un doble toque en lo que la abre cae ya en el velo, y no la cierra

function Cell({ cell }: { cell: LevelCell }) {
  return (
    <li className={`levels__cell is-${cell.state}`} aria-current={cell.state === 'current' || undefined} data-testid={`level-${cell.level}`} data-state={cell.state}>
      <span className="levels__level">
        Nivel {cell.level}
        {cell.state === 'past' && <span className="levels__check" role="img" aria-label="Superado"><Check size={16} /></span>}
      </span>
      <span className="levels__need">{cell.xp}</span>
      {cell.status && <span className="levels__status">{cell.status}</span>}
      {cell.unlock && <span className="levels__unlock"><Sailboat size={14} />{cell.unlock}</span>}
    </li>
  );
}

// El motivo por el que P no abre el puerto (O-361; §12.11, D155), en la caja del aviso del Astillero. Sin key: otra P cambia
// el texto en el mismo elemento
function PortNotice() {
  const notice = useHud((s) => s.levelsNotice);
  if (!notice) return null;
  const { kind, text, fire } = notice;
  return (
    <div className={`toast toast--${kind} ${fire ? 'is-fire' : ''} shop__notice levels__notice`} role="status" data-testid="levels-notice" data-toast-key={fire && PORT_FIRE_TOAST_KEY}>
      {fire && <Flame size={16} />}
      <span className="toast__text">{text}</span>
    </div>
  );
}

export default function Levels() {
  const xp = useHud((s) => s.player?.xp ?? 0);
  const setLevelsOpen = useHud((s) => s.setLevelsOpen);
  const layout = useHudLayout();
  const list = useRef<HTMLDivElement>(null);
  const currentGroup = useRef<HTMLElement>(null);
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    openedAt.current = performance.now();
  }, []);

  // Al abrirla (y al girar el móvil), el grupo del nivel actual arriba, antes del primer pintado; donde cabe entera no se
  // mueve. Una subida de nivel con ella abierta no desplaza la lista (§12.11)
  useLayoutEffect(() => {
    if (list.current && currentGroup.current) list.current.scrollTop = currentGroup.current.offsetTop;
  }, [layout]);

  // El fundido de los bordes, solo donde hay algo más: por ref, sin commits de React al desplazar
  const fade = useCallback(() => {
    const el = list.current;
    if (!el) return;
    el.classList.toggle('has-above', el.scrollTop > 0);
    el.classList.toggle('has-below', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);
  useLayoutEffect(() => {
    fade();
    window.addEventListener('resize', fade);
    return () => window.removeEventListener('resize', fade);
  }, [fade, xp, layout]);

  const progress = xpProgress(xp);
  return (
    // Un clic o un toque fuera solo la cierra: el velo lo recibe entero, así que no navega ni selecciona (AC-190 a). Recién
    // abierta, ni eso (O-360). Cuenta cuándo fue el toque (timeStamp), no cuándo lo atiende un hilo ocupado
    <div className="modal-scrim modal-scrim--blur modal-scrim--sheet" onClick={(e) => e.target === e.currentTarget && e.timeStamp - openedAt.current >= SCRIM_GUARD_MS && setLevelsOpen(false)} data-testid="levels">
      <div className="shop levels" role="dialog" aria-modal="true" aria-labelledby="levels-title" data-testid="levels-panel">
        <header className="shop__head levels__head">
          <h2 id="levels-title" className="shop__title font-pirate">{LEVELS_TITLE}</h2>
          <button type="button" className="shop__close levels__close" onClick={() => setLevelsOpen(false)} aria-label="Cerrar (Esc)" data-testid="levels-close"><Close size={22} /></button>
        </header>
        <div className="levels__body">
          <section className="levels__own" data-testid="levels-own">
            <span className="levels__own-badge" data-testid="levels-own-badge"><RankBadgeLarge rank={progress.rank} size={OWN_BADGE[layout]} /></span>
            <div className="levels__own-name">
              <strong data-testid="levels-title-own">{levelTitle(xp)}</strong>
              <span data-testid="levels-xp">{xpText(xp)}</span>
            </div>
            <div className="levels__own-bar">
              <div
                className="levels__track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={progress.span ?? 1}
                aria-valuenow={progress.span === null ? 1 : progress.into}
                aria-label={xpNumbers(progress)}
                data-testid="levels-track"
              >
                {/* key: como en la barra del HUD, la del nivel nuevo empieza ahí y no retrocede animada (§12.9) */}
                <div key={progress.level} className="levels__fill" style={{ width: `${(xpFill(progress) * 100).toFixed(2)}%` }} />
              </div>
              <span data-testid="levels-numbers">{xpNumbers(progress)}</span>
            </div>
            <div className="levels__own-next">
              <p data-testid="levels-next-level">{nextLevelText(xp)}</p>
              <p data-testid="levels-next-rank">{nextRankText(xp)}</p>
            </div>
          </section>
          <div className="levels__list" ref={list} onScroll={fade} data-testid="levels-list">
            {levelGroups(xp).map((g) => (
              <section key={g.rank} className="levels__group" ref={g.rank === progress.rank ? currentGroup : undefined} aria-labelledby={`levels-group-${g.rank}`} data-testid={`levels-group-${g.rank}`}>
                <header className="levels__rank">
                  <span className="levels__slab"><RankBadge rank={g.rank} size={layout === 'desktop' ? 32 : 24} /></span>
                  <h3 id={`levels-group-${g.rank}`}>
                    <strong>{g.label}</strong>
                    <span>{g.range}</span>
                  </h3>
                </header>
                <ol className="levels__cells">
                  {g.cells.map((c) => <Cell key={c.level} cell={c} />)}
                </ol>
              </section>
            ))}
          </div>
        </div>
        <PortNotice />
      </div>
    </div>
  );
}
