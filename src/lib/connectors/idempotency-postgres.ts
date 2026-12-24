// Postgres adapter used by durability tests. Production talks to the same
// table through Supabase; this client exists so tests can prove unique-claim
// races on a real database without PostgREST.
import { readFileSync } from "node:fs";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import type { ConnectorResult } from "./types";
import type { IdempotencySettlement, IdempotencyStore } from "./idempotency-store";

const POLL_MS = 25;

function asResult(value: unknown): ConnectorResult | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<ConnectorResult>;
  if (typeof row.ok !== "boolean" || typeof row.idempotencyKey !== "string") return null;
  return row as ConnectorResult;
}

export class PostgresIdempotencyStore implements IdempotencyStore {
  constructor(private readonly pool: Pool) {}

  async getSucceeded(key: string): Promise<ConnectorResult | null> {
    const { rows } = await this.pool.query<{ status: string; result_json: unknown }>(
      "select status, result_json from connector_idempotency where idempotency_key = $1",
      [key],
    );
    const row = rows[0];
    if (!row || row.status !== "succeeded") return null;
    return asResult(row.result_json);
  }

  async claim(key: string): Promise<boolean> {
    try {
      await this.pool.query(
        "insert into connector_idempotency (idempotency_key, status, result_json) values ($1, 'pending', '{}'::jsonb)",
        [key],
      );
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return false;
      throw error;
    }
  }

  async succeed(key: string, result: ConnectorResult): Promise<void> {
    await this.pool.query(
      `update connector_idempotency
          set status = 'succeeded', result_json = $2::jsonb, updated_at = now()
        where idempotency_key = $1`,
      [key, JSON.stringify(result)],
    );
  }

  async release(key: string): Promise<void> {
    await this.pool.query(
      "delete from connector_idempotency where idempotency_key = $1 and status = 'pending'",
      [key],
    );
  }

  async waitUntilSettled(key: string, timeoutMs: number): Promise<IdempotencySettlement> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const { rows } = await this.pool.query<{ status: string; result_json: unknown }>(
        "select status, result_json from connector_idempotency where idempotency_key = $1",
        [key],
      );
      const row = rows[0];
      if (!row) return { kind: "released" };
      if (row.status === "succeeded") {
        const result = asResult(row.result_json);
        if (!result) throw new Error("connector idempotency row is missing a successful result");
        return { kind: "succeeded", result };
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    return { kind: "timeout" };
  }

  async clear(): Promise<void> {
    await this.pool.query("delete from connector_idempotency");
  }

  async size(): Promise<number> {
    const { rows } = await this.pool.query<{ count: string }>(
      "select count(*)::text as count from connector_idempotency",
    );
    return Number(rows[0]?.count ?? 0);
  }
}

export function testDatabaseUrl(): string {
  return (
    process.env.FORLEADS_TEST_DATABASE_URL ??
    "postgresql://ubuntu:ubuntu@127.0.0.1:5432/forleads_idempotency"
  );
}

export async function openTestPool(): Promise<Pool> {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 8 });
  await pool.query("select 1");
  return pool;
}

export async function applyIdempotencyMigration(client: Pool | PoolClient): Promise<void> {
  const sql = readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/0014_connector_idempotency.sql"),
    "utf8",
  );
  await client.query(sql);
}
