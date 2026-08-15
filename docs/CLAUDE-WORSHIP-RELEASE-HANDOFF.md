# Claude Handoff — Worship Duty Release Completion

Last updated: August 13, 2026

## Anthony's instruction

Anthony asked Codex to hand this work off completely to Claude. Claude owns the
remaining release verification, documentation, and legacy-app transition from
this point. Do not restart implementation or repeat gates already closed below.

## Start here

1. Work in `/Users/anthony/Projects/preaching` after reading its closest
   `AGENTS.md`, `docs/HANDOFF.md` fact −1, and
   `docs/PLAN-WORSHIP-DESIGN-FUNCTION.md`.
2. Fetch `origin/main`. The Worship release and its production-boundary hotfix
   are already on `main` at commit `de0b95d`.
3. Preserve Anthony's unrelated, uncommitted Study Rooms work in the primary
   workspace. At handoff time it included modified Rooms code/docs and new
   migration `039`; do not discard, overwrite, stage, or reformat it. Use a
   clean worktree if any code or release-document changes overlap.
4. Use `/Users/anthony/Projects/preaching/docs/PLAN-WORSHIP-DESIGN-FUNCTION.md`
   and this file as the active Worship release record. The older Section 9 row
   saying no production action occurred is historical; the current facts below
   supersede it.

## What is live now

- Production: <https://lvzion.vercel.app/worship>
- Main commit: `de0b95d` (`Block preview routes at production boundary`)
- Release branch: `codex/worship-duty-release`, also at `de0b95d`
- Vercel production deployment:
  `dpl_6w3gHsAgGbtE5reQBgX8g3AgJnsy`
  (`https://lv-preaching-3s74w7xwq-lvzion.vercel.app`), Ready and aliased to
  `https://lvzion.vercel.app`.
- Database migrations `033` through `038` were applied successfully. Production
  schema ledger is ordered through schema version `1038` / migration `038`.
- The public `/demo/worship` implementation was not changed by this work.
- The old Firebase app in `/Users/anthony/Projects/worship-duty-app` has **not**
  been changed yet. Do not redirect it immediately; the plan requires one full
  published schedule cycle in read-only legacy-warning mode first.

## Closed release gates — do not repeat without a concrete reason

- Fresh encrypted backup completed August 10 and verified: 7/7 sources,
  Google Drive mirror verified, and all 82 encrypted files decrypted and
  contained data. Restore self-test passed with 342 foreign-key checks.
- Production migration verification: 39 ordered ledger entries, latest
  `038_worship_twelve_month_history.sql`; Worship tables without RLS: zero;
  browser-role table grants: zero.
- Full controlled Vitest suite after the hotfix: 64 files passed, 1 skipped;
  524 tests passed, 3 skipped.
- Non-incremental TypeScript, ESLint, production build, service-worker parse,
  focused Worship browser journeys, and diff checks passed.
- 50 simultaneous local production requests: zero errors; baseline p95 59 ms,
  load p95 194 ms, max 194 ms.
- Three stale release tests were repaired in commit `202d7d1`:
  frozen public-schedule clock, correct open-position Auto Assign assertion,
  and isolated preview-deploy artifact preparation.
- A critical production preview leak was found after the first deployment and
  fixed in `de0b95d`. Every preview/direction family now has a request-boundary
  empty 404 plus page-level defense in depth. Live verification on all 11
  current routes returned HTTP 404, zero-byte body, and
  `Cache-Control: private, no-store, max-age=0`.
- Independent release review iteration 6 passed the boundary hotfix: 40/40
  focused policy/proxy tests, lint, host-spoofing checks, descendant matcher
  coverage, and no real/demo route regression.
- New production deployment error-log scan found no error logs after the live
  probes.
- Signed-out live checks passed: `/signin` shows the current username-or-email
  plus password form; `/api/worship/revision` and
  `/api/worship/calendar-export` return 401.
- `npm audit --omit=dev` recorded one high transitive nanoid advisory and one
  moderate Next/PostCSS source-map advisory. No critical advisory was present.
  Anthony permits documented noncritical findings; do not broaden this release
  into a Next/toolchain upgrade unless new evidence makes it critical.

## Remaining required work

### 1. Complete Anthony-only authenticated live verification — COMPLETE (2026-08-13)

Anthony signed in to <https://lvzion.vercel.app/signin?returnTo=/worship> in a
Claude-controlled Browser pane on 2026-08-13, against production commit
`de0b95d`. Full evidence is reconciled into
`docs/PLAN-WORSHIP-DESIGN-FUNCTION.md` Section 9's 2026-08-13 Build log row.
Summary: member Schedule/My Duties/More rendered correctly with correct
invitation-aware empty/gated states; authenticated calendar export and the full
calendar-feed create/replace/revoke lifecycle passed on Anthony's account only;
15-second revision polling held cadence; administrator/coordinator Manage
readiness, Lobby department workspace, and unified Songs opened correctly;
Worship-context Support routing was confirmed without a real send; zero console
errors and zero Vercel production runtime errors in the last 24 hours. No
production assignment was created, changed, or published.

Two limitations were recorded, matching what this handoff anticipated:

- Anthony's account has no linked roster duty, so duty detail and populated My
  Duties/history could not be exercised live; their empty/gated states rendered
  correctly. Roster linking is a coordinator action.
- The self-only test alert/push could not run in the embedded Browser pane — it
  denies Notification permission there. The app degraded gracefully (clear
  inline message, zero console errors, service worker active). Anthony should
  run the ~2-minute test-alert check himself, on his phone, to verify actual
  push delivery.

### 2. Close release documentation — COMPLETE (2026-08-13)

Updated the Worship plan Build log, this file, `docs/HANDOFF.md`,
`docs/UI-QUALITY-REPORT.md`, and the worktree `README.md` to record the
2026-08-13 live verification, its two limitations, and the two Anthony-approved
findings below. `docs/USER-MANUAL.md`, `docs/HOSTING-DECISION.md`, and
`docs/DESIGN.md` were checked; only the User Manual's "not live yet" Worship
callout was stale and has been corrected. Concurrent Rooms edits were
preserved; this work was done in the `worship-release-close` worktree.

### 3. Put the old Firebase Worship app into legacy read-only mode — OPEN, the only remaining work

Only after the new live journeys pass:

1. Read `/Users/anthony/Projects/worship-duty-app/AGENTS.md` and its handoff.
2. Follow the `lv-zion-firebase-apps` safety skill because multiple apps share
   Firebase infrastructure.
3. Disable member/editor writes, notifications, and Sheet sync in the old app.
4. Add a prominent legacy warning linking to
   <https://lvzion.vercel.app/worship>.
5. Verify and deploy only the old Worship app's intended Firebase targets.
6. Record the start date/service cycle. Keep it read-only for one complete
   published schedule cycle; redirect only after that cycle, not now.

## Accepted risks and boundaries

- Anthony is the only preview tester; representative-member usability remains
  explicitly unverified.
- No runtime UI fallback or rehearsed rollback was approved. Recovery rests on
  the verified encrypted backup and ordinary source/deployment history.
- Documented noncritical issues may ship with Anthony's approval.
- Dark mode has no separately approved Figma reference.
- Service cancellation remains outside the designed coordinator workflow.
- Never expose credentials, calendar tokens, private notes, scheduling details,
  or browser/session storage in logs or handoff documents.

### Documented noncritical findings — approved by Anthony, 2026-08-13

Found during live verification; Anthony approved shipping with both documented
rather than blocking release. Fix in a follow-up task.

1. **Manage readiness overlay Close button unreachable.** The "Close readiness
   overview" button renders underneath the fixed LV Zion app navigation (button
   top ≈20px vs. nav bottom ≈57px) at both 460px and 1280px widths; tapping it
   actually hits the "Rooms" nav link and navigates to Study Rooms instead.
   Escape does not dismiss the overlay either. Workaround: use "Open workspace"
   to proceed into the department workspace. Not an auth/privacy issue.
2. **Songs "Your presider duties" over-lists.** For Anthony's account, which has
   no presider duties, this personal-label list shows "Plan songs" links for
   every service since July — likely an administrator-view mislabeling rather
   than a scoping bug. Authorization itself is correct for an administrator;
   there is no data leak.

## Suggested first message to Anthony

> I have the complete Codex handoff. The new Worship Duty release and preview
> security hotfix are already live; the only immediate gate is authenticated
> verification in a browser session I can control. I will preserve your active
> Study Rooms work and will not alter production assignments to create test
> data.

