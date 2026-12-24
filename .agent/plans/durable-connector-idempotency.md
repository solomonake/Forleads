# Plan: Durable connector idempotency

> Model-agnostic. Everything a model needs is here — don't rely on the model
> "being smart." If a step needs intelligence, specify it.

**Goal:** A retried or concurrent connector write with the same idempotency key executes once, including after process restart and across instances, when durable persistence is enabled.

**Why / value:** Connector retries currently consult a process-local `Map`. A restart or a second instance forgets the ledger, so a draft, task, SMS, or CRM write can run twice. That is a trust and cost failure for a human-gated CRM.

**User / job:** An agent retries an approval or a connector call after a timeout, deploy, or duplicate request. The provider should not receive a second write.

**Pain evidence:** `src/lib/connectors/idempotency.ts` stores successful results in memory and comments that the ledger should be a Postgres row. Approval already records `connector_write`, but direct connector `once()` calls and in-flight races still use the Map. `once()` also checks then awaits `write()` before recording, so two concurrent callers can both execute.

**Current → desired behavior:** Current: success is remembered only in the current process; concurrent callers can both pass the empty-ledger check. Desired: claim the key before the provider call; persist success; waiters and later retries return the cached result with `deduped: true`; a failed attempt releases the claim so a transient error can retry.

**Non-goals:** Changing approval revision binding, applying migrations to hosted Supabase, merging, deploying, or making the local in-memory demo survive process restart when `FORLEADS_PERSIST` is not `supabase`.

**Risk tier:** high — persistence, migration, and connector side effects.

**Context links:** `src/lib/connectors/idempotency.ts`, `src/lib/pipeline.ts` (`connector_write` approval ledger), `supabase/migrations/0001_init.sql`, `supabase/migrations/0007_runtime_idempotency.sql`, ADR-004.

**Seams & exact files:**
- `once()` remains the connector write gate used by every adapter.
- New store seam: memory for local/demo; Supabase/Postgres when `FORLEADS_PERSIST=supabase`.
- New table `connector_idempotency` keyed only by `idempotency_key`, because `once()` does not receive `agent_id` and `connector_write.agent_id` is a UUID FK. Approval continues to use `connector_write`.
- Tests: existing connector tests plus Postgres restart and concurrent-duplicate proofs.

**Steps:**
1. Add migration `0014_connector_idempotency.sql` with a unique key, pending/succeeded status, RLS, and revoked anon access.
2. Implement memory and Supabase stores with atomic claim, succeed, release, and wait.
3. Rewrite `once()` to claim before `write()`, cache only successful results, and release on failure.
4. Keep `resetIdempotencyLedger()` synchronous for existing tests by clearing the memory store.
5. Add Postgres tests against a real local database for restart durability and concurrent duplicates.
6. Point health checks at the new table. Run targeted tests, then `npm run agent:check -- --risk=high`.

**Acceptance scenarios:**
- Happy: first write executes; retry returns the same `externalId` with `deduped: true`.
- Restart: a new store instance on the same Postgres database returns the cached result and does not call `write()`.
- Concurrent: two callers, including two store instances, produce one `write()` execution.
- Failure: `ok: false` does not cache; a later retry may execute.
- Local memory mode still works for the existing suite.

**Break plan:** concurrent claims, crash leftover `pending` (fail closed after wait timeout), unique-constraint loser, missing durable credentials, failed provider result.

**Verification evidence:** `npx vitest run src/lib/connectors/idempotency.test.ts src/lib/connectors/idempotency.postgres.test.ts`; full `npm test`; `npm run agent:check -- --risk=high`. Record actual pass/fail counts. Do not invent numbers.

Recorded results (2026-12-24):
- Targeted idempotency files: 3 files, 13 tests passed (before the throw-release case).
- Full `npm test` after the throw-release case: 98 files, 512 passed, 22 skipped (534).
- Postgres restart and two-instance race tests ran against local PostgreSQL 16.16, database `forleads_idempotency`. Production durable path uses the same table through Supabase; these tests used `pg` because local Postgres has no PostgREST.
- `npm run agent:check -- --risk=high`: doctor 84/84, typecheck, lint, test, eval 16/16, coverage, and build all passed. Whole-app coverage: statements 59.96%, branches 48.57%, functions 55.91%, lines 62.73%. Security core: statements 92.02%, branches 85.42%, functions 96.20%, lines 94.81%.
- Hosted Supabase was not migrated.

**Cost / context budget:** no paid provider calls. Local Postgres only. No hosted migration.

**Risks / gotchas:** `once()` must not use `connector_write` or it will deadlock with `approveArtifact`'s pending claim. Do not fall back to memory after durable persistence is selected. Keep vitest single-worker.

**Human-in-the-loop:** apply `0014_connector_idempotency.sql` to hosted Supabase after review. Do not merge or deploy from this task.

**Done criteria:**
- [x] Durable records survive a new store instance on Postgres
- [x] Concurrent duplicates execute once
- [x] Migration included
- [x] Tests cover restart and concurrency on real Postgres
- [x] Existing tests pass
- [x] Note records actual results
- [x] PR opened, not merged
