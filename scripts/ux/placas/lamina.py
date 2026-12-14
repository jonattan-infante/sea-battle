#!/usr/bin/env python3
# Lámina D147 (O-321, AC-290): la placa de un barco ajeno cambia de sitio cuando el HUD tapa el suyo.
#   UX_FONTS=<dir con Barlow-{Medium,SemiBold,Bold} y BarlowSemiCondensed-SemiBold, .ttf o .woff2> \
#   UX_D147_DESK=<dirigida-desktop-1.png> UX_D147_MOB=<dirigida-mobile-1.png> UX_D147_LAND=<landscape-danger-mark.png> \
#   python3 -I scripts/ux/placas/lamina.py <dir de salida>
# Fondos (no van a git): las capturas de la partida dirigida de dev-flaky sobre b2ffab7 (qa-artifacts/capturas-placa/,
# DIAGNOSTICO.md §4) y la de AC-189 en 844×390 de C3 (qa-artifacts/release-1-4/c3/capturas/). El centro del casco de las 2
# primeras sale del log de la partida (dirigida-b2ffab7.log, «captura 1»); el de 844×390, del anillo de selección. La placa
# nueva se coloca con el mismo modelo que mide la cobertura (geometria.py) y se dibuja con placa.py.
import hashlib
import json
import math
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
import geometria as G
import placa as P

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
SRC = {k: Path(os.environ[f'UX_D147_{k}']) for k in ('DESK', 'MOB', 'LAND')}
BG, INK, DIM, GOLD, OK, BAD, GREY, LINE = '#07121b', '#f5f1e6', '#a9b8c2', '#f2c14e', '#3ddc97', '#ff7a7a', '#8a9aa6', '#24384a'
FRANJA, SEA, BARFILL = '#ff8c42', '#1a5f86', '#0d1b26'

# Los 3 casos: tamaño, escala del dispositivo, ppm (N1, §6.2), barco, rumbo, centro del casco (px CSS) y la placa
CASES = {
    '1440x900': dict(src='DESK', s=1, ppm=6.20, ship='mercante', psi=50, hull=(1008, 747), plate=('Mercante', 'merchant', ['coins']), mobile=False),
    '390x844': dict(src='MOB', s=2, ppm=2.82, ship='mercante', psi=52, hull=(188, 651), plate=('Mercante', 'merchant', ['coins']), mobile=True),
    '844x390': dict(src='LAND', s=2, ppm=3.44, ship='canonera', psi=0, hull=(318.5, 321), plate=('Cañonera pirata', 'pirate', ['skull', 'bomb']), mobile=True),
}


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def f(name, px):
    return P.font(name, px)


def sides(case, w, h):
    """Las 4 cajas (x0, y0, x1, y1) en px CSS, con el modelo de geometria.py."""
    W = int(case_key(case).split('x')[0])
    sx, sy = case['hull']
    return {s: tuple(float(v) for v in G.boxes(s, sx, sy, w, h, G.SHIPS[case['ship']], math.radians(case['psi']), case['ppm'], W)) for s in G.ORDER}


def case_key(case):
    return next(k for k, v in CASES.items() if v is case)


def blocks_of(key):
    return G.HUD[key]['blocks']


def sep(b, blk):
    x0, y0, x1, y1 = b
    bx, by, bw, bh = blk
    return max(bx - x1, x0 - (bx + bw), by - y1, y0 - (by + bh))


def choose(key, boxes):
    """El sitio que elige D147 para una placa que tiene que entrar: el primero a ≥ 16 px (y entero en la pantalla, salvo abajo)."""
    W, H = G.HUD[key]['W'], G.HUD[key]['H']
    for s in G.ORDER:
        b = boxes[s]
        d = min(sep(b, blk) for blk in blocks_of(key).values())
        inside = b[0] >= 0 and b[1] >= 0 and b[2] <= W and b[3] <= H
        if d >= G.SHOW and (s == 'abajo' or inside):
            return s, d
    return None, None


def dashed_rect(d, box, color, width=2, dash=8):
    x0, y0, x1, y1 = box
    for (a, b) in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        n = max(1, int(L // (2 * dash)))
        for i in range(n + 1):
            t0, t1 = (2 * i * dash) / L, min(1, (2 * i + 1) * dash / L)
            if t0 >= 1:
                break
            d.line([(a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0), (a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1)], fill=color, width=width)


def frames():
    """Los 3 marcos «así se ve», a tamaño real del dispositivo, y lo que se midió en cada uno."""
    meta = {}
    for key, c in CASES.items():
        base = Image.open(SRC[c['src']]).convert('RGBA')
        name, rel, icons = c['plate']
        pim, w, h = P.plate(name, rel, icons, s=c['s'], mobile=c['mobile'])
        bx = sides(c, w, h)
        side, d = choose(key, bx)
        x0, y0 = bx[side][0], bx[side][1]
        X, Y = int(round(x0)), int(round(y0))
        base.alpha_composite(pim, (X * c['s'], Y * c['s']))
        out = OUT / f'D147-placa-junto-al-hud-{key}.png'
        base.convert('RGB').save(out, optimize=True)
        nat = bx['abajo']
        meta[key] = {
            'archivo': out.name, 'fondo': SRC[c['src']].name, 'fondo_sha256': sha(SRC[c['src']]),
            'barco': c['ship'], 'rumbo_grados': c['psi'], 'ppm': c['ppm'], 'centro_casco_css': c['hull'],
            'placa_css': [X, Y, round(w, 1), h], 'sitio': side, 'separacion_al_hud_px': round(d, 1),
            'abajo_css': [round(v, 1) for v in nat], 'abajo_separacion_px': round(min(sep(nat, b) for b in blocks_of(key).values()), 1),
            'cajas_css': {s: [round(v, 1) for v in b] for s, b in bx.items()},
        }
        print(key, side, meta[key]['placa_css'], 'a', meta[key]['separacion_al_hud_px'], 'px; abajo a', meta[key]['abajo_separacion_px'])
    return meta


FALLBACK = os.environ.get('UX_FALLBACK_FONT', '/usr/share/fonts/liberation-sans-fonts/LiberationSans-Regular.ttf')
MISSING = set('≥≤→')


def runs(s):
    out, cur, miss = [], '', None
    for ch in s:
        m = ch in MISSING
        if miss is None or m == miss:
            cur += ch
        else:
            out.append((cur, miss))
            cur = ch
        miss = m
    if cur:
        out.append((cur, miss))
    return out


def length(s, px, weight='Medium'):
    from PIL import ImageFont
    fb = ImageFont.truetype(FALLBACK, px)
    return sum((fb if m else f(f'Barlow-{weight}', px)).getlength(r) for r, m in runs(s))


def text(d, xy, s, px=22, color=INK, weight='Medium', anchor='la'):
    """Texto en Barlow, con los glifos que faltan (≥ ≤ →) en Liberation Sans."""
    from PIL import ImageFont
    fb = ImageFont.truetype(FALLBACK, px)
    x, y = xy
    if anchor[0] == 'r':
        x -= length(s, px, weight)
    for r, m in runs(s):
        fo = fb if m else f(f'Barlow-{weight}', px)
        d.text((x, y + (px * 0.12 if m else 0)), r, font=fo, fill=color, anchor='l' + anchor[1])
        x += fo.getlength(r)


def wrap(s, px, width, weight='Medium'):
    out, cur = [], ''
    for word in s.split(' '):
        nxt = (cur + ' ' + word).strip()
        if length(nxt, px, weight) <= width:
            cur = nxt
        else:
            out.append(cur)
            cur = word
    out.append(cur)
    return out


def para(d, x, y, s, px, width, color=INK, weight='Medium', lh=1.4):
    for line in wrap(s, px, width, weight):
        text(d, (x, y), line, px, color, weight)
        y += px * lh
    return y


def side_box(sx, sy, w, h, ship, psi, ppm, right):
    """Caja de un costado con el lado dado (§11.6, «Caja costado»), en px CSS."""
    ex = abs(ship['pick'][2] * math.sin(psi)) + abs(ship['pick'][0] * math.cos(psi))
    off = (ex + G.ANCHOR_M) * ppm
    x0 = sx + off if right else sx - off - w
    return (x0, sy - h, x0 + w, sy)


def lateral(im, d, y, Wd):
    """3b · El lado del costado se queda al cruzar el centro (revisión del 2026-12-14). Esquema a escala de 1440×900, N1: el mercante
    con rumbo 90° navega hacia la derecha por encima de la barra de acciones."""
    key, ppm, psi, sy = '1440x900', 6.20, math.radians(90), 770
    ship = G.SHIPS['mercante']
    W = G.HUD[key]['W']
    bar = G.HUD[key]['blocks']['action-bar']
    blocks = list(G.HUD[key]['blocks'].values())
    pim, w, h = P.plate('Mercante', 'merchant', ['coins'], s=3, mobile=False)
    Z = 1.5
    pim = pim.resize((int(round(w * Z)), int(round(h * Z))), Image.LANCZOS)
    text(d, (40, y), '3b · El lado del costado se queda al cruzar el centro de la pantalla (revisión del 2026-12-14)', 28, GOLD, 'SemiBold')
    y += 50
    cases = [(640, 'Entra', 'Abajo choca con la barra: va al costado del centro, el derecho, porque el casco está en la mitad izquierda.'),
             (723, 'Cruza el centro', 'El casco, 3 px a la derecha del centro: la placa se queda a la derecha. En rojo, adonde saltaba con el lado recalculado a 10 Hz.'),
             (1080, 'Pasa la barra', 'Abajo queda a ≥ 16 px de la barra: vuelve abajo (regla b). En todo el cruce, la placa no ha cambiado de lado.')]
    x = 40
    pw, ph = 440, 210
    jump = None
    for sx, title, note in cases:
        crop = (sx - pw / 2, 690)
        T = lambda X, Y: ((X - crop[0]) * Z, (Y - crop[1]) * Z)
        panel = Image.new('RGBA', (int(pw * Z), int(ph * Z)), SEA)
        dp = ImageDraw.Draw(panel)
        b0, b1 = T(bar[0], bar[1]), T(bar[0] + bar[2], bar[1] + bar[3])
        dp.rectangle([b0, b1], fill=BARFILL, outline=LINE, width=2)
        if b1[0] - b0[0] > 200 or b0[0] > 0:
            dp.text((max(b0[0], 0) + 12, b0[1] + 12), 'barra de acciones', font=f('Barlow-Medium', 20), fill=DIM)
        cx = T(W / 2, 0)[0]
        if 0 <= cx <= panel.width:
            for yy in range(0, panel.height, 16):
                dp.line([(cx, yy), (cx, yy + 8)], fill=GOLD, width=2)
            dp.text((cx + 6, 6), 'centro (x 720)', font=f('Barlow-SemiBold', 18), fill=GOLD)
        # El barco: casco visto desde arriba (rumbo 90°: la proa a la derecha), con el palo y la vela hacia arriba en pantalla
        hl, hb = ship['L'] * ppm / 2 * Z, ship['B'] * ppm * G.SIN / 2 * Z
        hx, hy = T(sx, sy)
        dp.polygon([(hx - hl, hy - hb * .8), (hx + hl * .6, hy - hb), (hx + hl, hy), (hx + hl * .6, hy + hb), (hx - hl, hy + hb * .8)], fill='#6b4a2b', outline='#2b1a0e')
        mast = ship['mast'] * ppm * G.COS * Z
        for mx in (hx - hl * .35, hx + hl * .25):
            dp.line([(mx, hy), (mx, hy - mast)], fill='#2b1a0e', width=3)
            dp.polygon([(mx - 4, hy - mast * .92), (mx + 26, hy - mast * .78), (mx + 26, hy - mast * .25), (mx - 4, hy - mast * .2)], fill='#e9e2cf', outline='#9c9483')
        dp.line([(hx - 10, hy), (hx + 10, hy)], fill=GOLD, width=3)
        dp.line([(hx, hy - 10), (hx, hy + 10)], fill=GOLD, width=3)
        ez = abs(ship['L'] / 2 * math.cos(psi)) + abs(ship['B'] / 2 * math.sin(psi))
        below = (sx - w / 2, sy + (ez + G.ANCHOR_M) * ppm * G.SIN)
        below_box = (below[0], below[1], below[0] + w, below[1] + h)
        sep_below = min(sep(below_box, b_) for b_ in blocks)
        if sep_below >= G.SHOW:
            pos = below
        else:
            right_box = side_box(sx, sy, w, h, ship, psi, ppm, True)
            pos = right_box[:2]
            if title == 'Cruza el centro':
                old = side_box(sx, sy, w, h, ship, psi, ppm, False)
                o0, o1 = T(old[0], old[1]), T(old[2], old[3])
                dashed_rect(dp, (*o0, *o1), BAD, 3, 8)
                dp.text((o0[0], o0[1] - 26), 'antes: saltaba aquí', font=f('Barlow-SemiBold', 18), fill=BAD)
                jump = right_box[0] - old[0]
        panel.alpha_composite(pim, tuple(int(round(v)) for v in T(*pos)))
        im.alpha_composite(panel, (int(x), int(y) + 84))
        text(d, (x, y), title, 22, INK, 'SemiBold')
        para(d, x, y + 28, note, 18, panel.width, DIM, lh=1.3)
        x += panel.width + 40
    y += 84 + int(ph * Z) + 20
    y = para(d, 40, y, f'El lado se fija al entrar en el costado (el del centro primero, como manda el orden) y se queda mientras su caja esté a ≥ 8 px de todo bloque y entera en la pantalla, la regla (a). '
             f'Solo si tiene que moverse se vuelve a mirar cuál da al centro. Sin esto, un casco que cruza el centro hace saltar la placa {jump:.0f} px de un lado al otro (aquí, rumbo 90°), y con el casco temblando en el centro, en cada pasada de 10 Hz. '
             'Un cambio de lado es un cambio de sitio: entra con el fundido de 150 ms y cuenta en el log. Esquema a escala de 1440×900, N1; no es una captura.', 20, Wd - 80, DIM)
    return int(y) + 30


def sheet(meta, res):
    Wd = 2400
    im = Image.new('RGBA', (Wd, 5000), BG)
    d = ImageDraw.Draw(im)
    text(d, (40, 30), 'Lámina D147 · La placa cambia de sitio cuando el HUD tapa el suyo (O-321, AC-290)', 40, INK, 'SemiBold')
    text(d, (40, 84), 'ART-DIRECTION §11.6 · game-ux, 2026-12-13, revisada el 2026-12-14 (el lado del costado se queda; las franjas de la partida) · aprobada por game-ux con la delegación de Jonattan · fuente: scripts/ux/placas/', 20, DIM)
    y = 140

    # ---- 1 · Los 4 sitios, en orden (escritorio, ×2) ----
    text(d, (40, y), '1 · Los 4 sitios, en orden (1440×900, la captura de la partida dirigida, ×2)', 28, GOLD, 'SemiBold')
    y += 50
    c = CASES['1440x900']
    m = meta['1440x900']
    crop = (700, 560, 1180, 900)
    base = Image.open(OUT / m['archivo']).convert('RGBA').crop(crop)
    Z = 2
    base = base.resize((base.width * Z, base.height * Z), Image.LANCZOS)
    dz = ImageDraw.Draw(base)
    T = lambda x, yy: ((x - crop[0]) * Z, (yy - crop[1]) * Z)
    cols = {'abajo': BAD, 'costado-centro': OK, 'costado-fuera': GREY, 'arriba': GREY}
    names = {'abajo': '1 · abajo, la de siempre', 'costado-centro': '2 · costado hacia el centro', 'costado-fuera': '3 · el otro costado', 'arriba': '4 · encima del aparejo'}
    for s_, b in m['cajas_css'].items():
        p0, p1 = T(b[0], b[1]), T(b[2], b[3])
        if s_ == m['sitio']:
            dz.rectangle([p0, p1], outline=OK, width=3)
        else:
            dashed_rect(dz, (*p0, *p1), cols[s_], 3)
        lab = names[s_]
        lx, ly = p0[0], p0[1] - 30 if s_ != 'abajo' else p1[1] + 6
        if s_ == 'abajo':
            lx, ly = p0[0] - 10, p0[1] - 34
        dz.text((lx, ly), lab, font=f('Barlow-SemiBold', 20), fill=cols[s_] if s_ != m['sitio'] else OK)
    hx, hy = T(*c['hull'])
    dz.line([(hx - 12, hy), (hx + 12, hy)], fill=GOLD, width=3)
    dz.line([(hx, hy - 12), (hx, hy + 12)], fill=GOLD, width=3)
    b2 = m['cajas_css']['costado-centro']
    ly = T(0, b2[3])[1] + 18
    dz.line([(T(b2[2], 0)[0], ly), (hx, ly)], fill=GOLD, width=2)
    for xx in (T(b2[2], 0)[0], hx):
        dz.line([(xx, ly - 8), (xx, ly + 8)], fill=GOLD, width=2)
    dz.text((T(b2[2], 0)[0] + 8, ly + 6), f"{c['hull'][0] - b2[2]:.0f} px", font=f('Barlow-SemiBold', 20), fill=GOLD)
    bar_top = T(0, 808)[1]
    dz.line([(T(b2[0], 0)[0] - 30, T(0, b2[3])[1]), (T(b2[0], 0)[0] - 30, bar_top)], fill=OK, width=2)
    dz.text((T(b2[0], 0)[0] - 26, (T(0, b2[3])[1] + bar_top) / 2 - 10), f"{808 - b2[3]:.0f} px", font=f('Barlow-SemiBold', 20), fill=OK)
    im.alpha_composite(base, (40, y))
    tx = 40 + base.width + 40
    ty = y
    rules = [
        ('Cuándo', 'Solo cuando la placa en su sitio de siempre (abajo, §11.1) queda a < 8 px de un bloque del HUD. Lejos del HUD nada cambia.'),
        ('Orden', '1 abajo · 2 el costado hacia el centro de la pantalla (derecha si el casco está en la mitad izquierda) · 3 el otro costado · 4 encima del aparejo. El lado se fija al entrar en el costado (§3b).'),
        ('Costado', 'El borde cercano de la placa a (media caja de selección sb_pick a lo ancho + 1,5 m) del centro del casco; su borde de abajo, a la altura del centro del casco.'),
        ('Arriba', 'Su borde de abajo en socket_label (el palo más alto + 1,5 m) o en el extremo −Z del casco + 1,5 m, lo que quede más arriba. Es el último: ahí suben los números de daño.'),
        ('Entra / sale', 'Entra en un sitio a ≥ 16 px de todo bloque y, si no es abajo, con la caja entera en la pantalla; se queda mientras esté a ≥ 8 px. Vuelve abajo en cuanto abajo está a ≥ 16.'),
        ('Ninguno', 'Si no cabe ninguno de los 4, se oculta como hoy (§11.4). El objetivo sigue teniendo su panel.'),
        ('Aquí', f"Abajo se cruza con la barra de acciones ({m['abajo_separacion_px']:.0f} px). El costado hacia el centro (izquierda) queda a {m['separacion_al_hud_px']:.0f} px: se queda ahí."),
    ]
    for k, v in rules:
        text(d, (tx, ty), k, 22, GOLD, 'SemiBold')
        ty = para(d, tx + 150, ty, v, 21, Wd - tx - 150 - 40, INK)
        ty += 10
    y += base.height + 40

    # ---- 2 · Hoy y con D147, en los 3 tamaños ----
    text(d, (40, y), '2 · Hoy (1.4.0) y con D147, en los 3 tamaños (recortes a 1:1 del dispositivo)', 28, GOLD, 'SemiBold')
    y += 50
    x = 40
    rowh = 0
    for key, c in CASES.items():
        m = meta[key]
        s = c['s']
        hx, hy = c['hull']
        pb, nb_ = m['cajas_css'][m['sitio']], m['abajo_css']
        mg = 24
        box = [int((min(hx - 60, pb[0], nb_[0]) - mg) * s), int((min(hy - 70, pb[1], nb_[1]) - mg) * s),
               int((max(hx + 60, pb[2], nb_[2]) + mg) * s), int((max(hy + 40, pb[3], nb_[3]) + mg) * s)]
        Wf, Hf = [int(v) * s for v in key.split('x')]
        box = [max(0, box[0]), max(0, box[1]), min(Wf, box[2]), min(Hf, box[3])]
        before = Image.open(SRC[c['src']]).convert('RGBA').crop(box)
        after = Image.open(OUT / m['archivo']).convert('RGBA').crop(box)
        text(d, (x, y), key, 22, INK, 'SemiBold')
        text(d, (x, y + 30), 'hoy', 20, DIM)
        im.alpha_composite(before, (x, y + 56))
        da = ImageDraw.Draw(after)
        nb = m['abajo_css']
        dashed_rect(da, ((nb[0]) * s - box[0], nb[1] * s - box[1], nb[2] * s - box[0], nb[3] * s - box[1]), BAD, 2, 6)
        text(d, (x, y + 56 + before.height + 10), 'con D147 (en rojo, el de siempre)', 20, OK)
        im.alpha_composite(after, (x, y + 56 + before.height + 40))
        para(d, x, y + 56 + 2 * before.height + 54, f"{c['plate'][0]} · {m['sitio'].replace('-', ' ')} · a {m['separacion_al_hud_px']:.0f} px del HUD", 19, before.width, DIM)
        x += before.width + 80
        rowh = max(rowh, 56 + 2 * before.height + 100)
    y += rowh + 20

    # ---- 3 · Cuándo cambia de sitio (histéresis) ----
    text(d, (40, y), '3 · Cuándo cambia de sitio: entra a ≥ 16 px, se queda a ≥ 8 (la histéresis de §11.4)', 28, GOLD, 'SemiBold')
    y += 50
    gx, gy, gw, gh = 300, y + 10, 1240, 260
    d.rectangle([gx, gy, gx + gw, gy + gh], outline=LINE, width=2)
    def py(px_):
        return gy + gh - (px_ + 10) / 50 * gh
    for th, lab in ((16, 'vuelve / entra: 16 px'), (8, 'sale: 8 px')):
        d.line([(gx, py(th)), (gx + gw, py(th))], fill=GREY, width=2)
        text(d, (gx - 10, py(th) - 12), lab, 18, GREY, 'Medium', 'ra')
    pts = [(0, 30), (0.18, 14), (0.3, 6), (0.45, -8), (0.6, 4), (0.72, 12), (0.82, 17), (1, 30)]
    d.line([(gx + a * gw, py(v)) for a, v in pts], fill=GOLD, width=4)
    text(d, (gx + 8, gy + 8), 'separación de la caja de abajo al bloque más cercano (px)', 18, GOLD)
    band = gy + gh + 30
    segs = [(0, 0.255, 'abajo', OK), (0.255, 0.275, 'oculta ≤ 100 ms', BAD), (0.275, 0.79, 'costado (entra con el fundido de 150 ms)', '#6cc3f5'), (0.79, 1, 'abajo otra vez', OK)]
    for a, b, lab, col in segs:
        d.rectangle([gx + a * gw, band, gx + b * gw, band + 36], fill=col)
    for a, b, lab, col in segs:
        if b - a > 0.05:
            text(d, (gx + a * gw + 8, band + 6), lab, 19, BG, 'SemiBold')
        else:
            text(d, (gx + a * gw, band + 44), lab, 18, BAD, 'SemiBold')
    notes = ['La placa se oculta en el mismo frame en que su caja queda a < 8 px (§11.4, sin cambios: 0 cruces a cualquier velocidad).',
             'El sitio nuevo se elige en la pasada de 10 Hz del declutter: como mucho 100 ms después, y aparece con el fundido fade-in de 150 ms (sin él con movimiento reducido).',
             'Entre 8 y 16 px no cambia nada: la placa sigue donde estaba. Así no parpadea en el borde.',
             'Con otras placas (AC-76) manda el declutter de siempre, dentro del sitio elegido: abajo baja 18 y 36 px; los costados y arriba suben 18 y 36. Un paso a < 8 px de un bloque no vale.']
    nx = gx + gw + 60
    ny = gy
    for n in notes:
        ny = para(d, nx, ny, '· ' + n, 20, Wd - nx - 40, INK) + 8
    y = max(band + 90, ny) + 30
    y = lateral(im, d, y, Wd)

    # ---- 4 · Dónde sigue oculta ----
    text(d, (40, y), '4 · Dónde sigue oculta: el casco a la vista y ningún sitio cabe (NPC, N1, 12 rumbos; geometria.py)', 28, GOLD, 'SemiBold')
    y += 50
    x = 40
    leg = [('#1a3d5c', 'nunca oculta'), ('#c2337a', 'oculta hoy, visible con D147'), ('#ffd400', 'sigue oculta con D147'), ('#ffffff', 'bloque del HUD'),
           (OK, 'adonde apunta la partida (±60 × ±40)'), (FRANJA, 'por donde pasó el casco oculto (dev, 2026-12-14)')]
    for col, lab in leg:
        d.rectangle([x, y, x + 24, y + 24], fill=col)
        text(d, (x + 32, y), lab, 19, INK)
        x += 60 + f('Barlow-Medium', 19).getlength(lab)
    y += 40
    x = 40
    for key in CASES:
        mp = res['mapas'][key]
        im.alpha_composite(mp, (x, y))
        r = res['cifras'][key]
        text(d, (x, y + mp.height + 8), key, 22, INK, 'SemiBold')
        line = f"oculta con el casco a la vista: hoy {r['hoy']:.1f} % → D147 {r['d147']:.1f} % · ventana de la partida dirigida: {r['dir_hoy']} → {r['dir_d147']}"
        if r.get('franja'):
            fr = r['franja']
            line += (f" · franja de la partida (y {fr['x0_x1_y0_y1'][2]}-{fr['x0_x1_y0_y1'][3]}): {fr['ocultas_D147_pct']:.1f} % oculta, "
                     f"{fr['casco_a_la_vista']['ocultas_D147_pct']:.1f} % con menos del 25 % del casco tapado")
        else:
            line += ' · la partida no dejó ninguna oculta'
        para(d, x, y + mp.height + 38, line, 19, max(mp.width, 420), DIM)
        x += max(mp.width, 420) + 50
    y += max(m_.height for m_ in res['mapas'].values()) + 150
    alt = res['alternativas']
    y = int(para(d, 40, y, 'Lo amarillo son franjas pegadas al borde de la pantalla junto a un bloque y la zona de los botones de 390×844. En el borde, el barco queda casi entero fuera o bajo el HUD. '
             'En la zona de los botones, no siempre: justo bajo la fila de Opciones o junto a Puerto se ve casi entero, pero ningún sitio pegado a él queda a 16 px de los botones '
             '(los huecos miden de 8 a 70 px y la placa, 73 + 2 × 16). Ahí manda la lectura de los botones (AD-32), y la placa se oculta, como en la 1.4.0. '
             f"Se probaron 2 alternativas en esa franja (NPC, N1): elegir el sitio con los pasos −18 y −36 deja oculto el {alt['con_pasos_-18_-36_pct']:.0f} %, y correr la placa en x hasta w/2 − 12 px, "
             f"el {alt['deslizando_hasta_w/2-12_pct']:.0f} %, frente al {alt['oculta_D147_pct']:.0f} % de D147: no compensan un 5.º sitio ni placas entre los botones. "
             'La ventana verde es adonde apunta la partida dirigida; el casco pasa también por la franja naranja, que la ventana no veía: por eso el modelo prometía 0.', 20, Wd - 80, DIM))
    y += 30

    # ---- 5 · Placa de 35 y de 49 px ----
    text(d, (40, y), '5 · La placa con un poder mide 49 px (D134): mismo sitio, con el borde de abajo en el centro del casco', 28, GOLD, 'SemiBold')
    y += 50
    x = 40
    for lab, args in (('NPC · 80 × 35', ('Mercante', 'merchant', ['coins'], 1, False, 1.0, None)),
                      ('jugador · 35', ('Capitana Morgana', 'player', ['anchor'], 1, False, 0.8, None)),
                      ('jugador con Viento · 49', ('Capitana Morgana', 'player', ['anchor'], 1, False, 0.8, 'wind')),
                      ('390×844, con Pólvora · 49 (×2)', ('Rodrigo', 'player', ['anchor'], 2, True, 0.6, 'powder'))):
        pim, w, h = P.plate(*args[:3], s=args[3], mobile=args[4], hp=args[5], power=args[6], badge=args[1] == 'player')
        tile = Image.new('RGBA', (pim.width + 40, pim.height + 40), '#1a5f86')
        tile.alpha_composite(pim, (20, 20))
        tile = tile.resize((tile.width * 2 // args[3], tile.height * 2 // args[3]), Image.NEAREST)
        im.alpha_composite(tile, (x, y + 30))
        text(d, (x, y), f'{lab}  ({w:.0f} × {h} px CSS)', 19, INK, 'SemiBold')
        x += tile.width + 50
    y += 30 + 200
    para(d, 40, y, 'El alto entra en las cuentas: con 49 px, el costado sube la placa 14 px más (su borde de abajo sigue en el centro del casco) y la caja que se compara con los bloques es la de 49. geometria.py mide las 2 alturas; la de 49, con el ancho de la fila de 2 poderes (124 px en escritorio y 109 en móvil).', 20, Wd - 80, DIM)
    y += 70
    im = im.crop((0, 0, Wd, int(y)))
    out = OUT / 'D147-placa-junto-al-hud-estados.png'
    im.convert('RGB').save(out, optimize=True)
    return out


def residual_maps():
    """Mapas del residuo (NPC, N1, 12 rumbos, pirata y mercante) y sus cifras, con el modelo de geometria.py."""
    import numpy as np
    maps, nums = {}, {}
    data = G.run()
    for key in CASES:
        cfg = G.HUD[key]
        W, H, blocks = cfg['W'], cfg['H'], list(cfg['blocks'].values())
        xs, ys = np.meshgrid(np.arange(0, W + 1, 2, dtype=float), np.arange(0, H + 1, 2, dtype=float))
        free = G.sep_point(xs, ys, blocks) > 0
        w = G.PLATES[key][0][1]
        today = np.zeros(xs.shape, bool)
        still = np.zeros(xs.shape, bool)
        for sname in ('pirata', 'mercante'):
            for psi in G.HEADINGS:
                bx = {s: G.boxes(s, xs, ys, w, 35, G.SHIPS[sname], psi, cfg['ppm']['N1'], W) for s in G.ORDER}
                on = bx['abajo'][1] < H + 8
                t8 = G.near(bx['abajo'], blocks, G.HIDE)
                any16 = np.zeros(xs.shape, bool)
                for s in G.ORDER:
                    any16 |= ~G.near(bx[s], blocks, G.SHOW) & (G.inside(bx[s], W, H) if s != 'abajo' else True)
                today |= free & on & t8
                still |= free & on & t8 & ~any16
        a = np.zeros(xs.shape + (3,), np.uint8)
        a[...] = (0x1a, 0x3d, 0x5c)
        a[today] = (0xc2, 0x33, 0x7a)
        a[still] = (0xff, 0xd4, 0x00)
        scale = 3 if key == '1440x900' else 2
        mp = Image.fromarray(a).resize((W // scale + 1, H // scale + 1), Image.NEAREST).convert('RGBA')
        dm = ImageDraw.Draw(mp)
        for (bx_, by, bw, bh) in blocks:
            dm.rectangle([bx_ / scale, by / scale, (bx_ + bw) / scale, (by + bh) / scale], outline='#ffffff', width=1)
        tx, ty = G.DIRIGIDA[key]
        dm.rectangle([(tx - 60) / scale, (ty - 40) / scale, (tx + 60) / scale, (ty + 40) / scale], outline=OK, width=2)
        if key in G.FRANJA:
            fx0, fx1, fy0, fy1 = G.FRANJA[key]
            dm.rectangle([fx0 / scale + 1, fy0 / scale, fx1 / scale - 1, fy1 / scale], outline=FRANJA, width=2)
        maps[key] = mp
        r = data['tamanos'][key]['N1 · NPC']
        nums[key] = {'hoy': r['ocultas_hoy_pct'], 'd147': r['ocultas_D147_pct_entrando_16px'], 'dir_hoy': r['dirigida']['ocultas_hoy'], 'dir_d147': r['dirigida']['ocultas_D147'],
                     'franja': r.get('franja_partida')}
    return {'mapas': maps, 'cifras': nums, 'alternativas': data['alternativas_descartadas_2026_12_14'][0]}, data


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    meta = frames()
    res, data = residual_maps()
    est = sheet(meta, res)
    files = [OUT / m['archivo'] for m in meta.values()] + [est]
    summary = {'fuente': 'scripts/ux/placas/lamina.py', 'marcos': meta,
               'laminas': {p.name: {'px': list(Image.open(p).size), 'sha256': sha(p)} for p in files}}
    (Path(__file__).with_name('lamina-medidas.json')).write_text(json.dumps(summary, ensure_ascii=False, indent=1) + '\n')
    (Path(__file__).with_name('placas-medidas.json')).write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n')
    for p in files:
        print(p.name, Image.open(p).size, sha(p))
