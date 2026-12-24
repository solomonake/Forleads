# Current agent checkpoint

Generated: 2026-12-24T10:03:16.506Z

## State
- Branch: `cursor/durable-connector-idempotency-2d12`
- Commit: `a10c3421bc73`
- Worktree: dirty
- Changed files:
  - M .agent/handoffs/current.md
  -  M .agent/metrics/runs.jsonl
  -  M .github/workflows/ci.yml
  -  M README.md
  -  M package-lock.json
  -  M package.json
  -  M src/lib/connectors/idempotency.test.ts
  -  M src/lib/connectors/idempotency.ts
  -  M src/lib/db/supabase-health.ts
  - ?? .agent/plans/durable-connector-idempotency.md
  - ?? src/lib/connectors/idempotency-postgres.ts
  - ?? src/lib/connectors/idempotency-store.test.ts
  - ?? src/lib/connectors/idempotency-store.ts
  - ?? src/lib/connectors/idempotency.postgres.test.ts
  - ?? supabase/migrations/0014_connector_idempotency.sql

## Goal
Make connector idempotency durable

## Completed
Durable once() ledger, migration 0014, Postgres restart/concurrency tests, high gate passed

## Next exact action
Commit, push, open PR; do not merge or apply hosted migration

## Blockers
none

## Authority
In-scope read, edit, test, branch, commit, push, and draft PR are allowed; secrets, spending, destructive actions, and external communication require the user.

## Verification proof
none

## Cold-start sequence
1. Read `AGENTS.md`, `.agent/AGENT_OS.md`, this checkpoint, and the linked plan.
2. Run `npm run agent:doctor`.
3. Verify the branch/commit and inspect only the changed or referenced files.
4. Re-run the cheapest proof for the risky seam before editing.
5. Continue from **Next exact action**; do not restart discovery unless the evidence is stale.
