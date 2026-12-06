"""O-D106-7 (BACKLOG, «el material de cada lote vive en su carpeta»): evaluadores.py no lanza un manifiesto que apunte fuera de la
carpeta de su lote ni a lo que qa:capture pisa en cada corrida. Con un `claude` de mentira en el PATH, que anota cada llamada."""
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / 'evaluadores.py'
PNG = b'\x89PNG\r\n\x1a\nno es una imagen de verdad'


class Guarda(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.qa = self.root / 'qa-artifacts'
        self.lote = self.qa / 'eval99'
        for d in (self.qa / 'rejilla', self.lote / 'rejilla', self.root / 'bin'):
            d.mkdir(parents=True)
        for p in (self.qa / 'suelta.png', self.qa / 'rejilla' / 'mezcla.png', self.lote / 'rejilla' / 'mezcla.png'):
            p.write_bytes(PNG)
        self.calls = self.root / 'llamadas.txt'
        fake = self.root / 'bin' / 'claude'
        fake.write_text(f'#!/bin/sh\ncat > /dev/null\necho llamada >> "{self.calls}"\necho \'{{"type":"result","result":"5-3"}}\'\n')
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR)

    def run_it(self, images, *args, manifest=None):
        manifest = manifest or self.lote / 'manifiesto.json'
        manifest.write_text(json.dumps({'model': 'de-mentira', 'evaluators': 2, 'items': [{'id': 'mezcla', 'images': [str(i) for i in images], 'instruction': 'di la celda'}]}))
        env = {**os.environ, 'PATH': f'{self.root / "bin"}{os.pathsep}{os.environ["PATH"]}'}
        r = subprocess.run([sys.executable, '-B', str(SCRIPT), str(manifest), str(self.lote / 'salida'), *args], capture_output=True, text=True, cwd=self.root, env=env)
        calls = len(self.calls.read_text().splitlines()) if self.calls.exists() else 0
        return r.returncode, r.stdout + r.stderr, calls

    def rechazado(self, images, named, **kw):
        for args in ((), ('--dry-run',)):
            code, out, calls = self.run_it(images, *args, **kw)
            self.assertEqual((code, calls), (1, 0), out)
            self.assertIn(str(named), out)
            self.assertNotIn('Traceback', out)
        self.assertFalse((self.lote / 'salida').exists())

    def test_con_el_material_en_la_carpeta_del_lote_lanza_y_el_dry_run_no_llama(self):
        good = self.lote / 'rejilla' / 'mezcla.png'
        code, out, calls = self.run_it([good], '--dry-run')
        self.assertEqual((code, calls), (0, 0), out)
        self.assertIn('1 pruebas × 2 evaluadores = 2 llamadas', out)
        code, out, calls = self.run_it([good])
        self.assertEqual((code, calls), (0, 2), out)

    def test_la_ruta_relativa_al_directorio_de_trabajo_vale_como_antes(self):
        self.assertEqual(self.run_it(['qa-artifacts/eval99/rejilla/mezcla.png'], '--dry-run')[0], 0)

    def test_una_imagen_de_la_rejilla_compartida_no_se_lanza(self):
        bad = self.qa / 'rejilla' / 'mezcla.png'
        self.rechazado([bad], bad)

    def test_basta_una_imagen_fuera_entre_varias_buenas(self):
        bad = self.qa / 'suelta.png'
        self.rechazado([self.lote / 'rejilla' / 'mezcla.png', bad], bad)

    def test_la_carpeta_de_otro_lote_tampoco_vale_aunque_empiece_igual(self):
        for other in ('qa78', 'eval99-viejo'):
            bad = self.qa / other / 'rejilla' / 'mezcla.png'
            bad.parent.mkdir(parents=True)
            bad.write_bytes(PNG)
            with self.subTest(other=other):
                self.rechazado([bad], bad)

    def test_ni_con_dos_puntos_ni_con_un_enlace_simbolico_dentro_del_lote(self):
        self.rechazado([f'{self.lote}/../rejilla/mezcla.png'], f'{self.lote}/../rejilla/mezcla.png')
        link = self.lote / 'enlace.png'
        link.symlink_to(self.qa / 'rejilla' / 'mezcla.png')
        self.rechazado([link], link)

    def test_un_manifiesto_en_qa_artifacts_o_en_su_rejilla_no_convierte_esas_carpetas_en_un_lote(self):
        for folder, image in ((self.qa, self.qa / 'rejilla' / 'mezcla.png'), (self.qa, self.qa / 'suelta.png'), (self.qa / 'rejilla', self.qa / 'rejilla' / 'mezcla.png')):
            with self.subTest(folder=folder.name, image=image.name):
                self.rechazado([image], image, manifest=folder / 'manifiesto.json')


if __name__ == '__main__':
    unittest.main()
