# What is live and what is not

Moved here from the README on December 29, 2026. The [README](../README.md) has the short version, and
[SETUP.md](SETUP.md) has the full setup.

## Live in production vs demo-only

What https://forleads.vercel.app does when its database is up, from the
2026-11-07 audit and the `/api/health` report. On 2026-12-25 `/api/health`
answered 503 because the database could not be reached, and it still did on
2026-12-29, so nothing that needs
saved data works on the live site until that is fixed. "Demo-only" means it runs in
local mock mode (`npm run dev`) and is **not** what a production user gets.

| Feature | Production (live site) | Demo / mock only |
|---|---|---|
| Map, fly-to, aerial toggle | **Live** (OpenFreeMap + Esri, keyless) | same |
| Address search | **Live.** Public Photon typeahead, Nominatim for a single Enter lookup | mock gazetteer ("12 Oak Street" is a mock address; live it matches places in New York and Sydney) |
| Scout pass (evidence cards) | **Live, after Google sign-in only.** Signed out, research shows a sign-in panel | runs signed out (demo writes allowed in `next dev`) |
| Property facts | **Live.** OSM building tags (A only when the building outline contains the point, else C) plus the built-in open-data catalog (about 23 official datasets: US, CA, UK, FR) | deterministic OSM-style facts |
| Market comps / assessed value | **Live where the catalog covers the point** (official sales and assessment registers). Elsewhere an honest D gap | D card "no comps in free tier" |
| Street imagery | **Live** (Mapillary) if `MAPILLARY_TOKEN` is set; `/api/health` → `capabilities.imagery` says which | mock vision captions |
| Flood / violations risk | **Live.** FEMA NFHL, EA flood, city violation feeds | mock risk |
| People / owner data | Never: always a D gap ("not public data") | same |
| Drafts, classifier (Claude) | **Live only if** `capabilities.agent.status` is `live`; `configured_no_key` means templates | deterministic templates |
| Gmail drafts, Calendar holds | **Live via the user's Google OAuth.** Not yet verified end-to-end in production | labeled mock writes |
| Follow Up Boss | **Blocked** until Forleads is registered with FUB | labeled mock |
| Microsoft 365, GoHighLevel, Twilio | **Blocked** (safety gates not shipped) | labeled mock |
| Zapier | Not connected | labeled mock |
| Automations, Reports | **Live** for signed-in data; nightly cron needs `CRON_SECRET` | works on demo data |
| Mock connector writes | **Refused** in production (`productionPolicy.mockConnectorWritesAllowed: false`) | allowed |

"Live" means production runs the real provider code path. The audit verified
only geocoding and the persistence read path end to end; the signed-in loop
(scout pass → note → draft → approve → Gmail draft) has not been verified in
production yet.

`/api/health` reports `modes` (the effective mode per provider), `capabilities`
(per-path status and key presence, never values) and `degraded` (what was asked
for but can't run). A post-deploy smoke checks it after every production deploy
(`.github/workflows/post-deploy-smoke.yml`).

## Capability posture: configuration is not proof

| Capability | Mock (default, $0) | Live (add env) |
|---|---|---|
| Map + fly-to + beacons | ✅ OpenFreeMap dark vector style + Esri aerial (keyless) | same; provider is one constant in `src/lib/map/basemap.ts` |
| Geocode autocomplete | ✅ global gazetteer | Production default `photon`: public Photon suggests as you type, public Nominatim only resolves an Enter with no suggestion (≤1 req/s), cached 24 h and rate limited. Self-host both with `FORLEADS_GEOCODER=photon-nominatim` |
| Property facts | ✅ deterministic OSM-style | `FORLEADS_PROPERTY_PROVIDER=osm` (Overpass) |
| Imagery | ✅ mock vision captions | `MAPILLARY_TOKEN` |
| Scouts/Reducer/Composer/Compliance | ✅ deterministic | `FORLEADS_AGENT_MODE=live` + `ANTHROPIC_API_KEY` |
| Gmail draft | ✅ labeled mock | `GOOGLE_*` OAuth → real `drafts.create` (MIME/base64url ready) |
| Google Calendar | ✅ labeled mock | verified Google OAuth → real events |
| Follow Up Boss | ✅ labeled mock | registered FUB system + tenant key + identity test + exact-match sync; notes/tasks only |
| GoHighLevel / Twilio | ✅ labeled mock | blocked from onboarding until contact/consent safety gates ship |
| Zapier outbound | ✅ labeled mock | single-environment `ZAPIER_WEBHOOK_URL`; tenant routing still required for multi-tenant use |
| Persistence | ✅ in-memory | `FORLEADS_PERSIST=supabase` + `SUPABASE_*` |

See `.env.example` and [operator-setup-guide.md](operator-setup-guide.md). The **Settings** screen
separates blocked, configured, identity-verified, and capability-ready states;
key presence alone never proves a working integration.

## Practice-mode walkthrough

**This walkthrough is mock mode** (`npm run dev` → http://localhost:3000). The
addresses and the D-grade market card below come from the mock providers.

**Live example (production):** sign in with Google at
https://forleads.vercel.app, then search "22125 Clarksburg Rd, Clarksburg, MD".
Montgomery County, MD is in the open-data catalog, so official records can
ground the cards. Signed out, you get the sign-in panel instead of a scout pass.

1. **The main path.** ⌘K → pick "12 Oak Street" (mock address) → watch it fly in while cards stream. Add note "Knocked, no answer" → draft writes itself → open "Why?" → Approve.
2. **Grounding honesty.** Note the **Market → grade D** card ("no comps in free tier", mock mode). That's the point: it never fakes a number.
3. **Compliance fail-closed.** The quick-note "Knocked, no answer" includes "kids' bikes", and the composer strips it (see the Trace's *Excluded*). Try drafting copy with "great for families" and watch it get **blocked**.
4. **Idempotency.** Approve the same draft from the Review Tray and again from Approvals. The second write is `deduped`.
5. **Loops + report.** Automations → pick the lead → "Run now" on No-contact → check Approvals → Reports metrics update.
