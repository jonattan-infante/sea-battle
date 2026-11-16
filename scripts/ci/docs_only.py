#!/usr/bin/env python3
# ¿El PR solo trae documentación? Lo usa el job `changes` de .github/workflows/ci.yml para saltarse el e2e (los 9 shards)
# en esos PR; `verify` corre siempre (H-29). Compara 2 commits con `git diff --name-only --no-renames -z` y escribe
# `docs_only=true|false` en la salida y en $GITHUB_OUTPUT.
#
# Cuenta como documentación todo lo de docs/ y los .md de cualquier ruta, salvo los de public/, que el juego sirve tal cual
# (y ship-glb.test.ts lista public/basis). Ningún test ni el build leen docs/ ni un .md fuera de public/: lo que los lee son
# los generadores de láminas de scripts/ux/, que no corren en la CI, y release.py (CHANGELOG.md), solo en el deploy a prod.
#
# Ante la duda, false (el e2e corre): sin archivos, con un argumento que git no entiende o si git falla. Los renombrados
# salen como borrado y alta (--no-renames), para que mover código a docs/ no cuente como solo documentación; -z da las rutas
# tal cual, sin las comillas ni los escapes de core.quotePath.
#
# Uso en el job (el commit de prueba de la fusión frente a su 1.er padre, la base: los archivos que cambia el PR):
#   python3 -B scripts/ci/docs_only.py HEAD^1 HEAD
import os
import subprocess
import sys

DOC_DIRS = ('docs/',)
SERVED_DIRS = ('public/',)
SHOWN = 20  # rutas que se escriben en el log


def is_doc(path):
    """Si un archivo del PR es documentación (no cambia nada de lo que prueba el e2e)."""
    if path.startswith(SERVED_DIRS):
        return False
    return path.startswith(DOC_DIRS) or path.endswith('.md')


def only_docs(paths):
    """True solo si hay al menos un archivo y todos son documentación."""
    paths = [p for p in paths if p]
    return bool(paths) and all(is_doc(p) for p in paths)


def changed_files(base, head, cwd=None):
    out = subprocess.run(['git', 'diff', '--name-only', '--no-renames', '-z', base, head], cwd=cwd, check=True, capture_output=True).stdout
    return [p for p in out.decode('utf-8', 'surrogateescape').split('\0') if p]


def main(argv, cwd=None):
    if len(argv) != 3:
        print('uso: docs_only.py <base> <head>', file=sys.stderr)
        return 2
    try:
        files = changed_files(argv[1], argv[2], cwd)
    except (OSError, subprocess.CalledProcessError) as e:
        detail = getattr(e, 'stderr', b'') or b''
        print(f'No se pudo sacar la lista de archivos ({e}; {detail.decode(errors="replace").strip()}): el e2e corre', file=sys.stderr)
        files = []
    result = only_docs(files)
    code = [p for p in files if not is_doc(p)]
    print(f'{len(files)} archivos en el PR, {len(code)} que no son documentación')
    for p in (code or files)[:SHOWN]:
        print(f'  {"código " if p in code else "docs   "} {p}')
    if len(code or files) > SHOWN:
        print(f'  … y {len(code or files) - SHOWN} más')
    line = f'docs_only={"true" if result else "false"}'
    print(line)
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
