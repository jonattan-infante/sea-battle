#!/usr/bin/env python3
# Lámina D148 (O-332): el texto táctil de la pestaña Pertrechos. Complementa la lámina E (D142), que sigue valiendo para todo lo
# demás: sobre sus marcos de 390×844 y 844×390 se cambian solo los 2 rótulos de sección; 1440×900 no cambia.
#   UX_FONTS=<dir con Barlow-{Medium,SemiBold}, .ttf o .woff2> UX_D148_MOB=<dirigida-mobile-1.png> UX_D148_LAND=<landscape-danger-mark.png> \
#   python3 -I scripts/ux/tienda-tactil/lamina.py <dir de salida>
# Lee docs/game/art/D142-tienda-pertrechos.png (sha256 en la salida). Los botones del HUD salen de 2 capturas de la 1.4 que no van a git:
# la partida dirigida de dev-flaky (390×844) y la de AC-189 de C3 (844×390).
import hashlib
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'placas'))
import placa as P

ROOT = Path(__file__).resolve().parents[3]
D142 = ROOT / 'docs/game/art/D142-tienda-pertrechos.png'
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
PAPER, INK, SOFT, TITLE = (0xf2, 0xe6, 0xc8), '#2b1d0e', '#5c4a33', '#6b3a1a'
BG, TXT, DIM, GOLD, OK, BAD = '#07121b', '#f5f1e6', '#a9b8c2', '#f2c14e', '#3ddc97', '#ff7a7a'

# Los textos (D148). **negrita** = <b>, 600 en --ink, el nombre del botón tal como sale en pantalla (PW_SHORT)
TOUCH = {
    'Poderes': '· se activan con los botones **Viento** y **Pólvora**',
    'Munición especial': '· se carga con el botón de la munición: cada toque cambia de bala. La bala rasa es infinita',
}
KEYS = {'Poderes': '· se activan con 1 y 2', 'Munición especial': '· se carga con 3 y 4; la bala rasa es infinita'}
# Marcos de D142 (x, y, ancho, alto en px de la lámina) y su DPR; ancho de contenido en px CSS (.shop__body)
FRAMES = {'1440x900': ((23, 124, 1440, 900), 1, 828), '390x844': ((1485, 124, 780, 1688), 2, 358), '844x390': ((23, 1850, 1688, 780), 2, 760)}
# Dónde empieza a buscarse el título en cada marco (px de la lámina): a la derecha del borde de madera del panel, que tiene casi su color
SCAN_X = {'390x844': 1485 + 20, '844x390': 23 + 72}


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def words(s):
    """[(palabra, negrita)] y el estado de negrita que cruza espacios."""
    out, bold = [], False
    for w in s.split(' '):
        segs = []
        for i, p in enumerate(w.split('**')):
            if i > 0:
                bold = not bold
            if p:
                segs.append((p, bold))
        out.append(segs)
    return out


def seg_w(segs, s):
    return sum(P.font('Barlow-SemiBold' if b else 'Barlow-Medium', 13 * s).getlength(p) for p, b in segs)


def flow(title, small, W, s):
    """Líneas [(x0, [segs…])] en px del dispositivo, como el navegador: el título y el <small> en línea, salto por palabras."""
    ft = P.font('Barlow-SemiBold', 15 * s)
    x = ft.getlength(title) + ft.getlength(' ') + 6 * s
    sp = P.font('Barlow-Medium', 13 * s).getlength(' ')
    lines = [[x, []]]
    cur = x
    for segs in words(small):
        w = seg_w(segs, s)
        if lines[-1][1] and cur + sp + w > W * s:
            lines.append([0, []])
            cur = 0
        elif lines[-1][1]:
            cur += sp
        lines[-1][1].append((cur, segs))
        cur += w
    return lines, x


def draw_small(d, x0, base, lines, s, lh):
    for i, (_, items) in enumerate(lines):
        for (x, segs) in items:
            xx = x0 + x
            for p, b in segs:
                fo = P.font('Barlow-SemiBold' if b else 'Barlow-Medium', 13 * s)
                d.text((xx, base + i * lh), p, font=fo, fill=INK if b else SOFT, anchor='ls')
                xx += fo.getlength(p)


def ink_mask(a):
    return np.abs(a.astype(int) - np.array(PAPER)).sum(axis=2) > 90


def find_line(a, y0, y1, x0, x1):
    """Primera columna con tinta (x del título) y la línea base del título (fondo de su primera palabra, sin descendentes)."""
    m = ink_mask(a[y0:y1, x0:x1])
    cols = np.where(m.any(axis=0))[0]
    first = cols[0]
    # fin de la primera palabra: primer hueco de ≥ 5 px
    gaps = np.where(np.diff(cols) >= 5)[0]
    end = cols[gaps[0]] if len(gaps) else cols[-1]
    rows = np.where(m[:, first:end + 1].any(axis=1))[0]
    return x0 + first, y0 + rows[-1] + 1


def retext(img, key, title, band, s, Wc, mark):
    """Borra el <small> de la línea `title` en `band` (y0, y1 de la lámina) y escribe el texto táctil. Devuelve la caja cambiada."""
    a = np.asarray(img.convert('RGB'))
    fx, fy, fw, fh = FRAMES[key][0]
    tx, base = find_line(a, band[0], band[1], SCAN_X[key], fx + fw - 30)
    lines, xs = flow(title, TOUCH[title], Wc, s)
    old, _ = flow(title, KEYS[title], Wc, s)
    nlines = max(len(lines), len(old))
    lh = 20 * s
    d = ImageDraw.Draw(img)
    top = base - 16 * s
    right = tx + Wc * s + 4
    d.rectangle([tx + xs - 4, top, right, base + 5 * s], fill=PAPER)              # 1.ª línea, desde el <small>
    if nlines > 1:
        d.rectangle([tx - 2, base + 5 * s, right, base + (nlines - 1) * lh + 5 * s], fill=PAPER)
    draw_small(d, tx, base, lines, s, lh)
    box = [tx - 6, top - 6, right, base + (len(lines) - 1) * lh + 8 * s]
    mark.append((key, box))
    return {'lineas': len(lines), 'antes': len(old), 'texto': TOUCH[title].replace('**', ''),
            'ancho_px_css': round(((lines[-1][1][-1][0] + seg_w(lines[-1][1][-1][1], s)) if len(lines) == 1 else Wc * s) / s, 1),
            'fin_ultima_linea_px_css': round((lines[-1][1][-1][0] + seg_w(lines[-1][1][-1][1], s)) / s, 1)}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    src = Image.open(D142).convert('RGB')
    edited = src.copy()
    marks, meas = [], {}
    # 390×844: Poderes (840–867) y Munición especial (1520–1584); 844×390: Poderes (2230–2257). Bandas medidas con ink_mask
    meas['390x844 Poderes'] = retext(edited, '390x844', 'Poderes', (836, 872), 2, 358, marks)
    meas['390x844 Munición especial'] = retext(edited, '390x844', 'Munición especial', (1516, 1556), 2, 358, marks)
    meas['844x390 Poderes'] = retext(edited, '844x390', 'Poderes', (2226, 2262), 2, 760, marks)
    # 844×390 al desplazar: la línea de Munición especial, modelada con las mismas reglas sobre el papel
    s = 2
    strip = Image.new('RGB', (1688, 64), PAPER)
    ds = ImageDraw.Draw(strip)
    lines, xs = flow('Munición especial', TOUCH['Munición especial'], 760, s)
    ds.text((84, 44), 'Munición especial', font=P.font('Barlow-SemiBold', 15 * s), fill=TITLE, anchor='ls')
    draw_small(ds, 84, 44, lines, s, 40)
    meas['844x390 Munición especial'] = {'lineas': len(lines), 'texto': TOUCH['Munición especial'],
                                          'fin_ultima_linea_px_css': round((lines[-1][1][-1][0] + seg_w(lines[-1][1][-1][1], s)) / s, 1)}

    # ---- La lámina ----
    W = 2600
    im = Image.new('RGB', (W, 3200), BG)
    d = ImageDraw.Draw(im)
    def t(xy, s_, px=22, col=TXT, w='Medium'):
        d.text(xy, s_, font=P.font(f'Barlow-{w}', px), fill=col)
    t((40, 30), 'Lámina D148 · El texto táctil de la pestaña Pertrechos (O-332). Complementa la lámina E (D142)', 40, TXT, 'SemiBold')
    t((40, 84), 'ART-DIRECTION «Pertrechos (1.4)», D148 · game-ux, 2026-12-13, aprobada por game-ux con la delegación de Jonattan del 2026-12-13 · fuente: scripts/ux/tienda-tactil/lamina.py', 20, DIM)
    y = 140
    fr = {}
    for key in ('390x844', '844x390'):
        (fx, fy, fw, fh), s_, _ = FRAMES[key]
        crop = edited.crop((fx, fy, fx + fw, fy + fh))
        dc = ImageDraw.Draw(crop)
        for k, b in marks:
            if k == key:
                dc.rectangle([b[0] - fx, b[1] - fy, b[2] - fx, b[3] - fy], outline=OK, width=3)
        fr[key] = crop
        crop.save(OUT / f'D148-tienda-tactil-{key}.png', optimize=True)
    t((40, y), '390×844 (DPR 2): los 2 rótulos, en verde', 24, GOLD, 'SemiBold')
    t((900, y), '844×390 (DPR 2): Poderes, en verde; Munición especial, al desplazar (abajo)', 24, GOLD, 'SemiBold')
    im.paste(fr['390x844'], (40, y + 40))
    im.paste(fr['844x390'], (900, y + 40))
    yy = y + 40 + 780 + 20
    t((900, yy), '844×390 al desplazar hasta «Munición especial» (modelo con las mismas reglas: 1 línea de 760 px)', 20, DIM)
    im.paste(strip, (900, yy + 32))
    sd = ImageDraw.Draw(im)
    sd.rectangle([900, yy + 32, 900 + 1688, yy + 32 + 64], outline=OK, width=3)
    # Los botones que nombra el texto
    yb = yy + 130
    t((900, yb), 'Los botones que nombra el texto (capturas de la 1.4): Viento y Pólvora, y el de la munición, que enseña la cargada', 22, GOLD, 'SemiBold')
    mob = Image.open(os.environ['UX_D148_MOB']).convert('RGB').crop((20, 1395, 520, 1525))
    land = Image.open(os.environ['UX_D148_LAND']).convert('RGB').crop((140, 640, 510, 770))
    im.paste(mob, (900, yb + 40))
    im.paste(land, (900 + mob.width + 40, yb + 40))
    t((900, yb + 40 + 140), '390×844: Opciones, Viento, Pólvora y la munición («Rasa»)', 19, DIM)
    t((900 + mob.width + 40, yb + 40 + 140), '844×390: Viento, Pólvora y la munición', 19, DIM)
    # Escritorio, sin cambios
    yd = yb + 230
    t((900, yd), '1440×900: sin cambios (la barra lleva las teclas 1 a 4 impresas en cada ranura)', 22, GOLD, 'SemiBold')
    (fx, fy, fw, fh), _, _ = FRAMES['1440x900']
    desk = src.crop((325, 402, 705, 432))           # «Poderes · se activan con 1 y 2», medido en D142 por el color del título
    desk2 = src.crop((325, 591, 705, 623))          # «Munición especial · se carga con 3 y 4; la bala rasa es infinita»
    for i, c in enumerate((desk, desk2)):
        c = c.resize((c.width * 2, c.height * 2), Image.LANCZOS)
        im.paste(c, (900, yd + 40 + i * 80))
    # Tabla de textos
    yt = max(140 + 40 + 1688 + 40, yd + 330)
    t((40, yt), 'Textos (D148). Cambian con la forma del HUD: los del táctil salen donde se ven los 3 botones, (max-width: 699.98px), (max-height: 499.98px)', 24, GOLD, 'SemiBold')
    rows = [('Sección', 'Escritorio (sin cambios)', 'Táctil (390×844 y 844×390)', 'Líneas: 390 / 844')]
    for title in ('Poderes', 'Munición especial'):
        rows.append((title, KEYS[title], TOUCH[title].replace('**', ''),
                     f"{meas['390x844 ' + title]['lineas']} / {meas['844x390 ' + title]['lineas']}"))
    cx = [40, 300, 820, 2300]
    ty = yt + 50
    for i, r in enumerate(rows):
        for j, cell in enumerate(r):
            t((cx[j], ty), cell, 21 if i else 20, TXT if i else DIM, 'Medium' if i else 'SemiBold')
        ty += 44
    t((40, ty + 10), 'En negrita (600, --ink) los nombres de los botones tal como salen en pantalla (PW_SHORT): Viento y Pólvora. La munición no lleva nombre fijo en su botón (enseña la cargada), así que se dice «el botón de la munición», que es como empieza su aria-label.', 20, DIM)
    im = im.crop((0, 0, W, ty + 60))
    out = OUT / 'D148-tienda-pertrechos-tactil.png'
    im.save(out, optimize=True)
    for key in ('390x844', '844x390'):
        (OUT / f'D148-tienda-tactil-{key}.png').unlink()
    res = {'fuente': 'scripts/ux/tienda-tactil/lamina.py', 'base': {D142.name: sha(D142)}, 'capturas': {Path(os.environ['UX_D148_MOB']).name: sha(os.environ['UX_D148_MOB']), Path(os.environ['UX_D148_LAND']).name: sha(os.environ['UX_D148_LAND'])},
           'medidas': meas, 'lamina': {out.name: {'px': list(im.size), 'sha256': sha(out)}}}
    Path(__file__).with_name('medidas.json').write_text(json.dumps(res, ensure_ascii=False, indent=1) + '\n')
    print(json.dumps(res, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
