# Unitarios de ac90_relative.py (AC-235 b, método v3), sin navegador: trazas de Chrome sintéticas.
# python3 -B -m unittest discover -s scripts/ci
import io, json, os, sys, tempfile, unittest
from contextlib import redirect_stdout
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ac90_relative import attempts_of, frame_tasks, load_attempt, main, pct, plan, verdict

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



def write_attempt(folder, work, pairs=6, warmup_s=306.0, warm=('A', 'B') * 3, status='medida', reason=None, frames=60,
                  order=None, retries=None, scene=None):
    """Un intento con el plan de v3: `warm` bloques de calentamiento y después plan(pairs). work(fase, par, brazo) da las
    duraciones de las RunTask del bloque. `order` sustituye al plan (para probar uno que no es el de v3), `retries`
    da {n: reintentos de arranque} y scene(fase, par, brazo), los campos de la escena de cada línea de blocks.jsonl (el
    punto 3 de O-333)."""
    os.makedirs(folder, exist_ok=True)
    seq = [('warm', 0, arm) for arm in warm] + list(order if order is not None else plan(pairs))
    log = []
    for i, (phase, pair, arm) in enumerate(seq):
        n = i + 1
        with open(os.path.join(folder, f'{n:02d}-{phase}-{pair}-{arm}.json'), 'w') as f:
            json.dump(trace(work(phase, pair, arm), frames=frames), f)
        log.append({'n': n, 'phase': phase, 'pair': pair, 'arm': arm, 'seconds': 30.0, 'wallS': 51.0,
                    'launchRetries': (retries or {}).get(n, 0), **(scene(phase, pair, arm) if scene else {})})
    with open(os.path.join(folder, 'blocks.jsonl'), 'w') as f:
        f.write(''.join(json.dumps(r) + '\n' for r in log))
    with open(os.path.join(folder, 'attempt.json'), 'w') as f:
        json.dump({'attempt': int(os.path.basename(folder)) if os.path.basename(folder).isdigit() else 1,
                   'warmupS': warmup_s, 'warmBlocks': len(warm), 'status': status, 'reason': reason}, f)


def write_run(root, b_extra_ms=0, b_powers=None):
    with open(os.path.join(root, 'run.json'), 'w') as f:
        json.dump({'pairs': 6, 'blockS': 30, 'settleS': 15, 'warmupS': 300, 'bExtraMs': b_extra_ms,
                   **({} if b_powers is None else {'bPowers': b_powers})}, f)


BASE = {'scene': 'base', 'withPowers': 0, 'specialDuels': 0, 'halos': 0}
POWERS = {'scene': 'powers', 'withPowers': 20, 'specialDuels': 20, 'halos': 31}


def scenes(b=POWERS, a=BASE, a2=None, only=None):
    """scene() de write_attempt: B con `b`, A con `a` y A′ con `a2` (o `a`). Con only=(fase, par, brazo), solo ese bloque
    lleva lo que le toca a su brazo con `b`/`a`, y los demás, lo correcto para el punto 3."""
    def pick(phase, pair, arm):
        if only is not None and (phase, pair, arm) != only:
            return POWERS if arm == 'B' else BASE
        return {'A': a, 'A2': a2 or a, 'B': b}[arm]
    return pick


def arms(a=2.0, a2=2.0, b=2.0):
    """work(): el mismo trabajo en todos los pares; el calentamiento, lento (no cuenta)."""
    return lambda phase, pair, arm: [9.0] if phase == 'warm' else [{'A': a, 'A2': a2, 'B': b}[arm]]


class Plan(unittest.TestCase):
    def test_fases_intercaladas_y_orden_alterno_dentro_del_par(self):
        p = plan(6)
        self.assertEqual(len(p), 24)
        self.assertEqual(p[:8], [('aa', 1, 'A'), ('aa', 1, 'A2'), ('ab', 1, 'A'), ('ab', 1, 'B'),
                                 ('aa', 2, 'A2'), ('aa', 2, 'A'), ('ab', 2, 'B'), ('ab', 2, 'A')])
        # un par del A/A, uno del A/B, otro del A/A…
        self.assertEqual([ph for ph, _, _ in p[::2]], ['aa', 'ab'] * 6)
        # A primero en los pares impares y el otro brazo primero en los pares (A B, B A…; A A′, A′ A…)
        for ph, k, arm in p[::2]:
            self.assertEqual(arm, 'A' if k % 2 else {'aa': 'A2', 'ab': 'B'}[ph])

    def test_main_plan_da_el_json_para_ac90_relative_ts(self):
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(main(['ac90_relative.py', '--plan', '6']), 0)
        self.assertEqual([tuple(x) for x in json.loads(out.getvalue())], plan(6))


class Verdict(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        write_run(self.dir)

    def tearDown(self):
        self.tmp.cleanup()

    def attempt(self, k=1, **kw):
        folder = os.path.join(self.dir, str(k))
        kw.setdefault('work', arms())
        if k > 1:
            kw.setdefault('warm', ())
            kw.setdefault('warmup_s', 0.0)
        write_attempt(folder, **kw)
        return folder

    def run_main(self):
        out = io.StringIO()
        gh = os.path.join(self.dir, 'gh_output')
        with mock.patch.dict(os.environ, {'GITHUB_OUTPUT': gh}), redirect_stdout(out):
            code = main(['ac90_relative.py', self.dir, 'A=v1.3.0', 'A2=v1.3.0 otra vez', 'B=candidato'])
        with open(gh) as f:
            return code, out.getvalue(), f.read()

    def test_dato(self):
        self.attempt(work=arms(2.0, 2.04, 2.2))  # A/A 1,02; A/B 1,10
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=DATO', gh)
        self.assertIn('attempts=1', gh)
        self.assertIn('A/A = mediana de p95(A′) / p95(A) en 6 pares = 1.020', out)
        self.assertIn('A/B = mediana de p95(B) / p95(A) en 6 pares = 1.100 (dato, sin cota)', out)
        self.assertIn('Calentamiento: 6 bloques (A B A B A B), 306 s', out)
        self.assertIn('| 07 | AA | 1 | v1.3.0 | 60 |', out)  # el 1.er bloque que cuenta, tras los 6 de calentamiento
        self.assertIn('| AB | 2 | B A | 2.000 | 2.200 | 1.100 |', out)  # orden alterno en el par 2
        self.assertIn('**AC-235 (b), informativo: DATO, A/B 1,100, A/A 1,020** (intento 1 de 2;', out)
        self.assertIn('Para el texto del PR de la versión: «AC-235 (b), informativo (sin cota en la 1.4): A/B 1,100, A/A 1,020 (candidato frente a v1.3.0; medianas de 6 pares, intento 1 de 2)».', out)

    def test_un_ab_alto_es_dato_y_no_falla(self):
        # Informativo en la 1.4 (decisión de Jonattan del 2026-11-30): sin cota de puerta y sin alarma (V2 dio 1,234 < 1,25)
        self.attempt(work=arms(2.0, 2.0, 3.0))  # A/B 1,5
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=DATO', gh)
        self.assertIn('ab=1.5', gh)
        self.assertIn('A/B 1,500, A/A 1,000', out)
        self.assertNotIn('FALLA', out)
        self.assertNotIn('::error', out)

    def test_el_cociente_es_la_mediana_de_los_pares(self):
        # 2 pares del A/B muy altos (3,0) y 4 en 2,1: la mediana (1,05) no se mueve por ellos; la media sí lo haría
        work = lambda ph, k, arm: [9.0] if ph == 'warm' else [3.0 if (ph, arm) == ('ab', 'B') and k <= 2 else 2.1 if arm == 'B' else 2.0]
        self.attempt(work=work)
        result, aa, ab, *_ = verdict(load_attempt(os.path.join(self.dir, '1')), 1)
        self.assertEqual(result, 'DATO')
        self.assertAlmostEqual(ab, 1.05)

    def test_aa_fuera_en_el_intento_1_pide_repetir_y_sin_repeticion_es_no_verificado(self):
        self.attempt(work=arms(2.0, 2.2, 3.0))  # A/A 1,10: no separa, aunque A/B sea 1,5
        result, aa, ab, why, pairs, aa_out = verdict(load_attempt(os.path.join(self.dir, '1')), 1)
        self.assertEqual((result, aa_out), ('NO_VERIFICADO', True))
        out = io.StringIO()
        with redirect_stdout(out):
            main(['ac90_relative.py', '--retry-check', os.path.join(self.dir, '1')])
        self.assertEqual(out.getvalue().strip(), 'retry=true')
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('::warning title=AC-235 (b), informativo::NO VERIFICADO: **AC-235 (b), informativo: NO VERIFICADO, A/B 1,500, A/A 1,100**', out)
        self.assertIn('intento 1 de 2; NO VERIFICADO: A/A 1.100 fuera de [1/1.05, 1.05]: ruido de la máquina)».', out)

    def test_el_aa_por_debajo_tambien_es_ruido(self):
        self.attempt(work=arms(2.2, 2.0, 2.0))  # A′ más rápido que A en un 9 %
        self.assertEqual(verdict(load_attempt(os.path.join(self.dir, '1')), 1)[0], 'NO_VERIFICADO')

    def test_la_repeticion_decide_y_no_repite_el_calentamiento(self):
        self.attempt(1, work=arms(2.0, 2.2, 2.0))  # A/A 1,10: fuera
        self.attempt(2, work=arms(2.0, 2.02, 2.1))  # A/A 1,01 y A/B 1,05
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=DATO', gh)
        self.assertIn('attempts=2', gh)
        self.assertIn('Intento 1 de 2', out)
        self.assertIn('se repite la medida entera', out)
        self.assertIn('Intento 2 de 2', out)
        self.assertIn('Sin calentamiento: la repetición no lo repite', out)
        self.assertIn('**AC-235 (b), informativo: DATO, A/B 1,050, A/A 1,010** (intento 2', out)

    def test_la_repeticion_con_el_aa_fuera_otra_vez_es_no_verificado(self):
        self.attempt(1, work=arms(2.0, 2.2, 2.0))
        self.attempt(2, work=arms(2.0, 1.8, 2.0))
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)

    def test_la_repeticion_depende_solo_del_aa(self):
        self.attempt(work=arms(2.0, 2.0, 2.5))  # A/B alto con el A/A dentro: no se repite
        out = io.StringIO()
        with redirect_stdout(out):
            main(['ac90_relative.py', '--retry-check', os.path.join(self.dir, '1')])
        self.assertEqual(out.getvalue().strip(), 'retry=false')

    def test_calentamiento_corto_es_no_verificado(self):
        self.attempt(warmup_s=250.0, warm=('A', 'B') * 2)
        result, aa, ab, why, *_ = verdict(load_attempt(os.path.join(self.dir, '1')), 1)
        self.assertEqual(result, 'NO_VERIFICADO')
        self.assertIn('calentamiento de 250 s < 300 s', why)

    def test_un_orden_que_no_es_el_de_v3_es_no_verificado(self):
        # el de v2: primero todo el A/A y después todo el A/B, con A siempre primero
        v2 = [('aa', k, arm) for k in range(1, 7) for arm in ('A', 'A2')] + [('ab', k, arm) for k in range(1, 7) for arm in ('A', 'B')]
        self.attempt(order=v2)
        result, aa, ab, why, *_ = verdict(load_attempt(os.path.join(self.dir, '1')), 1)
        self.assertEqual((result, aa), ('NO_VERIFICADO', None))
        self.assertIn('orden de los bloques no es el de v3', why)

    def test_sin_medida_si_el_navegador_no_arranca_tras_su_reintento(self):
        self.attempt(status='sin-medida', reason='el navegador del bloque 12 no arrancó tras su reintento', order=plan(6)[:5], retries={11: 1})
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('sin medida: el navegador del bloque 12 no arrancó tras su reintento', out)
        self.assertIn('Reintentos de arranque: 1 (bloque 11)', out)

    def test_los_reintentos_de_arranque_se_cuentan(self):
        self.attempt(retries={9: 1, 20: 1})
        code, out, gh = self.run_main()
        self.assertIn('verdict=DATO', gh)
        self.assertIn('launch_retries=2', gh)
        self.assertIn('Reintentos de arranque: 2 (bloques 09 y 20)', out)

    def test_pocos_frames_es_no_verificado(self):
        self.attempt(frames=10)
        result, aa, ab, why, *_ = verdict(load_attempt(os.path.join(self.dir, '1')), 1)
        self.assertEqual((result, aa), ('NO_VERIFICADO', None))
        self.assertIn('mínimo 20', why)

    def test_pocos_pares_es_no_verificado(self):
        self.attempt(pairs=5)
        result, aa, ab, why, *_ = verdict(load_attempt(os.path.join(self.dir, '1')), 1)
        self.assertEqual(result, 'NO_VERIFICADO')
        self.assertIn('mínimo 6 por fase', why)

    def test_sin_intento_es_no_verificado(self):
        os.makedirs(os.path.join(self.dir, '1'))
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('el intento no terminó', out)

    def test_sin_ningun_intento_sale_en_rojo(self):
        # El arnés no dejó medida: es lo único que tumba el paso
        out = io.StringIO()
        with redirect_stdout(out):
            code = main(['ac90_relative.py', os.path.join(self.dir, 'no-existe')])
        self.assertEqual(code, 1)
        self.assertIn('::error title=AC-235 (b)::**AC-235 (b), informativo: sin medida**', out.getvalue())

    def test_control_positivo_v2_se_ve_en_el_informe(self):
        write_run(self.dir, b_extra_ms=2)
        self.attempt(work=arms(4.0, 4.0, 6.0))
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('Control positivo (V2): +2 ms de trabajo en cada frame del brazo B', out)

    def test_v1_y_estabilidad_en_el_informe(self):
        # A más lento en el primer tercio (2,4) que en el último (2,0): un 20 % (no estables), y A/B 1,01
        work = lambda ph, k, arm: [9.0] if ph == 'warm' else [2.4 if k <= 2 and arm != 'B' else 2.0 if arm != 'B' else (2.424 if k <= 2 else 2.02)]
        self.attempt(work=work)
        code, out, gh = self.run_main()
        self.assertIn('V1 (con el mismo código de juego, el A/B es otro A/A): A/B 1.010 dentro de [1/1.05, 1.05]', out)
        self.assertIn('Estabilidad: p95 de A en el último tercio / en el primero = 0.833 (no estables: ≥ 10 %)', out)

    # O-333, punto 3 (AC90_B_POWERS=1): el mismo build en los 2 brazos, B con los poderes y A y A′ sin ellos
    def test_punto_3_dato_con_la_escena_de_cada_brazo(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(2.0, 2.02, 2.1), scene=scenes())
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=DATO', gh)
        self.assertTrue(out.startswith('**O-333, punto 3: el mismo build en los 2 brazos; B con los poderes y la munición especial de la escena, A y A′ sin ellos.'), out[:200])
        self.assertIn('Para el informe del punto 3 de O-333: «A/B 1,050, A/A 1,010 (candidato frente a v1.3.0, el mismo build; medianas de 6 pares, intento 1 de 2)».', out)
        self.assertNotIn('Para el texto del PR de la versión', out)
        # El resumen dice de qué es el dato, también en el aviso de NO VERIFICADO: no es el AC-235 (b) de la versión
        self.assertIn('**O-333, punto 3 (dato): DATO, A/B 1,050, A/A 1,010** (intento 1 de 2;', out)
        self.assertNotIn('AC-235 (b), informativo', out)

    def test_punto_3_no_verificado_avisa_con_el_titulo_del_punto_3(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=scenes(b=BASE, only=('ab', 3, 'B')))
        code, out, gh = self.run_main()
        self.assertIn('::warning title=O-333, punto 3 (dato)::NO VERIFICADO: **O-333, punto 3 (dato): NO VERIFICADO, sin A/B**', out)
        self.assertNotIn('AC-235 (b), informativo', out)

    def test_punto_3_sin_etiquetas_nombra_los_brazos_por_su_escena(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(2.0, 2.0, 2.1), scene=scenes())
        out = io.StringIO()
        with mock.patch.dict(os.environ, {'GITHUB_OUTPUT': os.path.join(self.dir, 'gh')}), redirect_stdout(out):
            main(['ac90_relative.py', self.dir])
        self.assertIn('| AB | 1 | A B | 2.000 | 2.100 | 1.050 |', out.getvalue())
        self.assertIn('(B (con los poderes) frente a A (sin poderes), el mismo build;', out.getvalue())

    def test_punto_3_un_bloque_b_sin_los_poderes_es_no_verificado(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=scenes(b=BASE, only=('ab', 3, 'B')))
        code, out, gh = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('la escena no es la de su brazo: 18-ab-3-B con la escena base, y su brazo pide powers', out)

    def test_punto_3_un_bloque_b_sin_halos_es_no_verificado(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=scenes(b={**POWERS, 'halos': 0}, only=('ab', 1, 'B')))
        code, out, gh = self.run_main()
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('10-ab-1-B sin los poderes pintados (20 barcos con poder, 20 duelos con munición especial, halos 0)', out)

    # O-355: cada condición de los poderes de B con su unitario, como los halos (QA-164, mutantes Q3 y Q4)
    def test_punto_3_un_bloque_b_sin_barcos_con_poder_es_no_verificado(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=scenes(b={**POWERS, 'withPowers': 0}, only=('ab', 4, 'B')))
        code, out, gh = self.run_main()
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('21-ab-4-B sin los poderes pintados (0 barcos con poder, 20 duelos con munición especial, halos 31)', out)

    def test_punto_3_un_bloque_b_sin_duelos_con_municion_especial_es_no_verificado(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=scenes(b={**POWERS, 'specialDuels': 0}, only=('ab', 5, 'B')))
        code, out, gh = self.run_main()
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('26-ab-5-B sin los poderes pintados (20 barcos con poder, 0 duelos con munición especial, halos 31)', out)

    def test_punto_3_un_bloque_a_o_a2_con_los_poderes_es_no_verificado(self):
        for only in (('aa', 2, 'A2'), ('ab', 6, 'A')):
            with self.subTest(only=only):
                write_run(self.dir, b_powers=True)
                self.attempt(work=arms(), scene=scenes(a=POWERS, only=only))
                code, out, gh = self.run_main()
                self.assertIn('verdict=NO_VERIFICADO', gh)
                self.assertIn(f'-{only[0]}-{only[1]}-{only[2]} con la escena powers, y su brazo pide base', out)

    def test_punto_3_un_bloque_a_que_dice_base_pero_trae_poderes_es_no_verificado(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=scenes(a={**BASE, 'withPowers': 20}, only=('aa', 1, 'A')))
        code, out, gh = self.run_main()
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('07-aa-1-A con poderes en la escena de siempre (20 barcos con poder, 0 duelos con munición especial)', out)

    def test_punto_3_sin_escena_en_blocks_jsonl_es_no_verificado(self):
        # Un arnés sin el modo (blocks.jsonl sin `scene`) no prueba qué escena llevó cada brazo
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms())
        code, out, gh = self.run_main()
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('07-aa-1-A sin escena en blocks.jsonl', out)

    def test_punto_3_el_calentamiento_no_se_juzga(self):
        write_run(self.dir, b_powers=True)
        self.attempt(work=arms(), scene=lambda ph, k, arm: {'scene': 'raro'} if ph == 'warm' else scenes()(ph, k, arm))
        code, out, gh = self.run_main()
        self.assertIn('verdict=DATO', gh)

    def test_sin_el_modo_un_bloque_con_los_poderes_es_no_verificado(self):
        # El A/B de la versión (sin bPowers) no puede llevar los poderes en B: compararía otra escena
        write_run(self.dir)
        self.attempt(work=arms(), scene=scenes(b=POWERS, only=('ab', 2, 'B')))
        code, out, gh = self.run_main()
        self.assertIn('verdict=NO_VERIFICADO', gh)
        self.assertIn('ab-2-B con la escena powers, y su brazo pide base', out)
        self.assertIn('Para el texto del PR de la versión', out)

    def test_sin_el_modo_la_escena_de_siempre_en_todos_los_brazos_es_dato(self):
        write_run(self.dir, b_powers=False)
        self.attempt(work=arms(2.0, 2.0, 2.2), scene=lambda ph, k, arm: BASE)
        code, out, gh = self.run_main()
        self.assertIn('verdict=DATO', gh)
        self.assertNotIn('O-333, punto 3', out)

    def test_punto_3_retry_check_lee_el_modo_de_run_json(self):
        # Con el A/A fuera y la escena bien, se repite; con la escena mal, el intento no da medida y no se repite
        write_run(self.dir, b_powers=True)
        folder = self.attempt(work=arms(2.0, 2.2, 2.0), scene=scenes())
        for scene, want in ((scenes(), 'retry=true'), (None, 'retry=false')):
            with self.subTest(scene=bool(scene)):
                write_attempt(folder, work=arms(2.0, 2.2, 2.0), scene=scene)
                out = io.StringIO()
                with redirect_stdout(out):
                    self.assertEqual(main(['ac90_relative.py', '--retry-check', folder]), 0)
                self.assertEqual(out.getvalue().strip(), want)

    def test_attempts_of_sin_subcarpetas_es_un_intento(self):
        write_attempt(self.dir, arms())
        self.assertEqual(attempts_of(self.dir), [(1, self.dir)])


if __name__ == '__main__':
    unittest.main()
