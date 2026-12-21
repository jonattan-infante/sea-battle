#!/usr/bin/env python3
# Lámina D152: la portada con el mapa y los barcos de la 1.5, antes y después, en 1440×900, 390×844 y 844×390 (ART-DIRECTION §16.1; AC-305).
#   UX_FONTS=.next-e2e/static/media python3 -I scripts/ux/portada-fondo/lamina.py <capturas antes> <capturas después> \
#     <PNG de qa:hero (qa-artifacts/render)> <dir de salida>
# Las capturas son las de capturas.mjs, tal cual, y no van a git: su sha256 sale en medidas.json, con el contraste de cada texto
# sobre el fondo con velo, el humo de la banda de la Fragata y las líneas de la rejilla de 100 m.
import hashlib
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

BEFORE, AFTER, HERO, OUT = (Path(p) for p in sys.argv[1:5])
FONTS = Path(os.environ['UX_FONTS'])
GOLD, TXT, DIM, BG, RED = (242, 193, 78), (245, 241, 230), (169, 184, 194), (6, 17, 26), (255, 122, 122)
INK = {'logo': GOLD, 'lema': TXT}


def find_font(name):
    for f in sorted(FONTS.glob('*.woff2')):
        t = ImageFont.truetype(str(f), 40)
        # Cada peso viene en 2 archivos, latin y latin-ext: vale el que tiene la «m» (más ancha que el hueco de «sin glifo»)
        if t.getname()[0] == name and t.getlength('m') > 1.2 * t.getlength('\u4e00'):
            return str(f)
    raise FileNotFoundError(name)


F = {500: find_font('Barlow Medium'), 600: find_font('Barlow SemiBold')}


def rgb(p):
    return np.asarray(Image.open(p).convert('RGB'), float)


def lum(c):
    c = np.asarray(c, float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4) @ [0.2126, 0.7152, 0.0722]


def lstar(c):
    y = lum(c)
    return np.where(y > 0.008856, 116 * np.cbrt(y) - 16, 903.3 * y)


def contrast(d):
    """Contraste WCAG de cada texto con cada píxel del fondo (con velo) dentro de sus cajas de línea: mínimo, percentil 5 (lo que
    da el 95 % de los píxeles: AC-305 c pide 4,5 en el lema y 3 en el logo) y mediana."""
    boxes = json.loads((d / 'cajas.json').read_text())
    out = {}
    for key, texts in boxes.items():
        img = rgb(d / f'{key}-sin-texto.png')
        s = img.shape[1] / int(key.split('x')[0])
        out[key] = {}
        for name, rects in texts.items():
            if name not in INK:
                continue
            px = np.concatenate([img[int(y * s):int((y + h) * s), int(x * s):int((x + w) * s)].reshape(-1, 3) for x, y, w, h in rects])
            a, b = lum(INK[name]), lum(px)
            c = (np.maximum(a, b) + 0.05) / (np.minimum(a, b) + 0.05)
            out[key][name] = [round(float(v), 2) for v in (c.min(), np.percentile(c, 5), np.median(c))]
    return out


def sign_in(d):
    """El logo del inicio de sesión, que lleva el fondo de la portada, donde queda con la tarjeta de Clerk (§16.3: centrada y a
    24 px de él). Aquí Clerk no carga, así que los altos son los medidos en D56. Mínimo, percentil 5 y mediana."""
    out = {}
    for size, s, vh, px, x0, x1, cards in (('1440x900', 1, 900, 48, 640, 800, (434, 521)), ('390x844', 2, 844, 36, 135, 255, (428, 536))):
        img = rgb(d / f'{size}-sin-texto.png')
        for name, h in zip(('acceso', 'registro'), cards):
            y = (vh - h) / 2 - 24 - px
            a, b = lum(GOLD), lum(img[int(y * s):int((y + px) * s), x0 * s:x1 * s].reshape(-1, 3))
            c = (np.maximum(a, b) + 0.05) / (np.minimum(a, b) + 0.05)
            out[f'{name}-{size}'] = [round(float(v), 2) for v in (c.min(), np.percentile(c, 5), np.median(c))]
    return out


def smoke(name):
    """El humo junto a cada boca de la banda de la Fragata: los píxeles que cambian con los efectos (|dL*| de 5 o más) a 1,5 m o
    menos de la boca. Por boca: el diámetro del círculo de igual área (px CSS), el de su parte con L* de 70 o más y su L* máxima."""
    on, off = lstar(rgb(HERO / f'{name}.png')), lstar(rgb(HERO / f'{name}-sin-vfx.png'))
    j = json.loads((HERO / f'{name}.json').read_text())
    s = on.shape[1] / j['viewport']['width']
    m = np.abs(on - off) >= 5
    yy, xx = np.mgrid[0:on.shape[0], 0:on.shape[1]]
    out = []
    for x, y in j['muzzles']:
        near = np.hypot(xx - x * s, yy - y * s) <= 1.5 * j['ppm'] * s
        d, d70 = (round(2 * float((near & k).sum() / np.pi) ** 0.5 / s, 1) for k in (m, m & (on >= 70)))
        out.append([d, d70, round(float(on[near & m].max()), 1)])
    return {'t_s': round(j['at'], 3), 'diametro_diametro_L70_y_L_max_por_boca': out}


def grid(img, focus, ppm_px, sin_t):
    """Salto de L* de cada línea vertical y horizontal: en los múltiplos de 100 m (la rejilla) y en ±50 m (las líneas falsas)."""
    L = lstar(img)
    h, w = L.shape
    res = {}
    for kind, off in (('cada_100_m', 0), ('falsas_a_50_m', 50)):
        found = []
        for axis, f, scale, n in (('x', focus[0], ppm_px, w), ('z', focus[1], ppm_px * sin_t, h)):
            for m in range(-450, 451, 50):
                if (m % 100) != off:
                    continue
                p = n / 2 + (m - f) * scale
                if not 6 < p < n - 6:
                    continue
                i = int(p)
                line = L if axis == 'z' else L.T
                jump = np.median(line[i - 1:i + 2], axis=1).max() - np.median(np.concatenate([line[i - 5:i - 2], line[i + 3:i + 6]]))
                found.append([axis, m, round(float(jump), 2)])
        res[kind] = found
    return res


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


hero, mob = rgb(HERO / 'landing-hero.png'), rgb(HERO / 'landing-hero-mobile.png')
SIN = float(np.sin(np.radians(40)))  # la cámara de presentación
P0, P1 = (json.loads((HERO / f'{n}.json').read_text())['ppm'] for n in ('landing-hero', 'landing-hero-mobile'))  # px CSS por metro
fd = (-220 - (0.88 - 0.5) * 1920 / P0, -280 - (0.125 - 0.5) * 1080 / (P0 * SIN))
fm = (-220 - (0.62 - 0.5) * 414 / P1, -280 - (0.115 - 0.5) * 896 / (P1 * SIN))
M = {
    'contraste_min_p5_mediana': {'antes': contrast(BEFORE), 'despues': contrast(AFTER)},
    'contraste_logo_sesion': {'antes': sign_in(BEFORE), 'despues': sign_in(AFTER)},
    'humo_banda_fragata': {'escritorio': smoke('landing-hero'), 'movil': smoke('landing-hero-mobile')},
    'rejilla_salto_L': {'escritorio': grid(hero, fd, P0, SIN), 'movil': grid(mob, fm, 2 * P1, SIN)},
    'sha256': {f'{n}/{p.name}': sha(p) for n, d in (('antes', BEFORE), ('despues', AFTER)) for p in sorted(d.glob('*.png'))},
}
kb = {n: round((Path(__file__).resolve().parents[3] / 'public' / n).stat().st_size / 1024, 1) for n in ('landing-hero.webp', 'landing-hero-mobile.webp')}
M['peso_KB'] = kb

PAD, GAP = 40, 40
MW, MH = 585, 1266  # móvil a 1,5 px por px CSS
W = 2 * PAD + 2 * 1440 + GAP
y1 = 190
y2 = y1 + 900 + 110
y3 = y2 + MH + 100
LH = 665  # 844×390 a 1440 px de ancho
H = y3 + LH + PAD
im = Image.new('RGB', (W, H), BG)
d = ImageDraw.Draw(im)


def text(x, y, s, px=24, w=500, fill=TXT):
    d.text((x, y), s, font=ImageFont.truetype(F[w], px), fill=fill)


def c5(v):
    return f'{v[1]:.1f}'.replace('.', ',')


text(PAD, 34, 'D152 · La portada con el mapa y los barcos de la 1.5', 40, 600)
text(PAD, 92, 'Capturas de la portada real (la de prod, con solo «Zarpar»), con su velo. La misma idea de D14: una andanada con humo entre una Fragata y un pirata, y una isla en una esquina.', 24, 500, DIM)
for i, (name, dd, col) in enumerate((('ANTES', BEFORE, RED), ('DESPUÉS', AFTER, GOLD))):
    x = PAD + i * (1440 + GAP)
    text(x, y1 - 42, name, 26, 600, col)
    text(x + 130, y1 - 42, '1440×900', 26)
    im.paste(Image.open(dd / '1440x900.png').convert('RGB'), (x, y1))
    d.rectangle((x - 1, y1 - 1, x + 1440, y1 + 900), outline=(74, 90, 100))
    xm = PAD + i * (MW + GAP)
    text(xm, y2 - 42, name, 26, 600, col)
    text(xm + 130, y2 - 42, '390×844', 26)
    im.paste(Image.open(dd / '390x844.png').convert('RGB').resize((MW, MH), Image.LANCZOS), (xm, y2))
    d.rectangle((xm - 1, y2 - 1, xm + MW, y2 + MH), outline=(74, 90, 100))
    text(x, y3 - 42, name, 26, 600, col)
    text(x + 130, y3 - 42, '844×390, la imagen de escritorio recortada', 26)
    im.paste(Image.open(dd / '844x390.png').convert('RGB').resize((1440, LH), Image.LANCZOS), (x, y3))
    d.rectangle((x - 1, y3 - 1, x + 1440, y3 + LH), outline=(74, 90, 100))

ct = M['contraste_min_p5_mediana']
x = PAD + 2 * (MW + GAP) + 30
y = y2 - 8
rows = [
    ('Qué cambia', None),
    ('Islas', 'el volcán del mapa del juego (I3), con su modelo: selva, playa y el cráter con lava'),
    ('Barcos', 'la Fragata española contra el Capitán pirata; en móvil, contra la Cañonera, porque el Capitán no llega ahí'),
    ('Humo', 'toda la banda de la Fragata echa humo; el pirata, al 22 % de vida, humea y arde'),
    ('Qué se conserva', None),
    ('Cámara', '40° y 10,25 px por metro (3,90 en móvil), como en D14'),
    ('Textos', 'mismo sitio y mismo tamaño'),
    ('Contraste que da el 95 % del fondo de cada texto (AC-305)', None),
]
for k, v in rows:
    if v is None:
        y += 22
        text(x, y, k, 30, 600, GOLD)
        y += 46
        continue
    text(x, y, k, 24, 600)
    words, line = v.split(' '), ''
    f = ImageFont.truetype(F[500], 24)
    for w in words + [None]:
        if w is None or f.getlength(f'{line} {w}') > W - PAD - x - 130:
            text(x + 130, y, line, 24, 500, DIM)
            y += 34
            line = w or ''
        else:
            line = f'{line} {w}'.strip()
    y += 6
cols = [x, x + 420, x + 620, x + 820]
for cx, h, col in zip(cols[1:], ('Pide', 'Antes', 'Después'), (DIM, RED, GOLD)):
    text(cx, y, h, 24, 600, col)
y += 38
for key in ('1440x900', '390x844', '844x390'):
    for name, need in (('logo', '3'), ('lema', '4,5')):
        text(cols[0], y, f"{name.capitalize()}, {key.replace('x', '×')}")
        text(cols[1], y, need, 24, 500, DIM)
        text(cols[2], y, c5(ct['antes'][key][name]), 24, 500, DIM)
        text(cols[3], y, c5(ct['despues'][key][name]))
        y += 36
y += 22
text(x, y, 'Peso', 30, 600, GOLD)
y += 46
text(x, y, f"Escritorio, 1920×1080: {str(kb['landing-hero.webp']).replace('.', ',')} KB (tope: 220). Móvil, 828×1792: {str(kb['landing-hero-mobile.webp']).replace('.', ',')} KB (tope: 120)", 24, 500, DIM)
y += 60
text(x, y, 'En contra', 30, 600, RED)
y += 46
for s in ('El velo oscurece al pirata: está más abajo que la Fragata, como en D14.',
          'En 844×390 el lema cruza la parte baja del costado de la Fragata, y la lava queda fuera de cuadro.',
          'El terreno de las islas lleva unas juntas finas cada 6 m. También se ven en el juego.',
          'El cráter tiene un hueco sobre la lava por el que se ve agua. En escritorio queda fuera de cuadro; en móvil mide unos 12 × 2 px.'):
    text(x, y, f'· {s}', 24, 500, DIM)
    y += 36
assert y < y2 + MH, (y, y2 + MH)
OUT.mkdir(parents=True, exist_ok=True)
im.save(OUT / 'D152-portada-1-5.png', optimize=True)
M['lamina'] = {'png': 'D152-portada-1-5.png', 'size': [W, H], 'sha256': sha(OUT / 'D152-portada-1-5.png')}
(Path(__file__).parent / 'medidas.json').write_text(json.dumps(M, ensure_ascii=False, indent=1) + '\n')
print(json.dumps({k: v for k, v in M.items() if k != 'sha256'}, ensure_ascii=False))
