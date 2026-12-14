#!/usr/bin/env python3
# O-321 / AC-290 (D147): modelo geométrico de «la placa cambia de sitio junto al HUD» y su cobertura en 1440×900, 390×844 y 844×390.
# No abre navegador: proyecta con la cámara de ART-DIRECTION §6.1 (ortográfica, elevación 55°, guiñada 0) y las cajas del HUD
# medidas por la sonda de dev-flaky (qa-artifacts/capturas-placa/zona.py, sobre b2ffab7), las mismas que usó producto para la cota.
#   python3 -I scripts/ux/placas/geometria.py [salida.json]      (necesita numpy)
# Escribe placas-medidas.json junto a este archivo si no se da otra ruta.
import json
import math
import sys
from pathlib import Path

import numpy as np

SIN, COS = math.sin(math.radians(55)), math.cos(math.radians(55))
HIDE, SHOW = 8, 16          # §11.4: se oculta a < 8 px y vuelve a ≥ 16 (histéresis)
ANCHOR_M = 1.5              # LABEL.anchorM: la placa abraza el casco a 1,5 m

# Cajas del HUD (x, y, ancho, alto) en px CSS, sin objetivo seleccionado ni avisos: las de zona.py (común + lo nuevo de la 1.4)
HUD = {
    '1440x900': dict(W=1440, H=900, ppm={'N1': 6.20, 'N3': 5.04}, blocks={
        'player': (16, 16, 296, 88), 'gold': (1240, 16, 184, 40), 'options': (1192, 16, 40, 40), 'minimap': (1240, 64, 184, 208),
        'action-bar': (418, 808, 604, 76)}),
    '390x844': dict(W=390, H=844, ppm={'N1': 2.82, 'N3': 2.29}, blocks={
        'topbar': (0, 0, 390, 52), 'options': (16, 704, 52, 52), 'minimap': (286, 60, 88, 88), 'attack': (302, 756, 72, 72),
        'target-btn': (234, 776, 52, 52), 'repair': (322, 684, 52, 52), 'port': (16, 776, 52, 52),
        'm-wind': (80, 704, 52, 52), 'm-powder': (140, 704, 52, 52), 'm-ammo': (200, 704, 52, 52)}),
    '844x390': dict(W=844, H=390, ppm={'N1': 3.44, 'N3': 2.79}, blocks={
        'player': (12, 12, 252, 44), 'gold': (692, 12, 60, 40), 'minimap': (760, 12, 72, 72), 'attack': (748, 306, 72, 72),
        'target-btn': (684, 326, 52, 52), 'repair': (768, 238, 52, 52), 'port': (12, 326, 52, 52), 'options': (12, 266, 52, 52),
        'm-wind': (76, 326, 52, 52), 'm-powder': (136, 326, 52, 52), 'm-ammo': (196, 326, 52, 52)}),
}
# Barcos (src/client/models/ship-geometry.ts): eslora L, manga B, mástil más alto y semiejes de la caja de selección sb_pick
# [máx(B/2, media verga), alto, L/2] (ASSET-SPEC §3)
SHIPS = {
    'pirata': dict(L=20, B=5.0, mast=17.5, pick=(4.1, 17.5, 10.0)),
    'mercante': dict(L=22, B=7.6, mast=17.5, pick=(4.9, 17.5, 11.0)),
    'canonera': dict(L=28, B=10.0, mast=16.0, pick=(5.5, 16.0, 13.0)),
    'fragata': dict(L=34, B=8.6, mast=27.0, pick=(7.0, 27.0, 17.0)),
    'navio': dict(L=42, B=11.2, mast=34.0, pick=(8.0, 34.0, 21.0)),
}
# Placas (ancho × alto, px CSS): la de un NPC medida por la sonda (80 en escritorio, 73 en móvil), la de un jugador (95) y la de un
# jugador con un poder (D134: 3.ª fila, 49 de alto; con los 2 poderes, la fila mide 109,8 px en escritorio y 94,8 en móvil)
PLATES = {
    '1440x900': [('NPC', 80, 35, ('pirata', 'mercante', 'canonera')), ('jugador', 95, 35, ('fragata', 'navio')), ('jugador con poder', 124, 49, ('fragata', 'navio'))],
    '390x844': [('NPC', 73, 35, ('pirata', 'mercante', 'canonera')), ('jugador', 95, 35, ('fragata', 'navio')), ('jugador con poder', 109, 49, ('fragata', 'navio'))],
    '844x390': [('NPC', 73, 35, ('pirata', 'mercante', 'canonera')), ('jugador', 95, 35, ('fragata', 'navio')), ('jugador con poder', 109, 49, ('fragata', 'navio'))],
}
# El orden de D147: abajo (la natural), el costado hacia el centro de la pantalla, el otro costado y, por último, encima del aparejo
ORDER = ('abajo', 'costado-centro', 'costado-fuera', 'arriba')
HEADINGS = [math.radians(a) for a in range(0, 180, 15)]
STEP = 4
# Puntos de la partida dirigida (zz-dirigida.spec.ts): el casco del NPC más cercano se lleva ahí. 844×390 es la propuesta de D147
DIRIGIDA = {'1440x900': (990, 765), '390x844': (166, 671), '844x390': (200, 296)}


def boxes(side, sx, sy, w, h, ship, psi, ppm, W):
    """Caja (x0, y0, x1, y1) de la placa en cada sitio, con el centro del casco proyectado en (sx, sy)."""
    L, B, mast, (px, _, pz) = ship['L'], ship['B'], ship['mast'], ship['pick']
    ez = abs(L / 2 * math.cos(psi)) + abs(B / 2 * math.sin(psi))       # §11.1: extremo +Z de la caja del casco
    ex = abs(pz * math.sin(psi)) + abs(px * math.cos(psi))             # extremo ±X de la caja de selección (vergas incluidas)
    if side == 'abajo':
        x0, y0 = sx - w / 2, sy + (ez + ANCHOR_M) * ppm * SIN
    elif side == 'arriba':
        top = max((mast + ANCHOR_M) * ppm * COS, (ez + ANCHOR_M) * ppm * SIN)   # socket_label o el extremo −Z, lo más alto
        x0, y0 = sx - w / 2, sy - top - h
    else:
        right = (sx < W / 2) if side == 'costado-centro' else (sx >= W / 2)
        off = (ex + ANCHOR_M) * ppm
        x0 = np.where(right, sx + off, sx - off - w)
        y0 = sy - h                                                    # el borde de abajo a la altura del centro del casco
    return x0, y0, x0 + w, y0 + h


def near(b, blocks, margin):
    x0, y0, x1, y1 = b
    hit = np.zeros(np.shape(x0), bool)
    for (bx, by, bw, bh) in blocks:
        hit |= (x0 - margin < bx + bw) & (x1 + margin > bx) & (y0 - margin < by + bh) & (y1 + margin > by)
    return hit


def inside(b, W, H):
    x0, y0, x1, y1 = b
    return (x0 >= 0) & (y0 >= 0) & (x1 <= W) & (y1 <= H)


def sep_point(sx, sy, blocks):
    """Separación (px) del centro del casco al bloque más cercano: > 0 fuera de todos."""
    d = np.full(np.shape(sx), np.inf)
    for (bx, by, bw, bh) in blocks:
        dx = np.maximum(np.maximum(bx - sx, sx - (bx + bw)), 0)
        dy = np.maximum(np.maximum(by - sy, sy - (by + bh)), 0)
        inside_ = (sx > bx) & (sx < bx + bw) & (sy > by) & (sy < by + bh)
        d = np.minimum(d, np.where(inside_, 0, np.hypot(dx, dy)))
    return d


def run():
    out = {'fuente': 'scripts/ux/placas/geometria.py', 'reglas': {'oculta_px': HIDE, 'vuelve_px': SHOW, 'orden': ORDER, 'paso_px': STEP,
           'rumbos_grados': list(range(0, 180, 15))}, 'tamanos': {}}
    for vp, cfg in HUD.items():
        W, H, blocks = cfg['W'], cfg['H'], list(cfg['blocks'].values())
        xs, ys = np.meshgrid(np.arange(0, W + 1, STEP, dtype=float), np.arange(0, H + 1, STEP, dtype=float))
        dist = sep_point(xs, ys, blocks)
        free = dist > 0
        res_vp = {}
        for lvl, ppm in cfg['ppm'].items():
            for (pname, w, h, ships) in PLATES[vp]:
                tot = hid_today = hid8 = hid16 = 0
                chosen = {s: 0 for s in ORDER}
                resid_d = []
                dir_tot = dir_today = dir_new = 0
                tx, ty = DIRIGIDA[vp]
                dir_mask = free & (np.abs(xs - tx) <= 60) & (np.abs(ys - ty) <= 40)
                for sname in ships:
                    ship = SHIPS[sname]
                    for psi in HEADINGS:
                        bx = {s: boxes(s, xs, ys, w, h, ship, psi, ppm, W) for s in ORDER}
                        nat = bx['abajo']
                        onscreen = (xs > -w) & (xs < W + w) & (nat[1] > -h) & (nat[1] < H + 8)
                        valid = free & onscreen
                        today8 = near(nat, blocks, HIDE)
                        ok16 = {s: ~near(bx[s], blocks, SHOW) & (inside(bx[s], W, H) if s != 'abajo' else True) for s in ORDER}
                        ok8 = {s: ~near(bx[s], blocks, HIDE) & (inside(bx[s], W, H) if s != 'abajo' else True) for s in ORDER}
                        any16 = np.zeros_like(valid)
                        any8 = np.zeros_like(valid)
                        for s in ORDER:
                            any8 |= ok8[s]
                        taken = ~today8                       # la natural sigue a la vista: no se mueve
                        for s in ORDER:
                            pick = ok16[s] & ~taken & ~any16
                            if s != 'abajo':
                                chosen[s] += int((pick & valid & today8).sum())
                            any16 |= ok16[s]
                        tot += int(valid.sum())
                        hid_today += int((valid & today8).sum())
                        h16 = valid & today8 & ~any16          # oculta con D147 cuando tiene que entrar (16 px)
                        h8 = valid & today8 & ~any8            # oculta con D147 en el mejor caso (8 px)
                        hid16 += int(h16.sum())
                        hid8 += int(h8.sum())
                        if h16.any():
                            resid_d.append(float(dist[h16].max()))
                        dm = dir_mask & onscreen
                        dir_tot += int(dm.sum())
                        dir_today += int((dm & today8).sum())
                        dir_new += int((dm & today8 & ~any16).sum())
                key = f'{lvl} · {pname}'
                res_vp[key] = {
                    'lecturas': tot,
                    'ocultas_hoy_pct': round(100 * hid_today / tot, 2),
                    'ocultas_D147_pct_entrando_16px': round(100 * hid16 / tot, 2),
                    'ocultas_D147_pct_quedandose_8px': round(100 * hid8 / tot, 2),
                    'sitio_elegido_al_moverse': chosen,
                    'residuo_centro_casco_a_bloque_max_px': round(max(resid_d), 1) if resid_d else None,
                    'dirigida': {'punto': DIRIGIDA[vp], 'ventana_px': [120, 80], 'lecturas': dir_tot, 'ocultas_hoy': dir_today, 'ocultas_D147': dir_new},
                }
        out['tamanos'][vp] = res_vp
    return out


if __name__ == '__main__':
    dst = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name('placas-medidas.json')
    data = run()
    dst.write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n')
    for vp, r in data['tamanos'].items():
        for k, v in r.items():
            print(f"{vp} {k}: hoy {v['ocultas_hoy_pct']} % · D147 {v['ocultas_D147_pct_entrando_16px']} % (16) / {v['ocultas_D147_pct_quedandose_8px']} % (8) · "
                  f"elegido {v['sitio_elegido_al_moverse']} · residuo ≤ {v['residuo_centro_casco_a_bloque_max_px']} px · dirigida {v['dirigida']['ocultas_hoy']} → {v['dirigida']['ocultas_D147']} de {v['dirigida']['lecturas']}")
