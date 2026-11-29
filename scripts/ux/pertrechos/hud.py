#!/usr/bin/env python3
# Marcado propuesto del HUD de la 1.4 (ART-DIRECTION «Pertrechos (1.4)», D134 a D143): lo que copian Hud.tsx, Shop.tsx y
# overlays.ts. Las clases son las de globals.css, world-overlays.css y pertrechos.css. No es código del juego.
from comun import NAMES, SHORT, badge, icon

REL_ICON = {'self': 'star', 'player': 'anchor', 'pirate': 'skull', 'merchant': 'coins'}
ORDER = ('wind', 'powder')  # el orden de las teclas 1 y 2, también en la fila de poderes de la placa


# ---------------------------------------------------------------- placa (D134, D138)
def plate_html(name, rel, rank, powers, ending, mobile, x, y, off=True, ammo=None, ammo_n=0, reload=None, center=False, shield=0):
    bw, bh, mx = (52, 4, 116) if mobile else (64, 5, 128)
    cls = 'wo-plate' + (' has-badge' if rank else '') + (' has-power' if powers else '')
    pw = ''
    for p in ORDER:
        if p in powers:
            e = (' is-ending is-off' if off else ' is-ending') if ending else ''
            pw += f'<span class="wo-pw pw-{p}{e}" data-power="{p}">{icon(p, 12)}{SHORT[p]}</span>'
    extra = ''
    if reload is not None:  # (progreso 0..1)
        extra += f'<div class="wo-reload is-visible" style="--p:{reload}"></div>'
    if ammo:
        extra += f'<div class="wo-ammo is-visible pw-{ammo}" data-testid="ammo-chip" data-ammo="{ammo}">{icon(ammo, 12)}<span>{ammo_n}</span></div>'
    data_ammo = f' data-ammo="{ammo}"' if ammo else ''
    status = f'<span class="wo-status--shield">{icon("shield", 12)}{shield}</span>' if shield else ''
    pos = f'left:{x}px;top:{y}px;transform:translateX(-50%)' if center else f'left:{x}px;top:{y}px'
    return (f'<div class="{cls}" data-plate="" data-relation="{rel}"{data_ammo} style="{pos};--bar-w:{bw}px;--bar-h:{bh}px;'
            f'--plate-max:{mx}px;--reload-size:18px;--reload-gap:6px;--reload-top:2px;--pw-indent:{0 if mobile else 15}px">'
            f'<div class="wo-plate__body">{extra}'
            f'<div class="wo-plate__row"><span class="wo-plate__icon">{icon(REL_ICON[rel], 12)}</span><span class="wo-plate__name">{name}</span></div>'
            f'<div class="wo-plate__meter"><span class="wo-plate__badge">{badge(rank, 12) if rank else ""}</span>'
            f'<div class="wo-plate__bar"><div class="wo-plate__fill" style="width:{bw}px"></div></div><span class="wo-plate__status">{status}</span></div>'
            f'<div class="wo-plate__powers">{pw}</div></div></div>')


# ---------------------------------------------------------------- panel del objetivo (§12.1; sin cambios)
def target_panel(name, rel, meta, dist, in_range, mobile, ammo_icon=None, danger=False, icons=None):
    color = {'pirate': 'var(--rel-pirate)', 'player': 'var(--rel-player)', 'merchant': 'var(--rel-merchant)'}[rel]
    rng = '<span class="in-range">· ✓ En alcance</span>' if in_range else '<span class="out-range">· ✕ Fuera de alcance</span>'
    ai = f'<span class="pw-light" style="display:inline-flex;color:var(--pw)" data-testid="range-ammo">{icon(ammo_icon, 12)}</span>' if ammo_icon else ''
    ic = icon(REL_ICON[rel], 22) if not icons else ('<span class="hud-icon-pair">' + ''.join(icon(i, z) for i, z in icons) + '</span>')
    mt = (f'<div class="hud-target__meta is-danger">{icon("alert", 12)}<span>{meta}</span></div>' if danger else f'<div class="hud-target__meta">{meta}</div>')
    return (f'<section class="panel hud-target{" is-danger" if danger else ""}" data-hud-block=""><div class="hud-target__icon" style="color:{color}">{ic}</div>'
            f'<div class="hud-target__body"><div class="hud-target__name" style="color:{color}">{name}</div>'
            f'{mt}'
            f'<div class="bar bar--sm"><div class="bar__fill" style="width:100%;background:{color}"></div></div>'
            f'<div class="hud-target__row"><span>{dist}</span>{ai}{rng}</div></div>'
            f'<button class="hud-target__close">{icon("close", 16)}</button></section>')


# ---------------------------------------------------------------- ranuras de escritorio (D136, D137)
def slot(key, ic, label, extra_cls='', attrs='', inner=''):
    return (f'<button type="button" class="slot {extra_cls}" {attrs}><span class="slot__key">{key}</span>'
            f'<span class="slot__icon">{icon(ic, 28)}</span><span class="slot__label">{label}</span>{inner}</button>')


def pw_slot(kind, key, state):
    """state: ('ready', cargas) · ('active', s, cargas) · ('ending', s, cargas) · ('cooldown', s, cargas, p) ·
    ('empty',) · ('loaded', n) · ('ready', n) para munición · ('ammo-empty',)."""
    st = state[0]
    power = kind in ('wind', 'powder')
    n = state[-1] if st in ('ready', 'active', 'ending', 'loaded') else (state[2] if st == 'cooldown' else 0)
    stock_txt = f'×{n}' if power else f'{n}'
    stock = f'<span class="slot__stock{" is-zero" if n == 0 else ""}" aria-hidden="true">{stock_txt}</span>'
    cls = f'slot--pw pw-{kind}'
    attrs = f'data-testid="btn-{kind}" data-pertrecho="{kind}" data-stock="{n}"'
    inner = stock
    title = ''
    if st in ('active', 'ending'):
        s = state[1]
        cls += ' is-power-active' + (' is-ending' if st == 'ending' else '')
        attrs += f' data-power-state="active" data-power-seconds="{s}"' + (' data-power-ending=""' if st == 'ending' else '')
        inner = f'<span class="slot__sweep" style="--p:{s / 15:.3f}"></span>' + stock + f'<span class="slot__count" aria-hidden="true">{s}</span>'
        title = f'{NAMES[kind]}: quedan {s} s'
    elif st == 'cooldown':
        s, p = state[1], state[3]
        attrs += f' aria-disabled="true" data-power-block="cooldown" data-power-seconds="{s}"'
        inner = f'<span class="slot__sweep" style="--p:{p:.3f}"></span>' + stock + f'<span class="slot__count" aria-hidden="true">{s}</span>'
        title = f'{NAMES[kind]}: {"lista" if kind == "powder" else "listo"} en {s} s'  # D146: la Pólvora fina, femenino
    elif st in ('empty', 'ammo-empty'):
        attrs += ' aria-disabled="true" data-power-block="empty"'
        title = f'Sin cargas de {SHORT[kind]}: cómpralas en el puerto' if power else f'Sin {NAMES[kind]}: cómprala en el puerto'
    elif st == 'loaded':
        cls += ' is-loaded'
        attrs += ' aria-pressed="true" data-ammo-loaded=""'
        title = f'{NAMES[kind]} cargada: {n} andanadas. Pulsa {key} para volver a la rasa'
    else:
        title = f'{NAMES[kind]} ({key})' + ('' if power else f': {n} andanadas')
    attrs += f' title="{title}"'
    return slot(key, kind, SHORT[kind], cls, attrs, inner)


def action_bar(wind=('ready', 1), powder=('ready', 1), calibrated=('ready', 20), light=('ready', 20), attacking=False, reload=None,
               style='', port_disabled=True):
    rl = f'<span class="slot__reload" style="background:conic-gradient(rgba(242,193,78,.65) {reload}turn, transparent 0)"></span>' if reload is not None else ''
    atk_cls = 'is-active' if attacking else ''
    return (f'<nav class="panel hud-actions" aria-label="Acciones" data-testid="action-bar" data-hud-block="" style="{style}">'
            + f'<button type="button" class="slot {atk_cls}">{rl}<span class="slot__key">Esp</span><span class="slot__icon">{icon("crosshair", 28)}</span><span class="slot__label">Atacar</span></button>'
            + slot('R', 'wrench', 'Reparar', '', 'disabled')
            + slot('Tab', 'target', 'Objetivo')
            + slot('S', 'stop', 'Detener')
            + slot('P', 'store', 'Puerto', '', 'aria-disabled="true" data-port-block="zone"' if port_disabled else '')
            + '<span class="hud-actions__sep" aria-hidden="true"></span>'
            + pw_slot('wind', '1', wind) + pw_slot('powder', '2', powder) + pw_slot('calibrated', '3', calibrated) + pw_slot('light', '4', light)
            + '</nav>')


# ---------------------------------------------------------------- botones táctiles (D141)
def m_pw(kind, state, label=None, ic=None):
    st = state[0]
    power = kind in ('wind', 'powder')
    n = state[-1] if st in ('ready', 'active', 'ending', 'loaded') else (state[2] if st == 'cooldown' else 0)
    cls = f'hud-mobile-btn hud-mobile-btn--pw hud-mobile-btn--{"ammo" if not power else kind} pw-{ic or kind}'
    attrs = f'data-testid="m-{"ammo" if not power else kind}" data-hud-block=""'
    stock = f'<span class="slot__stock{" is-zero" if n == 0 else ""}" aria-hidden="true">{"×" if power else ""}{n}</span>'
    if ic == 'normal':
        stock = ''
    inner = ''
    if st in ('active', 'ending'):
        cls += ' is-power-active' + (' is-ending' if st == 'ending' else '')
        attrs += f' data-power-state="active" data-power-seconds="{state[1]}"'
        inner = f'<span class="slot__count" aria-hidden="true">{state[1]}</span>'
    elif st == 'cooldown':
        attrs += f' aria-disabled="true" data-power-block="cooldown" data-power-seconds="{state[1]}"'
        inner = f'<span class="slot__count" aria-hidden="true">{state[1]}</span>'
    elif st == 'empty':
        attrs += ' aria-disabled="true" data-power-block="empty"'
    elif st == 'loaded':
        cls += ' is-loaded'
        attrs += f' data-ammo="{ic}"'
    # D141: el botón Munición se llama «Munición» (AC-274) y enseña la cargada: aria-label «Munición: Calibrada, 13»
    aria = (label or SHORT[kind]) if power else f'Munición: {label}' + (f', {n}' if ic != 'normal' else '')
    return (f'<button type="button" class="{cls}" {attrs} aria-label="{aria}">{icon(ic or kind, 22)}'
            f'<span class="hud-mobile-btn__label">{label or SHORT[kind]}</span>{stock}{inner}</button>')


def mobile_buttons(wind=('ready', 1), powder=('ready', 1), ammo=('normal', 0)):
    a_kind, a_n = ammo
    if a_kind == 'normal':
        am = m_pw('ammo', ('ready', 0), 'Rasa', 'normal')
    elif a_n == 0:
        am = m_pw('ammo', ('empty',), SHORT[a_kind], a_kind)
    else:
        am = m_pw('ammo', ('loaded', a_n), SHORT[a_kind], a_kind)
    return m_pw('wind', wind) + m_pw('powder', powder) + am


# ---------------------------------------------------------------- avisos
def toast_ammo_out(kind):
    return (f'<div class="toast toast--warn toast--ammo pw-{kind}" data-testid="ammo-out">{icon(kind, 16)}'
            f'<span class="toast__text">Se acabó la {NAMES[kind]}: vuelve la bala rasa</span></div>')


def toast_reject(text, kind):
    return f'<div class="toast toast--warn toast--ammo pw-{kind}">{icon(kind, 16)}<span class="toast__text">{text}</span></div>'


def welcome(mobile=False, land=False):
    cls = 'pw-welcome pw-welcome--down'  # D143: la flecha siempre abajo, hacia los botones
    if mobile:
        body = '1 carga de cada poder y 20 andanadas de cada munición, de regalo. Hay más en el puerto.'
        keys = ''
    else:
        body = 'Te regalamos 1 carga de cada poder y 20 andanadas de cada munición especial. Hay más en el puerto.'
        keys = ('<div class="pw-welcome__keys">'
                + ''.join(f'<span class="pw-welcome__key pw-{k}"><kbd>{n}</kbd><span style="color:var(--pw);line-height:0">{icon(k, 16)}</span></span>'
                          for n, k in (('1', 'wind'), ('2', 'powder'), ('3', 'calibrated'), ('4', 'light')))
                + '</div>')
    return (f'<aside class="{cls}" role="status" data-testid="pw-welcome" data-hud-block=""><div class="pw-welcome__title">{icon("powder", 16)} Pertrechos nuevos</div>'
            f'<div>{body}</div>{keys}<button class="pw-welcome__close" aria-label="Cerrar">{icon("close", 16)}</button></aside>')
