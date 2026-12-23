// The Forleads bench: every organ is registered and graded, the held-out seal
// is intact, a changed held-out case is refused, and held-out cases are never
// edited in the same branch as the code they grade (SRL SOL-205 port).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { BENCH_DIR, EVALS, ORGANS, benchPassed, runBench, scorecard, sealOk, writeSeal } from "./harness";

const SEAL_MODE = process.env.BENCH_SEAL === "1";
const REPORT = process.env.BENCH_REPORT;

describe("forleads bench", () => {
  if (SEAL_MODE) {
    it("reseals the held-out split", () => {
      expect(writeSeal()).toBeGreaterThan(0);
    });
    return;
  }

  const report = runBench();

  if (REPORT) {
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    fs.writeFileSync(REPORT.replace(/\.json$/, ".scorecard.md"), scorecard(report));
  }

  it("registers a grader for every organ and covers each with cases", () => {
    expect(new Set(Object.keys(EVALS))).toEqual(new Set(ORGANS));
    expect(report.coverage.missing).toEqual([]);
    expect(report.cases).toBeGreaterThanOrEqual(100);
  });

  it("holds every organ's bar on dev and held-out", () => {
    const failing = report.rows
      .filter((r) => r.result === "fail")
      .map((r) => `${r.organ}/${r.split} ${r.detail}: ${r.failures.map((f) => `${f.id} (${f.why})`).join("; ")}`);
    expect(failing).toEqual([]);
    expect(benchPassed(report)).toBe(true);
  });

  it("keeps the held-out seal intact and refuses to grade a changed case", () => {
    expect(sealOk()).toMatchObject({ ok: true });
    const target = path.join(BENCH_DIR, "heldout", "opt_out.json");
    const original = fs.readFileSync(target);
    try {
      fs.writeFileSync(target, original.toString().replace("Unsubscribe.", "Call me tomorrow."));
      expect(sealOk().changed).toEqual(["opt_out.json"]);
      const held = runBench().rows.filter((r) => r.split === "heldout");
      expect(held.every((r) => r.result === "UNKNOWN")).toBe(true);
    } finally {
      fs.writeFileSync(target, original);
    }
  });

  it("writes a scorecard that names the held-out rate and the data gaps", () => {
    const card = scorecard(report);
    expect(card).toContain("held-out pass rate");
    expect(card).toContain("data gaps");
    expect(report.gaps.markets.length).toBeGreaterThanOrEqual(25);
  });

  it("does not edit held-out cases together with the code they grade", () => {
    const git = (...args: string[]) => {
      try {
        return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      } catch {
        return null;
      }
    };
    const base = git("merge-base", "HEAD", "origin/main");
    if (!base) return; // no origin/main to compare with (shallow CI checkout)
    const changed = `${git("diff", "--name-only", base, "HEAD") ?? ""}\n${git("diff", "--name-only") ?? ""}`.split("\n").filter(Boolean);
    const introduced = new Set((git("diff", "--name-only", "--diff-filter=A", base, "HEAD") ?? "").split("\n"));
    const held = changed.filter(
      (f) => f.startsWith(".agent/evals/bench/heldout/") && !f.endsWith("SEAL.json") && !introduced.has(f),
    );
    const graded = changed.filter((f) => f.startsWith("src/lib/") && !f.startsWith("src/lib/bench/"));
    expect(held.length > 0 && graded.length > 0 ? { held, graded: graded.slice(0, 5) } : null).toBeNull();
  });
});
