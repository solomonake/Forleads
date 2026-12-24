// ============================================================================
// Idempotency ledger — guarantees connector writes are not duplicated on retry
// (docs/Forleads_ProductionMarketPlan_v1.md §10). Local/demo uses an in-process
// store. FORLEADS_PERSIST=supabase claims `connector_idempotency` in Postgres
// so a retry, restart, or second instance cannot run the same write twice.
// ============================================================================

import type { ConnectorResult } from "./types";
import {
  getIdempotencyStore,
  IDEMPOTENCY_WAIT_MS,
  memoryIdempotencyStore,
  type IdempotencyStore,
} from "./idempotency-store";

/**
 * Run `write` exactly once per idempotency key. If the key already succeeded,
 * return the cached result marked `deduped: true` — NO new side effect is
 * performed. Concurrent callers wait for the in-flight claim instead of
 * starting a second write. Failed writes release the claim so a retry can run.
 */
export async function once(
  key: string,
  write: () => Promise<ConnectorResult>,
  store: IdempotencyStore = getIdempotencyStore(),
): Promise<ConnectorResult> {
  const deadline = Date.now() + IDEMPOTENCY_WAIT_MS;
  while (Date.now() < deadline) {
    const prior = await store.getSucceeded(key);
    if (prior) return { ...prior, deduped: true };

    if (await store.claim(key)) {
      try {
        const result = await write();
        if (result.ok) await store.succeed(key, result);
        else await store.release(key);
        return result;
      } catch (error) {
        await store.release(key);
        throw error;
      }
    }

    const settled = await store.waitUntilSettled(key, Math.max(1, deadline - Date.now()));
    if (settled.kind === "succeeded") return { ...settled.result, deduped: true };
    if (settled.kind === "timeout") break;
  }
  throw new Error(
    `Connector write failed: idempotency claim for ${key} is still pending. Inspect the provider before retrying.`,
  );
}

/** Test/util: clear the in-process ledger. Durable rows are left intact. */
export function resetIdempotencyLedger(): void {
  memoryIdempotencyStore().clear();
}

export function ledgerSize(): number {
  return memoryIdempotencyStore().size();
}

export { setIdempotencyStoreForTests } from "./idempotency-store";
