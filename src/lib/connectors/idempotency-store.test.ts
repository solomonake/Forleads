import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createSupabaseIdempotencyStore,
  MemoryIdempotencyStore,
  SupabaseIdempotencyStore,
} from "./idempotency-store";
import type { ConnectorResult } from "./types";

const result: ConnectorResult = {
  ok: true,
  provider: "google",
  externalId: "ext_1",
  idempotencyKey: "k",
  deduped: false,
  mode: "mock",
};

function fakeClient(handlers: {
  insertError?: { code?: string; message: string } | null;
  row?: { status: string; result_json: unknown } | null;
}): SupabaseClient {
  const chain = {
    select: () => chain,
    insert: async () => ({ error: handlers.insertError ?? null }),
    update: () => chain,
    delete: () => chain,
    eq: () => chain,
    neq: async () => ({ error: null }),
    maybeSingle: async () => ({ data: handlers.row ?? null, error: null }),
  };
  return {
    from: () => chain,
  } as unknown as SupabaseClient;
}

describe("idempotency stores", () => {
  it("lets only the first memory claim win", async () => {
    const store = new MemoryIdempotencyStore();
    expect(await store.claim("k")).toBe(true);
    expect(await store.claim("k")).toBe(false);
    await store.succeed("k", result);
    expect(await store.getSucceeded("k")).toEqual(result);
    expect(store.size()).toBe(1);
  });

  it("releases a failed memory claim so a retry can proceed", async () => {
    const store = new MemoryIdempotencyStore();
    expect(await store.claim("k")).toBe(true);
    const waiter = store.waitUntilSettled("k", 500);
    await store.release("k");
    expect(await waiter).toEqual({ kind: "released" });
    expect(await store.claim("k")).toBe(true);
  });

  it("treats a unique violation as a lost Supabase claim", async () => {
    const store = new SupabaseIdempotencyStore(
      fakeClient({ insertError: { code: "23505", message: "duplicate" } }),
    );
    expect(await store.claim("k")).toBe(false);
  });

  it("reads a succeeded Supabase row", async () => {
    const store = new SupabaseIdempotencyStore(
      fakeClient({ row: { status: "succeeded", result_json: result } }),
    );
    expect(await store.getSucceeded("k")).toEqual(result);
  });

  it("refuses to build a durable store without Supabase credentials", () => {
    expect(() => createSupabaseIdempotencyStore("", "")).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });
});
