# Unitarios de ac90_relative.py (AC-235 b), sin navegador: trazas de Chrome sintéticas.
# python3 -B -m unittest discover -s scripts/ci
import io, json, os, sys, tempfile, unittest
from contextlib import redirect_stdout
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ac90_relative import frame_tasks, load, main, pct, verdict
import ac90_relative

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


def write_blocks(folder, aa_a, aa_a2, ab_a, ab_b, frames=60, pairs=6, warm=([9.0], [9.0])):
    """El plan de ac90-relative.ts: un calentamiento por build y `pairs` pares por fase. Cada brazo es una lista de
    trabajos por frame (la misma en todos sus bloques) o una lista de listas, una por par."""
    def work(arm, k):
        return arm[k] if isinstance(arm[0], list) else arm
    plan = []
    if warm:
        plan += [('warm', 0, 'A', warm[0]), ('warm', 0, 'B', warm[1])]
    for phase, a, other_arm, other in (('aa', aa_a, 'A2', aa_a2), ('ab', ab_a, 'B', ab_b)):
        for k in range(pairs):
            plan += [(phase, k + 1, 'A', work(a, k)), (phase, k + 1, other_arm, work(other, k))]
    for i, (phase, pair, arm, w) in enumerate(plan):
        with open(os.path.join(folder, f'{i + 1:02d}-{phase}-{pair}-{arm}.json'), 'w') as f:
            json.dump(trace(w, frames=frames), f)


class Verdict(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self, attempt=None):
        out = io.StringIO()
        gh = os.path.join(self.dir, 'gh_output')
        extra = ['--attempt', str(attempt)] if attempt else []
        with mock.patch.dict(os.environ, {'GITHUB_OUTPUT': gh}), redirect_stdout(out):
            code = main(['ac90_relative.py', self.dir, *extra, 'A=v1.3.0', 'B=candidato'])
        with open(gh) as f:
            return code, out.getvalue(), f.read()

    def test_ok_y_el_calentamiento_no_cuenta(self):
        write_blocks(self.dir, [2.0], [2.04], [2.0], [2.2])  # A/A 1,02; A/B 1,10; calentamiento a 9 ms
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=OK', gh)
        self.assertIn('retry=false', gh)
        self.assertIn('A/A = mediana de p95(A′) / p95(A) en 6 pares = 1.020', out)
        self.assertIn('A/B = mediana de p95(B) / p95(A) en 6 pares = 1.100', out)
        self.assertIn('| 01 | Calentamiento (no cuenta) | — | v1.3.0 | 60 |', out)
        self.assertIn('| 26 | AB | 6 | candidato | 60 |', out)
        self.assertIn('| AB | 6 | 2.000 | 2.200 | 1.100 |', out)
        self.assertIn('**AC-90 relativo: OK**', out)
        self.assertNotIn('::warning', out)

    def test_falla_sin_repetir(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.3])
        code, out, gh = self.run_main(attempt=1)
        self.assertEqual(code, 1)
        self.assertIn('verdict=FALLA', gh)
        self.assertIn('retry=false', gh)  # la repetición depende solo del A/A, nunca del A/B

    def test_un_aa_fuera_en_el_intento_1_pide_repetir_sin_aviso(self):
        write_blocks(self.dir, [2.0], [2.2], [2.0], [2.0])  # A/A 1,10
        code, out, gh = self.run_main(attempt=1)
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('retry=true', gh)
        self.assertIn('**AC-90 relativo, intento 1: A/A fuera de la cota; se repite la medida entera**', out)
        self.assertNotIn('::warning', out)

    def test_un_aa_fuera_en_el_intento_2_es_no_verificado_y_no_falla(self):
        write_blocks(self.dir, [2.0], [2.2], [2.0], [3.0])  # A/A 1,10: no separa, aunque A/B sea 1,5
        code, out, gh = self.run_main(attempt=2)
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('retry=false', gh)
        self.assertIn('Intento 2 de 2', out)
        self.assertIn('::warning title=AC-90 relativo::', out)

    def test_el_aa_por_debajo_tambien_es_ruido(self):
        write_blocks(self.dir, [2.2], [2.0], [2.0], [2.0])  # A′ más rápido que A en un 9 %
        result, *_, retry = verdict(load(self.dir))
        self.assertEqual((result, retry), ('NO_VERIFICADO', True))

    def test_la_mediana_aguanta_2_pares_atipicos(self):
        # 2 de 6 pares del A/A con A′ un 40 % más lento (un bloque malo de la VM): el p95 juntado de A′ saldría 2,8 / 2,0
        # = 1,40; la mediana de los 6 cocientes, 1,00
        a2 = [[2.0], [2.8], [2.0], [2.0], [2.8], [2.0]]
        write_blocks(self.dir, [2.0], a2, [2.0], [2.1])
        result, aa, ab, *_ = verdict(load(self.dir))
        self.assertEqual(result, 'OK')
        self.assertAlmostEqual(aa, 1.0)
        self.assertAlmostEqual(ab, 1.05)

    def test_mediana_de_un_numero_par_de_pares(self):
        a2 = [[2.0], [2.02], [2.04], [2.06], [2.08], [2.1]]  # cocientes 1,00 … 1,05: la mediana es (1,02 + 1,03) / 2
        write_blocks(self.dir, [2.0], a2, [2.0], [2.0])
        self.assertAlmostEqual(verdict(load(self.dir))[1], 1.025)

    def test_menos_de_6_pares_es_no_verificado_sin_repetir(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.0], pairs=5)
        result, aa, ab, why, _, retry = verdict(load(self.dir))
        self.assertEqual((result, aa, retry), ('NO_VERIFICADO', None, False))
        self.assertIn('AA con 5 pares', why)

    def test_un_par_incompleto_no_cuenta(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.0])
        os.remove(os.path.join(self.dir, '14-aa-6-A2.json'))
        result, _, _, why, pairs, _ = verdict(load(self.dir))
        self.assertEqual(result, 'NO_VERIFICADO')
        self.assertEqual([p for p, *_ in pairs['aa']], [1, 2, 3, 4, 5])

    def test_pocos_frames_es_no_verificado(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.0], frames=10)
        result, aa, ab, why, _, retry = verdict(load(self.dir))
        self.assertEqual((result, aa, retry), ('NO_VERIFICADO', None, False))
        self.assertIn('mínimo 20', why)

    def test_el_calentamiento_con_pocos_frames_no_importa(self):
        write_blocks(self.dir, [2.0], [2.0], [2.0], [2.0])
        with open(os.path.join(self.dir, '01-warm-0-A.json'), 'w') as f:
            json.dump(trace([2.0], frames=3), f)
        self.assertEqual(verdict(load(self.dir))[0], 'OK')

    def test_sin_bloques_es_no_verificado(self):
        self.assertEqual(verdict(load(self.dir))[0], 'NO_VERIFICADO')

    def test_las_cotas_y_los_minimos_de_producto(self):
        self.assertEqual((ac90_relative.AA_MAX, ac90_relative.AB_MAX, ac90_relative.MIN_PAIRS, ac90_relative.ATTEMPTS), (1.05, 1.10, 6, 2))


if __name__ == '__main__':
    unittest.main()
