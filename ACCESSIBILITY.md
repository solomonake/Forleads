# Accessibility

Forleads is a map-based CRM for real-estate agents: you search an address, AI scouts gather cited evidence about it, and you review and approve outreach drafts before anything is sent. We aim for WCAG 2.2 Level AA across the web app. That is a goal we are working toward, not a claim that the app conforms today.

## Where things stand

Last reviewed: 2026-11-29.

This review was a code read of `src/app/` and `src/components/`, contrast ratios computed from the theme tokens in `src/app/globals.css`, a read of the existing axe and Playwright checks, and a fetch of the rendered text of https://forleads.vercel.app (the raw HTML could not be fetched, so the live check confirmed only the page title, the viewport setting and the visible navigation labels). No screen reader testing has been done. No full keyboard-only pass of the signed-in flow (scout pass, note, draft, approve) has been done, and the automated axe checks do not reach that flow because it needs Google sign-in.

## Supported environments

- Desktop web is the primary target. The layout has breakpoints at 1100px, 720px and 520px (`src/app/globals.css`), and the nav rail turns into a bottom bar on small screens.
- No `browserslist` is set, so Next.js 15 defaults apply. The map needs WebGL (MapLibre GL).
- Automated tests run only in Chromium: desktop at 1280 by 800 and 1280 by 560, and one phone-sized check at 390 by 844 (`playwright/demo.spec.ts`, `playwright/a11y.smoke.ts`). Firefox, Safari and real mobile devices have not been tested.
- Input methods: mouse and keyboard on desktop. Touch has not been tested on a device.
- Assistive technology: none tested.

## Known limitations

Ordered by impact.

1. **Keyboard users cannot close the "Why this happened" trace panel.** It has no close button and no Escape handler; it closes only on a mouse click outside the panel (`src/components/AgentTraceDrawer.tsx:63-64`). Workaround today: none from the keyboard; reload the page.
2. **Pop-up panels do not behave as dialogs.** The draft review tray, the connector credential form, the phone prompt and the trace panel have no `role="dialog"`, do not move focus into themselves, do not keep focus inside, do not close on Escape and do not return focus when closed (`src/components/ReviewTray.tsx:170`, `src/components/ConnectorHub.tsx:455`, `src/components/AccountBar.tsx:119`, `src/components/AgentTraceDrawer.tsx:63`). Screen reader and keyboard users may not know a panel opened and can tab into the page behind it. Workaround: the review tray and credential form have Cancel or Close buttons at the end of the panel.
3. **Source citations and the "Why?" link on evidence cards are low contrast.** `--text-muted` (#5e6b7e) on the card background `--surface-2` (#1a2230) is 2.95:1, below the 4.5:1 needed for text (`src/app/globals.css:14`, used at lines 985, 1014 and 1345 among 18 uses). This is the text that shows where each claim comes from. Workaround: browser zoom or a high contrast mode.
4. **Primary buttons may be hard to read.** White text on the brand gradient runs from 2.57:1 (on #8b9aff) to 4.28:1 (on #5d6df0), so the label fails 4.5:1 across the whole button (`.btn.primary` at `src/app/globals.css:1423`, `.minibtn.primary` at line 1692). axe does not measure text on gradients, so CI does not catch this.
5. **Success messages are not announced and disappear after about 3 seconds.** The toast gets `role="alert"` only for errors; confirmations such as a logged note or an approved draft have no live region (`src/components/MapWorkspace.tsx:1096-1099`, timeout at lines 250-252). There is no `aria-live` anywhere in `src/`. Evidence cards that stream in after a search are not announced either.
6. **Four form fields have no label, only placeholder text:** the address search (`src/components/MapWorkspace.tsx:661`), the field note box (`MapWorkspace.tsx:1019`), the phone number prompt (`src/components/AccountBar.tsx:126`) and the draft edit box (`src/components/ReviewTray.tsx:209`). The other 13 visible field elements in the code are labelled.
7. **The field note box shows no focus indicator.** Its outline is removed (`src/app/globals.css:1123`) and nothing replaces it. Contact editor and credential inputs also drop the outline and rely only on a border colour change (`globals.css:710-713`, `844-846`).
8. **Errors are not linked to their fields.** The credential form error has no `role="alert"` and no field uses `aria-invalid` or `aria-describedby` (`src/components/ConnectorHub.tsx:494`). Search status messages ("Searching", "No suggestions") sit inside the `listbox` as non-option elements and are not announced (`MapWorkspace.tsx:697-720`).
9. **The account notice is dismissed by clicking a `div`,** which keyboard users cannot reach (`src/components/AccountBar.tsx:113`).
10. **No skip link.** The six-button nav rail comes before `<main>` on every view (`src/app/page.tsx:47-67`). Impact is low because the rail is short.
11. **The map itself is pointer-driven.** Keyboard and screen reader users can do the same job through address search (Cmd or Ctrl+K focuses it), but panning and picking points on the map canvas are not keyboard operable.

## What already works

- `<html lang="en">` is set and the page has a title (`src/app/layout.tsx`); the title served at forleads.vercel.app matches the one in that file.
- Pinch zoom is allowed: no `maximum-scale` or `user-scalable=no` (`src/app/layout.tsx`), and a smoke test enforces it.
- Landmarks: `<nav aria-label="Main">` and `<main>`; every view has one `h1`, and the current nav item has `aria-current="page"` (`src/app/page.tsx`).
- The address search is a combobox with arrow key, Enter and Escape handling (`MapWorkspace.tsx:661-688`).
- Icon buttons on the map tools, the note send button and the toast dismiss have accessible names.
- `prefers-reduced-motion` turns off card, panel and beacon animations (`globals.css:2323`), and the card stream skips its delay in JavaScript.
- Main text (#e8edf4 on #0a0e14) is 16.4:1 and secondary text (#9aa7b8) is 6.5:1 or better on every surface.
- The contact editor labels every field.

## Expectations for contributors

These apply to people and coding agents changing anything under `src/app/` or `src/components/`.

- Tab through every screen you changed. Every control must be reachable, show a visible focus ring, and work with Enter or Space. Anything that opens over the page must close with Escape and hand focus back.
- Give every input a visible label or an `aria-label`; placeholder text is not a label.
- Check contrast of any new colour pair against 4.5:1 for text and 3:1 for icons and borders. Do not put white text on `--grad-brand` without checking both ends of the gradient.
- Announce async results (toasts, loaded cards, errors) with `role="status"` or `role="alert"`.
- Run before opening a PR: `npm run lint` (Next's core web vitals config, which includes a few jsx-a11y rules), `npm test`, then `npm run build` and `npm run smoke:map`. The smoke run includes `playwright/a11y.smoke.ts`, which runs axe (WCAG 2.0 to 2.2 A and AA plus best practice) on `/privacy`, `/terms`, every nav tab and the signed-out lead rail, and fails on serious or critical violations. CI runs all of these (`.github/workflows/ci.yml`).
- If your change touches the signed-in flow, say in the PR that axe does not cover it and describe what you checked by hand.

## Reporting a barrier

Open an issue in this repository and add the `accessibility` label. You do not need to tell us about any disability, and screenshots are optional.

Details that help:

- what you were trying to do and on which screen (for example "approving a draft in the review tray")
- what happened and what you expected
- browser and version, operating system, and device
- any assistive technology or setting you use (screen reader, zoom level, keyboard only, high contrast, reduced motion)

## How we respond

Forleads is maintained by one person, so these are realistic targets:

- We acknowledge new accessibility issues within 5 business days.
- Barriers that stop someone from completing a task (searching, reviewing a draft, approving) are triaged first.
- We keep the issue updated as work moves and link the fix when it ships.
- We ask the reporter to confirm the fix works for them before closing.

## Ownership

This statement is maintained by the repository owner, SRL Studio. It is reviewed whenever UI changes ship and at least every 6 months.
