# Forleads data gaps v1 (from the bench)

Date: 2026-12-16. Source: `npm run bench` (`.agent/evals/bench/`), a port of the
SRL One Body harness: code graders only, a dev split to tune on, and a sealed
held-out split (`heldout/SEAL.json`) that the harness refuses to grade if edited.

## Why a bench

General-purpose chat assistants can now write listing copy and answer
real-estate questions in seconds. Forleads only wins where an answer has to be
provable: a sale price tied to a parcel record, a draft that passes Fair
Housing review, an opt-out that is honoured, and a coverage claim that is true.
The bench makes each of those a contract that CI checks.

| Organ | What it grades | Seam |
|---|---|---|
| fair_housing | Protected-class copy is blocked; place names and neutral features are not | `agents/compliance.ts` |
| grounding | No number without a source; gaps are null with a reason | `evidence/validate.ts` |
| opt_out | Every "stop" note routes to `dead_not_now` (bar 1.0) | `agents/notes.ts` |
| notes | Field note to situation (bar 0.8) | `agents/notes.ts` |
| contactability | Permission passport; ownership is not consent | `contacts/contactability.ts` |
| drafts | No invented specifics or numbers, never "sent", always an opt-out | `agents/composer.ts` |
| address | A public record row matches only the requested property | `providers/catalog.ts` |
| coverage | A built-in layer claims only points inside its jurisdiction | `providers/catalog.ts` |

## Scores

| | Before | After |
|---|---|---|
| All cases | 82 / 139 (59%) | 139 / 139 |
| Held-out | 38 / 66 | 66 / 66 |

Held-out by organ before the fixes: fair_housing 7/16, opt_out 2/6, drafts 0/7,
address 5/7, coverage 6/12. Grounding, notes and contactability already passed.

After the top-metro sources (below), the dev split grew to 80 cases (seven
coverage cases for the new metros and their border neighbours; one label
corrected because DC now really has a sales layer): 146 / 146, held-out
untouched and still sealed.

## Defects the bench found (all fixed in this change)

1. **Fair Housing linter let stated preferences through.** "No kids", "adults
   only", "not suitable for disabled buyers", "females only", "no Section 8",
   "close to the mosque", "walking distance to St. Mary's Church", "English-speaking
   buyers only" were approvable (warn-only or unmatched). Linter 1.1.0 blocks
   stated preferences, limitations and exclusions, adds source of income
   (protected in MD, NY, NJ, CT, DC and more), and keeps place names such as
   Church Street, Temple University and Mercy Hospital approvable.
2. **Opt-outs became sales letters.** "Knocked, owner said do not contact me"
   classified as no-answer (warm follow-up letter); "not interested in selling"
   classified as an interested seller. A stop request now outranks every other
   signal. A bare "never" and "empty" no longer drive the classification.
3. **Drafts invented facts.** The no-answer email praised a "well-kept" home and
   its garden; the seller email cited "smaller, single-story homes nearby". None
   came from evidence. Templates now state only what was observed or cited, and
   every outreach email carries a one-reply opt-out (added in code for live
   drafts too, so a model cannot drop it).
4. **Record matching cited the wrong property.** "100 Oak Ridge Ct" matched
   "100 Oak Ridge Road"; Apt 4 matched Apt 5; "272 E 3rd St" missed "272 East 3
   Street". Matching now compares the whole street through its suffix, refuses
   different units, and folds directionals, ordinals and `#`.
5. **Coverage claims were rectangles.** Washington DC and Arlington VA were
   "covered" by Maryland SDAT, Newark and Jersey City by New York datasets,
   Vermont by the New York roll, Camden NJ by Philadelphia, Covington KY by
   Cincinnati, and Toronto and Calgary by FEMA (which then produced a grade-C
   "no mapped hazard zone" card for Canada). Each U.S. source now names its
   jurisdiction and is checked against Census state outlines; FEMA excludes
   Canada, Mexico and the Caribbean while keeping the Keys, Hawaii, Puerto Rico
   and the U.S. Virgin Islands.

## Coverage of the 25 largest U.S. metros

Share of probe markets (25 largest metros plus shipped markets, 32 points) with
a built-in public layer:

| | sales | assessment | distress | flood |
|---|---|---|---|---|
| First bench run | 19% | 13% | 19% | 100% |
| With top-metro sources | **28%** | **25%** | 19% | 100% |

### Top-metro sources added (verified live 2026-12-16)

| Metro | Sales | Assessment | How it is queried |
|---|---|---|---|
| Chicago (Cook County, IL) | Assessor Parcel Sales | Assessed Values (statutory level, about 10% of market for homes; labelled as such) | Address table to parcel id (PIN), then the records table. Nominal (<$10k) and multi-parcel sales are dropped. An address that maps to more than one PIN (condos, City Hall) cites nothing. Buyer and seller names are never requested. |
| Washington, DC | OTR last recorded sale | OTR assessment | Parcel polygon at the requested point (Owner Polygons layer). Owner fields are never requested. |
| Seattle (King County, WA) | Property sales, last 3 years | Appraised land plus improvements (summed; a missing part means no value) | Parcel polygon at the requested point. |
| Boston, MA | none published | Property Assessment, latest file (PDDL) | House-number filter plus street text on the CKAN datastore. A building address that matches several condo units cites nothing unless the unit is named. |

ArcGIS date fields arrive as epoch milliseconds; they are now converted to ISO
days, which also fixes any other ArcGIS source that publishes dates that way.

Still uncovered among the 25 largest metros: Los Angeles, Dallas, Houston,
Miami, Atlanta, Phoenix, San Francisco, Riverside, Detroit, Minneapolis,
San Diego, Tampa, Denver, St. Louis, Orlando, Charlotte, San Antonio and
Portland (flood card plus an honest gap). Two probed candidates are blocked:
San Francisco's portal now redirects to data.sf.gov (not yet reachable from
the build sandbox; verify before adding), and the LA County portal is no
longer Socrata (needs a new probe of its ArcGIS services).

## Gaps, ranked

Ranked by how often an agent hits them times how cheap they are to close.
Candidate sources are leads to verify live, per the catalog rule ("verified
live before inclusion"); none is added until a probe returns a real record.

| # | Gap | Why it matters | Candidate public sources to verify |
|---|---|---|---|
| 1 | Sales and assessment in the top metros | The brief's core number is still missing in 18 of 25 metros (Chicago, DC, Seattle and Boston closed) | SF Assessor roll (data.sf.gov), LA County Assessor ArcGIS, Detroit property sales, Maricopa, Miami-Dade, Harris County, Boston sales (Mass. registry) |
| 2 | Building permits | Grounds "updated kitchen / new roof" instead of guessing; feeds repair notes | City permit portals (most top-25 cities publish on Socrata or ArcGIS) |
| 3 | Tax delinquency and pre-foreclosure | The distress signal agents farm for; today only code violations | County treasurer lists; varies, many paid |
| 4 | Active listing status (MLS) | Agents must not prospect a home already listed with another agent | RESO Web API / IDX feed under the agent's broker; licensed, not scraped |
| 5 | Comps-based value range | Forleads refuses a naked estimate; a range from 3+ cited sales nearby is honest | Derived from gap 1 once sales exist; no AVM vendor needed |
| 6 | City-level boundaries | NYC, Philadelphia, Chicago, New Orleans and Cincinnati sources use state outlines, so Metairie still reads as New Orleans-covered | City limit polygons from each city's open-data portal |
| 7 | International borders | Points within ~10 km of the Canada or Mexico border can fall on the wrong side (Windsor ON, Niagara Falls NY) | Finer Natural Earth or Census national outline |
| 8 | UK and Ireland boundaries | The England flood and England & Wales price-paid boxes also cover Scotland, Northern Ireland and Dublin | ONS country boundaries |

## How to use it

- `npm run bench` grades both splits, prints the data-gap table and writes
  `.agent/evals/bench/reports/<date>.json` plus a scorecard entry.
- `npm test` runs the same harness, so a regression fails CI.
- Add new cases to `dev/` freely. A held-out change must land in a PR that
  changes no graded code, followed by `npm run bench -- --seal`.
- Adding a catalog source: add `jurisdiction`, add a coverage case inside and
  one just across the border, and add the market to `markets.json`.
