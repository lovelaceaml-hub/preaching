# LV Zion shared app — Codex handoff
Date: July 31, 2026 · Prepared by Claude · Status: **SUPERSEDED — closed August 6, 2026**

> ## ⛔ This handoff is finished. Do not work from it.
>
> **The current plan is `/Users/anthony/Projects/preaching/docs/PLAN-SIMPLE-SIGNIN-STEPS.md`**
> — the remaining work in 14 small steps, written August 8, 2026 for a Codex
> handoff (Sol orchestrating, Luna working, Terra reviewing).
>
> **The session-start briefing is `/Users/anthony/Projects/preaching/docs/HANDOFF.md`** —
> read fact −1 at the very top of it first.
>
> **For the current compact release contract, read
> `/Users/anthony/Projects/preaching/docs/CURRENT-CONTRACT.md`.** This file is
> not a current operator guide.
>
> ⚠️ **The single most misleading thing in this file:** it says members sign in
> with a username and a six-digit PIN and that coordinators and administrators use
> passkeys. **That has been false since the evening of August 7, 2026.** Sign-in is
> now one form — username *or* email, plus a password — for everyone,
> administrators included. Passkeys, PINs, magic-link sign-in and every step-up
> ceremony were removed from the UI and the routes.
>
> This file was written to run **Section 9 of a plan that is now two plans ago**
> (`/Users/anthony/.claude/plans/pick-up-this-plan-ancient-blossom.md`, closed).
> It is kept only for its handoff review log — the 45 questions and their answers —
> which is still useful history.
>
> Five things this file states that are **no longer true**:
>
> 1. It names **two** modules. There are **three**: Worship Duty (`/worship`),
>    Preaching Companion (`/partner`), and Study Rooms (`/rooms`).
> 2. It says the production database has **no off-site backup**. It has one —
>    nightly since August 1, 2026, with a **restore rehearsal that PASSED** that day.
>    See `/Users/anthony/Projects/church-data-backup/docs/RESTORE-REHEARSAL.md`.
>    Remaining work item 4 below is therefore **done**, not open.
> 3. It says the home page shows the modules "Available now" and that sign-in works.
>    The site has been in **deliberate public-demo mode** since August 1, 2026:
>    `/worship`, `/partner`, and `/rooms` all `307` to `/demo/*` and member sign-in is
>    off. This is an owner decision, not a fault, and it ends when easier sign-up ships
>    (Section 10 of the current plan).
> 4. Production schema is **`1026`**, not `1025`.
> 5. It says all six rosters contain **zero entries**. They were loaded on
>    **August 6, 2026** — 49 members across five departments (Media is 0 because the
>    Sheet lists none). The "Partial" rows this file deferred in Remaining work item 2
>    are now settled: see the last line of the review log below.

## What this project is

The LV Zion church's one shared app: **Worship Duty** (service schedule, duty
assignments, a Google Sheet the app maintains), **Preaching Companion**
(contacts, partner scheduling), and **Study Rooms** (room reservations and the lobby
TV display), behind one account system. Members sign in with
username + 6-digit PIN; coordinators and administrators use passkeys. Live in
production at **https://lvzion.vercel.app** (Vercel project `lv-preaching`,
team `lvzion`; `lv-preaching.vercel.app` 308-redirects). Database is Supabase
Postgres (project `cvuwdlmlukepwfffpgdu`), schema `1026`.

## Current state as recorded on July 31, 2026 — historical; see the box above

**VERIFIED (July 31, 2026 night, all by direct measurement):**
- Both modules live and open to all age groups. `HEAD`, local `main`,
  `origin/main`, and `codex/lv-zion-worship-duty` all point at the same commit
  (local `main` was fast-forwarded July 31 after Codex's round-1 review caught
  it 15 commits behind). Working tree clean once this handoff doc is committed.
- **The Worship Sheet connection is COMPLETE** (`docs/SHEET-CONNECT.md` is the full record): the app-owned `LV Zion Schedule` tab in the "LV Zion Worship Duty Schedule" Sheet feeds production. Database holds **134 published `source='sheet'` services**, 2026-07-04 → 2026-12-29, all five slots; the member Service Timeline renders them (seen live). 6 departments and 16 duty roles exist, in order, with Sheet columns I–X and the protected hidden `_LVZION_META` tab verified by re-reading the live Sheet.
- Signed-in `/worship` returns 200 (~1 s). The every-5-minute notification cron returns 200 (nine consecutive runs checked in Vercel logs).
- 186 Vitest tests, TypeScript, and ESLint pass at the current commit.

**Fixed recently — do not revert:**
1. `/worship` used to hang 300 s → 504 for signed-in users. Cause-shaped fix: the Worship read path's concurrent DB fan-outs (`Promise.all`) were made **sequential** — the pool is `max: 1` against Supabase's transaction pooler. The reasoning comment is in `src/lib/db/connection.ts`. Never reintroduce concurrent reads on this client. (Companion code in `src/lib/partner/service.ts` still has **seven** `Promise.all` fan-outs; if Companion ever hangs the same way, same fix.)
2. The canonical Sheet import rejected all 134 rows because it validated row keys with the app's internal prefix+32-hex ID regex. Sheet-authored IDs now validate against `SHEET_SERVICE_ID_PATTERN` in `src/lib/worship/service.ts` (matches the Sheet contract). The test `src/lib/worship/sheet-connect-rows.test.ts` guards both layers.
3. Passkey step-up window is **60 minutes** (`recentStepUpTtlMs` in `src/lib/partner/auth-policy.ts`), raised from 15 by Anthony's decision. `src/lib/partner/reauth.test.ts` derives expiry from the policy — keep it derived.

**Deliberately deferred / unfinished:**
- **Rosters (Sheet-connection step 5) are deferred by Anthony.** All six departments have ZERO roster members. Paste-ready CSVs sit in `data/sheet-connect/roster-*.csv` (gitignored — member names never enter the repo). Note the subtlety Codex's review caught: a roster CSV import creates name-only entries **without** a linked user account (`importWorshipRosterCsv` in `src/lib/worship/service.ts` inserts no `user_id`); linking a signed-in account to a roster entry additionally requires a **worship invitation** created for that roster entry and accepted by the account. This matters for checklist rows that need a signed-in member to *see their own* duties.
- ~~The production database has **no off-site backup** (Remaining work item 4).~~
  **Fixed August 1, 2026** — nightly encrypted backup plus a PASSED restore rehearsal.
- Old Firebase app https://lv-zion-duties.web.app stays live as rollback; do not touch it or the song-ingest daemon.

## Remaining work — ALL CLOSED (August 6, 2026). Historical contract, kept for its detail.

Work these in order. This section is the contract. Where a step says
"evidence", that means command output, a screenshot path, or a log line pasted
into your working notes — never "looks fine".

1. **Read the plan's Section 9 + full Build log** (`/Users/anthony/.claude/plans/pick-up-this-plan-ancient-blossom.md`). Done when: you can state the two checklist edits the Build log requires (Drive-backup row replaced by item 4; the Sheet rows now testable) before running anything.
   **Status (July 31, 2026): COMPLETE.** Codex read the full plan and Build log and confirmed both edits: replace the dead Drive-envelope check with the `church-data-backup` connection plus real restore rehearsal in item 4; the Sheet-dependent rows are now testable because the app-owned tab and 134 imported services are live (subject to item 2's roster-dependent test choice).

2. **Get Anthony's decisions for the member-dependent rows.** Present him the three options and record his choice in the review log before proceeding:
   - **(a) Full test path:** he pastes the Worship roster CSV (2 min + one Face ID tap, good for 60 min of writes), then creates a worship invitation for the roster entry "B. Anthony" and accepts it with his own account, linking account→roster. Then the member-duty, change-request, and push rows are fully testable using **his own account only**.
   - **(b) Defer:** the member-duty, change-request, and push rows are recorded in the sign-off as "deferred until rosters are entered", with Anthony's explicit sign-off line in the Build log. Launch is then complete-with-documented-exceptions — his call, not yours.
   - **(c) Partial:** rows that need no member (home page, redirects, admin sheet-write, cron, kill-switch, Companion nav) verified now; member rows deferred per (b).
   Done when: the choice + his sign-off wording are in this doc's review log.
   **Status (July 31, 2026): COMPLETE — Anthony chose (c), Partial.** Sign-off: proceed with every non-roster Section 9 check now; record member-duty visibility, the member change-request round trip, and iPhone push as deferred until Worship rosters are entered and his account is linked to the "B. Anthony" roster entry.

3. **Run the Section 9 verification checklist** (as amended by the Build log and item 2), with evidence per row. Concrete test definitions (agreed by the launch owner via this handoff — do not re-litigate, do ask if reality diverges):
   - *Home + redirect:* `https://lvzion.vercel.app/` shows both modules "Available now"; `curl -sI http://lv-preaching.vercel.app` → 308 to lvzion.
   - *Sign-in:* Anthony's PIN sign-in works for a member-level page; his passkey satisfies a step-up on an admin write. Never handle any other person's PIN — tests use Anthony's own accounts only.
   - *Member duties / change-request (only under 2a):* assignment test on the **next upcoming service**, Worship department, role Presider, roster entry "B. Anthony". Round-trip definition: member files a change request → coordinator (Anthony) **declines** it → assignment returns to its prior published state. Cleanup: cancel the test assignment; the service itself stays.
   - *Coordinator sheet-write:* Anthony as administrator satisfies "coordinator" (admins hold every-department coordination by code: `canCoordinateDepartment` in `src/lib/worship/authorization.ts`). Publish the single test assignment; expected effect: exactly one owned-column cell (Presider column **I**, the test service's row) gains a value in the `LV Zion Schedule` tab and the app's revision advances. Evidence: Sheet **File → Version history** screenshot showing the edit touched only column I — captured by Anthony (owner of the browser session) or by you via his signed-in browser. Cleanup: cancel the assignment, which clears the cell through the app's own compensating write.
   - *Push (only under 2a):* on Anthony's iPhone, the PWA must be **installed to the Home Screen first** (iOS exposes web push only to installed PWAs); then subscribe in the app at the new origin, publish the test assignment, expect the notification within 5 minutes. His subscription may remain afterward — it's his.
   - *Cron evidence:* the most recent **12 runs (one hour) of `cron.job_run_details` all status 200**, plus one `net._http_response` body showing the processor's JSON. Gathered via the Boundaries → DB-evidence path.
   - *Companion all-ages:* under 2a/2c, Anthony creates a throwaway invitation into a **non-pilot age group** (Female Young Adult or Group 3), accepts it as a test account, verifies Companion nav + Contacts open + 7-day scheduling, then deactivates the test account. No real member's credentials, ever.
   - *Kill-switch drill — PREVIEW ONLY:* on the branch preview deployment (`lv-preaching-git-codex-lv-zion-worship-duty-lvzion.vercel.app`), set `WORSHIP_ENABLED=false` in the **Preview** environment, redeploy the preview, verify `/worship`, `/worship/join`, and `GET /api/worship/snapshot` return 404 while `/partner` still loads; then the same for `PREACHING_COMPANION_ENABLED=false` → Companion routes 404. Restore: delete both preview overrides and redeploy the preview. Production env is never touched in this drill.
   - *Preview/design routes:* `/worship-preview`, `/worship-directions`, `/companion-directions`, `/partner-preview` all 404 in production.
   - *Rollback intact:* `https://lv-zion-duties.web.app` returns 200 with app content, and the song-ingest daemon's launchd job shows running/last-exit-0 with a log line within 24 h (`launchctl list | grep -i song` + its log file — see `/Users/anthony/Projects/worship-duty-app` docs).
   Done when: every row has PASS+evidence or a deferral line per item 2's decision.

4. **DONE — August 1, 2026.** The Preaching database is backed up nightly to
   `~/Backups/church-data/` and the mounted Google Drive, and a **real restore
   rehearsal PASSED** (471 tables / 5,819 rows; all 206 non-empty tables plus all six
   Study Rooms tables restored into an isolated scratch schema, then removed). Record:
   `/Users/anthony/Projects/church-data-backup/docs/RESTORE-REHEARSAL.md`. The original
   text follows for its design reasoning only.
   **Wire the off-site backup — coordination role for you, execution split.** Target state: `/Users/anthony/Projects/church-data-backup` (read `docs/SETUP-GUIDE.md` step 2 and `docs/RESTORE-REHEARSAL.md` there) backs up the Preaching database nightly to `~/Backups/church-data/` **and** the mounted Google Drive.
   - The database side (creating a dedicated backup role) is a **production security change executed by Claude via its Supabase connection or by Anthony in the Supabase dashboard SQL editor — not by you.** Design constraint to hand them: a plain read-only role will be blocked by RLS on the RLS-enabled tables, so the session must either grant the role `BYPASSRLS` (simplest; acceptable because the role exists precisely to read everything for backup, and its password lives only in Keychain) or take a different documented route — that decision is made in that session with Anthony, not silently.
   - Acceptance: a **manually-triggered full run** of the backup job produces the encrypted Preaching envelope in **both** destinations, and a **real restore rehearsal** into an isolated scratch database passes per `church-data-backup/docs/RESTORE-REHEARSAL.md` (a listing alone is not enough — the Build log demands a rehearsal). The connection string goes into Keychain per that project's guide; the passphrase-in-password-manager step remains Anthony's and is tracked there, not here.
   Done when: backup green in both destinations + rehearsal evidence, or the whole item explicitly moved to the church-data-backup project with Anthony's agreement recorded here.

5. **Documentation sweep — wider than README.** Codex's review found stale state in more files; bring all of these to the verified post-Section-9 truth:
   - `README.md` — resolve its internal contradictions (it currently says the Sheet connection is both complete and a remaining gate; still describes the dead Drive-envelope restore; one line still claims schema `1021`).
   - `docs/HANDOFF.md` — **rewrite, not patch**: its narrative still says Companion is pilot-confined and the Sheet sequence is open; its tail's "remaining rollout gates" must each be labeled *deferred follow-up* vs *was-a-launch-blocker-now-closed*.
   - `docs/SETUP-GUIDE.md`, `docs/TROUBLESHOOTING.md`, `docs/USER-MANUAL.md`, `docs/UI-QUALITY-REPORT.md` — correct pilot/schema-era statements to current state.
   - `/Users/anthony/Projects/README.md` — the LV Zion shared-app row was rewritten July 31 (verify, don't duplicate); also fix the **old Worship row's** stale "piloted against a copied Sheet" claim, and remove the duplicate Church Data Backup row if present.
   - Regenerate the projects map the `anthony-projects-map` skill reads: `python3 /Users/anthony/.claude/scripts/generate-projects-map.py` (its preaching entry is stale).
   - Run `/Users/anthony/.claude/backup.sh` at the end (plain bash; you may run it). Claude's auto-memory update is **not yours** — leave a line in the review log asking Claude to update memory next session.
   Done when: all listed files pushed and the plan's Build log carries a dated Section 9 entry.

6. **Do NOT drop `private_backup_pre_022_20260730`.** It stays one clean week after sign-off; dropping it is a separate follow-up with Anthony's explicit go.

Owner steps to surface to Anthony (not yours to do): the Vercel model-training opt-out (Team → Settings → Privacy at https://vercel.com/lvzion/~/settings — it does **not** block sign-off, but record it as done/open in the wrap-up); the Face ID taps; the item-2 decision; removal of Claude's temporary permission rules (see Boundaries).

## How to work it

- Node 24 (`~/.nvm`). Dev never on production data. Tests: `npm test` (Vitest, 186), `npx tsc --noEmit`, `npx eslint .`. Browser suites: `npm run test:e2e:worship` (builds first). Design gates: `npm run design:worship:verify` (9/9 must stay green).
- **Your first working session must run with a writable sandbox** (default `workspace-write`), not `--sandbox read-only` — the review round proved Vitest cannot even create its temp directory read-only.
- **npx on this Mac needs** `npm_config_cache=/tmp/npm-cache` prefixed (TCC quirk), e.g. `npm_config_cache=/tmp/npm-cache npx -y vercel@latest env ls production`.
- **Branch rules:** work on `codex/lv-zion-worship-duty`. **Pushing `main` deploys production.** For Section 9's docs-only commits the established pattern is: push the branch, then fast-forward `main` (`git push origin codex/lv-zion-worship-duty:main`) and tell Anthony in the wrap-up that a deploy occurred. Follow the current task's branch and publication workflow. End commits with your normal Codex `Co-Authored-By` attribution line.
- Vercel production env is write-only (sensitive), **22 variables**. `WORSHIP_ENABLED` deliberately **unset** (fail-open = Worship on); setting it `false` + redeploy is the production kill switch — in Section 9 you only ever set it in the **Preview** environment. `WORSHIP_GOOGLE_SHEET_TAB` = the app's own tab name — never point it back at `2026 Entry`.
- **Passkey step-up:** every admin/coordinator write in the app needs Anthony's Face ID, valid 60 minutes. You cannot do these headlessly — drive his signed-in browser with him present, or hand him exact click steps **with the link inline** (house rule: never name a destination without its clickable URL). The step-up prompt appears only AFTER a write attempt bounces.
- Google Sheet footguns: the human grid `2026 Entry` is read-only territory — the app never edits it and neither do you. `_LVZION_META` is app-managed; hand edits break role mapping. Pasting times into non-plain-text cells strips leading zeros (`09:00`→`9:00`) and the app requires two-digit `HH:MM`.
- Read `docs/TROUBLESHOOTING.md` before debugging anything live.

## Everything to reference

| Path or link | What it is |
|---|---|
| `/Users/anthony/.claude/plans/review-and-get-updated-magical-hartmanis.md` | **THE current plan** (locked August 6, 2026) — 11 sections + the authoritative Build log |
| `/Users/anthony/.claude/plans/pick-up-this-plan-ancient-blossom.md` | The **closed** previous plan; Section 9 checklist + its Build log. History only |
| `docs/SHEET-CONNECT.md` | Complete record of the Sheet connection, its bugs and fixes |
| `docs/HANDOFF.md` | **Session-start briefing — start here. Its top box is the current truth** |
| `docs/SETUP-GUIDE.md` | Secrets locations, migrations, deploy, cron SQL |
| `docs/TROUBLESHOOTING.md` | Live-issue debugging guide |
| `README.md` | Project front door + quick links |
| `src/lib/db/connection.ts` | The sequential-reads rule — read its comment before touching DB code |
| `src/lib/worship/service.ts` | Worship service layer (import plan, roster import, `SHEET_SERVICE_ID_PATTERN`) |
| `src/lib/worship/sheet-sync.ts` | Canonical Sheet reader/writer, `_LVZION_META` parsing |
| `src/lib/worship/sheet-contract.ts` | The Sheet column/ID contract |
| `src/lib/worship/google-sheets.ts` | Sheets API gateway |
| `src/lib/worship/authorization.ts` | Capability rules (admin = every-department coordinator) |
| `src/lib/partner/auth-policy.ts` | Step-up policy (60 min) and rate limits |
| `src/lib/partner/reauth.ts` | `requireRecentPasskey` / `requireRecentAuthentication` |
| `scripts/build-worship-sheet-rows.mjs` | Regenerates Sheet rows + roster CSVs from the live Sheet |
| `data/sheet-connect/` (gitignored) | Generated schedule TSV + roster CSVs (member names — local only) |
| https://lvzion.vercel.app | Production |
| https://github.com/lovelaceaml-hub/preaching | Private repo; `main` auto-deploys |
| https://vercel.com/lvzion/lv-preaching | Vercel dashboard: deployments, env, runtime logs |
| https://vercel.com/lvzion/~/settings | Vercel team settings (model-training opt-out lives under Privacy) |
| https://supabase.com/dashboard/project/cvuwdlmlukepwfffpgdu | Supabase dashboard (Anthony-driven; see Boundaries) |
| https://docs.google.com/spreadsheets/d/17YrNykmijnJ_LQPky512X47LZUDUot3KfiWJbeWnLuQ/edit | "LV Zion Worship Duty Schedule" — tabs `2026 Entry` (human), `LV Zion Schedule` (app), `_LVZION_META` (hidden) |
| https://lv-zion-duties.web.app | Old Firebase app — live rollback, hands-off |
| `/Users/anthony/Projects/church-data-backup` | Nightly encrypted backup job that must gain the Preaching target (its `docs/SETUP-GUIDE.md` + `docs/RESTORE-REHEARSAL.md`) |
| `/Users/anthony/.claude/skills/anthony-projects-map/SKILL.md` | Project map skill (regenerate via `/Users/anthony/.claude/scripts/generate-projects-map.py`) |
| `/Users/anthony/.claude/skills/steps/SKILL.md` | Steps-mode rules |
| `/Users/anthony/.claude/skills/finish-and-verify/SKILL.md` | Completion/verification rules |
| `/Users/anthony/.claude/skills/steps/SKILL.md` | Current cross-runtime handoff and section protocol; the superseded source is preserved at `/Users/anthony/.claude/skills-archive/codex-handoff/SKILL.md` |
| Secrets | macOS Keychain service `lv-zion-app` (account = env-var name) and Vercel encrypted env. Never echo values |

## Boundaries

- **Database evidence path:** you have no authorized Supabase access, and you must not authorize connectors or extract credentials yourself. All SQL-level evidence (schema `1025`, service counts, `cron.job_run_details`, `net._http_response`, backup-role creation) is gathered by **Anthony in the Supabase dashboard SQL editor** (hand him the exact query + the dashboard link) or by **Claude in a session with its Supabase connection**. Record which path produced each piece of evidence.
- **Never** commit member names, secrets, or anything from `data/` — the gitignore is deliberate. The Sheet's `2026 Entry` tab and the Firebase rollback app are hands-off. Never handle any member's PIN; tests use Anthony's own accounts and throwaway invitation accounts he creates.
- Production deploys happen by pushing `main`; announce each deployment to Anthony. Kill-switch drills in the **Preview** environment only. No schema changes; no dropping `private_backup_pre_022_20260730`; no messages to members; the only notification sent is the single checklist test to Anthony's own phone.
- **Do not edit `/Users/anthony/.claude/settings.json`.** The temporary rules Anthony may want removed (his call, via Claude) are: the eight `mcp__claude-in-chrome__*` allow entries and `Bash(npm_config_cache=/tmp/npm-cache npx -y vercel@latest redeploy:*)`.
- Out of scope: Section 10, roster data entry beyond Anthony's item-2 choice, Firebase retirement, dropping the backup schema.

## Open questions

1. **For Anthony (blocks the member rows):** item 2's choice — full test path (a), defer (b), or partial (c)?
2. **For Anthony:** Vercel model-training opt-out (Team → Settings → Privacy) — do it, or record as open?
3. **For Anthony (in the church-data-backup step):** approve the backup-role design (`BYPASSRLS` trade-off) when Claude/dashboard executes it, and finish the passphrase-in-password-manager step tracked in that project.
4. **For first work session:** confirm the branch preview deployment still exists before the kill-switch drill; if Vercel pruned it, push a no-op commit to the branch to mint one.

## Handoff review log

- **Round 1 (July 31, 2026, `codex exec --sandbox read-only`, gpt-5.6-sol · high): NOT CONFIRMED — 45 numbered questions.** Disposition:
  - Q1–2 (untracked doc; local `main` 15 commits behind): **fixed in repo** — doc committed, `main` fast-forwarded to the current commit. → Current state.
  - Q3 (docs commits vs deploys): branch-then-fast-forward pattern with per-deploy notice. → How to work it.
  - Q4–5 (Supabase access + who supplies DB evidence): Codex has none and must not self-authorize; Anthony-dashboard or Claude gathers, recorded per item. → Boundaries.
  - Q6–8 (roster CSV doesn't link accounts; which member; no PIN handling): subtlety documented; tests use Anthony's own account via invitation-accept; PIN handling banned. → Current state, Remaining work 2–3, Boundaries.
  - Q9 (does deferral = completion): yes as *complete-with-documented-exceptions*, only with Anthony's sign-off wording recorded. → Remaining work 2(b).
  - Q10–16 (exact test targets, round-trip semantics, sheet cell, version-history evidence, iOS PWA requirement, push sequence/cleanup): concrete definitions written for each. → Remaining work 3.
  - Q17 (Companion walkthrough account): throwaway invitation account in a non-pilot age group, created and deactivated by Anthony. → Remaining work 3.
  - Q18–19 (kill-switch environment, routes, restore): branch-preview deployment, Preview-env overrides, exact route list, restore steps. → Remaining work 3.
  - Q20 (cron evidence bar): 12 runs/one hour all-200 + one response body. → Remaining work 3.
  - Q21–24 (backup-role SQL, privileges, BYPASSRLS, pooler URI): execution reassigned to Claude/Anthony-dashboard; RLS/BYPASSRLS trade-off surfaced as an explicit decision for that session; URI construction per church-data-backup guide. → Remaining work 4, Open questions 3.
  - Q25–28 (restore rehearsal vs listing; manual run; both destinations): real rehearsal required; manual first run acceptable; both destinations verified. → Remaining work 4.
  - Q29 (passphrase in password manager): Anthony's, tracked in church-data-backup. → Open questions 3.
  - Q30 (opt-out blocking + link): non-blocking, recorded either way; direct settings link added. → Remaining work owner steps, Everything to reference.
  - Q31–36 (doc sweep scope: SETUP-GUIDE/TROUBLESHOOTING/USER-MANUAL/UI-QUALITY-REPORT, README contradictions, HANDOFF rewrite, gates labeling, master-README old rows, projects-map regeneration): all accepted and itemized. → Remaining work 5.
  - Q37 (auto-memory + backup.sh): backup.sh yes (Codex runs it); auto-memory is Claude's — review-log request instead. → Remaining work 5.
  - Q38 (temporary permission rules): exact entries listed; Anthony-via-Claude only. → Boundaries.
  - Q39–40 (literal paths; clickable links): brace-shorthand expanded to real files incl. `SKILL.md` paths; direct dashboard/Sheet/Supabase URLs added. → Everything to reference.
  - Q41 (22 vs 23 env vars): measured tonight — **22**. → How to work it.
  - Q42 (eight vs seven fan-outs): measured — **seven**. → Current state.
  - Q43 (rollback/daemon evidence): concrete evidence bar defined. → Remaining work 3.
  - Q44 (writable sandbox): first session runs workspace-write. → How to work it.
  - Q45 (attribution): your normal Codex Co-Authored-By line. → How to work it.
- **Round 2 (July 31, 2026, gpt-5.6-sol · high): `HANDOFF CONFIRMED.`** Two rounds total.
- **Work session (July 31, 2026, Section 9): item 1 COMPLETE; item 2 is next.** Read the full Section 9 checklist and the full Build log. Confirmed the two required amendments: (1) replace the impossible service-account Drive-envelope check with a `church-data-backup` nightly-backup + real isolated restore-rehearsal check; (2) the imported-service and Sheet rows are now testable because the app-owned `LV Zion Schedule` tab contains 134 live services. Roster-linked member-duty, change-request, and push rows still depend on Anthony's item-2 choice. Safety note: the primary project folder was already on `codex/lv-zion-study-rooms` with uncommitted Study Rooms files, so Section 9 work is isolated in a separate worktree on `codex/lv-zion-worship-duty`; those pre-existing changes were not touched.
- **Anthony decision (July 31, 2026, Remaining work item 2): option (c), Partial.** Anthony's explicit sign-off is: verify every non-roster Section 9 row now; defer member-duty visibility, the member change-request round trip, and iPhone push until Worship rosters are entered and his account is linked to the "B. Anthony" roster entry. Item 2 COMPLETE; item 3 is in progress.
- **Work session (July 31, 2026, Remaining work item 3 — in progress):** Live home PASS in Anthony's signed-in Chrome session (both cards visibly say "Available now"). Production preview/design routes PASS (all four returned HTTP 404). Firebase rollback PASS (HTTP 200). Song-ingest PASS (`launchctl` last exit 0; successful run logged at 2026-07-31 22:52 PDT). Redirect is functionally intact but differs from the literal checklist: HTTP first 308s to the old HTTPS origin, which then redirects to `lvzion.vercel.app`; record the two-hop evidence in final sign-off. Worship Preview kill-switch PASS: `/worship`, `/worship/join`, and `/api/worship/snapshot` each returned 404 while `/partner` returned 200; the branch-only override was deleted and Preview restored. Companion Preview drill found a real gap: feature pages returned 200 because the flag was enforced only after page load/API authentication. Added a narrow Next.js Proxy boundary for Companion feature screens only; shared `/partner/access`, `/partner/me`, and `/partner/manage` remain available for Worship's shared account system. Local switch-off evidence now returns 404 for Today, Schedule, Availability, Places, Contacts (including detail), and assignment report; shared account pages remain 200 and `/worship` remains reachable. Verification: 188 Vitest tests pass, ESLint passes, TypeScript/build passes, and the new matcher/response tests pass. Branch Preview deployment and re-run are next.
- **Independent review follow-up (July 31, 2026): two P2 findings resolved before push; final re-review has no findings.** The first fix left shared sign-in defaulting to disabled `/partner` and left Today/Schedule/Places links visible on shared account screens. Corrected the safe default to the shared `/` hub, made the disabled shell's logo point home, and reduced disabled navigation to the live Me page; access, profile, management, and Worship remain usable. The re-review then caught that enabled Companion sign-in no longer returned people to the protected page they requested; AppShell now carries the validated path + query through sign-in while direct access still defaults safely home. Post-fix gates: 190 Vitest tests pass, ESLint passes, and the production build (including TypeScript) passes. Final independent re-review: no findings.
- **Preview re-run and restoration (July 31, 2026): PASS.** The corrected Companion-off Preview deployment (`lv-preaching-jdu5367il-lvzion.vercel.app`) returned 404 for `/partner`, `/partner/schedule`, `/partner/availability`, `/partner/places`, `/partner/contacts`, a contact-detail route, and an assignment-report route; shared `/partner/access`, `/partner/me`, and `/partner/manage` remained 200, and `/worship` remained reachable. The independent Worship-off re-run (`lv-preaching-a1y58qqac-lvzion.vercel.app`) returned 404 for `/worship`, `/worship/join`, and `/api/worship/snapshot` while `/partner` returned 200. Both temporary Preview variables were then removed. `vercel env ls preview` reported no Preview environment variables, and the restored deployment (`lv-preaching-2t9o10qu4-lvzion.vercel.app`) reached Ready. Production environment variables were never changed. The Companion fix is committed and pushed on `codex/lv-zion-worship-duty` as `da89319`.
- **Live Worship evidence and checklist divergence (July 31, 2026):** Anthony's signed-in production `/worship` opened in Coordinator view and displayed the imported Saturday, August 1 service plus upcoming services. Selecting the Worship department showed Closing Prayer, Prayer of Thanks, Presider, and Sermon, all `Not assigned`, confirming the imported Service Timeline is live. The coordinator Sheet-write definition is not actually roster-independent: `CoordinatorTimeline` can only save an assignment after selecting an active `workspace.roster` entry, and all six production rosters contain zero entries by Anthony's deliberate deferral. Creating even a temporary `B. Anthony` roster entry would expand option (c) into roster data entry, which the handoff marks out of scope. Do not invent the entry; obtain Anthony's explicit approval to create and later remove one, or record the Sheet-write row as additionally deferred. The passkey write, cron SQL evidence, and Companion throwaway-account walkthrough also still require Anthony/Claude participation as specified above.
- **Anthony temporary launch decision (August 1, 2026):** publish a public, read-only Worship schedule while member sign-in is completed. The schedule must return people to the LV Zion home rather than Preaching Companion. The only write route is the bottom-of-schedule Temporary Admin access link, backed by a Vercel-encrypted temporary PIN and a 12-hour, Worship-only HTTP-only cookie. The exact PIN is never recorded in Git or this log. Turn the mode off by deleting both `WORSHIP_TEMPORARY_PUBLIC_ACCESS` and `WORSHIP_TEMPORARY_ADMIN_PIN` from Production and redeploying; this is a temporary launch exception, not the permanent identity design.
- **Temporary launch implementation and review (August 1, 2026):** the public `/worship` path now reads only published services/duties, and every LV Zion return link goes to `/`. An independent review found and the implementation corrected two launch blockers before Preview: a valid temporary cookie now takes priority over a stale ordinary member cookie only on Worship routes, and the visible **Lock admin** control clears it before its 12-hour expiry. Partner/Companion routes and contact APIs never accept the temporary cookie. Local evidence: 193 passing tests, focused temporary-access tests, ESLint, TypeScript, and production build all pass. Preview/Production deployment evidence follows in the next log entry.
- **Preview configuration boundary (August 1, 2026):** this project’s Preview environment deliberately has no database connection, so the first anonymous public-schedule request could not query live data and returned an error. The public page now fails closed with a plain “schedule temporarily unavailable” message in that environment; it does not expose substitute, stale, or private data. Production retains its database connection and is the required final evidence path for published-schedule contents. The corrected Preview redeploy and production walkthrough remain next.
- **Production public launch progress (August 1, 2026):** the merged release is live with the public Worship switch and encrypted temporary PIN configured only in Production. Anonymous Production checks returned `200` for `/`, `/worship`, and `/worship/admin-access`; the real schedule rendered the August–December 2026 services; `/api/partner/contacts` and `/api/worship/snapshot` returned `401`. The first deployment still had Companion enabled, so `/partner` returned `200`; `PREACHING_COMPANION_ENABLED` was then explicitly set to `false` and the same production build redeployed. The PIN correctly issued the signed cookie, but the initial temporary-actor lookup refused a production database with several active administrators. The lookup now selects one deterministic active administrator for Worship-only authorization/audit (never Partner/Companion); 225 tests, TypeScript, ESLint, and the production build pass. Deploy and re-run the unlock/lock evidence next.
- **Production temporary-access evidence (August 1, 2026): PASS.** Deployment `lv-preaching-pdecf2fgp-lvzion.vercel.app` is Ready and aliases [https://lvzion.vercel.app](https://lvzion.vercel.app). Public `/` links directly to `/worship`; anonymous `/worship` rendered the real August–December 2026 published services and bottom **Temporary Admin access** link; `/partner` returned `404`; `/api/partner/contacts` and unauthenticated `/api/worship/snapshot` returned `401`. The one temporary Admin verification cycle returned `200` for the PIN unlock, issued the signed HTTP-only cookie, rendered the active admin’s **Lock admin** control, returned `200` for lock, and then returned to the public schedule. The test cookie and headers were deleted from `/private/tmp`. Production has public Worship on, temporary PIN encrypted, and Companion off; no secret value is stored here. Reversing this exception remains: remove `WORSHIP_TEMPORARY_PUBLIC_ACCESS` and `WORSHIP_TEMPORARY_ADMIN_PIN`, then redeploy. Independent review found one P2 copy mismatch (the public home still claimed all content was private); the footer now accurately says the published Worship schedule is open to everyone. No remaining review findings.
- **Month-by-month schedule request (August 1, 2026): PASS.** Anthony asked to separate the published schedule by calendar month and provide a way to return to previous months so filled duties can be reviewed. The implementation opens the current Las Vegas month (or the nearest available month), shows only that month’s services, and provides disabled-at-the-edge **Previous** and **Next** controls. The same month navigation is used by the public schedule, the temporary Admin/coordinator timeline, and the signed-in member schedule. A fresh review caught two data-window gaps before release: initially only current/future services were read, then the boundary months could be partial mid-month. All three paths now receive 18 **complete** calendar months (the prior six, current, and following eleven), within the existing 550-day maximum. The reviewer rechecked both corrections and found no remaining issues. Local evidence: 231 tests pass (3 skips), TypeScript and ESLint pass, the production build passes, and all 26 Worship browser checks pass on both desktop and phone. Production deployment `lv-preaching-c7o9fk4ub-lvzion.vercel.app` is Ready and aliases [https://lvzion.vercel.app](https://lvzion.vercel.app). Anonymous public markup rendered **Schedule month**, **August 2026**, **Previous**, and **Next** while `/partner` remained `404`. In Anthony’s live coordinator session, reloading `/worship` showed all August services under the month control; one **Previous** click showed the complete July 2026 service list and the now-disabled earliest-month control. No schedule data was changed during this verification.
- **Section 2 of the current plan (August 6, 2026) settles Remaining work item 2's four deferred rows.** Rosters are loaded: 49 members across five departments (Media 0 — the Sheet lists none), imported over the Supabase Management API because public demo mode redirects the coordinator UI. What that does and does not close: **(1) member duty visibility** and **(2) the member change-request round trip** are verified in code, end to end, by `src/lib/worship/roster-lifecycle.integration.test.ts` — real migrations on PGlite, the same service functions the routes call. They are **not** verified on production, because a member cannot be linked to a roster entry while `/worship/join` redirects to the demo. **(3) the coordinator Sheet-write** row is now *unblocked* (a coordinator can finally pick a roster entry) but was **not run** — it writes to the live `LV Zion Schedule` tab and belongs with the go-live walkthrough. **(4) iPhone push** still needs a linked account and an installed PWA; it stays deferred to Section 10. Proving row 2 found a real production defect: `invitationFromToken` used a bare `FOR UPDATE` over a `LEFT JOIN`, which PostgreSQL rejects — invitation acceptance had never worked. Fixed and confirmed against production.

- **Section 6 of the current plan (August 7, 2026) turned reminders on — dark.** This
  file's item 4 above is about push on a linked account; the reminder half now works by
  **email** (Brevo), with SMS still underneath for a verified, consented phone. Nothing
  can reach a real person yet: `reminderGate()` in `src/lib/partner/reminder-gate.ts`
  fails **closed** and needs `LV_ZION_PUBLIC_DEMO=false` **and**
  `PARTNER_REMINDERS_ENABLED=true`, and delivery additionally needs a verified account
  email or consented phone, which no roster entry has. Web push was assessed and left
  Worship-only for a stated reason (`docs/SETUP-GUIDE.md`). Three defects that had never
  run were fixed on the way: an unconditional `requiredTwilioConfig()` that threw and
  took the daily cron down with it, a bare `FOR UPDATE` over an outer join (the same
  class of bug as `invitationFromToken` above), and a JS `Date` written back into a
  `TIMESTAMPTZ` as `String(date)`. Two owner steps remain, both copy-paste SQL in
  `docs/SETUP-GUIDE.md`: migration `029` and the ten-minute Supabase Cron job.
