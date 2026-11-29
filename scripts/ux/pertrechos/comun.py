#!/usr/bin/env python3
# Común a las láminas de los pertrechos de la 1.4 (ART-DIRECTION, «Pertrechos (1.4)», D130 a D146; VFX-SPEC §17; BACKLOG
# E21, láminas A a F). No es código del juego: modela en 2D, sobre capturas reales del juego, lo que la spec pide al motor
# (el tinte de las velas, el halo, las ráfagas, las brasas y las andanadas), y compone el HUD con el CSS real del juego
# (src/app/globals.css y src/styles/world-overlays.css) más las reglas nuevas de NEW_CSS, que son las que copia la spec, con
# Firefox headless.
#
# Entorno (lo leen los guiones lamina_*.py):
#   UX_FONTS  dir con Barlow-{Medium,SemiBold,Bold}.ttf, BarlowSemiCondensed-{SemiBold,Bold}.ttf y PirataOne-Regular.ttf
#             (las del juego, next/font/google; OFL, github.com/google/fonts/tree/main/ofl)
#   UX_CAPS   dir con desktop-mezcla.{png,json} y mobile-mezcla.{png,json}: la escena «la mezcla con las familias» de
#             `npm run qa:capture` (e2e/capture.spec.ts), con sus sha256 en ART-DIRECTION, «Pertrechos (1.4)», «Láminas»
# Necesita Firefox, numpy y Pillow. Uso: python3 -I scripts/ux/pertrechos/lamina_<x>.py [dir de salida]
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[3]
ART = ROOT / 'docs/game/art'
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1] else ART
FONTS = Path(os.environ.get('UX_FONTS', ''))
CAPS = Path(os.environ.get('UX_CAPS', ''))
S55, C55 = math.sin(math.radians(55)), math.cos(math.radians(55))

# ---------------------------------------------------------------- paleta (D145)
PW = {
    'wind': '#3FE0D0',        # Viento a favor: velas, halo, ráfagas, icono y ranura activa
    'powder': '#FF8A3D',      # Pólvora fina: halo, brasas, bala roja, icono y ranura activa
    'calibrated': '#E6F6FF',  # Bala calibrada: trazadora, icono y ranura cargada
    'light': '#F07FE0',       # Bala ligera: estela, icono y ranura cargada (D145: no el lila #C79BFF, que es el de la XP)
}
UI = {'panel': (11, 26, 36), 'plate': (6, 17, 26), 'text': '#F5F1E6', 'dim': '#A9B8C2', 'gold': '#F2C14E',
      'goldhi': '#FFD166', 'danger': '#FF7A7A', 'ok': '#3DDC97', 'ink': '#07121B'}
SAIL_TINT_K = 0.70     # D130: mezcla del tinte en las velas, con la luminancia conservada
BLINK_LOW = 0.25       # D133: fase apagada del parpadeo de 2 Hz de los últimos 3 s


def hx(h: str):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def lin(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def enc(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)


YW = np.array([0.2126, 0.7152, 0.0722])
XYZ = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
WHITE = np.array([0.95047, 1.0, 1.08883])


def lab_img(rgb01):
    """sRGB (H, W, 3) en 0..1 → CIELAB D65 (H, W, 3)."""
    l = lin(rgb01)
    X = l @ XYZ.T / WHITE
    f = np.where(X > (6 / 29) ** 3, np.cbrt(X), X / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def arr(im: Image.Image):
    return np.asarray(im.convert('RGB'), dtype=np.float64) / 255.0


def img(a) -> Image.Image:
    return Image.fromarray(np.clip(np.round(a * 255), 0, 255).astype(np.uint8), 'RGB')


def gray(im: Image.Image) -> Image.Image:
    """Escala de grises por L* (la de AC-72 y AC-277: lo que queda sin el tono)."""
    L = lab_img(arr(im))[..., 0]
    y = np.where(L > 8, ((L + 16) / 116) ** 3, L / 903.3)
    v = enc(y)
    return img(np.repeat(v[..., None], 3, -1))


# ---------------------------------------------------------------- capturas y proyección (ASSET-SPEC §2.3; ART §6)
DIMS = {  # L, B (ASSET-SPEC §8.4)
    'sloop': (16, 4.4), 'brig': (24, 6.2), 'frigate': (34, 8.6), 'schooner': (22, 5.6), 'line': (42, 11.2),
    'pirate': (20, 5.0), 'merchant': (22, 7.6),
}


def cls_of(eid: str) -> str:
    for k in ('pirate', 'merchant', 'brig', 'schooner', 'frigate', 'line', 'sloop'):
        if k in eid:
            return k
    raise KeyError(eid)


class Scene:
    """Una captura de qa:capture con su JSON: px del dispositivo = px CSS × dpr."""

    def __init__(self, name: str, ppm: float):
        self.im = Image.open(CAPS / f'{name}.png').convert('RGB')
        self.meta = json.loads((CAPS / f'{name}.json').read_text())
        self.dpr = self.meta['viewport']['dpr']
        self.ppm = ppm  # px CSS por metro con 1,0× y Cañones N1 (6,20 escritorio, 2,82 móvil; ART §0)
        self.el = {e['id']: e for e in self.meta['elements']}

    def ship(self, eid: str):
        e = self.el[eid]
        L, B = DIMS[cls_of(eid)]
        psi = math.radians(e['headingDeg'])
        ez = abs(L / 2 * math.cos(psi)) + abs(B / 2 * math.sin(psi))
        # «anchor» del JSON de qa:capture es la proyección del origen del barco (centro de la flotación, ASSET-SPEC §2.2);
        # la placa empieza (e_z + 1,5) m más abajo (ART §11.1): en el Bergantín a 90°, 554 + 23 = 577, la «y» de su placa
        cx, cy = e['anchor']
        return {'id': eid, 'cls': cls_of(eid), 'L': L, 'B': B, 'psi': psi, 'cx': cx, 'cy': cy, 'e': e, 'ez': ez}

    def to_screen(self, s, lx, lz, y=0.0):
        """Punto local del barco (lx = babor, lz = proa, y = altura) → px del dispositivo."""
        c, sn = math.cos(s['psi']), math.sin(s['psi'])
        wx, wz = lx * c + lz * sn, -lx * sn + lz * c
        return ((s['cx'] + wx * self.ppm) * self.dpr, (s['cy'] + (wz * S55 - y * C55) * self.ppm) * self.dpr)


def local_grid(scene: Scene, s, box):
    """Coordenadas locales (lx, lz) en el plano del agua de cada px de box (px del dispositivo)."""
    x0, y0, x1, y1 = box
    xs = (np.arange(x0, x1) + 0.5) / scene.dpr
    ys = (np.arange(y0, y1) + 0.5) / scene.dpr
    X, Y = np.meshgrid(xs, ys)
    dx = (X - s['cx']) / scene.ppm
    dz = (Y - s['cy']) / (scene.ppm * S55)
    c, sn = math.cos(s['psi']), math.sin(s['psi'])
    return dx * c - dz * sn, dx * sn + dz * c


# ---------------------------------------------------------------- máscaras sobre la captura
def water_mask(a):
    """Agua o espuma: azulado (a* < 1,5 y b* < −3). El casco británico #1E3557 tiene a* +3 y no entra."""
    lab = lab_img(a)
    return ((lab[..., 1] < 1.5) & (lab[..., 2] < -3)).astype(np.float64)


def sail_mask(a, exclude=()):
    """Lona del jugador en la captura: clara (L* > 52), poco croma (C* < 16) y cálida o neutra (b* > −1). Es la versión 2D
    del criterio del shader (D130: fuera del casco, luminancia ≥ 0,30 y saturación lineal ≤ 0,25). exclude: polígonos (px
    del dispositivo) con piezas claras del casco que el shader excluye por _rim_mask (la franja blanca británica)."""
    lab = lab_img(a)
    C = np.hypot(lab[..., 1], lab[..., 2])
    m = ((lab[..., 0] > 52) & (C < 16) & (lab[..., 2] > -1)).astype(np.float64)
    if exclude:
        h, w = m.shape
        ex = Image.new('L', (w, h), 0)
        d = ImageDraw.Draw(ex)
        for poly in exclude:
            d.polygon(poly, fill=255)
        m *= 1 - np.asarray(ex, dtype=np.float64) / 255
    return m


def tint_sails(a, mask, color: str, k: float):
    """D130: mezcla en lineal hacia Y · t̂, con t̂ = el color normalizado a luminancia 1. Conserva la luminancia (AD-10)."""
    l = lin(a)
    t = lin(np.array(hx(color)) / 255.0)
    that = t / (YW @ t)
    Y = l @ YW
    target = Y[..., None] * that[None, None, :]
    out = l + (target - l) * (k * mask)[..., None]
    return enc(out)


def over(a, color, alpha):
    """Composición normal en sRGB (como la mezcla del motor sin tone mapping, ART §5)."""
    c = np.array(hx(color)) / 255.0 if isinstance(color, str) else np.asarray(color)
    al = alpha[..., None]
    return a * (1 - al) + c * al


def add(a, color, alpha):
    c = np.array(hx(color)) / 255.0 if isinstance(color, str) else np.asarray(color)
    return np.clip(a + c * alpha[..., None], 0, 1)


def fill_box(im: Image.Image, box, pad: int = 3):
    """Borra un bloque viejo (placa o barra) con el color medio de su contorno: lo nuevo se compone encima al 85 %, así
    que solo se ve el 15 % de este relleno (ART §11.1, --ui-plate)."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    a = np.asarray(im, dtype=np.float64)
    ring = np.concatenate([a[max(0, y0 - pad):y0, x0:x1].reshape(-1, 3), a[y1:y1 + pad, x0:x1].reshape(-1, 3),
                           a[y0:y1, max(0, x0 - pad):x0].reshape(-1, 3), a[y0:y1, x1:x1 + pad].reshape(-1, 3)])
    med = np.median(ring, 0) if len(ring) else np.array([26, 95, 134])
    a = a.copy()
    a[y0:y1, x0:x1] = med
    return Image.fromarray(a.astype(np.uint8), 'RGB')


# ---------------------------------------------------------------- efectos en el mundo (VFX-SPEC §17)
def halo_alpha(lx, lz, L, B, margin: float, alpha: float, ppm: float, inner: float = 0.22):
    """Halo de un poder (D131): anillo gaussiano en el agua cuyo pico abraza el casco a `margin` m (semiejes L/2 + margin y
    B/2 + margin), con medio ancho de 1,6 m (mínimo 4 px de pantalla), y un velo interior de inner × alpha (0 en el halo de
    fuera cuando van los 2)."""
    a_p, b_p = L / 2 + margin, B / 2 + margin
    rho = np.sqrt((lz / a_p) ** 2 + (lx / b_p) ** 2)
    hw = max(1.6, 4.0 / ppm) / b_p
    ring = np.exp(-((rho - 1) / hw) ** 2 * 1.4)
    inner = inner * (1 - np.clip((rho - 0.85) / 0.15, 0, 1))
    return alpha * np.maximum(ring, inner * (rho < 1))


def soft_segment(layer: Image.Image, p0, p1, width: float, value: int):
    d = ImageDraw.Draw(layer)
    d.line([p0, p1], fill=value, width=max(1, int(round(width))))
    return layer


def font(path: str, px: float):
    return ImageFont.truetype(str(FONTS / path), int(round(px)))


# ---------------------------------------------------------------- iconos (24 × 24, trazo 2, currentColor; ART §13; D144)
ICON_HEAD = '<svg width="{s}" height="{s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">'
PATHS = {
    # D144: dibujos propios. Viento: 3 ráfagas con su rizo, de distinto largo
    'wind': '<path d="M3 7h8a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h14a3 3 0 1 1-3 3"/><path d="M3 17h7"/>',
    # Pólvora: un barril de pólvora con su aro y una chispa en cruz arriba a la derecha
    'powder': '<path d="M6 8.5h9c.9 1.3 1.3 2.7 1.3 4.25S15.9 15.7 15 17H6c-.9-1.3-1.3-2.7-1.3-4.25S5.1 9.8 6 8.5Z"/><path d="M4.8 12.75h11.4"/><path d="M19.5 2.5v5M17 5h5"/>',
    # Bala calibrada: la bala entre las 2 mordazas de un calibre
    'calibrated': '<circle cx="12" cy="12" r="4.5"/><path d="M4 4.5v15M20 4.5v15"/>',
    # Bala ligera: una bala pequeña que vuela con 3 trazos de estela
    'light': '<circle cx="16.5" cy="7.5" r="3.5"/><path d="M13.6 10.4 4 20M11 7.5 6.5 12M16.5 13 12 17.5"/>',
    # Bala rasa: la bala maciza, con un brillo
    'normal': '<circle cx="12" cy="12" r="7"/><path d="M8.6 10.2a3.6 3.6 0 0 1 2.6-2.4"/>',
    # Los de hoy (icons.tsx), para componer el HUD
    'crosshair': '<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    'wrench': '<path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-1.5 1.5a6 6 0 0 1-6.6 1.3L7 21.6a2 2 0 0 1-2.8-2.8L10 13a6 6 0 0 1 1.3-6.6L12.8 5l1.7 1.5Z"/>',
    'target': '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    'stop': '<path d="M8 2h8l6 6v8l-6 6H8l-6-6V8Z"/><path d="m15 9-6 6M9 9l6 6"/>',
    'store': '<path d="M3 9 5 4h14l2 5M3 9h18v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/><path d="M5 13v8h14v-8M10 21v-5h4v5"/>',
    'settings': '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    'bomb': '<circle cx="11" cy="13" r="9"/><path d="M14.35 4.65 16.3 2.7a2.41 2.41 0 0 1 3.4 0l1.6 1.6a2.4 2.4 0 0 1 0 3.4l-1.95 1.95"/><path d="m22 2-1.5 1.5"/>',
    'anchor': '<circle cx="12" cy="5" r="2.5"/><path d="M12 7.5V21M7 11h10M4 14a8 7 0 0 0 16 0"/>',
    'skull': '<path d="M12 3a8 8 0 0 0-8 8c0 2.6 1.2 4.3 3 5.4V20h10v-3.6c1.8-1.1 3-2.8 3-5.4a8 8 0 0 0-8-8Z"/><circle cx="9" cy="11.5" r="1.6"/><circle cx="15" cy="11.5" r="1.6"/><path d="M10 20v-2.5M14 20v-2.5"/>',
    'star': '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>',
    'coins': '<circle cx="9" cy="9" r="6"/><path d="M17.5 10.2A6 6 0 1 1 10.2 17.5"/><path d="M9 6.5v5"/>',
    'close': '<path d="M6 6l12 12M18 6 6 18"/>',
    'sailboat': '<path d="M11 3v13M11 3 4 14h7M13 6l6 8h-6"/><path d="M3 17h18l-2 3H5Z"/>',
    'alert': '<path d="M12 3 2 20h20Z"/><path d="M12 10v4M12 17h.01"/>',
    'shield': '<path d="M12 3 5 6v5c0 4.6 3 8.4 7 10 4-1.6 7-5.4 7-10V6Z"/>',
}
NAMES = {'wind': 'Viento a favor', 'powder': 'Pólvora fina', 'calibrated': 'Bala calibrada', 'light': 'Bala ligera', 'normal': 'Bala rasa'}
SHORT = {'wind': 'Viento', 'powder': 'Pólvora', 'calibrated': 'Calibrada', 'light': 'Ligera', 'normal': 'Rasa'}


def icon(name: str, size: int, extra: str = '') -> str:
    return ICON_HEAD.format(s=size).replace('style="flex:none"', f'style="flex:none;{extra}"') + PATHS[name] + '</svg>'


BADGES = json.loads((ROOT / 'scripts/ux/calibracion/insignias-v-1-1.json').read_text())['insignias']


def badge(rank: int, size: int) -> str:
    svg = BADGES[('grumete', 'marinero', 'contramaestre', 'teniente', 'almirante')[rank - 1]]['svg']
    return svg.replace('<svg ', f'<svg width="{size}" height="{size}" style="flex:none" ', 1)


# ---------------------------------------------------------------- CSS nuevo (el que copia ART-DIRECTION «Pertrechos (1.4)»)
NEW_CSS = (Path(__file__).with_name('pertrechos.css')).read_text()

BASE_CSS = """
@font-face { font-family: Barlow; src: url(f/Barlow-Medium.ttf); font-weight: 500; }
@font-face { font-family: Barlow; src: url(f/Barlow-SemiBold.ttf); font-weight: 600; }
@font-face { font-family: Barlow; src: url(f/Barlow-Bold.ttf); font-weight: 700; }
@font-face { font-family: "Barlow Semi Condensed"; src: url(f/BarlowSemiCondensed-SemiBold.ttf); font-weight: 600; }
@font-face { font-family: "Barlow Semi Condensed"; src: url(f/BarlowSemiCondensed-Bold.ttf); font-weight: 700; }
@font-face { font-family: "Pirata One"; src: url(f/PirataOne-Regular.ttf); font-weight: 400; }
*, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
html { line-height: 1.5; --font-ui: Barlow; --font-label: "Barlow Semi Condensed"; --font-pirate: "Pirata One"; -webkit-font-smoothing: antialiased; }
button { font: inherit; color: inherit; background: transparent; text-align: inherit; }
svg { display: block; vertical-align: middle; }
*, ::before, ::after { animation: none !important; transition: none !important; }
body { position: relative; overflow: hidden; }
.abs { position: absolute; }
.wo-plate { display: block; }
"""


def media_blocks(css: str, header: str) -> str:
    """El contenido de todos los bloques @media con esa cabecera exacta, en orden."""
    out, start = [], 0
    while True:
        i = css.find(header, start)
        if i < 0:
            return '\n'.join(out)
        j = css.index('{', i) + 1
        depth, k = 1, j
        while depth:
            depth += {'{': 1, '}': -1}.get(css[k], 0)
            k += 1
        out.append(css[j:k - 1])
        start = k


def scoped(rules: str, scope: str) -> str:
    out = []
    for m in re.finditer(r'([^{}]+)\{([^{}]*)\}', re.sub(r'/\*.*?\*/', '', rules, flags=re.S)):
        sels = ', '.join(f'{scope} {s.strip()}' for s in m.group(1).split(',') if s.strip())
        out.append(f'{sels} {{{m.group(2)}}}')
    return '\n'.join(out)


TOUCH = '@media (max-width: 699.98px), (max-height: 499.98px) {'
PORTRAIT = '@media (max-width: 699.98px) {'
LAND = '@media (max-height: 499.98px) and (min-width: 700px) {'
LOWH = '@media (max-height: 699.98px) {'
GLOBALS = (ROOT / 'src/app/globals.css').read_text()
WORLD = (ROOT / 'src/styles/world-overlays.css').read_text()


def sized(css: str) -> str:
    """Los media queries del juego con ámbito: .m = móvil vertical (390 × 844) y .l = apaisado (844 × 390), porque el
    documento de la lámina no tiene el tamaño de la pantalla que dibuja. Lo de fuera de un @media va tal cual."""
    return (scoped(media_blocks(css, TOUCH), '.m') + '\n' + scoped(media_blocks(css, PORTRAIT), '.m') + '\n' +
            scoped(media_blocks(css, TOUCH), '.l') + '\n' + scoped(media_blocks(css, LAND), '.l') + '\n' +
            scoped(media_blocks(css, LOWH), '.l'))


def unsized(css: str) -> str:
    for h in (TOUCH, PORTRAIT, LAND, LOWH):
        while True:
            i = css.find(h)
            if i < 0:
                break
            j = css.index('{', i) + 1
            depth, k = 1, j
            while depth:
                depth += {'{': 1, '}': -1}.get(css[k], 0)
                k += 1
            css = css[:i] + css[k:]
    return css


STYLE = (unsized(GLOBALS.replace('@import "tailwindcss";', '')) + '\n' + WORLD + '\n' + BASE_CSS + '\n' + sized(GLOBALS) +
         '\n' + unsized(NEW_CSS) + '\n' + sized(NEW_CSS))

# ---------------------------------------------------------------- render con Firefox headless
TMP = Path(tempfile.mkdtemp(prefix='pertrechos-'))
(TMP / 'f').mkdir()
for f in ('Barlow-Medium', 'Barlow-SemiBold', 'Barlow-Bold', 'BarlowSemiCondensed-SemiBold', 'BarlowSemiCondensed-Bold',
          'PirataOne-Regular'):
    shutil.copy(FONTS / f'{f}.ttf', TMP / 'f')
PROFILE = TMP / 'profile'
PROFILE.mkdir()


def render(body: str, w: int, h: int, scale: int, name: str, bg: str = 'transparent') -> Image.Image:
    html = (f'<!doctype html><html style="zoom:{scale}"><head><meta charset="utf-8"><style>{STYLE}\n'
            f'html,body{{background:{bg};width:{w}px;height:{h}px}}</style></head><body>{body}</body></html>')
    page = TMP / f'{name}.html'
    page.write_text(html)
    png = TMP / f'{name}.png'
    for attempt in range(3):  # Firefox headless se cae a veces (crashreporter): se reintenta con un perfil nuevo
        prof = PROFILE if attempt == 0 else Path(tempfile.mkdtemp(prefix='ffp-', dir=TMP))
        try:
            subprocess.run(['firefox', '--headless', '--no-remote', '--profile', str(prof), f'--window-size={w * scale},{h * scale}',
                            '--screenshot', str(png), page.as_uri()], check=True, capture_output=True, timeout=120)
            if png.exists():
                return Image.open(png).convert('RGB')
        except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
            subprocess.run(['pkill', '-f', str(prof)], check=False)
    raise RuntimeError(f'Firefox no pudo renderizar {name}')


def save(im: Image.Image, name: str) -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    p = OUT / name
    im.save(p, optimize=True)
    return p


# ---------------------------------------------------------------- capturas sin JSON y bloques del HUD que se quitan
def manual_scene(path: Path, dpr: int, ppm: float) -> 'Scene':
    """Una captura sin JSON (las de «la marca de peligro» de qa:capture): el barco propio está en el centro (AD-07)."""
    sc = Scene.__new__(Scene)
    sc.im = Image.open(path).convert('RGB')
    sc.meta, sc.el, sc.dpr, sc.ppm = {'elements': []}, {}, dpr, ppm
    return sc


def own_ship(sc: 'Scene', cls: str, heading_deg: float, box_dev):
    L, B = DIMS[cls]
    w, h = sc.im.width / sc.dpr, sc.im.height / sc.dpr
    return {'id': 'own', 'cls': cls, 'L': L, 'B': B, 'psi': math.radians(heading_deg), 'cx': w / 2, 'cy': h / 2,
            'e': {'imagePx': {'ship': list(box_dev)}, 'pos': (0, 0)}}


def unveil(im: Image.Image, box, s: int, panel=(11, 26, 36), alpha=0.85, text_thr=70, radius=6) -> Image.Image:
    """Quita un bloque del HUD al 85 % (un aviso, la pista) y reconstruye la escena de debajo: fuera del texto, la escena
    es (C − 0,85 · panel) / 0,15; en el texto y los iconos (algún canal > text_thr) se interpola en la fila entre los
    vecinos que no son texto. Es el clean() de scripts/ux/zona-bajo-fuego/lamina.py. box en px del dispositivo."""
    x, y, w, h = [int(round(v)) for v in box]
    a = np.asarray(im, dtype=np.float64).copy()
    P = np.array(panel, dtype=np.float64)
    r = radius * s
    for yy in range(y, y + h):
        row = a[yy, x:x + w]
        cx_ = np.clip(np.arange(x, x + w), x + r, x + w - 1 - r)
        cy_ = min(max(yy, y + r), y + h - 1 - r)
        inside = (np.arange(x, x + w) - cx_) ** 2 + (yy - cy_) ** 2 <= r * r
        text = (row.max(-1) > text_thr) & inside
        scene = np.clip((row - alpha * P) / (1 - alpha), 0, 255)
        # dilata el texto 1 px × s
        t2 = text.copy()
        for k in range(1, s + 1):
            t2[k:] |= text[:-k]
            t2[:-k] |= text[k:]
        good = inside & ~t2
        idx = np.arange(w)
        out = row.copy()
        if good.any():
            for c in range(3):
                out[:, c] = np.where(inside, np.interp(idx, idx[good], scene[good, c]), row[:, c])
        a[yy, x:x + w] = out
    # el borde de 1 px del panel (--ui-line) ocupa filas y columnas enteras sin «escena»: se toman de fuera de la caja, con
    # una mezcla de 3·s px hacia dentro; y lo reconstruido se suaviza (el ×6,7 de (C − 0,85·P)/0,15 amplifica el redondeo)
    orig = np.asarray(im, dtype=np.float64)
    n = 3 * s + 1
    for k in range(n):
        t = (k + 1) / (n + 1)
        a[y + k, x:x + w] = orig[max(0, y - 1), x:x + w] * (1 - t) + a[y + n, x:x + w] * t
        a[y + h - 1 - k, x:x + w] = orig[min(orig.shape[0] - 1, y + h), x:x + w] * (1 - t) + a[y + h - 1 - n, x:x + w] * t
    for k in range(n):
        t = (k + 1) / (n + 1)
        a[y:y + h, x + k] = orig[y:y + h, max(0, x - 1)] * (1 - t) + a[y:y + h, x + n] * t
        a[y:y + h, x + w - 1 - k] = orig[y:y + h, min(orig.shape[1] - 1, x + w)] * (1 - t) + a[y:y + h, x + w - 1 - n] * t
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), 'RGB')
    soft = out.crop((x, y, x + w, y + h)).filter(ImageFilter.GaussianBlur(1.5 * s))
    inner = Image.new('L', (w, h), 0)
    ImageDraw.Draw(inner).rectangle((n, n, w - 1 - n, h - 1 - n), fill=255)
    out.paste(soft, (x, y), inner.filter(ImageFilter.GaussianBlur(2 * s)))
    return out


def erase_ring(a, cx, cy, rx, ry, tol=4.0):
    """Borra los trazos verdes del círculo de alcance de la captura (#3DDC97 α 0,45 sobre el agua): cada px verdoso a
    ≤ tol px de la elipse toma el color del agua a 6 px por dentro y por fuera, en su radio."""
    H, W_ = a.shape[:2]
    x0, x1 = int(max(0, cx - rx - 8)), int(min(W_, cx + rx + 8))
    y0, y1 = int(max(0, cy - ry - 8)), int(min(H, cy + ry + 8))
    Y, X = np.mgrid[y0:y1, x0:x1] + 0.5
    rho = np.sqrt(((X - cx) / rx) ** 2 + ((Y - cy) / ry) ** 2)
    dist = np.abs(rho - 1) * min(rx, ry)
    sub = a[y0:y1, x0:x1]
    green = (dist < tol) & (sub[..., 1] - sub[..., 2] > 0.02) & (sub[..., 1] - sub[..., 0] > 0.20)
    ys, xs = np.nonzero(green)
    for yy, xx in zip(ys, xs):
        gx, gy = X[yy, xx] - cx, Y[yy, xx] - cy
        n = math.hypot(gx / rx, gy / ry)
        ux, uy = gx / max(n, 1e-6), gy / max(n, 1e-6)
        samples = []
        for f in (1 - 7 / min(rx, ry), 1 + 7 / min(rx, ry)):
            px_, py_ = int(cx + ux * f - x0), int(cy + uy * f - y0)
            if 0 <= px_ < sub.shape[1] and 0 <= py_ < sub.shape[0]:
                samples.append(sub[py_, px_])
        if samples:
            sub[yy, xx] = np.mean(samples, 0)
    a[y0:y1, x0:x1] = sub
    return a
