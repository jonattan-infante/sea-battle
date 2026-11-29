#!/usr/bin/env python3
# AC-235 (a): ¿da GPU real este runner? Lee de la entrada las líneas JSON de scripts/ci/gpu-probe.ts (una por navegador) y
# clasifica UNMASKED_RENDERER_WEBGL con la regla de AC-235 (a), BACKLOG §8 de «Triaje de QA-80»: vale como GPU real si
# nombra una GPU de Apple (Apple M1, M2…) y no SwiftShader, llvmpipe ni un dispositivo paravirtual. Escribe una tabla
# (también para $GITHUB_STEP_SUMMARY) y, en $GITHUB_OUTPUT, gpu_real=true|false y renderer=<la cadena del navegador que
# decide>. Sale con 0 siempre que haya leído al menos un navegador: que no haya GPU real es un resultado, no un fallo
# del job; lo leen los jobs de (c) y (d). Sale con 2 si no hay ninguna línea válida.
#
# Uso: npx tsx scripts/ci/gpu-probe.ts | python3 -B scripts/ci/gpu_probe.py
import json
import os
import re
import sys

APPLE_GPU = re.compile(r'\bApple (M\d+( (Pro|Max|Ultra))?|GPU)\b', re.I)


def classify(renderer):
    """'gpu' (GPU de Apple real), 'paravirtual', 'software' u 'otra' (una GPU que no es de Apple, o nada)."""
    if not renderer:
        return 'otra'
    if re.search(r'swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen', renderer, re.I):
        return 'software'
    if re.search(r'paravirtual|virtual', renderer, re.I):
        return 'paravirtual'
    if APPLE_GPU.search(renderer):
        return 'gpu'
    return 'otra'


def renderer_of(probe):
    for kind in ('webgl2', 'webgl'):
        info = probe.get(kind)
        if isinstance(info, dict) and info.get('renderer'):
            return info['renderer']
    return ''


def read(lines):
    probes = []
    for line in lines:
        line = line.strip()
        if not line.startswith('{'):
            continue
        try:
            probes.append(json.loads(line))
        except ValueError:
            continue
    return probes


def verdict(probes):
    """(gpu_real, renderer que decide, filas de la tabla). Decide el primero que da GPU real; si ninguno, el primero que
    respondió."""
    rows, decided = [], None
    for p in probes:
        if not p.get('ok'):
            rows.append((p.get('channel', '?'), '—', f'no arrancó: {p.get("error", "")}', '—'))
            continue
        r = renderer_of(p)
        kind = classify(r)
        status = '; '.join(s for s in p.get('featureStatus', []) if re.match(r'(WebGL2?|WebGPU|Rasterization|Compositing)\b', s)) or '—'
        rows.append((p['channel'], p.get('version', '?'), r or '(sin WebGL)', f'{kind} · {status}'))
        if kind == 'gpu' and (decided is None or decided[0] is False):
            decided = (True, r)
        elif decided is None:
            decided = (False, r)
    if decided is None:
        return None, '', rows
    return decided[0], decided[1], rows


def main(argv, stdin=sys.stdin):
    probes = read(stdin)
    gpu_real, renderer, rows = verdict(probes)
    print('| Navegador | Versión | UNMASKED_RENDERER_WEBGL | Clase · chrome://gpu |')
    print('|---|---|---|---|')
    for row in rows:
        print('| ' + ' | '.join(str(c).replace('|', '/') for c in row) + ' |')
    if gpu_real is None:
        print('Sin ningún navegador que responda: NO VERIFICADO')
        return 2
    print(f'gpu_real={"true" if gpu_real else "false"} ({renderer})')
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as f:
            f.write(f'gpu_real={"true" if gpu_real else "false"}\n')
            f.write('renderer=' + renderer.replace('\n', ' ') + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
