#!/usr/bin/env python3
# Los efectos de los pertrechos en el mundo, modelados en 2D sobre una captura real (VFX-SPEC §17; ART «Pertrechos (1.4)»,
# D130 a D135 y D140). Cada función recibe la imagen como array sRGB 0..1 en px del dispositivo y la devuelve cambiada. Las
# cifras salen de VFX-SPEC §17; si cambian allí, cambian aquí. No es código del juego.
import math
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

import comun as C

FREEBOARD = {'sloop': 1.5, 'brig': 2.0, 'frigate': 2.8, 'schooner': 1.6, 'line': 3.6, 'pirate': 1.6, 'merchant': 2.4}
FOAM = '#F2FAFC'


def mix_hex(a: str, b: str, t: float) -> str:
    ca, cb = np.array(C.hx(a)), np.array(C.hx(b))
    c = np.round(ca + (cb - ca) * t).astype(int)
    return '#%02X%02X%02X' % tuple(c)


WIND_FOAM = mix_hex(FOAM, C.PW['wind'], 0.55)  # §17.1: la espuma de la estela con el Viento


def _box(scene, s, reach_m, extra_px=6):
    """Caja en px del dispositivo que contiene todo lo que pinta el barco hasta reach_m metros de su centro."""
    d = scene.dpr
    r = reach_m * scene.ppm
    x0 = int(max(0, (s['cx'] - r) * d - extra_px))
    x1 = int(min(scene.im.width, (s['cx'] + r) * d + extra_px))
    y0 = int(max(0, (s['cy'] - r * C.S55 - 40) * d - extra_px))
    y1 = int(min(scene.im.height, (s['cy'] + r * C.S55) * d + extra_px))
    return x0, y0, x1, y1


def halo(a, water, scene, s, color, margin, alpha, inner=0.22):
    """§17.1, el halo: la 2.ª instancia de P_CONTACT del barco, teñida."""
    box = _box(scene, s, s['L'] / 2 + margin + 4)
    x0, y0, x1, y1 = box
    lx, lz = C.local_grid(scene, s, box)
    al = C.halo_alpha(lx, lz, s['L'], s['B'], margin, alpha, scene.ppm, inner) * water[y0:y1, x0:x1]
    a[y0:y1, x0:x1] = C.over(a[y0:y1, x0:x1], color, al)
    return a


def _soft_ellipse_alpha(lx, lz, cx, cz, half_w, half_l, alpha, rng_noise=None):
    rho = np.sqrt(((lx - cx) / half_w) ** 2 + ((lz - cz) / half_l) ** 2)
    al = alpha * np.clip((1 - rho) / 0.45, 0, 1) ** 1.3
    if rng_noise is not None:
        al *= rng_noise
    return al


def wake(a, water, scene, s, speed, color=FOAM, life=2.6, seed=1):
    """VFX-SPEC §8 (espuma de popa y bigote de proa), con el color de §17.1 si va con el Viento."""
    if speed <= 0.6:
        return a
    L, B = s['L'], s['B']
    ds = max(1.5, 0.06 * L)
    reach = L / 2 + speed * life + 2.2 * B
    box = _box(scene, s, reach)
    x0, y0, x1, y1 = box
    lx, lz = C.local_grid(scene, s, box)
    rnd = random.Random(seed)
    acc = np.zeros_like(lx)
    n = int(speed * life / ds)
    for i in range(n, -1, -1):
        age = i * ds / speed
        t = age / life
        cz = -L / 2 - speed * age + rnd.uniform(-0.3, 0.3)
        cx = rnd.uniform(-0.15, 0.15) * B
        hw = (0.8 * B + (2.2 - 0.8) * B * t) / 2
        hl = (0.6 * B + (1.6 - 0.6) * B * t) / 2
        al = _soft_ellipse_alpha(lx, lz, cx, cz, hw, hl, 0.55 * (1 - t) ** 1.2)
        acc = acc + al * (1 - acc)
    for side in (-1, 1):  # bigote de proa: 2 manchas cada 2·Δs, vida 1,6 s
        for i in range(int(speed * 1.6 / (2 * ds)), -1, -1):
            age = i * 2 * ds / speed
            t = age / 1.6
            cz = L / 2 - speed * age
            cx = side * (B / 2 + 0.15 * speed * age)
            r = (0.3 * B + 0.6 * B * t) / 2
            al = _soft_ellipse_alpha(lx, lz, cx, cz, r, r * 1.3, 0.45 * (1 - t))
            acc = acc + al * (1 - acc)
    acc *= water[y0:y1, x0:x1]
    a[y0:y1, x0:x1] = C.over(a[y0:y1, x0:x1], color, acc)
    return a


def _capsule_alpha(X, Y, p0, p1, half_w):
    px, py = X - p0[0], Y - p0[1]
    vx, vy = p1[0] - p0[0], p1[1] - p0[1]
    t = np.clip((px * vx + py * vy) / max(1e-6, vx * vx + vy * vy), 0, 1)
    d = np.hypot(px - t * vx, py - t * vy)
    return np.clip((half_w + 0.7 - d) / 1.2, 0, 1)


def streaks(a, water, scene, s, speed, blink=1.0, seed=2):
    """§17.1, las ráfagas del Viento: P_WATER, forma 4 estirada; 1 por Δs, alternando banda; vida 1,0 s."""
    if speed <= 0.6:
        return a
    L, B = s['L'], s['B']
    ds = max(1.5, 0.06 * L)
    life = 1.0
    rnd = random.Random(seed)
    box = _box(scene, s, L / 2 + speed * life + 0.4 * L + 9)
    x0, y0, x1, y1 = box
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    sub = a[y0:y1, x0:x1]
    d = scene.dpr
    length = max(0.40 * L, 24 / scene.ppm)
    half_w = max(0.3 * scene.ppm, 1.0) * d
    n = int(speed * life / ds)
    for i in range(n, -1, -1):
        age = i * ds / speed
        t = age / life
        side = 1 if i % 2 else -1
        lx = side * (B / 2 + 4.0 + rnd.uniform(0, 2.5))  # por fuera del halo (pico a B/2 + 2, medio ancho 1,6)
        lz0 = rnd.uniform(-L / 2, L / 2) - speed * age
        p0 = scene.to_screen(s, lx, lz0 + length / 2)
        p1 = scene.to_screen(s, lx, lz0 - length / 2)
        # se afina hacia la cola: α de 1 en la cabeza (proa) a 0,25 en la cola
        al = _capsule_alpha(X, Y, (p0[0], p0[1]), (p1[0], p1[1]), half_w) * 0.9 * (1 - t) * blink
        vx, vy = p1[0] - p0[0], p1[1] - p0[1]
        along = np.clip(((X - p0[0]) * vx + (Y - p0[1]) * vy) / max(1e-6, vx * vx + vy * vy), 0, 1)
        al *= 1 - 0.75 * along
        al *= water[y0:y1, x0:x1]
        col = mix_hex('#DFFFFA', C.PW['wind'], t)
        sub = C.over(sub, col, al)
    a[y0:y1, x0:x1] = sub
    return a


def embers(a, scene, s, n=9, blink=1.0, seed=3):
    """§17.2, las brasas de la Pólvora: P_ADD, forma 4; salen de los sockets de cañón de las 2 bandas, 10/s, vida 0,9 s."""
    L, B = s['L'], s['B']
    F = FREEBOARD[s['cls']]
    rnd = random.Random(seed)
    d = scene.dpr
    r = max(0.45 * scene.ppm, 2.0) * d  # 0,45 m, mínimo 4 px de diámetro
    for i in range(n):
        side = 1 if i % 2 else -1
        lz = rnd.uniform(-0.35 * L, 0.35 * L)
        t = rnd.uniform(0.05, 0.8)
        lx = side * (B / 2 + 1.0 * t)
        y = 0.6 * F + 3.2 * t - 1.25 * t * t
        px, py = scene.to_screen(s, lx, lz, y)
        x0, y0 = int(px - 3 * r), int(py - 4 * r)
        x1, y1 = int(px + 3 * r) + 1, int(py + 3 * r) + 1
        X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        # estirada 1,5 en la dirección de subida (pantalla: hacia arriba)
        rho = np.hypot((X - px) / r, (Y - py) / (1.5 * r))
        al = 0.85 * np.clip(1 - rho, 0, 1) ** 0.8 * (1 - 0.6 * t / 0.9) * blink
        col = np.array(C.hx(mix_hex('#FFC47A', C.PW['powder'], t / 0.9))) / 255.0
        a[y0:y1, x0:x1] = C.add(a[y0:y1, x0:x1], col, al)
    return a


def sail_tint(a, scene, s, k, exclude=(), plates=()):
    """D130, el tinte de las velas con el Viento. En 2D: la máscara de lona de comun.sail_mask dentro de la caja del barco,
    sin las placas, abierta 1 px (quita las regalas claras de 1–2 px, que el shader excluye por _rim_mask)."""
    bx, by, bw, bh = s['e']['imagePx']['ship']
    x0, y0, x1, y1 = int(bx - 4), int(by - 4), int(bx + bw + 4), int(by + bh + 4)
    sub = a[y0:y1, x0:x1]
    ex = [[(px - x0, py - y0) for px, py in poly] for poly in exclude]
    m = C.sail_mask(sub, ex)
    for (px, py, pw, ph) in plates:
        m[max(0, int(py - y0)):max(0, int(py + ph - y0)), max(0, int(px - x0)):max(0, int(px + pw - x0))] = 0
    mi = Image.fromarray((m * 255).astype(np.uint8), 'L').filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    mi = mi.filter(ImageFilter.GaussianBlur(0.6))
    m = np.asarray(mi, dtype=np.float64) / 255
    a[y0:y1, x0:x1] = C.tint_sails(sub, m, C.PW['wind'], k)
    return a, m


def hull_tint(a, scene, s, k, water, plates=()):
    """Alternativa de Q45 (el casco entero teñido), solo para la comparación: todo lo que no es agua, lona ni placa."""
    bx, by, bw, bh = s['e']['imagePx']['ship']
    x0, y0, x1, y1 = int(bx - 2), int(by - 2), int(bx + bw + 2), int(by + bh + 2)
    sub = a[y0:y1, x0:x1]
    sail = C.sail_mask(sub)
    m = (1 - water[y0:y1, x0:x1]) * (1 - sail)
    for (px, py, pw, ph) in plates:
        m[max(0, int(py - y0)):max(0, int(py + ph - y0)), max(0, int(px - x0)):max(0, int(px + pw - x0))] = 0
    a[y0:y1, x0:x1] = C.tint_sails(sub, m, C.PW['wind'], k)
    return a


def ring(im: Image.Image, cx, cy, rx, ry, color, width, dashes=0, fill=0.7, phase=0.0, outline=True, alpha=1.0, ss=4):
    """Anillo de RINGS en pantalla (VFX-SPEC §11): elipse con trazo en px, discontinuo si dashes > 0."""
    pad = int(width * 2 + 4)
    w, h = int(2 * rx + 2 * pad), int(2 * ry + 2 * pad)
    lay = Image.new('RGBA', (w * ss, h * ss), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    bb = [pad * ss, pad * ss, (pad + 2 * rx) * ss, (pad + 2 * ry) * ss]
    col = C.hx(color) + (int(255 * alpha),)
    out = (7, 18, 27, int(153 * alpha))
    segs = [(0, 360)] if not dashes else [(phase + i * 360 / dashes, phase + i * 360 / dashes + fill * 360 / dashes) for i in range(dashes)]
    for a0, a1 in segs:
        if outline:
            d.arc(bb, a0, a1, fill=out, width=int((width + 2) * ss))
    for a0, a1 in segs:
        d.arc(bb, a0, a1, fill=col, width=int(width * ss))
    lay = lay.resize((w, h), Image.LANCZOS)
    im.alpha_composite(lay, (int(cx - rx - pad), int(cy - ry - pad))) if im.mode == 'RGBA' else im.paste(lay, (int(cx - rx - pad), int(cy - ry - pad)), lay)
    return im


def target_ring(im, scene, s, sb_radius):
    """VFX-SPEC §11, anillo de objetivo: sb_radius × 1,1, 3 px + contorno, 12 trazos al 70 %, #FFD166."""
    d = scene.dpr
    r = sb_radius * 1.1 * scene.ppm
    return ring(im, s['cx'] * d, s['cy'] * d, r * d, r * C.S55 * d, '#FFD166', 3 * d, dashes=12, fill=0.7, phase=8)


def power_fx(a, water, scene, s, powers, speed, ending_off=False, seed=0):
    """Todo lo del mundo de un barco con sus poderes (VFX-SPEC §17.1 a §17.3), sin el tinte de las velas."""
    blink = C.BLINK_LOW if ending_off else 1.0
    # Orden de render (VFX-SPEC §0.2): P_WATER (estela y ráfagas) → P_CONTACT (halos) → barcos → P_ADD (brasas)
    a = wake(a, water, scene, s, speed, WIND_FOAM if 'wind' in powers else FOAM, seed=seed + 1)
    if 'wind' in powers:
        a = streaks(a, water, scene, s, speed, blink, seed=seed + 2)
    both = 'wind' in powers and 'powder' in powers
    # Con los 2: el del Viento por fuera (pico a 4,4 m, sin velo) y el de la Pólvora por dentro (1,6 m), pintado después
    if 'wind' in powers:
        a = halo(a, water, scene, s, C.PW['wind'], 4.4 if both else 2.0, 0.75 * blink, 0.0 if both else 0.22)
    if 'powder' in powers:
        a = halo(a, water, scene, s, C.PW['powder'], 1.6 if both else 2.0, 0.75 * blink)
        a = embers(a, scene, s, blink=blink, seed=seed + 3)
    return a
