import { createClient } from "@supabase/supabase-js";
import { config } from "@/lib/core/config";

const REQUIRED_SCHEMA = [
  {
    label: "artifact revisions",
    table: "artifact",
    columns: "revision,updated_at,approved_revision,connector_binding",
  },
  {
    label: "event idempotency",
    table: "domain_event",
    columns: "idempotency_key",
  },
  {
    label: "connector write results",
    table: "connector_write",
    columns: "result_json",
  },
  {
    label: "connector idempotency ledger",
    table: "connector_idempotency",
    columns: "idempotency_key,status,result_json",
  },
  {
    label: "encrypted connector credentials",
    table: "connector_credential",
    columns: "id",
  },
  {
    label: "neighborhood memory",
    table: "memory",
    columns: "h3_index",
  },
] as const;

/** Why persistence is down. Safe to show publicly: no host, table or key names. */
export type PersistenceFailureReason =
  | "database_unreachable"
  | "credentials_missing"
  | "credentials_rejected"
  | "schema_out_of_date"
  | "unknown";

class PersistenceError extends Error {
  constructor(
    message: string,
    readonly reason: PersistenceFailureReason,
  ) {
    super(message);
  }
}

export function persistenceFailureReason(error: unknown): PersistenceFailureReason {
  return error instanceof PersistenceError ? error.reason : "unknown";
}

// Missing column or table, as Postgres and as the Supabase API report it.
const SCHEMA_CODES = new Set(["42703", "42P01", "PGRST204", "PGRST205"]);

// Status 0 is how supabase-js reports a request that never got an answer.
function reasonOf(status: number, code: string): PersistenceFailureReason {
  if (status === 0) return "database_unreachable";
  if (status === 401 || status === 403) return "credentials_rejected";
  if (SCHEMA_CODES.has(code)) return "schema_out_of_date";
  return "unknown";
}

export async function assertSupabaseSchema(): Promise<void> {
  if (config.persist !== "supabase") return;
  if (!config.supabase.url || !config.supabase.serviceKey) {
    throw new PersistenceError(
      "Supabase persistence selected without server credentials.",
      "credentials_missing",
    );
  }

  const client = createClient(config.supabase.url, config.supabase.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const failures: { detail: string; reason: PersistenceFailureReason }[] = [];
  await Promise.all(
    REQUIRED_SCHEMA.map(async ({ label, table, columns }) => {
      const { error, status } = await client.from(table).select(columns).limit(1).retry(false);
      if (error) failures.push({ detail: `${label}: ${error.message}`, reason: reasonOf(status, error.code) });
    }),
  );
  if (failures.length > 0) {
    // Name a cause only when every failed check agrees on it.
    const reasons = new Set(failures.map((f) => f.reason));
    throw new PersistenceError(
      `Required database schema is unavailable: ${failures.map((f) => f.detail).join("; ")}`,
      reasons.size === 1 ? [...reasons][0]! : "unknown",
    );
  }
}
