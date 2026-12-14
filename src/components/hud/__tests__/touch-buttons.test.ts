// O-333: los botones táctiles se montan solo con TOUCH_BUTTONS_QUERY (layout.ts). Tiene que ser la misma media query que les
// da `display: flex` en globals.css; fuera de ella, el CSS los oculta. Si alguien cambia una y no la otra, este test falla
// antes de que un botón desaparezca en táctil o vuelva a montarse oculto en escritorio
import fs from 'fs';
import path from 'path';
import { TOUCH_BUTTONS_QUERY } from '../layout';

const css = fs.readFileSync(path.join(__dirname, '../../../app/globals.css'), 'utf8');

// El cuerpo de un bloque @media, con las llaves anidadas
function mediaBlock(query: string): string | null {
  const start = css.indexOf(`@media ${query} {`);
  if (start < 0) return null;
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  return null;
}

test('fuera de la media query, .hud-mobile-btn está oculto', () => {
  expect(css).toMatch(/^\.hud-mobile-btn \{ display: none; \}$/m);
});

test('TOUCH_BUTTONS_QUERY es la media query de globals.css que muestra los botones táctiles', () => {
  const block = mediaBlock(TOUCH_BUTTONS_QUERY);
  expect(block).not.toBeNull();
  expect(block).toMatch(/\.hud-mobile-btn \{\s*display: flex;/);
});
