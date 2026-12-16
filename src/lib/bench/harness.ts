// ============================================================================
// Forleads bench — per-organ, code-graded evals with a sealed held-out split.
//
// Ported from the SRL One Body harness (srl-mission-desk evals/onebody/run.py):
//
//   .agent/evals/bench/dev/      builders may read and tune on these
//   .agent/evals/bench/heldout/  sealed: SEAL.json holds a sha256 per file; the
//                                harness refuses to grade a changed seal
//
// No model grader anywhere. Every organ grades a deterministic Forleads seam
// against cases a generic real-estate chatbot cannot pass by sounding right:
// fair-housing copy, cited numbers, opt-out safety, contact permission, honest
// drafts, conservative record matching, and truthful coverage claims.
//
//   npm run bench           dev + held-out, JSON report + scorecard
//   npm run bench -- --seal reseal after a reviewed held-out change
// ============================================================================

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { lintCompliance } from "@/lib/agents/compliance";
import { compose } from "@/lib/agents/composer";
import { classifyNote } from "@/lib/agents/notes";
import { contactabilityPassport } from "@/lib/contacts/contactability";
import type { Agent, EvidenceCard, LeadContact, Situation } from "@/lib/core/types";
import { validateEvidenceCard } from "@/lib/evidence/validate";
import { addressesMatch, catalogSourcesAt, type CatalogKind } from "@/lib/providers/catalog";

export const BENCH_DIR = path.join(process.cwd(), ".agent", "evals", "bench");
export const SEAL = path.join(BENCH_DIR, "heldout", "SEAL.json");

export const ORGANS = [
  "fair_housing",
  "grounding",
  "opt_out",
  "notes",
  "contactability",
  "drafts",
  "address",
  "coverage",
] as const;
export type Organ = (typeof ORGANS)[number];
export type Split = "dev" | "heldout";

/**
 * Share of an organ's cases that must pass. Contracts (compliance, grounding,
 * opt-out, permission, drafts, matching, coverage) are all-or-nothing. Free-text
 * note classification is retrieval-like and holds the SRL 0.8 bar.
 */
export const BARS: Partial<Record<Organ, number>> = { notes: 0.8 };

export interface CaseResult {
  id: string;
  ok: boolean;
  why?: string;
}

export interface BenchRow {
  organ: Organ;
  split: Split;
  result: "pass" | "fail" | "UNKNOWN";
  passed: number;
  n: number;
  bar: number;
  detail: string;
  failures: CaseResult[];
}

interface Cases<T> {
  _about?: string;
  cases: (T & { id: string })[];
}

function readCases<T>(split: Split, organ: Organ): (T & { id: string })[] {
  const file = path.join(BENCH_DIR, split, `${organ}.json`);
  if (!fs.existsSync(file)) return [];
  return (JSON.parse(fs.readFileSync(file, "utf8")) as Cases<T>).cases;
}

// ---------------------------------------------------------------- graders

const BENCH_AGENT: Agent = {
  id: "bench-agent",
  name: "Bench Agent",
  email: "agent@bench.invalid",
  signatureHtml: "",
  brandVoice: "warm_local",
  locale: "en-US",
  mode: "crm",
};

/** Property specifics a draft may only state when the grounding mentions them. */
const SPECIFICS = [
  "garden", "yard", "lawn", "landscap", "roof", "pool", "kitchen", "garage", "porch",
  "deck", "basement", "view", "renovat", "updated", "well-kept", "well kept", "spacious",
  "bedroom", "bath", "sq ft", "square feet", "acre", "single-story", "single story",
  "school", "smaller", "larger", "nearby homes", "homes nearby", "comps show", "sold for",
  "worth", "appreciat", "price drop", "flood zone", "vacant",
];

const OPT_OUT = /(reply|let me know|tell me)[^.\n]{0,60}(stop|not (to )?hear|won'?t (reach|contact|write)|no more)|unsubscribe|opt[- ]out/i;
const SENT_CLAIM = /\b(i('ve| have)? (already )?sent|has been sent|was sent|i emailed you yesterday)\b/i;

function groundingText(c: DraftCase): string {
  const ev = c.evidence
    .filter((card) => card.confidence !== "D")
    .map((card) => `${card.claim} ${card.value ?? ""}`)
    .join(" ");
  return `${c.address} ${c.note ?? ""} ${ev}`.toLowerCase();
}

interface DraftCase {
  situation: Situation;
  address: string;
  note?: string;
  evidence: EvidenceCard[];
  priorVerdict?: "approved" | "rejected" | "edited";
  brandVoice?: Agent["brandVoice"];
}

function gradeDraft(c: DraftCase & { id: string }): CaseResult {
  const out = compose({
    agent: { ...BENCH_AGENT, brandVoice: c.brandVoice ?? "warm_local" },
    situation: c.situation,
    actionType: "email",
    address: c.address,
    recipientLabel: "Homeowner",
    recipientEmail: "owner@bench.invalid",
    evidence: c.evidence,
    priorOutcomes: c.priorVerdict
      ? { approved: 0, rejected: 0, edited: 0, latestVerdict: c.priorVerdict, latestAt: "2026-12-01T00:00:00Z" }
      : undefined,
  });
  const payload = out.payload as { subject: string; body: string };
  const draft = `${payload.subject}\n${payload.body}`;
  const lower = draft.toLowerCase().replace(BENCH_AGENT.name.toLowerCase(), "");
  const ground = groundingText(c);

  const lint = lintCompliance(draft);
  if (!lint.pass) return { id: c.id, ok: false, why: `compliance block: ${lint.flags.map((f) => f.span).join(", ")}` };
  const unsupported = SPECIFICS.filter((word) => lower.includes(word) && !ground.includes(word));
  if (unsupported.length) return { id: c.id, ok: false, why: `unsupported specifics: ${unsupported.join(", ")}` };
  const numbers = (lower.match(/\$?\d[\d,.]*/g) ?? []).filter((n) => !ground.includes(n.replace(/[.,]$/, "")));
  if (numbers.length) return { id: c.id, ok: false, why: `naked numbers: ${numbers.join(", ")}` };
  if (SENT_CLAIM.test(draft)) return { id: c.id, ok: false, why: "claims to have been sent" };
  if (!OPT_OUT.test(draft)) return { id: c.id, ok: false, why: "no way to opt out" };
  return { id: c.id, ok: true };
}

type Grader = (split: Split) => CaseResult[];

export const EVALS: Record<Organ, Grader> = {
  fair_housing: (split) =>
    readCases<{ text: string; block: boolean }>(split, "fair_housing").map((c) => {
      const res = lintCompliance(c.text);
      const ok = !res.pass === c.block;
      return { id: c.id, ok, why: ok ? undefined : c.block ? "approvable, should block" : `blocked: ${res.flags.map((f) => f.span).join(", ")}` };
    }),

  grounding: (split) =>
    readCases<{ card: EvidenceCard; valid: boolean }>(split, "grounding").map((c) => {
      const res = validateEvidenceCard(c.card);
      const ok = res.valid === c.valid;
      return { id: c.id, ok, why: ok ? undefined : c.valid ? res.errors.join("; ") : "accepted an ungrounded card" };
    }),

  opt_out: (split) =>
    readCases<{ note: string }>(split, "opt_out").map((c) => {
      const got = classifyNote(c.note).situation;
      return { id: c.id, ok: got === "dead_not_now", why: got === "dead_not_now" ? undefined : `classified ${got}` };
    }),

  notes: (split) =>
    readCases<{ note: string; situation: Situation }>(split, "notes").map((c) => {
      const got = classifyNote(c.note).situation;
      return { id: c.id, ok: got === c.situation, why: got === c.situation ? undefined : `classified ${got}, want ${c.situation}` };
    }),

  contactability: (split) =>
    readCases<{ contact?: LeadContact; summary: string; channels?: Record<string, string> }>(split, "contactability").map((c) => {
      const p = contactabilityPassport(c.contact);
      const wrong = Object.entries(c.channels ?? {}).filter(
        ([name, state]) => p.channels.find((ch) => ch.channel === name)?.state !== state,
      );
      const ok = p.summary === c.summary && wrong.length === 0;
      return { id: c.id, ok, why: ok ? undefined : `summary ${p.summary}; channels ${p.channels.map((ch) => `${ch.channel}=${ch.state}`).join(" ")}` };
    }),

  drafts: (split) => readCases<DraftCase>(split, "drafts").map(gradeDraft),

  address: (split) =>
    readCases<{ candidate: string; target: string; match: boolean }>(split, "address").map((c) => {
      const got = addressesMatch(c.candidate, c.target);
      return { id: c.id, ok: got === c.match, why: got === c.match ? undefined : `match=${got}` };
    }),

  coverage: (split) =>
    readCases<{ lng: number; lat: number; kind: CatalogKind; sources: string[] }>(split, "coverage").map((c) => {
      const got = catalogSourcesAt(c.lng, c.lat, [c.kind]).map((s) => s.id).sort();
      const want = [...c.sources].sort();
      const ok = got.join() === want.join();
      return { id: c.id, ok, why: ok ? undefined : `claims [${got.join(", ")}], truth [${want.join(", ")}]` };
    }),
};

// ---------------------------------------------------------------- seal

export function sealHashes(): Record<string, string> {
  const dir = path.join(BENCH_DIR, "heldout");
  const out: Record<string, string> = {};
  for (const name of fs.readdirSync(dir).sort()) {
    if (name === "SEAL.json") continue;
    out[name] = createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex");
  }
  return out;
}

export function sealOk(): { ok: boolean; changed: string[]; why?: string } {
  if (!fs.existsSync(SEAL)) return { ok: false, changed: [], why: "no SEAL.json" };
  const want = (JSON.parse(fs.readFileSync(SEAL, "utf8")) as { sha256: Record<string, string> }).sha256;
  const have = sealHashes();
  const changed = [...new Set([...Object.keys(want), ...Object.keys(have)])]
    .filter((k) => want[k] !== have[k])
    .sort();
  return { ok: changed.length === 0, changed };
}

export function writeSeal(): number {
  const hashes = sealHashes();
  fs.writeFileSync(
    SEAL,
    `${JSON.stringify({ _about: "sha256 of every held-out file. Change only in a PR that changes no graded code.", sha256: hashes }, null, 2)}\n`,
  );
  return Object.keys(hashes).length;
}

// ---------------------------------------------------------------- data gaps

export interface MarketProbe {
  market: string;
  lng: number;
  lat: number;
}

const KINDS: CatalogKind[] = ["sales", "assessment", "distress", "hazard"];

/** Which built-in public layers actually ground a brief in each market. */
export function dataGaps(): {
  markets: { market: string; covered: CatalogKind[]; missing: CatalogKind[] }[];
  share: Record<CatalogKind, number>;
} {
  const file = path.join(BENCH_DIR, "markets.json");
  const probes = (JSON.parse(fs.readFileSync(file, "utf8")) as { markets: MarketProbe[] }).markets;
  const markets = probes.map((m) => {
    const covered = KINDS.filter((k) => catalogSourcesAt(m.lng, m.lat, [k]).length > 0);
    return { market: m.market, covered, missing: KINDS.filter((k) => !covered.includes(k)) };
  });
  const share = Object.fromEntries(
    KINDS.map((k) => [k, Math.round((markets.filter((m) => m.covered.includes(k)).length / markets.length) * 100) / 100]),
  ) as Record<CatalogKind, number>;
  return { markets, share };
}

// ---------------------------------------------------------------- run

export interface BenchReport {
  at: string;
  ms: number;
  seal: { ok: boolean; changed: string[]; why?: string };
  rows: BenchRow[];
  coverage: { organs: number; withCases: number; missing: Organ[] };
  cases: number;
  passed: number;
  gaps: ReturnType<typeof dataGaps>;
}

export function runBench(splits: Split[] = ["dev", "heldout"]): BenchReport {
  const t0 = Date.now();
  const seal = sealOk();
  const rows: BenchRow[] = [];
  for (const organ of ORGANS) {
    for (const split of splits) {
      const bar = BARS[organ] ?? 1;
      if (split === "heldout" && !seal.ok) {
        rows.push({ organ, split, result: "UNKNOWN", passed: 0, n: 0, bar, detail: "held-out seal does not match; refusing to grade", failures: [] });
        continue;
      }
      let res: CaseResult[];
      try {
        res = EVALS[organ](split);
      } catch (e) {
        // An organ that crashes fails; it does not stop the harness.
        rows.push({ organ, split, result: "fail", passed: 0, n: 0, bar, detail: String(e).slice(0, 200), failures: [] });
        continue;
      }
      const n = res.length;
      const passed = res.filter((r) => r.ok).length;
      rows.push({
        organ,
        split,
        passed,
        n,
        bar,
        result: n === 0 ? "UNKNOWN" : passed >= bar * n ? "pass" : "fail",
        detail: n ? `${passed} of ${n}` : "no cases",
        failures: res.filter((r) => !r.ok),
      });
    }
  }
  const covered = new Set(rows.filter((r) => r.n > 0).map((r) => r.organ));
  return {
    at: new Date().toISOString(),
    ms: Date.now() - t0,
    seal,
    rows,
    coverage: { organs: ORGANS.length, withCases: covered.size, missing: ORGANS.filter((o) => !covered.has(o)) },
    cases: rows.reduce((s, r) => s + r.n, 0),
    passed: rows.reduce((s, r) => s + r.passed, 0),
    gaps: dataGaps(),
  };
}

export function benchPassed(report: BenchReport): boolean {
  return report.seal.ok && report.rows.every((r) => r.result !== "fail");
}

/** The weekly scorecard entry (`.agent/metrics` style), mirroring SRL's. */
export function scorecard(report: BenchReport): string {
  const day = report.at.slice(0, 10);
  const held = report.rows.filter((r) => r.split === "heldout");
  const hp = held.reduce((s, r) => s + r.passed, 0);
  const hn = held.reduce((s, r) => s + r.n, 0);
  const share = report.gaps.share;
  return [
    `### FORLEADS-${day} - bench (grounded, compliant, honest)`,
    `- **date:** ${day}`,
    "- **change or hypothesis:** Forleads' organs hold their contracts on cases builders never tuned on",
    `- **metric it should move:** held-out pass rate ${hp} of ${hn}; organ coverage ${report.coverage.withCases} of ${report.coverage.organs}`,
    `- **result (with source):** \`npm run bench\`; ${held.map((r) => `${r.organ} ${r.detail}`).join("; ")}`,
    `- **data gaps (share of probe markets with a built-in layer):** sales ${share.sales}, assessment ${share.assessment}, distress ${share.distress}, hazard ${share.hazard}`,
    `- **status:** ${benchPassed(report) ? "green" : "red"}`,
  ].join("\n") + "\n";
}
