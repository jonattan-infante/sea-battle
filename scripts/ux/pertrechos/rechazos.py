#!/usr/bin/env python3
# D146 de la 1.4: los textos finales de los rechazos de los pertrechos (ART-DIRECTION, «Pertrechos (1.4)», D146). Mide cada
# texto con Firefox y la Barlow del juego (14 px / 500, el `.toast` de globals.css) y compone la lámina G: los avisos en sus
# cajas reales de 1440×900 (360 px), 390×844 (358) y 844×390 (300), y la línea de la tienda (`.shop__notice`, sin salto de
# línea) en 1440 y en 390. Las medidas van a rechazos.json; la lámina, a docs/game/art/D146-pertrechos-rechazos.png.
#   python3 -I scripts/ux/pertrechos/rechazos.py [dir]   (entorno: el de comun.py; UX_CAPS no hace falta)
import json
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import comun as C
from hud import toast_reject

HERE = Path(__file__).resolve().parent

# ---------------------------------------------------------------- los textos de D146 (el espejo de src/game; los topes, GDD §7b)
POWER_STOCK_MAX, AMMO_STOCK_MAX = 5, 100
NAMES, SHORT = C.NAMES, C.SHORT
FEM = {'wind': False, 'powder': True}  # el Viento a favor; la Pólvora fina


def power_active(p):
    return f'{NAMES[p]} ya está {"activa" if FEM[p] else "activo"}'


def cooldown_prefix(p):
    return f'{NAMES[p]}: {"lista" if FEM[p] else "listo"} en '


def power_cooldown(p, s):
    return f'{cooldown_prefix(p)}{s} s'


def no_charges(i):
    return f'Sin cargas de {SHORT[i]}: cómpralas en el puerto' if i in FEM else f'Sin {NAMES[i]}: cómprala en el puerto'


def stock_full(i):
    return f'Lleno: tope de {POWER_STOCK_MAX} cargas de {SHORT[i]}' if i in FEM else f'Lleno: tope de {AMMO_STOCK_MAX} andanadas de {NAMES[i]}'


NOT_AFLOAT = 'Tu barco no está a flote'
NO_SPECIAL_AMMO = 'Sin munición especial: cómprala en el puerto'
AMMO_OUT = 'Se acabó la Bala calibrada: vuelve la bala rasa'  # D139, sin cambios: la referencia de 275 px

# (clave, pertrecho del icono o None, texto, dónde sale)
ROWS = [('NOT_AFLOAT', None, NOT_AFLOAT, 'aviso')]
for p in ('wind', 'powder'):
    ROWS.append(('powerActive', p, power_active(p), 'aviso'))
for p in ('wind', 'powder'):
    ROWS.append(('powerCooldown', p, power_cooldown(p, 27), 'aviso'))
    ROWS.append(('powerCooldown', p, power_cooldown(p, 30), 'aviso'))  # el máximo que se ve: 45 − 15 del activo
for i in ('wind', 'powder', 'calibrated', 'light'):
    ROWS.append(('noCharges', i, no_charges(i), 'aviso'))
ROWS.append(('NO_SPECIAL_AMMO', 'normal', NO_SPECIAL_AMMO, 'aviso'))
ROWS.append(('ammoOut (D139)', 'calibrated', AMMO_OUT, 'aviso'))
SHOP = [('stockFull', i, stock_full(i), 'tienda') for i in ('wind', 'powder', 'calibrated', 'light')]

# Cajas de texto (px CSS): la caja del aviso − 4 de borde − 2 × 12 de relleno − 16 del icono − 8 de hueco; la de la tienda,
# sin icono. Sus anchos, de globals.css: .hud-toasts 360 / 358 / 300; .shop__notice 360 y, en 390, 390 − 2 × 16
TOAST_BOX = {'1440×900': 360, '390×844': 358, '844×390': 300}
SHOP_BOX = {'1440×900': 360, '390×844': 358, '844×390': 360}
toast_text = lambda box, icon=True: box - 4 - 24 - (24 if icon else 0)


# ---------------------------------------------------------------- medida: avance del texto con un marcador rojo de 1 px detrás
def measure(texts, scale=4):
    row = 24
    body = ''.join(f'<div class="abs" style="left:8px;top:{8 + k * row}px;white-space:nowrap;font:500 14px/20px Barlow;color:#000">'
                   f'<span>{t}</span><i style="display:inline-block;width:1px;height:14px;background:#f00;vertical-align:middle"></i></div>'
                   for k, t in enumerate(texts))
    im = C.render(body, 640, 16 + row * len(texts), scale, 'medida', bg='#fff')
    px = im.load()
    out = []
    for k in range(len(texts)):
        y0, y1 = (8 + k * row) * scale, (8 + (k + 1) * row) * scale
        xs = [x for y in range(y0, y1) for x in range(im.width) if (lambda c: c[0] > 200 and c[1] < 60 and c[2] < 60)(px[x, y])]
        out.append(round((min(xs) / scale) - 8, 1))
    return out


# ---------------------------------------------------------------- líneas: el texto en una caja del ancho real, con fondo amarillo
# (y `text-wrap: balance`, como .toast--ammo .toast__text de D146); el alto del amarillo / 21 px (14 × 1,5) son las líneas
def lines(pairs, scale=2):
    row = 72
    body = ''.join(f'<div class="abs" style="left:8px;top:{8 + k * row}px;width:{w}px;background:#ff0;font:500 14px/21px Barlow;'
                   f'color:#000;text-wrap:balance">{t}</div>' for k, (t, w) in enumerate(pairs))
    im = C.render(body, 400, 16 + row * len(pairs), scale, 'lineas', bg='#fff')
    px = im.load()
    out = []
    for k in range(len(pairs)):
        y0 = (8 + k * row) * scale
        h = sum(1 for y in range(y0, y0 + row * scale) if (lambda c: c[0] > 200 and c[1] > 200 and c[2] < 60)(px[8 * scale + 1, y]))
        out.append(round(h / scale / 21))
    return out


all_texts = [r[2] for r in ROWS] + [r[2] for r in SHOP]
widths = dict(zip(all_texts, measure(all_texts)))
pairs = [(t, toast_text(b, k is not None)) for _, k, t, _ in ROWS for b in TOAST_BOX.values()]
counted = dict(zip(pairs, lines(pairs)))

rows_json = []
for key, kind, text, where in ROWS + SHOP:
    w = widths[text]
    if where == 'aviso':
        icon = kind is not None
        fit = {vp: counted[(text, toast_text(b, icon))] for vp, b in TOAST_BOX.items()}
        rows_json.append({'clave': key, 'pertrecho': kind, 'texto': text, 'ancho': w, 'cajas': {vp: toast_text(b, icon) for vp, b in TOAST_BOX.items()}, 'lineas': fit})
    else:
        fit = {vp: w <= toast_text(b, False) for vp, b in SHOP_BOX.items()}
        rows_json.append({'clave': key, 'pertrecho': kind, 'texto': text, 'ancho': w, 'cajas': {vp: toast_text(b, False) for vp, b in SHOP_BOX.items()}, 'cabe': fit})
(HERE / 'rechazos.json').write_text(json.dumps({'fuente': 'Barlow Medium 14 px, Firefox headless, avance hasta un marcador de 1 px', 'filas': rows_json}, ensure_ascii=False, indent=1) + '\n')

# ---------------------------------------------------------------- lámina G
W, S = 1560, 2
OCEAN = '#1E5F86'  # un azul del océano de AD-03, liso: la lámina enseña los avisos, no la escena
tag = lambda x, y, txt, size=13, color='#A9B8C2', w=1500, weight=500: (
    f'<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;font:{weight} {size}px/1.35 Barlow;color:{color}">{txt}</div>')


def toast_html(kind, text):
    if kind is None:
        return f'<div class="toast toast--danger"><span class="toast__text">{text}</span></div>'
    return toast_reject(text, kind)


def column(x, y, vp, box):
    h = tag(x, y, f'<b style="color:#F5F1E6">{vp}</b> · aviso de {box} px (texto {toast_text(box)} con icono)', 14, '#F5F1E6', box + 160, 600)
    h += f'<div class="abs hud-toasts" style="left:{x}px;top:{y + 30}px;transform:none;width:{box}px;position:absolute">'
    h += ''.join(toast_html(k, t) for _, k, t, _ in ROWS) + '</div>'
    return h


body = f'<div class="abs" style="left:0;top:0;width:{W}px;height:1240px;background:{OCEAN}"></div>'
body += tag(24, 18, 'D146 · Rechazos de los pertrechos: el texto final en su aviso', 24, '#F5F1E6', 1500, 700)
body += tag(24, 54, 'Aviso de tipo aviso con el icono del pertrecho en su color (D139). Medidas en Barlow 14/500 con Firefox (rechazos.json). '
            'Los segundos, con 27 y con 30 (lo más que se ve: 45 s de enfriamiento − 15 del activo). «Tu barco no está a flote» es el aviso de error de siempre, sin icono. '
            '1 línea en 1440 y en 390; en 844×390, hasta 2, igualadas con <code>text-wrap: balance</code> (el corte cae junto a los dos puntos).', 13, '#D6E2EA', 1500)
xs = [24, 24 + 360 + 160, 24 + 360 + 160 + 358 + 160]
for (vp, box), x in zip(TOAST_BOX.items(), xs):
    body += column(x, 104, vp, box)

# la tienda: la línea de aviso sobre el papel, sin salto de línea (.shop__notice)
ys = 860
body += f'<div class="abs" style="left:0;top:{ys - 16}px;width:{W}px;height:{1240 - ys + 16}px;background:#0B1A24"></div>'
body += tag(24, ys, '<b style="color:#F5F1E6">Astillero, pestaña Pertrechos</b> · la línea de aviso de la tienda (<code>.shop__notice</code>, sin salto de línea: lo que no cabe se corta). '
            'Solo con la compra en carrera: con el tope, la tarjeta ya enseña el sello «Lleno» sin botón (D142).', 13, '#D6E2EA', 1500)
for (vp, box), x in zip([('1440×900', 360), ('390×844', 358)], [24, 24 + 360 + 160]):
    body += tag(x, ys + 44, f'<b style="color:#F5F1E6">{vp}</b> · línea de {box} px (texto {toast_text(box, False)})', 14, '#F5F1E6', box + 160, 600)
    body += f'<div class="abs" style="left:{x}px;top:{ys + 74}px;width:{box}px;padding:10px 0;background:#f2e6c8;border-radius:8px;height:{4 * 44 + 12}px"></div>'
    for k, (_, kind, text, _) in enumerate(SHOP):
        body += (f'<div class="abs toast toast--danger" style="left:{x}px;top:{ys + 84 + k * 44}px;width:{box}px;color:#F5F1E6;'
                 f'white-space:nowrap;overflow:hidden">{text}</div>')
# leyenda de medidas
lx = 24 + 360 + 160 + 358 + 160
leg = '<b style="color:#F5F1E6">Anchos medidos (px CSS)</b><br>'
for r in rows_json:
    if 'lineas' in r:
        two = [vp for vp, n in r['lineas'].items() if n == 2]
        leg += f'{r["ancho"]:.0f} · {r["texto"]}' + (f' <span style="color:#FFD166">(2 líneas en {", ".join(two)})</span>' if two else '') + '<br>'
leg += '<br>'
for r in rows_json:
    if 'cabe' in r:
        leg += f'{r["ancho"]:.0f} · {r["texto"]} ' + ('<span style="color:#3DDC97">cabe en las 3</span>' if all(r['cabe'].values()) else '<span style="color:#FF7A7A">no cabe</span>') + '<br>'
body += tag(lx, ys + 44, leg, 12, '#D6E2EA', W - lx - 24)

im = C.render(body, W, 1240, S, 'rechazos', bg=OCEAN)
p = C.save(im, 'D146-pertrechos-rechazos.png')
print(p, im.size)
for r in rows_json:
    print(json.dumps(r, ensure_ascii=False))
