// O-361 (ART-DIRECTION §12.11, D155): con la pantalla de niveles abierta, el motivo por el que P no abre el puerto sale dentro
// de ella y no en la columna del HUD, que queda detrás. Su marcado lo cubre hud/__tests__/levels-panel.test.ts y la sesión
// real, e2e/small-screens.spec.ts
import { portBlock } from '../hud-logic';
import { showPortBlock, TOAST_MS, useHud } from '../hud-store';

const ZONE = portBlock({ state: 'alive', inSafeZone: false }, false)!.toast;
const UNSAVED = portBlock({ state: 'alive', inSafeZone: true }, true)!.toast;
const fire = (n: number) => portBlock({ state: 'alive', inSafeZone: true, underFireMark: true }, false, n)!.toast;
const notice = () => useHud.getState().levelsNotice?.text ?? null;
const column = () => useHud.getState().toasts.map((t) => t.text);

beforeEach(() => {
  jest.useFakeTimers();
  useHud.setState({ toasts: [], shopOpen: false, levelsOpen: false, levelsNotice: null, player: null, connection: 'connected' });
  useHud.getState().setLevelsOpen(true);
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test.each([['bajo fuego', fire(7)], ['fuera de la zona', ZONE], ['con el guardado caído', UNSAVED]])('%s: el motivo va al panel, que sigue abierto, y no a la columna', (_, toast) => {
  showPortBlock(toast);
  expect([notice(), column(), useHud.getState().levelsOpen]).toEqual([toast.text, [], true]);
});

test('dura 3,5 s; otra P pone el texto al día y vuelve a contar', () => {
  showPortBlock(fire(9));
  jest.advanceTimersByTime(2000);
  showPortBlock(fire(7));
  expect(notice()).toBe(fire(7).text);
  jest.advanceTimersByTime(TOAST_MS - 1);
  expect(notice()).toBe(fire(7).text);
  jest.advanceTimersByTime(1);
  expect(notice()).toBeNull();
});

test.each([
  ['N, Esc o ✕', () => useHud.getState().setLevelsOpen(false)],
  ['el puerto, que ya abre', () => useHud.getState().setShopOpen(true)]
])('al cerrar los niveles con %s se va con ellos: ni en la columna, ni al volver a abrirlos', (_, close) => {
  showPortBlock(fire(5));
  close();
  expect(column()).toEqual([]);
  useHud.getState().setLevelsOpen(true);
  expect(notice()).toBeNull();
  // El plazo del que se fue no acorta el siguiente
  jest.advanceTimersByTime(2000);
  showPortBlock(ZONE);
  jest.advanceTimersByTime(TOAST_MS - 1);
  expect(notice()).toBe(ZONE.text);
});

test('si el mismo motivo ya estaba en la columna al abrir los niveles, no sale 2 veces; los demás avisos se quedan', () => {
  useHud.getState().setLevelsOpen(false);
  useHud.getState().pushToast('info', 'Otro aviso');
  showPortBlock(fire(8));
  showPortBlock(ZONE);
  expect(column()).toEqual(['Otro aviso', fire(8).text, ZONE.text]);
  useHud.getState().setLevelsOpen(true);
  showPortBlock(fire(6));
  expect([notice(), column()]).toEqual([fire(6).text, ['Otro aviso', ZONE.text]]);
  showPortBlock(ZONE);
  expect([notice(), column()]).toEqual([ZONE.text, ['Otro aviso']]);
});

test('con los niveles cerrados, a la columna como siempre: bajo fuego, con su clave y su llama', () => {
  useHud.getState().setLevelsOpen(false);
  showPortBlock(fire(8));
  showPortBlock(fire(6));
  expect(useHud.getState().toasts).toEqual([expect.objectContaining({ kind: 'danger', text: fire(6).text, key: 'port-under-fire', fire: true })]);
  expect(notice()).toBeNull();
});
