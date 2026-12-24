import { describe, it, expect, beforeEach } from "vitest";
import { MockConnector } from "./mock";
import { once, resetIdempotencyLedger } from "./idempotency";
import { GmailDraftConnector } from "./gmail";
import { idempotencyKey } from "@/lib/core/ids";
import type { EmailPayload } from "@/lib/core/types";
import type { ConnectorResult } from "./types";

const email: EmailPayload = {
  from: "Marcus <marcus@forleads.app>",
  to: "owner@example.com",
  subject: "A quick note",
  body: "Hi there, hope you're well.",
};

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

describe("connector idempotency", () => {
  beforeEach(() => resetIdempotencyLedger());

  it("does not duplicate a write on retry (mock)", async () => {
    const c = new MockConnector("google");
    const meta = { idempotencyKey: "idem_test_1", agentId: "a" };
    const first = await c.createDraft(email, meta);
    const second = await c.createDraft(email, meta);
    expect(first.deduped).toBe(false);
    expect(second.deduped).toBe(true);
    expect(second.externalId).toBe(first.externalId);
  });

  it("treats different keys as distinct writes", async () => {
    const c = new MockConnector("google");
    const a = await c.createDraft(email, { idempotencyKey: "k1", agentId: "a" });
    const b = await c.createDraft(email, { idempotencyKey: "k2", agentId: "a" });
    expect(a.externalId).not.toBe(b.externalId);
    expect(b.deduped).toBe(false);
  });

  it("Gmail connector mock-falls back and is idempotent", async () => {
    const c = new GmailDraftConnector(); // no token → mock
    const meta = { idempotencyKey: "gmail_k", agentId: "a" };
    const first = await c.createDraft(email, meta);
    const second = await c.createDraft(email, meta);
    expect(first.mode).toBe("mock");
    expect(first.ok).toBe(true);
    expect(second.deduped).toBe(true);
  });

  it("idempotencyKey is deterministic for the same logical action", () => {
    const k1 = idempotencyKey(["artifact-1", "email", "google"]);
    const k2 = idempotencyKey(["artifact-1", "email", "google"]);
    const k3 = idempotencyKey(["artifact-2", "email", "google"]);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });

  it("runs a concurrent duplicate once and returns the same result", async () => {
    let writes = 0;
    const write = async () => {
      writes += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return okResult("concurrent_k", `ext_${writes}`);
    };

    const [first, second] = await Promise.all([
      once("concurrent_k", write),
      once("concurrent_k", write),
    ]);

    expect(writes).toBe(1);
    expect(first.externalId).toBe(second.externalId);
    expect([first.deduped, second.deduped].filter(Boolean)).toHaveLength(1);
  });

  it("releases the claim when the write throws so a retry can run", async () => {
    let writes = 0;
    const write = async (): Promise<ConnectorResult> => {
      writes += 1;
      if (writes === 1) throw new Error("provider down");
      return okResult("throw_k", "ext_after_throw");
    };

    await expect(once("throw_k", write)).rejects.toThrow(/provider down/);
    const retried = await once("throw_k", write);
    expect(retried.externalId).toBe("ext_after_throw");
    expect(writes).toBe(2);
  });

  it("retries after a failed write instead of caching the failure", async () => {
    let writes = 0;
    const write = async (): Promise<ConnectorResult> => {
      writes += 1;
      if (writes === 1) {
        return {
          ok: false,
          provider: "google",
          idempotencyKey: "fail_then_ok",
          deduped: false,
          mode: "mock",
          error: "temporary",
        };
      }
      return okResult("fail_then_ok", "ext_retry");
    };

    const failed = await once("fail_then_ok", write);
    const retried = await once("fail_then_ok", write);
    expect(failed.ok).toBe(false);
    expect(retried.ok).toBe(true);
    expect(retried.externalId).toBe("ext_retry");
    expect(writes).toBe(2);
  });
});
