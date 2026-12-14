# Dibujo de una placa del mundo (ART-DIRECTION §11.1, §11.5 y D134) con Pillow, a la escala del dispositivo (DPR), copiando
# src/styles/world-overlays.css: cuerpo border-box con borde de 1 px transparente, relleno 2 × 6, fila de 16 px (icono de 12,
# hueco 3, nombre 600 12/16 en Barlow Semi Condensed), medidor de 12 px a 1 px, barra 64 × 5 (móvil 52 × 4) con borde de 1 px.
# Los iconos son los trazos de Lucide de src/client/overlays.ts (ICONS), rasterizados con cairosvg.
import io
import os
from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw, ImageFont

FONTS = Path(os.environ.get('UX_FONTS', ''))
ICONS = {
    'anchor': '<circle cx="12" cy="5" r="3"/><line x1="12" y1="22" x2="12" y2="8"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/>',
    'skull': '<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>',
    'coins': '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
    'bomb': '<circle cx="11" cy="13" r="9"/><path d="M14.35 4.65 16.3 2.7a2.41 2.41 0 0 1 3.4 0l1.6 1.6a2.4 2.4 0 0 1 0 3.4l-1.95 1.95"/><path d="m22 2-1.5 1.5"/>',
    'star': '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    'wind': '<path d="M3 7h8a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h14a3 3 0 1 1-3 3"/><path d="M3 17h7"/>',
    'powder': '<path d="M6 8.5h9c.9 1.3 1.3 2.7 1.3 4.25S15.9 15.7 15 17H6c-.9-1.3-1.3-2.7-1.3-4.25S5.1 9.8 6 8.5Z"/><path d="M4.8 12.75h11.4"/><path d="M19.5 2.5v5M17 5h5"/>',
}
REL = {'merchant': '#6cc3f5', 'pirate': '#ff7a7a', 'player': '#f5f1e6', 'self': '#ffd166'}
BAR = {'merchant': '#6cc3f5', 'pirate': '#ff7a7a', 'player': '#f5f1e6', 'self': '#3ddc97'}
PW = {'wind': ('#3fe0d0', 'Viento'), 'powder': ('#ff8a3d', 'Pólvora')}


def font(name, px):
    for ext in ('.ttf', '.woff2'):
        p = FONTS / f'{name}{ext}'
        if p.exists():
            return ImageFont.truetype(str(p), max(1, int(round(px))))
    raise FileNotFoundError(f'{name} en {FONTS}')


def icon(name, px, color):
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{px}" height="{px}" viewBox="0 0 24 24" fill="none" stroke="{color}" '
           f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{ICONS[name]}</svg>')
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=px, output_height=px))).convert('RGBA')


def hexrgb(h, a=255):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (a,)


# Insignia de Grumete (§11.5, D93; scripts/ux/calibracion/insignias-v-1-1.json): parche de bronce, campo oscuro y 1 galón
BADGE = ('<polygon points="1.8,0 10.2,0 12,1.8 12,10.2 10.2,12 1.8,12 0,10.2 0,1.8" fill="#B4703A"/>'
         '<polygon points="2.386,1 9.614,1 11,2.386 11,9.614 9.614,11 2.386,11 1,9.614 1,2.386" fill="#07121B"/>'
         '<polygon points="2.4,6.8 6,4 9.6,6.8 9.6,8.8 6,6 2.4,8.8" fill="#B4703A"/>')


def badge_img(px):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{px}" height="{px}" viewBox="0 0 12 12">{BADGE}</svg>'
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=px, output_height=px))).convert('RGBA')


def plate(name, relation, icons, s=1, mobile=False, hp=1.0, power=None, max_w=None, badge=False):
    """Imagen RGBA de la placa a escala s (px del dispositivo por px CSS). Devuelve (imagen, ancho CSS, alto CSS)."""
    bar_w, bar_h = (52, 4) if mobile else (64, 5)
    max_w = max_w or ((116 if mobile else 128) + (14 if len(icons) > 1 else 0))
    f = font('BarlowSemiCondensed-SemiBold', 12 * s)
    icons_w = 12 * len(icons) + 2 * (len(icons) - 1)
    text_w = f.getlength(name) / s
    row = icons_w + 3 + text_w
    lead = 15 if badge else 0             # la insignia de 12 px y 3 px antes de la barra (§11.5)
    meter = lead + bar_w + 2
    pw_row = 0
    if power:
        fp = font('BarlowSemiCondensed-SemiBold', 11 * s)
        pw_row = (0 if mobile else 15) + 12 + 2 + fp.getlength(PW[power][1]) / s
    w = min(max_w, max(bar_w + 12 + lead, max(row, meter, pw_row) + 14))
    h = 35 + (14 if power else 0)
    W, H = int(round(w * s)), int(round(h * s))
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=4 * s, fill=(6, 17, 26, int(round(0.85 * 255))))
    x = 7 * s
    for i, n in enumerate(icons):
        im.alpha_composite(icon(n, 12 * s, REL[relation]), (int(x + i * 14 * s), int(5 * s)))
    d.text((x + (icons_w + 3) * s, 11 * s), name, font=f, fill=hexrgb(REL[relation]), anchor='lm')
    by = 20 * s + (12 - (bar_h + 2)) / 2 * s
    if badge:
        im.alpha_composite(badge_img(12 * s), (int(x), int(20 * s)))
    bx = x + lead * s
    d.rectangle([bx, by, bx + (bar_w + 2) * s - 1, by + (bar_h + 2) * s - 1], fill=(11, 26, 36, 255), outline=(0, 0, 0, 153), width=s)
    fill = round(bar_w * hp)
    if fill:
        d.rectangle([bx + s, by + s, bx + s + fill * s - 1, by + s + bar_h * s - 1], fill=hexrgb(BAR[relation]))
    if power:
        col, word = PW[power]
        px = x + (0 if mobile else 15) * s
        py = 33 * s
        im.alpha_composite(icon(power, 12 * s, col), (int(px), int(py)))
        d.text((px + 14 * s, py + 6 * s), word, font=font('BarlowSemiCondensed-SemiBold', 11 * s), fill=hexrgb(col), anchor='lm')
    return im, w, h
