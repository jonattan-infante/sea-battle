// Escenarios deterministas para capturas de QA y UX (ART-DIRECTION §18). Solo se aplican con el modo
// invitado permitido (nunca en Railway); en producción el mundo es siempre el del GDD.
import { CAPTAIN_CLASS, CAPTAIN_KILLS_TO_SPAWN, GALLEON_ROUTE, GUNBOAT_CLASS, LEVEL_XP, SHIP_CLASSES, STARTER_STOCK, STARTING_GOLD, STARTING_SHIP, WRECK_LIFETIME, navClearance, upgradePrice } from '../src/game/constants';
import { Ship, World } from '../src/game/types';
import { headingTo } from '../src/game/vec';
import { navigatorOf, spawnCaptain, spawnGalleon, spawnGunboat, spawnMerchant, spawnPirate } from '../src/game/world';

// Oro de los escenarios que compran Cañones N2 y N3 con la Balandra (endurance, combat-i2): desde la 1.3, su precio por barco
const SLOOP_CANNONS_2_3 = upgradePrice(STARTING_SHIP, 'cannons', 2) + upgradePrice(STARTING_SHIP, 'cannons', 3);

// Punto de captura en mar abierto, fuera de la zona segura (r 110) y a ≥ 60 m de cualquier isla
export const SHOWCASE_POINT = { x: 0, z: 200 };

// Emboscada para el e2e de muerte → Zarpar (AC-63): 5 piratas hunden una Balandra en ~15 s. A 420 m del puerto
// queda fuera del radio de interés (300 m) desde todo el anillo de reaparición (≤ 90 m) y desde el punto de
// captura, así que no aparece en las capturas estándar ni en su minimapa.
export const AMBUSH_POINT = { x: 0, z: -420 };
const AMBUSH_PIRATES = 5;
const AMBUSH_RADIUS = 30;

// Artillero ciego para el e2e de "Fallo" (AC-75): un pirata quieto cuyas andanadas nunca aciertan (k = 0). A 424 m
// del puerto, también fuera del radio de interés desde el anillo de reaparición y desde los puntos de captura.
export const BLIND_GUNNER_POINT = { x: -300, z: 300 };

// Abanico de objetivos para los e2e de selección y ataque (AC-27, AC-31): 4 mercantes quietos y sin IA (no huyen ni
// disparan) a 40, 90, 140 y 170 m de TARGETS_POINT. Los e2e lo arrancan en su propio servidor
export const TARGETS_POINT = { x: 0, z: 150 };
export const TARGET_FAN = [
  { d: 40, x: 40, z: 150 },
  { d: 90, x: -90, z: 150 },
  { d: 140, x: 0, z: 290 },
  { d: 170, x: 120.21, z: 270.21 }
] as const;
// O-337 (#184): "targets-toggle" es el mismo abanico con esta vida, para la doble pulsación de e2e/input-toggle.spec.ts, y
// "repair" (que solo usa ese spec) también. Con 700 ms por frame, cada ronda gasta sus 3 intentos y la vida de un mercante no
// llegaba. Como los mercantes de "under-fire" y "pertrechos" (UNDER_FIRE.hp, PERTRECHOS.hp). "targets" sigue con la vida de
// un mercante: AC-58 (e2e/loop.spec.ts) hunde el de 140 m y cobra la recompensa entera
export const TOUGH_FAN_HP = 100_000;

// Corrida larga de AC-91 (e2e/endurance.spec.ts): mercantes quietos y sin IA en corro alrededor de ENDURANCE_POINT, que
// reaparecen en su sitio al hundirse (ciclos de hundimiento y reaparición en pantalla), y un pirata de puntería baja que
// mantiene al jugador bajo fuego sin hundirlo mientras repara. El jugador entra con el oro de los cañones N2 + N3
export const ENDURANCE_POINT = { x: 0, z: -200 };
export const ENDURANCE_MERCHANTS = 5;
export const ENDURANCE_MERCHANT_RADIUS = 28; // dentro de la órbita del pirata (45 m) y a tiro de cualquier cañón
export const ENDURANCE_PIRATE_OFFSET = 60; // a < 70 m (radio de agresión): ataca en cuanto el jugador pierde la protección
export const ENDURANCE_PIRATE_ACCURACY = 0.15; // ~2,9 de vida/s: reparar bajo fuego (1,5 %/s = 12/s) gana terreno de sobra
// Los barcos con familia del soak (AC-197 c: «cada modelo y cada textura se cargan una vez» con las familias en pantalla; O-2
// de QA-78): 3 jugadores-bot (e2e/family-visitors.ts), uno por clase. Cada uno cambia de familia en su punto del puerto (en la
// zona segura, fuera de pantalla), navega a su puesto a la vista del jugador del soak, espera y vuelve; una vuelta de cada dos,
// a su punto lejano (aún en la zona segura, pero fuera del área de interés del jugador), para que su barco salga y vuelva a
// entrar. Los puestos quedan fuera del radio de agresión del pirata, lejos del corro y del camino del jugador desde el puerto
export const ENDURANCE_VISITORS = [
  { classId: 'sloop', start: 'gb', post: { x: -75, z: -185 }, port: { x: -40, z: -95 }, far: { x: -20, z: 104 } },
  { classId: 'brig', start: 'es', post: { x: 75, z: -185 }, port: { x: 40, z: -95 }, far: { x: 0, z: 107 } },
  { classId: 'frigate', start: 'none', post: { x: -60, z: -145 }, port: { x: -15, z: -100 }, far: { x: 20, z: 104 } }
] as const;
// 1.4 (AC-281 e): cargas para que el jugador del soak active los 2 poderes en cuanto puede (uno por minuto: 15 s activo y 45 de
// enfriamiento) y cargue la munición especial, durante los 10 min. Más que los topes de compra (5 y 100), que no son del formato
export const ENDURANCE_STOCK = { wind: 12, powder: 12, calibrated: 300, light: 300 } as const;
export const ENDURANCE_FAMILY_CYCLE = ['gb', 'es', 'none'] as const; // el orden en que cada bot cambia de familia

// Legibilidad (AC-72, D57): un pirata quieto, un mercante sin IA y los puestos de los dos jugadores alrededor del punto de
// captura. Los jugadores quedan a más de 70 m del pirata (fuera de su radio de agresión), así que nadie se mueve, y los
// 4 barcos salen enteros en 1440×900 y en 390×844, a ≥ 16 px unos de otros y fuera de los paneles y botones del HUD.
// e2e/capture.spec.ts lo arranca en su propio servidor, sin más NPC. O-320: con la barra de 604 px de la 1.4 (D136), la placa del
// pirata en (45, 262) se ocultaba (ART-DIRECTION §11.4); en (53, 254) queda a ≥ 16 px de ella, la distancia a la que se ve siempre
export const LEGIBILITY = {
  self: SHOWCASE_POINT,
  other: { x: -30, z: 230 },
  pirate: { x: 53, z: 254 },
  merchant: { x: -40, z: 160 }
} as const;
// AC-165 (relación) con las familias (ART-DIRECTION §21, D106): la pose de AC-72 con 3 otros jugadores de la clase de la
// corrida, uno por aspecto, en vez de 1 (los pone e2e/family-visitors.ts). Cada uno elige barco y familia en `harbor` (zona
// segura) y llega a su puesto por `via`, que fija el rumbo con el que se para: sin familia y la española, de norte a sur; la
// británica, hacia el este. D107 («Lejos de las líneas», §18.1; H-D106-2 de QA-78): con la rejilla en su origen fijo de cada
// tamaño (GRID_ORIGIN de e2e/capture.spec.ts), el centro de la caja de cada barco queda a ≥ ¼ de celda de toda línea en x y
// en y, y ningún par de roles distintos comparte celda (zona = barco + placa + anillo; entre los 3 «otro jugador», sí). Los 2
// tamaños ven encuadres distintos (232 × 177 m en 1440×900 y 138 × 365 m en 390×844, a 1,0×), así que cada uno tiene su
// escenario: "legibility-165" y "legibility-165-390". Los puestos salen de un buscador sobre las cajas medidas de cada barco
// (los de la Goleta y los del Navío a la vez, porque comparten puesto), con centros a ≥ 0,36 de celda y las zonas infladas
// 8 px sin celdas compartidas, a ≥ 22 px entre cajas, fuera del HUD y de las islas y con el palo más alto a ≥ 12 px del borde
// (antes, el Navío británico de 1440×900 asomaba 4,5 px por arriba con el balanceo). El propio sigue en SHOWCASE_POINT, con la
// cámara centrada en él; los jugadores, a ≥ 125 m del puerto, fuera de la zona segura (pierden la protección de la salida). El
// pirata va sin IA, como en "legibility-i2": en 390×844 tiene a un jugador a 62 m, dentro de su radio de agresión, y lo que se
// mide (modelo, placa, anillo y marcador) sale de su clase.
// O-320: en 390×844, la placa del Navío sin familia en (−21, 289,5) caía sobre los botones Viento y Pólvora de la 1.4 (D141), y la
// de la Goleta, a 12 px. Moviendo solo a ese jugador no hay puesto que cumpla lo de arriba con la placa a ≥ 16 px del HUD: su Navío
// es alto, y más arriba comparte celdas con el propio o se junta con otro barco. Por eso pasa a la derecha, y el pirata, más bajo,
// al hueco sobre los botones, fuera del alcance del propio como antes. En 1440×900, la placa del Navío sin familia en (−58, 240,5)
// quedaba a 9,5 px de la barra de 604 px (D136), y a 5, oculta, con el nombre de invitado más ancho: sube 17 m
export const LEGIBILITY_165_HARBOR = { x: 0, z: 60 };
export const LEGIBILITY_165 = {
  pirate: { x: 60.5, z: 244 },
  merchant: { x: -40, z: 154.5 },
  posts: [
    { family: 'none', via: { x: -57, z: 187.5 }, post: { x: -57, z: 223.5 } },
    { family: 'gb', via: { x: 4.5, z: 158 }, post: { x: 36.5, z: 158 } },
    { family: 'es', via: { x: -77.5, z: 206 }, post: { x: -77.5, z: 242 } }
  ]
} as const;
export const LEGIBILITY_165_390 = {
  pirate: { x: 23.5, z: 290 },
  merchant: { x: 44.5, z: 107 },
  posts: [
    { family: 'none', via: { x: 44.5, z: 196 }, post: { x: 44.5, z: 232 } },
    { family: 'gb', via: { x: -57.5, z: 139.5 }, post: { x: -25.5, z: 139.5 } },
    { family: 'es', via: { x: -45.5, z: 198.5 }, post: { x: -45.5, z: 234.5 } }
  ]
} as const;

// Legibilidad del I2 (AC-115, ART-DIRECTION §18.2): los 4 NPC de la prueba de los evaluadores-agente (pirata, cañonera,
// Capitán y mercante), quietos alrededor del punto de captura con los 4 rumbos de AD-28 repartidos, y los puestos de los
// dos jugadores. Es solo para la captura (e2e/capture.spec.ts), así que van sin IA: la cañonera detecta a 80 m y el
// Capitán a 90 m, y tenerlos a esa distancia de los dos jugadores, también en su camino desde el puerto, los sacaría del
// encuadre de 390×844 a 1,0× (~138 m de ancho). Sin IA no entran en combate ni se mueven, y lo que se mide (modelo, placa
// y marcador del minimapa) sale de su clase. El pirata va igual, para que los puestos no dependan de su radio de agresión.
// Exige el I2 encendido: sin él no hay cañonera ni Capitán (AC-187). Es la imagen de 1440×900, con el Capitán a 225°.
// rejilla.py tiene que dar 0 celdas compartidas entre barcos distintos (BACKLOG :801): con la Cañonera a z 158 y el pirata
// a z 262, la placa de la Cañonera entraba en la fila 4 del Capitán (8-4 y 9-4); a z 150 y 266, cada barco queda en su
// bloque (el puesto propio se da por bueno a < 2 m). O-320: el pirata pasa de x 45 a 61, porque la barra de 604 px de la 1.4 (D136)
// ocultaba su placa; ahora queda a su derecha, a ≥ 16 px
export const LEGIBILITY_I2 = {
  self: SHOWCASE_POINT,
  other: { x: -30, z: 230 },
  ships: [
    { classId: 'pirate', x: 61, z: 266, headingDeg: 45 },
    { classId: GUNBOAT_CLASS, x: 40, z: 150, headingDeg: 135 },
    { classId: CAPTAIN_CLASS, x: 48, z: 212, headingDeg: 225 },
    { classId: 'merchant', x: -40, z: 160, headingDeg: 315 }
  ]
} as const;
// Variante de 390×844 de AC-115 (precisado por producto el 2026-11-02, O-69): el Capitán a 90°, el rumbo en que menos vela
// enseña de cara (6,3 %, medido por ux); la de 1440×900 lo deja a 225° (7,4 %). Rumbo = ship.heading, el de
// mesh.rotation.y en el cliente. El Capitán sigue en su puesto, (48, 212), y se mueven los demás (BACKLOG :1149): de
// costado mide 108,6 px CSS de eslora y, desde el puesto propio de LEGIBILITY_I2, la proa salía 3,5 px por la derecha.
// Desde (15, 275), el Capitán ocupa las columnas 4–6 de las filas 4–5 de la rejilla de 6 × 12, y cada barco tiene su
// bloque sin celdas compartidas, con ≥ 17 px de holgura (≥ 6,5 m). Los otros 3 rumbos son los de LEGIBILITY_I2
export const LEGIBILITY_I2_90 = {
  self: { x: 15, z: 275 },
  other: { x: -31, z: 300 },
  ships: [
    { classId: 'pirate', x: -31, z: 239, headingDeg: 45 },
    { classId: GUNBOAT_CLASS, x: -8, z: 147, headingDeg: 135 },
    { classId: CAPTAIN_CLASS, x: 48, z: 212, headingDeg: 90 },
    { classId: 'merchant', x: 61, z: 270, headingDeg: 315 }
  ]
} as const;

// Marca de peligro (AC-189, D77): una cañonera y un pirata quietos y sin IA, a tiro del cañón N1 desde el borde de la zona
// segura y en torno al cebo del Capitán, fuera de la exclusión del puerto. Cada jugador entra con el oro justo de los
// Cañones N2: con la Balandra N1, la cañonera sale marcada y el pirata no; al comprarlos en el puerto, la marca se apaga.
// Sin IA, para que el e2e no dependa de cuándo entran en combate. Exige el I2 encendido: sin él no hay cañonera (AC-187)
export const DANGER = {
  gunboat: { x: -30, z: 145 },
  pirate: { x: 30, z: 145 }
} as const;

// Reparar y atacar cruzados (AC-128, e2e/input-toggle.spec.ts): el abanico de "targets" y el jugador entra con el casco
// al 10 %. Sin nadie que dispare, reparar cura 32 de vida/s (GDD §8): con 80 de vida quedan ~20 s de reparación antes
// de pasar del 90 % que pide el criterio
export const REPAIR_START_HULL = 0.1;

// Capitán pirata (AC-111, e2e/captain.spec.ts). "captain": ya hay 9 piratas hundidos y un cebo (pirata quieto, sin IA y con
// 1 de vida) a tiro desde el borde de la zona segura; al hundirlo aparece el capitán con las reglas del GDD, en el punto
// exterior (440 m) de un sector, fuera del radio de interés de quien esté junto al puerto. "captain-down": un capitán ya en
// el mar, quieto, con 1 de vida y que nunca acierta, también a tiro desde el borde de la zona
export const CAPTAIN_BAIT_POINT = { x: 0, z: 150 };
export const CAPTAIN_DOWN_POINT = { x: 0, z: -160 };

// Experiencia (1.1; AC-151 y AC-153, e2e/xp-hud.spec.ts). Cada jugador entra con la XP del escenario, salvo que traiga la
// suya de la fila, que gana, como con el oro. "xp": a 10 XP del nivel 9 (Contramaestre: el aviso más largo, «¡Nivel 9!
// Ahora eres Contramaestre», ART-DIRECTION §12.9) y un cebo (pirata quieto, sin IA y con 1 de vida, que da 30 XP) a tiro
// desde el borde de la zona segura. "xp-13": nivel 13 (Teniente). "xp-12": nivel 12 (Contramaestre) con el oro del
// Bergantín, para el caso más largo del panel del objetivo, «Bergantín · Nivel 12 · Contramaestre». Las de la pantalla de
// niveles (AC-190, e2e/levels.spec.ts): "xp-5", nivel 5, con la línea más larga de lo que falta, «Te faltan 1900 XP para
// Contramaestre (nivel 9)»; "xp-7", la de la lámina de escritorio de D78; "xp-9", nivel 9, y "xp-20", el máximo
export const XP_BAIT_POINT = { x: 0, z: 150 };
const XP_SCENARIOS = {
  xp: { xp: LEVEL_XP[8] - 10 },
  'xp-5': { xp: LEVEL_XP[4] },
  'xp-7': { xp: 1240 },
  'xp-9': { xp: LEVEL_XP[8] },
  'xp-13': { xp: LEVEL_XP[12] },
  'xp-12': { xp: LEVEL_XP[11], gold: SHIP_CLASSES.brig.price },
  'xp-20': { xp: LEVEL_XP[19] }
} as const;
const isXpScenario = (name: string): name is keyof typeof XP_SCENARIOS => name in XP_SCENARIOS;

// Vuelta de la vista libre (AC-119, E13): un pirata quieto con puntería entera a 40 m de la zona segura (y fuera de la
// exclusión del puerto) y el jugador entra con el casco al 30 %. Al atacarlo (atacar quita la protección) llegan 3
// andanadas de 88 cada ~4,6 s: la 1.ª enseguida, la 2.ª daña sin hundir y la 3.ª hunde. El e2e entra en vista libre antes
// de la 2.ª (daño) y de la 3.ª (muerte), y luego antes de reaparecer
export const VIEW_RETURN = { pirate: { x: 0, z: 150 }, hull: 0.3 } as const;

// Indicador de atacante (AC-124, E13): un pirata anclado al sur (no se mueve ni en combate: en combate, holdPosition no
// basta y orbitaría a 45 m, dentro del marco útil), fuera de la exclusión del puerto, y un puesto 52 m al norte de él,
// fuera de la zona segura y a tiro de los dos. Al atacarlo, sus andanadas llegan desde abajo; con el zoom más cerca (0,7×)
// queda fuera del marco útil de 1440×900 (y = 827 > 792). Con puntería baja el jugador aguanta más de 30 s.
// `volley-miss` (AC-119, una andanada contra ti devuelve la cámara aunque falle): el mismo pirata, con puntería 0
export const EDGE_ATTACK = { pirate: { x: 0, z: 215 }, standoff: 52, accuracy: 0.25 } as const;

// Galeón del tesoro (1.6, AC-307; e2e/galleon.spec.ts): anclado en el sitio del pirata de edge-attack, así que a 1,0× se ve entero
// desde `post` (a 52 m, a tiro de los dos) y a 0,7× queda bajo el borde. Responde a quien lo ataca, con puntería baja, y no se
// hunde. Exige el Galeón encendido (sin SEA_BATTLE_GALLEON=0), como los del Capitán el I2
export const GALLEON_SCENE = { galleon: EDGE_ATTACK.pirate, post: { x: 0, z: EDGE_ATTACK.pirate.z - EDGE_ATTACK.standoff }, accuracy: 0.25, hp: 100_000 } as const;
// `galleon-escape` (AC-307 c sin marca, y g): le quedan 4 de los 8 tramos de su vuelta (157 s) y escapa a 45 m de `post`. El
// jugador entra con la Fragata con todo a N3, así que el Galeón no lleva la marca de peligro
const GALLEON_END = GALLEON_ROUTE[0];
export const GALLEON_ESCAPE = { end: GALLEON_END, post: { x: GALLEON_END.x * 0.82, z: GALLEON_END.z * 0.82 }, legs: 4 } as const;

// Zona segura bajo fuego (E20, H-2005; e2e/under-fire.spec.ts): un mercante quieto, sin IA y que no se hunde, al norte del
// puerto y dentro de la zona segura, a tiro del cañón inicial (60 m) desde un puesto dentro de la zona y desde otro fuera.
// Dentro, disparar es lo único que pone bajo fuego a quien está en paz (GDD §11): así se llega a los 3 estados del aviso
export const UNDER_FIRE = { merchant: { x: 0, z: 100 }, inside: { x: 0, z: 70 }, outside: { x: 0, z: 135 }, hp: 100_000 } as const;

// Combate del I2 (AC-90, bloque B-I2 de QA; producto, BACKLOG :1943; E-2): el Capitán y una cañonera con su IA de combate,
// anclados en su puesto (anchored: disparan desde allí, sin acercarse ni orbitar) y con puntería baja, y 5 mercantes quietos
// y sin IA en corro alrededor del puesto del jugador, que reaparecen en su sitio (como en endurance), de blanco para sus
// andanadas. El jugador entra con el oro de los cañones N2 + N3, los compra en el puerto y navega hasta `self`; allí queda a
// tiro de los dos (alcance 65 m) y a 28 m de los mercantes (N3: 80 m). En el marco útil de 1440×900 salen los dos del I2,
// a 1,0× y a 1,5× (la del arnés), e I5 entera a 1,5×, con su modelo de la 1.1 (T2 asoma arriba, bajo el HUD). Todo fuera de
// la zona segura y de la exclusión del puerto, y navegable con el mapa del juego (GAME_MAP; server/__tests__/scenarios.test.ts).
// Puntería 0,08: el Capitán (6 cañones de 28, recarga 4 s) quita 3,36 de vida/s y la cañonera (6 de 20, recarga 5 s), 1,92;
// juntos, 317/min de media a una Balandra de 800, que aguanta 60 s atacando sin reparar (483 de media; sd ≈ 85) y reparando
// bajo fuego gana 12/s (1,5 %/s)
export const COMBAT_I2 = {
  self: { x: -60, z: 280 },
  captain: { x: -110, z: 255 },
  gunboat: { x: -15, z: 245 },
  merchants: 5,
  merchantRadius: 28,
  accuracy: 0.08
} as const;

// La tienda de la 1.3 (D103; AC-216 y AC-217), el caso de su lámina: nivel 4, 2 000 de oro y la familia británica; navega el
// Bergantín sin mejorar, y tiene la Balandra (Cañones 3, Casco 1, Velas 2) y la Fragata (Cañones 2, Casco 3, Velas 1)
export const SHOP_13 = {
  xp: LEVEL_XP[3],
  progress: {
    gold: 2000,
    ships: { sloop: { cannons: 3, hull: 1, sails: 2 }, brig: { cannons: 1, hull: 1, sails: 1 }, frigate: { cannons: 2, hull: 3, sails: 1 } },
    activeShip: 'brig',
    families: ['gb'],
    family: 'gb'
  }
} as const;
// La pestaña Familia de la 1.3 (D101; AC-225), el caso de su lámina: navega la Fragata, sin familia y con 5 500 de oro; tiene
// también la Balandra, las 2 a nivel 1 (AC-214: los precios de cada barco en su vista)
export const FAMILY_13 = {
  progress: {
    gold: 5500,
    ships: { sloop: { cannons: 1, hull: 1, sails: 1 }, frigate: { cannons: 1, hull: 1, sails: 1 } },
    activeShip: 'frigate',
    families: [],
    family: 'none'
  }
} as const;

// La medida de AC-227 (c): la entrada con el barco propio con familia y el GLB más pesado de las 10 combinaciones, el Navío
// español (117 196 B); nivel 9, el del Navío (SHIP_MIN_LEVEL)
export const NAVIO_13 = {
  xp: LEVEL_XP[8], // nivel 9 (LEVEL_XP[n] es el umbral del nivel n + 1)
  progress: { gold: 0, ships: { line: { cannons: 1, hull: 1, sails: 1 } }, activeShip: 'line', families: ['es'], family: 'es' }
} as const;

// Pertrechos (1.4; E21, e2e/pertrechos.spec.ts y las capturas de las láminas C a F): la Fragata con todo a N3 (el ejemplo de
// AC-262: precisión 80 %, alcance 80 m, daño 48 y 12 m/s) y 250 de oro, y un mercante quieto, sin IA y que no se hunde en el
// puesto de 90 m de TARGET_FAN, a 90 m de `post` (fuera de la zona segura): fuera del alcance de la rasa (80 m) y dentro del de
// la Bala ligera (95 m; AC-279). "pertrechos" lleva las cargas de la lámina C (AC-276: 13 de calibrada); "pertrechos-out", el
// Viento y la Bala ligera a 0 y 1 sola andanada de calibrada (AC-271 y AC-273 c); "pertrechos-starter", los de bienvenida
// (STARTER_STOCK), los que dice el texto de la bienvenida de la lámina F (D143; O-228)
export const PERTRECHOS = {
  post: { x: TARGET_FAN[0].x - TARGET_FAN[0].d, z: TARGET_FAN[0].z }, // TARGETS_POINT: (0, 150)
  merchant: { x: TARGET_FAN[1].x, z: TARGET_FAN[1].z }, // (−90, 150)
  hp: 100_000,
  progress: { gold: 250, ships: { frigate: { cannons: 3, hull: 3, sails: 3 } }, activeShip: 'frigate', families: [], family: 'none' },
  stock: { wind: 3, powder: 2, calibrated: 13, light: 20 }, // la Pólvora queda en ×1 tras usarla, como en la lámina C
  stockOut: { wind: 0, powder: 1, calibrated: 1, light: 0 },
  stockStarter: STARTER_STOCK
} as const;

export const SCENARIOS = ['showcase', 'shipyard', 'shop-13', 'family-13', 'navio-13', 'targets', 'targets-toggle', 'endurance', 'repair', 'legibility', 'legibility-165', 'legibility-165-390', 'captain', 'captain-down', 'legibility-i2', 'legibility-i2-90', 'danger', 'xp', 'xp-5', 'xp-7', 'xp-9', 'xp-13', 'xp-12', 'xp-20', 'view-return', 'edge-attack', 'volley-miss', 'combat-i2', 'under-fire', 'pertrechos', 'pertrechos-out', 'pertrechos-starter', 'galleon', 'galleon-escape'] as const;
export type ScenarioName = (typeof SCENARIOS)[number];
// Escenarios con NPC del I2: con el I2 apagado no existen (AC-187), así que no arrancan con SEA_BATTLE_I2=0
export const I2_SCENARIOS: readonly ScenarioName[] = ['captain', 'captain-down', 'legibility-i2', 'legibility-i2-90', 'danger', 'combat-i2'];

// Y con el Galeón del tesoro (AC-306): no arrancan con SEA_BATTLE_GALLEON=0
export const GALLEON_SCENARIOS: readonly ScenarioName[] = ['galleon', 'galleon-escape'];

export function parseScenario(value: string | undefined): ScenarioName | null {
  return (SCENARIOS as readonly string[]).includes(value ?? '') ? (value as ScenarioName) : null;
}

// Los barcos que puso el escenario (los que no estaban en `before`) y que quedan en un sitio no navegable del mapa del
// mundo con el margen de su casco (navClearance). Los restos no son barcos y no cuentan
export function strandedShips(world: World, before: ReadonlySet<string>): Ship[] {
  const nav = navigatorOf(world);
  return [...world.ships.values()].filter((s) => !before.has(s.id) && !nav.navigable(s.pos, navClearance(s.classId)));
}

// Aplica el escenario. Con requireNavigable (el mapa 1.1, server/bootstrap.ts), el servidor no arranca si alguno de sus
// barcos queda en un sitio no navegable: los escenarios se colocaron para el mapa 1.0, y una escena de QA con un barco
// dentro de una isla daría capturas engañosas sin que nadie lo notara. Sin la opción (el mapa 1.0), lo de siempre
export function applyScenario(world: World, name: ScenarioName, options: { requireNavigable?: boolean } = {}): void {
  const before = new Set(world.ships.keys());
  placeScenario(world, name);
  if (!options.requireNavigable) return;
  const stranded = strandedShips(world, before);
  if (stranded.length > 0) {
    const where = stranded.map((s) => `${s.id} (${s.classId}) en (${s.pos.x.toFixed(2)}, ${s.pos.z.toFixed(2)})`).join(', ');
    throw new Error(`El escenario «${name}» deja barcos en sitios no navegables del mapa: ${where}`);
  }
}

function placeScenario(world: World, name: ScenarioName): void {
  if (isXpScenario(name)) {
    const s: { xp: number; gold?: number } = XP_SCENARIOS[name];
    world.startingXp = s.xp;
    if (s.gold !== undefined) world.startingGold = s.gold;
    if (name !== 'xp') return;
    const bait = spawnPirate(world, 2);
    bait.pos = { ...XP_BAIT_POINT };
    bait.heading = 0;
    bait.ai = null;
    bait.holdPosition = true;
    bait.destination = null;
    bait.path = [];
    bait.hp = 1;
    bait.respawnPos = { ...bait.pos };
    return;
  }
  if (name === 'view-return') {
    world.startingHull = VIEW_RETURN.hull;
    const pirate = spawnPirate(world, 3);
    pirate.pos = { ...VIEW_RETURN.pirate };
    pirate.heading = Math.PI; // la proa hacia el puerto
    pirate.ai!.origin = { ...pirate.pos };
    pirate.holdPosition = true; // DT-04
    pirate.destination = null;
    pirate.path = [];
    pirate.accuracyOverride = 1;
    return;
  }
  if (name === 'galleon') {
    const galleon = spawnGalleon(world, GALLEON_SCENE.galleon)!;
    galleon.heading = Math.PI / 2; // de costado al puesto del jugador
    galleon.anchored = true;
    galleon.accuracyOverride = GALLEON_SCENE.accuracy;
    galleon.hp = galleon.maxHp = GALLEON_SCENE.hp;
    return;
  }
  if (name === 'galleon-escape') {
    const base = { cannons: 1, hull: 1, sails: 1 } as const;
    world.startingProgress = { ships: { sloop: { ...base }, frigate: { cannons: 3, hull: 3, sails: 3 } }, activeShip: 'frigate', families: [], family: 'none' };
    const galleon = spawnGalleon(world, GALLEON_ESCAPE.end)!;
    const at = GALLEON_ROUTE.length - GALLEON_ESCAPE.legs;
    galleon.pos = { ...galleon.ai!.route[at] };
    galleon.ai!.routeIndex = at + 1;
    return;
  }
  if (name === 'edge-attack' || name === 'volley-miss') {
    const pirate = spawnPirate(world, 3);
    pirate.pos = { ...EDGE_ATTACK.pirate };
    pirate.heading = Math.PI / 2; // de costado al puesto del jugador
    pirate.ai!.origin = { ...pirate.pos };
    pirate.holdPosition = true; // DT-04
    pirate.anchored = true;
    pirate.destination = null;
    pirate.path = [];
    pirate.accuracyOverride = name === 'volley-miss' ? 0 : EDGE_ATTACK.accuracy;
    return;
  }
  if (name === 'under-fire') {
    const m = spawnMerchant(world);
    m.pos = { ...UNDER_FIRE.merchant };
    m.heading = Math.PI / 2;
    m.ai = null;
    m.destination = null;
    m.path = [];
    m.hp = m.maxHp = UNDER_FIRE.hp;
    m.respawnPos = { ...m.pos };
    return;
  }
  if (name === 'pertrechos' || name === 'pertrechos-out' || name === 'pertrechos-starter') {
    const p = PERTRECHOS.progress;
    const stock = name === 'pertrechos' ? PERTRECHOS.stock : name === 'pertrechos-out' ? PERTRECHOS.stockOut : PERTRECHOS.stockStarter;
    world.startingProgress = { gold: p.gold, ships: JSON.parse(JSON.stringify(p.ships)), activeShip: p.activeShip, families: [], family: p.family, stock: { ...stock } };
    const m = spawnMerchant(world);
    m.pos = { ...PERTRECHOS.merchant };
    m.heading = 0;
    m.ai = null;
    m.destination = null;
    m.path = [];
    m.hp = m.maxHp = PERTRECHOS.hp;
    m.respawnPos = { ...m.pos };
    return;
  }
  if (name === 'shop-13' || name === 'family-13' || name === 'navio-13') {
    const s = name === 'shop-13' ? SHOP_13 : name === 'family-13' ? FAMILY_13 : NAVIO_13;
    const p = s.progress;
    world.startingProgress = { gold: p.gold, ships: JSON.parse(JSON.stringify(p.ships)), activeShip: p.activeShip, families: [...p.families], family: p.family };
    if ('xp' in s) world.startingXp = s.xp;
    return;
  }
  if (name === 'shipyard') {
    // AC-70: cada jugador entra con el oro justo para comprar el Bergantín en el puerto
    world.startingGold = SHIP_CLASSES.brig.price;
    return;
  }
  if (name === 'endurance') {
    // Cañones N2 y N3 de la Balandra, con la que se entra sin familia (1.3: precio por barco). El Bergantín, la Fragata y las 2
    // familias son para los barcos con familia (ENDURANCE_VISITORS); el jugador del soak no los usa
    const base = { cannons: 1, hull: 1, sails: 1 };
    world.startingProgress = { gold: SLOOP_CANNONS_2_3, ships: { sloop: { ...base }, brig: { ...base }, frigate: { ...base } }, activeShip: 'sloop', families: ['gb', 'es'], family: 'none', stock: { ...ENDURANCE_STOCK } };
    for (let i = 0; i < ENDURANCE_MERCHANTS; i++) {
      const a = (2 * Math.PI * i) / ENDURANCE_MERCHANTS;
      const m = spawnMerchant(world);
      m.pos = { x: ENDURANCE_POINT.x + Math.cos(a) * ENDURANCE_MERCHANT_RADIUS, z: ENDURANCE_POINT.z + Math.sin(a) * ENDURANCE_MERCHANT_RADIUS };
      m.heading = a + Math.PI / 2;
      m.destination = null;
      m.path = [];
      m.ai = null;
      m.respawnPos = { ...m.pos };
    }
    const pirate = spawnPirate(world, 0);
    pirate.pos = { x: ENDURANCE_POINT.x, z: ENDURANCE_POINT.z - ENDURANCE_PIRATE_OFFSET };
    pirate.heading = 0;
    pirate.ai!.origin = { ...pirate.pos };
    pirate.holdPosition = true;
    pirate.destination = null;
    pirate.path = [];
    pirate.accuracyOverride = ENDURANCE_PIRATE_ACCURACY;
    return;
  }
  if (name === 'combat-i2') {
    world.startingGold = SLOOP_CANNONS_2_3; // Cañones N2 y N3 de la Balandra, con la que se entra (1.3: precio por barco)
    const { self } = COMBAT_I2;
    for (let i = 0; i < COMBAT_I2.merchants; i++) {
      const a = (2 * Math.PI * i) / COMBAT_I2.merchants;
      const m = spawnMerchant(world);
      m.pos = { x: self.x + Math.cos(a) * COMBAT_I2.merchantRadius, z: self.z + Math.sin(a) * COMBAT_I2.merchantRadius };
      m.heading = a + Math.PI / 2;
      m.destination = null;
      m.path = [];
      m.ai = null;
      m.respawnPos = { ...m.pos };
    }
    for (const [ship, at] of [[spawnCaptain(world, COMBAT_I2.captain)!, COMBAT_I2.captain], [spawnGunboat(world, 0)!, COMBAT_I2.gunboat]] as const) {
      ship.pos = { ...at };
      ship.heading = headingTo(at, self) + Math.PI / 2; // de costado al puesto del jugador
      ship.ai!.origin = { ...at };
      ship.holdPosition = true; // DT-04
      ship.anchored = true; // en combate dispara desde su puesto (AC-124)
      ship.destination = null;
      ship.path = [];
      ship.accuracyOverride = COMBAT_I2.accuracy;
    }
    return;
  }
  if (name === 'legibility' || name === 'legibility-165' || name === 'legibility-165-390') {
    // legibility-165 y legibility-165-390 (AC-165 relación, ART-DIRECTION §18.2 y §21, con las familias de AC-194 b): los mismos
    // 2 NPC con los mismos rumbos, en sus puestos de D107 (LEGIBILITY_165 y LEGIBILITY_165_390), el pirata sin IA, y el progreso
    // de salida trae la Goleta, el Navío y las 2 familias, que el otro jugador elige en el puerto (e2e/capture.spec.ts). El
    // jugador propio sigue con la Balandra sin familia, el oro de salida y 0 de XP, como en AC-72
    const variant = name === 'legibility-165' ? LEGIBILITY_165 : name === 'legibility-165-390' ? LEGIBILITY_165_390 : null;
    if (variant) {
      const base = { cannons: 1, hull: 1, sails: 1 };
      world.startingProgress = { gold: STARTING_GOLD, ships: { sloop: { ...base }, schooner: { ...base }, line: { ...base } }, activeShip: 'sloop', families: ['gb', 'es'], family: 'none' };
    }
    const pirate = spawnPirate(world, 3);
    pirate.pos = { ...(variant?.pirate ?? LEGIBILITY.pirate) };
    pirate.heading = -Math.PI / 2;
    pirate.ai!.origin = { ...pirate.pos };
    if (variant) pirate.ai = null;
    pirate.holdPosition = true;
    pirate.destination = null;
    pirate.path = [];
    const merchant = spawnMerchant(world);
    merchant.pos = { ...(variant?.merchant ?? LEGIBILITY.merchant) };
    merchant.heading = Math.PI / 2;
    merchant.destination = null;
    merchant.path = [];
    merchant.ai = null;
    return;
  }
  if (name === 'legibility-i2' || name === 'legibility-i2-90') {
    for (const p of (name === 'legibility-i2-90' ? LEGIBILITY_I2_90 : LEGIBILITY_I2).ships) {
      const headingDeg: number = p.headingDeg;
      const at = { x: p.x, z: p.z };
      const ship: Ship =
        p.classId === CAPTAIN_CLASS ? spawnCaptain(world, at)! : p.classId === GUNBOAT_CLASS ? spawnGunboat(world, 0)! : p.classId === 'merchant' ? spawnMerchant(world) : spawnPirate(world, 0);
      ship.pos = at;
      ship.heading = (headingDeg * Math.PI) / 180;
      ship.ai = null;
      if (ship.kind === 'pirate') ship.holdPosition = true; // DT-04: los hostiles de los escenarios no patrullan
      ship.destination = null;
      ship.path = [];
    }
    return;
  }
  if (name === 'danger') {
    world.startingGold = upgradePrice(STARTING_SHIP, 'cannons', 2); // Cañones N2 de la Balandra, con la que se entra
    for (const [ship, at] of [[spawnGunboat(world, 2)!, DANGER.gunboat], [spawnPirate(world, 3), DANGER.pirate]] as const) {
      ship.pos = { ...at };
      ship.heading = Math.PI; // la proa hacia el puerto
      ship.ai = null;
      ship.holdPosition = true; // DT-04
      ship.destination = null;
      ship.path = [];
    }
    return;
  }
  if (name === 'captain') {
    world.killsSinceBoss = CAPTAIN_KILLS_TO_SPAWN - 1;
    const bait = spawnPirate(world, 2);
    bait.pos = { ...CAPTAIN_BAIT_POINT };
    bait.heading = 0;
    bait.ai = null;
    bait.holdPosition = true;
    bait.destination = null;
    bait.path = [];
    bait.hp = 1;
    bait.respawnPos = { ...bait.pos };
    return;
  }
  if (name === 'captain-down') {
    const captain = spawnCaptain(world, CAPTAIN_DOWN_POINT)!;
    captain.heading = 0;
    captain.holdPosition = true;
    captain.accuracyOverride = 0;
    captain.hp = 1;
    return;
  }
  if (name === 'targets' || name === 'targets-toggle' || name === 'repair') {
    if (name === 'repair') world.startingHull = REPAIR_START_HULL;
    for (const p of TARGET_FAN) {
      const m = spawnMerchant(world);
      m.pos = { x: p.x, z: p.z };
      m.heading = 0;
      m.destination = null;
      m.path = [];
      m.ai = null;
      if (name !== 'targets') m.hp = m.maxHp = TOUGH_FAN_HP;
    }
    return;
  }
  // Pirata quieto a 45 m del punto de captura: entra en combate cuando el jugador pierde la protección
  const pirate = spawnPirate(world, 3);
  pirate.pos = { x: 45, z: 205 };
  pirate.heading = -Math.PI / 2;
  pirate.ai!.origin = { ...pirate.pos };
  pirate.holdPosition = true;
  pirate.destination = null;
  pirate.path = [];

  // Mercante quieto a 40 m al oeste (sin IA: no huye ni sigue su ruta)
  const merchant = spawnMerchant(world);
  merchant.pos = { x: -40, z: 195 };
  merchant.heading = Math.PI / 2;
  merchant.destination = null;
  merchant.path = [];
  merchant.ai = null;

  // Pirata junto a la isla I5 (20, 360; r 30) para capturar el anillo de selección sobre la costa (AC-74)
  const coastal = spawnPirate(world, 2);
  coastal.pos = { x: 20, z: 318 };
  coastal.heading = Math.PI;
  coastal.ai!.origin = { ...coastal.pos };
  coastal.holdPosition = true;
  coastal.destination = null;
  coastal.path = [];

  // Restos flotantes cerca del punto de captura (VFX §14)
  world.wrecks.push({ id: `wreck-${world.nextId++}`, pos: { x: 12, z: 182 }, gold: 30, expiresAt: world.time + WRECK_LIFETIME * 100 });

  const blind = spawnPirate(world, 2);
  blind.pos = { ...BLIND_GUNNER_POINT };
  blind.heading = 0;
  blind.ai!.origin = { ...blind.pos };
  blind.holdPosition = true;
  blind.destination = null;
  blind.path = [];
  blind.accuracyOverride = 0;

  // Emboscada: piratas quietos en corro alrededor de AMBUSH_POINT; atacan a quien llegue sin protección
  for (let i = 0; i < AMBUSH_PIRATES; i++) {
    const a = (2 * Math.PI * i) / AMBUSH_PIRATES;
    const p = spawnPirate(world, 0);
    p.pos = { x: AMBUSH_POINT.x + Math.cos(a) * AMBUSH_RADIUS, z: AMBUSH_POINT.z + Math.sin(a) * AMBUSH_RADIUS };
    p.heading = a + Math.PI / 2;
    p.ai!.origin = { ...p.pos };
    p.holdPosition = true;
    p.destination = null;
    p.path = [];
  }
}
