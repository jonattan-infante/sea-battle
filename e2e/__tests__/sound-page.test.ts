// watchConsole (e2e/sound-page.ts): con la clave ficticia, Clerk no carga y su error puede llegar como excepción de la página en
// cualquier test que dure más que su plazo (run 51886465355). Solo se descarta ese: lo demás tiene que seguir haciendo caer el test
import { EventEmitter } from 'events';
import type { Page } from '@playwright/test';
import { watchConsole } from '../sound-page';

const URL = 'https://clerk.gha-e2e.sea-battle.invalid/npm/@clerk/clerk-js@5/dist/clerk.browser.js';
const CLERK = `Clerk: Failed to load Clerk, failed to load script: ${URL}\n\n(code="failed_to_load_clerk_js")`;
const CLERK_TIMEOUT = 'Clerk: Failed to load Clerk\n\n(code="failed_to_load_clerk_js_timeout")';

function watched() {
  const page = new EventEmitter();
  const out = watchConsole(page as unknown as Page);
  return {
    out,
    log: (type: string, text: string) => page.emit('console', { type: () => type, text: () => text }),
    crash: (message: string) => page.emit('pageerror', new Error(message))
  };
}

test.each([CLERK, CLERK_TIMEOUT])('el fallo de carga de Clerk no cuenta, ni en la consola ni como excepción: %s', (text) => {
  const { out, log, crash } = watched();
  log('error', text);
  crash(text);
  expect(out.errors()).toEqual([]);
});

test('cualquier otro error cuenta, también otro de Clerk', () => {
  const { out, log, crash } = watched();
  crash("Cannot read properties of undefined (reading 'volume')");
  crash('Clerk: useUser can only be used within <ClerkProvider />');
  log('error', 'algo falló');
  log('warning', 'The AudioContext was not allowed to start');
  expect(out.errors()).toEqual([
    "pageerror: Cannot read properties of undefined (reading 'volume')",
    'pageerror: Clerk: useUser can only be used within <ClerkProvider />',
    'error: algo falló'
  ]);
  expect(out.audio()).toEqual(['warning: The AudioContext was not allowed to start']);
});
