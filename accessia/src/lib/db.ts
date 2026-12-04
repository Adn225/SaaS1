// Accès PostgreSQL : pool partagé, helpers de requête, transactions et migrations.
import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// int8 → number (les identifiants d'événements restent très en dessous de 2^53), date → 'YYYY-MM-DD'
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

type G = typeof globalThis & { __accessiaPool?: pg.Pool };
const g = globalThis as G;

export function pool(): pg.Pool {
  if (!g.__accessiaPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL n'est pas défini");
    // Le mode TLS est retiré de l'URL et appliqué ici : sinon le pilote impose sa propre vérification,
    // qui échoue chez les hébergeurs dont le certificat est signé par une autorité privée.
    const url = new URL(connectionString);
    const sslmode = url.searchParams.get("sslmode");
    for (const k of ["sslmode", "sslrootcert", "sslcert", "sslkey"]) url.searchParams.delete(k);
    const caFile = process.env.DATABASE_CA_FILE;
    const ssl = !sslmode || sslmode === "disable"
      ? undefined
      : caFile ? { ca: readFileSync(caFile, "utf8"), rejectUnauthorized: true } : { rejectUnauthorized: false };
    g.__accessiaPool = new pg.Pool({
      connectionString: url.toString(),
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      ssl,
    });
  }
  return g.__accessiaPool;
}

export type Queryable = { query: (text: string, params?: any[]) => Promise<{ rows: any[]; rowCount: number | null }> };

export async function q<T = any>(text: string, params: unknown[] = [], c: Queryable = pool()): Promise<T[]> {
  return (await c.query(text, params)).rows as T[];
}

export async function q1<T = any>(text: string, params: unknown[] = [], c: Queryable = pool()): Promise<T | null> {
  return ((await c.query(text, params)).rows[0] as T) ?? null;
}

export async function exec(text: string, params: unknown[] = [], c: Queryable = pool()): Promise<number> {
  return (await c.query(text, params)).rowCount ?? 0;
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Applique les fichiers db/migrations/*.sql non encore joués (idempotent, sérialisé par verrou). */
export async function migrate(dir = join(process.cwd(), "db", "migrations")): Promise<string[]> {
  const applied: string[] = [];
  const c = await pool().connect();
  try {
    await c.query("select pg_advisory_lock(727274)");
    await c.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const done = new Set((await c.query("select name from schema_migrations")).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await c.query("begin");
      try {
        await c.query(readFileSync(join(dir, f), "utf8"));
        await c.query("insert into schema_migrations(name) values ($1)", [f]);
        await c.query("commit");
        applied.push(f);
      } catch (e) {
        await c.query("rollback");
        throw e;
      }
    }
  } finally {
    await c.query("select pg_advisory_unlock(727274)").catch(() => {});
    c.release();
  }
  return applied;
}
