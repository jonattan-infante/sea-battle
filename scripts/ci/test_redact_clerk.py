# Unitarios de redact_clerk.py sin red. python3 -B -m unittest discover -s scripts/ci
# Los valores falsos se arman en tiempo de ejecución, para que ningún escáner de secretos los confunda con claves reales
import base64, io, json, os, sys, tempfile, unittest, zipfile

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import redact_clerk
from redact_clerk import findings, redact_bytes, redact_text


def b64url(obj) -> str:
    return base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip('=')


JWT = f"{b64url({'alg': 'RS256', 'typ': 'JWT'})}.{b64url({'sub': 'user_falso', 'sid': 'sess_falsa'})}.firmaFalsaDeDieciseisCaracteres"
DVB = 'dvb_' + 'Q' * 27
SK = 'sk_' + 'test_' + 'Z' * 40
SECRETS = (JWT, DVB, SK)


def zipped(members: dict) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in members.items():
            z.writestr(name, data)
    return out.getvalue()


def everything(data: bytes) -> bytes:
    # El contenido de un zip, con los zips anidados y los zips en base64 abiertos, para buscar a mano
    if data[:4] == b'PK\x03\x04':
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            return b'\n'.join(everything(z.read(n)) for n in z.namelist())
    parts = [data] + [everything(base64.b64decode(m.group(2))) for m in redact_clerk.EMBEDDED_ZIP.finditer(data)]
    return b'\n'.join(parts)


class RedactText(unittest.TestCase):
    def assertClean(self, data: bytes):
        for s in SECRETS:
            self.assertNotIn(s.encode(), data)
        self.assertEqual(findings(data, 'x'), [])

    def test_cabecera_cookie_set_cookie_y_query(self):
        data = (
            f'cookie: __session={JWT}; __clerk_db_jwt={DVB}; __client_uat=1729700000\n'
            f'set-cookie: __session_Abc12={JWT}; Path=/; HttpOnly\n'
            f'GET /v1/client/handshake?redirect_url=x&__session={JWT}&__clerk_db_jwt={DVB}&__clerk_handshake_nonce=n0nce12345\n'
            f'{{"url":"https://h/x?__clerk_db_jwt%3D{DVB}"}}\n'
        ).encode()
        self.assertEqual(len(findings(data, 'x')), 1)
        out = redact_text(data)
        self.assertClean(out)
        self.assertIn(b'__session=REDACTED; __clerk_db_jwt=REDACTED', out)
        self.assertIn(b'__clerk_handshake_nonce=REDACTED', out)

    def test_objetos_de_cookie_de_las_trazas_en_los_dos_ordenes(self):
        data = json.dumps([{'name': '__clerk_db_jwt', 'value': DVB, 'path': '/'}, {'value': JWT, 'name': '__session'}]).encode()
        out = redact_text(data)
        self.assertClean(out)
        self.assertEqual(json.loads(out)[0]['value'], 'REDACTED')  # sigue siendo JSON válido

    def test_jwt_y_claves_sueltas_en_un_cuerpo(self):
        out = redact_text(json.dumps({'last_active_token': {'jwt': JWT}, 'dev_browser': DVB, 'k': SK}).encode())
        self.assertClean(out)
        self.assertEqual(redact_text(out), out)  # dos pasadas dan lo mismo

    def test_lo_que_no_es_secreto_no_se_toca(self):
        data = b'const n = "__session"; cookie: __clerk_db_jwt=dvb_e2e; pk_test_ZXhhbXBsZQ; eyJhbGciOiJub25lIn0'
        self.assertEqual(findings(data, 'x'), [])


class RedactFiles(unittest.TestCase):
    def test_traza_dentro_de_un_blob_dentro_del_html(self):
        trace = zipped({'0-trace.network': f'{{"name":"cookie","value":"__session={JWT}"}}', 'resources/a.json': f'{{"jwt":"{JWT}"}}'})
        blob = zipped({'report.jsonl': f'{{"stdout":"{DVB}"}}', 'resources/trace.zip': trace})
        html = b'<script>window.playwrightReportBase64 = "data:application/zip;base64,' + base64.b64encode(blob) + b'";</script>'
        self.assertEqual(len(findings(html, 'index.html')), 3)
        out = redact_bytes(html)
        self.assertEqual(findings(out, 'index.html'), [])
        for s in SECRETS[:2]:
            self.assertNotIn(s.encode(), everything(out))
        self.assertIn(b'__session=REDACTED', everything(out))

    def test_las_imagenes_no_se_reescriben(self):
        png = b'\x89PNG\r\n\x1a\n' + bytes(range(256)) * 4
        self.assertEqual(redact_bytes(png), png)

    def test_redact_y_check_sobre_una_carpeta(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, 'test-results', 'a'))
            with open(os.path.join(d, 'test-results', 'a', 'trace.zip'), 'wb') as f:
                f.write(zipped({'0-trace.trace': f'{{"url":"/game?__clerk_db_jwt={DVB}"}}'}))
            with open(os.path.join(d, 'test-results', 'a', 'error-context.md'), 'w') as f:
                f.write(f'token {JWT}')
            root = os.path.join(d, 'test-results')
            out = io.StringIO()
            sys.stdout, old = out, sys.stdout
            try:
                self.assertEqual(redact_clerk.main(['x', 'check', root]), 1)
                self.assertEqual(redact_clerk.main(['x', 'redact', root]), 0)
                self.assertEqual(redact_clerk.main(['x', 'check', root]), 0)
            finally:
                sys.stdout = old
            printed = out.getvalue()
            self.assertIn('trace.zip!0-trace.trace', printed)
            for s in SECRETS:
                self.assertNotIn(s, printed)  # check dice dónde, nunca el valor


# O-334: lo que Playwright metía en la CI en los metadatos de sus informes (captureGitInfo): el commit, con el correo del autor y
# del committer, y el diff. Los correos de control se arman en tiempo de ejecución y no son de nadie. El del autor tiene la forma
# real de los commits del repo, la de GitHub (id+usuario@users.noreply.github.com); el otro, la de un correo cualquiera
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
AUTHOR = '10000001+autor-de-control' + '@' + 'users.noreply.github.com'
OTHER = 'autor.de.control' + '@' + 'correo-de-control.dev'
GIT_COMMIT = {'shortHash': 'abc1234', 'hash': 'abc1234' * 5 + 'abcde', 'subject': 'chore: x', 'body': 'chore: x',
              'author': {'name': 'A', 'email': AUTHOR, 'time': 1}, 'committer': {'name': 'A', 'email': AUTHOR, 'time': 1}, 'branch': 'x'}


def report(metadata: dict) -> bytes:
    # La forma del reporter json de Playwright 1.56: los metadatos en config y en cada proyecto
    return json.dumps({'config': {'metadata': metadata, 'projects': [{'id': 'desktop', 'metadata': metadata}]}, 'suites': [], 'errors': []}).encode()


def kinds(data: bytes, where: str = 'x') -> list:
    return [what for _, what, _ in findings(data, where)]


class O334(unittest.TestCase):
    def test_el_correo_del_commit_cae_en_el_json_en_el_blob_y_en_el_html(self):
        js = report({'gitCommit': GIT_COMMIT})
        blob = zipped({'report.jsonl': b'{"method":"onConfigure","params":' + js + b'}'})
        html = b'<script>window.playwrightReportBase64 = "data:application/zip;base64,' + base64.b64encode(zipped({'report.json': js})) + b'";</script>'
        for data, where in ((js, 'gpu-report.json'), (blob, 'report-1.zip'), (html, 'index.html')):
            self.assertEqual(kinds(data, where), ['correo(s)'], where)
        self.assertEqual(findings(js, 'gpu-report.json'), [('gpu-report.json', 'correo(s)', 4)])  # autor y committer, 2 veces

    def test_el_diff_del_commit_cae(self):
        self.assertEqual(findings(report({'gitDiff': 'diff --git a/x b/x'}), 'x'), [('x', 'diff del commit (gitDiff)', 2)])

    def test_sin_el_commit_ni_el_diff_no_cae_y_los_dominios_reservados_no_cuentan(self):
        self.assertEqual(findings(report({'ci': {'commitHash': 'abc', 'prTitle': 'chore(release): 1.4.0'}, 'actualWorkers': 1}), 'x'), [])
        markers = b'nombre@example.com you@example.org a@b.example.net c@d.example qa@clerk.sea-battle.invalid x@y.test z@h.localhost'
        self.assertEqual(findings(markers, 'x'), [])
        for planted in (AUTHOR, OTHER):
            self.assertEqual(kinds(b'contacto: ' + planted.encode()), ['correo(s)'], planted)

    # O-335 (QA-134 §5): en una traza con capturas (retain-on-failure), cada fotograma del screencast se llama
    # page@<guid de 32 hex>-<marca>.jpeg (playwright-core 1.56, tracing.js:490). La línea es real: el 0-trace.trace de una traza
    # de gpu-tests-macos-15 del run 48145069312. No cuenta; un correo puesto a propósito en el mismo archivo, sí
    def test_los_fotogramas_del_screencast_no_son_correos(self):
        frame = (b'{"type":"screencast-frame","pageId":"page@129c820aefd142b511d12463d7f45600","sha1":"page@129c820aefd142b511d12463d7f45600-1796759407539.jpeg",'
                 b'"width":1440,"height":813,"timestamp":108962.386,"frameSwapWallTime":1796759407486.624}\n')
        jpeg = b'\xff\xd8\xff\xe0\x00\x10JFIF'
        trace = zipped({'0-trace.trace': frame * 50, 'resources/page@129c820aefd142b511d12463d7f45600-1796759407539.jpeg': jpeg})
        self.assertEqual(findings(trace, 'trace.zip'), [])
        planted = zipped({'0-trace.trace': frame * 50 + b'{"type":"console","text":"' + AUTHOR.encode() + b'"}\n'})
        self.assertEqual(findings(planted, 'trace.zip'), [('trace.zip!0-trace.trace', 'correo(s)', 1)])
        self.assertEqual(kinds(frame.replace(b'-1796759407539.jpeg', b'-1796759407.539.jpeg')), [])  # con la marca en segundos
        # Solo esa forma exacta: con 31 hexadecimales, otra parte local u otra extensión, cuenta
        for other in (b'page@129c820aefd142b511d12463d7f4560-1.jpeg', b'autor@129c820aefd142b511d12463d7f45600-1.jpeg', b'page@129c820aefd142b511d12463d7f45600-1.com'):
            self.assertEqual(kinds(other), ['correo(s)'], other)

    # QA-134 §3, p5 y p6: un dominio reservado lo es entero, no por empezar igual; y sin distinguir mayúsculas
    def test_un_dominio_que_empieza_como_uno_reservado_cuenta(self):
        for real in (b'x@testing.io', b'x@test.empresa.com', b'x@examples.com', b'x@invalidos.es', b'x@localhost.net'):
            self.assertEqual(kinds(real), ['correo(s)'], real)
        self.assertEqual(findings(b'nombre@EXAMPLE.COM y otro@Correo.Example', 'x'), [])

    def test_en_un_binario_no_cuenta(self):
        planted = AUTHOR.encode()
        for binary in (b'glTF\x02\x00\x00\x00' + planted, b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' + planted):
            self.assertEqual(findings(binary, 'x'), [])
        self.assertEqual(kinds(zipped({'resources/a.glb': b'glTF\x02\x00\x00\x00' + planted, 'trace.network': planted})), ['correo(s)'])

    # El control: el informe de (d) de la 1.4.0, el que se guardó limpio a mano (QA-131 §3), pasa; con el commit puesto a
    # propósito donde lo ponía Playwright, check cae y dice dónde, sin el correo
    def test_control_el_informe_de_la_1_4_0_pasa_y_con_el_correo_puesto_cae(self):
        with open(os.path.join(ROOT, 'docs', 'game', 'qa', 'gpu-report-1.4.0.json'), 'rb') as f:
            real = json.load(f)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, 'gpu-report.json')
            out = io.StringIO()
            sys.stdout, old = out, sys.stdout
            try:
                with open(path, 'w') as f:
                    json.dump(real, f)
                self.assertEqual(redact_clerk.main(['x', 'check', path]), 0)
                real['config']['metadata']['gitCommit'] = GIT_COMMIT
                with open(path, 'w') as f:
                    json.dump(real, f)
                self.assertEqual(redact_clerk.main(['x', 'check', path]), 1)
            finally:
                sys.stdout = old
            printed = out.getvalue()
            self.assertIn(f'check: 2 correo(s) en {path}', printed)
            self.assertNotIn(AUTHOR, printed)


if __name__ == '__main__':
    unittest.main()
