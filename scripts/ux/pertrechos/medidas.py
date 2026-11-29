#!/usr/bin/env python3
# Medidas de los pertrechos (ART-DIRECTION «Pertrechos (1.4)», «Medidas»): contraste WCAG 2.x, daltonismo (Machado 2009,
# severidad 1,0) y ΔE76 con scripts/ux/pal.py; parecido de los iconos a 12 px (correlación normalizada, la de AD-29 y AD-40)
# con cairosvg; y anchos de los textos con la Barlow del juego (Pillow). Escribe medidas.json junto a este guion.
#   python3 -I scripts/ux/pertrechos/medidas.py   (entorno: comun.py)
import io
import itertools
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import comun as C
import pal as P

try:
    import cairosvg
except ImportError:  # el venv de arte lo trae (cairosvg 2.9.1)
    cairosvg = None

KS = ('normal', 'protan', 'deutan', 'tritan')
OUT = {}

# 1. Colores de los pertrechos entre sí y frente a los que ya hay en el mundo y en el HUD
new = dict(C.PW)
old = {'propio #FFD166': '#FFD166', 'jugador #F5F1E6': '#F5F1E6', 'pirata #FF7A7A': '#FF7A7A', 'mercante #6CC3F5': '#6CC3F5',
       'ok #3DDC97': '#3DDC97', 'protección #BDEBFF': '#BDEBFF', 'XP #B79CFF': '#B79CFF', 'fuego #FF9E2C': '#FF9E2C'}
OUT['dE76_entre_pertrechos'] = {f'{a}–{b}': [round(P.dE(new[a], new[b], k), 1) for k in KS] for a, b in itertools.combinations(new, 2)}
OUT['dE76_minimo_frente_a_existentes'] = {a: sorted(((o, round(min(P.dE(new[a], h, k) for k in KS), 1)) for o, h in old.items()), key=lambda t: t[1])[:3]
                                         for a in new}
plate = {bg: P.over((6, 17, 26), 0.85, bg) for bg in ('#1A5F86', '#E6CF9A', '#EAF6FA')}
panel = {bg: P.over((11, 26, 36), 0.85, bg) for bg in ('#1A5F86', '#E6CF9A', '#EAF6FA')}
OUT['contraste_sobre_placa_oceano_arena_espuma'] = {a: [round(P.cr(h, plate[b]), 1) for b in plate] for a, h in new.items()}
OUT['contraste_sobre_panel_oceano_arena_espuma'] = {a: [round(P.cr(h, panel[b]), 1) for b in panel] for a, h in new.items()}
OUT['L_star'] = {a: round(P.L(h), 1) for a, h in new.items()}
OUT['halo_sobre_oceano_L'] = {'oceano': round(P.L('#1A5F86'), 1), 'wind_al_75': round(float(P.lab(P.over(C.hx(new['wind']), 0.75, '#1A5F86'))[0]), 1),
                              'powder_al_75': round(float(P.lab(P.over(C.hx(new['powder']), 0.75, '#1A5F86'))[0]), 1)}
# fondo de la ranura activa: el 18 % del color sobre el panel sobre el océano; la cuenta (#F5F1E6) y la de los últimos 3 s (#FF7A7A)
for k in ('wind', 'powder'):
    base = P.over((11, 26, 36), 0.85, '#1A5F86')
    bg = np.array(C.hx(new[k])) / 255 * 0.18 + base * 0.82
    OUT.setdefault('cuenta_sobre_ranura_activa', {})[k] = {'texto': round(P.cr('#F5F1E6', bg), 1), 'ultimos_3_s': round(P.cr('#FF7A7A', bg), 1)}
OUT['pastilla_de_cargas'] = {'texto #F5F1E6 sobre #07121B': round(P.cr('#F5F1E6', '#07121B'), 1), 'cero #FF7A7A sobre #07121B': round(P.cr('#FF7A7A', '#07121B'), 1)}
# en la tienda: el icono va sobre su medallón #0B1A24 (sobre el papel, el turquesa daría 1,4:1)
OUT['icono_tienda_sobre_medallon'] = {a: round(P.cr(h, '#0B1A24'), 1) for a, h in new.items()}
OUT['icono_tienda_si_fuera_sobre_papel'] = {a: round(P.cr(h, '#FBF4E2'), 1) for a, h in new.items()}


# 2. Parecido de los iconos a 12 px
def raster(name, px=12, ss=4):
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{px * ss}" height="{px * ss}" viewBox="0 0 24 24" fill="none" stroke="black" '
           f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{C.PATHS[name]}</svg>')
    png = cairosvg.svg2png(bytestring=svg.encode())
    im = Image.open(io.BytesIO(png)).convert('RGBA')
    a = np.asarray(im.getchannel('A').resize((px, px), Image.LANCZOS), dtype=np.float64) / 255
    return a


def ncc(a, b):
    a, b = a - a.mean(), b - b.mean()
    return float((a * b).sum() / np.sqrt((a * a).sum() * (b * b).sum()))


if cairosvg:
    mine = ['wind', 'powder', 'calibrated', 'light', 'normal']
    theirs = ['shield', 'alert', 'wrench', 'anchor', 'skull', 'coins', 'star', 'crosshair', 'target', 'stop', 'store', 'bomb', 'sailboat', 'settings']
    R = {n: raster(n) for n in mine + theirs}
    OUT['ncc_12px_entre_nuevos'] = {f'{a}–{b}': round(ncc(R[a], R[b]), 2) for a, b in itertools.combinations(mine, 2)}
    OUT['ncc_12px_maximo_frente_a_los_de_hoy'] = {a: max(((b, round(ncc(R[a], R[b]), 2)) for b in theirs), key=lambda t: t[1]) for a in mine}

# 3. Anchos de texto (Pillow con la Barlow del juego; px CSS)
F = lambda f, px: ImageFont.truetype(str(C.FONTS / f), px)
txt = {
    ('Barlow-Medium.ttf', 14): ['Se acabó la Bala calibrada: vuelve la bala rasa', 'Se acabó la Bala ligera: vuelve la bala rasa',
                                'Sin cargas de Viento: cómpralas en el puerto', 'Sin cargas de Pólvora: cómpralas en el puerto', 'Sin Bala calibrada: cómprala en el puerto',
                                'Viento a favor: listo en 27 s', 'Pólvora fina ya está activa'],
    ('Barlow-Medium.ttf', 11): ['Viento', 'Pólvora', 'Calibrada', 'Ligera'],
    ('Barlow-Medium.ttf', 10): ['Viento', 'Pólvora', 'Calibrada', 'Ligera', 'Rasa'],
    ('BarlowSemiCondensed-SemiBold.ttf', 11): ['Viento', 'Pólvora'],
    ('Barlow-Medium.ttf', 13): ['Velocidad 12 → 15 m/s', 'Daño por bala 48 → 60', 'Precisión 80 % → 95 %', 'Alcance 80 → 95 m · daño 48 → 38',
                                'Dura 15 s · otra vez a los 45 s', '1 carga por andanada, acierte o no'],
}
OUT['anchos_px'] = {f'{f} {px}': {t: round(F(f, px).getlength(t), 1) for t in ts} for (f, px), ts in txt.items()}
row3 = 12 + 2 + F('BarlowSemiCondensed-SemiBold.ttf', 11).getlength('Viento') + 6 + 12 + 2 + F('BarlowSemiCondensed-SemiBold.ttf', 11).getlength('Pólvora')
OUT['fila_de_poderes_con_los_2_px'] = {'escritorio_con_sangria_15': round(row3 + 15, 1), 'hueco_escritorio': 114, 'movil_sin_sangria': round(row3, 1), 'hueco_movil': 102}

(HERE / 'medidas.json').write_text(json.dumps(OUT, ensure_ascii=False, indent=1))
print(json.dumps(OUT, ensure_ascii=False, indent=1))
