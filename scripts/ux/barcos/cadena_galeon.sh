#!/bin/sh
# Uso (desde la raíz del repo): el Galeón del tesoro (D88 v2) de principio a fin, del generador del juego al GLB de la entrega:
#   UX_OUT=<carpeta> UX_PYTHON=<python3 con numpy y Pillow> UX_TURNO=<archivo de flock, opcional> \
#     npx -y -p node@24 -p @gltf-transform/cli@4.5.1 -c 'sh scripts/ux/barcos/cadena_galeon.sh'
#   →  $UX_OUT/entrega/dentro/npc_merchant_galleon.glb, con la KTX2 y el respaldo en el BIN, y entrega-galeon.json
# El paso 4c y public/models los hace después el juego, con la sha256 que imprime al final:
#   npx tsx scripts/glb/stage-model.ts $UX_OUT/entrega/dentro/npc_merchant_galleon.glb <sha256>
# Necesita Blender 5.2.2 (`blender`) y KTX-Software 4.4.2 (`ktx`) en el PATH, y node_modules del repo. El horneado y el export
# de Blender piden turno con UX_TURNO. No corre en la CI.
set -eu
: "${UX_OUT:?falta UX_OUT (ver la cabecera)}"
PY="${UX_PYTHON:-python3}"; C="$UX_OUT/cadena"; export UX_OUT
for t in blender ktx gltf-transform "$PY"; do command -v "$t" >/dev/null || { echo "falta $t en el PATH" >&2; exit 1; }; done
turno() { if [ -n "${UX_TURNO:-}" ]; then flock "$UX_TURNO" "$@"; else "$@"; fi; }
bl() { turno blender -b --factory-startup -t 1 --python-exit-code 1 --python scripts/ux/barcos/blender_curvo.py -- galeon "$@"; }
mkdir -p "$C/comp"
node_modules/.bin/tsx scripts/ux/laminas/code/export-rig-galeon2.ts "$C/galleon-rig.json"  # el aparejo y los cañones
"$PY" -I scripts/ux/barcos/galeon_curvo.py                                                  # el casco, la carga y el atlas base
bl bake 1024 64                                                                             # la oclusión
"$PY" -I scripts/ux/barcos/galeon_curvo.py                                                  # el atlas con la oclusión
"$PY" -I scripts/ux/barcos/sockets_galeon.py
bl export
ktx create --generate-mipmap --encode basis-lz --assign-tf srgb --assign-primaries bt709 --format R8G8B8_SRGB --threads 1 \
  --max-endpoints 1024 --max-selectors 1024 "$C/atlas_galeon_out.png" "$C/comp/atlas_galeon.ktx2"  # como comprimir_cadena.sh
"$PY" -I scripts/ux/barcos/entregar.py galeon
sha256sum "$UX_OUT/entrega/dentro/npc_merchant_galleon.glb"
