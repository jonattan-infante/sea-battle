// O-39 (ART-DIRECTION §4.3, §11.1): los iconos de la placa. La Cañonera pirata y el Capitán pirata llevan 2 (calavera +
// bomba y calavera + corona); el resto, el de su relación. La bomba es la de Lucide tal cual: los elementos de
// https://unpkg.com/lucide-static@0.469.0/icons/bomb.svg (ISC), dentro del <svg> de 24×24 y trazo 2 de iconSvg
import { CAPTAIN_CLASS, GALLEON_CLASS, GUNBOAT_CLASS, SHIP_CLASSES } from '../../game/constants';
import { endingDelayMs, iconSvg, plateMaxWidth, plateName, relationIcons } from '../overlays';

const LUCIDE_BOMB_0_469_0 =
  '<circle cx="11" cy="13" r="9"/><path d="M14.35 4.65 16.3 2.7a2.41 2.41 0 0 1 3.4 0l1.6 1.6a2.4 2.4 0 0 1 0 3.4l-1.95 1.95"/><path d="m22 2-1.5 1.5"/>';
const inner = (svg: string) => svg.replace(/^<svg [^>]*>/, '').replace(/<\/svg>$/, '');

describe('Iconos de la placa (O-39)', () => {
  test('la Cañonera pirata lleva calavera + bomba; el Capitán, calavera + corona; el resto, el de su relación', () => {
    expect(relationIcons('pirate', GUNBOAT_CLASS)).toEqual(['skull', 'bomb']);
    expect(relationIcons('pirate', CAPTAIN_CLASS)).toEqual(['skull', 'crown']);
    expect(relationIcons('pirate', 'pirate')).toEqual(['skull']);
    expect(relationIcons('merchant', 'merchant')).toEqual(['coins']);
    expect(relationIcons('merchant', GALLEON_CLASS)).toEqual(['coins']); // pasivo: sin 2.º icono (§10.1)
    expect(relationIcons('self', 'sloop')).toEqual(['star']);
    expect(relationIcons('player', 'sloop')).toEqual(['anchor']);
  });

  test('el 2.º icono de la Cañonera es la bomba de lucide-static 0.469.0, a 12 px', () => {
    const svg = iconSvg(relationIcons('pirate', GUNBOAT_CLASS)[1], 12);
    expect(inner(svg)).toBe(LUCIDE_BOMB_0_469_0);
    expect(svg).toMatch(/^<svg [^>]*width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"/);
  });
});

// §11.1: los nombres fijos de los NPC nunca se truncan. «Galeón del tesoro» tiene 17 letras, 1 más que el tope de los jugadores
describe('El nombre de la placa (§11.1; AC-307 b)', () => {
  test('el de un NPC sale entero; el de un jugador, hasta 16 letras', () => {
    for (const id of ['pirate', 'merchant', CAPTAIN_CLASS, GUNBOAT_CLASS, GALLEON_CLASS]) expect(plateName({ kind: SHIP_CLASSES[id].kind, name: SHIP_CLASSES[id].label })).toBe(SHIP_CLASSES[id].label);
    expect(plateName({ kind: 'player', name: 'Capitana Morgana' })).toBe('Capitana Morgana');
    expect(plateName({ kind: 'player', name: 'Galeón del tesoro' })).toBe('Galeón del teso…');
  });

  test('el tope de ancho sube 14 px, a 142 y a 130 en móvil, en las de 2 iconos y en la del Galeón', () => {
    const widths = (relation: 'pirate' | 'merchant' | 'player', classId: string) => [plateMaxWidth(relation, classId, false), plateMaxWidth(relation, classId, true)];
    expect([widths('merchant', GALLEON_CLASS), widths('pirate', CAPTAIN_CLASS), widths('pirate', GUNBOAT_CLASS)]).toEqual([[142, 130], [142, 130], [142, 130]]);
    expect([widths('merchant', 'merchant'), widths('player', 'sloop')]).toEqual([[128, 116], [128, 116]]);
  });
});

// D133 (VFX-SPEC §17.0): la fase del parpadeo de la fila de poderes, atada al fin. El CSS (500 ms, steps(2, jump-none)) está
// apagado de 125 a 375 ms de cada ciclo; con el retraso, apagado ⇔ fract(2 · (fin − serverTime)) < 0,5
describe('D133: los últimos 3 s parpadean en la misma fase en todos los clientes', () => {
  const cssDim = (delayMs: number, elapsedS: number) => {
    const tau = (((elapsedS * 1000 - delayMs) % 500) + 500) % 500;
    return tau > 125 && tau < 375;
  };
  test.each([
    [115, 112.0],
    [115, 112.37],
    [33.2, 30.25],
    [7.05, 4.1]
  ])('fin %s, la clase entra en %s', (end, t0) => {
    const delay = endingDelayMs(end, t0);
    for (let k = 0.03; k < 2.9; k += 0.11) {
      const t = t0 + k;
      const f = (((2 * (end - t)) % 1) + 1) % 1;
      if (Math.min(f, Math.abs(f - 0.5), 1 - f) < 0.02) continue; // a ±10 ms de un cambio, cualquiera de los 2 vale
      expect(cssDim(delay, k)).toBe(f < 0.5);
    }
  });
});
