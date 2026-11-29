#!/usr/bin/env python3
# AC-235 (b): AC-90 relativo, con las trazas de Chrome que graba scripts/ci/ac90-relative.ts (un archivo por bloque:
# NN-<fase>-<brazo>.json, fase aa o ab, brazo A, A2 o B).
#
# La métrica es la de AC-90 (QA-12): la duración de la tarea de nivel superior (RunTask) del hilo CrRendererMain que
# contiene cada FireAnimationFrame; una por frame. Por brazo se juntan los frames de sus 3 bloques y se toma el p95
# (rango más cercano, como standard-scene.spec.ts).
#   - A/A: p95(A′) / p95(A) en la fase aa. Si se aleja de 1 más de un 5 % (> 1,05 o < 1/1,05), la medida queda NO
#     VERIFICADA por ruido, no en FALLA.
#   - A/B: p95(B) / p95(A) en la fase ab; ≤ 1,10 es OK y > 1,10 es FALLA.
# Un bloque con menos de MIN_FRAMES frames o sin el hilo deja la medida en NO VERIFICADO.
#
# Escribe las tablas (también para $GITHUB_STEP_SUMMARY) y, en $GITHUB_OUTPUT, verdict=OK|FALLA|NO_VERIFICADO, aa y ab.
# Sale con 1 solo en FALLA: NO VERIFICADO sale con 0 y un aviso (::warning::), porque es ruido de la máquina y no del
# código.
#
# Uso: python3 -B scripts/ci/ac90_relative.py ac90
import bisect
import json
import math
import os
import re
import sys

AA_MAX = 1.05
AB_MAX = 1.10
MIN_FRAMES = 20
RUN_TASK = {'RunTask', 'ThreadControllerImpl::RunTask'}
FILE = re.compile(r'^(?P<n>\d+)-(?P<phase>aa|ab)-(?P<arm>A2?|B)\.json$')


def events_of(data):
    return data.get('traceEvents', []) if isinstance(data, dict) else data


def frame_tasks(events):
    """Duraciones (ms) de las RunTask de nivel superior del CrRendererMain que contienen un FireAnimationFrame, y los
    segundos que cubre la traza en ese hilo. Si hay varios CrRendererMain, el que tiene más FireAnimationFrame."""
    main_threads = {(e.get('pid'), e.get('tid')) for e in events
                    if e.get('ph') == 'M' and e.get('name') == 'thread_name' and (e.get('args') or {}).get('name') == 'CrRendererMain'}
    tasks, fafs = {}, {}
    for e in events:
        key = (e.get('pid'), e.get('tid'))
        if key not in main_threads or e.get('ph') != 'X' or 'ts' not in e:
            continue
        if e.get('name') in RUN_TASK and 'dur' in e:
            tasks.setdefault(key, []).append((e['ts'], e['ts'] + e['dur']))
        elif e.get('name') == 'FireAnimationFrame':
            fafs.setdefault(key, []).append(e['ts'])
    if not fafs:
        return [], 0.0
    key = max(fafs, key=lambda k: len(fafs[k]))
    starts = sorted(fafs[key])
    top, end = [], float('-inf')
    # la exterior primero si 2 empiezan a la vez (ThreadControllerImpl::RunTask de toplevel envuelve a RunTask)
    for s, e in sorted(tasks.get(key, []), key=lambda t: (t[0], -t[1])):
        if s >= end:  # de nivel superior: no está dentro de la anterior
            top.append((s, e))
            end = e
        else:
            end = max(end, e)
    durations = []
    for s, e in top:
        i = bisect.bisect_left(starts, s)
        if i < len(starts) and starts[i] <= e:
            durations.append((e - s) / 1000.0)
    span = (top[-1][1] - top[0][0]) / 1e6 if top else 0.0
    return durations, span


def pct(xs, p):
    """Rango más cercano: el valor en la posición ⌈p·n⌉ (round quita el error de coma flotante de 0,95 · 100)."""
    s = sorted(xs)
    return s[max(0, math.ceil(round(p * len(s), 9)) - 1)] if s else float('nan')


def stats(xs):
    return {'frames': len(xs), 'p50': pct(xs, 0.5), 'p95': pct(xs, 0.95), 'p99': pct(xs, 0.99), 'mean': sum(xs) / len(xs) if xs else float('nan')}


def load(folder):
    """[(n, fase, brazo, duraciones, segundos)] en orden."""
    blocks = []
    for name in sorted(os.listdir(folder)):
        m = FILE.match(name)
        if not m:
            continue
        with open(os.path.join(folder, name), encoding='utf-8') as f:
            durations, span = frame_tasks(events_of(json.load(f)))
        blocks.append((int(m.group('n')), m.group('phase'), m.group('arm'), durations, span))
    return blocks


def verdict(blocks):
    """(veredicto, aa, ab, motivo, por brazo)."""
    pools = {}
    for _, phase, arm, durations, _ in blocks:
        pools.setdefault((phase, arm), []).extend(durations)
    need = [('aa', 'A'), ('aa', 'A2'), ('ab', 'A'), ('ab', 'B')]
    arms = {k: stats(pools.get(k, [])) for k in need}
    thin = [f'{n:02d}-{phase}-{arm}' for n, phase, arm, durations, _ in blocks if len(durations) < MIN_FRAMES]
    if any(arms[k]['frames'] == 0 for k in need) or thin:
        missing = [f'{p}-{a}' for p, a in need if arms[(p, a)]['frames'] == 0]
        return 'NO_VERIFICADO', None, None, f'faltan frames: {", ".join(missing + thin)} (mínimo {MIN_FRAMES} por bloque)', arms
    aa = arms[('aa', 'A2')]['p95'] / arms[('aa', 'A')]['p95']
    ab = arms[('ab', 'B')]['p95'] / arms[('ab', 'A')]['p95']
    if max(aa, 1 / aa) > AA_MAX:
        return 'NO_VERIFICADO', aa, ab, f'A/A {aa:.3f} fuera de [1/{AA_MAX}, {AA_MAX}]: la máquina no separa un {round((AB_MAX - 1) * 100)} %', arms
    if ab > AB_MAX:
        return 'FALLA', aa, ab, f'A/B {ab:.3f} > {AB_MAX}', arms
    return 'OK', aa, ab, f'A/A {aa:.3f} dentro de [1/{AA_MAX}, {AA_MAX}] y A/B {ab:.3f} ≤ {AB_MAX}', arms


def report(blocks, labels=None):
    labels = labels or {}
    name = {'A': labels.get('A', 'A (versión anterior)'), 'A2': labels.get('A2', "A′ (la misma)"), 'B': labels.get('B', 'B (candidato)')}
    result, aa, ab, why, arms = verdict(blocks)
    lines = ['| Bloque | Fase | Build | Frames | fps | p50 (ms) | p95 (ms) | p99 (ms) |', '|---|---|---|---|---|---|---|---|']
    for n, phase, arm, durations, span in blocks:
        s = stats(durations)
        fps = len(durations) / span if span else float('nan')
        lines.append(f'| {n:02d} | {phase.upper()} | {name[arm]} | {s["frames"]} | {fps:.1f} | {s["p50"]:.3f} | {s["p95"]:.3f} | {s["p99"]:.3f} |')
    lines += ['', '| Fase | Build | Frames | p50 (ms) | p95 (ms) | Media (ms) |', '|---|---|---|---|---|---|']
    for (phase, arm), s in arms.items():
        lines.append(f'| {phase.upper()} | {name[arm]} | {s["frames"]} | {s["p50"]:.3f} | {s["p95"]:.3f} | {s["mean"]:.3f} |')
    lines += ['', f'A/A = p95(A′) / p95(A) = {aa:.3f} (cota ≤ {AA_MAX})' if aa else 'A/A: —',
              f'A/B = p95(B) / p95(A) = {ab:.3f} (cota ≤ {AB_MAX})' if ab else 'A/B: —',
              f'**AC-90 relativo: {result.replace("_", " ")}** ({why})']
    return lines, result, aa, ab


def main(argv):
    if len(argv) < 2:
        print('uso: ac90_relative.py <carpeta> [A=<etiqueta> B=<etiqueta>]', file=sys.stderr)
        return 2
    labels = dict(a.split('=', 1) for a in argv[2:] if '=' in a)
    blocks = load(argv[1])
    lines, result, aa, ab = report(blocks, labels)
    print('\n'.join(lines))
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as f:
            f.write(f'verdict={result}\naa={aa or ""}\nab={ab or ""}\n')
    if result == 'NO_VERIFICADO':
        print(f'::warning title=AC-90 relativo::NO VERIFICADO: {lines[-1]}')
    return 1 if result == 'FALLA' else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
