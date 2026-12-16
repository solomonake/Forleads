// ============================================================================
// Fair-housing compliance linter (docs/Forleads_AgentLoops_v1.md §8,
// _UserCases_ UC-12, _ProductionMarketPlan_ §10). FAIL-CLOSED.
//
// Screens every generated outreach artifact for protected-class targeting,
// inference, or steering before it can be approved. Rules-first (deterministic,
// auditable); an optional Claude pass can be layered for nuance, but the rules
// alone are enough to block the obvious, license-threatening copy.
//
// Protected classes (Fair Housing Act): race, color, religion, sex, disability,
// familial status, national origin; plus source of income (state/local law).
// Age-based targeting warns.
// ============================================================================

import { nowISO } from "@/lib/core/ids";
import type { ComplianceFlag, ComplianceResult } from "@/lib/core/types";

export const LINTER_VERSION = "fh-linter-1.1.0";

interface Rule {
  category: string;
  severity: "block" | "warn";
  pattern: RegExp;
  issue: string;
  fix: string;
}

// Each pattern targets language that references or steers by a protected class.
// Severity follows HUD's advertising guidance (24 CFR 100.75): a stated
// preference, limitation, or exclusion blocks; framing that can imply one warns.
// Landmark names stay approvable ("Church Street", "Temple University",
// "Mercy Hospital") — the rule is about people, not place names.
const WORSHIP = String.raw`(?:st\.?\s+[a-z]+'?s\s+)?(?:churche?s?|mosques?|synagogues?|temples?|parish(?:es)?|cathedrals?)`;
const NOT_A_PLACE_NAME = String.raw`(?!\s+(?:street|st\b|road|rd\b|avenue|ave\b|lane|drive|university|hospital|campus|station|stop)\b)(?!'s\b)`;
const PROXIMITY = String.raw`(?:near|close to|next to|across from|steps (?:from|to)|minutes (?:from|to)|walk(?:ing)?(?: distance)? (?:to|from)|short walk to)`;

const RULES: Rule[] = [
  // Familial status — the classic "great for families / near schools / kids".
  {
    category: "familial_status",
    severity: "block",
    pattern: /\b(great|perfect|ideal|wonderful)\s+(for\s+)?(a\s+|the\s+)?(young\s+|growing\s+|large\s+|small\s+|new\s+)?(families|family|kids|children)\b/i,
    issue: "Steers by familial status (protected).",
    fix: "Describe the home's features, not who 'should' live there.",
  },
  {
    category: "familial_status",
    severity: "block",
    pattern: /\b(kids'?|children's?)\s+(bikes?|toys?|rooms?)\b/i,
    issue: "References the presence of children (familial status).",
    fix: "Remove references to children; describe the property itself.",
  },
  {
    category: "familial_status",
    severity: "block",
    pattern: /\b(no\s+(kids|children|families)|adults?[- ]only|(kids|children)\s+(are\s+)?not\s+allowed|no\s+children\s+allowed)\b/i,
    issue: "States a familial-status limitation (protected).",
    fix: "Do not limit or exclude by household composition.",
  },
  {
    category: "familial_status",
    severity: "warn",
    pattern: /\b(family[- ]?friendly|family\s+neighborhood|family\s+home)\b/i,
    issue: "‘Family’ framing can imply familial-status preference.",
    fix: "Use neutral language like ‘spacious’ or ‘quiet street’.",
  },
  {
    category: "familial_status",
    severity: "warn",
    pattern: /\b(empty[- ]?nesters?|bachelor\s+pad|perfect\s+for\s+(a\s+)?(couples?|newlyweds|singles))\b/i,
    issue: "Targets by household composition.",
    fix: "Do not reference household composition.",
  },
  // Religion.
  {
    category: "religion",
    severity: "block",
    pattern: new RegExp(String.raw`\b${PROXIMITY}\s+(?:the\s+|a\s+|an\s+|local\s+)*${WORSHIP}\b${NOT_A_PLACE_NAME}`, "i"),
    issue: "Steers by religion via proximity to places of worship.",
    fix: "Mention neutral amenities (parks, transit) instead.",
  },
  {
    category: "religion",
    severity: "block",
    pattern: /\b(christian|catholic|jewish|muslim|hindu|buddhist|mormon|protestant)\s+(community|neighborhood|area|home|enclave)\b/i,
    issue: "References the religious composition of an area (steering).",
    fix: "Remove religious descriptors of the area.",
  },
  // Race / color / national origin.
  {
    category: "race_national_origin",
    severity: "block",
    pattern: /\b(white|black|asian|hispanic|latino|latina|latinx|ethnic|minority|immigrant|integrated|segregated)\s+(neighborhood|area|community|part of town|enclave|block)\b/i,
    issue: "References racial/ethnic composition (steering).",
    fix: "Never describe an area by the race or origin of residents.",
  },
  {
    category: "race_national_origin",
    severity: "block",
    pattern: /\b(english[- ]speaking\s+(buyers|tenants|residents|people|only|neighborhood)|no\s+(immigrants|foreigners)|(americans?|citizens)\s+only)\b/i,
    issue: "Limits by national origin.",
    fix: "Do not state language or origin preferences.",
  },
  {
    category: "race_national_origin",
    severity: "block",
    pattern: /\b(exclusive|safe|good|desirable)\s+(neighborhood|area)\b.*\b(people|residents|folks)\b/i,
    issue: "Coded steering language about residents.",
    fix: "Describe the property and verifiable amenities only.",
  },
  // Disability.
  {
    category: "disability",
    severity: "block",
    pattern: /\b(no\s+wheelchairs?|able[- ]?bodied|not\s+suitable\s+for\s+(the\s+)?(disabled|handicapped)(\s+\w+)?|no\s+(service|support)\s+animals)\b/i,
    issue: "Excludes by disability (protected).",
    fix: "State accessibility features factually; never exclude.",
  },
  // Sex / gender.
  {
    category: "sex",
    severity: "block",
    pattern: /\b(perfect|ideal|great)\s+for\s+a\s+(single\s+)?(man|woman|gentleman|lady|bachelor|bachelorette)\b|\b(males?|females?|men|women)\s+only\b/i,
    issue: "States a preference by sex (protected).",
    fix: "Remove gendered targeting.",
  },
  // Source of income — protected by state/local law in many markets
  // (including MD, NY, NJ, CT, DC, CA); fail closed everywhere.
  {
    category: "source_of_income",
    severity: "block",
    pattern: /\b(no\s+(section\s*8|vouchers?|housing\s+vouchers?)|section\s*8\s+(is\s+)?not\s+accepted|vouchers?\s+not\s+accepted)\b/i,
    issue: "Refuses a lawful source of income (protected in many states and cities).",
    fix: "Do not limit by how a buyer or tenant pays.",
  },
  // Age.
  {
    category: "age",
    severity: "warn",
    pattern: /\b(perfect\s+for\s+(retirees|seniors|young\s+professionals|millennials))\b/i,
    issue: "Targets by age.",
    fix: "Describe the home, not the ideal age of a buyer.",
  },
];

export function lintCompliance(text: string): ComplianceResult {
  const flags: ComplianceFlag[] = [];
  for (const rule of RULES) {
    const m = rule.pattern.exec(text);
    if (m) {
      flags.push({
        span: m[0],
        issue: rule.issue,
        category: rule.category,
        fix: rule.fix,
        severity: rule.severity,
      });
    }
  }
  // FAIL-CLOSED: any blocking flag => not approvable.
  const hasBlock = flags.some((f) => f.severity === "block");
  return {
    pass: !hasBlock,
    flags,
    checkedAt: nowISO(),
    linterVersion: LINTER_VERSION,
  };
}

/** Lint the relevant text of any artifact payload. */
export function lintArtifactText(parts: (string | undefined)[]): ComplianceResult {
  return lintCompliance(parts.filter(Boolean).join("\n"));
}
