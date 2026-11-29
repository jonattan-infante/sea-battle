#!/usr/bin/env python3
# AC-235 (b): AC-90 relativo, con las trazas de Chrome que graba scripts/ci/ac90-relative.ts (un archivo por bloque:
# NN-<fase>-<par>-<brazo>.json; fase warm, aa o ab; brazo A, A2 o B).
#
# La métrica es la de AC-90 (QA-12): la duración de la tarea de nivel superior (RunTask) del hilo CrRendererMain que
# contiene cada FireAnimationFrame; una por frame. Por bloque, su p95 (rango más cercano, como standard-scene.spec.ts).
# El método de producto del 2026-11-29 (O-188 de QA-85):
#   - el calentamiento (fase warm, un bloque por build) no cuenta;
#   - por par, el cociente p95(A′) / p95(A) en la fase aa y p95(B) / p95(A) en la fase ab, y por fase, la mediana de los
#     cocientes de sus pares (≥ MIN_PAIRS pares completos);
#   - A/A: si se aleja de 1 más de un 5 % (> 1,05 o < 1/1,05), la medida queda NO VERIFICADA por ruido, no en FALLA, y
#     en el intento 1 se pide repetirla entera una vez (retry=true). La repetición depende solo del A/A;
#   - A/B: ≤ 1,10 es OK y > 1,10 es FALLA.
# Un bloque con menos de MIN_FRAMES frames, o una fase con menos de MIN_PAIRS pares, deja la medida en NO VERIFICADO.
#
# Escribe las tablas (también para $GITHUB_STEP_SUMMARY) y, en $GITHUB_OUTPUT, verdict=OK|FALLA|NO_VERIFICADO, aa, ab y
# retry=true|false. Sale con 1 solo en FALLA: NO VERIFICADO sale con 0 y, si no se repite, un aviso (::warning::),
# porque es ruido de la máquina y no del código.
#
# Uso: python3 -B scripts/ci/ac90_relative.py ac90/1 --attempt 1 [A=<etiqueta> A2=<etiqueta> B=<etiqueta>]
import bisect
import json
import math
import os
import re
import statistics
import sys

AA_MAX = 1.05
AB_MAX = 1.10
MIN_FRAMES = 20
MIN_PAIRS = 6
ATTEMPTS = 2
OTHER = {'aa': 'A2', 'ab': 'B'}  # el 2.º brazo de cada par; el 1.º es siempre A
RUN_TASK = {'RunTask', 'ThreadControllerImpl::RunTask'}
FILE = re.compile(r'^(?P<n>\d+)-(?P<phase>warm|aa|ab)-(?P<pair>\d+)-(?P<arm>A2?|B)\.json$')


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
    """[(n, fase, par, brazo, duraciones, segundos)] en orden."""
    blocks = []
    for name in sorted(os.listdir(folder)):
        m = FILE.match(name)
        if not m:
            continue
        with open(os.path.join(folder, name), encoding='utf-8') as f:
            durations, span = frame_tasks(events_of(json.load(f)))
        blocks.append((int(m.group('n')), m.group('phase'), int(m.group('pair')), m.group('arm'), durations, span))
    return blocks


def pairs_of(blocks, phase):
    """[(par, p95 de A, p95 del otro brazo, cociente)] de los pares completos de una fase, en orden."""
    by = {}
    for _, ph, pair, arm, durations, _ in blocks:
        if ph == phase:
            by.setdefault(pair, {})[arm] = durations
    out = []
    for pair in sorted(by):
        a, other = by[pair].get('A'), by[pair].get(OTHER[phase])
        if a and other:
            pa, po = pct(a, 0.95), pct(other, 0.95)
            if pa > 0:
                out.append((pair, pa, po, po / pa))
    return out


def verdict(blocks):
    """(veredicto, aa, ab, motivo, pares por fase, repetir). Repetir solo si el A/A sale de la cota."""
    counted = [b for b in blocks if b[1] != 'warm']
    pairs = {phase: pairs_of(counted, phase) for phase in OTHER}
    thin = [f'{n:02d}-{phase}-{pair}-{arm}' for n, phase, pair, arm, durations, _ in counted if len(durations) < MIN_FRAMES]
    short = [f'{phase.upper()} con {len(p)} pares' for phase, p in pairs.items() if len(p) < MIN_PAIRS]
    if thin or short:
        why = '; '.join(filter(None, [
            f'faltan frames: {", ".join(thin)} (mínimo {MIN_FRAMES} por bloque)' if thin else '',
            f'faltan pares: {", ".join(short)} (mínimo {MIN_PAIRS} por fase)' if short else '']))
        return 'NO_VERIFICADO', None, None, why, pairs, False
    aa = statistics.median(r for *_, r in pairs['aa'])
    ab = statistics.median(r for *_, r in pairs['ab'])
    if max(aa, 1 / aa) > AA_MAX:
        return 'NO_VERIFICADO', aa, ab, f'A/A {aa:.3f} fuera de [1/{AA_MAX}, {AA_MAX}]: la máquina no separa un {round((AB_MAX - 1) * 100)} %', pairs, True
    if ab > AB_MAX:
        return 'FALLA', aa, ab, f'A/B {ab:.3f} > {AB_MAX}', pairs, False
    return 'OK', aa, ab, f'A/A {aa:.3f} dentro de [1/{AA_MAX}, {AA_MAX}] y A/B {ab:.3f} ≤ {AB_MAX}', pairs, False


def report(blocks, labels=None, attempt=1):
    labels = labels or {}
    name = {'A': labels.get('A', 'A (versión anterior)'), 'A2': labels.get('A2', "A′ (la misma)"), 'B': labels.get('B', 'B (candidato)')}
    result, aa, ab, why, pairs, aa_out = verdict(blocks)
    retry = aa_out and attempt < ATTEMPTS
    lines = [f'Intento {attempt} de {ATTEMPTS}', '',
             '| Bloque | Fase | Par | Build | Frames | fps | p50 (ms) | p95 (ms) | p99 (ms) |', '|---|---|---|---|---|---|---|---|---|']
    for n, phase, pair, arm, durations, span in blocks:
        s = stats(durations)
        fps = len(durations) / span if span else float('nan')
        shown_phase = 'Calentamiento (no cuenta)' if phase == 'warm' else phase.upper()
        lines.append(f'| {n:02d} | {shown_phase} | {pair or "—"} | {name[arm]} | {s["frames"]} | {fps:.1f} | {s["p50"]:.3f} | {s["p95"]:.3f} | {s["p99"]:.3f} |')
    lines += ['', '| Fase | Par | p95 de A (ms) | p95 del otro (ms) | Cociente |', '|---|---|---|---|---|']
    for phase, items in pairs.items():
        for pair, pa, po, r in items:
            lines.append(f'| {phase.upper()} | {pair} | {pa:.3f} | {po:.3f} | {r:.3f} |')
    lines += ['',
              f'A/A = mediana de p95(A′) / p95(A) en {len(pairs["aa"])} pares = {aa:.3f} (cota [1/{AA_MAX}, {AA_MAX}])' if aa else 'A/A: —',
              f'A/B = mediana de p95(B) / p95(A) en {len(pairs["ab"])} pares = {ab:.3f} (cota ≤ {AB_MAX})' if ab else 'A/B: —']
    if retry:
        lines.append(f'**AC-90 relativo, intento {attempt}: A/A fuera de la cota; se repite la medida entera** ({why})')
    else:
        lines.append(f'**AC-90 relativo: {result.replace("_", " ")}** ({why})')
    return lines, result, aa, ab, retry


def main(argv):
    args = argv[1:]
    attempt = 1
    if '--attempt' in args:
        k = args.index('--attempt')
        attempt = int(args[k + 1])
        del args[k:k + 2]
    if not args:
        print('uso: ac90_relative.py <carpeta> [--attempt N] [A=<etiqueta> A2=<etiqueta> B=<etiqueta>]', file=sys.stderr)
        return 2
    labels = dict(a.split('=', 1) for a in args[1:] if '=' in a)
    lines, result, aa, ab, retry = report(load(args[0]), labels, attempt)
    print('\n'.join(lines))
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as f:
            f.write(f'verdict={result}\naa={aa or ""}\nab={ab or ""}\nretry={"true" if retry else "false"}\n')
    if result == 'NO_VERIFICADO' and not retry:
        print(f'::warning title=AC-90 relativo::NO VERIFICADO: {lines[-1]}')
    return 1 if result == 'FALLA' else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
