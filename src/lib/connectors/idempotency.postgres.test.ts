import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { once } from "./idempotency";
import {
  applyIdempotencyMigration,
  openTestPool,
  PostgresIdempotencyStore,
} from "./idempotency-postgres";
import type { ConnectorResult } from "./types";

function okResult(key: string, externalId: string): ConnectorResult {
  return {
    ok: true,
    provider: "google",
    externalId,
    idempotencyKey: key,
    deduped: false,
    mode: "mock",
  };
}

describe("connector idempotency on Postgres", () => {
  let pool: Pool;
  let store: PostgresIdempotencyStore;

  beforeAll(async () => {
    pool = await openTestPool();
    await applyIdempotencyMigration(pool);
    store = new PostgresIdempotencyStore(pool);
  });

  beforeEach(async () => {
    await store.clear();
  });

  afterAll(async () => {
    await pool.end();
  });

  it("returns the cached result after a new store instance simulates restart", async () => {
    let writes = 0;
    const write = async () => {
      writes += 1;
      return okResult("restart_k", "ext_restart");
    };

    const first = await once("restart_k", write, store);
    const restarted = new PostgresIdempotencyStore(pool);
    const second = await once("restart_k", write, restarted);

    expect(first.deduped).toBe(false);
    expect(second.deduped).toBe(true);
    expect(second.externalId).toBe("ext_restart");
    expect(writes).toBe(1);
    expect(await restarted.getSucceeded("restart_k")).toMatchObject({
      externalId: "ext_restart",
      ok: true,
    });
  });

  it("lets only one of two concurrent instances execute the write", async () => {
    const instanceA = new PostgresIdempotencyStore(pool);
    const instanceB = new PostgresIdempotencyStore(pool);
    let writes = 0;
    const write = async () => {
      writes += 1;
      await new Promise((resolve) => setTimeout(resolve, 80));
      return okResult("race_k", `ext_race_${writes}`);
    };

    const [a, b] = await Promise.all([
      once("race_k", write, instanceA),
      once("race_k", write, instanceB),
    ]);

    expect(writes).toBe(1);
    expect(a.externalId).toBe(b.externalId);
    expect([a.deduped, b.deduped].filter(Boolean)).toHaveLength(1);
    expect(await instanceA.size()).toBe(1);
  });
});
