// #151 (producto, 2026-12-06; BACKLOG, «El #151 con la reserva de H1 (74a2fc8)…», punto 4): los bots de AC-142 entran con la
// munición especial en su tope, 100 de calibrada y 100 de ligera (AMMO_STOCK_MAX). Es el perfil de un jugador de la 1.4 que
// ya compró munición, el peor caso de AC-281 (a) y (d): con las 40 andanadas de bienvenida, la 2.ª mitad se quedaba sin
// especiales, porque reponerlas cuesta 300 de oro que en 5 min no entran. Los poderes (la bienvenida, 1 de cada), el oro y los
// barcos son los de un jugador nuevo, así que los poderes siguen dependiendo del oro y sus rechazos «sin cargas» siguen
// llegando. run.ts escribe la fila de cada testUser en el Postgres temporal antes de que entren los bots: una v: 4, que la 1.4
// acepta (AC-282). El servidor no cambia
import { Client } from 'pg';
import { AMMO_STOCK_MAX, NO_FAMILY, STARTER_STOCK, STARTING_GOLD, STARTING_SHIP } from '../../src/game/constants';
import { BASE_LEVELS } from '../../src/game/stats';
import { ProgressRowV4, serializeProgress } from '../../server/progress';

export const STRESS_START_STOCK = Object.freeze({ ...STARTER_STOCK, calibrated: AMMO_STOCK_MAX, light: AMMO_STOCK_MAX });

// La fila, con la misma serialización con la que el servidor escribe (siempre v: 4)
export function stressStartRow(): ProgressRowV4 {
  return serializeProgress({
    gold: STARTING_GOLD,
    xp: 0,
    ships: { [STARTING_SHIP]: { ...BASE_LEVELS } },
    activeShip: STARTING_SHIP,
    families: [],
    family: NO_FAMILY,
    stock: { ...STRESS_START_STOCK }
  });
}

// Escribe esa fila para cada usuario (la tabla la crea la migración del servidor al arrancar). En un Postgres recién creado no
// hay filas: un usuario repetido es un error del arnés, y el INSERT falla
export async function seedStressRows(url: string, userIds: readonly string[]): Promise<void> {
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const state = stressStartRow();
    for (const id of userIds) await db.query('INSERT INTO player_progress (user_id, state) VALUES ($1, $2)', [id, state]);
  } finally {
    await db.end();
  }
}
