# Unitarios de gpu_probe.py (AC-235 a), sin navegador: la regla de «GPU real» y la salida para los jobs de (c) y (d).
# python3 -B -m unittest discover -s scripts/ci
import io, json, os, sys, tempfile, unittest
from contextlib import redirect_stdout
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gpu_probe import classify, main, verdict

M4 = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)'
PARA = 'ANGLE (Apple, ANGLE Metal Renderer: Apple Paravirtual device, Unspecified Version)'
VIRT = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 (Virtual), Unspecified Version)'
SWS = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'
LLVM = 'ANGLE (Mesa, llvmpipe (LLVM 19.1.1 256 bits), OpenGL 4.5)'


def line(channel, renderer, ok=True, **extra):
    if not ok:
        return json.dumps({'channel': channel, 'ok': False, 'error': 'Chromium distribution is not found'})
    return json.dumps({'channel': channel, 'ok': True, 'version': '142.0', 'webgl2': {'vendor': 'WebKit', 'renderer': renderer, 'version': 'WebGL 2.0'},
                       'webgl': None, 'featureStatus': ['WebGL: Hardware accelerated', 'Video Decode: Hardware accelerated'], **extra})


class Classify(unittest.TestCase):
    def test_clases(self):
        self.assertEqual(classify(M4), 'gpu')
        self.assertEqual(classify('ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)'), 'gpu')
        self.assertEqual(classify('Apple GPU'), 'gpu')
        self.assertEqual(classify(PARA), 'paravirtual')
        self.assertEqual(classify(VIRT), 'paravirtual')  # un M1 «(Virtual)» es el dispositivo de la VM, no la GPU
        self.assertEqual(classify(SWS), 'software')
        self.assertEqual(classify(LLVM), 'software')
        self.assertEqual(classify('ANGLE (NVIDIA, NVIDIA GeForce RTX 4090)'), 'otra')
        self.assertEqual(classify(''), 'otra')


class Verdict(unittest.TestCase):
    def run_main(self, lines):
        out = io.StringIO()
        with tempfile.NamedTemporaryFile('r+', delete=False) as gh:
            path = gh.name
        try:
            with mock.patch.dict(os.environ, {'GITHUB_OUTPUT': path}), redirect_stdout(out):
                code = main(['gpu_probe.py'], io.StringIO('\n'.join(lines) + '\n'))
            with open(path) as f:
                written = f.read()
        finally:
            os.unlink(path)
        return code, out.getvalue(), written

    def test_paravirtual_no_es_gpu_real_y_sale_0(self):
        code, out, written = self.run_main(['ruido de npx', line('chrome', PARA), line('chromium', PARA)])
        self.assertEqual(code, 0)
        self.assertIn('gpu_real=false', written)
        self.assertIn(f'renderer={PARA}', written)
        self.assertIn('| chrome | 142.0 | ' + PARA.replace('|', '/') + ' | paravirtual · WebGL: Hardware accelerated |', out)

    def test_decide_el_primero_con_gpu_real(self):
        gpu, renderer, rows = verdict([json.loads(line('chrome', SWS)), json.loads(line('chromium', M4))])
        self.assertEqual((gpu, renderer, len(rows)), (True, M4, 2))

    def test_un_navegador_que_no_arranca_no_decide(self):
        code, out, written = self.run_main([line('chrome', '', ok=False), line('chromium', LLVM)])
        self.assertEqual(code, 0)
        self.assertIn('gpu_real=false', written)
        self.assertIn('no arrancó', out)

    def test_sin_lineas_sale_2(self):
        code, out, written = self.run_main(['nada', line('chrome', '', ok=False)])
        self.assertEqual(code, 2)
        self.assertEqual(written, '')
        self.assertIn('NO VERIFICADO', out)


if __name__ == '__main__':
    unittest.main()
