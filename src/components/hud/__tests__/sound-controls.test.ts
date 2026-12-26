/** @jest-environment jsdom */
// AC-300: el control de sonido del panel de Opciones (ART-DIRECTION §20.9), con el DOM de React y sin audio. Las cajas, lo que
// se oye y la vista los prueba e2e/sound-options.spec.ts
import { act, createElement } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { useOptions } from '../../../client/options-store';
import { stepVolume, volumeForKey, VOLUMES } from '../../../client/sound/settings';
import { useSound } from '../../../client/sound/sound-store';
import { SoundControls } from '../SoundControls';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initial = useSound.getState();
const initialOptions = useOptions.getState();
const shot = jest.fn();
let root: Root;
let host: HTMLElement;
const $ = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const click = (id: string) => act(() => $(id).click());
// Lo que llega al juego: GameApp escucha en window
const game: string[] = [];
const onGame = (e: KeyboardEvent) => void game.push(`${e.type} ${e.key}`);
function key(type: 'keydown' | 'keyup', k: string, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  act(() => void document.activeElement!.dispatchEvent(e));
  return e.defaultPrevented;
}
const setup = (on: boolean, volume: number) => act(() => useSound.setState({ on, volume }));
const bars = () => host.querySelectorAll('.options__bar[data-on]').length;

beforeEach(() => {
  useSound.setState({ ...initial, on: true, volume: 60, testSound: shot }, true);
  useOptions.setState(initialOptions, true);
  shot.mockClear();
  game.length = 0;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(SoundControls)));
  window.addEventListener('keydown', onGame);
  window.addEventListener('keyup', onGame);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.removeEventListener('keydown', onGame);
  window.removeEventListener('keyup', onGame);
});

describe('Los pasos del volumen', () => {
  test('de 10 en 10, sin pasar de 10 ni de 100', () => {
    expect(VOLUMES.map((v) => stepVolume(v, 1))).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100, 100]);
    expect(VOLUMES.map((v) => stepVolume(v, -1))).toEqual([10, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });
  test('↑ y → suben, ↓ y ← bajan, Inicio y Fin van a los extremos; las demás no son del volumen', () => {
    expect(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'Home', 'End'].map((k) => volumeForKey(k, 60))).toEqual([70, 70, 50, 50, 10, 100]);
    expect(['s', ' ', 'Escape', 'Tab', 'Enter', 'PageUp', '5'].map((k) => volumeForKey(k, 60))).toEqual(Array(7).fill(null));
  });
});

describe('El marcado (§20.9, «Nombres accesibles»)', () => {
  test('con sonido y en 60: interruptor encendido, número, 6 barras y los valores del slider', () => {
    expect($('options-sound').getAttribute('aria-label')).toBe('Sonido');
    expect([$('sound-switch').getAttribute('role'), $('sound-switch').getAttribute('aria-checked'), $('sound-switch').textContent]).toEqual(['switch', 'true', 'Sonido']);
    const v = $('volume');
    expect(['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext', 'tabindex'].map((a) => v.getAttribute(a))).toEqual(['slider', 'Volumen', '10', '100', '60', null, '0']);
    expect([v.textContent, bars()]).toEqual(['60', 6]);
    expect(['volume-down', 'volume-up'].map((b) => [$(b).getAttribute('aria-label'), $(b).tabIndex, $(b).getAttribute('aria-disabled')])).toEqual([
      ['Bajar el volumen', -1, null],
      ['Subir el volumen', -1, null]
    ]);
  });
  test('silenciado, el volumen elegido sigue a la vista', () => {
    click('sound-switch');
    expect(useSound.getState()).toMatchObject({ on: false, volume: 60 });
    expect([$('sound-switch').getAttribute('aria-checked'), $('sound-switch').textContent]).toEqual(['false', 'Sonido']);
    expect($('options-sound').hasAttribute('data-muted')).toBe(true);
    expect([$('volume').textContent, bars(), $('volume').getAttribute('aria-valuetext')]).toEqual(['60', 6, '60, silenciado']);
    click('sound-switch');
    expect(useSound.getState()).toMatchObject({ on: true, volume: 60 });
    expect(shot).not.toHaveBeenCalled();
  });
});

describe('− y +', () => {
  test('cada clic es un paso y 1 cañonazo, y el foco va a «Volumen»', () => {
    click('volume-up');
    expect([useSound.getState().volume, shot.mock.calls.length, document.activeElement === $('volume')]).toEqual([70, 1, true]);
    click('volume-down');
    click('volume-down');
    expect([useSound.getState().volume, shot.mock.calls.length]).toEqual([50, 3]);
  });
  test.each([['volume-down', 10], ['volume-up', 100]])('%s en %d: aria-disabled, ni cambia ni suena, y da el foco', (id, volume) => {
    setup(true, volume);
    expect($(id).getAttribute('aria-disabled')).toBe('true');
    click(id);
    expect([useSound.getState().volume, shot.mock.calls.length, document.activeElement === $('volume')]).toEqual([volume, 0, true]);
  });
  test('tocar las barras solo da el foco', () => {
    act(() => host.querySelectorAll<HTMLElement>('.options__bar')[9].click());
    expect([useSound.getState().volume, shot.mock.calls.length, document.activeElement === $('volume')]).toEqual([60, 0, true]);
  });
});

describe('Las teclas, con el foco en el volumen', () => {
  beforeEach(() => act(() => $('volume').focus()));

  test('las 4 flechas, Inicio y Fin: el keydown no llega al juego; el keyup, sí', () => {
    for (const [k, volume] of [['ArrowUp', 70], ['ArrowRight', 80], ['ArrowDown', 70], ['ArrowLeft', 60], ['Home', 10], ['End', 100]] as const) {
      expect(key('keydown', k)).toBe(true);
      expect(useSound.getState().volume).toBe(volume);
      key('keyup', k);
    }
    expect(game).toEqual(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'Home', 'End'].map((k) => `keyup ${k}`));
    expect(shot).toHaveBeenCalledTimes(6);
  });
  test('mantenida, sube hasta que se suelta, y suena 1 cañonazo al soltar', () => {
    for (let i = 0; i < 3; i++) key('keydown', 'ArrowUp', { repeat: i > 0 });
    expect([useSound.getState().volume, shot.mock.calls.length]).toEqual([90, 0]);
    key('keyup', 'ArrowUp');
    expect(shot).toHaveBeenCalledTimes(1);
  });
  test('en el tope no suena, y la flecha tampoco llega al juego', () => {
    setup(true, 100);
    key('keydown', 'ArrowUp');
    key('keyup', 'ArrowUp');
    expect([shot.mock.calls.length, game]).toEqual([0, ['keyup ArrowUp']]);
  });
  test('S, Espacio, Esc y Tab llegan al juego; una flecha con Ctrl, Alt o Cmd no toca el volumen', () => {
    for (const k of ['s', ' ', 'Escape', 'Tab']) expect(key('keydown', k)).toBe(false);
    for (const mod of ['ctrlKey', 'altKey', 'metaKey']) key('keydown', 'ArrowUp', { [mod]: true });
    expect(game).toHaveLength(7);
    expect(useSound.getState().volume).toBe(60);
  });
});

test('tocar el sonido es una acción en el panel: cancela la espera de tecla y quita el aviso', () => {
  for (const id of ['sound-switch', 'volume-up', 'volume']) {
    act(() => useOptions.getState().startWait('stop'));
    click(id);
    expect(useOptions.getState().waiting).toBeNull();
    act(() => useOptions.getState().startWait('stop'));
    act(() => useOptions.getState().press('KeyR', {}, 'r'));
    expect(useOptions.getState().notice).not.toBeNull();
    click(id);
    expect(useOptions.getState().notice).toBeNull();
  }
});

test('«Restablecer» no cambia el sonido (AC-300 d)', () => {
  setup(false, 30);
  act(() => useOptions.getState().reset());
  expect(useSound.getState()).toMatchObject({ on: false, volume: 30 });
});
