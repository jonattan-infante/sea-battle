// La pantalla de niveles e insignias (AC-190; GDD §14; ART-DIRECTION §12.11, D78): lo que falta, los 5 grupos con sus 20
// niveles y qué ventanas se cierran al abrirla. Las cifras salen de LEVEL_XP, RANKS y SHIP_MIN_LEVEL, sin copia (f)
import { LEVEL_XP, MAX_LEVEL, RANKS, SHIP_CLASSES, SHIP_MIN_LEVEL } from '../../game/constants';
import { PlayerView } from '../../game/types';
import { rankLabel, rankOf } from '../../game/xp';
import { useHud } from '../hud-store';
import { levelGroups, levelTitle, nextLevelText, nextRankText } from '../levels-logic';
import { closeOnOtherWindows } from '../options-store';

const cells = (xp: number) => levelGroups(xp).flatMap((g) => g.cells);

describe('Lo que falta (AC-190 c): los casos de la lógica del criterio', () => {
  test.each([
    [0, 1, 'Grumete', 'Te faltan 60 XP para el nivel 2', 'Te faltan 500 XP para Marinero (nivel 5)'],
    [59, 1, 'Grumete', 'Te falta 1 XP para el nivel 2', 'Te faltan 441 XP para Marinero (nivel 5)'],
    [60, 2, 'Grumete', 'Te faltan 90 XP para el nivel 3', 'Te faltan 440 XP para Marinero (nivel 5)'],
    [499, 4, 'Grumete', 'Te falta 1 XP para el nivel 5', 'Te falta 1 XP para Marinero (nivel 5)'],
    [500, 5, 'Marinero', 'Te faltan 300 XP para el nivel 6', 'Te faltan 1900 XP para Contramaestre (nivel 9)'],
    [1240, 7, 'Marinero', 'Te faltan 460 XP para el nivel 8', 'Te faltan 1160 XP para Contramaestre (nivel 9)'],
    [8000, 13, 'Teniente', 'Te faltan 2500 XP para el nivel 14', 'Te faltan 13.000 XP para Almirante (nivel 17)'],
    [20_999, 16, 'Teniente', 'Te falta 1 XP para el nivel 17', 'Te falta 1 XP para Almirante (nivel 17)'],
    [21_000, 17, 'Almirante', 'Te faltan 4500 XP para el nivel 18', 'Rango máximo'],
    [35_999, 19, 'Almirante', 'Te falta 1 XP para el nivel 20', 'Rango máximo'],
    [36_000, 20, 'Almirante', 'Nivel máximo', 'Rango máximo'],
    [9_999_999, 20, 'Almirante', 'Nivel máximo', 'Rango máximo']
  ])('%i XP: nivel %i, %s; «%s»; «%s»', (xp, level, rank, levelLine, rankLine) => {
    expect({ title: levelTitle(xp), level: nextLevelText(xp), rank: nextRankText(xp) }).toEqual({ title: `${rank} · Nivel ${level}`, level: levelLine, rank: rankLine });
  });
});

describe('Los 20 niveles en 5 grupos (AC-190 d, f)', () => {
  test('un grupo por insignia, con su nombre y sus niveles, y la XP total de cada nivel', () => {
    const groups = levelGroups(0);
    expect(groups.map((g) => [g.rank, g.label, g.range])).toEqual([
      [1, 'Grumete', 'Niveles 1–4'],
      [2, 'Marinero', 'Niveles 5–8'],
      [3, 'Contramaestre', 'Niveles 9–12'],
      [4, 'Teniente', 'Niveles 13–16'],
      [5, 'Almirante', 'Niveles 17–20']
    ]);
    expect(groups.map((g) => g.label)).toEqual(RANKS.map((r) => r.label));
    expect(cells(0).map((c) => c.level)).toEqual(LEVEL_XP.map((_, i) => i + 1));
    expect(cells(0).map((c) => c.xp)).toEqual(LEVEL_XP.map((xp) => `${xp.toLocaleString('es-ES')} XP`));
    for (const g of groups) for (const c of g.cells) expect(rankLabel(rankOf(c.level))).toBe(g.label);
  });

  test('las cifras agrupan desde 5 cifras, como el resto del HUD: «2400 XP», «10.500 XP», «36.000 XP»', () => {
    const at = (level: number) => cells(0)[level - 1].xp;
    expect([at(1), at(9), at(14), at(20)]).toEqual(['0 XP', '2400 XP', '10.500 XP', '36.000 XP']);
  });

  test('con 2400 XP (nivel 9): 8 pasados, «Estás aquí» solo en el 9, lo que falta solo en el 10 y nada en los demás', () => {
    expect(cells(2400).map((c) => [c.state, c.status])).toEqual([
      ...Array(8).fill(['past', null]),
      ['current', 'Estás aquí'],
      ['next', 'Te faltan 900 XP'],
      ...Array(10).fill(['future', null])
    ]);
  });

  test.each(LEVEL_XP.flatMap((xp, i): [number, number][] => [[xp, i + 1], [xp + 1, i + 1], ...(i > 0 ? [[xp - 1, i] as [number, number]] : [])]))('con %i XP, el nivel %i es el actual y uno solo', (xp, level) => {
    const list = cells(xp);
    expect(list.filter((c) => c.state === 'current').map((c) => c.level)).toEqual([level]);
    expect(list.filter((c) => c.state === 'past')).toHaveLength(level - 1);
    expect(list.filter((c) => c.state === 'next').map((c) => c.level)).toEqual(level < MAX_LEVEL ? [level + 1] : []);
  });

  test('a 1 XP del siguiente, en singular: «Te falta 1 XP»; en el 20, sin siguiente', () => {
    expect(cells(499)[4].status).toBe('Te falta 1 XP');
    expect(cells(36_000).filter((c) => c.status).map((c) => [c.level, c.status])).toEqual([[20, 'Estás aquí']]);
  });

  test('el 5 y el 9 dicen el barco que la tienda pide con ese nivel (AC-162, AC-226 c); los demás, nada', () => {
    const unlocks = Object.fromEntries(cells(0).filter((c) => c.unlock).map((c) => [c.level, c.unlock]));
    expect(unlocks).toEqual({ 5: 'Goleta', 9: 'Navío de línea' });
    expect(unlocks).toEqual(Object.fromEntries(Object.entries(SHIP_MIN_LEVEL).map(([ship, level]) => [level, SHIP_CLASSES[ship].label])));
  });
});

describe('Una sola ventana a la vez (AC-190 a)', () => {
  const player = { xp: 0 } as unknown as PlayerView;
  const windows = () => ({ levels: useHud.getState().levelsOpen, shop: useHud.getState().shopOpen });
  let stop: () => void;
  beforeEach(() => {
    useHud.setState({ levelsOpen: false, shopOpen: false, player, connection: 'connected' });
    stop = closeOnOtherWindows(); // como GameApp al crear el runtime
  });
  afterEach(() => stop());
  afterAll(() => useHud.setState({ levelsOpen: false, shopOpen: false, player: null, connection: 'connecting' }));

  test('abrirla cierra la tienda, con su aviso, y abrir la tienda la cierra', () => {
    useHud.getState().setShopOpen(true);
    useHud.setState({ shopNotice: { id: 1, kind: 'ok', text: 'Compra realizada' } });
    useHud.getState().setLevelsOpen(true);
    expect({ ...windows(), notice: useHud.getState().shopNotice }).toEqual({ levels: true, shop: false, notice: null });
    useHud.getState().setShopOpen(true);
    expect(windows()).toEqual({ levels: false, shop: true });
  });

  test('cerrarla no abre ni cierra nada más', () => {
    useHud.getState().setLevelsOpen(true);
    useHud.getState().setLevelsOpen(false);
    expect(windows()).toEqual({ levels: false, shop: false });
  });

  // Producto, «La 1.5», §2 (3): hundido o desconectado no se abre, y si estaba abierta se cierra
  const dead = { ...player, death: { by: 'Pirata', goldLost: 0, respawnAt: 5 } } as unknown as PlayerView;
  const overlays = [
    ['hundido', () => useHud.setState({ player: dead })],
    ...(['reconnecting', 'failed', 'kicked', 'unauthorized', 'load-failed'] as const).map((connection) => [`desconectado (${connection})`, () => useHud.setState({ connection })])
  ] as [string, () => void][];
  test.each(overlays)('%s: si estaba abierta, se cierra, y no se abre', (_, show) => {
    useHud.getState().setLevelsOpen(true);
    const open = windows().levels;
    show();
    const closed = windows().levels;
    useHud.getState().setLevelsOpen(true);
    expect({ open, closed, again: windows().levels }).toEqual({ open: true, closed: false, again: false });
  });

  test('al reaparecer o reconectar, se abre otra vez, y no sola', () => {
    useHud.getState().setLevelsOpen(true);
    useHud.setState({ connection: 'reconnecting', player: dead });
    useHud.setState({ connection: 'connected', player });
    const back = windows().levels;
    useHud.getState().setLevelsOpen(true);
    expect({ back, open: windows().levels }).toEqual({ back: false, open: true });
  });
});
