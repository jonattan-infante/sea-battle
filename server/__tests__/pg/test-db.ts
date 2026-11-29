// Un schema propio por archivo de test sobre el Postgres de global-setup.ts: los workers de Jest corren en paralelo sin
// pisarse. La URL lleva el search_path en `options`, así el código de producción no sabe nada de tests
import { Pool } from 'pg';
import { migrate } from '../../db/migrate';

// O-195 (QA-86): el plazo por consulta del migrate de preparación. El pool de producción tiene 3 s (DB_TIMEOUT_MS, el
// de AC-131), pensados para que el jugador vea el aviso en vez de esperar; en la CI, el CREATE TABLE de migrate() llegó
// a pasar de 3 s y tumbó una suite entera en su beforeAll (run 46232371704). Preparar la BD no es lo que se prueba: aquí
// se espera lo que haga falta, hasta este tope
export const TEST_MIGRATE_TIMEOUT_MS = 30_000;

// migrate() con un pool propio, de una conexión y con TEST_MIGRATE_TIMEOUT_MS, que se cierra al terminar
export async function migrateForTests(url: string): Promise<number[]> {
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: TEST_MIGRATE_TIMEOUT_MS, query_timeout: TEST_MIGRATE_TIMEOUT_MS });
  try {
    return await migrate(pool);
  } finally {
    await pool.end();
  }
}

export interface TestDb {
  url: string; // DATABASE_URL con el search_path del schema
  admin: Pool; // conexión al mismo schema para preparar y leer filas desde el test
  migrate: () => Promise<number[]>; // migrateForTests sobre este schema (O-195)
  drop: () => Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error(process.env.TEST_DATABASE_URL_ERROR ?? 'Falta TEST_DATABASE_URL');
  const schema = `t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const root = new Pool({ connectionString: base, max: 1 });
  await root.query(`CREATE SCHEMA ${schema}`);
  await root.end();
  const url = `${base}${base.includes('?') ? '&' : '?'}options=${encodeURIComponent(`-c search_path=${schema}`)}`;
  const admin = new Pool({ connectionString: url, max: 2 });
  return {
    url,
    admin,
    migrate: () => migrateForTests(url),
    drop: async () => {
      await admin.end();
      const cleanup = new Pool({ connectionString: base, max: 1 });
      await cleanup.query(`DROP SCHEMA ${schema} CASCADE`);
      await cleanup.end();
    }
  };
}
