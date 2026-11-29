// AC-261 (f) y PT-10 (ART-DIRECTION D143): la bienvenida a los pertrechos sale una vez por entrada con los de bienvenida,
// espera a que no quede ninguna pista de primera sesión y se cierra con ✕, el primer uso, el puerto o a los 20 s
import { dismissPwWelcome, openPwWelcome, PW_WELCOME_MS, pwWelcomeArrived, resetPwWelcome, useHud } from '../hud-store';

const state = () => useHud.getState().pwWelcome;

beforeEach(() => {
  jest.useFakeTimers();
  resetPwWelcome();
  useHud.setState({ shopOpen: false });
});
afterEach(() => jest.useRealTimers());

describe('AC-261 f: cuándo sale', () => {
  test('con los pertrechos de bienvenida espera; sin ellos (fila v: 4) no sale', () => {
    pwWelcomeArrived(false);
    expect(state()).toBe('none');
    pwWelcomeArrived(true);
    expect(state()).toBe('waiting');
  });
  test('una vez por entrada: tras cerrarla, otra bienvenida del servidor (reconexión) no la repite', () => {
    pwWelcomeArrived(true);
    openPwWelcome();
    expect(state()).toBe('open');
    dismissPwWelcome();
    pwWelcomeArrived(true);
    expect(state()).toBe('none');
  });
  test('sin los de bienvenida no se abre aunque se pida', () => {
    openPwWelcome();
    expect(state()).toBe('none');
  });
});

describe('PT-10: cuándo se va', () => {
  const open = () => {
    pwWelcomeArrived(true);
    openPwWelcome();
    expect(state()).toBe('open');
  };
  test('a los 20 s (± 0,5 s)', () => {
    open();
    jest.advanceTimersByTime(PW_WELCOME_MS - 500);
    expect(state()).toBe('open');
    jest.advanceTimersByTime(1000);
    expect(state()).toBe('none');
    expect(PW_WELCOME_MS).toBe(20_000);
  });
  test('al abrir el puerto', () => {
    open();
    useHud.getState().setShopOpen(true);
    expect(state()).toBe('none');
  });
  test('con ✕ o el primer uso (dismissPwWelcome), y el temporizador ya no hace nada', () => {
    open();
    dismissPwWelcome();
    expect(state()).toBe('none');
    jest.advanceTimersByTime(PW_WELCOME_MS);
    expect(state()).toBe('none');
  });
  test('abrir el puerto mientras espera (con una pista) no la descarta: saldrá al acabar las pistas', () => {
    pwWelcomeArrived(true);
    useHud.getState().setShopOpen(true);
    expect(state()).toBe('waiting');
  });
});
