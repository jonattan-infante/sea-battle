#!/usr/bin/env python3
# Láminas C y D de la 1.4: el HUD de escritorio y el de móvil (D136 a D141; BACKLOG E21, AC-271, AC-273, AC-274, AC-276 y
# AC-279; GDD §7b, «Qué debe comunicar», puntos 4 a 7). Fondo: las capturas de «la marca de peligro» de qa:capture en los 3
# tamaños (barco propio en el centro, la Cañonera seleccionada a 55 m, con Cañones N1); de ellas se quitan el aviso «Zona
# segura», la pista y la placa propia, y se compone el HUD nuevo. Solo vale el HUD: la escena es la del escenario de capturas.
#   python3 -I scripts/ux/pertrechos/lamina_cd.py [dir]   (entorno: comun.py; UX_CAPS con *-danger-mark.png)
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import comun as C
import mundo as W
from hud import action_bar, mobile_buttons, plate_html, pw_slot, m_pw, target_panel, toast_ammo_out, toast_reject

HERE = Path(__file__).resolve().parent
DK = C.manual_scene(C.CAPS / 'desktop-danger-mark.png', 1, 6.20)
MB = C.manual_scene(C.CAPS / 'mobile-danger-mark.png', 2, 2.82)
LD = C.manual_scene(C.CAPS / 'landscape-danger-mark.png', 2, 2.82)
# La Balandra propia, con rumbo ≈ 150° (proa arriba a la derecha) y su caja en px del dispositivo
OWN = {'d': C.own_ship(DK, 'sloop', 150, (650, 378, 140, 120)), 'm': C.own_ship(MB, 'sloop', 150, (326, 776, 132, 112)),
       'l': C.own_ship(LD, 'sloop', 150, (766, 316, 152, 128))}
# Bloques del HUD de la captura que se quitan (px CSS): el aviso «Zona segura», la pista y la placa propia (medida en la captura)
REMOVE = {'d': dict(zone=(540, 96, 360, 36), hint=(588, 712, 264, 41), plate=(662, 498, 116, 35), plate_c=(720, 498)),
          'm': dict(zone=(16, 156, 358, 36), hint=(16, 604, 358, 41), plate=(142.5, 444, 104.5, 35), plate_c=(195, 444)),
          'l': dict(zone=(272, 12, 300, 36), hint=(310, 65, 224, 38), plate=(369.5, 222, 104.5, 35), plate_c=(422, 222))}
CANNON = [('bomb', 13), ('skull', 17)]
CANNON_M = [('bomb', 9), ('skull', 13)]


def base(kind, sc, own_powers, ligera=False):
    im = sc.im.copy()
    r = REMOVE[kind]
    for k in ('zone', 'hint'):
        x, y, w, h = r[k]
        x, y, w, h = x - 2, y - 2, w + 4, h + 4  # el borde de 1 px del panel y su antialias
        im = C.unveil(im, (x * sc.dpr, y * sc.dpr, w * sc.dpr, h * sc.dpr), sc.dpr)
    a = C.arr(im)
    s = OWN[kind]
    if ligera:  # el círculo pasa a 75 m (N1 con la Bala ligera) y queda un anillo fantasma a los 60 m de siempre (D140)
        cx, cy = s['cx'] * sc.dpr, s['cy'] * sc.dpr
        a = C.erase_ring(a, cx, cy, 60 * sc.ppm * sc.dpr, 60 * sc.ppm * C.S55 * sc.dpr)
    water = C.water_mask(a)
    if own_powers:
        a = W.power_fx(a, water, sc, s, own_powers, 0.0)
        if 'wind' in own_powers:
            a, _ = W.sail_tint(a, sc, s, C.SAIL_TINT_K, [], [])
    im = C.img(a)
    x, y, w, h = r['plate']
    im = C.fill_box(im, (x * sc.dpr - 1, y * sc.dpr - 1, (x + w) * sc.dpr + 1, (y + h) * sc.dpr + 1))
    if ligera:
        cx, cy = s['cx'] * sc.dpr, s['cy'] * sc.dpr
        d = sc.dpr
        W.ring(im, cx, cy, 60 * sc.ppm * d, 60 * sc.ppm * C.S55 * d, '#F5F1E6', 1 * d, outline=False, alpha=0.30)
        W.ring(im, cx, cy, 75 * sc.ppm * d, 75 * sc.ppm * C.S55 * d, '#3DDC97', 1.5 * d, dashes=int(2 * math.pi * 75 / 4), fill=0.5,
               outline=False, alpha=0.45)
    return im


def own_plate(kind, powers, ending, ammo, n, mobile):
    cx, cy = REMOVE[kind]['plate_c']
    return plate_html('Invitado 3U4I' if kind == 'd' else ('Invitado OCRO' if kind == 'm' else 'Invitado SRP9'), 'self', 1, powers, ending,
                      mobile, cx, cy, off=False, ammo=ammo, ammo_n=n, center=True, shield=1)


def screen_desktop(state):
    """state 1 = AC-276 (Viento activo, Pólvora en enfriamiento, calibrada cargada con 13); 2 = AC-279 y AC-271 (Viento en
    sus últimos 3 s, se acabó la calibrada y va cargada la ligera, con su círculo)."""
    lig = state == 2
    im = base('d', DK, {'wind'}, ligera=lig)
    bg = C.TMP / f'c{state}.png'
    im.save(bg)
    if state == 1:
        bar = action_bar(wind=('active', 9, 2), powder=('cooldown', 27, 1, 18 / 45), calibrated=('loaded', 13), light=('ready', 20))
        plate = own_plate('d', {'wind'}, False, 'calibrated', 13, False)
        toasts = ''
        tp = target_panel('Cañonera pirata', 'pirate', 'Demasiado fuerte para tu barco', '55 m', True, False, danger=True, icons=CANNON)
    else:
        bar = action_bar(wind=('ending', 2, 2), powder=('cooldown', 21, 1, 24 / 45), calibrated=('ammo-empty',), light=('loaded', 20))
        plate = own_plate('d', {'wind'}, True, 'light', 20, False)
        toasts = f'<div class="hud-toasts">{toast_ammo_out("calibrated")}</div>'
        tp = target_panel('Cañonera pirata', 'pirate', 'Demasiado fuerte para tu barco', '55 m', True, False, ammo_icon='light', danger=True, icons=CANNON)
    body = f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:1440px;height:900px">' + plate + tp + toasts + bar
    return C.render(body, 1440, 900, 1, f'c-full-{state}')


def screen_mobile(kind):
    sc = MB if kind == 'm' else LD
    w, h = (390, 844) if kind == 'm' else (844, 390)
    im = base(kind, sc, {'wind'})
    bg = C.TMP / f'd-{kind}.png'
    im.save(bg)
    scope = 'm' if kind == 'm' else 'l'
    body = (f'<img class="abs" src="{bg.as_uri()}" style="left:0;top:0;width:{w}px;height:{h}px">'
            + own_plate(kind, {'wind'}, False, 'calibrated', 13, True)
            + f'<div class="{scope}">'
            + target_panel('Cañonera pirata', 'pirate', 'Demasiado fuerte para tu barco', '55 m', True, True, danger=True, icons=CANNON_M)
            + mobile_buttons(wind=('active', 9, 2), powder=('cooldown', 27, 1, 0.4), ammo=('calibrated', 13)) + '</div>')
    return C.render(body, w, h, 2, f'd-full-{kind}')


# ---------------------------------------------------------------- medida de las cajas táctiles (AC-80, AC-274)
MEASURE_JS = """
<script>
window.addEventListener('load', () => {
  for (const page of document.querySelectorAll('[data-page]')) {
    const o = page.getBoundingClientRect();
    const R = [...page.querySelectorAll('[data-box]')].map(e => { const r = e.getBoundingClientRect(); return {id: e.dataset.box, x: r.x - o.x, y: r.y - o.y, w: r.width, h: r.height, touch: e.dataset.touch === '1'}; });
    const out = []; let fails = 0, minGap = 1e9, pair = '';
    for (const r of R) if (r.touch) { const ok = r.w >= 48 && r.h >= 48; if (!ok) fails++; out.push(`${r.id}: ${r.w} × ${r.h} en (${r.x}, ${r.y}) ${ok ? '✓' : '✗'}`); }
    for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
      const a = R[i], b = R[j];
      const dx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), 0), dy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h), 0);
      const overlap = dx === 0 && dy === 0, gap = Math.max(dx, dy);
      if (overlap) { fails++; out.push(`✗ SOLAPE ${a.id} con ${b.id}`); }
      if ((a.touch || b.touch) && !overlap && gap < minGap) { minGap = gap; pair = `${a.id} – ${b.id}`; }
      if ((a.touch || b.touch) && !overlap && gap < 8) { fails++; out.push(`✗ ${a.id} a ${gap} px de ${b.id}`); }
    }
    out.push(`Separación mínima de un botón con otra caja: ${minGap} px (${pair})`);
    out.push(fails ? `FALLA: ${fails}` : 'AC-80: ≥ 48 × 48, a ≥ 8 px y sin solapes ✓');
    page.querySelector('pre').textContent = out.join('\\n');
  }
});
</script>"""


def geometry_page(kind):
    """Las cajas de 390×844 o de 844×390 con sus etiquetas, medidas en la página por getBoundingClientRect."""
    w, h = (390, 844) if kind == 'm' else (844, 390)
    scope = 'm' if kind == 'm' else 'l'
    boxes = {  # px CSS de §12.2, §12.3, §20.1 y D141 (el modelo de cajas; la página las mide)
        'm': [('Barra superior', 0, 0, 390, 52, 0), ('Objetivo (70)', 16, 60, 262, 70, 0), ('Minimapa', 286, 60, 88, 88, 0),
              ('Opciones', 16, 704, 52, 52, 1), ('Viento', 80, 704, 52, 52, 1), ('Pólvora', 140, 704, 52, 52, 1), ('Munición', 200, 704, 52, 52, 1),
              ('Puerto', 16, 776, 52, 52, 1), ('Objetivo (botón)', 234, 776, 52, 52, 1), ('Reparar', 322, 684, 52, 52, 1), ('Atacar', 302, 756, 72, 72, 1),
              ('Centrar (vista libre)', 322, 616, 52, 52, 1)],
        'l': [('Vida', 12, 12, 252, 44, 0), ('Objetivo (70)', 12, 64, 252, 70, 0), ('Oro', 672, 12, 80, 40, 0), ('Minimapa', 760, 12, 72, 72, 0),
              ('Opciones', 12, 266, 52, 52, 1), ('Puerto', 12, 326, 52, 52, 1), ('Viento', 76, 326, 52, 52, 1), ('Pólvora', 136, 326, 52, 52, 1),
              ('Munición', 196, 326, 52, 52, 1), ('Objetivo (botón)', 684, 326, 52, 52, 1), ('Reparar', 768, 238, 52, 52, 1), ('Atacar', 748, 306, 72, 72, 1),
              ('Centrar (vista libre)', 704, 238, 52, 52, 1)],
    }[kind]
    b = f'<div class="abs" data-page="{kind}" style="left:0;top:0;width:{w}px;height:{h}px;background:#1A5F86">'
    for name, x, y, bw, bh, t in boxes:
        col = '#FFD166' if name in ('Viento', 'Pólvora', 'Munición') else ('#F5F1E6' if t else '#6CC3F5')
        b += (f'<div class="abs" data-box="{name}" data-touch="{t}" style="left:{x}px;top:{y}px;width:{bw}px;height:{bh}px;border:1.5px solid {col};'
              f'background:{col}22;border-radius:{12 if t else 4}px;font-size:9px;line-height:11px;color:{col};padding:2px;overflow:hidden">{name}</div>')
    # la zona central libre del apaisado (entre las 2 columnas, §12.3)
    if kind == 'l':
        b += '<div class="abs" style="left:264px;top:0;width:316px;height:390px;border-left:1px dashed #3DDC97;border-right:1px dashed #3DDC97"></div>'
        b += '<div class="abs" style="left:300px;top:366px;width:250px;font-size:11px;color:#3DDC97;text-align:center">Centro libre para el juego (x 264 a 580)</div>'
    b += f'<pre class="abs" style="left:{8 if kind == "m" else 272}px;top:{250 if kind == "m" else 8}px;width:{374 if kind == "m" else 300}px;font:600 10px/13px Barlow;color:#F5F1E6;white-space:pre-wrap;background:#07121BCC;padding:6px;border-radius:6px"></pre></div>'
    return b


# ---------------------------------------------------------------- hojas de estados
def sheet_c(full1, full2):
    W_ = 1950
    T = lambda t, x, y, size=15, color='#F5F1E6', w=900, weight=600: f'<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;font-size:{size}px;font-weight:{weight};line-height:1.4;color:{color}">{t}</div>'
    b = ('<div class="abs" style="left:0;top:0;width:1950px;height:84px;background:#0B1A24"></div>'
         + T('Lámina C · HUD de escritorio de los pertrechos (1.4) · D136 a D140', 24, 14, 28, weight=700)
         + T('ART-DIRECTION «Pertrechos (1.4)» · BACKLOG E21, AC-271, AC-273, AC-276 y AC-279 · px CSS a 1440×900 · fuente: scripts/ux/pertrechos/lamina_cd.py', 24, 52, 13, '#A9B8C2', 1900, 500))
    y = 104
    b += T('1 · La barra de acciones: 604 × 76 en (418, 808). Las 5 de hoy se corren 134 px a la izquierda; las 4 nuevas, tras un separador de 2 px', 24, y, 18, '#FFD166', 1900, 700)
    y += 34
    bar = action_bar(wind=('ready', 1), powder=('ready', 1), calibrated=('ready', 20), light=('ready', 20))
    b += f'<div class="abs" style="left:24px;top:{y}px;width:1440px;height:110px;background:#1A5F86;border-radius:6px;zoom:1"><div style="position:absolute;left:0;top:0;width:1440px;height:110px">{bar.replace("hud-actions", "hud-actions", 1)}</div></div>'
    xs = [431, 495, 559, 623, 687, 761, 825, 889, 953]
    for xx in xs:  # la x de cada ranura (px CSS de 1440 × 900), centrada bajo ella; el separador va en 751
        b += f'<div class="abs" style="left:{24 + xx - 4}px;top:{y + 112}px;width:64px;text-align:center;font-size:11px;color:#A9B8C2">x {xx}</div>'
    b += f'<div class="abs" style="left:{24 + 735}px;top:{y + 126}px;width:34px;text-align:center;font-size:10px;color:#A9B8C2">751</div>'
    b += T('Bienvenida (1.4): 1 carga de cada poder y 20 andanadas de cada munición. Así se ve la barra al entrar.', 24 + 1460, y + 10, 13, '#A9B8C2', 420, 500)
    y += 150
    b += T('2 · Los estados de cada ranura (en color y en grises): se distinguen por el borde, la cuenta y la pastilla de cargas, no solo por el color', 24, y, 18, '#FFD166', 1900, 700)
    y += 36
    rows = [
        ('wind', '1', [('Lista', ('ready', 3)), ('Activa · 12 s', ('active', 12, 2)), ('Últimos 3 s', ('ending', 2, 2)), ('Enfriamiento · 27 s', ('cooldown', 27, 2, 18 / 45)), ('Sin cargas', ('empty',))]),
        ('powder', '2', [('Lista', ('ready', 1)), ('Activa · 9 s', ('active', 9, 0)), ('Últimos 3 s', ('ending', 3, 0)), ('Enfriamiento · 30 s', ('cooldown', 30, 0, 15 / 45)), ('Sin cargas', ('empty',))]),
        ('calibrated', '3', [('Lista', ('ready', 20)), ('Cargada · 13', ('loaded', 13)), ('', None), ('', None), ('Sin cargas', ('ammo-empty',))]),
        ('light', '4', [('Lista', ('ready', 87)), ('Cargada · 100', ('loaded', 100)), ('', None), ('', None), ('Sin cargas', ('ammo-empty',))]),
    ]
    for g in (0, 1):
        x0 = 24 + g * 960
        b += T('En color' if not g else 'En grises (filtro de luminancia)', x0, y, 14, '#A9B8C2', 400, 600)
        for j, (lab, _) in enumerate(rows[0][2]):
            b += T(lab if j != 1 else 'Activa / cargada', x0 + 150 + j * 150, y + 22, 12, '#A9B8C2', 140, 500)
    y += 48
    for kind, key, states in rows:
        for g in (0, 1):
            x0 = 24 + g * 960
            b += T(C.NAMES[kind] + f' ({key})', x0, y + 20, 14, '#F5F1E6', 140, 600)
            for j, (lab, st) in enumerate(states):
                if st is None:
                    continue
                flt = 'filter:grayscale(1);' if g else ''
                b += f'<div class="abs" style="left:{x0 + 150 + j * 150}px;top:{y}px;width:80px;height:72px;background:#0B1A24;border-radius:8px;{flt}"><div style="position:absolute;left:12px;top:8px">{pw_slot(kind, key, st)}</div></div>'
        y += 86
    b += T('Atributos para el e2e: <code>data-pertrecho</code>, <code>data-stock</code>; poderes: <code>data-power-state="active"</code> + <code>data-power-seconds</code> (+ <code>data-power-ending</code> en los últimos 3 s), '
           '<code>data-power-block="cooldown"|"empty"</code> con <code>aria-disabled="true"</code>; munición: <code>aria-pressed="true"</code> + <code>data-ammo-loaded</code>. '
           'El <code>title</code> dice el motivo: «Viento a favor: listo en 27 s», «Sin cargas de Viento: cómpralas en el puerto», «Sin Bala calibrada: cómprala en el puerto».', 24, y, 13, '#A9B8C2', 1900, 500)
    y += 60
    b += T('3 · La munición junto al barco (D138), los avisos (D139) y el círculo con la Bala ligera (D140)', 24, y, 18, '#FFD166', 1900, 700)
    y += 36
    sw = '<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;height:{h}px;background:#1A5F86;border-radius:6px"></div>'
    labels = [('Rasa: sin pastilla; la recarga en oro', None, 0), ('Calibrada: recarga hielo y pastilla «13»', 'calibrated', 13), ('Ligera: recarga orquídea y pastilla «20»', 'light', 20)]
    for j, (lab, am, n) in enumerate(labels):
        x = 24 + j * 330
        b += sw.format(x=x, y=y, w=310, h=96)
        b += T(lab, x + 10, y + 6, 12, '#F5F1E6', 300, 600)
        p = plate_html('Invitado', 'self', 1, set(), False, False, 0, 0, ammo=am, ammo_n=n, reload=0.62)
        if am:
            p = p.replace('data-relation="self"', f'data-relation="self" data-ammo="{am}"', 1) if 'data-ammo=' not in p.split('>')[0] else p
        b += f'<div class="abs" style="left:{x + 110}px;top:{y + 40}px;width:200px;height:50px">{p}</div>'
    x = 24 + 3 * 330
    b += sw.format(x=x, y=y, w=860, h=96)
    b += f'<div class="abs hud-toasts" style="left:{x + 10}px;top:{y + 8}px;transform:none;width:360px;position:absolute">{toast_ammo_out("calibrated")}{toast_ammo_out("light")}</div>'
    b += f'<div class="abs hud-toasts" style="left:{x + 380}px;top:{y + 8}px;transform:none;width:470px;position:absolute">{toast_reject("Viento a favor: listo en 27 s", "wind")}{toast_reject("Sin cargas de Pólvora: cómpralas en el puerto", "powder")}</div>'
    y += 112
    b += T('El círculo de alcance con la Bala ligera (Cañones N3, 5,04 px/m): el de siempre a 80 m queda como anillo fantasma (1 px, hueso al 30 %) y el efectivo, a 95 m, lleva el patrón de siempre (en alcance: verde 2 m / 2 m; fuera: hueso 2 / 6). '
           'Con la rasa o la calibrada, solo el de 80 m. En el panel del objetivo, el icono de la ligera va tras la distancia mientras esté cargada.', 24, y, 13, '#A9B8C2', 1900, 500)
    y += 44
    rg = Image.new('RGB', (1900, 300), (26, 95, 134))
    for j, (eff, ghost, inr) in enumerate([(80, None, True), (95, 80, True), (95, 80, False)]):
        cx, cy = 320 + j * 640, 165
        if ghost:
            W.ring(rg, cx, cy, ghost * 5.04 / 3, ghost * 5.04 * C.S55 / 3, '#F5F1E6', 1, outline=False, alpha=0.30)
        n = int(2 * math.pi * eff / (4 if inr else 8))
        W.ring(rg, cx, cy, eff * 5.04 / 3, eff * 5.04 * C.S55 / 3, '#3DDC97' if inr else '#F5F1E6', 1.5, dashes=n, fill=0.5 if inr else 0.25,
               outline=False, alpha=0.45 if inr else 0.25)
    rgp = C.TMP / 'rings.png'
    rg.save(rgp)
    b += f'<img class="abs" src="{rgp.as_uri()}" style="left:24px;top:{y}px;border-radius:6px">'
    for j, t in enumerate(['Rasa o calibrada: 80 m, en alcance', 'Ligera: 95 m en alcance + fantasma de 80 m', 'Ligera: 95 m fuera de alcance + fantasma de 80 m']):
        b += T(t + ' (a 1/3 de escala)', 24 + 40 + j * 640, y + 8, 13, '#F5F1E6', 560, 600)
        if j:
            b += T('fantasma 80 m', 24 + 320 + j * 640 + 5, y + 150 - 6, 11, '#F5F1E6', 100, 500)
    y += 316
    b += T('4 · Las 2 pantallas de la lámina, en grises (L*)', 24, y, 18, '#FFD166', 1900, 700)
    y += 34
    for j, f in enumerate((full1, full2)):
        p = C.TMP / f'c-g{j}.png'
        C.gray(f).resize((936, 585), Image.LANCZOS).save(p)
        b += f'<img class="abs" src="{p.as_uri()}" style="left:{24 + j * 960}px;top:{y}px;width:936px;height:585px;border-radius:6px">'
    y += 605
    return C.render(b, W_, y, 1, 'c-sheet', '#06111A')


def sheet_d():
    W_ = 1950
    T = lambda t, x, y, size=15, color='#F5F1E6', w=900, weight=600: f'<div class="abs" style="left:{x}px;top:{y}px;width:{w}px;font-size:{size}px;font-weight:{weight};line-height:1.4;color:{color}">{t}</div>'
    b = ('<div class="abs" style="left:0;top:0;width:1950px;height:84px;background:#0B1A24"></div>'
         + T('Lámina D · Botones táctiles de los pertrechos (1.4) · D141', 24, 14, 28, weight=700)
         + T('BACKLOG E21, AC-274 y AC-276 · AC-80 · px CSS (lámina a DPR 1) · fuente: scripts/ux/pertrechos/lamina_cd.py', 24, 52, 13, '#A9B8C2', 1900, 500))
    y = 104
    b += T('1 · Estados de los 3 botones (52 × 52, icono de 22 en su color, la palabra a 10 px y las cargas arriba a la derecha), en color y en grises', 24, y, 18, '#FFD166', 1900, 700)
    y += 36
    states = [('Viento', [('Listo', ('ready', 3)), ('Activo · 9 s', ('active', 9, 2)), ('Últimos 3 s', ('ending', 2, 2)), ('Enfriamiento · 27 s', ('cooldown', 27, 2, 0.4)), ('Sin cargas', ('empty',))], 'wind'),
              ('Pólvora', [('Lista', ('ready', 1)), ('Activa · 12 s', ('active', 12, 0)), ('Últimos 3 s', ('ending', 3, 0)), ('Enfriamiento · 30 s', ('cooldown', 30, 0, 0.33)), ('Sin cargas', ('empty',))], 'powder')]
    for g in (0, 1):
        x0 = 24 + g * 960
        b += T('En color' if not g else 'En grises', x0, y, 14, '#A9B8C2', 300)
    y += 24
    for name, sts, kind in states:
        for g in (0, 1):
            x0 = 24 + g * 960
            b += T(name, x0, y + 22, 14, '#F5F1E6', 100)
            for j, (lab, st) in enumerate(sts):
                flt = 'filter:grayscale(1);' if g else ''
                b += T(lab, x0 + 110 + j * 160, y - 2, 11, '#A9B8C2', 150, 500)
                b += f'<div class="abs m" style="left:{x0 + 110 + j * 160}px;top:{y + 16}px;width:76px;height:68px;background:#1A5F86;border-radius:8px;{flt}"><div style="position:absolute;left:12px;top:8px;width:52px;height:52px">{m_pw(kind, st).replace("hud-mobile-btn--" + kind, "", 1)}</div></div>'
        y += 100
    for g in (0, 1):
        x0 = 24 + g * 960
        b += T('Munición', x0, y + 22, 14, '#F5F1E6', 100)
        for j, (lab, ic, st) in enumerate([('Rasa (sin pastilla)', 'normal', ('ready', 0)), ('Calibrada · 13', 'calibrated', ('loaded', 13)), ('Ligera · 20', 'light', ('loaded', 20)),
                                           ('Ligera sin cargas', 'light', ('empty',))]):
            flt = 'filter:grayscale(1);' if g else ''
            b += T(lab, x0 + 110 + j * 160, y - 2, 11, '#A9B8C2', 150, 500)
            b += f'<div class="abs m" style="left:{x0 + 110 + j * 160}px;top:{y + 16}px;width:76px;height:68px;background:#1A5F86;border-radius:8px;{flt}"><div style="position:absolute;left:12px;top:8px;width:52px;height:52px">{m_pw("ammo", st, C.SHORT[ic], ic).replace("hud-mobile-btn--ammo", "", 1)}</div></div>'
    y += 104
    b += T('Un toque en Munición pasa a la siguiente con cargas: rasa → calibrada → ligera → rasa, saltando las que no tienen (AC-274 c): cualquier munición queda a ≤ 2 toques. '
           'Un toque en un poder sin cargas o en enfriamiento no envía nada y saca el aviso con el motivo (D139), porque en táctil no hay <code>title</code>.', 24, y, 13, '#A9B8C2', 1900, 500)
    y += 52
    b += T('2 · Las cajas, medidas en la página con getBoundingClientRect (AC-80 y AC-274 a): ≥ 48 × 48, a ≥ 8 px y sin solapes. Centrar solo sale en vista libre, y se mide igual', 24, y, 18, '#FFD166', 1900, 700)
    y += 36
    return b, y


if __name__ == '__main__':
    f1 = screen_desktop(1)
    f2 = screen_desktop(2)
    C.save(f1, 'D136-pertrechos-hud-1440x900.png')
    C.save(f2, 'D136-pertrechos-hud-ligera-1440x900.png')
    C.save(sheet_c(f1, f2), 'D136-pertrechos-hud-estados.png')
    fm = screen_mobile('m')
    fl = screen_mobile('l')
    C.save(fm, 'D141-pertrechos-movil-390x844.png')
    C.save(fl, 'D141-pertrechos-movil-844x390.png')
    b, y = sheet_d()
    gm = geometry_page('m')
    gl = geometry_page('l')
    b += f'<div class="abs" style="left:24px;top:{y}px;width:390px;height:844px;overflow:hidden;border-radius:6px">{gm}</div>'
    b += f'<div class="abs" style="left:440px;top:{y}px;width:844px;height:390px;overflow:hidden;border-radius:6px">{gl}</div>'
    pm = C.TMP / 'd-m-small.png'
    fm.resize((390, 844), Image.LANCZOS).save(pm)
    b += f'<img class="abs" src="{pm.as_uri()}" style="left:1310px;top:{y}px;width:390px;height:844px;border-radius:6px">'
    pl = C.TMP / 'd-l-small.png'
    fl.resize((844, 390), Image.LANCZOS).save(pl)
    b += f'<img class="abs" src="{pl.as_uri()}" style="left:440px;top:{y + 410}px;width:844px;height:390px;border-radius:6px">'
    b += f'<div class="abs" style="left:440px;top:{y + 810}px;width:844px;font-size:12px;color:#A9B8C2">Las 2 pantallas de la lámina a DPR 1, junto a sus cajas</div>'
    sd = C.render(b + MEASURE_JS, 1950, y + 870, 1, 'd-sheet', '#06111A')
    C.save(sd, 'D141-pertrechos-movil-estados.png')
    print('ok')
