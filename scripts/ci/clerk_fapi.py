#!/usr/bin/env python3
# AC-234: ¿algún test de invitado pide algo a la Frontend API de Clerk de desarrollo (*.clerk.accounts.dev)? Lee las
# trazas de Playwright de una carpeta (test-results, con E2E_TRACE=network para que haya una por test) y cuenta, por test,
# las peticiones a ese dominio, también las que fallan (con E2E_BLOCK_CLERK_FAPI=1 fallan todas por DNS, pero la traza las
# registra igual). Un test es «de Clerk» si su título (o el de su describe) lleva la etiqueta @clerk: son los que abren el
# servidor sin invitado (PORTS.auth). La etiqueta es una palabra entera, como las de Playwright: «@clerk/clerk-js» en un
# título no la lleva (O-191). Sale con 1 si alguno que no lo es pidió algo, y con 2 si no hay ninguna traza o si las trazas
# no traen ninguna petición (Playwright solo graba la red con snapshots: true): sin red no se ha verificado nada.
#
# Cada traza es un zip con un par de entradas por contexto: `trace.trace` y `trace.network`, o, con varios contextos,
# `0-trace.trace` y `0-trace.network`, `1-…`. En el .trace, el evento context-options lleva el título del test
# («auth-gate.spec.ts:25 › P0 … @clerk › RSC: …», playwright/lib/worker/testTracing.js, traceTitle); en el .network,
# cada línea resource-snapshot lleva snapshot.request.url.
#
# De las URL se escribe solo el origen y la ruta: la query de la Frontend API puede llevar tokens de Clerk, y el log es
# público.
#
# Uso: python3 -B scripts/ci/clerk_fapi.py test-results
import json
import os
import re
import sys
import zipfile
from urllib.parse import urlsplit

FAPI_HOST = re.compile(r'(^|\.)clerk\.accounts\.dev$')
CLERK_TAG = '@clerk'
CLERK_TAG_WORD = re.compile(r'(?<!\S)@clerk(?!\S)')  # entre espacios, o al principio o al final
ENTRY = re.compile(r'^(?P<prefix>(\d+-)?)trace\.(?P<kind>trace|network)$')
EXAMPLES = 3


def is_fapi(url):
    try:
        host = (urlsplit(url).hostname or '').lower()
    except ValueError:
        return False
    return bool(FAPI_HOST.search(host))


def shown(url):
    """Origen y ruta, sin query ni fragmento (pueden llevar tokens)."""
    parts = urlsplit(url)
    return f'{parts.scheme}://{parts.netloc}{parts.path}'


def is_clerk(title):
    """Si el título (con los de sus describe, separados por « › ») lleva la etiqueta @clerk como palabra entera."""
    return bool(CLERK_TAG_WORD.search(title))


def json_lines(data):
    for line in data.decode('utf-8', 'replace').splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            yield json.loads(line)
        except ValueError:
            continue


def title_of(trace_bytes):
    for event in json_lines(trace_bytes):
        if event.get('type') == 'context-options' and event.get('title'):
            return event['title']
    return None


def urls_of(network_bytes):
    for event in json_lines(network_bytes):
        if event.get('type') != 'resource-snapshot':
            continue
        url = ((event.get('snapshot') or {}).get('request') or {}).get('url')
        if isinstance(url, str):
            yield url


def read_trace(path):
    """[(título, [urls])] de cada contexto de una traza."""
    titles, networks = {}, {}
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            m = ENTRY.match(name)
            if not m:
                continue
            data = z.read(name)
            if m.group('kind') == 'trace':
                titles[m.group('prefix')] = title_of(data)
            else:
                networks[m.group('prefix')] = list(urls_of(data))
    return [(titles.get(prefix) or f'(sin título) {path}', urls) for prefix, urls in sorted(networks.items())]


def find_traces(root):
    for folder, _, files in os.walk(root):
        for f in sorted(files):
            if f.startswith('trace') and f.endswith('.zip'):
                yield os.path.join(folder, f)


def tally(root):
    """{título: {'requests': n, 'fapi': [urls]}} y el número de trazas leídas."""
    tests, traces = {}, 0
    for path in sorted(find_traces(root)):
        traces += 1
        try:
            contexts = read_trace(path)
        except (OSError, zipfile.BadZipFile) as e:
            print(f'No se pudo leer {path}: {e}', file=sys.stderr)
            continue
        for title, urls in contexts:
            t = tests.setdefault(title, {'requests': 0, 'fapi': []})
            t['requests'] += len(urls)
            t['fapi'].extend(u for u in urls if is_fapi(u))
    return tests, traces


def report(tests, traces):
    """Las líneas del informe y el código de salida."""
    clerk = {t: v for t, v in tests.items() if is_clerk(t)}
    guest = {t: v for t, v in tests.items() if not is_clerk(t)}
    bad = {t: v for t, v in guest.items() if v['fapi']}
    lines = [
        f'{traces} trazas, {len(tests)} tests con traza ({len(guest)} de invitado, {len(clerk)} {CLERK_TAG}), '
        f'{sum(v["requests"] for v in tests.values())} peticiones en total',
        f'Peticiones a *.clerk.accounts.dev: {sum(len(v["fapi"]) for v in guest.values())} en los tests de invitado '
        f'({len(bad)} tests) y {sum(len(v["fapi"]) for v in clerk.values())} en los {CLERK_TAG} '
        f'({sum(1 for v in clerk.values() if v["fapi"])} tests)',
    ]
    for group, items in (('INVITADO (no debería)', bad), (CLERK_TAG, {t: v for t, v in clerk.items() if v['fapi']})):
        for title, v in sorted(items.items()):
            examples = ', '.join(sorted({shown(u) for u in v['fapi']})[:EXAMPLES])
            lines.append(f'  {group}: {len(v["fapi"])} · {title} · {examples}')
    if traces == 0:
        lines.append('Sin trazas: NO VERIFICADO (¿corrió con E2E_TRACE=network?)')
        return lines, 2
    if not any(v['requests'] for v in tests.values()):
        lines.append('Las trazas no traen ninguna petición: NO VERIFICADO (la red solo se graba con snapshots: true)')
        return lines, 2
    if bad:
        lines.append(f'FALLA: {len(bad)} tests de invitado piden algo a la Frontend API de Clerk (AC-234)')
        return lines, 1
    lines.append('OK: ningún test de invitado pide nada a la Frontend API de Clerk (AC-234)')
    return lines, 0


def main(argv):
    if len(argv) != 2:
        print('uso: clerk_fapi.py <carpeta con trazas>', file=sys.stderr)
        return 2
    lines, code = report(*tally(argv[1]))
    print('\n'.join(lines))
    return code


if __name__ == '__main__':
    sys.exit(main(sys.argv))
