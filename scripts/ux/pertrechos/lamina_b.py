#!/usr/bin/env python3
# Lámina B de la 1.4, las andanadas especiales (D135; VFX-SPEC §17.4 y §17.5; BACKLOG E21, AC-278; GDD §7b, «Qué debe
# comunicar», puntos 2 y 3). Sobre la escena «la mezcla con las familias» de qa:capture, el Navío británico dispara su banda
# al mercante con la bala rasa, la calibrada, la ligera y la rasa con la Pólvora, en 3 instantes (fogonazo, en vuelo e
# impacto), en 1440×900 y 390×844 y en grises. Lo dibujan igual el tirador, el blanco y un tercero (el evento `volley` lleva
# `am` y `pf`); solo cambia el número de daño, según quién mira (VFX-SPEC §9).
#   python3 -I scripts/ux/pertrechos/lamina_b.py [dir]   (entorno: comun.py)
import math
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import comun as C

D = C.Scene('desktop-mezcla', 6.20)
M = C.Scene('mobile-mezcla', 2.82)
TYPES = [('normal', False, 'Bala rasa (sin cambios)'), ('calibrated', False, 'Bala calibrada: trazadora blanca'),
         ('light', False, 'Bala ligera: bala pequeña, estela orquídea y arco alto'), ('normal', True, 'Pólvora fina: bala roja y fogonazo × 1,35')]
DESC = ['Bala negra de 7 px (6 en móvil) con aro crema y su sombra, como hoy (VFX-SPEC §3).',
        'Aro hielo #E6F6FF y una trazadora: 6 tramos de 2,2 px con los últimos 0,15 s del vuelo, del 100 % al 0 %. Una raya blanca, también en grises.',
        'Bala de 5 px con aro orquídea #F7C2EF, arco más alto (8 % de la distancia, de 2 a 7 m) y estela punteada orquídea #F07FE0: 1 bocanada cada 60 ms que vive 0,5 s.',
        'Núcleo #FF6A1F y aro #FFD27A con brillo, fogonazo × 1,35 en blanco y #FF6A1F con 6 chispas por cañón, brasas tras la bala, destello de impacto × 1,3 y el barril en el número.']
DMG = {('normal', False): (30, 7), ('calibrated', False): (30, 9), ('light', False): (24, 7), ('normal', True): (38, 7)}


def disc(a, cx, cy, r, color, alpha, mode='over', soft=0.8, sy=1.0):
    """Disco suave en px del dispositivo (sy: achatado vertical, para las sombras y las ondas en el agua)."""
    if alpha <= 0 or r <= 0:
        return
    x0, x1 = int(max(0, cx - r - 2)), int(min(a.shape[1], cx + r + 3))
    y0, y1 = int(max(0, cy - r * sy - 2)), int(min(a.shape[0], cy + r * sy + 3))
    if x1 <= x0 or y1 <= y0:
        return
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    d = np.hypot(X - cx, (Y - cy) / sy)
    al = np.clip((r - d) / max(soft, 1e-3) + 0.5, 0, 1) * alpha
    c = np.array(C.hx(color)) / 255.0 if isinstance(color, str) else np.asarray(color)
    sub = a[y0:y1, x0:x1]
    a[y0:y1, x0:x1] = np.clip(sub + c * al[..., None], 0, 1) if mode == 'add' else sub * (1 - al[..., None]) + c * al[..., None]


def line(a, p0, p1, w, color, a0, a1):
    """Línea con alfa de a0 (p0) a a1 (p1): la trazadora."""
    x0, x1 = int(max(0, min(p0[0], p1[0]) - w - 2)), int(min(a.shape[1], max(p0[0], p1[0]) + w + 3))
    y0, y1 = int(max(0, min(p0[1], p1[1]) - w - 2)), int(min(a.shape[0], max(p0[1], p1[1]) + w + 3))
    if x1 <= x0 or y1 <= y0:
        return
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    vx, vy = p1[0] - p0[0], p1[1] - p0[1]
    t = np.clip(((X - p0[0]) * vx + (Y - p0[1]) * vy) / max(1e-6, vx * vx + vy * vy), 0, 1)
    dd = np.hypot(X - p0[0] - t * vx, Y - p0[1] - t * vy)
    al = np.clip(w / 2 - dd + 0.5, 0, 1) * (a0 + (a1 - a0) * t)
    c = np.array(C.hx(color)) / 255.0
    a[y0:y1, x0:x1] = a[y0:y1, x0:x1] * (1 - al[..., None]) + c * al[..., None]


def volley(scene, a, shooter, target, kind, pf, tnow, cannons=10, seed=7):
    """VFX-SPEC §1 a §5 con las diferencias de §17.4 y §17.5. tnow: segundos desde el evento."""
    rnd = random.Random(seed)
    d = scene.dpr
    ppm = scene.ppm * d
    s, tg = shooter, target
    # banda: babor si el blanco cae del lado +X local (VFX-SPEC §1)
    c, sn = math.cos(s['psi']), math.sin(s['psi'])
    to = (tg['e']['pos'][0] - s['e']['pos'][0], tg['e']['pos'][1] - s['e']['pos'][1])
    side = 1 if to[0] * c + to[1] * (-sn) > 0 else -1
    dist = math.hypot(*to)
    T = dist / 120
    h = (min(max(0.08 * dist, 2), 7) if kind == 'light' else min(max(0.06 * dist, 1.5), 5))
    scale = 1.35 if pf else 1.0
    n_hits = DMG[(kind, pf)][1]
    hits = set(rnd.sample(range(cannons), n_hits))
    for k in range(cannons):
        lz = -0.4 * s['L'] + 0.8 * s['L'] * k / (cannons - 1)
        muzzle = (side * (s['B'] / 2 + 0.3), lz, 1.8)
        mx, my = scene.to_screen(s, *muzzle)
        tk = tnow - k * 0.045
        if tk < 0:
            continue
        # fogonazo (100 ms) y humo (1,6 s)
        if tk < 0.1:
            f = tk / 0.1
            disc(a, mx, my, max((0.9 + 0.6 * f) * scale * ppm / 2, 5 * d * scale), '#FFFFFF' if pf else '#FFF6C8', 1 - f, 'add')
            disc(a, mx + side * 0.9 * ppm * 0.3, my, max(0.9 * scale * ppm / 2, 4 * d), '#FF6A1F' if pf else '#FF8A2B', 0.9 * (1 - f), 'add')
            for j in range(6 if pf else 3):
                ang = rnd.uniform(-0.4, 0.4)
                disc(a, mx + (j + 1) * 2.2 * d * math.cos(ang) * (1 if side > 0 else -1) * 0.4, my + (j - 1) * 1.5 * d, 1.2 * d,
                     '#FFD27A', 0.9 * (1 - f), 'add')
        if tk < 1.6:
            for j in range(3):
                g = tk / 1.6
                r = max((0.9 + 2.5 * min(1, tk / 0.8)) * ppm / 2, 4 * d)
                disc(a, mx + (j - 1) * 1.2 * ppm, my - (0.5 + j * 0.4) * ppm * C.C55 - tk * 0.8 * ppm, r, '#E9E4DA', 0.6 * (1 - g))
        # bala
        hit = k in hits
        if hit:
            lx_i, lz_i = rnd.uniform(-0.3, 0.3) * tg['B'], rnd.uniform(-0.3, 0.3) * tg['L']
            ix, iy = scene.to_screen(tg, lx_i, lz_i, 0.6 * 2.4)
        else:
            ang = math.atan2(-to[1], -to[0]) + rnd.uniform(-1.0, 1.0)
            rr = rnd.uniform(0.5 * 12 + 2, 12 + 4)
            wx, wz = math.cos(ang) * rr, math.sin(ang) * rr
            ix, iy = (tg['cx'] + wx * scene.ppm) * d, (tg['cy'] + wz * scene.ppm * C.S55) * d
        sv = tk / T
        if sv < 1:
            def pos(u):
                gx = mx + (ix - mx) * u
                gy = my + (iy - my) * u
                return gx, gy - 4 * h * u * (1 - u) * ppm * C.C55, gx, gy
            bx, by, gx, gy = pos(sv)
            size = (5 if kind == 'light' else (7 if d == 1 else 6)) * d / 2
            # estela de cada munición (VFX-SPEC §17.5)
            if kind == 'calibrated':
                pts = [pos(max(0, sv - j * 0.025 / T)) for j in range(7)]
                for j in range(6):
                    line(a, pts[j][:2], pts[j + 1][:2], 2.2 * d, '#E6F6FF', 1 - j / 6, 1 - (j + 1) / 6)
            if kind == 'light':
                for j in range(1, 9):
                    u = sv - j * 0.06 / T
                    if u < 0:
                        break
                    px_, py_, _, _ = pos(u)
                    age = j * 0.06
                    disc(a, px_, py_, max((0.5 + 0.7 * age / 0.5) * ppm / 2, 2 * d), C.PW['light'], 0.7 * (1 - age / 0.5))
            if pf:
                for j in range(1, 6):
                    u = sv - j * 0.05 / T
                    if u < 0:
                        break
                    px_, py_, _, _ = pos(u)
                    disc(a, px_ + rnd.uniform(-1, 1) * d, py_ + rnd.uniform(-1, 1) * d, max(0.4 * ppm / 2, 1.5 * d), '#FF8A3D', 0.8 * (1 - j / 6), 'add')
            # sombra
            yb = 4 * h * sv * (1 - sv)
            disc(a, gx, gy, 3 * d * (1 - 0.5 * yb / h), '#000000', 0.35 * (1 - yb / 8), sy=0.5)
            if pf:
                disc(a, bx, by, size * 1.9, '#FF8A3D', 0.45, 'add')
            rim = {'calibrated': '#E6F6FF', 'light': '#F7C2EF'}.get(kind, '#FFD27A' if pf else '#FFE2B0')
            core = '#FF6A1F' if pf else '#2E2E30'
            disc(a, bx, by, size, rim, 1)
            disc(a, bx, by, size * 0.7, core, 1)
        else:
            age = tk - T
            if hit and age < 0.7:
                if age < 0.09:
                    disc(a, ix, iy, max(1.6 * ppm / 2, 7 * d) * (1.3 if pf else 1), '#FFE7A8', 1 - age / 0.09, 'add')
                for j in range(8 if age < 0.35 else 0):
                    ang = rnd.uniform(0, 2 * math.pi)
                    rr = (6 + rnd.uniform(0, 4)) * age * ppm * 0.6
                    disc(a, ix + math.cos(ang) * rr, iy - abs(math.sin(ang)) * rr - 6 * age * age * 0, 1.2 * d, '#FFD27A', 1 - age / 0.35, 'add')
                for j in range(6):
                    ang = rnd.uniform(0, 2 * math.pi)
                    rr = 5 * age * ppm * 0.5
                    disc(a, ix + math.cos(ang) * rr, iy - abs(math.sin(ang)) * rr + 14 * age * age * ppm * 0.3, 1.5 * d, '#7A4E2A', 1 - age / 0.7)
                disc(a, ix, iy - age * 1.5 * ppm, max((0.8 + 1.8 * age) * ppm / 2, 4 * d), '#6B6660', 0.7 * (1 - age))
            elif not hit and age < 1.2:
                if age < 0.75:
                    for j in range(12):
                        vy = rnd.uniform(6, 9)
                        vx = rnd.uniform(-1.5, 1.5)
                        yy = vy * age - 9 * age * age
                        if yy < 0:
                            continue
                        disc(a, ix + vx * age * ppm, iy - yy * ppm * C.C55, max(0.5 * ppm, 2 * d), '#F4FBFD', 0.95 * (1 - age / 0.75))
                if age < 0.8:
                    disc(a, ix, iy, max((0.4 + 2.6 * age / 0.8) * ppm, 18 * d * age / 0.8), '#EAF6FA', 0.5 * (1 - age / 0.8), sy=C.S55, soft=2.5)
    return a, (n_hits * DMG[(kind, pf)][0]), T


def number_html(n, pf, who, x, y):
    """VFX-SPEC §9 + §17.4: el número de una andanada con la Pólvora lleva el icono de la Pólvora delante."""
    st = {'tú': ('#FFD166', 20, 700), 'blanco': ('#FF7A7A', 22, 700), 'tercero': ('rgba(245,241,230,.75)', 15, 600)}[who]
    ic = f'<span style="display:inline-flex;color:#FF8A3D;margin-right:2px">{C.icon("powder", int(st[1] * 0.8))}</span>' if pf else ''
    return (f'<div class="abs" style="left:{x}px;top:{y}px;transform:translate(-50%,-50%);display:flex;align-items:center;'
            f'font:{st[2]} {st[1]}px/1 \'Barlow Semi Condensed\';color:{st[0]};text-shadow:-1px 0 #07121B,1px 0 #07121B,0 -1px #07121B,0 1px #07121B,0 2px 4px rgba(0,0,0,.6)">'
            f'{ic}−{n}</div>')


def frames(scene, crop, instants):
    s = scene.ship('g-line-gb')
    tg = scene.ship('g-merchant')
    out = {}
    for ti, (kind, pf, _) in enumerate(TYPES):
        for name, t in instants:
            a = C.arr(scene.im)
            a, dmg, T = volley(scene, a, s, tg, kind, pf, t(T_of(scene, s, tg)), seed=11 + ti)
            d = scene.dpr
            im = C.img(a).crop(tuple(int(v * d) for v in crop))
            out[(ti, name)] = (im, dmg)
    return out


def T_of(scene, s, tg):
    return math.hypot(tg['e']['pos'][0] - s['e']['pos'][0], tg['e']['pos'][1] - s['e']['pos'][1]) / 120


INST = [('Fogonazo · t = 0,05 s', lambda T: 0.05), ('En vuelo · t = 0,30 s', lambda T: 0.30), ('Impacto · t = T + 0,20 s', lambda T: T + 0.20)]

if __name__ == '__main__':
    cd_box = (500, 130, 900, 640)
    cm_box = (96, 150, 336, 330)  # el Navío (123, 304) y el mercante (320, 214) del JSON de 390×844
    fd = frames(D, cd_box, INST)
    fm = frames(M, cm_box, [INST[1]])
    W_ = 2400
    b = ('<div class="abs" style="left:0;top:0;width:2400px;height:96px;background:#0B1A24"></div>'
         '<div class="abs" style="left:32px;top:16px;font-size:32px;font-weight:700;color:#F5F1E6">Lámina B · Las andanadas especiales (1.4) · D135</div>'
         '<div class="abs" style="left:32px;top:60px;font-size:15px;color:#A9B8C2">VFX-SPEC §17.4 y §17.5 · BACKLOG E21, AC-278 · GDD §7b, puntos 2 y 3 · '
         'el Navío británico (10 cañones por banda, Cañones N1) dispara al mercante a 58 m (escritorio) y a 80 m (390×844) · fuente: scripts/ux/pertrechos/lamina_b.py</div>')
    y = 120
    cols = [n for n, _ in INST] + ['En vuelo, en grises (L*)', '390×844 (DPR 2), en vuelo']
    for j, ttl in enumerate(cols):
        b += f'<div class="abs" style="left:{300 + j * 388}px;top:{y}px;font-size:16px;font-weight:700;color:#F5F1E6">{ttl}</div>'
    y += 30
    w, h = (cd_box[2] - cd_box[0]) * 0.92, (cd_box[3] - cd_box[1]) * 0.92
    for ti, (kind, pf, label) in enumerate(TYPES):
        b += f'<div class="abs" style="left:32px;top:{y + 8}px;width:250px;font-size:17px;font-weight:700;color:{C.PW.get(kind, "#F5F1E6") if not pf else C.PW["powder"]};line-height:1.3">{label}</div>'
        b += f'<div class="abs" style="left:32px;top:{y + 80}px;width:250px;font-size:13px;color:#A9B8C2;line-height:1.4">{DESC[ti]}</div>'
        for j, (name, _) in enumerate(INST):
            im, dmg = fd[(ti, name)]
            p = C.TMP / f'b-{ti}-{j}.png'
            im.save(p)
            x = 300 + j * 388
            b += f'<div class="abs" style="left:{x}px;top:{y}px;width:368px;height:{int(h)}px;overflow:hidden;border-radius:6px"><img class="abs" src="{p.as_uri()}" style="left:-16px;top:-20px">'
            if j == 2:
                tx, ty = D.ship('g-merchant')['cx'] - cd_box[0] - 16, D.ship('g-merchant')['cy'] - cd_box[1] - 20 - 70
                b += number_html(dmg, pf, 'tercero', tx, ty)
            b += '</div>'
        im, _ = fd[(ti, INST[1][0])]
        p = C.TMP / f'b-{ti}-g.png'
        C.gray(im).save(p)
        b += f'<div class="abs" style="left:{300 + 3 * 388}px;top:{y}px;width:368px;height:{int(h)}px;overflow:hidden;border-radius:6px"><img class="abs" src="{p.as_uri()}" style="left:-16px;top:-20px"></div>'
        im, _ = fm[(ti, INST[1][0])]
        p = C.TMP / f'b-{ti}-m.png'
        im.save(p)
        b += f'<div class="abs" style="left:{300 + 4 * 388}px;top:{y}px;width:{im.width}px;height:{im.height}px;overflow:hidden;border-radius:6px"><img class="abs" src="{p.as_uri()}" style="left:0;top:0"></div>'
        y += int(h) + 18
    # números según quién mira
    b += '<div class="abs" style="left:32px;top:%dpx;font-size:22px;font-weight:700;color:#FFD166">El número de daño según quién mira (VFX-SPEC §9 y §17.4): lo único que cambia entre tirador, blanco y tercero</div>' % y
    y += 44
    b += f'<div class="abs" style="left:32px;top:{y}px;width:2336px;height:96px;background:#1A5F86;border-radius:6px"></div>'
    xs = 120
    for who, lab in (('tú', 'Tirador (tú)'), ('blanco', 'Blanco (tú)'), ('tercero', 'Un tercero')):
        b += f'<div class="abs" style="left:{xs - 60}px;top:{y + 8}px;font-size:13px;color:#F5F1E6">{lab}</div>'
        b += number_html(210, False, who, xs, y + 56) + number_html(266, True, who, xs + 110, y + 56)
        xs += 330
    b += ('<div class="abs" style="left:1060px;top:%dpx;width:1150px;font-size:14px;line-height:1.45;color:#F5F1E6">Rasa −210 (7 × 30) y con Pólvora −266 (7 × 38): el icono del barril, en '
          '#FF8A3D, va delante del número en los 3 tipos. La bala rasa, la calibrada y la ligera no cambian el número: se ven en la bala y su estela. '
          'El tirador, el blanco y un tercero ven la misma andanada, porque el evento `volley` trae `am` y `pf` a los 3 (GDD §13).</div>') % (y + 14)
    y += 120
    sh = C.render(b, W_, y, 1, 'b-sheet', '#06111A')
    C.save(sh, 'D135-andanadas-especiales.png')
    print('ok', sh.size)
