// Forleads bench runner (SRL One Body harness port). Code graders only.
//
//   npm run bench            grade dev + held-out, write the report + scorecard
//   npm run bench -- --seal  reseal the held-out split after a reviewed change
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const seal = process.argv.includes("--seal");
const day = new Date().toISOString().slice(0, 10);
const report = path.join(".agent", "evals", "bench", "reports", `${day}.json`);
const env = { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: "true" };
if (seal) env.BENCH_SEAL = "1";
else env.BENCH_REPORT = report;

const res = spawnSync("npx", ["vitest", "run", "src/lib/bench/harness.test.ts"], { stdio: "inherit", env });
if (!seal && fs.existsSync(report)) {
  const data = JSON.parse(fs.readFileSync(report, "utf8"));
  console.log("\nForleads bench");
  for (const row of data.rows) {
    console.log(`${row.result.padEnd(7)} ${row.organ.padEnd(15)} ${row.split.padEnd(8)} ${row.detail}`);
    for (const f of row.failures) console.log(`        - ${f.id}: ${f.why}`);
  }
  console.log(`\nseal ${data.seal.ok ? "intact" : `CHANGED ${data.seal.changed.join(", ")}`}; ${data.passed}/${data.cases} cases`);
  console.log("\nData gaps (built-in public layers per probe market)");
  for (const m of data.gaps.markets) console.log(`  ${m.market.padEnd(30)} has [${m.covered.join(", ")}] missing [${m.missing.join(", ")}]`);
  console.log(`\nreport ${report}`);
}
process.exit(res.status ?? 1);
