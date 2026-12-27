# Uso (desde la raíz del repo), tras galeon_curvo.py y con $UX_OUT/cadena/galleon-rig.json (code/export-rig-galeon2.ts):
#   python3 -I scripts/ux/barcos/sockets_galeon.py  →  $UX_OUT/cadena/galeon-sockets.json: los sockets (ASSET-SPEC §3) y los
#   extras (§4) del Galeón del tesoro (D88 v2), que lee blender_curvo.py galeon export; y en la salida, las comprobaciones
#   AS-V03…V06 y AS-V17
# Las reglas son las de las 4 clases (sockets_clase.py), porque el Galeón conserva, como ellas, los cañones del generador. La
# única diferencia es la carga: los 4 cofres y el abierto (galeon_curvo.cargo) van en la cubierta que mira la búsqueda del
# fuego, para que ninguna llama nazca dentro de un cofre (D22).
# Sin sb_livery_slots: su franja de oro va pintada en el atlas, así que el GLB no lleva _LIVERY_SLOT (AS-V09 pide las 2 cosas
# o ninguna). La ranura de D66 queda para el procedural.
# Ligero (segundos, un núcleo). No corre en la CI.
import json, os, sys
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
for p in (HERE, os.path.join(HERE, '..', 'laminas')): sys.path.insert(0, p)
import numpy as np
import galeon_curvo as GC  # registra el Galeón en clase_curvo
import clase_curvo as CC
import sockets_clase as SCL

SID = 'npc_merchant_galleon'
_build = CC.build


def build(cls, fam, lod):
    m, H = _build(cls, fam, lod); GC.cargo(m, H); return m, H


if __name__ == '__main__':
    CC.build = build
    rig = CC.rig_json('galleon'); assert rig.get('sockets'), 'galleon-rig.json sin sockets'
    socks, info = SCL.sockets('galleon', GC.ID, rig)
    ex = {k: v for k, v in rig['extras'].items() if k != 'sb_livery_slots'}; ex['sb_id'] = SID
    assert ex['sb_cannons_per_side'] == len(rig['sockets']['port']) == len(rig['sockets']['stbd']) == 8
    proc = {}
    for key in ('port', 'stbd'):
        for k, q in enumerate(sorted(rig['sockets'][key], key=lambda v: v[2])): proc[f'socket_cannon_{key}_{k + 1:02d}'] = q
    for k, q in enumerate(rig['sockets']['fire']): proc[f'socket_fire_{k + 1:02d}'] = q
    for n in ('smoke', 'label', 'wake', 'bow'): proc[f'socket_{n}'] = rig['sockets'][n]
    d13 = {n: round(float(np.linalg.norm(np.array(q) - np.array(proc[n]))), 3) for n, q, _ in socks if proc.get(n) is not None}
    h_max = round(float(np.load(os.path.join(CC.OUT, f'{GC.ID}_lod0.npz'))['p'][:, 1].max()), 2)
    res = SCL.checks('galleon', GC.ID, socks, ex, info, npz=f'{GC.ID}_lod0.npz')
    doc = dict(id=GC.ID, extras=ex, sockets=socks, fuego=info, distancia_al_procedural=d13, h_max=h_max, comprobaciones=res)
    json.dump(doc, open(os.path.join(CC.OUT, f'{GC.ID}-sockets.json'), 'w'), indent=1, ensure_ascii=False)
    print(json.dumps(dict(extras=ex, h_max=h_max, fuego=info, comprobaciones=res, distancia_max_al_procedural=max(d13.items(), key=lambda kv: kv[1])), ensure_ascii=False, indent=1))
    ok = SCL.ok(res); print('FALLOS:', 'ninguno' if ok else GC.ID); sys.exit(0 if ok else 1)
