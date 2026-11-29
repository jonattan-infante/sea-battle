// Pertrechos en el cliente (1.4; BACKLOG AC-271, AC-273, AC-274 y AC-276; ART-DIRECTION «Pertrechos (1.4)», D137 a D141):
// qué hace cada tecla y cada botón, el estado de cada ranura y sus textos
import { STARTER_STOCK, StockId } from '../../game/constants';
import { NOT_AFLOAT_TEXT, noChargesText, powerActiveText, powerCooldownText, powerSeconds, stockFullText } from '../../game/pertrechos-texts';
import {
  ammoButton,
  ammoForKey,
  ammoOutText,
  ammoRanOut,
  ammoSlot,
  nextAmmo,
  powerBlock,
  powerRefusal,
  powerSlot,
  pwCards,
  serverPwRefusal
} from '../pertrechos';

const stock = (s: Partial<Record<StockId, number>>): Record<StockId, number> => ({ wind: 0, powder: 0, calibrated: 0, light: 0, ...s });
const facts = (f: Partial<Parameters<typeof powerBlock>[0]> = {}) => ({ alive: true, stock: 1, end: 0, cooldownEnd: 0, serverTime: 100, ...f });

describe('AC-273 a y c: por qué un poder no se activa, en el orden del servidor', () => {
  test('con cargas y sin enfriamiento, se activa', () => {
    expect(powerBlock(facts())).toBeNull();
  });
  test('activo, en enfriamiento, sin cargas y hundido', () => {
    expect(powerBlock(facts({ end: 105, cooldownEnd: 135 }))).toBe('active');
    expect(powerBlock(facts({ end: 95, cooldownEnd: 125 }))).toBe('cooldown');
    expect(powerBlock(facts({ stock: 0 }))).toBe('empty');
    expect(powerBlock(facts({ alive: false }))).toBe('dead');
  });
  test('activo gana a sin cargas: con la última carga gastada, «ya está activo»', () => {
    expect(powerBlock(facts({ stock: 0, end: 110, cooldownEnd: 140 }))).toBe('active');
  });
  test('justo al acabar el efecto (fin = serverTime) ya no está activo, sino en enfriamiento', () => {
    expect(powerBlock(facts({ end: 100, cooldownEnd: 130 }))).toBe('cooldown');
  });
});

describe('D139 y D146: los textos de los rechazos', () => {
  test('poder activo, en enfriamiento y sin cargas, con el género de cada poder (O-226)', () => {
    expect(powerRefusal('wind', 'active', 0)).toBe('Viento a favor ya está activo');
    expect(powerRefusal('powder', 'active', 0)).toBe('Pólvora fina ya está activa');
    expect(powerRefusal('wind', 'cooldown', 27)).toBe('Viento a favor: listo en 27 s');
    expect(powerRefusal('powder', 'cooldown', 27)).toBe('Pólvora fina: lista en 27 s');
    expect(powerRefusal('wind', 'empty', 0)).toBe('Sin cargas de Viento: cómpralas en el puerto');
    expect(powerRefusal('powder', 'empty', 0)).toBe('Sin cargas de Pólvora: cómpralas en el puerto');
  });
  test('munición sin cargas y «se acabó»', () => {
    expect(ammoSlot('calibrated', 0, 'normal').title).toBe('Sin Bala calibrada: cómprala en el puerto');
    expect(ammoSlot('light', 0, 'normal').title).toBe('Sin Bala ligera: cómprala en el puerto');
    expect(ammoOutText('calibrated')).toBe('Se acabó la Bala calibrada: vuelve la bala rasa');
  });
  test('un rechazo de un pertrecho que llega del servidor se pinta como el del cliente; «no está a flote» y el tope, no', () => {
    expect(serverPwRefusal(powerActiveText('powder'))).toBe('powder');
    expect(serverPwRefusal(powerCooldownText('wind', 3))).toBe('wind');
    expect(serverPwRefusal(noChargesText('light'))).toBe('light');
    expect(serverPwRefusal(NOT_AFLOAT_TEXT)).toBeNull();
    expect(serverPwRefusal(stockFullText('wind'))).toBeNull();
    expect(serverPwRefusal('No puedes atacar ese objetivo')).toBeNull();
  });
});

describe('AC-273 b: las teclas 3 y 4', () => {
  test('3 con la rasa carga la calibrada; 3 otra vez, la rasa; 4 con la calibrada, la ligera', () => {
    expect(ammoForKey('calibrated', 'normal')).toBe('calibrated');
    expect(ammoForKey('calibrated', 'calibrated')).toBe('normal');
    expect(ammoForKey('light', 'calibrated')).toBe('light');
    expect(ammoForKey('light', 'light')).toBe('normal');
  });
});

describe('AC-274 c: el botón Munición pasa a la siguiente con cargas', () => {
  test('rasa → calibrada → ligera → rasa con las 2', () => {
    const s = stock({ calibrated: 20, light: 20 });
    expect(nextAmmo('normal', s)).toBe('calibrated');
    expect(nextAmmo('calibrated', s)).toBe('light');
    expect(nextAmmo('light', s)).toBe('normal');
  });
  test('salta las que no tienen: cualquier munición queda a ≤ 2 toques', () => {
    expect(nextAmmo('normal', stock({ light: 3 }))).toBe('light');
    expect(nextAmmo('light', stock({ light: 3 }))).toBe('normal');
    expect(nextAmmo('normal', stock({ calibrated: 3 }))).toBe('calibrated');
    expect(nextAmmo('calibrated', stock({ calibrated: 3 }))).toBe('normal');
  });
  test('sin ninguna especial se queda en la rasa', () => {
    expect(nextAmmo('normal', stock({}))).toBe('normal');
  });
  test('el botón enseña la cargada; su aria-label empieza por «Munición» (D141)', () => {
    expect(ammoButton('calibrated', stock({ calibrated: 13 }))).toEqual({ ammo: 'calibrated', label: 'Calibrada', stock: 13, aria: 'Munición: Calibrada, 13' });
    expect(ammoButton('normal', stock(STARTER_STOCK))).toEqual({ ammo: 'normal', label: 'Rasa', stock: 0, aria: 'Munición: Rasa' });
  });
});

describe('AC-271: se acabó la munición', () => {
  test('de la calibrada cargada a la rasa con 0 cargas', () => {
    expect(ammoRanOut({ am: 'calibrated', stock: stock({ calibrated: 1 }) }, { am: 'normal', stock: stock({ calibrated: 0 }) })).toBe('calibrated');
  });
  test('cambiar a la rasa a mano, con cargas, no cuenta; ni el primer estado', () => {
    expect(ammoRanOut({ am: 'calibrated', stock: stock({ calibrated: 5 }) }, { am: 'normal', stock: stock({ calibrated: 5 }) })).toBeNull();
    expect(ammoRanOut(null, { am: 'normal', stock: stock({}) })).toBeNull();
  });
});

describe('AC-276 y D137: lo que enseña cada ranura', () => {
  test('el estado de la lámina C: Viento activo 9 s con 2 cargas, Pólvora en enfriamiento 27 s, calibrada cargada con 13', () => {
    expect(powerSlot('wind', facts({ stock: 2, end: 108.4, cooldownEnd: 138.4 }))).toMatchObject({ state: 'active', stock: 2, seconds: 9, ending: false, title: 'Viento a favor: quedan 9 s' });
    expect(powerSlot('powder', facts({ stock: 1, end: 87, cooldownEnd: 126.2 }))).toMatchObject({ state: 'cooldown', stock: 1, seconds: 27, title: 'Pólvora fina: lista en 27 s' });
    expect(ammoSlot('calibrated', 13, 'calibrated')).toMatchObject({ state: 'loaded', stock: 13, title: 'Bala calibrada cargada: 13 andanadas. Pulsa 3 para volver a la rasa' });
    expect(ammoSlot('light', 20, 'calibrated')).toMatchObject({ state: 'ready', title: 'Bala ligera (4): 20 andanadas' });
  });
  test('los segundos son enteros que bajan de 1 en 1: ceil(fin − serverTime), sin 0 ni 16', () => {
    const shown = [0, 0.4, 1, 5.5, 14.2, 14.99].map((t) => powerSlot('wind', facts({ serverTime: 100 + t, end: 115, cooldownEnd: 145 })).seconds);
    expect(shown).toEqual([15, 15, 14, 10, 1, 1]);
    expect(powerSeconds(115, 99.9)).toBe(15); // reloj del cliente un poco por detrás del servidor
    // Al acabar, la ranura pasa al enfriamiento con lo que falta hasta la activación + 45 s
    expect(powerSlot('wind', facts({ serverTime: 115, end: 115, cooldownEnd: 145 }))).toMatchObject({ state: 'cooldown', seconds: 30 });
  });
  test('los últimos 3 s se marcan (D133)', () => {
    expect(powerSlot('wind', facts({ serverTime: 112.1, end: 115, cooldownEnd: 145 }))).toMatchObject({ ending: true, seconds: 3 });
    expect(powerSlot('wind', facts({ serverTime: 111.9, end: 115, cooldownEnd: 145 }))).toMatchObject({ ending: false, seconds: 4 });
  });
  test('sin cargas: desactivada con su motivo', () => {
    expect(powerSlot('powder', facts({ stock: 0 }))).toMatchObject({ state: 'empty', title: 'Sin cargas de Pólvora: cómpralas en el puerto' });
    expect(ammoSlot('calibrated', 0, 'normal')).toMatchObject({ state: 'empty', title: 'Sin Bala calibrada: cómprala en el puerto' });
  });
  test('el barrido se vacía con el activo y se llena con el enfriamiento', () => {
    expect(powerSlot('wind', facts({ serverTime: 107.5, end: 115, cooldownEnd: 145 })).sweep).toBeCloseTo(0.5, 5);
    expect(powerSlot('wind', facts({ serverTime: 122.5, end: 115, cooldownEnd: 145 })).sweep).toBeCloseTo(0.5, 5);
  });
});

describe('AC-262 y D142: las tarjetas de la pestaña Pertrechos, con las cifras del barco activo', () => {
  const fx = (c: { effects: { label: string; from: string; to: string }[] }) => c.effects.map((e) => `${e.label} ${e.from} → ${e.to}`).join(' · ');
  test('Fragata con Cañones N3 y Velas N3 y 250 de oro (el ejemplo de la lámina E)', () => {
    const cards = pwCards({ activeShip: 'frigate', ships: { frigate: { cannons: 3, hull: 3, sails: 3 } }, stock: stock({ wind: 1, powder: 5, calibrated: 13, light: 20 }), gold: 250 });
    expect(cards.map(fx)).toEqual(['Velocidad 12 → 15 m/s', 'Daño por bala 48 → 60', 'Precisión 80 % → 95 %', 'Alcance 80 → 95 m · daño 48 → 38']);
    expect(cards.map((c) => [c.id, c.price, c.lotText, `${c.have} / ${c.max} ${c.unit}`, c.full, c.missing])).toEqual([
      ['wind', 100, '1 carga', '1 / 5 cargas', false, 0],
      ['powder', 100, '1 carga', '5 / 5 cargas', true, 0],
      ['calibrated', 300, '20 andanadas', '13 / 100 andanadas', false, 50],
      ['light', 300, '20 andanadas', '20 / 100 andanadas', false, 50]
    ]);
  });
  test('otro barco activo, la Balandra a nivel 1: las cifras cambian con él', () => {
    const cards = pwCards({ activeShip: 'sloop', ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, stock: stock(STARTER_STOCK), gold: 1000 });
    expect(cards.map(fx)).toEqual(['Velocidad 14 → 17,5 m/s', 'Daño por bala 30 → 38', 'Precisión 70 % → 85 %', 'Alcance 60 → 75 m · daño 30 → 24']);
  });
  test('«Lleno» cuando el lote pasaría del tope: 81 de munición sí, 80 no (AC-260 d)', () => {
    const at = (n: number) => pwCards({ activeShip: 'sloop', ships: { sloop: { cannons: 1, hull: 1, sails: 1 } }, stock: stock({ calibrated: n }), gold: 1000 })[2].full;
    expect([at(80), at(81)]).toEqual([false, true]);
  });
});
