# Lámina D151 (ART-DIRECTION §11.7; O-343, AC-76): las placas en marcha, 0 solapes en cada frame.
# Dibuja con Pillow, sin navegador, lo que da D151-modelo.py (la réplica del declutter de src/client/overlays.ts):
#   1. la tira de frames entre 2 pasadas, hoy y con D151 (E1, la escena del unitario de dev, plate-drift.test.ts);
#   2. la separación entre las 2 placas, frame a frame, en E1 y en el giro por el través (E3), con las 3 variantes;
#   3. la tabla de las 6 escenas y de las fases;
#   4. la regla.
# Las placas se dibujan como scripts/ux/placas/placa.py (el CSS de world-overlays.css), con el ancho de la caja del modelo. Los
# iconos de Lucide se rasterizan con ImageMagick (librsvg), porque esta máquina no tiene cairosvg. Los signos que las fuentes del
# juego no traen (≥, ≤, →) salen en Liberation Sans (UX_FALLBACK).
# Uso: UX_FONTS=<carpeta con BarlowSemiCondensed-SemiBold, Barlow-SemiBold, Barlow-Medium y Barlow-Bold (.ttf o .woff2)>
#      python3 -I D151-placas-en-marcha.py <carpeta de salida>
# Escribe D151-placas-en-marcha.png y D151-placas-en-marcha.json (las cifras del modelo y el sha256 de la lámina).
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else HERE)
FONTS = Path(os.environ.get('UX_FONTS', ''))
FALLBACK = os.environ.get('UX_FALLBACK', '/usr/share/fonts/liberation-sans-fonts/LiberationSans-Regular.ttf')

_spec = importlib.util.spec_from_file_location('d151_modelo', HERE / 'D151-modelo.py')
M = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(M)

S = 2  # px del dispositivo por px CSS
BG, INK, DIM, GOLD, OK, BAD, LINE = '#07121b', '#f5f1e6', '#a9b8c2', '#f2c14e', '#3ddc97', '#ff7a7a', '#24384a'
SEA, SEA2, ORANGE, BLUE = '#1a5f86', '#16557a', '#ff8c42', '#6cc3f5'
REL = {'merchant': '#6cc3f5', 'pirate': '#ff7a7a'}
ICONS = {
    'skull': '<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>',
    'coins': '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
}


def hexrgb(h, a=255):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (a,)


_fonts = {}


def font(name, px):
    key = (name, int(round(px)))
    if key not in _fonts:
        path = None
        for ext in ('.ttf', '.woff2'):
            p = FONTS / f'{name}{ext}'
            if p.exists():
                path = p
                break
        if path is None:
            raise FileNotFoundError(f'{name} en {FONTS}')
        _fonts[key] = ImageFont.truetype(str(path), max(1, key[1]))
    return _fonts[key]


def fallback(px):
    key = ('fallback', int(round(px)))
    if key not in _fonts:
        f = ImageFont.truetype(FALLBACK, max(1, key[1]))
        try:
            f.set_variation_by_name('SemiBold')
        except Exception:
            pass
        _fonts[key] = f
    return _fonts[key]


_has = {}


def has_glyph(f, ch):
    key = (id(f), ch)
    if key not in _has:
        # el glifo que falta es .notdef: el mismo mapa de bits que un ideograma, que Barlow no trae
        tofu = f.getmask('一')
        m = f.getmask(ch)
        _has[key] = ch == ' ' or m.size != tofu.size or bytes(m) != bytes(tofu)
    return _has[key]


def runs(s, f, px):
    out, cur, curf = [], '', None
    for ch in s:
        g = f if has_glyph(f, ch) else fallback(px)
        if g is not curf and cur:
            out.append((cur, curf))
            cur = ''
        cur, curf = cur + ch, g
    if cur:
        out.append((cur, curf))
    return out


def text_w(s, px, weight='Medium', family='Barlow'):
    f = font(f'{family}-{weight}', px)
    return sum(g.getlength(t) for t, g in runs(s, f, px))


def text(d, xy, s, px=22, color=INK, weight='Medium', family='Barlow', anchor='ls'):
    """Texto con el ancla en la línea base (ls) o centrado en x (ms); los signos que faltan, en la fuente de UX_FALLBACK."""
    f = font(f'{family}-{weight}', px)
    x, y = xy
    if anchor == 'ms':
        x -= text_w(s, px, weight, family) / 2
    for t, g in runs(s, f, px):
        d.text((x, y), t, font=g, fill=color, anchor='ls')
        x += g.getlength(t)
    return x


def wrap(d, xy, s, width, px=22, color=INK, weight='Medium', lh=1.4):
    x, y = xy
    line = ''
    for word in s.split(' '):
        trial = (line + ' ' + word).strip()
        if text_w(trial, px, weight) > width and line:
            text(d, (x, y), line, px, color, weight)
            y += px * lh
            line = word
        else:
            line = trial
    if line:
        text(d, (x, y), line, px, color, weight)
        y += px * lh
    return y


_icons = {}


def icon(name, px, color):
    key = (name, px, color)
    if key not in _icons:
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="{color}" '
               f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{ICONS[name]}</svg>')
        png = subprocess.run(['magick', '-background', 'none', '-density', str(96 * px / 24), 'svg:-', '-resize', f'{px}x{px}!', 'png:-'],
                             input=svg.encode(), capture_output=True, check=True).stdout
        import io
        _icons[key] = Image.open(io.BytesIO(png)).convert('RGBA')
    return _icons[key]


def plate(name, relation, icon_name, w, h=35, hp=1.0):
    """La placa de §11.1 con el CSS de world-overlays.css (como scripts/ux/placas/placa.py), con el ancho w de la caja."""
    W, H = int(round(w * S)), int(round(h * S))
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=4 * S, fill=(6, 17, 26, int(round(0.85 * 255))))
    x = 7 * S
    im.alpha_composite(icon(icon_name, 12 * S, REL[relation]), (int(x), int(5 * S)))
    f = font('BarlowSemiCondensed-SemiBold', 12 * S)
    d.text((x + 15 * S, 11 * S), name, font=f, fill=hexrgb(REL[relation]), anchor='lm')
    bar_w, bar_h = 64, 5
    by = 20 * S + (12 - (bar_h + 2)) / 2 * S
    d.rectangle([x, by, x + (bar_w + 2) * S - 1, by + (bar_h + 2) * S - 1], fill=(11, 26, 36, 255), outline=(0, 0, 0, 153), width=S)
    fill = round(bar_w * hp)
    d.rectangle([x + S, by + S, x + S + fill * S - 1, by + S + bar_h * S - 1], fill=hexrgb(REL[relation]))
    return im


def hatch(im, box, color, step=10, width=3):
    """Rayado a 45° dentro de la caja (x0, y0, x1, y1) en px del dispositivo: el solape no depende solo del color."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    if x1 <= x0 or y1 <= y0:
        return
    layer = Image.new('RGBA', (x1 - x0, y1 - y0), (0, 0, 0, 0))
    dl = ImageDraw.Draw(layer)
    for k in range(-(y1 - y0), (x1 - x0) + (y1 - y0), step):
        dl.line([(k, 0), (k + (y1 - y0), y1 - y0)], fill=hexrgb(color, 230), width=width)
    im.alpha_composite(layer, (x0, y0))


def dashed_rect(d, box, color, dash=8, gap=6, width=2):
    x0, y0, x1, y1 = box
    for (ax, ay, bx, by) in ((x0, y0, x1, y0), (x1, y0, x1, y1), (x1, y1, x0, y1), (x0, y1, x0, y0)):
        L = max(abs(bx - ax), abs(by - ay))
        n = 0.0
        while n < L:
            e = min(n + dash, L)
            d.line([(ax + (bx - ax) * n / L, ay + (by - ay) * n / L), (ax + (bx - ax) * e / L, ay + (by - ay) * e / L)], fill=color, width=width)
            n += dash + gap


def cross(d, x, y, r=7, color=GOLD, width=3):
    d.line([(x - r, y), (x + r, y)], fill=color, width=width)
    d.line([(x, y - r), (x, y + r)], fill=color, width=width)


# ---- 1 · La tira de frames ----
CROP = (867, 662, 995, 836)  # px CSS de la escena E1 (1440×900, vista de 1 px por metro del unitario)
NAMES = {'ship-6': ('Pirata', 'pirate', 'skull'), 'ship-5': ('Mercante', 'merchant', 'coins')}
HULL = {'ship-6': lambda t: (919.4, 682.3), 'ship-5': lambda t: (950.3, 740.2 - 78 * t / 1000)}


def cell(frame, prev_frame, kind):
    cw, ch = (CROP[2] - CROP[0]) * S, (CROP[3] - CROP[1]) * S
    im = Image.new('RGBA', (cw, ch), hexrgb(SEA))
    d = ImageDraw.Draw(im)
    for k in range(0, ch, 22):  # el mar: franjas suaves, sin pretender ser el shader
        d.line([(0, k), (cw, k + 6)], fill=hexrgb(SEA2), width=2)
    T = lambda x, y: ((x - CROP[0]) * S, (y - CROP[1]) * S)
    t = frame['t']
    boxes = {p['id']: p for p in frame['plates']}
    for sid in ('ship-6', 'ship-5'):
        hx, hy = HULL[sid](t)
        p = boxes.get(sid)
        if p:
            ax = p['box'][0] + p['box'][2] / 2
            d.line([T(hx, hy), T(ax, p['box'][1])], fill=hexrgb(GOLD, 150), width=2)
        cross(d, *T(hx, hy))
    for sid in ('ship-6', 'ship-5'):
        p = boxes.get(sid)
        if not p:
            continue
        x, y, w, h = p['box']
        name, rel, ic = NAMES[sid]
        im.alpha_composite(plate(name, rel, ic, w, h), tuple(int(round(v)) for v in T(x, y)))
    note, note_color = '', DIM
    if 'ship-5' in boxes and 'ship-6' in boxes:
        a, b = boxes['ship-6']['box'], boxes['ship-5']['box']
        ox0, oy0 = max(a[0], b[0]), max(a[1], b[1])
        ox1, oy1 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
        if ox1 > ox0 and oy1 > oy0:
            (X0, Y0), (X1, Y1) = T(ox0, oy0), T(ox1, oy1)
            hatch(im, (X0 - 2, Y0 - 3, X1 + 2, Y1 + 3), ORANGE, step=9, width=3)
            d.rectangle([X0 - 2, Y0 - 3, X1 + 2, Y1 + 3], outline=hexrgb(ORANGE), width=3)
            note, note_color = f'solape {oy1 - oy0:.0f} px', ORANGE
        else:
            sep = frame['sep']
            note = f'hueco {sep:.0f} px'
    elif 'ship-6' in boxes:
        note = 'Mercante oculta'
    if kind == 'guarda' and prev_frame:
        q = {p['id']: p for p in prev_frame['plates']}.get('ship-5')
        p = boxes.get('ship-5')
        if p and q and p['dy'] > q['dy'] and not frame['tick']:
            # dónde estaría sin la guarda: su caja de hoy en este frame (dy del frame anterior)
            gx, gy = p['box'][0], p['box'][1] - (p['dy'] - q['dy'])
            (X0, Y0), (X1, Y1) = T(gx, gy), T(gx + p['box'][2], gy + p['box'][3])
            dashed_rect(d, (X0, Y0, X1, Y1), hexrgb(GOLD), width=3)
            note, note_color = f'paso +{p["dy"] - q["dy"]} en este frame', GOLD
    return im, note, note_color


def section(d, y, s):
    text(d, (40, y + 34), s, 32, GOLD, 'SemiBold')
    return y + 58


def chart(im, d, box, series, t_max, ticks, y_min, y_max, title, marks=()):
    x0, y0, x1, y1 = box
    d.rectangle(box, outline=hexrgb(LINE), width=2)
    px = lambda t: x0 + (x1 - x0) * t / t_max
    py = lambda v: y1 - (y1 - y0) * (v - y_min) / (y_max - y_min)
    # solape: por debajo de 0
    hatch(im, (x0 + 2, py(0), x1 - 2, y1 - 2), '#5a2a12', step=14, width=2)
    for t in ticks:
        d.line([(px(t), y0), (px(t), y1)], fill=hexrgb('#30485c'), width=2)
    for v, lab in ((0, '0: se tocan'), (1, ''), (2, '2: la pasada')):
        d.line([(x0, py(v)), (x1, py(v))], fill=hexrgb('#4b6478' if v else DIM), width=2 if v else 3)
    for v in range(int(y_min), int(y_max) + 1, 10):
        text(d, (x0 - 12 - text_w(str(v), 20), py(v) + 7), str(v), 20, DIM)
    for t in range(0, int(t_max) + 1, 100):
        text(d, (px(t), y1 + 28), f'{t}', 20, DIM, anchor='ms')
    text(d, (x1, y1 + 56), 'ms', 20, DIM, anchor='ms')
    text(d, (x0 + 12, y0 + 30), title, 22, INK, 'SemiBold')
    text(d, (x0 + 12, py(0) + 30), 'solape (por debajo de 0)', 20, ORANGE)
    for t, lab in marks:
        d.line([(px(t), y0 + 40), (px(t), y1)], fill=hexrgb(BAD), width=2)
        text(d, (px(t) + 8, y0 + 62), lab, 20, BAD)
    for pts, color, width, dash in series:
        segs, cur = [], []
        for t, v in pts:
            if v is None:
                if cur:
                    segs.append(cur)
                cur = []
                continue
            cur.append((px(t), py(max(y_min, min(y_max, v)))))
        if cur:
            segs.append(cur)
        for seg in segs:
            if len(seg) == 1:
                d.ellipse([seg[0][0] - 4, seg[0][1] - 4, seg[0][0] + 4, seg[0][1] + 4], fill=hexrgb(color))
                continue
            if dash:
                for a, b in zip(seg, seg[1:]):
                    d.line([a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)], fill=hexrgb(color), width=width)
            else:
                d.line(seg, fill=hexrgb(color), width=width, joint='curve')
            for p in seg:
                d.ellipse([p[0] - 3, p[1] - 3, p[0] + 3, p[1] + 3], fill=hexrgb(color))


def legend(d, x, y, items):
    for label, color, dash in items:
        if dash:
            for k in range(0, 40, 10):
                d.line([(x + k, y - 8), (x + k + 5, y - 8)], fill=hexrgb(color), width=4)
        else:
            d.line([(x, y - 8), (x + 40, y - 8)], fill=hexrgb(color), width=4)
        x = text(d, (x + 52, y), label, 22, INK) + 34


def main():
    res = {k: {v: M.run(sc, v, keep=k in ('E1', 'E3')) for v in ('hoy', 'barrido', 'guarda')} for k, sc in M.SCENES.items()}
    fases = M.phases()
    W, H = 2400, 3200
    im = Image.new('RGBA', (W, H), hexrgb(BG))
    d = ImageDraw.Draw(im)
    text(d, (40, 64), 'Lámina D151 · Las placas en marcha: 0 solapes en cada frame (O-343, AC-76)', 46, INK, 'SemiBold')
    text(d, (40, 104), 'ART-DIRECTION §11.7 · game-ux, 2026-12-15 · fuente: docs/game/art/D151-modelo.py (réplica de overlays.ts frame a frame) y D151-placas-en-marcha.py · '
         'placas a escala de 1440×900 (px CSS ×2)', 22, DIM)

    # 1 · Tira
    y = section(d, 130, '1 · Entre 2 pasadas del declutter, frame a frame (E1: la escena de plate-drift.test.ts; el Mercante sube a 78 px/s)')
    trace = {v: res['E1'][v]['trace'] for v in ('hoy', 'guarda')}
    idx = [i for i, f in enumerate(trace['hoy']) if 495 <= f['t'] <= 620]
    cw, chh = (CROP[2] - CROP[0]) * S, (CROP[3] - CROP[1]) * S
    gap = 12
    x_first = 232
    for row, (kind, label, sub) in enumerate((('hoy', 'Hoy', '1.4.0 y 1.4.1'), ('guarda', 'Con D151', 'guarda por frame'))):
        ry = y + 40 + row * (chh + 120)
        text(d, (40, ry + chh / 2), label, 30, GOLD if kind == 'guarda' else ORANGE, 'SemiBold')
        text(d, (40, ry + chh / 2 + 34), sub, 21, DIM)
        for k, i in enumerate(idx):
            f = trace[kind][i]
            prev = trace[kind][i - 1] if i > 0 else None
            c, note, ncol = cell(f, prev, kind)
            cx = x_first + k * (cw + gap)
            if row == 0:
                text(d, (cx + cw / 2, ry - 12), f"{f['t']:.0f} ms" + (' · pasada' if f['tick'] else ''), 22, GOLD if f['tick'] else DIM, 'SemiBold' if f['tick'] else 'Medium', anchor='ms')
            im.alpha_composite(c, (cx, ry))
            if f['tick']:
                d.rectangle([cx - 3, ry - 3, cx + cw + 2, ry + chh + 2], outline=hexrgb(GOLD), width=3)
            text(d, (cx + cw / 2, ry + chh + 32), note, 22, ncol, 'SemiBold', anchor='ms')
    y = y + 40 + 2 * (chh + 120) - 30
    y = wrap(d, (40, y), 'Hoy, la pasada de los 500 ms deja 4 px de hueco. Entre pasadas, position() mueve cada placa con su casco sin mirar las demás '
             '(overlays.ts:774-809): a los 550 ms se tocan y a los 567, 583 y 600 se montan 1, 2 y 4 px, hasta que la pasada de los 617 ms baja el '
             'Mercante un paso. Con D151, en el frame en que se tocan (550 ms, separación < 1 px) la guarda le da ya el paso que le daría la pasada '
             '(+18: de 18 a 36 px), y el Pirata, que va antes en el orden del declutter, no se mueve. Ningún frame con solape. La cruz dorada es el '
             'centro del casco, y la línea, la placa pegada a él. El rayado naranja marca el solape: no depende solo del color.', 2320, 22, INK)

    # 2 · Gráficas
    y = section(d, y + 10, '2 · La separación entre las 2 placas, en cada frame (< 0 es solape; las líneas verticales son las pasadas de 10 Hz)')
    legend(d, 40, y + 30, [('hoy', ORANGE, True), ('barrido (la propuesta de dev-hud)', BLUE, True), ('D151, la guarda de cada frame', GOLD, False)])
    cy0 = y + 60
    gh = 470

    def series(trace_):
        return [(f['t'], f['sep']) for f in trace_]

    def ticks(trace_):
        return [f['t'] for f in trace_ if f['tick']]

    e1 = res['E1']
    chart(im, d, (110, cy0, 1160, cy0 + gh),
          [(series(e1['hoy']['trace']), ORANGE, 4, True), (series(e1['barrido']['trace']), BLUE, 4, True), (series(e1['guarda']['trace']), GOLD, 5, False)],
          900, ticks(e1['hoy']['trace']), -10, 40, 'E1 · el Mercante sube hacia el Pirata a 78 px/s (sin D147, lejos del HUD)')
    e3 = res['E3']
    kink = 722
    chart(im, d, (1300, cy0, 2350, cy0 + gh),
          [(series(e3['hoy']['trace']), ORANGE, 4, True), (series(e3['barrido']['trace']), BLUE, 4, True), (series(e3['guarda']['trace']), GOLD, 5, False)],
          1400, ticks(e3['hoy']['trace']), -10, 40, 'E3 · la Cañonera gira por el través (50 °/s) sobre un Mercante quieto, 1,0× N1',
          marks=[(kink, 'ψ = 90°: su placa deja de subir y baja a 62 px/s')])
    y = cy0 + gh + 74
    y = wrap(d, (40, y), 'Sin línea: la placa que cede está oculta (por el declutter). E1: el barrido de dev-hud también da 0, porque la velocidad es constante; '
             'lo paga ocultando antes (12 frames frente a 5 hoy y 8 con D151). E3: el barrido predice con la velocidad de la pasada anterior, que '
             'subía; la placa da la vuelta 5 ms después de la pasada y se monta igual que hoy (3 frames, 3 px). La guarda no predice nada: mira lo '
             'que se ha movido en este frame.', 2320, 22, INK)

    # 3 · Tabla
    y = section(d, y + 10, '3 · Las 6 escenas del modelo y las fases (frames con solape · el más hondo · frames de la placa que cede fuera de su sitio)')
    cols = [40, 1010, 1460, 1910]
    heads = ['Escena (D151-modelo.py)', 'Hoy', 'Barrido (dev-hud)', 'D151 (guarda)']
    ry = y + 34
    for c, hd in zip(cols, heads):
        text(d, (c, ry), hd, 23, GOLD if hd.startswith('D151') else DIM, 'SemiBold')
    ry += 14
    d.line([(40, ry), (2360, ry)], fill=hexrgb(LINE), width=2)
    rows = [('E1', 'E1 · placa de abajo que sube hacia otra a 78 px/s (plate-drift.test.ts, 2.º caso)'),
            ('E2', 'E2 · placa de costado (D147) que baja hacia otra de abajo (QA-142 §5; 1.er caso)'),
            ('E3', 'E3 · giro por el través de la Cañonera (pico de e_z en ψ = 90°), 1,0× N1'),
            ('E4', 'E4 · zoom de 1,0× a 1,5× con 2 placas quietas a 6 px (180 ms, easeOut)'),
            ('E5', 'E5 · paso en horizontal a 133 px/s (Goleta a 15 m/s, 0,7×)'),
            ('E6', 'E6 · cruce a 266 px/s (2 barcos a 15 m/s en sentidos opuestos, 0,7×; D39)'),
            ('C', 'Control · las 2 placas quietas a 25 px (3.er caso)')]
    for k, label in rows:
        ry += 44
        text(d, (cols[0], ry), label, 22, INK)
        for c, v in zip(cols[1:], ('hoy', 'barrido', 'guarda')):
            r = res[k][v]
            off = r['moved_frames'] + r['compact_frames'] + r['hidden_frames']
            s = f"{r['overlap_frames']} · {r['max_depth']:.0f} px · {off} ({r['hidden_frames']} oculta)"
            col = ORANGE if r['overlap_frames'] else (GOLD if v == 'guarda' else INK)
            text(d, (c, ry), s, 22, col, 'SemiBold' if r['overlap_frames'] else 'Medium')
    for k, label in (('E3', 'E3 en 100 variantes (el pico de 0 a 95 ms tras la pasada; el hueco, de 2,5 a 6 px)'), ('E4', 'E4 en 20 variantes (el zoom, de 0 a 95 ms tras la pasada)')):
        ry += 44
        text(d, (cols[0], ry), label, 22, INK)
        for c, v in zip(cols[1:], ('hoy', 'barrido', 'guarda')):
            t = fases[k][v]
            s = f"{t['with_overlap']} de {t['cases']} con solape · hasta {t['max_depth']:.0f} px"
            text(d, (c, ry), s, 22, ORANGE if t['with_overlap'] else GOLD, 'SemiBold' if t['with_overlap'] else 'Medium')
    ry += 20
    d.line([(40, ry), (2360, ry)], fill=hexrgb(LINE), width=2)
    y = wrap(d, (40, ry + 36), 'Un frame dura 16,7 ms. «Fuera de su sitio» suma los frames de la placa que cede en un paso (+18 o +36), compacta u oculta: es el coste '
             'de cada diseño en placas sin dibujar. E1 y E2 reproducen el unitario de dev al frame (hoy: 567, 583, 600, 800 y 817 ms, los 5 de '
             'plate-drift.test.ts en la 1.4.0 y en la release).', 2320, 22, DIM)

    # 4 · La regla
    y = section(d, y + 10, '4 · La regla (§11.7)')
    rules = [
        ('Cuándo', 'En cada frame, después de mover las placas (position()), en el orden de la última pasada (prioridad y distancia, §11.2).'),
        ('Qué mira', 'La caja dibujada de cada placa visible (completa o compacta, con su paso, y en la propia con la recarga y la pastilla) frente a las de más prioridad ya dibujadas en ese frame.'),
        ('Cuándo actúa', 'Si la separación con alguna es < 1 px. La pasada sigue separando a 2 px, así que en el frame de la pasada no actúa nunca.'),
        ('Qué hace', 'Lo que la pasada le daría, en ese frame y solo hacia delante: el paso siguiente de su sitio (abajo +18, +36; costados y arriba −18, −36) que quede a ≥ 8 px del HUD y a ≥ 2 px de las dibujadas; si no hay, la compacta; si no cabe, oculta hasta la pasada siguiente.'),
        ('Nunca', 'Mueve la placa de más prioridad, ni compacta u oculta la propia o la del objetivo (§11.2 paso 4), ni devuelve una placa a un paso anterior: eso solo lo hace la pasada de 10 Hz.'),
        ('Coste', 'Por frame, ≤ n·(n−1)/2 pruebas de cajas con las medidas guardadas: 0 lecturas del DOM, 0 commits de React, 0 llamadas de dibujo. El HUD (§11.4, AD-32) y la elección del sitio (§11.6) no cambian.'),
    ]
    ry = y + 30
    for k, v in rules:
        text(d, (40, ry), k, 23, GOLD, 'SemiBold')
        ry = wrap(d, (300, ry), v, 2060, 22, INK) + 6
    H2 = int(ry + 20)
    im = im.crop((0, 0, W, min(H, H2)))
    out = OUT / 'D151-placas-en-marcha.png'
    im.convert('RGB').save(out, optimize=True)
    sha = hashlib.sha256(out.read_bytes()).hexdigest()
    summary = {k: {v: {kk: r[kk] for kk in ('frames', 'overlap_frames', 'overlap_ms', 'max_area', 'max_depth', 'moved_frames', 'compact_frames', 'hidden_frames', 'escalations')}
                   for v, r in res[k].items()} for k in res}
    meta = dict(png=out.name, size=list(im.size), sha256=sha, scenes={k: M.SCENES[k]['title'] for k in M.SCENES}, results=summary, phases=fases)
    (OUT / 'D151-placas-en-marcha.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    print(out, im.size, sha)


if __name__ == '__main__':
    main()
