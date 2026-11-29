#!/usr/bin/env python3
# Láminas E y F de la 1.4: la pestaña Pertrechos del Astillero (D142; AC-262) y la bienvenida sin modal (D143; AC-261 f),
# en 1440×900, 390×844 y 844×390. Fondo: las capturas de «la marca de peligro» de qa:capture (lamina_cd.base).
#   python3 -I scripts/ux/pertrechos/lamina_ef.py [dir]   (entorno: comun.py)
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import comun as C
import lamina_cd as CD
from hud import action_bar, mobile_buttons, plate_html, welcome

# El ejemplo de AC-262: la Fragata con Cañones N3 y Velas N3 (GDD §7b): precisión 80 %, alcance 80 m, daño 48, 12 m/s; 250 de oro
GOLD = 250
CARDS = [
    ('wind', 'Viento a favor', 'Velocidad <b>12 → 15 m/s</b>', 'Dura <b>15 s</b> · otra vez a los <b>45 s</b>', 100, '1 carga', (1, 5), 'cargas'),
    ('powder', 'Pólvora fina', 'Daño por bala <b>48 → 60</b>', 'Dura <b>15 s</b> · otra vez a los <b>45 s</b>', 100, '1 carga', (5, 5), 'cargas'),
    ('calibrated', 'Bala calibrada', 'Precisión <b>80 % → 95 %</b>', '<b>1 carga por andanada</b>, acierte o no', 300, '20 andanadas', (13, 100), 'andanadas'),
    ('light', 'Bala ligera', 'Alcance <b>80 → 95 m</b> · daño <b>48 → 38</b>', '<b>1 carga por andanada</b>, acierte o no', 300, '20 andanadas', (20, 100), 'andanadas'),
]


def card(kind, title, effect, use, price, lot, stock, unit):
    have, top = stock
    lot_n = 1 if kind in ('wind', 'powder') else 20
    full = have + lot_n > top
    missing = max(0, price - GOLD)
    if full:
        foot = f'<span class="stamp" data-testid="pw-full-{kind}">Lleno</span>'
    else:
        why = f'<span class="card__why">Te faltan {missing}</span>' if missing else ''
        dis = ' disabled' if missing else ''
        foot = (f'{why}<span class="card__price">{C.icon("coins", 16)} {price}</span><span class="pw-lot">· {lot}</span>'
                f'<button type="button" class="btn btn--primary"{dis} data-testid="buy-{kind}">Comprar</button>')
    return (f'<article class="card pw-{kind}" data-testid="pw-card-{kind}"><div class="card__icon card__icon--pw">{C.icon(kind, 36)}</div>'
            f'<div class="card__body"><div class="card__title"><span>{title}</span><span class="pw-stock" data-testid="pw-stock-{kind}">{have} / {top} <small>{unit}</small></span></div>'
            f'<div class="card__stats">{effect}</div><div class="card__stats">{use}</div><div class="card__foot">{foot}</div></div></article>')


def shop_html(sheet=False):
    grid1 = ''.join(card(*c) for c in CARDS[:2])
    grid2 = ''.join(card(*c) for c in CARDS[2:])
    return (f'<div class="modal-scrim modal-scrim--blur{" modal-scrim--sheet" if sheet else ""}"><div class="shop" role="dialog" aria-labelledby="shop-title">'
            f'<header class="shop__head"><h2 id="shop-title" class="shop__title font-pirate">Astillero del Puerto</h2>'
            f'<span class="shop__gold">{C.icon("coins", 16)} {GOLD}</span><button type="button" class="shop__close">{C.icon("close", 24)}</button></header>'
            f'<div class="shop__tabs" role="tablist"><button class="shop__tab">Barcos</button><button class="shop__tab">Familia</button>'
            f'<button class="shop__tab is-active" data-testid="tab-pertrechos">Pertrechos</button></div>'
            f'<div class="shop__body"><div class="pw-intro"><span><b>Opcionales:</b> el juego se juega igual sin ellos. Se gastan al usarlos y valen en todos tus barcos.</span>'
            f'<span style="flex:none">Cifras de tu <b>Fragata</b></span></div>'
            f'<div class="pw-section">Poderes <small>· se activan con 1 y 2</small></div><div class="shop__grid">{grid1}</div>'
            f'<div class="pw-section">Munición especial <small>· se carga con 3 y 4; la bala rasa es infinita</small></div><div class="shop__grid">{grid2}</div>'
            f'</div></div></div>')


def bg_of(kind):
    sc = {'d': CD.DK, 'm': CD.MB, 'l': CD.LD}[kind]
    im = CD.base(kind, sc, set())
    p = C.TMP / f'ef-bg-{kind}.png'
    im.save(p)
    return p


def shop_screen(kind):
    w, h = {'d': (1440, 900), 'm': (390, 844), 'l': (844, 390)}[kind]
    bg = bg_of(kind)
    scope = {'d': '', 'm': 'm', 'l': 'l'}[kind]
    # El render escala con zoom en <html>, y ahí 100vw y 100dvh valen el tamaño de la ventana sin escalar: se fijan a mano
    # los valores que globals.css da en el teléfono (82dvh = 692 en 390 × 844; 100vw − 32 = 812 y 100dvh − 32 = 358 en 844 × 390)
    fix = {'d': '', 'm': '<style>.m .shop { height: 692px; }</style>', 'l': '<style>.l .shop { max-width: 812px; max-height: 358px; }</style>'}[kind]
    body = (fix + f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:{w}px;height:{h}px">'
            f'<div class="{scope}" style="position:absolute;inset:0">{shop_html(kind == "m")}</div>')
    return C.render(body, w, h, 1 if kind == 'd' else 2, f'e-{kind}')


def welcome_screen(kind):
    w, h = {'d': (1440, 900), 'm': (390, 844), 'l': (844, 390)}[kind]
    bg = bg_of(kind)
    cx, cy = CD.REMOVE[kind]['plate_c']
    plate = plate_html({'d': 'Invitado 3U4I', 'm': 'Invitado OCRO', 'l': 'Invitado SRP9'}[kind], 'self', 1, set(), False, kind != 'd', cx, cy, center=True, shield=1)
    if kind == 'd':
        hud = action_bar().replace('class="slot slot--pw', 'class="slot is-new slot--pw') + welcome()
        body = f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:{w}px;height:{h}px">' + plate + CD.target_panel(
            'Cañonera pirata', 'pirate', 'Demasiado fuerte para tu barco', '55 m', True, False, danger=True, icons=CD.CANNON) + hud
        return C.render(body, w, h, 1, 'f-d')
    scope = 'm' if kind == 'm' else 'l'
    btns = mobile_buttons().replace('class="hud-mobile-btn hud-mobile-btn--pw', 'class="hud-mobile-btn is-new hud-mobile-btn--pw')
    body = (f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:{w}px;height:{h}px">' + plate
            + f'<div class="{scope}">' + CD.target_panel('Cañonera pirata', 'pirate', 'Demasiado fuerte para tu barco', '55 m', True, True, danger=True, icons=CD.CANNON_M)
            + btns + welcome(mobile=True) + '</div>')
    return C.render(body, w, h, 2, f'f-{kind}')


def sheet(title, sub, shots, notes, name):
    """Las 3 pantallas en una hoja: 1440×900 a 1:1 y las 2 de móvil a DPR 2 (px reales del teléfono)."""
    d, m, l = shots
    W_ = 1440 + 780 + 72
    b = (f'<div class="abs" style="left:0;top:0;width:{W_}px;height:84px;background:#0B1A24"></div>'
         f'<div class="abs" style="left:24px;top:14px;font-size:28px;font-weight:700;color:#F5F1E6">{title}</div>'
         f'<div class="abs" style="left:24px;top:52px;font-size:13px;color:#A9B8C2">{sub}</div>')
    ps = []
    for i, im in enumerate((d, m, l)):
        p = C.TMP / f'{name}-{i}.png'
        im.save(p)
        ps.append(p)
    b += '<div class="abs" style="left:24px;top:100px;font-size:15px;font-weight:700;color:#FFD166">1440×900</div>'
    b += f'<img class="abs" src="{ps[0].as_uri()}" style="left:24px;top:124px;border-radius:6px">'
    b += f'<div class="abs" style="left:1488px;top:100px;font-size:15px;font-weight:700;color:#FFD166">390×844 (DPR 2)</div>'
    b += f'<img class="abs" src="{ps[1].as_uri()}" style="left:1488px;top:124px;border-radius:6px">'
    b += f'<div class="abs" style="left:24px;top:1048px;width:1420px;font-size:16px;line-height:1.5;color:#F5F1E6">{notes}</div>'
    b += '<div class="abs" style="left:24px;top:1828px;font-size:15px;font-weight:700;color:#FFD166">844×390 (DPR 2)</div>'
    b += f'<img class="abs" src="{ps[2].as_uri()}" style="left:24px;top:1852px;border-radius:6px">'
    return C.render(b, W_, 1852 + 780 + 24, 1, name, '#06111A')


if __name__ == '__main__':
    only = sys.argv[2] if len(sys.argv) > 2 else 'ef'
    if 'e' in only:
        e = [shop_screen(k) for k in ('d', 'm', 'l')]
        C.save(sheet('Lámina E · Astillero, pestaña Pertrechos (1.4) · D142',
                 'ART-DIRECTION «Pertrechos (1.4)» · BACKLOG E21, AC-262 · GDD §7b punto 8 · panel de 880 × 672 (D85) · Fragata con Cañones N3 y Velas N3, 250 de oro · fuente: scripts/ux/pertrechos/lamina_ef.py',
                 e, '<b>Qué dice cada tarjeta</b>: el efecto con las cifras del barco activo (las calcula el cliente con las constantes), la duración y el enfriamiento o el gasto, el precio y el lote antes de pulsar, '
                 'las cargas sobre el tope («13 / 100») y uno de 3 pies: «Comprar», «Te faltan N» con el botón desactivado o el sello «Lleno» (un poder con 5; una munición con más de 80, porque el lote de 20 pasaría de 100). '
                 'La línea de arriba dice que son opcionales. Comprar no cierra la tienda: suben las cargas y la tarjeta late en oro 300 ms (§14). '
                 'Bajo fuego, la tienda entera se cierra con el motivo de D125 (AC-253); con la BD caída, también (AC-132).',
                 'e-sheet'), 'D142-tienda-pertrechos.png')
    if 'f' in only:
        f = [welcome_screen(k) for k in ('d', 'm', 'l')]
        C.save(sheet('Lámina F · Bienvenida a los pertrechos, sin modal (1.4) · D143',
                 'ART-DIRECTION «Pertrechos (1.4)» · BACKLOG E21, AC-261 (f) · GDD §7b punto 9 · fuente: scripts/ux/pertrechos/lamina_ef.py',
                 f, '<b>La bienvenida</b> es un panel del HUD con borde de oro y una flecha hacia las ranuras nuevas, que llevan un anillo de oro que late 3 veces. No para el juego ni tapa el centro: '
                 'se cierra con ✕, al usar un pertrecho, al abrir el puerto o a los 20 s. Sale una vez por entrada con la fila anterior a la 1.4 (y en cada sesión del invitado), '
                 '<b>después de la última pista de primera sesión</b> si las hay, porque ocupa su hueco (§12.1 a §12.3).',
                 'f-sheet'), 'D143-bienvenida-pertrechos.png')
    print('ok')
