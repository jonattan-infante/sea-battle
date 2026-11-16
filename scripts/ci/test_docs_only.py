# Unitarios de docs_only.py (el e2e de la CI se salta en los PR que solo traen documentación), sin red.
# python3 -B -m unittest discover -s scripts/ci
import io, os, subprocess, sys, tempfile, unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docs_only
from docs_only import is_doc, only_docs


class IsDoc(unittest.TestCase):
    def test_todo_bajo_docs_cuenta(self):
        for p in ['docs/game/BACKLOG.md', 'docs/game/art/D120-zona.png', 'docs/game/qa/QA-REPORT-2026-11-16-79.md', 'docs/x.json']:
            self.assertTrue(is_doc(p), p)

    def test_los_md_de_cualquier_ruta_cuentan(self):
        for p in ['README.md', 'CHANGELOG.md', 'CLAUDE.md', '.claude/agents/game-qa.md', 'e2e/stress/NOTAS.md']:
            self.assertTrue(is_doc(p), p)

    def test_el_codigo_y_la_configuracion_no(self):
        for p in ['src/game/world.ts', 'e2e/under-fire.spec.ts', 'server/index.ts', 'package.json', '.github/workflows/ci.yml',
                  'scripts/ci/docs_only.py', 'playwright.config.ts', 'docs', 'documentos/a.md.ts', 'a.MD']:
            self.assertFalse(is_doc(p), p)

    def test_lo_que_sirve_el_juego_no_aunque_sea_md(self):
        # public/ se sirve tal cual y ship-glb.test.ts lista public/basis: un .md ahí es parte del build
        self.assertFalse(is_doc('public/basis/README.md'))
        self.assertFalse(is_doc('public/docs/a.md'))

    def test_una_ruta_con_docs_que_no_empieza_por_docs_no(self):
        self.assertFalse(is_doc('src/docs/a.ts'))
        self.assertFalse(is_doc('./docs/a.md.bak'))


class OnlyDocs(unittest.TestCase):
    def test_solo_docs(self):
        self.assertTrue(only_docs(['docs/game/BACKLOG.md', 'README.md']))

    def test_mixto_corre(self):
        self.assertFalse(only_docs(['docs/game/BACKLOG.md', 'src/game/world.ts']))

    def test_sin_archivos_corre(self):
        # Ambiguo (un PR vacío o una lista que no llegó): mejor un e2e de más
        self.assertFalse(only_docs([]))
        self.assertFalse(only_docs(['']))


def git(cwd, *args):
    subprocess.run(['git', *args], cwd=cwd, check=True, capture_output=True)


class Main(unittest.TestCase):
    """main() contra un repo de verdad: el diff, los renombrados, la salida y GITHUB_OUTPUT."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = self.tmp.name
        git(self.repo, 'init', '-q', '-b', 'main')
        git(self.repo, 'config', 'user.email', 't@example.invalid')
        git(self.repo, 'config', 'user.name', 't')
        os.makedirs(os.path.join(self.repo, 'docs'))
        os.makedirs(os.path.join(self.repo, 'src'))
        self.write('src/a.ts', 'export const a = 1;\n')
        self.write('docs/a.md', '# a\n')
        self.commit('base')

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, rel, text):
        with open(os.path.join(self.repo, rel), 'w') as f:
            f.write(text)

    def commit(self, msg):
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', msg)

    def run_main(self, base='HEAD^', head='HEAD', github_output=None):
        out, err = io.StringIO(), io.StringIO()
        env = {'GITHUB_OUTPUT': github_output} if github_output else {}
        with mock.patch.dict(os.environ, env, clear=False), redirect_stdout(out), redirect_stderr(err):
            if not github_output:
                os.environ.pop('GITHUB_OUTPUT', None)
            code = docs_only.main(['docs_only.py', base, head], cwd=self.repo)
        return code, out.getvalue(), err.getvalue()

    def test_solo_docs_da_true_y_lo_escribe_en_github_output(self):
        self.write('docs/a.md', '# a\n\nmás\n')
        self.write('README.md', 'hola\n')
        self.commit('docs')
        with tempfile.NamedTemporaryFile('r', suffix='.txt', delete=False) as gh:
            path = gh.name
        try:
            code, out, _ = self.run_main(github_output=path)
            self.assertEqual(code, 0)
            self.assertIn('docs_only=true', out)
            with open(path) as f:
                self.assertEqual(f.read(), 'docs_only=true\n')
        finally:
            os.unlink(path)

    def test_con_codigo_da_false_y_dice_cual(self):
        self.write('docs/a.md', '# b\n')
        self.write('src/a.ts', 'export const a = 2;\n')
        self.commit('mixto')
        code, out, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('docs_only=false', out)
        self.assertIn('src/a.ts', out)

    def test_mover_codigo_a_docs_no_cuenta_como_solo_docs(self):
        # Con la detección de renombrados, --name-only solo daría docs/a.ts y el borrado de src/a.ts no saldría
        git(self.repo, 'mv', 'src/a.ts', 'docs/a.ts')
        self.commit('mover')
        code, out, _ = self.run_main()
        self.assertIn('docs_only=false', out)
        self.assertIn('src/a.ts', out)

    def test_rutas_con_tildes_se_leen_bien(self):
        self.write('docs/lámina.md', 'á\n')
        self.commit('tilde')
        self.assertIn('docs_only=true', self.run_main()[1])

    def test_si_git_falla_el_e2e_corre(self):
        code, out, err = self.run_main(base='no-existe')
        self.assertEqual(code, 0)
        self.assertIn('docs_only=false', out)
        self.assertIn('el e2e corre', err)

    def test_sin_cambios_el_e2e_corre(self):
        self.assertIn('docs_only=false', self.run_main(base='HEAD', head='HEAD')[1])

    def test_uso_incorrecto_sale_con_2(self):
        with redirect_stderr(io.StringIO()):
            self.assertEqual(docs_only.main(['docs_only.py']), 2)


if __name__ == '__main__':
    unittest.main()
