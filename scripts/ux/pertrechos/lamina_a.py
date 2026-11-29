#!/usr/bin/env python3
# Lámina A de la 1.4, el barco potenciado (D130 a D134; BACKLOG E21, AC-277; GDD §7b, «Qué debe comunicar», punto 1 y
# Q45). Sobre la escena «la mezcla con las familias» de qa:capture (el propio, 3 jugadores sin familia, británico y español,
# un pirata y un mercante), pinta los efectos de VFX-SPEC §17 y compone las placas y el HUD de la 1.4.
#   python3 -I scripts/ux/pertrechos/lamina_a.py [dir]   (entorno: comun.py)
# Escribe D130-barco-potenciado-1440x900.png, D130-barco-potenciado-390x844.png, D130-barco-potenciado-estados.png y,
# junto a este guion, medidas-a.json.
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))  # con -I el directorio del guion no entra en sys.path
import comun as C
import mundo as W
from hud import action_bar, mobile_buttons, plate_html, target_panel

HERE = Path(__file__).resolve().parent
D = C.Scene('desktop-mezcla', 6.20)
M = C.Scene('mobile-mezcla', 2.82)

# Quién lleva qué en la escena (AC-277: el propio, otro jugador con Viento, otro con Pólvora, un pirata, un mercante y un
# objetivo seleccionado). Velocidad: la máxima con Velas N1 y el Viento (GDD §7b), o la de siempre sin él
CAST = {
    'g-brig-none': dict(name='Invitado', rel='self', rank=1, powers={'wind', 'powder'}, ending=False, speed=15.0),
    'g-schooner-none': dict(name='Lucía', rel='player', rank=5, powers={'wind'}, ending=True, speed=18.75),
    'g-line-gb': dict(name='Capitana Morgana', rel='player', rank=5, powers={'wind'}, ending=False, speed=10.6),
    'g-frigate-es': dict(name='Rodrigo', rel='player', rank=5, powers={'powder'}, ending=False, speed=10.0),
    'g-pirate': dict(name='Pirata', rel='pirate', rank=0, powers=set(), ending=False, speed=0.0),
    'g-merchant': dict(name='Mercante', rel='merchant', rank=0, powers=set(), ending=False, speed=0.0),
}
# La franja blanca y la regala británicas son casco (_rim_mask = 1): el shader no las tiñe. En 2D se excluyen a mano (px
# del dispositivo; las regalas finas ya las quita la apertura de 1 px de mundo.sail_tint)
EXCLUDE = {('desktop', 'g-line-gb'): [[(548, 255), (838, 258), (838, 294), (548, 294)]],
           ('mobile', 'g-line-gb'): [[(100, 600), (420, 604), (420, 640), (100, 640)]]}


def world(scene: C.Scene, kind: str, cast: dict, base=None):
    a = C.arr(scene.im if base is None else base)
    water = C.water_mask(a)
    plates = [tuple(e['imagePx']['plate']) for e in scene.meta['elements']]
    for i, (eid, c) in enumerate(cast.items()):
        if c['speed'] or c['powers']:
            a = W.power_fx(a, water, scene, scene.ship(eid), c['powers'], c['speed'], c['ending'], seed=10 * i)
    for eid, c in cast.items():
        if 'wind' in c['powers']:
            k = C.SAIL_TINT_K * (C.BLINK_LOW if c['ending'] else 1)
            a, _ = W.sail_tint(a, scene, scene.ship(eid), k, EXCLUDE.get((kind, eid), []), plates)
    return a


def clean(im: Image.Image, scene: C.Scene, boxes_css):
    for (x, y, w, h) in boxes_css:
        d = scene.dpr
        im = C.fill_box(im, (x * d - 1, y * d - 1, (x + w) * d + 1, (y + h) * d + 1))
    return im


def plates_layer(scene: C.Scene, cast: dict, mobile: bool, dx=0.0, dy=0.0):
    out = ''
    for eid, c in cast.items():
        x, y, w, h = scene.el[eid]['plate']
        out += plate_html(c['name'], c['rel'], c['rank'], c['powers'], c['ending'], mobile, x - dx, y - dy, off=True)
    return out


def full_desktop(a):
    im = C.img(a)
    s = D.ship('g-pirate')
    im = W.target_ring(im, D, s, 11.0)
    self_s = D.ship('g-brig-none')  # alcance (VFX-SPEC §11): pirata a 154 m, fuera de los 60 m de N1
    W.ring(im, self_s['cx'], self_s['cy'], 60 * 6.2, 60 * 6.2 * C.S55, '#F5F1E6', 1.5, dashes=int(2 * math.pi * 60 / 8), fill=0.25,
           outline=False, alpha=0.25)
    im = clean(im, D, [e['plate'] for e in D.meta['elements']] + [(552, 808, 336, 76)])
    bg = C.TMP / 'a-desk.png'
    im.save(bg)
    body = (f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:1440px;height:900px">'
            + plates_layer(D, CAST, False)
            + target_panel('Pirata', 'pirate', 'Pirata · hostil', '154 m', False, False)
            + action_bar(wind=('active', 11, 0), powder=('active', 7, 2), calibrated=('loaded', 13), light=('ready', 20)))
    return C.render(body, 1440, 900, 1, 'a-full-desk')


def full_mobile(a):
    im = C.img(a)
    s = M.ship('g-pirate')
    im = W.target_ring(im, M, s, 11.0)
    im = clean(im, M, [e['plate'] for e in M.meta['elements']])
    bg = C.TMP / 'a-mob.png'
    im.save(bg)
    body = (f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:390px;height:844px">'
            + plates_layer(M, CAST, True)
            + '<div class="m">' + target_panel('Pirata', 'pirate', 'Pirata · hostil', '154 m', False, True)
            + mobile_buttons(wind=('active', 11, 0), powder=('active', 7, 2), ammo=('calibrated', 13)) + '</div>')
    return C.render(body, 390, 844, 2, 'a-full-mob')


# ---------------------------------------------------------------- hoja de estados
STATES = [('Sin poder', set(), False), ('Viento a favor', {'wind'}, False), ('Pólvora fina', {'powder'}, False),
          ('Los 2', {'wind', 'powder'}, False), ('Viento, últimos 3 s', {'wind'}, True)]
SHIPS = [('g-schooner-none', 'Sin familia · Goleta (Lucía)', (100, 150, 410, 330), (0, 372, 132, 492)),
         ('g-line-gb', 'Británica · Navío (Capitana Morgana)', (500, 110, 900, 362), (28, 232, 232, 372)),
         ('g-frigate-es', 'Española · Fragata (Rodrigo)', (1035, 420, 1325, 712), (0, 494, 142, 656))]


def crop_states(scene: C.Scene, kind: str, alt_hull=False):
    """{(eid, estado): (Image, caja css)}: el barco solo, navegando, con cada estado."""
    out = {}
    for eid, _, dbox, mbox in SHIPS:
        box = dbox if kind == 'desktop' else mbox
        base = dict(CAST[eid])
        for label, pw, end in STATES:
            c = dict(base, powers=pw, ending=end)
            a = world(scene, kind, {eid: c})
            im = C.img(a)
            d = scene.dpr
            im = clean(im, scene, [scene.el[eid]['plate']])
            out[(eid, label)] = (im.crop((box[0] * d, box[1] * d, box[2] * d, box[3] * d)), box)
        if alt_hull:
            a = C.arr(scene.im)
            water = C.water_mask(a)
            s = scene.ship(eid)
            a = W.power_fx(a, water, scene, s, {'wind'}, base['speed'], False, seed=4)
            a = W.hull_tint(a, scene, s, C.SAIL_TINT_K, water, [tuple(scene.el[eid]['imagePx']['plate'])])
            im = clean(C.img(a), scene, [scene.el[eid]['plate']])
            d = scene.dpr
            out[(eid, 'alt')] = (im.crop((box[0] * d, box[1] * d, box[2] * d, box[3] * d)), box)
    return out


def measure_changes(scene: C.Scene, kind: str):
    """Por barco y estado: px de pantalla (CSS) que cambian con ΔE76 ≥ 15 y con |ΔL*| ≥ 10 frente a «Sin poder», dentro de
    la caja del barco ampliada 3 m (halo, brasas y velas; sin la estela). Es la medida de «se ve a 1,0×»."""
    res = {}
    for eid, _, _, _ in SHIPS:
        base_c = dict(CAST[eid])
        s = scene.ship(eid)
        ref = C.lab_img(world(scene, kind, {eid: dict(base_c, powers=set(), ending=False)}))
        r = (s['L'] / 2 + 6) * scene.ppm * scene.dpr
        cx, cy = s['cx'] * scene.dpr, s['cy'] * scene.dpr
        x0, x1 = int(max(0, cx - r)), int(min(ref.shape[1], cx + r))
        y0, y1 = int(max(0, cy - r * C.S55 - 30 * scene.dpr)), int(min(ref.shape[0], cy + r * C.S55))
        for label, pw, end in STATES[1:]:
            lab = C.lab_img(world(scene, kind, {eid: dict(base_c, powers=pw, ending=end)}))
            dE = np.linalg.norm(lab[y0:y1, x0:x1] - ref[y0:y1, x0:x1], axis=-1)
            dL = np.abs(lab[y0:y1, x0:x1, 0] - ref[y0:y1, x0:x1, 0])
            k = scene.dpr ** 2
            res[f'{eid} · {label}'] = {'px_dE15': int((dE >= 15).sum() / k), 'px_dL10': int((dL >= 10).sum() / k)}
    return res


def sheet(full_d, full_m, cd, cm):
    W_ = 2160
    h2 = lambda t, y: f'<div class="abs" style="left:32px;top:{y}px;font-size:26px;font-weight:700;color:#FFD166">{t}</div>'
    note = lambda t, x, y, w=900, size=15, color='#A9B8C2': f'<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;font-size:{size}px;line-height:1.4;color:{color}">{t}</div>'
    b = ('<div class="abs" style="left:0;top:0;width:2160px;height:96px;background:#0B1A24"></div>'
         '<div class="abs" style="left:32px;top:16px;font-size:32px;font-weight:700;color:#F5F1E6">Lámina A · El barco potenciado (1.4) · D130 a D134</div>'
         '<div class="abs" style="left:32px;top:60px;font-size:15px;color:#A9B8C2">ART-DIRECTION «Pertrechos (1.4)» · VFX-SPEC §17 · BACKLOG E21, AC-277 · GDD §7b punto 1 y Q45 · '
         'escena «la mezcla con las familias» de qa:capture, 1,0× con Cañones N1 · fuente: scripts/ux/pertrechos/lamina_a.py</div>')
    y = 124
    b += h2('1 · Q45, el «otro color» del Viento: propuesta frente a la alternativa', y)
    y += 44
    b += note('<b style="color:#F5F1E6">Propuesta de ux (D130):</b> el Viento a favor tiñe <b style="color:#3FE0D0">las velas de turquesa #3FE0D0</b>, con su luminancia (el valor de vela de AD-10 no cambia: '
              'L* 86,8 → 86,8), y lo rodea un halo turquesa en el agua. El casco, la franja, la bandera, el gallardete y la placa no cambian, así que la familia y la relación se leen igual. '
              '<b style="color:#F5F1E6">Alternativa (lo literal):</b> el casco entero teñido. Las 3 familias quedan del mismo verde: la española deja de ser roja y la británica de ser azul marino '
              '(ΔE76 entre familias, abajo). Lo decide Jonattan.', 32, y, 2080, 16)
    y += 74
    cols = [('Sin poder', 'Sin poder'), ('Propuesta: velas turquesa + halo', 'Viento a favor'), ('Alternativa: casco entero teñido', 'alt')]
    x0 = 32
    rowh = 0
    for j, (title, key) in enumerate(cols):
        b += note(f'<b style="color:#F5F1E6">{title}</b>', x0 + j * 700, y, 680, 16)
    y += 28
    for eid, label, dbox, _ in SHIPS:
        w, h = dbox[2] - dbox[0], dbox[3] - dbox[1]
        for j, (title, key) in enumerate(cols):
            im, box = cd[(eid, key)]
            p = C.TMP / f'q45-{eid}-{j}.png'
            im.save(p)
            x = x0 + j * 700
            b += f'<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;height:{h}px;overflow:hidden;border-radius:6px"><img class="abs" src="{p.as_uri()}" style="left:0;top:0">'
            b += plates_layer(D, {eid: dict(CAST[eid], powers=(set() if key == 'Sin poder' else {'wind'}), ending=False)}, False, box[0], box[1]) + '</div>'
        b += note(label, x0 + 2 * 700 + w + 12, y + 8, 240, 14)
        y += h + 14
    y += 10
    b += note(Q45_TABLE, 32, y, 2080, 15)
    y += 150
    b += h2('2 · Los 5 estados en las 3 familias, a 1,0× (escritorio 1440×900, px reales)', y)
    y += 48
    for j, (label, _, _) in enumerate(STATES):
        b += note(f'<b style="color:#F5F1E6">{label}</b>', 32 + j * 420, y, 400, 16)
    y += 28
    for eid, label, dbox, _ in SHIPS:
        w, h = dbox[2] - dbox[0], dbox[3] - dbox[1]
        for j, (st, pw, end) in enumerate(STATES):
            im, box = cd[(eid, st)]
            p = C.TMP / f'st-d-{eid}-{j}.png'
            im.save(p)
            x = 32 + j * 420
            b += f'<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;height:{h}px;overflow:hidden;border-radius:6px"><img class="abs" src="{p.as_uri()}" style="left:0;top:0">'
            b += plates_layer(D, {eid: dict(CAST[eid], powers=pw, ending=end)}, False, box[0], box[1]) + '</div>'
        y += h + 12
    y += 8
    b += h2('3 · Lo mismo en 390×844 (DPR 2, px reales del teléfono) y en escala de grises (L*)', y)
    y += 48
    gy = y
    for eid, label, _, mbox in SHIPS:
        w, h = (mbox[2] - mbox[0]) * 2, (mbox[3] - mbox[1]) * 2
        for j, (st, pw, end) in enumerate(STATES):
            im, box = cm[(eid, st)]
            for g in (0, 1):
                p = C.TMP / f'st-m-{eid}-{j}-{g}.png'
                (C.gray(im) if g else im).save(p)
                x = 32 + j * 420 + g * 0
                yy = y if not g else y
                if g:
                    continue
                b += f'<div class="abs" style="left:{x}px;top:{yy}px;width:{w}px;height:{h}px;overflow:hidden;border-radius:6px"><img class="abs" src="{p.as_uri()}" style="left:0;top:0;width:{w}px;height:{h}px">'
                b += f'<div class="abs" style="left:0;top:0;width:{w // 2}px;height:{h // 2}px;zoom:2">' + plates_layer(M, {eid: dict(CAST[eid], powers=pw, ending=end)}, True, box[0], box[1]) + '</div></div>'
        y += (mbox[3] - mbox[1]) * 2 + 12
    # grises: escritorio
    y += 8
    b += note('<b style="color:#F5F1E6">En grises (L*), escritorio:</b> el Viento se distingue por las ráfagas y por el halo claro; la Pólvora, por las brasas y un halo más oscuro (L* 69 frente a 81); '
              'las velas turquesa no cambian de valor, así que la familia, la relación y la clase se leen igual que sin poder. La placa dice cuál en los 2 casos.', 32, y, 2080, 15)
    y += 52
    for eid, label, dbox, _ in SHIPS:
        w, h = dbox[2] - dbox[0], dbox[3] - dbox[1]
        for j, (st, pw, end) in enumerate(STATES):
            im, box = cd[(eid, st)]
            gp = C.TMP / f'st-dg-{eid}-{j}.png'
            # la placa se compone antes del gris: se renderiza aparte y se pasa a L*
            b += f'<div class="abs" data-gray="1" style="left:{32 + j * 420}px;top:{y}px;width:{w}px;height:{h}px;overflow:hidden;border-radius:6px;filter:grayscale(1)"><img class="abs" src="{gp.as_uri()}" style="left:0;top:0">'
            C.gray(im).save(gp)
            b += plates_layer(D, {eid: dict(CAST[eid], powers=pw, ending=end)}, False, box[0], box[1]) + '</div>'
        y += h + 12
    y += 8
    b += h2('4 · Las 2 pantallas en grises (L*)', y)
    y += 48
    gd = C.TMP / 'a-full-desk-g.png'
    C.gray(full_d).resize((1440 * 2 // 3, 900 * 2 // 3), Image.LANCZOS).save(gd)
    gm = C.TMP / 'a-full-mob-g.png'
    C.gray(full_m).resize((390 * 600 // 844, 600), Image.LANCZOS).save(gm)
    b += f'<img class="abs" src="{gd.as_uri()}" style="left:32px;top:{y}px;width:960px;height:600px;border-radius:6px">'
    b += f'<img class="abs" src="{gm.as_uri()}" style="left:1012px;top:{y}px;width:{390 * 600 // 844}px;height:600px;border-radius:6px">'
    b += note(LEGEND, 1320, y, 800, 15)
    y += 620
    return C.render(b, W_, y + 24, 1, 'a-sheet', '#06111A')


def q45_numbers():
    """ΔE76 entre los cascos de las familias, sin tinte y con el casco teñido (k 0,70, la mezcla de la propuesta)."""
    import itertools
    fam = {'española': '#9B2A1E', 'británica': '#1E3557', 'sin familia': '#4A2F1C'}
    tinted = {}
    for k, h in fam.items():
        c = np.array(C.hx(h)) / 255.0
        t = C.tint_sails(c[None, None, :], np.ones((1, 1)), C.PW['wind'], C.SAIL_TINT_K)[0, 0]
        tinted[k] = t
    out = {}
    for a_, b_ in itertools.combinations(fam, 2):
        la = C.lab_img(np.array(C.hx(fam[a_]))[None, None, :] / 255.0)[0, 0]
        lb = C.lab_img(np.array(C.hx(fam[b_]))[None, None, :] / 255.0)[0, 0]
        ta = C.lab_img(tinted[a_][None, None, :])[0, 0]
        tb = C.lab_img(tinted[b_][None, None, :])[0, 0]
        out[f'{a_} – {b_}'] = {'sin_tinte': round(float(np.linalg.norm(la - lb)), 1), 'casco_teñido': round(float(np.linalg.norm(ta - tb)), 1)}
    sail = np.array(C.hx('#E0D9C9')) / 255.0
    st = C.tint_sails(sail[None, None, :], np.ones((1, 1)), C.PW['wind'], C.SAIL_TINT_K)[0, 0]
    ls, lt = C.lab_img(sail[None, None, :])[0, 0], C.lab_img(st[None, None, :])[0, 0]
    out['vela media #E0D9C9 → teñida'] = {'L_antes': round(float(ls[0]), 1), 'L_después': round(float(lt[0]), 1),
                                          'dE76': round(float(np.linalg.norm(ls - lt)), 1),
                                          'hex': '#%02X%02X%02X' % tuple(int(round(v * 255)) for v in st)}
    return out


if __name__ == '__main__':
    q = q45_numbers()
    pairs = [k for k in q if '–' in k]
    Q45_TABLE = ('<b style="color:#F5F1E6">ΔE76 entre los cascos de las familias</b> (Lab D65; `pal.py`): ' +
                 ' · '.join(f'{k}: {q[k]["sin_tinte"]} sin tinte → <b style="color:#FF7A7A">{q[k]["casco_teñido"]}</b> con el casco teñido' for k in pairs) +
                 f'. <b style="color:#F5F1E6">Vela media</b> {q["vela media #E0D9C9 → teñida"]["hex"]}: L* {q["vela media #E0D9C9 → teñida"]["L_antes"]} → {q["vela media #E0D9C9 → teñida"]["L_después"]} '
                 f'(ΔE76 {q["vela media #E0D9C9 → teñida"]["dE76"]} de color, 0 de valor). Con el casco teñido, «sin familia», «británica» y «española» se separan solo por la luminancia, '
                 'que es lo que ya queda en grises: en color se pierde lo que dice AC-194 (c). Con las velas, el casco no se toca (ΔE76 0).')
    LEGEND = ('<b style="color:#F5F1E6">Qué hay en la escena</b> (AC-277): el propio (Bergantín sin familia) con los 2 poderes; Lucía (Goleta sin familia) con el Viento en sus últimos 3 s, '
              'en la fase apagada del parpadeo de 2 Hz; Capitana Morgana (Navío británico) con el Viento; Rodrigo (Fragata española) con la Pólvora; el pirata, seleccionado como objetivo, '
              'y el mercante. Los barcos con Viento navegan a su máxima con Velas N1 × 1,25 (15, 18,75 y 10,6 m/s); Rodrigo, a 10 m/s; el pirata y el mercante, parados.<br><br>'
              '<b style="color:#F5F1E6">Cómo se lee cada poder</b>: Viento = velas turquesa, halo turquesa ceñido al casco, ráfagas que quedan atrás y estela teñida. '
              'Pólvora = halo ascua #FF8A3D y brasas que saltan de las portas. Los 2 = halo ascua por dentro y turquesa por fuera. Últimos 3 s = todo parpadea a 2 Hz (aquí, la fase al 25 %). '
              'En la placa, una 3.ª fila con el icono de cada poder activo (D134).')
    globals()['Q45_TABLE'] = Q45_TABLE
    globals()['LEGEND'] = LEGEND
    ad = world(D, 'desktop', CAST)
    am = world(M, 'mobile', CAST)
    fd = full_desktop(ad)
    fm = full_mobile(am)
    C.save(fd, 'D130-barco-potenciado-1440x900.png')
    C.save(fm, 'D130-barco-potenciado-390x844.png')
    cd = crop_states(D, 'desktop', alt_hull=True)
    cm = crop_states(M, 'mobile')
    sh = sheet(fd, fm, cd, cm)
    C.save(sh, 'D130-barco-potenciado-estados.png')
    meas = {'q45': q, 'cambio_por_estado_escritorio': measure_changes(D, 'desktop'), 'cambio_por_estado_390x844': measure_changes(M, 'mobile')}
    (HERE / 'medidas-a.json').write_text(json.dumps(meas, ensure_ascii=False, indent=1))
    print(json.dumps(meas, ensure_ascii=False, indent=1))
