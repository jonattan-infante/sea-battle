/** @jest-environment jsdom */
// O-367 (ART-DIRECTION §20.10, D154): la hoja baja de Opciones. Qué se monta en cada tamaño, y que useShortSheet y globals.css
// usen la misma media query: si se separan, las descripciones de 3 líneas no caben en las tarjetas de 97. Las cajas, en
// e2e/small-screens.spec.ts
import fs from 'fs';
import path from 'path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useOptions } from '../../../client/options-store';
import { SHORT_SHEET_QUERY } from '../layout';
import { OptionsPanel } from '../OptionsPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Un matchMedia que evalúa max/min-width y max/min-height contra la ventana, y avisa al redimensionar
let size: [number, number] = [0, 0];
const lists = new Set<() => void>();
const matches = (query: string) =>
  query.split(',').some((q) =>
    [...q.matchAll(/\(([^)]+)\)/g)].every(([, c]) => {
      const m = /^(max|min)-(width|height): ([\d.]+)px$/.exec(c);
      if (!m) return false; // (pointer: fine): táctil
      const v = size[m[2] === 'width' ? 0 : 1];
      return m[1] === 'max' ? v <= Number(m[3]) : v >= Number(m[3]);
    })
  );
window.matchMedia = ((q: string) => ({
  get matches() {
    return matches(q);
  },
  addEventListener: (_: string, fn: () => void) => lists.add(fn),
  removeEventListener: (_: string, fn: () => void) => lists.delete(fn)
})) as unknown as typeof window.matchMedia;

const LONG = ['La cámara sigue siempre a tu barco, como antes.', 'Arrastra para mover la vista. Centrar vuelve al barco.'];
const SHORT = ['La cámara sigue siempre a tu barco.', 'Arrastra para mover la vista.'];

test('el rótulo «Cámara» y las descripciones, por tamaño, y al cambiar de alto con el panel abierto', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const resize = (w: number, h: number) =>
    act(() => {
      size = [w, h];
      lists.forEach((fn) => fn());
    });
  const read = () => ({
    heading: host.querySelectorAll('.options__heading').length,
    group: host.querySelector('[role="radiogroup"]')!.getAttribute('aria-label'),
    texts: [...host.querySelectorAll('.options__camera-text')].map((e) => e.textContent)
  });
  size = [360, 800];
  useOptions.setState({ open: true, camera: 'free' });
  act(() => root.render(createElement(OptionsPanel)));
  const panel = host.querySelector('.options');
  for (const [w, h, brief] of [
    [360, 800, false], [360, 640, true], [320, 568, true], [375, 667, true], [390, 664, true], [390, 699, true],
    [390, 700, false], [390, 844, false], [844, 390, true]
  ] as const) {
    resize(w, h);
    expect({ size: `${w}×${h}`, ...read() }).toEqual({ size: `${w}×${h}`, heading: brief ? 0 : 1, group: 'Cámara', texts: brief ? SHORT : LONG });
  }
  resize(1440, 600); // una ventana baja de escritorio no es una hoja
  expect(read()).toEqual({ heading: 1, group: 'Cámara', texts: [LONG[0], 'Mueve la vista arrastrando o con las teclas de la vista. Centrar vuelve al barco.'] });
  expect(host.querySelector('.options')).toBe(panel);
  expect(host.querySelector('[data-testid="camera-free"]')!.getAttribute('aria-checked')).toBe('true');
  act(() => root.unmount());
  host.remove();
});

test('SHORT_SHEET_QUERY es la media query de globals.css que baja las tarjetas a 97', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../../app/globals.css'), 'utf8');
  expect(css.split(`@media ${SHORT_SHEET_QUERY} {`)[1]?.trimStart()).toMatch(/^\.options__camera \{ height: 97px; \}/);
});
