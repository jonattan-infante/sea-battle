// AC-287 (a): T_fuera, el tiempo fuera de combate por NPC hundido del bot de AC-60 (economy-bot.ts, `outside`, tramos con la
// pausa de UNDER_FIRE_WINDOW; producto, 2026-11-29, «cómo se cuenta T_fuera»). Es la menor de 4 medianas de las semillas 1–5
// (mapa 1.1 con el I2): la Balandra (17,934 s), el Bergantín (11,464 s) y la Fragata (12,855 s) de la corrida de AC-60, y la
// Fragata desde N3 hasta el Navío (9,598 s) de la de AC-164; truncada a 2 decimales. Con pausas de 8 y 20 s, la menor también
// es 9,598 s. La usa ac287-sink.test.ts como denominador, y las 2 corridas asertan que ninguna de sus medianas baja de ella
export const T_FUERA = 9.59;
export const T_FUERA_COMMIT = 'medida sobre 4c2213b (el código de juego de ea19143) con el contador del commit que la añade';
