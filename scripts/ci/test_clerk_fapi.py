# Unitarios de clerk_fapi.py (AC-234), sin red ni navegador: trazas de Playwright sintéticas con el formato de 1.56.
# python3 -B -m unittest discover -s scripts/ci
import io, json, os, sys, tempfile, unittest, zipfile
from contextlib import redirect_stdout

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clerk_fapi
from clerk_fapi import is_clerk, is_fapi, main, report, shown, tally

GUEST = 'gameplay.spec.ts:30 › Landing › AC-12 (landing): con ?full=1 se muestra "Servidor lleno"'
CLERK = 'auth-gate.spec.ts:148 › P0 en el navegador: «Zarpar» con la sesión iniciada @clerk › con __session más viejo'
FAPI = 'https://welcome-cheetah-49.clerk.accounts.dev/v1/client/handshake?redirect_url=x&__clerk_db_jwt=dvb_secreto'
LOCAL = 'http://localhost:3100/game'


def trace_lines(title):
    return '\n'.join(json.dumps(e) for e in [
        {'version': 8, 'type': 'context-options', 'browserName': 'chromium', 'title': title, 'options': {}},
        {'type': 'before', 'callId': 'call@1', 'apiName': 'page.goto'},
    ]) + '\n'


def network_lines(urls, failed=()):
    events = [{'type': 'resource-snapshot', 'snapshot': {'request': {'method': 'GET', 'url': u}, 'response': {'status': 200}}} for u in urls]
    events += [{'type': 'resource-snapshot', 'snapshot': {'request': {'method': 'GET', 'url': u}, 'response': {'status': -1}, '_failureText': 'net::ERR_NAME_NOT_RESOLVED'}} for u in failed]
    return '\n'.join(json.dumps(e) for e in events) + ('\n' if events else '')


def write_trace(folder, name, contexts, single=False):
    """contexts: [(título, urls, fallidas)]. single: entradas sin prefijo (un solo contexto)."""
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, name)
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr('test.trace', '{"type":"before","title":"paso del test"}\n')
        for i, (title, urls, failed) in enumerate(contexts):
            prefix = '' if single else f'{i}-'
            z.writestr(f'{prefix}trace.trace', trace_lines(title))
            z.writestr(f'{prefix}trace.network', network_lines(urls, failed))
        z.writestr('resources/abc', b'\x00\x01')
    return path


class Host(unittest.TestCase):
    def test_fapi_y_no_fapi(self):
        self.assertTrue(is_fapi(FAPI))
        self.assertTrue(is_fapi('https://clerk.accounts.dev/npm/x.js'))
        self.assertTrue(is_fapi('https://A.CLERK.ACCOUNTS.DEV/v1/environment'))
        self.assertFalse(is_fapi('https://clerk.gha-e2e.sea-battle.invalid/npm/@clerk/clerk-js@5.128.0/dist/clerk.browser.js'))
        self.assertFalse(is_fapi('https://api.clerk.com/v1/users'))
        self.assertFalse(is_fapi('https://evilclerk.accounts.dev.example.com/'))
        self.assertFalse(is_fapi('https://notclerk.accounts.devx/'))
        self.assertFalse(is_fapi(LOCAL))
        self.assertFalse(is_fapi('data:,x'))
        self.assertFalse(is_fapi('http://[::1/'))  # URL mal formada: no revienta

    def test_shown_quita_la_query(self):
        self.assertEqual(shown(FAPI), 'https://welcome-cheetah-49.clerk.accounts.dev/v1/client/handshake')


class ClerkTag(unittest.TestCase):
    """O-191 (QA-85): @clerk cuenta solo como etiqueta, una palabra entera del título o de su describe."""

    def test_la_etiqueta_en_el_test_o_en_el_describe(self):
        self.assertTrue(is_clerk(CLERK))
        self.assertTrue(is_clerk('gameplay.spec.ts:15 › Landing › AC-10: sin él no existe en el DOM @clerk'))
        self.assertTrue(is_clerk('auth-gate.spec.ts:25 › P0: /game con un token que solo el handshake refresca @clerk › RSC: x'))
        self.assertTrue(is_clerk('@clerk al principio'))

    def test_un_texto_que_solo_contiene_clerk_no_exime(self):
        for title in [
            'clerk-js.spec.ts:8 › DT-11: pide @clerk/clerk-js@5 a su host',
            'a.spec.ts:1 › correo x@clerk.dev',
            'a.spec.ts:1 › @clerkish',
            'a.spec.ts:1 › (@clerk)',
            GUEST,
        ]:
            self.assertFalse(is_clerk(title), title)


class Tally(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self):
        out = io.StringIO()
        with redirect_stdout(out):
            code = main(['clerk_fapi.py', self.root])
        return code, out.getvalue()

    def test_invitado_limpio_y_clerk_con_fapi_sale_0(self):
        write_trace(os.path.join(self.root, 'gameplay-AC-12-desktop'), 'trace.zip', [(GUEST, [LOCAL, LOCAL + '?x=1'], [])], single=True)
        write_trace(os.path.join(self.root, 'auth-gate-P0-desktop'), 'trace.zip', [(CLERK, [FAPI, 'http://localhost:3102/'], [])])
        tests, traces = tally(self.root)
        self.assertEqual(traces, 2)
        self.assertEqual(tests[GUEST], {'requests': 2, 'fapi': []})
        self.assertEqual(tests[CLERK]['fapi'], [FAPI])
        code, out = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('0 en los tests de invitado (0 tests) y 1 en los @clerk (1 tests)', out)
        self.assertIn('OK: ningún test de invitado', out)
        self.assertNotIn('dvb_secreto', out)  # la query no sale en el log

    def test_un_invitado_con_fapi_sale_1_y_cuenta_tambien_las_fallidas(self):
        write_trace(os.path.join(self.root, 'gameplay-AC-12-desktop'), 'trace.zip', [(GUEST, [LOCAL], [FAPI])], single=True)
        code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn('1 en los tests de invitado (1 tests)', out)
        self.assertIn('INVITADO (no debería): 1 · ' + GUEST + ' · https://welcome-cheetah-49.clerk.accounts.dev/v1/client/handshake', out)
        self.assertNotIn('dvb_secreto', out)

    def test_varios_contextos_y_reintentos_se_suman_por_titulo(self):
        write_trace(os.path.join(self.root, 'mp-desktop'), 'trace.zip', [(GUEST, [LOCAL], []), (GUEST, [LOCAL, LOCAL], [])])
        write_trace(os.path.join(self.root, 'mp-desktop-retry1'), 'trace.zip', [(GUEST, [LOCAL], [])])
        tests, traces = tally(self.root)
        self.assertEqual(traces, 2)
        self.assertEqual(tests[GUEST]['requests'], 4)

    def test_el_tag_del_describe_cuenta(self):
        lines, code = report({CLERK: {'requests': 1, 'fapi': [FAPI]}}, 1)
        self.assertEqual(code, 0)

    def test_un_invitado_que_nombra_clerk_js_no_queda_exento(self):
        # O-191: antes bastaba con «@clerk» en cualquier parte del título
        title = 'clerk-js.spec.ts:8 › DT-11: la versión de @clerk/clerk-js@5 en la URL pedida'
        write_trace(os.path.join(self.root, 'clerk-js-desktop'), 'trace.zip', [(title, [LOCAL], [FAPI])], single=True)
        code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn('(1 de invitado, 0 @clerk)', out)
        self.assertIn('INVITADO (no debería): 1 · ' + title, out)

    def test_sin_trazas_sale_2(self):
        os.makedirs(os.path.join(self.root, 'vacio'))
        code, out = self.run_main()
        self.assertEqual(code, 2)
        self.assertIn('NO VERIFICADO', out)

    def test_trazas_sin_red_salen_2_y_no_ok(self):
        # el run 46222762778 (shard 6) dio «0 peticiones en total» y un OK falso: con snapshots: false no se graba la red
        write_trace(os.path.join(self.root, 'a'), 'trace.zip', [(GUEST, [], [])], single=True)
        write_trace(os.path.join(self.root, 'b'), 'trace.zip', [(CLERK, [], [])], single=True)
        code, out = self.run_main()
        self.assertEqual(code, 2)
        self.assertIn('no traen ninguna petición: NO VERIFICADO', out)
        self.assertNotIn('OK:', out)

    def test_contexto_sin_titulo_cuenta_como_invitado(self):
        path = os.path.join(self.root, 'x', 'trace.zip')
        os.makedirs(os.path.dirname(path))
        with zipfile.ZipFile(path, 'w') as z:
            z.writestr('trace.network', network_lines([FAPI]))
        code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn('(sin título)', out)

    def test_zip_roto_no_revienta(self):
        os.makedirs(os.path.join(self.root, 'roto'))
        with open(os.path.join(self.root, 'roto', 'trace.zip'), 'wb') as f:
            f.write(b'no es un zip')
        write_trace(os.path.join(self.root, 'ok'), 'trace.zip', [(GUEST, [LOCAL], [])], single=True)
        tests, traces = tally(self.root)
        self.assertEqual(traces, 2)
        self.assertEqual(list(tests), [GUEST])

    def test_solo_lee_zips_de_traza(self):
        write_trace(os.path.join(self.root, 'a'), 'video.zip', [(GUEST, [FAPI], [])], single=True)
        tests, traces = tally(self.root)
        self.assertEqual(traces, 0)

    def test_uso(self):
        self.assertEqual(clerk_fapi.main(['clerk_fapi.py']), 2)


if __name__ == '__main__':
    unittest.main()
