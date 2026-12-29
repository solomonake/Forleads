# Forleads

A map and follow-up tool for real-estate agents. Pick an address, see what is
known about it, and get a draft message to approve.

**[Open the site](https://forleads.vercel.app)** · [Set it up](docs/SETUP.md) · [What is live](docs/STATUS.md) · [Accessibility](ACCESSIBILITY.md)

![A map with a panel of facts about 12 Oak Street, each with a grade and a source](docs/images/evidence-cards.png)

*Practice mode, running on a laptop with no keys. The address and its facts are made up for practice.*

## It says when it does not know

There is no free, worldwide source of correct property prices, so an AI helper
is tempted to guess. Here each fact carries a source and a grade from A to D.
Grade D means "we could not find this", and it is not allowed to carry a value.

Two places check that rule, so a bug in one does not break it:

- the code, in [`validate.ts`](src/lib/evidence/validate.ts)
- the database, in the `evidence_contract` check in [`0001_init.sql`](supabase/migrations/0001_init.sql)

## Nothing sends itself

Every message passes a rules check, then waits for a person. If the check blocks
a message, the database will not let it be approved. Approving the same message
twice writes it once, because each write carries an idempotency key.

## How it works

1. You pick an address on the map.
2. Up to five lookups run: property, imagery, people, market and risk.
3. The results are merged, repeated facts are removed, and each one gets a grade.
4. You add a note, such as "Knocked, no answer".
5. A draft message is written and checked against the rules.
6. You approve it, edit it or drop it. A trace shows why each step happened.

## Run it

You need Node 20 or 22. No keys are needed.

```bash
npm install
npm run dev
```

Open http://localhost:3000, press ⌘K and pick "12 Oak Street". This is practice
mode: the address and its facts are made up.

## Test it

```bash
npm run typecheck
npm test
```

The full suite, CodeQL and a production build run on every pull request.

## Where things are

| Folder | What is in it |
|---|---|
| `src/lib/evidence` | The rule that each fact needs a source, and the grading |
| `src/lib/agents` | The lookups, the message writer and the rules check |
| `src/lib/connectors` | Gmail, Calendar and the others, with the record that stops double writes |
| `src/lib/providers` | Where property, image and address data comes from |
| `supabase/migrations` | Tables, row-level security and the two checks above |

## What is not done

- On December 29, 2026 the live site could not reach its database. The map opens, but nothing that needs sign-in or saved data works. Use practice mode until this line is gone.
- The full signed-in path, from lookup to Gmail draft, has not been checked end to end on the live site.
- Follow Up Boss, Microsoft 365, GoHighLevel and Twilio are switched off.

AI coding agents wrote much of this code at my direction. How they are kept in
check is in [AGENTS.md](AGENTS.md).

## Licence

[MIT](LICENSE)
