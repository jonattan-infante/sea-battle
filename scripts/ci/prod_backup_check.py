#!/usr/bin/env python3
# AC-236, el ensayo (job prod-backup-rehearsal de ci.yml): comprueba lo que dejó scripts/ci/prod-backup.sh contra la BD de
# mentira de scripts/ci/prod-backup-seed.sql. El volcado descifrado con la clave de prueba tiene el sha256 que dio el log
# (el cifrado y el descifrado no lo cambian), y los recuentos son los de la siembra: 200 filas, 1 v: 1, 1 v: 2, 66 v: 3 y
# 132 v: 4, y 132 con stock, en un Postgres de la misma versión mayor que el de origen.
#   python3 -B scripts/ci/prod_backup_check.py <ac236.json> <volcado descifrado> [<versión mayor esperada, 18>]
import hashlib
import json
import sys

SEED = {'rows': 200, 'byV': '1:1 2:1 3:66 4:132', 'withStock': 132}


def check(report, dump_sha256, major='18'):
    """La lista de fallos (vacía si todo cuadra)."""
    problems = []
    if report.get('dumpSha256') != dump_sha256:
        problems.append(f'el volcado descifrado tiene sha256 {dump_sha256} y el log dio {report.get("dumpSha256")}')
    for key, want in SEED.items():
        if report.get(key) != want:
            problems.append(f'{key}: {report.get(key)!r}, y la siembra da {want!r}')
    for key in ('prodVersion', 'restoreVersion'):
        if str(report.get(key, '')).split('.')[0] != major:
            problems.append(f'{key}: {report.get(key)!r}, y se esperaba PostgreSQL {major}')
    return problems


def main(argv):
    if len(argv) < 3:
        print('uso: prod_backup_check.py <ac236.json> <volcado descifrado> [<versión mayor>]', file=sys.stderr)
        return 2
    with open(argv[1], encoding='utf-8') as f:
        report = json.load(f)
    with open(argv[2], 'rb') as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    problems = check(report, sha, argv[3] if len(argv) > 3 else '18')
    for p in problems:
        print(f'AC-236 (ensayo): {p}')
    if problems:
        return 1
    print(f'AC-236 (ensayo): descifrado con la clave de prueba, sha256 {sha}, el del log; {report["rows"]} filas, por "v" {report["byV"]}, '
          f'{report["withStock"]} con stock, en PostgreSQL {report["prodVersion"]} y restaurado en {report["restoreVersion"]}: los de la siembra')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
