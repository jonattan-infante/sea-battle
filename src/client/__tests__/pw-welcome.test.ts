// AC-261 (f) y PT-10 (ART-DIRECTION D143): la bienvenida a los pertrechos sale una vez por entrada con los de bienvenida,
// espera a que no quede ninguna pista de primera sesión y se cierra con ✕, el primer uso, el puerto o a los 20 s
import { dismissPwWelcome, entryCoverGone, openPwWelcome, PW_WELCOME_MS, pwWelcomeArrived, resetPwWelcome, useHud } from '../hud-store';

const state = () => useHud.getState().pwWelcome;

beforeEach(() => {
  jest.useFakeTimers();
  resetPwWelcome();
  useHud.setState({ shopOpen: false });
  entryCoverGone(); // la portada de la entrada ya se quitó; el caso con la portada puesta va aparte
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

// AC-261 (f), decisión de producto del 2026-11-29 (BACKLOG, punto 7): los 20 s cuentan desde el primer frame en que la
// bienvenida se ve, con la portada de la entrada ya quitada, no desde el Welcome
describe('AC-261 f: con la portada de la entrada puesta, la bienvenida no se abre ni corre su temporizador', () => {
  test('el Welcome llega con la portada puesta: no se abre; 25 s después sigue esperando; al quitarse la portada sale y se va a los 20 s', () => {
    resetPwWelcome(); // una página recién cargada: la portada tapa el juego
    expect(useHud.getState().entryShown).toBe(false);
    pwWelcomeArrived(true);
    openPwWelcome();
    expect(state()).toBe('waiting');
    jest.advanceTimersByTime(PW_WELCOME_MS + 5000);
    expect(state()).toBe('waiting');
    entryCoverGone();
    openPwWelcome();
    expect(state()).toBe('open');
    jest.advanceTimersByTime(PW_WELCOME_MS - 500);
    expect(state()).toBe('open');
    jest.advanceTimersByTime(1000);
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
