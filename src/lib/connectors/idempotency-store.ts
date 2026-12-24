// ============================================================================
// Idempotency store — memory for local/demo, Postgres via Supabase when
// FORLEADS_PERSIST=supabase. Claim happens before the provider call so a
// retry or a second instance cannot start a second write.
// ============================================================================

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "@/lib/core/config";
import type { ConnectorResult } from "./types";

export const IDEMPOTENCY_WAIT_MS = 15_000;
const POLL_MS = 25;

export type IdempotencySettlement =
  | { kind: "succeeded"; result: ConnectorResult }
  | { kind: "released" }
  | { kind: "timeout" };

export interface IdempotencyStore {
  getSucceeded(key: string): Promise<ConnectorResult | null>;
  /** Insert a pending claim. Returns false when the key is already held. */
  claim(key: string): Promise<boolean>;
  succeed(key: string, result: ConnectorResult): Promise<void>;
  /** Drop a pending claim so a failed write can be retried. */
  release(key: string): Promise<void>;
  waitUntilSettled(key: string, timeoutMs: number): Promise<IdempotencySettlement>;
  clear(): void | Promise<void>;
  size(): number | Promise<number>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asResult(value: unknown): ConnectorResult | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<ConnectorResult>;
  if (typeof row.ok !== "boolean" || typeof row.idempotencyKey !== "string") return null;
  if (typeof row.provider !== "string" || typeof row.deduped !== "boolean") return null;
  if (row.mode !== "mock" && row.mode !== "live") return null;
  return row as ConnectorResult;
}

export class MemoryIdempotencyStore implements IdempotencyStore {
  private rows = new Map<
    string,
    {
      status: "pending" | "succeeded";
      result?: ConnectorResult;
      settled: Promise<void>;
      resolve: () => void;
    }
  >();

  async getSucceeded(key: string): Promise<ConnectorResult | null> {
    const row = this.rows.get(key);
    return row?.status === "succeeded" && row.result ? row.result : null;
  }

  async claim(key: string): Promise<boolean> {
    if (this.rows.has(key)) return false;
    let resolve = () => {};
    const settled = new Promise<void>((done) => {
      resolve = done;
    });
    this.rows.set(key, { status: "pending", settled, resolve });
    return true;
  }

  async succeed(key: string, result: ConnectorResult): Promise<void> {
    const row = this.rows.get(key);
    if (!row) {
      let resolve = () => {};
      const settled = new Promise<void>((done) => {
        resolve = done;
      });
      this.rows.set(key, { status: "succeeded", result, settled, resolve });
      resolve();
      return;
    }
    row.status = "succeeded";
    row.result = result;
    row.resolve();
  }

  async release(key: string): Promise<void> {
    const row = this.rows.get(key);
    if (!row || row.status !== "pending") return;
    this.rows.delete(key);
    row.resolve();
  }

  async waitUntilSettled(key: string, timeoutMs: number): Promise<IdempotencySettlement> {
    const row = this.rows.get(key);
    if (!row) return { kind: "released" };
    if (row.status === "succeeded" && row.result) {
      return { kind: "succeeded", result: row.result };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = await Promise.race([
      row.settled.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (timedOut) return { kind: "timeout" };
    const latest = this.rows.get(key);
    if (!latest) return { kind: "released" };
    if (latest.status === "succeeded" && latest.result) {
      return { kind: "succeeded", result: latest.result };
    }
    return { kind: "released" };
  }

  clear(): void {
    for (const row of this.rows.values()) row.resolve();
    this.rows.clear();
  }

  size(): number {
    return this.rows.size;
  }
}

export class SupabaseIdempotencyStore implements IdempotencyStore {
  constructor(private readonly sb: SupabaseClient) {}

  async getSucceeded(key: string): Promise<ConnectorResult | null> {
    const { data, error } = await this.sb
      .from("connector_idempotency")
      .select("status,result_json")
      .eq("idempotency_key", key)
      .maybeSingle();
    if (error) throw new Error(`connector idempotency read failed: ${error.message}`);
    if (!data || data.status !== "succeeded") return null;
    return asResult(data.result_json);
  }

  async claim(key: string): Promise<boolean> {
    const { error } = await this.sb.from("connector_idempotency").insert({
      idempotency_key: key,
      status: "pending",
      result_json: {},
    });
    if (!error) return true;
    if ((error as { code?: string }).code === "23505") return false;
    throw new Error(`connector idempotency claim failed: ${error.message}`);
  }

  async succeed(key: string, result: ConnectorResult): Promise<void> {
    const { error } = await this.sb
      .from("connector_idempotency")
      .update({
        status: "succeeded",
        result_json: result,
        updated_at: new Date().toISOString(),
      })
      .eq("idempotency_key", key);
    if (error) throw new Error(`connector idempotency save failed: ${error.message}`);
  }

  async release(key: string): Promise<void> {
    const { error } = await this.sb
      .from("connector_idempotency")
      .delete()
      .eq("idempotency_key", key)
      .eq("status", "pending");
    if (error) throw new Error(`connector idempotency release failed: ${error.message}`);
  }

  async waitUntilSettled(key: string, timeoutMs: number): Promise<IdempotencySettlement> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const { data, error } = await this.sb
        .from("connector_idempotency")
        .select("status,result_json")
        .eq("idempotency_key", key)
        .maybeSingle();
      if (error) throw new Error(`connector idempotency read failed: ${error.message}`);
      if (!data) return { kind: "released" };
      if (data.status === "succeeded") {
        const result = asResult(data.result_json);
        if (!result) throw new Error("connector idempotency row is missing a successful result");
        return { kind: "succeeded", result };
      }
      await sleep(POLL_MS);
    }
    return { kind: "timeout" };
  }

  async clear(): Promise<void> {
    const { error } = await this.sb.from("connector_idempotency").delete().neq("idempotency_key", "");
    if (error) throw new Error(`connector idempotency clear failed: ${error.message}`);
  }

  async size(): Promise<number> {
    const { count, error } = await this.sb
      .from("connector_idempotency")
      .select("idempotency_key", { count: "exact", head: true });
    if (error) throw new Error(`connector idempotency count failed: ${error.message}`);
    return count ?? 0;
  }
}

export function createSupabaseIdempotencyStore(
  url = config.supabase.url,
  serviceKey = config.supabase.serviceKey,
): SupabaseIdempotencyStore {
  if (!url || !serviceKey) {
    throw new Error(
      "FORLEADS_PERSIST=supabase requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return new SupabaseIdempotencyStore(
    createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  );
}

const memoryStore = new MemoryIdempotencyStore();
let durableStore: IdempotencyStore | undefined;
let overrideStore: IdempotencyStore | undefined;

export function getIdempotencyStore(): IdempotencyStore {
  if (overrideStore) return overrideStore;
  if (config.persist === "supabase") {
    durableStore ??= createSupabaseIdempotencyStore();
    return durableStore;
  }
  return memoryStore;
}

export function memoryIdempotencyStore(): MemoryIdempotencyStore {
  return memoryStore;
}

/** Test seam: point `once()` at a specific store, or pass null to restore. */
export function setIdempotencyStoreForTests(store: IdempotencyStore | null): void {
  overrideStore = store ?? undefined;
}
