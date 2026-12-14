#!/usr/bin/env python3
# Lámina D150 (O-339): la portada en 390×844 con la página al fondo, antes y después de reservar el sitio de la barra de CTA bajo
# la franja de tarjetas (ART-DIRECTION §16.1).
#   UX_FONTS=<dir con Barlow-{Medium,SemiBold}, .ttf o .woff2> UX_D150_SIN=<o329-390x844-fondo-sin-invitado.png> \
#   UX_D150_CON=<o329-390x844-fondo-con-invitado.png> python3 -I scripts/ux/portada-cta/lamina.py <dir de salida>
# Las 2 capturas son de QA-136 (cap-180-c, DPR 2, scrollY = 906) y no van a git: su sha256 sale en medidas.json.
# «Antes» son las capturas tal cual. «Después» se compone con sus píxeles: la franja de tarjetas sin la barra (la 2.ª línea de
# «Mejora», que la barra tapa, se redibuja en Barlow 500 calibrada con la de «Combate», y el pie de la tarjeta es el de
# «Combate», que mide lo mismo), subida lo que crece el padding, y la barra encima, en su sitio de siempre.
# Antes de componer, el script rehace el «antes» con esas mismas piezas y lo compara con cada captura (medidas.json, «control»).
import hashlib
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONTS = Path(os.environ.get('UX_FONTS', ''))
SIN, CON = Path(os.environ['UX_D150_SIN']), Path(os.environ['UX_D150_CON'])
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
S = 2  # DPR de las capturas

# Geometría en px CSS, leída de src/app/globals.css (@media (max-width: 699.98px)) y de QA-136 §6
VIEW_W, VIEW_H = 390, 844
BAR_BOTTOM = 16   # .landing__ctas { bottom: calc(16px + safe-area) }
BTN, BTN_GAP = 56, 12  # .cta y .cta-ghost: 56 de alto; .landing__ctas { gap: 12px }
STRIP_PAD = 48    # .landing__strip { padding: 48px 16px } (hoy)
CARD_GAP = 24     # .landing__strip { gap: 24px }
RESERVE_GAP = 24  # D150: el hueco entre la última tarjeta y la barra, el mismo que entre tarjetas
CARD_X, CARD_W, CARD_BORDER = 16, 358, 1
CARD_H = 254      # 1 + 160 + (10 + 24 + 2 + 2 × 21 + 14) + 1: scrollHeight 1750 = 844 + 48 + 3 × 254 + 2 × 24 + 48
TEXT_X = CARD_X + CARD_BORDER + 14  # .feature__text { padding: 10px 14px 14px }
LINE2_TOP = 760   # caja de la 2.ª línea de «Mejora» al fondo hoy: 844 − 48 − 1 − 14 − 21 (QA: glifos de 762 a 779)
PITCH = CARD_H + CARD_GAP  # de una tarjeta a la siguiente: 278
LINE_H = 21       # 14 × 1,5

WOOD, TEXT_BG, CARD_LINE = (42, 26, 16), (31, 19, 12), (73, 55, 26)  # --wood-dark; rgba(0,0,0,.25) y el borde, sobre la madera
DIM, TXT, GOLD = (169, 184, 194), (245, 241, 230), (242, 193, 78)    # --ui-text-dim, --ui-text, --ui-gold
LINE2 = {'Combate': 'mientras esté a tiro.', 'Mejora': 'la Balandra al Navío de línea.'}


def font(name, px):
    for ext in ('.ttf', '.woff2'):
        p = FONTS / f'{name}{ext}'
        if p.exists():
            return ImageFont.truetype(str(p), int(round(px)))
    raise FileNotFoundError(f'{name} en {FONTS}')


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def bar_h(guest):
    return BTN * (2 if guest else 1) + (BTN_GAP if guest else 0)


def reserve(guest):
    """padding-bottom de .landing__strip con la regla D150, sin safe-area."""
    return RESERVE_GAP + bar_h(guest) + BAR_BOTTOM


def rr_mask(w, h, r, ss=4):
    m = Image.new('L', (w * ss, h * ss), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w * ss - 1, h * ss - 1), r * ss, fill=255)
    return m.resize((w, h), Image.LANCZOS)


def line2(img, top_css, text, dx, dy):
    """Borra la 2.ª línea de la tarjeta cuya caja de línea empieza en top_css y escribe text (Barlow 500, 14 px)."""
    d = ImageDraw.Draw(img)
    x0, x1 = (CARD_X + CARD_BORDER) * S, (CARD_X + CARD_W - CARD_BORDER) * S - 1
    d.rectangle((x0, top_css * S, x1, (top_css + LINE_H) * S - 1), fill=TEXT_BG)
    d.text((TEXT_X * S + dx, top_css * S + dy), text, font=font('Barlow-Medium', 14 * S), fill=DIM, anchor='ls')


def calibrate(sin):
    """Desplazamiento (dx, línea base) que mejor reproduce la 2.ª línea de «Combate», que se ve entera."""
    top = LINE2_TOP - PITCH
    ref = np.asarray(sin, dtype=np.int16)[top * S:(top + LINE_H) * S]
    best = None
    for dx in range(-3, 4):
        for dy in range(26, 40):
            img = sin.copy()
            line2(img, top, LINE2['Combate'], dx, dy)
            err = float(np.abs(np.asarray(img, dtype=np.int16)[top * S:(top + LINE_H) * S] - ref).mean())
            if best is None or err < best[0]:
                best = (err, dx, dy)
    return best


def strip_layer(sin, dx, dy, extra):
    """La página bajo la barra, sin ella: filas de la captura sin invitado, el pie de «Combate» bajo «Mejora» y madera."""
    W, H = VIEW_W * S, VIEW_H * S
    layer = Image.new('RGB', (W, H + extra * S), WOOD)
    cut = LINE2_TOP * S  # por encima de aquí, la captura sin invitado está limpia (la barra empieza en 772)
    layer.paste(sin.crop((0, 0, W, cut)), (0, 0))
    card_end = (VIEW_H - STRIP_PAD) * S  # 796: el borde inferior de «Mejora»
    foot = sin.crop((0, cut - PITCH * S, W, card_end - PITCH * S))  # el mismo tramo de «Combate»
    layer.paste(foot, (0, cut))
    line2(layer, LINE2_TOP, LINE2['Mejora'], dx, dy)
    return layer


def zarpar(sin):
    top = (VIEW_H - BAR_BOTTOM - BTN) * S
    box = (CARD_X * S, top, (VIEW_W - CARD_X) * S, top + BTN * S)
    return sin.crop(box), rr_mask(box[2] - box[0], box[3] - box[1], 8 * S)


def ghost(w, h):
    """.cta-ghost: sin fondo, borde de 1 px de --ui-text al 66 %, radio 8, «Jugar como invitado» en Barlow 600 16 centrado."""
    ss = 4
    o = Image.new('RGBA', (w * ss, h * ss), (0, 0, 0, 0))
    ImageDraw.Draw(o).rounded_rectangle((0, 0, w * ss - 1, h * ss - 1), 8 * S * ss, outline=TXT + (168,), width=1 * S * ss)
    o = o.resize((w, h), Image.LANCZOS)
    d = ImageDraw.Draw(o)
    f = font('Barlow-SemiBold', 16 * S)
    # caja de línea de 24 px centrada en 56; área de contenido de Barlow = 1,2 em centrada en ella; línea base a 1 em de su borde
    base = (BTN - 24) / 2 * S + (24 - 16 * 1.2) / 2 * S + 16 * S
    d.text((w / 2, base), 'Jugar como invitado', font=f, fill=TXT + (255,), anchor='ms')
    return o


def frame(layer, shift_css, guest, sin):
    """El viewport al fondo: la capa subida shift_css px y la barra encima, en su sitio fijo."""
    W, H = VIEW_W * S, VIEW_H * S
    img = layer.crop((0, shift_css * S, W, shift_css * S + H)).copy()
    bar, mask = zarpar(sin)
    top = VIEW_H - BAR_BOTTOM - bar_h(guest)
    img.paste(bar, (CARD_X * S, top * S), mask)
    if guest:
        g = ghost(bar.width, BTN * S)
        img.paste(g, (CARD_X * S, (top + BTN + BTN_GAP) * S), g)
    return img


def geometry(guest, pad):
    """Lo que mide el e2e de O-339 al fondo (getBoundingClientRect, px CSS, sin safe-area)."""
    ctas_top = VIEW_H - BAR_BOTTOM - bar_h(guest)
    text_bottom = VIEW_H - pad - CARD_BORDER
    glyph_bottom = text_bottom - 14 - 2  # menos el relleno inferior y el medio interlineado (21 − 17) / 2
    return {'ctasTop': ctas_top, 'featureTextBottom': text_bottom, 'gap': ctas_top - text_bottom,
            'glyphsBottom': glyph_bottom, 'glyphGap': ctas_top - glyph_bottom, 'stripPaddingBottom': pad,
            'scrollHeight': VIEW_H + STRIP_PAD + 3 * CARD_H + 2 * CARD_GAP + pad}


def main():
    sin, con = Image.open(SIN).convert('RGB'), Image.open(CON).convert('RGB')
    assert sin.size == con.size == (VIEW_W * S, VIEW_H * S), (sin.size, con.size)
    err, dx, dy = calibrate(sin)
    extra = reserve(True) - STRIP_PAD
    layer = strip_layer(sin, dx, dy, extra)

    # Control: con las mismas piezas y el padding de hoy, el «antes» debe salir igual que cada captura
    control = {}
    for name, cap, guest in (('sin', sin, False), ('con', con, True)):
        re = np.asarray(frame(layer, 0, guest, sin), dtype=np.int16)
        diff = np.abs(re - np.asarray(cap, dtype=np.int16)).max(axis=2)
        control[name] = {'meanAbs': round(float(diff.mean()), 3), 'pxOver24': int((diff > 24).sum()),
                         'pxOver24Pct': round(100 * float((diff > 24).mean()), 3)}
    visible = np.asarray(sin, dtype=np.int16)[LINE2_TOP * S:772 * S]
    mine = np.asarray(layer, dtype=np.int16)[LINE2_TOP * S:772 * S]
    control['mejoraLinea2VisibleMeanAbs'] = round(float(np.abs(visible - mine).mean()), 3)

    after = {g: frame(layer, reserve(g) - STRIP_PAD, g, sin) for g in (False, True)}
    frames = [('ANTES', 'solo «Zarpar» (prod)', sin, False, STRIP_PAD),
              ('ANTES', 'con «Jugar como invitado» (AUTH_BYPASS=1)', con, True, STRIP_PAD),
              ('DESPUÉS', 'solo «Zarpar» (prod)', after[False], False, reserve(False)),
              ('DESPUÉS', 'con «Jugar como invitado» (AUTH_BYPASS=1)', after[True], True, reserve(True))]

    FW, FH, MARGIN, NOTE, TOP = VIEW_W * S, VIEW_H * S, 48, 300, 260
    PW = MARGIN + len(frames) * (FW + NOTE)
    PH = TOP + FH + 370
    plate = Image.new('RGB', (PW, PH), (7, 18, 27))
    d = ImageDraw.Draw(plate)
    f40, f30, f26, f24 = font('Barlow-SemiBold', 44), font('Barlow-Medium', 30), font('Barlow-SemiBold', 28), font('Barlow-Medium', 26)
    d.text((MARGIN, 40), 'D150 · O-339 · Portada en 390×844 con la página al fondo: el sitio de la barra de CTA bajo las tarjetas',
           font=f40, fill=TXT)
    d.text((MARGIN, 104), 'En móvil (max-width 699,98 px), .landing__strip reserva bajo la última tarjeta: padding-bottom = 24 + H + 16 '
           '+ safe-area, con H = alto de .landing__ctas (56 con 1 botón; 124 con 2). El padding de arriba sigue en 48.',
           font=f30, fill=DIM)
    d.text((MARGIN, 148), 'ANTES: las capturas de QA-136 (cap-180-c, DPR 2, scrollY 906). DESPUÉS: las mismas piezas con la regla; '
           'la barra no se mueve, sube la franja. 1440×900 no cambia.', font=f30, fill=DIM)
    meas = []
    for i, (when, label, img, guest, pad) in enumerate(frames):
        x0, y0 = MARGIN + i * (FW + NOTE), TOP
        good = when == 'DESPUÉS'
        d.text((x0, y0 - 64), when, font=f26, fill=GOLD if good else (255, 122, 122))
        d.text((x0 + f26.getlength(when) + 20, y0 - 62), label, font=f24, fill=TXT)
        plate.paste(img, (x0, y0))
        d.rectangle((x0 - 2, y0 - 2, x0 + FW + 1, y0 + FH + 1), outline=(106, 121, 131), width=2)
        g = geometry(guest, pad)
        meas.append({'frame': f'{when} {label}', **g})
        yb, yt = y0 + g['featureTextBottom'] * S, y0 + g['ctasTop'] * S
        ov = Image.new('RGBA', (FW, FH), (0, 0, 0, 0))
        od = ImageDraw.Draw(ov)
        xs = x0 + FW + 16
        if g['gap'] < 0:
            # Lo que la barra tapa de .feature__text: rayado (no depende del color) y borde
            a, b = g['ctasTop'] * S, g['featureTextBottom'] * S
            for k in range(-FH, FW, 18):
                od.line((k, b, k + (b - a), a), fill=(255, 122, 122, 150), width=3)
            hatch = Image.new('L', (FW, FH), 0)
            ImageDraw.Draw(hatch).rectangle(((CARD_X + 1) * S, a, (CARD_X + CARD_W - 1) * S, b), fill=255)
            plate.paste(ov, (x0, y0), Image.fromarray(np.minimum(np.asarray(ov)[:, :, 3], np.asarray(hatch))))
            d.rectangle((x0 + (CARD_X + 1) * S, yt, x0 + (CARD_X + CARD_W - 1) * S, yb), outline=(255, 122, 122), width=3)
            d.line((xs, yt, xs + 30, yt), fill=(255, 122, 122), width=3)
            d.line((xs, yb, xs + 30, yb), fill=(255, 122, 122), width=3)
            d.line((xs + 15, yt, xs + 15, yb), fill=(255, 122, 122), width=3)
            yl = max(yt - 120, y0 + 1100)
            d.text((xs + 44, yl), f'hueco {g["gap"]} px', font=f26, fill=(255, 122, 122))
            d.text((xs + 44, yl + 38), 'la barra tapa', font=f24, fill=TXT)
            d.text((xs + 44, yl + 72), '.feature__text', font=f24, fill=TXT)
            d.text((xs + 44, yl + 106), f'(glifos: {max(0, -g["glyphGap"])} px)', font=f24, fill=DIM)
        else:
            d.line((xs, yb, xs + 30, yb), fill=GOLD, width=3)
            d.line((xs, yt, xs + 30, yt), fill=GOLD, width=3)
            d.line((xs + 15, yb, xs + 15, yt), fill=GOLD, width=3)
            d.text((xs + 44, yb - 84), f'hueco {g["gap"]} px', font=f26, fill=GOLD)
            d.text((xs + 44, yb - 46), f'(mín. 8; glifos: {g["glyphGap"]})', font=f24, fill=DIM)
            # El padding inferior de la franja, del borde de la tarjeta al fondo
            yc, yv = y0 + (VIEW_H - pad) * S, y0 + FH
            xp = xs + 268
            d.line((xp - 20, yc, xp, yc), fill=TXT, width=2)
            d.line((xp - 20, yv - 1, xp, yv - 1), fill=TXT, width=2)
            d.line((xp - 10, yc, xp - 10, yv), fill=TXT, width=2)
            yl = yt + 24
            d.text((xs + 44, yl), f'padding-bottom', font=f24, fill=TXT)
            d.text((xs + 44, yl + 34), f'{pad} = 24 + {bar_h(guest)}', font=f26, fill=TXT)
            d.text((xs + 44, yl + 70), '+ 16 + safe-area', font=f24, fill=DIM)
        # Pie de cada marco: lo que mide el e2e
        yc0 = y0 + FH + 18
        d.text((x0, yc0), f'.landing__ctas: top {g["ctasTop"]}   ·   .feature__text: bottom {g["featureTextBottom"]}', font=f24, fill=TXT)
        d.text((x0, yc0 + 36), f'.landing__strip: padding-bottom {pad}' + ('' if good else ' (hoy)') +
               f'   ·   scrollHeight {g["scrollHeight"]}', font=f24, fill=DIM)
    yN = TOP + FH + 130
    notes = [
        'Medidas en px CSS de 390×844, al fondo y sin safe-area. «hueco» = top de .landing__ctas − bottom de .feature__text de «Mejora» '
        '(getBoundingClientRect), el número del AC de O-339 (mín. 8). Los glifos acaban 16 px más arriba (14 de relleno + 2 de interlineado).',
        'Antes: con 1 botón, la barra (y = 772) tapa 23 px de .feature__text y 7 de los 17 de la 2.ª línea; con 2 (y = 704), el título '
        'y las 2 líneas, y el fantasma, que no tiene fondo, deja ver el texto debajo.',
        'Después: la última tarjeta acaba 24 px por encima de la barra, como entre tarjetas (.feature__text, 25), con y sin invitado. '
        'La barra es la misma: solo crece el padding de abajo de la franja (96 y 164), y la página, 48 y 116 px.',
    ]
    for k, t in enumerate(notes):
        d.text((MARGIN, yN + k * 46), t, font=f30, fill=TXT if k == 2 else DIM)
    d.text((MARGIN, yN + 3 * 46 + 20), f'Control del montaje (medidas.json): el «antes» rehecho con las mismas piezas difiere de la captura en '
           f"{str(control['sin']['meanAbs']).replace('.', ',')} y {str(control['con']['meanAbs']).replace('.', ',')} de media (0-255).", font=f24, fill=DIM)

    OUT.mkdir(parents=True, exist_ok=True)
    png = OUT / 'D150-portada-fondo-cta-390x844.png'
    plate.save(png, optimize=True)
    data = {'captures': {'sin': {'path': SIN.name, 'sha256': sha(SIN)}, 'con': {'path': CON.name, 'sha256': sha(CON)}},
            'calibration': {'combateLinea2MeanAbs': round(err, 3), 'dx': dx, 'baselineFromLineTop': dy},
            'control': control, 'frames': meas, 'plate': {'path': png.name, 'size': list(plate.size), 'sha256': sha(png)}}
    (OUT / 'medidas.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
