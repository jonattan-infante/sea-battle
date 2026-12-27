/** @jest-environment jsdom */
// La pantalla de niveles con el DOM de React: el velo recién abierta (O-360) y el aviso de P (O-361; ART-DIRECTION §12.11,
// D155). Las cajas y los toques de verdad, en e2e/small-screens.spec.ts
import { act, createElement } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { portBlock } from '../../../client/hud-logic';
import { showPortBlock, useHud } from '../../../client/hud-store';
import Levels from '../Levels';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

let root: Root;
let host: HTMLElement;
let openedAt: number;
const $ = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const open = () => useHud.getState().levelsOpen;

beforeEach(() => {
  useHud.setState({ player: null, connection: 'connected', shopOpen: false, levelsOpen: false, levelsNotice: null, toasts: [] });
  useHud.getState().setLevelsOpen(true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  openedAt = 5000;
  jest.spyOn(performance, 'now').mockReturnValue(openedAt);
  act(() => root.render(createElement(Levels)));
  jest.restoreAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

// Un clic que el navegador recibió `ms` después de abrirla: lo que cuenta es su timeStamp, no cuándo lo atiende el hilo
function clickAfter(id: string, ms: number) {
  const e = new MouseEvent('click', { bubbles: true });
  Object.defineProperty(e, 'timeStamp', { value: openedAt + ms });
  act(() => void $(id)!.dispatchEvent(e));
}

describe('O-360: el velo no la cierra en los 300 ms siguientes a abrirla', () => {
  test.each([0, 80, 200, 299])('un 2.º toque a los %i ms la deja abierta', (ms) => {
    clickAfter('levels', ms);
    expect(open()).toBe(true);
  });
  test.each([300, 400])('a los %i ms la cierra', (ms) => {
    clickAfter('levels', ms);
    expect(open()).toBe(false);
  });
  test('✕ la cierra desde el primer momento, y un clic en el panel, nunca', () => {
    clickAfter('levels-panel', 1000);
    expect(open()).toBe(true);
    clickAfter('levels-close', 0);
    expect(open()).toBe(false);
  });
});

describe('O-361: el aviso de P', () => {
  const alive = { state: 'alive', inSafeZone: true } as const;
  const fire = (n: number) => portBlock({ ...alive, underFireMark: true }, false, n)!.toast;

  test('los 3 motivos, con su dibujo, en el mismo elemento, hijo del panel', () => {
    expect($('levels-notice')).toBeNull();
    act(() => showPortBlock(fire(10)));
    const el = $('levels-notice')!;
    expect(el.parentElement).toBe($('levels-panel'));
    const look = () => [[...el.classList].sort().join(' '), el.getAttribute('role'), el.dataset.toastKey ?? null, el.querySelectorAll('svg').length, el.textContent];
    expect(look()).toEqual(['is-fire levels__notice shop__notice toast toast--danger', 'status', 'port-under-fire', 1, 'Bajo fuego: el puerto abre tras 10 s sin disparos']);
    act(() => showPortBlock(fire(8)));
    expect(look()[4]).toBe('Bajo fuego: el puerto abre tras 8 s sin disparos');
    act(() => showPortBlock(portBlock({ ...alive, inSafeZone: false }, false)!.toast));
    expect(look()).toEqual(['levels__notice shop__notice toast toast--warn', 'status', null, 0, 'El puerto solo abre en la zona segura']);
    act(() => showPortBlock(portBlock(alive, true)!.toast));
    expect(look()).toEqual(['levels__notice shop__notice toast toast--danger', 'status', null, 0, 'La tienda no está disponible: no podemos guardar']);
    expect($('levels-notice')).toBe(el);
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  });
});
