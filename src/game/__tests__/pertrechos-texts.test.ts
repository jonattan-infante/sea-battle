// D146 (ART-DIRECTION «Rechazos: textos y contrato (D146)», punto 5 del contrato; PT-12): los textos de los rechazos de los
// pertrechos son una sola fuente que comparten el servidor, el cliente y el bot de estrés, y `refusalOf` es su inversa
import fs from 'node:fs';
import path from 'node:path';
import { POWER_IDS, STOCK_IDS, UNDER_FIRE_WINDOW } from '../constants';
import {
  cooldownPrefix,
  NO_SPECIAL_AMMO_TEXT,
  noChargesText,
  NOT_AFLOAT_TEXT,
  powerActiveText,
  powerCooldownText,
  refusalOf,
  stockFullText
} from '../pertrechos-texts';
import { PORT_UNDER_FIRE_TEXT } from '../world';
import { levelRequirement } from '../xp';

// Las 11 cadenas fijas (1 + 2 + 4 + 4), generadas por las funciones sobre POWER_IDS y STOCK_IDS
const FIXED = [NOT_AFLOAT_TEXT, ...POWER_IDS.map(powerActiveText), ...STOCK_IDS.map(noChargesText), ...STOCK_IDS.map(stockFullText)];
const PREFIXES = POWER_IDS.map(cooldownPrefix);

describe('D146: los textos de los rechazos de los pertrechos', () => {
  test('(a) ida y vuelta: para cada poder y cada s de 1 a 45, refusalOf devuelve su key, su id y su s', () => {
    for (const p of POWER_IDS) {
      expect(refusalOf(powerActiveText(p))).toEqual({ key: 'power-active', id: p });
      for (let s = 1; s <= 45; s++) expect(refusalOf(powerCooldownText(p, s))).toEqual({ key: 'power-cooldown', id: p, seconds: s });
    }
    for (const id of STOCK_IDS) {
      expect(refusalOf(noChargesText(id))).toEqual({ key: 'no-charges', id });
      expect(refusalOf(stockFullText(id))).toEqual({ key: 'stock-full', id });
    }
    expect(refusalOf(NOT_AFLOAT_TEXT)).toEqual({ key: 'not-afloat' });
  });

  test('(a) el enfriamiento solo con un entero ≥ 1 tras el prefijo, y el aviso entero', () => {
    for (const p of POWER_IDS) {
      for (const rest of ['0 s', '07 s', '-3 s', '2,5 s', '27', '27 s.', ' 27 s', 'N s', 's']) expect([rest, refusalOf(`${cooldownPrefix(p)}${rest}`)]).toEqual([rest, null]);
      expect(refusalOf(`Aviso: ${powerCooldownText(p, 27)}`)).toBeNull();
    }
    expect(refusalOf(`${NOT_AFLOAT_TEXT}.`)).toBeNull();
    expect(refusalOf(`Aviso: ${powerActiveText('wind')}`)).toBeNull();
  });

  test('(b) las 11 cadenas fijas y los 2 prefijos son distintos, y ninguno es prefijo de otro', () => {
    const all = [...FIXED, ...PREFIXES];
    expect(FIXED).toHaveLength(11);
    expect(new Set(all).size).toBe(all.length);
    for (const a of all) for (const b of all) if (a !== b) expect([a, b, b.startsWith(a)]).toEqual([a, b, false]);
  });

  test('(c) ningún otro texto del servidor da un refusalOf distinto de null, salvo NOT_AFLOAT_TEXT', () => {
    // Los motivos literales de world.ts (fail('…')) y los avisos fijos de server/game-server.ts, leídos del código para que un
    // texto nuevo entre solo en la prueba; y los que llevan un número, con varios
    const world = fs.readFileSync(path.join(__dirname, '..', 'world.ts'), 'utf8');
    const server = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'server', 'game-server.ts'), 'utf8');
    const literals = [
      ...world.matchAll(/fail\('([^']+)'\)/g),
      ...world.matchAll(/return '([^']+)';/g),
      ...world.matchAll(/portClosedReason\(ship, '([^']+)'\)/g),
      ...server.matchAll(/_TEXT = '([^']+)'/g),
      ...server.matchAll(/text: '([^']+)'/g)
    ].map((m) => m[1]);
    expect(literals.length).toBeGreaterThanOrEqual(15);
    expect(literals).toEqual(expect.arrayContaining(['No puedes atacar ese objetivo', 'Compra realizada', 'La tienda no está disponible: no podemos guardar']));
    const numbered = [PORT_UNDER_FIRE_TEXT, PORT_UNDER_FIRE_TEXT.replace(String(UNDER_FIRE_WINDOW), '1'), PORT_UNDER_FIRE_TEXT.replace(String(UNDER_FIRE_WINDOW), '27'), 'Necesitas 50 de oro', levelRequirement(5), 'Ya tienes esa familia', 'Primero necesitas el nivel anterior', 'Ya tienes ese barco'];
    for (const text of [NOT_AFLOAT_TEXT, ...literals, ...numbered]) expect([text, refusalOf(text)]).toEqual([text, text === NOT_AFLOAT_TEXT ? { key: 'not-afloat' } : null]);
    // El de la rasa y el de «se acabó» no son rechazos del servidor: solo los genera el cliente
    expect(refusalOf(NO_SPECIAL_AMMO_TEXT)).toBeNull();
  });

  // El único sitio donde se copian las cadenas: cambiar un texto es un cambio que se ve aquí (la tabla de D146)
  test('(d) las 14 cadenas de la tabla de D146, literales', () => {
    expect([
      NOT_AFLOAT_TEXT,
      powerActiveText('wind'),
      powerActiveText('powder'),
      powerCooldownText('wind', 27),
      powerCooldownText('powder', 27),
      noChargesText('wind'),
      noChargesText('powder'),
      noChargesText('calibrated'),
      noChargesText('light'),
      NO_SPECIAL_AMMO_TEXT,
      stockFullText('wind'),
      stockFullText('powder'),
      stockFullText('calibrated'),
      stockFullText('light')
    ]).toEqual([
      'Tu barco no está a flote',
      'Viento a favor ya está activo',
      'Pólvora fina ya está activa',
      'Viento a favor: listo en 27 s',
      'Pólvora fina: lista en 27 s',
      'Sin cargas de Viento: cómpralas en el puerto',
      'Sin cargas de Pólvora: cómpralas en el puerto',
      'Sin Bala calibrada: cómprala en el puerto',
      'Sin Bala ligera: cómprala en el puerto',
      'Sin munición especial: cómprala en el puerto',
      'Lleno: tope de 5 cargas de Viento',
      'Lleno: tope de 5 cargas de Pólvora',
      'Lleno: tope de 100 andanadas de Bala calibrada',
      'Lleno: tope de 100 andanadas de Bala ligera'
    ]);
    expect(PREFIXES).toEqual(['Viento a favor: listo en ', 'Pólvora fina: lista en ']);
  });
});
