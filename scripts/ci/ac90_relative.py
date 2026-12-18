#!/usr/bin/env python3
# AC-235 (b): AC-90 relativo con el método v3 (BACKLOG, «Aceptación y triaje de QA-86, QA-87 y QA-88», decisión 1), con
# las trazas de Chrome que graba scripts/ci/ac90-relative.ts. **Informativo en la 1.4** (decisión de Jonattan del
# 2026-11-30, «Informativo con alarma»; la verificación del método no pasó V1): el A/B es un dato que va al log y al texto
# del PR de la versión, sin cota de puerta. Sin alarma: la de 1,25 solo se quedaba si V2 la disparaba (punto 3), y V2
# (run 46342195008, 2 ms más por frame en B) dio 1,234. Cada intento va en su carpeta (1 y, si el
# A/A del 1 sale de la banda, 2), con un archivo por bloque, NN-<fase>-<par>-<brazo>.json (fase warm, aa o ab; par 0 en el
# calentamiento; brazo A, A2 o B), más blocks.jsonl (los reintentos de arranque) y attempt.json (el calentamiento y si
# hubo medida). En la raíz, run.json da la configuración.
#
# La métrica es la de AC-90 (QA-12): la duración de la tarea de nivel superior (RunTask) del hilo CrRendererMain que
# contiene cada FireAnimationFrame; una por frame. Por bloque, su p95 (rango más cercano, como standard-scene.spec.ts).
#   - El calentamiento (≥ 5 min al empezar el job, bloques de A y de B alternos) no cuenta. La repetición no lo repite.
#   - Después, plan(pares): por fase, ≥ 6 pares con el orden alterno dentro del par (A B, B A…; en el A/A, A A′, A′ A…), y
#     las 2 fases intercaladas (un par del A/A, uno del A/B…). Un intento con otro orden no da medida.
#   - Por par, el cociente p95(A′) / p95(A) en el A/A y p95(B) / p95(A) en el A/B; por fase, la mediana de sus pares.
#   - A/A fuera de [1/1,05, 1,05]: NO VERIFICADO por ruido de la máquina; en el intento 1 se repite la medida entera una
#     vez (--retry-check, que lee ac90-relative.ts). La repetición depende solo del A/A.
#   - Con el A/A dentro: DATO, con el A/B como dato (sin cota).
#   - Sin medida (el navegador de un bloque no arrancó tras su reintento), un bloque con menos de MIN_FRAMES frames, menos
#     de MIN_PAIRS pares o un calentamiento corto: NO VERIFICADO.
# El veredicto es el del último intento. El informe da además, para la verificación del método, si el A/B cae en la banda
# del A/A (V1: con el mismo código de juego es otro A/A), la estabilidad de A (el último tercio frente al primero, la
# regla del plan B) y, si run.json lo dice, que es el control positivo (V2).
#
# O-333, punto 3 (run.json con bPowers, AC90_B_POWERS=1 en ac90-relative.ts): el mismo build en los 2 brazos, y B con los
# poderes y la munición especial de la escena. Además de lo anterior, cada bloque que cuenta tiene que traer en blocks.jsonl
# la escena de su brazo (scene_problems): B, `powers` con barcos con poder, duelos con munición especial y halos pintados;
# A y A′, `base` sin barcos con poder ni duelos con munición especial. Si no, NO VERIFICADO. Sin el modo, un bloque que
# diga `powers` también es NO VERIFICADO; los blocks.jsonl sin `scene` (el arnés de antes) valen como siempre. El informe
# lo dice en su 1.ª línea, y la última es para el informe del punto 3, no para el texto del PR de la versión.
#
# Escribe las tablas (también para $GITHUB_STEP_SUMMARY), la línea para el texto del PR de la versión y, en $GITHUB_OUTPUT,
# verdict=DATO|NO_VERIFICADO, aa, ab, attempts y launch_retries. Nunca sale con 1 por el A/B: NO VERIFICADO sale con 0 y un
# aviso (::warning::). Sale con 1 solo si no existe la carpeta de la medida (el arnés no dejó nada).
#
# Uso: python3 -B scripts/ci/ac90_relative.py ac90 [A=<etiqueta> A2=<etiqueta> B=<etiqueta>]
#      python3 -B scripts/ci/ac90_relative.py --plan 6         (el orden de los bloques, en JSON, para ac90-relative.ts)
#      python3 -B scripts/ci/ac90_relative.py --retry-check ac90/1   (retry=true|false)
import bisect
import json
import math
import os
import re
import statistics
import sys

AA_MAX = 1.05
MIN_FRAMES = 20
MIN_PAIRS = 6
MIN_WARMUP_S = 300
ATTEMPTS = 2
STABLE_MAX = 1.10  # el plan B: «estables» si el p95 de A del primer tercio y el del último difieren menos de un 10 %
OTHER = {'aa': 'A2', 'ab': 'B'}  # el otro brazo de cada par; el de referencia es siempre A
RUN_TASK = {'RunTask', 'ThreadControllerImpl::RunTask'}
FILE = re.compile(r'^(?P<n>\d+)-(?P<phase>warm|aa|ab)-(?P<pair>\d+)-(?P<arm>A2?|B)\.json$')


def plan(pairs):
    """[(fase, par, brazo)] de un intento: los pares de las 2 fases intercalados (aa 1, ab 1, aa 2, ab 2…) y, dentro de
    cada par, A primero en los impares y el otro brazo primero en los pares."""
    out = []
    for k in range(1, pairs + 1):
        for phase in ('aa', 'ab'):
            first, second = ('A', OTHER[phase]) if k % 2 else (OTHER[phase], 'A')
            out += [(phase, k, first), (phase, k, second)]
    return out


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



def read_json(path, default=None):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def load_attempt(folder):
    """{'blocks': [(n, fase, par, brazo, duraciones, segundos)] en orden, 'meta': attempt.json o None, 'log': {n: línea de
    blocks.jsonl}}."""
    blocks = []
    for name in sorted(os.listdir(folder)):
        m = FILE.match(name)
        if not m:
            continue
        with open(os.path.join(folder, name), encoding='utf-8') as f:
            durations, span = frame_tasks(events_of(json.load(f)))
        blocks.append((int(m.group('n')), m.group('phase'), int(m.group('pair')), m.group('arm'), durations, span))
    log = {}
    try:
        with open(os.path.join(folder, 'blocks.jsonl'), encoding='utf-8') as f:
            for line in f:
                if line.strip():
                    r = json.loads(line)
                    log[r['n']] = r
    except OSError:
        pass
    return {'blocks': blocks, 'meta': read_json(os.path.join(folder, 'attempt.json')), 'log': log}


def attempts_of(root):
    """[(k, carpeta)] de los intentos (subcarpetas 1, 2…); sin subcarpetas, la raíz es el único intento."""
    subs = sorted(int(d) for d in os.listdir(root) if d.isdigit() and os.path.isdir(os.path.join(root, d)))
    return [(k, os.path.join(root, str(k))) for k in subs] or [(1, root)]


def pairs_of(counted, phase):
    """[(par, orden, p95 de A, p95 del otro, cociente)] de los pares completos de la fase."""
    by_pair = {}
    for _, ph, pair, arm, durations, _ in counted:
        if ph == phase:
            by_pair.setdefault(pair, []).append((arm, durations))
    out = []
    for pair in sorted(by_pair):
        arms = dict(by_pair[pair])
        if 'A' in arms and OTHER[phase] in arms:
            pa, po = pct(arms['A'], 0.95), pct(arms[OTHER[phase]], 0.95)
            out.append((pair, ' '.join(arm for arm, _ in by_pair[pair]), pa, po, po / pa))
    return out


def scene_problems(attempt, powers):
    """Los bloques que cuentan cuya escena (blocks.jsonl) no es la de su brazo. Con `powers` (el punto 3 de O-333), B lleva
    los poderes (barcos con poder, duelos con munición especial y halos pintados) y A y A′ no (0 y 0); sin `powers`, ningún
    bloque los lleva, y un bloque sin `scene` (el arnés de antes) vale."""
    out = []
    for n, phase, pair, arm, _, _ in attempt['blocks']:
        if phase == 'warm':
            continue
        r = attempt['log'].get(n) or {}
        name = f'{n:02d}-{phase}-{pair}-{arm}'
        want = 'powers' if powers and arm == 'B' else 'base'
        scene = r.get('scene')
        if scene is None:
            if powers:
                out.append(f'{name} sin escena en blocks.jsonl')
            continue
        if scene != want:
            out.append(f'{name} con la escena {scene}, y su brazo pide {want}')
        elif want == 'powers' and not ((r.get('withPowers') or 0) > 0 and (r.get('specialDuels') or 0) > 0 and (r.get('halos') or 0) > 0):
            out.append(f'{name} sin los poderes pintados ({r.get("withPowers")} barcos con poder, {r.get("specialDuels")} duelos con munición especial, halos {r.get("halos")})')
        elif want == 'base' and ((r.get('withPowers') or 0) != 0 or (r.get('specialDuels') or 0) != 0):
            out.append(f'{name} con poderes en la escena de siempre ({r.get("withPowers")} barcos con poder, {r.get("specialDuels")} duelos con munición especial)')
    return out


def verdict(attempt, k, powers=False):
    """(veredicto, aa, ab, motivo, pares por fase, aa fuera). El calentamiento solo se exige en el intento 1. Con `powers`,
    el punto 3 de O-333 (scene_problems)."""
    meta = attempt['meta']
    counted = [b for b in attempt['blocks'] if b[1] != 'warm']
    pairs = {phase: pairs_of(counted, phase) for phase in OTHER}
    if meta is None:
        return 'NO_VERIFICADO', None, None, 'falta attempt.json: el intento no terminó', pairs, False
    if meta.get('status') != 'medida':
        return 'NO_VERIFICADO', None, None, f'sin medida: {meta.get("reason") or meta.get("status")}', pairs, False
    problems = []
    if k == 1 and (meta.get('warmupS') or 0) < MIN_WARMUP_S:
        problems.append(f'calentamiento de {meta.get("warmupS") or 0:.0f} s < {MIN_WARMUP_S} s')
    thin = [f'{n:02d}-{ph}-{pair}-{arm}' for n, ph, pair, arm, durations, _ in counted if len(durations) < MIN_FRAMES]
    if thin:
        problems.append(f'faltan frames: {", ".join(thin)} (mínimo {MIN_FRAMES} por bloque)')
    short = [f'{ph.upper()} con {len(p)} pares' for ph, p in pairs.items() if len(p) < MIN_PAIRS]
    if short:
        problems.append(f'faltan pares: {", ".join(short)} (mínimo {MIN_PAIRS} por fase)')
    seq = [(ph, pair, arm) for _, ph, pair, arm, _, _ in counted]
    if not short and seq != plan(max(pair for _, pair, _ in seq)):
        problems.append('el orden de los bloques no es el de v3 (fases intercaladas y orden alterno dentro del par)')
    wrong = scene_problems(attempt, powers)
    if wrong:
        problems.append(f'la escena no es la de su brazo: {"; ".join(wrong)}')
    if problems:
        return 'NO_VERIFICADO', None, None, '; '.join(problems), pairs, False
    aa = statistics.median(r for *_, r in pairs['aa'])
    ab = statistics.median(r for *_, r in pairs['ab'])
    if max(aa, 1 / aa) > AA_MAX:
        return 'NO_VERIFICADO', aa, ab, f'A/A {aa:.3f} fuera de [1/{AA_MAX}, {AA_MAX}]: ruido de la máquina', pairs, True
    return 'DATO', aa, ab, f'A/A {aa:.3f} dentro de [1/{AA_MAX}, {AA_MAX}]', pairs, False


def stability(counted):
    """p95 de los frames de A del último tercio de los bloques que cuentan entre el del primer tercio (la regla del plan B)."""
    third = len(counted) // 3
    if third == 0:
        return None
    first = [d for _, _, _, arm, ds, _ in counted[:third] if arm == 'A' for d in ds]
    last = [d for _, _, _, arm, ds, _ in counted[-third:] if arm == 'A' for d in ds]
    return pct(last, 0.95) / pct(first, 0.95) if first and last else None


def attempt_lines(k, attempt, result, aa, ab, why, pairs, retry, name):
    meta = attempt['meta'] or {}
    warm = [b for b in attempt['blocks'] if b[1] == 'warm']
    counted = [b for b in attempt['blocks'] if b[1] != 'warm']
    lines = [f'#### Intento {k} de {ATTEMPTS}', '']
    if warm:
        lines.append(f'Calentamiento: {len(warm)} bloques ({" ".join(b[3] for b in warm)}), {meta.get("warmupS") or 0:.0f} s; no cuentan')
    else:
        lines.append('Sin calentamiento: la repetición no lo repite' if k > 1 else 'Sin calentamiento')
    retried = sorted(n for n, r in attempt['log'].items() if r.get('launchRetries'))
    lines.append(f'Reintentos de arranque: {len(retried)}' + (f' ({"bloque" if len(retried) == 1 else "bloques"} {" y ".join(f"{n:02d}" for n in retried)})' if retried else ''))
    lines += ['', '| Bloque | Fase | Par | Build | Frames | fps | p50 (ms) | p95 (ms) | p99 (ms) |', '|---|---|---|---|---|---|---|---|---|']
    for n, phase, pair, arm, durations, span in attempt['blocks']:
        s = stats(durations)
        fps = len(durations) / span if span else float('nan')
        shown = 'Calentamiento' if phase == 'warm' else phase.upper()
        lines.append(f'| {n:02d} | {shown} | {pair or "—"} | {name[arm]} | {s["frames"]} | {fps:.1f} | {s["p50"]:.3f} | {s["p95"]:.3f} | {s["p99"]:.3f} |')
    lines += ['', '| Fase | Par | Orden | p95 de A (ms) | p95 del otro (ms) | Cociente |', '|---|---|---|---|---|---|']
    for phase, items in pairs.items():
        for pair, order, pa, po, r in items:
            lines.append(f'| {phase.upper()} | {pair} | {order.replace("A2", "A′")} | {pa:.3f} | {po:.3f} | {r:.3f} |')
    lines += ['',
              f'A/A = mediana de p95(A′) / p95(A) en {len(pairs["aa"])} pares = {aa:.3f} (cota [1/{AA_MAX}, {AA_MAX}])' if aa else 'A/A: —',
              f'A/B = mediana de p95(B) / p95(A) en {len(pairs["ab"])} pares = {ab:.3f} (dato, sin cota)' if ab else 'A/B: —']
    if ab:
        inside = max(ab, 1 / ab) <= AA_MAX
        lines.append(f'V1 (con el mismo código de juego, el A/B es otro A/A): A/B {ab:.3f} {"dentro de" if inside else "fuera de"} [1/{AA_MAX}, {AA_MAX}]')
    st = stability(counted)
    if st:
        lines.append(f'Estabilidad: p95 de A en el último tercio / en el primero = {st:.3f} ({"estables" if max(st, 1 / st) < STABLE_MAX else "no estables"}: {"<" if max(st, 1 / st) < STABLE_MAX else "≥"} {round((STABLE_MAX - 1) * 100)} %)')
    lines.append(f'Intento {k}: {result.replace("_", " ")} ({why})' + ('; A/A fuera de la cota: se repite la medida entera' if retry else ''))
    return lines


def title_of(root):
    """El título del resumen y de los avisos: el punto 3 de O-333 (run.json con bPowers) o el AC-235 (b) de la versión."""
    run = read_json(os.path.join(root, 'run.json'), {}) or {}
    return 'O-333, punto 3 (dato)' if run.get('bPowers') else 'AC-235 (b), informativo'


def report(root, labels=None):
    labels = labels or {}
    run = read_json(os.path.join(root, 'run.json'), {}) or {}
    powers = bool(run.get('bPowers'))
    title = title_of(root)
    default = ('A (sin poderes)', 'A′ (sin poderes, otra vez)', 'B (con los poderes)') if powers else ('A (versión anterior)', 'A′ (la misma)', 'B (candidato)')
    name = {'A': labels.get('A', default[0]), 'A2': labels.get('A2', default[1]), 'B': labels.get('B', default[2])}
    lines = []
    if powers:
        lines += ['**O-333, punto 3: el mismo build en los 2 brazos; B con los poderes y la munición especial de la escena, A y A′ sin ellos. Es un dato del punto 3, no el A/B de la versión.**', '']
    if run.get('bExtraMs'):
        lines += [f'**Control positivo (V2): +{run["bExtraMs"]} ms de trabajo en cada frame del brazo B, puesto por el arnés. No es una medida del candidato.**', '']
    attempts = attempts_of(root) if os.path.isdir(root) else []
    if not attempts:
        return lines + [f'**{title}: sin medida** (no hay ningún intento: el arnés no dejó medida)'], None, None, None, 0, 0
    result, aa, ab, why, retries = 'NO_VERIFICADO', None, None, 'sin intentos', 0
    for k, folder in attempts:
        attempt = load_attempt(folder)
        result, aa, ab, why, pairs, aa_out = verdict(attempt, k, powers)
        retries += sum(1 for r in attempt['log'].values() if r.get('launchRetries'))
        lines += attempt_lines(k, attempt, result, aa, ab, why, pairs, aa_out and k < ATTEMPTS, name) + ['']
    last = attempts[-1][0]
    comma = lambda x: f'{x:.3f}'.replace('.', ',')
    shown = f'A/B {comma(ab)}, A/A {comma(aa)}' if ab and aa else 'sin A/B'
    lines.append(f'**{title}: {result.replace("_", " ")}, {shown}** (intento {last} de {ATTEMPTS}; {why})')
    note = '' if result == 'DATO' else f'; NO VERIFICADO: {why}'
    if powers:
        lines += ['', f'Para el informe del punto 3 de O-333: «{shown} ({name["B"]} frente a {name["A"]}, el mismo build; medianas de {len(pairs["ab"])} pares, intento {last} de {ATTEMPTS}{note})».']
    else:
        lines += ['', f'Para el texto del PR de la versión: «AC-235 (b), informativo (sin cota en la 1.4): {shown} ({name["B"]} frente a {name["A"]}; medianas de {len(pairs["ab"])} pares, intento {last} de {ATTEMPTS}{note})».']
    return lines, result, aa, ab, len(attempts), retries


def main(argv):
    args = argv[1:]
    if args[:1] == ['--plan']:
        print(json.dumps(plan(int(args[1]))))
        return 0
    if args[:1] == ['--retry-check']:
        k = int(os.path.basename(os.path.normpath(args[1]))) if os.path.basename(os.path.normpath(args[1])).isdigit() else 1
        run = read_json(os.path.join(os.path.dirname(os.path.normpath(args[1])), 'run.json'), {}) or {}
        _, _, _, _, _, aa_out = verdict(load_attempt(args[1]), k, bool(run.get('bPowers')))
        print(f'retry={"true" if aa_out and k < ATTEMPTS else "false"}')
        return 0
    if not args:
        print('uso: ac90_relative.py <carpeta> [A=<etiqueta> A2=<etiqueta> B=<etiqueta>] | --plan N | --retry-check <intento>', file=sys.stderr)
        return 2
    labels = dict(a.split('=', 1) for a in args[1:] if '=' in a)
    lines, result, aa, ab, attempts, retries = report(args[0], labels)
    print('\n'.join(lines))
    if result is None:
        title = title_of(args[0])
        print(f'::error title={"AC-235 (b)" if title.startswith("AC-235") else title}::{lines[-1]}')
        return 1
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as f:
            f.write(f'verdict={result}\naa={aa or ""}\nab={ab or ""}\nattempts={attempts}\nlaunch_retries={retries}\n')
    if result == 'NO_VERIFICADO':
        print(f'::warning title={title_of(args[0])}::NO VERIFICADO: {lines[-3]}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
