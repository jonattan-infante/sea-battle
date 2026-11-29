// E21 — Comprar pertrechos en el puerto (GDD §7b, «Reglas»; BACKLOG H-2101, AC-260): planBuy un caso por letra y la intención
// en el protocolo. La intención real con el servidor y la BD, en server/__tests__/e21-persistence.test.ts
import { AMMO_PRICE, POWER_PRICE, UNDER_FIRE_WINDOW } from '../constants';
import { buyPayload, parseBuy, parseShopItem, shopItemId } from '../protocol';
import { Player, Ship, World } from '../types';
import { NOT_AFLOAT_TEXT, stockFullText } from '../pertrechos-texts';
import { applyBuy, PORT_UNDER_FIRE_TEXT, planBuy, ShopItem } from '../world';
import { emptyWorld, placePlayer, run } from './helpers';

const WIND: ShopItem = { kind: 'stock', id: 'wind' };
const CALIBRATED: ShopItem = { kind: 'stock', id: 'calibrated' };

// Un jugador a flote dentro de la zona segura, sin marca, con 1 000 de oro y los pertrechos de bienvenida
function inPort(gold = 1000): { world: World; player: Player; ship: Ship } {
  const world = emptyWorld(8);
  world.startingGold = gold;
  const ship = placePlayer(world, 'a', 60, 40);
  return { world, player: world.players.get('a')!, ship };
}

const buyNow = (world: World, item: ShopItem) => {
  const plan = planBuy(world, 'a', item);
  if (plan.ok) applyBuy(world, 'a', item, plan.price);
  return plan;
};

describe('AC-260 — Comprar', () => {
  test('entra con los pertrechos de bienvenida y 1 000 de oro', () => {
    const { player } = inPort();
    expect([player.gold, { ...player.stock }]).toEqual([1000, { wind: 1, powder: 1, calibrated: 20, light: 20 }]);
  });

  test('(a) power:wind: el oro baja a 900 y wind pasa de 1 a 2', () => {
    const { world, player } = inPort();
    expect(buyNow(world, WIND)).toEqual({ ok: true, price: POWER_PRICE });
    expect([player.gold, player.stock.wind]).toEqual([900, 2]);
  });

  test('(b) ammo:calibrated: el oro baja 300 y calibrated pasa de 20 a 40', () => {
    const { world, player } = inPort();
    expect(buyNow(world, CALIBRATED)).toEqual({ ok: true, price: AMMO_PRICE });
    expect([player.gold, player.stock.calibrated]).toEqual([700, 40]);
  });

  // Los rechazos no cambian ni el oro ni las cargas, y dicen su motivo
  const unchanged = (player: Player) => JSON.stringify([player.gold, player.stock]);

  test('(c) con 5 cargas de wind se rechaza con «lleno»; con 4 se acepta y queda en 5', () => {
    const { world, player } = inPort();
    player.stock.wind = 5;
    const before = unchanged(player);
    expect(buyNow(world, WIND)).toEqual({ ok: false, reason: stockFullText('wind') });
    expect(unchanged(player)).toBe(before);
    player.stock.wind = 4;
    expect(buyNow(world, WIND).ok).toBe(true);
    expect(player.stock.wind).toBe(5);
  });

  test('(d) con 81 de calibrated se rechaza; con 80 se acepta y queda en 100', () => {
    const { world, player } = inPort();
    player.stock.calibrated = 81;
    const before = unchanged(player);
    expect(buyNow(world, CALIBRATED)).toEqual({ ok: false, reason: 'Lleno: tope de 100 andanadas de Bala calibrada' });
    expect(unchanged(player)).toBe(before);
    player.stock.calibrated = 80;
    expect(buyNow(world, CALIBRATED).ok).toBe(true);
    expect(player.stock.calibrated).toBe(100);
  });

  test('(e) con menos oro que el precio se rechaza con lo que cuesta', () => {
    const { world, player } = inPort(299);
    const before = unchanged(player);
    expect(buyNow(world, CALIBRATED)).toEqual({ ok: false, reason: `Necesitas ${AMMO_PRICE} de oro` });
    expect(unchanged(player)).toBe(before);
    player.gold = 99;
    expect(buyNow(world, WIND)).toEqual({ ok: false, reason: `Necesitas ${POWER_PRICE} de oro` });
  });

  test('(f) fuera de la zona se rechaza con el motivo del astillero', () => {
    const { world, player, ship } = inPort();
    ship.pos = { x: 0, z: -400 };
    const before = unchanged(player);
    expect(buyNow(world, WIND)).toEqual({ ok: false, reason: 'El astillero solo abre en el puerto' });
    expect(unchanged(player)).toBe(before);
  });

  test('(g) dentro y bajo fuego se rechaza con el motivo de bajo fuego (AC-252)', () => {
    const { world, player, ship } = inPort();
    ship.underFireUntil = world.time + UNDER_FIRE_WINDOW;
    const before = unchanged(player);
    expect(buyNow(world, CALIBRATED)).toEqual({ ok: false, reason: PORT_UNDER_FIRE_TEXT });
    expect(unchanged(player)).toBe(before);
    run(world, UNDER_FIRE_WINDOW); // al caducar la marca, el puerto vuelve a abrir
    expect(buyNow(world, CALIBRATED).ok).toBe(true);
  });

  test('(h) hundido se rechaza', () => {
    const { world, player, ship } = inPort();
    for (const state of ['sinking', 'dead'] as const) {
      ship.state = state;
      const before = unchanged(player);
      expect(buyNow(world, WIND)).toEqual({ ok: false, reason: NOT_AFLOAT_TEXT });
      expect(unchanged(player)).toBe(before);
    }
  });

  test('(i) con ship en la carga útil o con un id que no existe, lo rechaza el protocolo (AC-05)', () => {
    expect(parseBuy({ itemId: 'power:wind' })).toEqual({ item: WIND });
    expect(parseBuy({ itemId: 'power:powder' })).toEqual({ item: { kind: 'stock', id: 'powder' } });
    expect(parseBuy({ itemId: 'ammo:calibrated' })).toEqual({ item: CALIBRATED });
    expect(parseBuy({ itemId: 'ammo:light' })).toEqual({ item: { kind: 'stock', id: 'light' } });
    for (const bad of [
      { itemId: 'power:wind', ship: 'sloop' },
      { itemId: 'ammo:light', ship: 'brig' },
      { itemId: 'power:shield' },
      { itemId: 'power:calibrated' },
      { itemId: 'ammo:wind' },
      { itemId: 'ammo:normal' },
      { itemId: 'power:Wind' },
      { itemId: 'power:wind', qty: 2 }
    ]) {
      expect(parseBuy(bad)).toBeNull();
    }
    expect(parseShopItem('power:shield')).toBeNull();
    // el cliente arma la carga útil con buyPayload: sin ship
    expect(buyPayload(WIND)).toEqual({ itemId: 'power:wind' });
    expect(buyPayload(CALIBRATED)).toEqual({ itemId: 'ammo:calibrated' });
    expect(shopItemId({ kind: 'stock', id: 'light' })).toBe('ammo:light');
  });
});

describe('AC-282 (f) — los topes son de la compra, no de la fila', () => {
  test('con wind: 7 juega con 7 cargas y no deja comprar wind hasta bajar de 5', () => {
    const { world, player } = inPort();
    player.stock.wind = 7;
    expect(buyNow(world, WIND)).toEqual({ ok: false, reason: stockFullText('wind') });
    player.stock.wind = 5;
    expect(buyNow(world, WIND).ok).toBe(false);
    player.stock.wind = 4;
    expect(buyNow(world, WIND).ok).toBe(true);
  });
});
