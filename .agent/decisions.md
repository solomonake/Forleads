# Architecture Decision Register

## ADR-001 - Repository-first agent memory

Status: accepted, 2026-06-25.

Durable instructions, plans, evaluations, and learned failures live in
versioned repository files. Chat transcripts are not a source of truth.

## ADR-002 - One primary agent, conditional specialists

Status: accepted, 2026-06-25.

One agent owns the task. At most three specialist passes are selected from
product, architecture, testing, security, performance/cost, and staff review.
Fixed swarms waste tokens when risk is local.

## ADR-003 - Evidence standard, not flawless claims

Status: accepted, 2026-06-25.

Completion means required evidence passed and uncertainty is disclosed. If a
mandatory gate remains unresolved, agents stop and write a handoff.

## ADR-004 - Revision-bound approval

Status: accepted, 2026-06-25.

Artifact edits persist server-side, rerun compliance, increment a revision, and
invalidate prior approval. Approval and connector idempotency bind to the
reviewed revision.

## ADR-005 - Progressive knowledge disclosure

Status: accepted, 2026-06-25.

The always-loaded contract stays compact. Detailed sources live in a
machine-readable catalog and are selected into task context packs.

## ADR-006 - Code-graded bench with a sealed held-out split

Status: accepted, 2026-12-16.

Forleads' trust contracts (Fair Housing, grounding, opt-out, permission, honest
drafts, record matching, coverage claims) are graded by `src/lib/bench/` on
cases in `.agent/evals/bench/`, ported from the SRL One Body harness. No model
grader. The held-out split is sealed by sha256; the harness refuses to grade a
changed seal, and CI fails a branch that edits held-out cases together with
the code they grade. Catalog sources must name a `jurisdiction`; a bounding
box alone is never a coverage claim. Findings: `docs/Forleads_DataGaps_v1.md`.
