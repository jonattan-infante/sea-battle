# Unitarios de la copia de prod (AC-236): scripts/ci/prod-backup.sh, prod_backup_check.py y la clave pública del repo.
# La comprobación de la clave y del ensayo corren siempre. La copia entera (sembrar una BD de mentira, volcar, restaurar,
# cifrar, descifrar con una clave de prueba y comparar; el control con una URL sin BD; y el marcador, que falla antes de
# conectar) corre si hay Postgres (PG_BIN, o initdb en el PATH o en /usr/lib/postgresql/*/bin) y age (AGE_BIN o el
# PATH); si no, se salta. En la CI, la copia entera la hace el ensayo prod-backup-rehearsal de ci.yml.
import glob
import hashlib
import json
import os
import shutil
import socket
import subprocess
import tempfile
import unittest

from prod_backup_check import check

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SCRIPT = os.path.join(HERE, 'prod-backup.sh')
SEED = os.path.join(HERE, 'prod-backup-seed.sql')
PUB = os.path.join(ROOT, '.github', 'age', 'prod-backup.pub')
VALID = 'age1' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l' + 'qpzry9x8gf2tvdw0s3jn54khce'  # age1 y 58 caracteres bech32


def run(args, env=None, **kw):
    return subprocess.run(['bash', SCRIPT, *args], capture_output=True, text=True, env=env, **kw)


class Recipients(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def file(self, text):
        path = os.path.join(self.tmp.name, 'pub')
        with open(path, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
        return path

    def test_la_del_repo_es_el_marcador_o_una_clave_valida(self):
        with open(PUB, encoding='utf-8') as f:
            text = f.read()
        out = run(['--check-recipients', PUB])
        if 'PENDIENTE-DE-JONATTAN' in text:
            self.assertEqual(out.returncode, 1)
            self.assertIn('es todavía el marcador: falta la de Jonattan', out.stdout)
        else:
            self.assertEqual(out.returncode, 0, out.stdout)

    def test_una_clave_con_comentarios_y_crlf(self):
        out = run(['--check-recipients', self.file(f'# la de Jonattan\r\n\r\n{VALID}\r\n')])
        self.assertEqual(out.returncode, 0, out.stdout)
        self.assertIn('tiene 1 destinatario(s)', out.stdout)

    def test_sin_ninguna_clave(self):
        out = run(['--check-recipients', self.file('# nada\n\n')])
        self.assertEqual(out.returncode, 1)
        self.assertIn('no tiene ninguna clave pública de age', out.stdout)

    def test_un_caracter_que_no_es_bech32(self):
        out = run(['--check-recipients', self.file(VALID[:-1] + 'b\n')])  # la b no está en bech32
        self.assertEqual(out.returncode, 1)
        self.assertIn('no tiene una clave pública de age válida', out.stdout)

    def test_una_clave_real_de_age_keygen_vale(self):
        if not AGE:
            self.skipTest('sin age-keygen')
        ident = os.path.join(self.tmp.name, 'id')
        subprocess.run([f'{AGE}/age-keygen', '-o', ident], check=True, capture_output=True)
        pub = subprocess.run([f'{AGE}/age-keygen', '-y', ident], check=True, capture_output=True, text=True).stdout
        self.assertEqual(run(['--check-recipients', self.file(pub)]).returncode, 0)

    def test_una_clave_corta(self):
        out = run(['--check-recipients', self.file(VALID[:-1] + '\n')])
        self.assertEqual(out.returncode, 1)

    def test_sin_archivo(self):
        out = run(['--check-recipients', os.path.join(self.tmp.name, 'no-existe')])
        self.assertEqual(out.returncode, 1)
        self.assertIn('no existe la clave pública de age', out.stdout)


class RehearsalCheck(unittest.TestCase):
    REPORT = {'dumpSha256': 'abc', 'rows': 200, 'byV': '1:1 2:1 3:66 4:132', 'withStock': 132, 'prodVersion': '18.6', 'restoreVersion': '18.1'}

    def test_cuadra(self):
        self.assertEqual(check(self.REPORT, 'abc'), [])

    def test_otro_sha256(self):
        self.assertIn('el volcado descifrado tiene sha256 abd', check(self.REPORT, 'abd')[0])

    def test_otros_recuentos(self):
        self.assertEqual(len(check({**self.REPORT, 'rows': 199, 'withStock': 0}, 'abc')), 2)

    def test_otra_version_mayor(self):
        self.assertEqual(len(check({**self.REPORT, 'restoreVersion': '17.4'}, 'abc')), 1)


def pg_bin():
    if os.environ.get('PG_BIN'):
        return os.environ['PG_BIN']
    found = shutil.which('initdb')
    if found:
        return os.path.dirname(found)
    dirs = sorted(glob.glob('/usr/lib/postgresql/*/bin/initdb'))
    return os.path.dirname(dirs[-1]) if dirs else None


def age_dir():
    if os.environ.get('AGE_BIN'):
        return os.environ['AGE_BIN']
    found = shutil.which('age')
    return os.path.dirname(found) if found and shutil.which('age-keygen') else None


PG, AGE = pg_bin(), age_dir()


@unittest.skipUnless(PG and AGE, 'sin Postgres o sin age: la copia entera la hace el ensayo prod-backup-rehearsal de ci.yml')
class WholeBackup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Directorio corto: la ruta del socket Unix tiene un máximo de 107 bytes
        cls.tmp = tempfile.mkdtemp(prefix='ac236t.', dir='/tmp')
        cls.port = cls.free_port()
        data = os.path.join(cls.tmp, 'origen')
        subprocess.run([f'{PG}/initdb', '-D', data, '-U', 'postgres', '--auth-local=trust', '--auth-host=scram-sha-256', '--encoding=UTF8', '--no-sync'], check=True, capture_output=True)
        subprocess.run([f'{PG}/pg_ctl', '-D', data, '-o', f"-c listen_addresses=127.0.0.1 -c port={cls.port} -c unix_socket_directories={cls.tmp}", '-l', os.path.join(cls.tmp, 'origen.log'), '-w', 'start'], check=True, capture_output=True)
        subprocess.run([f'{PG}/psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', cls.tmp, '-p', str(cls.port), '-U', 'postgres', '-d', 'postgres', '-f', SEED], check=True, capture_output=True)
        cls.identity = os.path.join(cls.tmp, 'identidad.txt')
        cls.pub = os.path.join(cls.tmp, 'prueba.pub')
        subprocess.run([f'{AGE}/age-keygen', '-o', cls.identity], check=True, capture_output=True)
        with open(cls.pub, 'w') as f:
            subprocess.run([f'{AGE}/age-keygen', '-y', cls.identity], check=True, stdout=f)

    @classmethod
    def tearDownClass(cls):
        subprocess.run([f'{PG}/pg_ctl', '-D', os.path.join(cls.tmp, 'origen'), '-m', 'immediate', 'stop'], capture_output=True)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    @staticmethod
    def free_port():
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            return s.getsockname()[1]

    def backup(self, url, pub=None):
        out = tempfile.mkdtemp(dir=self.tmp)
        work = tempfile.mkdtemp(dir=self.tmp)
        env = {**os.environ, 'PATH': f'{AGE}:{os.environ["PATH"]}', 'PG_BIN': PG, 'TMPDIR': work, 'AC236_SRC': url, 'AC236_RECIPIENTS': pub or self.pub, 'AC236_OUT': out, 'PGCONNECT_TIMEOUT': '5'}
        res = subprocess.run(['bash', SCRIPT], capture_output=True, text=True, env=env, timeout=120)
        return res, out, work

    def url(self, port=None):
        return f'postgresql://sb_backup_ro:ensayo-solo-lectura@127.0.0.1:{port or self.port}/postgres'

    def test_la_copia_entera_se_descifra_con_el_mismo_sha256_y_los_recuentos_de_la_siembra(self):
        res, out, work = self.backup(self.url())
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        files = sorted(os.listdir(out))
        self.assertEqual(len(files), 3, files)
        self.assertTrue(files[0] == 'ac236.json' and files[1].startswith('player_progress-') and files[1].endswith('.dump.age') and files[2] == 'resumen.md', files)
        self.assertEqual(os.listdir(work), [])  # el directorio temporal, con el claro, ya no está
        with open(os.path.join(out, 'ac236.json')) as f:
            report = json.load(f)
        plain = os.path.join(self.tmp, 'descifrado.dump')
        subprocess.run([f'{AGE}/age', '--decrypt', '--identity', self.identity, '--output', plain, os.path.join(out, files[1])], check=True)
        with open(plain, 'rb') as f:
            sha = hashlib.sha256(f.read()).hexdigest()
        os.remove(plain)
        major = report['prodVersion'].split('.')[0]
        self.assertEqual(check(report, sha, major), [])
        self.assertNotIn('ensayo-solo-lectura', res.stdout + res.stderr)  # la URL no sale en el log
        self.assertIn('AC-236 (b): filas por "v": 1:1 2:1 3:66 4:132; con stock: 132', res.stdout)

    def test_con_una_url_sin_bd_falla_en_origen_sin_dejar_nada(self):
        res, out, work = self.backup(self.url(self.free_port()))
        self.assertNotEqual(res.returncode, 0)
        with open(os.path.join(out, 'fallo.txt')) as f:
            self.assertEqual(f.read().strip(), 'origen')
        self.assertEqual(os.listdir(out), ['fallo.txt'])
        self.assertEqual(os.listdir(work), [])
        self.assertIn('FALLO en la etapa «origen»', res.stdout)

    def test_con_el_marcador_falla_antes_de_conectar(self):
        with open(PUB, encoding='utf-8') as f:
            if 'PENDIENTE-DE-JONATTAN' not in f.read():
                self.skipTest('el repo ya tiene la clave de Jonattan')
        res, out, work = self.backup(self.url(), pub=PUB)
        self.assertNotEqual(res.returncode, 0)
        with open(os.path.join(out, 'fallo.txt')) as f:
            self.assertEqual(f.read().strip(), 'clave')
        self.assertNotIn('AC-236 (a)', res.stdout)


if __name__ == '__main__':
    unittest.main()
