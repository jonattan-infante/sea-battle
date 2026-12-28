/** @jest-environment jsdom */
// O-381: en los 300 ms desde que se abre, el panel de Opciones no atiende ningún toque, salvo el de la ✕. El doble toque de
// verdad, en los 5 tamaños, en e2e/small-screens.spec.ts
import { act, createElement } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { useOptions } from '../../../client/options-store';
import { useSound } from '../../../client/sound/sound-store';
import { OptionsPanel } from '../OptionsPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Escritorio con puntero fino: también se montan las teclas
window.matchMedia = ((q: string) => ({ matches: q === '(pointer: fine)', addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const initial = useOptions.getState();
const initialSound = useSound.getState();
const shot = jest.fn();
const setItem = jest.fn();
let root: Root;
let host: HTMLElement;
const $ = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const openAt = (at: number) => {
  const now = jest.spyOn(performance, 'now').mockReturnValue(at);
  act(() => useOptions.getState().setOpen(true));
  now.mockRestore();
};
const clickAt = (id: string, at: number) => {
  const e = new MouseEvent('click', { bubbles: true });
  Object.defineProperty(e, 'timeStamp', { value: at }); // cuándo fue el toque, no cuándo se atiende
  act(() => void $(id).dispatchEvent(e));
};
const read = () => {
  const { open, camera, waiting, keys } = useOptions.getState();
  const { on, volume } = useSound.getState();
  return { open, camera, waiting, keys, on, volume, focus: (document.activeElement as HTMLElement).dataset.testid, shots: shot.mock.calls.length, saved: setItem.mock.calls.length };
};

beforeEach(() => {
  shot.mockClear();
  setItem.mockClear();
  useOptions.setState(initial, true);
  useOptions.getState().hydrate({ getItem: () => null, setItem });
  useOptions.setState({ camera: 'free', keys: { ...initial.keys, stop: 'KeyX' } });
  useSound.setState({ ...initialSound, on: true, volume: 60, testSound: shot }, true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(OptionsPanel)));
  openAt(5000);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const PIECES: [string, Partial<ReturnType<typeof read>>][] = [
  ['options-scrim', { open: false }],
  ['camera-centered', { camera: 'centered', saved: 1 }],
  ['sound-switch', { on: false }],
  ['volume-up', { volume: 70, focus: 'volume', shots: 1 }],
  ['volume', { focus: 'volume' }],
  ['key-stop', { waiting: 'stop' }],
  ['options-reset', { keys: initial.keys, saved: 1 }]
];
test.each(PIECES)('%s: a los 0 y a los 299 ms no hace nada, y a los 300, lo de siempre', (id, effect) => {
  const before = read();
  for (const at of [5000, 5299]) {
    clickAt(id, at);
    expect(read()).toEqual(before); // tras cada uno: 2 toques en el interruptor se anularían
  }
  clickAt(id, 5300);
  expect(read()).toEqual({ ...before, ...effect });
});

test('la ✕ cierra al instante, y cada vez que se abre, la cuenta empieza de nuevo', () => {
  clickAt('options-close', 5000);
  expect(read().open).toBe(false);
  openAt(9000);
  clickAt('camera-centered', 9299);
  expect(read()).toMatchObject({ open: true, camera: 'free' });
  clickAt('camera-centered', 9300);
  expect(read()).toMatchObject({ open: true, camera: 'centered' });
});

test('un toque en la equis, el dibujo de dentro de la ✕, también cierra al instante', () => {
  const svg = $('options-close').querySelector('svg')!;
  const e = new MouseEvent('click', { bubbles: true });
  Object.defineProperty(e, 'timeStamp', { value: 5001 });
  act(() => void svg.dispatchEvent(e));
  expect(read().open).toBe(false);
});
