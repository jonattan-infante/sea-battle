# Unitarios de ac90_relative.py (AC-235 b), sin navegador: trazas de Chrome sintéticas.
# python3 -B -m unittest discover -s scripts/ci
import io, json, os, sys, tempfile, unittest
from contextlib import redirect_stdout
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ac90_relative import frame_tasks, load, main, pct, verdict

RENDERER, GPU, MAIN, COMP = 10, 11, 1, 2


def trace(work_ms, frames=60, period_ms=200, extra_thread=False):
    """Un CrRendererMain con `frames` RunTask de `work_ms` cada `period_ms`, cada una con su FireAnimationFrame dentro, y
    ruido: RunTask sin rAF, una RunTask anidada y otro hilo y otro proceso con sus propios eventos."""
    ev = [
        {'ph': 'M', 'name': 'thread_name', 'pid': RENDERER, 'tid': MAIN, 'args': {'name': 'CrRendererMain'}},
        {'ph': 'M', 'name': 'thread_name', 'pid': RENDERER, 'tid': COMP, 'args': {'name': 'Compositor'}},
        {'ph': 'M', 'name': 'thread_name', 'pid': GPU, 'tid': MAIN, 'args': {'name': 'CrGpuMain'}},
    ]
    for i in range(frames):
        t = 1_000_000 + i * period_ms * 1000
        w = work_ms[i % len(work_ms)] * 1000
        ev.append({'ph': 'X', 'name': 'RunTask', 'cat': 'disabled-by-default-devtools.timeline', 'pid': RENDERER, 'tid': MAIN, 'ts': t, 'dur': w})
        ev.append({'ph': 'X', 'name': 'FireAnimationFrame', 'cat': 'devtools.timeline', 'pid': RENDERER, 'tid': MAIN, 'ts': t + 100, 'dur': w - 200})
        ev.append({'ph': 'X', 'name': 'RunTask', 'pid': RENDERER, 'tid': MAIN, 'ts': t + 200, 'dur': 50})  # anidada: no cuenta aparte
        ev.append({'ph': 'X', 'name': 'RunTask', 'pid': RENDERER, 'tid': MAIN, 'ts': t + w + 10_000, 'dur': 3000})  # sin rAF
        ev.append({'ph': 'X', 'name': 'RunTask', 'pid': RENDERER, 'tid': COMP, 'ts': t, 'dur': 9000})
        ev.append({'ph': 'X', 'name': 'RunTask', 'pid': GPU, 'tid': MAIN, 'ts': t, 'dur': 50_000})
    if extra_thread:  # otro renderer con pocos rAF (p. ej., una página en blanco)
        ev.append({'ph': 'M', 'name': 'thread_name', 'pid': 99, 'tid': MAIN, 'args': {'name': 'CrRendererMain'}})
        ev.append({'ph': 'X', 'name': 'RunTask', 'pid': 99, 'tid': MAIN, 'ts': 5, 'dur': 99_000})
        ev.append({'ph': 'X', 'name': 'FireAnimationFrame', 'pid': 99, 'tid': MAIN, 'ts': 6, 'dur': 1})
    return {'traceEvents': ev}


class FrameTasks(unittest.TestCase):
    def test_una_duracion_por_frame_del_hilo_principal(self):
        d, span = frame_tasks(trace([2.0, 4.0], frames=10, extra_thread=True)['traceEvents'])
        self.assertEqual(d, [2.0, 4.0] * 5)
        self.assertAlmostEqual(span, 9 * 0.2 + 0.004 + 0.010 + 0.003, places=6)

    def test_la_exterior_cuenta_si_2_empiezan_a_la_vez(self):
        ev = trace([2.0], frames=4)['traceEvents']
        outer = [dict(e, name='ThreadControllerImpl::RunTask', cat='toplevel', dur=e['dur'] + 500) for e in ev if e.get('name') == 'RunTask' and e.get('dur') == 2000]
        d, _ = frame_tasks(ev + outer)
        self.assertEqual(d, [2.5] * 4)

    def test_sin_rAF_no_hay_frames(self):
        ev = [e for e in trace([2.0], frames=5)['traceEvents'] if e['name'] != 'FireAnimationFrame']
        self.assertEqual(frame_tasks(ev), ([], 0.0))

    def test_lista_de_eventos_suelta(self):
        self.assertEqual(len(frame_tasks(trace([1.0], frames=3)['traceEvents'])[0]), 3)

    def test_pct_rango_mas_cercano(self):
        xs = list(range(1, 101))
        self.assertEqual(pct(xs, 0.95), 95)  # ⌈0,95 · 100⌉ = 95, no 96 por la coma flotante
        self.assertEqual(pct([5.0], 0.95), 5.0)
        self.assertEqual(pct(list(range(1, 21)), 0.95), 19)


def write_blocks(folder, aa_a, aa_a2, ab_a, ab_b, frames=60):
    plan = [('aa', 'A', aa_a), ('aa', 'A2', aa_a2)] * 3 + [('ab', 'A', ab_a), ('ab', 'B', ab_b)] * 3
    for i, (phase, arm, work) in enumerate(plan):
        with open(os.path.join(folder, f'{i + 1:02d}-{phase}-{arm}.json'), 'w') as f:
            json.dump(trace(work, frames=frames), f)


class Verdict(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self):
        out = io.StringIO()
        gh = os.path.join(self.dir, 'gh_output')
        with mock.patch.dict(os.environ, {'GITHUB_OUTPUT': gh}), redirect_stdout(out):
            code = main(['ac90_relative.py', self.dir, 'A=v1.3.0', 'B=candidato'])
        with open(gh) as f:
            return code, out.getvalue(), f.read()

    def test_ok(self):
        write_blocks(self.dir, [2.0], [2.04], [2.0], [2.2])  # A/A 1,02; A/B 1,10
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=OK', gh)
        self.assertIn('A/A = p95(A′) / p95(A) = 1.020', out)
        self.assertIn('A/B = p95(B) / p95(A) = 1.100', out)
        self.assertIn('| 08 | AB | candidato | 60 |', out)
        self.assertIn('**AC-90 relativo: OK**', out)

    def test_falla(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.3])
        code, out, gh = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn('verdict=FALLA', gh)

    def test_ruido_es_no_verificado_y_no_falla(self):
        write_blocks(self.dir, [2.0], [2.2], [2.0], [3.0])  # A/A 1,10: no separa, aunque A/B sea 1,5
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('::warning title=AC-90 relativo::', out)

    def test_el_aa_por_debajo_tambien_es_ruido(self):
        write_blocks(self.dir, [2.2], [2.0], [2.0], [2.0])  # A′ más rápido que A en un 9 %
        self.assertEqual(verdict(load(self.dir))[0], 'NO_VERIFICADO')

    def test_pocos_frames_es_no_verificado(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.0], frames=10)
        result, aa, ab, why, _ = verdict(load(self.dir))
        self.assertEqual((result, aa), ('NO_VERIFICADO', None))
        self.assertIn('mínimo 20', why)

    def test_sin_bloques_es_no_verificado(self):
        self.assertEqual(verdict(load(self.dir))[0], 'NO_VERIFICADO')


if __name__ == '__main__':
    unittest.main()
