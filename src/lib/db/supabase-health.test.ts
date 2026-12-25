import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const URL_BASE = "https://example-project.supabase.co";

async function reasonFor(fetchImpl: typeof fetch) {
  vi.stubGlobal("fetch", fetchImpl);
  // supabase-js refuses to start on Node 20, which has no WebSocket. Unused here.
  vi.stubGlobal("WebSocket", class {});
  vi.resetModules();
  const { assertSupabaseSchema, persistenceFailureReason } = await import("./supabase-health");
  const error = await assertSupabaseSchema().then(
    () => null,
    (e: unknown) => e,
  );
  return error === null ? "healthy" : persistenceFailureReason(error);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("persistenceFailureReason", () => {
  beforeEach(() => {
    vi.stubEnv("FORLEADS_PERSIST", "supabase");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_BASE);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "not-a-real-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("is healthy when every required table answers", async () => {
    expect(await reasonFor(async () => json(200, []))).toBe("healthy");
  });

  it("says unreachable when the database host does not answer", async () => {
    expect(
      await reasonFor(async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe("database_unreachable");
  });

  it("says schema_out_of_date when one table is missing", async () => {
    expect(
      await reasonFor(async (input) =>
        String(input).includes("connector_idempotency")
          ? json(404, { code: "PGRST205", message: "Could not find the table", details: null, hint: null })
          : json(200, []),
      ),
    ).toBe("schema_out_of_date");
  });

  it("says credentials_rejected when the key is refused", async () => {
    expect(await reasonFor(async () => json(401, { message: "Invalid API key" }))).toBe("credentials_rejected");
  });

  it("does not guess about an error it does not know", async () => {
    expect(await reasonFor(async () => json(500, { code: "XX000", message: "internal" }))).toBe("unknown");
  });
});
