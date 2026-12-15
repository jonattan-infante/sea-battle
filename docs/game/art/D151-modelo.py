# D151 (ART-DIRECTION §11.7; O-343, AC-76): modelo del declutter de src/client/overlays.ts frame a frame, sin navegador.
# Copia la lógica de LabelLayer (frame, declutter, position, hits, place) y la elección de sitio de D147 (plateAnchor,
# choosePlateSide), con 3 variantes:
#   hoy      el código de la 1.4.0 / 1.4.1: la pasada de 10 Hz separa las placas a ≥ 2 px, y entre pasadas cada placa sigue a su
#            barco sin compararse con las demás (overlays.ts:428-435, :681-720, :774-809)
#   barrido  la propuesta de dev-hud (BACKLOG «O-343 baja a P2…» §4): en la pasada, la caja de cada placa se barre con la velocidad
#            relativa por el intervalo hasta la siguiente (la del último intervalo, acotado a 100-250 ms); la velocidad, la del
#            ancla de su sitio entre las 2 últimas pasadas
#   guarda   D151: en cada frame, después de mover las placas, la que toca a otra de más prioridad (separación < 1 px) avanza en
#            ese mismo frame lo que la pasada le daría: el paso siguiente de su sitio, la compacta o la oculta. Solo hacia delante;
#            vuelve atrás solo la pasada de 10 Hz
# Uso: python3 -I D151-modelo.py [salida.json]. Sin dependencias fuera de la biblioteca estándar.
import json
import math
import sys

FRAME_MS = 1000 / 60
DECLUTTER_MS = 100          # 1000 / LABEL.declutterHz
STEPS = [0, 18, 36]         # LABEL.steps (§11.2)
GAP = 2                     # LABEL.gapPx
HIDE, SHOW = 8, 16          # LABEL.hudHidePx, hudShowPx (§11.4)
ANCHOR_M = 1.5              # LABEL.anchorM
BAR_W, BAR_H = 64 + 4, 5 + 4  # la compacta de escritorio: la barra con su borde y el borde del cuerpo
GUARD_PX = 1                # D151: la guarda actúa con < 1 px de separación
SIDES = ['below', 'side-in', 'side-out', 'above']


def near_block(x, y, w, h, m, blocks):
    return any(x - m < bx + bw and x + w + m > bx and y - m < by + bh and y + h + m > by for bx, by, bw, bh in blocks)


def sep(a, b):
    """Separación entre 2 cajas (x, y, w, h): la mayor de las 2 holguras por eje. < 0 es solape con área."""
    gx = max(b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2]))
    gy = max(b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]))
    return max(gx, gy)


def overlap(a, b):
    ow = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    oh = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    return (ow * oh, min(ow, oh)) if ow > 0 and oh > 0 else (0.0, 0.0)


class Ship:
    """Un barco con su trayectoria: pos(t) → (x, z, rumbo) en m y rad; L, B, pick (semiejes X y Z de sb_pick) y labelY."""

    def __init__(self, sid, pos, L, B, pick_x, pick_z, label_y, w, h, priority):
        self.id, self.pos, self.L, self.B, self.pick_x, self.pick_z, self.label_y = sid, pos, L, B, pick_x, pick_z, label_y
        self.w, self.h, self.priority = w, h, priority


class Plate:
    def __init__(self, ship, idx):
        self.ship, self.idx = ship, idx
        self.mode, self.dy, self.side, self.right = 'full', 0, 'below', True
        self.hud = False
        self.display = False
        self.onscreen = False
        self.sx = self.sy = math.nan       # en la pasada, el ancla sin redondear; en position(), la posición escrita
        self.bx = -ship.w / 2
        self.bw, self.bh = ship.w, ship.h
        self.slot = -1
        self.v = (0.0, 0.0)               # barrido: px/s del ancla de su sitio
        self.prev = None                  # barrido: (t, ancla del sitio) de la pasada anterior


class Layer:
    def __init__(self, ships, project, view, blocks=(), variant='hoy'):
        self.plates = [Plate(s, i) for i, s in enumerate(ships)]
        self.project, (self.W, self.H), self.blocks, self.variant = project, view, list(blocks), variant
        self.last_tick = 0.0
        self.last_interval = DECLUTTER_MS
        self.order, self.placed = [], []
        self.escalations = 0

    # ---- geometría (plateAnchor, overlays.ts:144-167) ----
    def anchor(self, p, side, now, right=None):
        s = p.ship
        x, z, hd = s.pos(now)
        c, si = math.cos(hd), math.sin(hd)
        ez = abs(s.L / 2 * c) + abs(s.B / 2 * si)
        ex = abs(s.pick_z * si) + abs(s.pick_x * c)
        pr = lambda X, Y, Z: self.project(X, Y, Z, now)
        if side == 'below':
            return pr(x, 0, z + ez + ANCHOR_M)
        if side == 'above':
            cx, cy = pr(x, s.label_y, z)
            ox, oy = pr(x, 0, z - ez - ANCHOR_M)
            return ox, min(cy, oy) - s.h
        hx, hy = pr(x, 0, z)
        r = right if right is not None else ((hx < self.W / 2) == (side == 'side-in'))
        cx, _ = pr(x + (1 if r else -1) * (ex + ANCHOR_M), 0, z)
        return (cx + s.w / 2 if r else cx - s.w / 2), hy - s.h

    def side_fits(self, boxes, i, m):
        x, y, w, h = boxes[i]
        if near_block(x, y, w, h, m, self.blocks):
            return False
        return i == 0 or (x >= 0 and y >= 0 and x + w <= self.W and y + h <= self.H)

    def choose_side(self, p, now):
        # choosePlateSide (overlays.ts:197-218) con las cajas de chooseSide (:626-646)
        sx_, sz_, _h = p.ship.pos(now)
        hx, _ = self.project(sx_, 0, sz_, now)
        in_right = hx < self.W / 2
        boxes = []
        for i, side in enumerate(SIDES):
            ax, ay = self.anchor(p, side, now, (not in_right) if i == 2 else in_right)
            boxes.append((ax - p.ship.w / 2, ay, p.ship.w, p.ship.h))
        right = p.right
        if p.side != 'below' and self.side_fits(boxes, 0, SHOW):
            return 'below', right
        if not p.hud:
            i = SIDES.index(p.side)
            if i in (1, 2):
                i = 1 if p.right == in_right else 2
            if self.side_fits(boxes, i, HIDE):
                return p.side, right
        for i, side in enumerate(SIDES):
            if not self.side_fits(boxes, i, SHOW):
                continue
            if i == 1:
                right = in_right
            elif i == 2:
                right = not in_right
            return side, right
        return 'below', right

    # ---- 10 Hz ----
    def hits(self, x, y, w, h, gap, skip=-1, v=None):
        for k, (px, py, pw, ph, pv) in enumerate(self.placed):
            if k == skip:
                continue
            ex = ey = 0.0
            x0, y0, w0, h0 = x, y, w, h
            if v is not None:
                # barrido: la caja se alarga con el desplazamiento relativo hasta la pasada siguiente
                tau = min(max(self.last_interval, 100), 250) / 1000
                dx, dy = (v[0] - pv[0]) * tau, (v[1] - pv[1]) * tau
                x0, w0 = x + min(0, dx), w + abs(dx)
                y0, h0 = y + min(0, dy), h + abs(dy)
            if x0 < px + pw + gap and x0 + w0 + gap > px and y0 < py + ph + gap and y0 + h0 + gap > py:
                return True
        return False

    def place(self, p, mode, dy, x, w, h):
        p.mode, p.dy, p.bx, p.bw, p.bh = mode, dy, x - p.sx, w, h
        p.slot = -1
        if near_block(x, p.sy + dy, w, h, SHOW if p.hud else HIDE, self.blocks):
            return
        p.slot = len(self.placed)
        self.placed.append((x, p.sy + dy, w, h, p.v))

    def declutter(self, now):
        self.order = []
        for p in self.plates:
            ax, ay = self.anchor(p, 'below', now)
            p.onscreen = -p.ship.w < ax < self.W + p.ship.w and -p.ship.h < ay < self.H + 8
            p.sx, p.sy = ax, ay
            if p.onscreen:
                self.order.append(p)
            else:
                p.mode = 'hidden'
        self.order.sort(key=lambda q: (q.ship.priority, q.idx))
        self.placed = []
        for p in self.order:
            side, right = self.choose_side(p, now)
            p.side, p.right = side, right
            p.sx, p.sy = self.anchor(p, side, now, right)
            if self.variant == 'barrido':
                if p.prev and p.prev[1] == (side, right) and now > p.prev[0]:
                    ox, oy = self.anchor(p, side, p.prev[0], right)
                    p.v = ((p.sx - ox) / ((now - p.prev[0]) / 1000), (p.sy - oy) / ((now - p.prev[0]) / 1000))
                else:
                    p.v = (0.0, 0.0)
                p.prev = (now, (side, right))
            w, h = p.ship.w, p.ship.h
            x = p.sx - w / 2
            v = p.v if self.variant == 'barrido' else None
            steps = STEPS if side == 'below' else [-d for d in STEPS]
            done, last_valid = False, 0
            for dy in steps:
                if dy != 0 and near_block(x, p.sy + dy, w, h, HIDE, self.blocks):
                    continue
                last_valid = dy
                if not self.hits(x, p.sy + dy, w, h, GAP, v=v):
                    self.place(p, 'full', dy, x, w, h)
                    done = True
                    break
            if done:
                continue
            if p.ship.priority < 2:
                self.place(p, 'full', last_valid, x, w, h)
                continue
            cx = p.sx - BAR_W / 2
            if not self.hits(cx, p.sy, BAR_W, BAR_H, GAP, v=v):
                self.place(p, 'compact', 0, cx, BAR_W, BAR_H)
            else:
                p.mode = 'hidden'

    # ---- por frame ----
    def position(self, now):
        for p in self.plates:
            show = p.mode != 'hidden' and p.onscreen
            p.display = show
            if not show:
                p.hud = False
                continue
            ax, ay = self.anchor(p, p.side, now, p.right)
            p.sx, p.sy = round(ax), round(ay + p.dy)
            p.ax, p.ay = ax, ay
            bx = p.sx + p.bx
            if not p.hud:
                if near_block(bx, p.sy, p.bw, p.bh, HIDE, self.blocks):
                    p.hud = True
            elif not near_block(bx, p.sy, p.bw, p.bh, SHOW, self.blocks) and not self.hits(bx, p.sy, p.bw, p.bh, GAP, p.slot):
                p.hud = False

    def guard(self, now):
        """D151: en el orden de la pasada, una placa dibujada a < 1 px de otra ya dibujada avanza en este frame."""
        drawn = []
        for p in self.order:
            if not p.display or p.hud:
                continue
            box = (p.sx + p.bx, p.sy, p.bw, p.bh)
            if drawn and min(sep(box, d) for d in drawn) < GUARD_PX:
                self.escalations += 1
                moved = False
                if p.mode == 'full':
                    steps = STEPS if p.side == 'below' else [-d for d in STEPS]
                    for dy in steps[steps.index(p.dy) + 1:]:
                        y = round(p.ay + dy)
                        cand = (p.sx + p.bx, y, p.bw, p.bh)
                        if near_block(*cand, HIDE, self.blocks):
                            continue
                        if min(sep(cand, d) for d in drawn) >= GAP:
                            p.dy, p.sy, box, moved = dy, y, cand, True
                            break
                    if not moved and p.ship.priority >= 2:
                        cx = round(p.ax) - BAR_W / 2
                        cand = (cx, round(p.ay), BAR_W, BAR_H)
                        if not near_block(*cand, HIDE, self.blocks) and min(sep(cand, d) for d in drawn) >= GAP:
                            p.mode, p.dy, p.sy, p.bx, p.bw, p.bh, box, moved = 'compact', 0, round(p.ay), -BAR_W / 2, BAR_W, BAR_H, cand, True
                if not moved and p.ship.priority >= 2:
                    p.mode, p.display = 'hidden', False
                    continue
            drawn.append(box)

    def frame(self, now):
        if now - self.last_tick >= DECLUTTER_MS:
            self.last_interval = now - self.last_tick
            self.last_tick = now
            self.declutter(now)
        self.position(now)
        if self.variant == 'guarda':
            self.guard(now)

    def drawn(self):
        return [(p.ship.id, (p.sx + p.bx, p.sy, p.bw, p.bh), p.mode, p.dy) for p in self.plates if p.display and not p.hud]


def run(scene, variant, keep=False):
    ships, project, view, blocks, ms, t0 = scene['ships'](), scene['project'], scene['view'], scene.get('blocks', ()), scene['ms'], scene.get('t0', 1000.0)
    layer = Layer(ships, project, view, blocks, variant)
    mover = scene['mover']
    out = dict(frames=0, overlap_frames=0, max_area=0.0, max_depth=0.0, overlap_ms=[], moved_frames=0, compact_frames=0, hidden_frames=0, steps=[], trace=[])
    t = 0.0
    while t <= ms:
        now = t0 + t
        layer.frame(now)
        d = layer.drawn()
        out['frames'] += 1
        worst = (0.0, 0.0)
        for i in range(len(d)):
            for j in range(i + 1, len(d)):
                a = overlap(d[i][1], d[j][1])
                if a[0] > worst[0]:
                    worst = a
        if worst[0] > 0:
            out['overlap_frames'] += 1
            out['overlap_ms'].append(round(t))
            out['max_area'] = max(out['max_area'], worst[0])
            out['max_depth'] = max(out['max_depth'], worst[1])
        pm = next(p for p in layer.plates if p.ship.id == mover)
        if not pm.display and pm.onscreen and not pm.hud:
            out['hidden_frames'] += 1
        elif pm.display and pm.mode == 'compact':
            out['compact_frames'] += 1
        elif pm.display and pm.dy != 0:
            out['moved_frames'] += 1
        if keep:
            others = [x for x in d]
            pair = [x for x in d]
            s = min((sep(pair[i][1], pair[j][1]) for i in range(len(pair)) for j in range(i + 1, len(pair))), default=None)
            out['trace'].append(dict(t=round(t, 3), tick=abs(layer.last_tick - now) < 1e-9, plates=[dict(id=x[0], box=[round(v, 2) for v in x[1]], mode=x[2], dy=x[3]) for x in others], sep=s))
        t += FRAME_MS
    out['escalations'] = layer.escalations
    return out


# ---- Proyecciones ----
def dev_host(x, _y, z, _now):
    """La del unitario de dev (plate-drift.test.ts): vista cenital de 1 px por metro, (x, z) del mundo = (sx, sy)."""
    return x, z


SIN_T, COS_T = math.sin(math.radians(55)), math.cos(math.radians(55))  # §6.1, CAMERA.elevation


def ortho(ppm_at, W, H):
    """projectOrtho (art.ts:164-172) con el punto mirado en el origen y la ppm de cada instante."""
    def pr(x, y, z, now):
        ppm = ppm_at(now)
        return W / 2 + x * ppm, H / 2 - (y * COS_T - z * SIN_T) * ppm
    return pr


def target_dev(sid, x0, z0, vx, vy, below_px, side_px, w=80, h=35, priority=4):
    # target() de plate-drift.test.ts: rumbo 0, eslora 2 · (below − 1,5), manga 10, pickX = side − 1,5, pickZ 5, labelY 20
    return Ship(sid, lambda now, x0=x0, z0=z0: (x0 + vx * (now - 1000) / 1000, z0 + vy * (now - 1000) / 1000, 0.0),
                2 * (below_px - ANCHOR_M), 10, side_px - ANCHOR_M, 5, 20, w, h, priority)


PPM_N1 = 6.20  # 1440×900, N1, 1,0× (computePpm0: 330 / (65 · sin 55°))


def ease_out(k):
    return 1 - (1 - k) * (1 - k)


SCENES = {
    # E1: el 2.º test de plate-drift.test.ts. Sin D147 ni HUD: la placa de abajo de ship-5 sube a 78 px/s hacia la de ship-6
    'E1': dict(
        title='Sin D147: una placa de abajo sube hacia otra a 78 px/s (plate-drift.test.ts, 2.º caso)',
        ships=lambda: [target_dev('ship-6', 919.4, 682.3, 0, 0, 56, 65.7), target_dev('ship-5', 950.3, 740.2, 0, -78, 58, 45)],
        project=dev_host, view=(1440, 900), ms=900, mover='ship-5'),
    # E2: el 1.er test: QA-142 §5, corrida 2. La placa de ship-5 en su costado izquierdo baja con su casco hacia la de abajo de ship-6
    'E2': dict(
        title='Con D147: la placa de costado baja hacia otra de abajo (QA-142 §5; plate-drift.test.ts, 1.er caso)',
        ships=lambda: [target_dev('ship-6', 919.4, 682.3, 0, 0, 56, 65.7), target_dev('ship-5', 992.3, 713.2, 32, 78, 58, 45)],
        project=dev_host, view=(1440, 900), blocks=[(418, 808, 604, 76)], ms=900, mover='ship-5'),
    # E3: la Cañonera pirata (prioridad 3; L 28, B 10, 50 °/s) gira por el través con un Mercante quieto debajo, a 1,0× N1.
    # e_z = |L/2 cos ψ| + |B/2 sin ψ| tiene un pico en ψ = 90°: el ancla de abajo sube a 62 px/s y, de golpe, baja a 62 px/s
    # (14 m · 0,873 rad/s · sin 55° · 6,2 ppm). El pico cae 5 ms después de la pasada de los 717 ms
    'E3': dict(
        title='Giro por el través: la placa de la Cañonera sube y, de golpe, baja (e_z en ψ = 90°), a 1,0× N1',
        ships=lambda: [
            Ship('canonera', lambda now: (0.0, -20.0, math.radians(90 + 50 * (now - 1000 - 722) / 1000)), 28, 10.0, 5.5, 13.0, 16.0, 119, 35, 3),
            # El Mercante, 13 m a la derecha (15,6 m entre centros: los cascos no se tocan), con su placa 3 px bajo la de la
            # Cañonera en ψ = 90°
            Ship('mercante', lambda now: (13.0, -20.0 + 5.0 + ANCHOR_M + (35 + 3) / (SIN_T * PPM_N1) - 7.6 / 2 - ANCHOR_M, math.radians(90)), 22, 7.6, 4.9, 11.0, 17.5, 80, 35, 4)],
        project=ortho(lambda now: PPM_N1, 1440, 900), view=(1440, 900), ms=1400, mover='mercante'),
    # E4: zoom de 1,0× a 1,5× (f, art.ts ZOOM.levels) con 2 mercantes quietos, una placa 6 px encima de la otra. El zoom empieza
    # 10 ms después de una pasada (el peor caso para el barrido) y dura 180 ms con easeOut (runtime.ts:1587-1590)
    'E4': dict(
        title='Zoom de 1,0× a 1,5×: 2 placas quietas se juntan un 33 % en 180 ms',
        ships=lambda: [
            Ship('mercante-a', lambda now: (0.0, -35.0, math.radians(90)), 22, 7.6, 4.9, 11.0, 17.5, 80, 35, 4),
            Ship('mercante-b', lambda now: (5.0, -35.0 + (35 + 6) / (SIN_T * PPM_N1), math.radians(90)), 22, 7.6, 4.9, 11.0, 17.5, 80, 35, 4)],
        project=ortho(lambda now: PPM_N1 / (1.0 + 0.5 * ease_out(min(1.0, max(0.0, (now - 1110) / 180)))), 1440, 900),
        view=(1440, 900), ms=600, mover='mercante-b'),
    # E5: una placa pasa junto a otra en horizontal a 133 px/s (la Goleta a 15 m/s con 0,7×, 8,86 ppm), a la misma altura
    'E5': dict(
        title='Paso en horizontal a 133 px/s (Goleta a 15 m/s, 0,7×), a la misma altura',
        ships=lambda: [target_dev('quieto', 720.0, 400.0, 0, 0, 58, 45, priority=3), target_dev('rapido', 900.0, 400.0, -133, 0, 58, 45)],
        project=dev_host, view=(1440, 900), ms=2700, mover='rapido'),
    # E6: el peor caso de §11.4 (D39): 2 barcos a 15 m/s en sentidos opuestos, 0,7×: 266 px/s
    'E6': dict(
        title='Cruce a 266 px/s (2 barcos a 15 m/s en sentidos opuestos, 0,7×; el peor caso de D39)',
        ships=lambda: [target_dev('quieto', 720.0, 400.0, 0, 0, 58, 45, priority=3), target_dev('rapido', 900.0, 400.0, -266, 0, 58, 45)],
        project=dev_host, view=(1440, 900), ms=1350, mover='rapido'),
    # Control: plate-drift.test.ts, 3.er caso: ship-5 quieto, su placa de abajo a 25 px de la de ship-6
    'C': dict(
        title='Control: las 2 placas quietas, a 25 px (plate-drift.test.ts, 3.er caso)',
        ships=lambda: [target_dev('ship-6', 919.4, 682.3, 0, 0, 56, 65.7), target_dev('ship-5', 950.3, 740.2, 0, 0, 58, 45)],
        project=dev_host, view=(1440, 900), ms=600, mover='ship-5'),
}


def e3_phase(offset_ms, gap_px):
    """E3 con el pico de e_z a `offset_ms` de la pasada de los 717 ms y el Mercante a `gap_px` bajo la Cañonera en ψ = 90°."""
    sc = dict(SCENES['E3'])
    kink = 717 + offset_ms
    sc['ships'] = lambda: [
        Ship('canonera', lambda now: (0.0, -20.0, math.radians(90 + 50 * (now - 1000 - kink) / 1000)), 28, 10.0, 5.5, 13.0, 16.0, 119, 35, 3),
        Ship('mercante', lambda now: (13.0, -20.0 + 5.0 + ANCHOR_M + (35 + gap_px) / (SIN_T * PPM_N1) - 7.6 / 2 - ANCHOR_M, math.radians(90)), 22, 7.6, 4.9, 11.0, 17.5, 80, 35, 4)]
    return sc


def e4_phase(offset_ms):
    """E4 con el zoom empezando `offset_ms` después de la pasada de los 100 ms."""
    sc = dict(SCENES['E4'])
    start = 1100 + offset_ms
    sc['project'] = ortho(lambda now: PPM_N1 / (1.0 + 0.5 * ease_out(min(1.0, max(0.0, (now - start) / 180)))), 1440, 900)
    return sc


def phases():
    """Cuántas variantes de E3 y E4 dejan algún frame con solape, según la fase respecto a la pasada."""
    out = {}
    for name, cases in (('E3', [(o, g) for o in range(0, 100, 5) for g in (2.5, 3, 4, 5, 6)]), ('E4', [(o, None) for o in range(0, 100, 5)])):
        tally = {}
        for var in ('hoy', 'barrido', 'guarda'):
            bad, frames, depth = 0, 0, 0.0
            for o, g in cases:
                r = run(e3_phase(o, g) if name == 'E3' else e4_phase(o), var)
                bad += r['overlap_frames'] > 0
                frames += r['overlap_frames']
                depth = max(depth, r['max_depth'])
            tally[var] = dict(cases=len(cases), with_overlap=bad, overlap_frames=frames, max_depth=depth)
        out[name] = tally
    return out


def main():
    res = {}
    for k, sc in SCENES.items():
        res[k] = dict(title=sc['title'])
        for var in ('hoy', 'barrido', 'guarda'):
            r = run(sc, var, keep=k in ('E1', 'E3'))
            res[k][var] = r
    res['fases'] = phases()
    for k, v in res['fases'].items():
        print('fases', k, {var: f"{t['with_overlap']} de {t['cases']} con solape, {t['overlap_frames']} frames, hasta {t['max_depth']:.1f} px" for var, t in v.items()})
    res = {k: v for k, v in res.items()}
    if len(sys.argv) > 1:
        with open(sys.argv[1], 'w') as f:
            json.dump(res, f, ensure_ascii=False, indent=1)
    for k, v in res.items():
        if k == 'fases':
            continue
        print(k, v['title'])
        for var in ('hoy', 'barrido', 'guarda'):
            r = v[var]
            print(f"  {var:8s} frames {r['frames']:4d} · con solape {r['overlap_frames']:3d} (máx {r['max_area']:.0f} px², {r['max_depth']:.1f} px) {r['overlap_ms'][:8]}"
                  f" · la que se mueve: en paso {r['moved_frames']}, compacta {r['compact_frames']}, oculta {r['hidden_frames']} · guarda {r['escalations']}")
    return res


if __name__ == '__main__':
    main()
