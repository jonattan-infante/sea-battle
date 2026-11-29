// O-195 (QA-86): el beforeAll de un test de persistencia migraba con el pool de producción (createPool), cuyo plazo por
// consulta es de 3 s (DB_TIMEOUT_MS, el de AC-131 para el jugador). En la CI, el CREATE TABLE de migrate() pasó de 3 s y
// la suite entera cayó con «Query read timeout» (run 46232371704, persistence-v4-bridge). El beforeAll migra ahora con
// su propio plazo (migrateForTests, TEST_MIGRATE_TIMEOUT_MS); el pool de producción no cambia.
//
// Aquí se provoca la latencia: otra sesión crea schema_migrations en una transacción sin cerrar, así que el CREATE TABLE
// IF NOT EXISTS de migrate() espera hasta que la deshace, BLOCK_MS después. Cada caso va en una BD propia: el candado de
// migrate() (pg_advisory_lock) es por base de datos, y en la compartida frenaría a las demás suites
import fs from 'fs';
import path from 'path';
import { Pool, PoolClient } from 'pg';
import { migrate, MIGRATIONS } from '../db/migrate';
import { createPool, DB_TIMEOUT_MS } from '../db/pool';
import { migrateForTests, TEST_MIGRATE_TIMEOUT_MS } from './pg/test-db';

jest.setTimeout(30_000);

const BLOCK_MS = DB_TIMEOUT_MS + 1000;

async function ownDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error(process.env.TEST_DATABASE_URL_ERROR ?? 'Falta TEST_DATABASE_URL');
  const name = `o195_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = async (sql: string) => {
    const root = new Pool({ connectionString: base, max: 1 });
    try {
      await root.query(sql);
    } finally {
      await root.end();
    }
  };
  await admin(`CREATE DATABASE ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  return { url: url.toString(), drop: () => admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`) };
}

// Otra sesión crea schema_migrations sin confirmar y la deshace a los BLOCK_MS: hasta entonces, el CREATE TABLE IF NOT
// EXISTS de migrate() espera
async function blockCreateTable(url: string): Promise<{ released: Promise<void>; pool: Pool }> {
  const pool = new Pool({ connectionString: url, max: 1 });
  const client: PoolClient = await pool.connect();
  await client.query('BEGIN');
  await client.query('CREATE TABLE schema_migrations (version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const released = new Promise<void>((resolve) => setTimeout(resolve, BLOCK_MS)).then(async () => {
    await client.query('ROLLBACK');
    client.release();
  });
  return { released, pool };
}

describe('O-195: el migrate de los beforeAll tiene su propio plazo', () => {
  test('la causa: con el pool de producción (3 s por consulta), un CREATE TABLE que tarda más tumba migrate()', async () => {
    const db = await ownDatabase();
    const prod = createPool(db.url);
    const blocker = await blockCreateTable(db.url);
    try {
      const t0 = Date.now();
      await expect(migrate(prod)).rejects.toThrow('Query read timeout');
      expect(Date.now() - t0).toBeGreaterThanOrEqual(DB_TIMEOUT_MS);
    } finally {
      await blocker.released;
      await blocker.pool.end();
      await prod.end();
      await db.drop();
    }
  });

  test('el arreglo: migrateForTests espera al CREATE TABLE lento y migra', async () => {
    const db = await ownDatabase();
    const blocker = await blockCreateTable(db.url);
    try {
      const t0 = Date.now();
      expect(await migrateForTests(db.url)).toEqual(MIGRATIONS.map((m) => m.version));
      expect(Date.now() - t0).toBeGreaterThanOrEqual(BLOCK_MS - 100); // esperó a la otra sesión, no la saltó
    } finally {
      await blocker.released;
      await blocker.pool.end();
      await db.drop();
    }
  });

  test('el plazo de los tests es holgado y el de producción no cambia', () => {
    expect(DB_TIMEOUT_MS).toBe(3000);
    expect(TEST_MIGRATE_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * DB_TIMEOUT_MS);
  });

  // Solo migrate.test.ts llama a migrate() con el pool de producción: es lo que prueba. Los demás migran con su plazo
  test('ningún beforeAll de los tests migra con el pool de producción', () => {
    const dir = __dirname;
    const offenders = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.test.ts') && f !== 'migrate.test.ts' && f !== path.basename(__filename))
      .filter((f) => /\bawait migrate\(/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
