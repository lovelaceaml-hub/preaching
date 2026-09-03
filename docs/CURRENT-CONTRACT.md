# LV Zion Current Release Contract

Last updated: September 1, 2026

Use this page for the live contract. Older design, audit, and handoff records
remain in `docs/` for history, but their dated authentication and rollout
descriptions do not override this page, fact −1 in
`/Users/anthony/Projects/preaching/docs/HANDOFF.md`, or the active plan at
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`.

## Production

- **Live app:** [https://lvzion.vercel.app](https://lvzion.vercel.app)
- **Published production baseline:** commit `8a3334a` on `main`; the current
  branch work remains non-production
- **Last locally documented and verified production database state:** Partner
  migration `042` / schema `1042`, recorded in the August 28 production activation
  [record](</Users/anthony/Projects/preaching/docs/HANDOFF.md#verified-production-activation>).
  Live schema was not queried in this documentation pass.
- **Active plan:** [PLAN-LV-ZION-APP.md](</Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md>), with Sections 1A, 1B, 2, and 3 complete, the August 30 planning gate complete, Section 4A account services committed at `6f4a9b3`, and Section 4A UI and integration incomplete. Luna xhigh is active on the remaining implementation and verification under one executor; Section 4A is not complete
- **Current briefing:** [HANDOFF.md](</Users/anthony/Projects/preaching/docs/HANDOFF.md>), starting with fact −1
- **Research ledger:** [LV-ZION-RESEARCH-REVIEW-2026-08-30.md](</Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md>), planning evidence only

## Authentication

Every account uses one form at [Sign in](https://lvzion.vercel.app/signin):

1. username **or** confirmed email address;
2. password.

This includes members, coordinators, and administrators. PIN sign-in, passkey
sign-in, passwordless magic links, and step-up/re-authentication prompts are
not current user flows. The underlying legacy credential tables remain in the
database but are unreachable by the live UI and routes.

[Create an account](https://lvzion.vercel.app/signup) is open to the public. A
new account starts with no module access. A verified email is required for
[Forgot password](https://lvzion.vercel.app/signin), which is the only
self-service recovery path. Invitation acceptance also ends in the ordinary
username/email-plus-password flow.

## Module boundaries

| Surface | Current behavior |
|---|---|
| [Home](https://lvzion.vercel.app/) | Server-derived module cards. A grant-less signed-in account sees “No apps yet — ask your coordinator.” Preaching remains a non-clickable “Coming soon” card. |
| [Worship Duty](https://lvzion.vercel.app/worship) | Signed-in only. Access comes from an active Worship membership, an active Worship grant, or app-administrator authority. A denied account sees a calm account-not-included message before Worship data is read. |
| [Administrator in current production](https://lvzion.vercel.app/partner/manage) | Current production uses the legacy Members & access route. Branch-only canonical `/manage` is not live until a later release; its redirect behavior exists on this branch only. |
| [My account in current production](https://lvzion.vercel.app/partner/me) | Current production uses the legacy account route. Branch-only repurposed `/me` is not live until a later release; its redirect behavior exists on this branch only. |
| [Study Rooms](https://lvzion.vercel.app/rooms) | Public, redacted, read-only day board. It does not expose private bookings, management controls, or authenticated polling. |
| Authenticated `/api/rooms/*` | Requires a signed-in actor with the Rooms module; app administrators also qualify. The server enforces this; the browser never derives it. |
| [Lobby TV](https://lvzion.vercel.app/rooms/tv) | Public redacted Study Rooms 1–4 display. Its feed is LV Zion’s own calendar. |
| [Preaching Companion](https://lvzion.vercel.app/partner) | Parked and closed in production; not offered by the home page or module switcher. |
| [Firebase scheduler](https://lvrooms.web.app) | Separately live by owner decision. Its calendar and LV Zion’s calendar do not synchronize. |

The current `/rooms` page is the public board path. If the live page does not
show authenticated booking or manage controls after a Rooms grant, record that
as a walkthrough finding; do not describe the public board as a successful
booking test. Protected Rooms APIs remain the server-side permission boundary.

## Worship data authority during transition

The Firebase Worship Duty app at
[lv-zion-duties.web.app](https://lv-zion-duties.web.app) is the current
materialized schedule authority during the transition. Its Google Sheet sync
and its documented Firebase-only corrections can both contribute to the
schedule. The shared app at [lvzion.vercel.app](https://lvzion.vercel.app)
remains current production, but no Firebase-to-Vercel cutover is current
behavior.

The [Firebase data inventory](</Users/anthony/Projects/preaching/docs/FIREBASE-DATA-INVENTORY.md>)
is the static 13-resource authority ledger. Its SHA-256 is
`4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c`. Counts
are `not measured` and live metadata is `not queried`. The [operations runbook](</Users/anthony/Projects/preaching/docs/OPERATIONS-RUNBOOK.md>)
contains the operator sequence, correction rules, privacy boundary, and
rollback posture.

The future bridge is one way only:

```text
Google Sheet -> Firebase schedule -> planned signed bridge -> planned Vercel projection
```

The bridge does not write Firebase, read or write the Sheet directly, or carry
rosters, settings, requests, tokens, song collections, reminder markers,
credentials, or secrets. Its sender source is `BRANCH ONLY` and `DEFAULT OFF`.
The receiver and Vercel authoring are `PLANNED`. No sender deployment, receiver
deployment, production migration, enablement, or cutover is claimed.

For an existing service, the Sheet has field-level precedence only where it
provides a value or an explicit duty row. A non-empty `time`, `worship`, or
`choirSong` updates that field. A blank one preserves the Firebase value. A
represented duty with a blank member cell clears that duty. An omitted duty
stays unchanged. Date and service identity are used to find the document and
are not patched. A zero-service parse leaves Firebase unchanged. A correction
that conflicts with this rule is a manual-review item, not a hidden override.

Unknown roster identities never create accounts, grants, or cross-department
links. Future reconciliation must use an explicit, scoped, audited mapping.
Failed, stale, partial, malformed, or conflicting bridge input keeps the
last-good projection. Historical actors, recipients, decisions, and audit
evidence are never rewritten.

## Invitations and account requests

- [Ask for an account](https://lvzion.vercel.app/partner/request-access) is open.
- An applicant confirms their mailbox before a coordinator can approve the
  request.
- Approval creates a private one-use invitation and mails it to the confirmed
  address.
- A normal username/email-plus-password setup completes the invitation.
- The active plan's verification resend, invitation replacement, and broader
  account-lifecycle behavior are planned work. They are not current behavior
  unless separately confirmed in this contract.

## Planning status, not current product behavior

The [LV Zion App plan](</Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md>) is the active sequential plan. Sections 1A, 1B, 2, and 3 are complete, the August 30 research and review planning gate is complete, Section 4A account services are committed at `6f4a9b3`, and Section 4A UI and integration remain incomplete. Luna xhigh is active on the remaining implementation and verification under one executor; Section 4A is not complete. The current branch baseline is `codex/lv-zion-app` at `6f4a9b3b2a5439b49752ffc60d09d0f8e8422b56`, matching `origin/codex/lv-zion-app`; production remains on `main` and is unchanged by this branch work.

Current routing keeps root Sol controller-only. All Sol agents are limited to
planning, research, architecture, coordination, inspection, and review only.
All Terra agents are limited to read-only review and challenge only. Luna xhigh
is the sole lane for implementation, verification, documentation mutation, Git,
migrations, deployments, feature flags, release, and cutover. The
fast-mode caps are 10 Sol, 20 Terra, and 100 Luna agents, subject to the
platform limit of 100 active agents including root Sol. Current reset
availability is 99 percent, and no Sol or Terra mutation or operations work is
assigned even at that level. If either family falls below 40 percent weekly
availability, Sol and Terra return to these same original non-mutation roles.
No new Sol or Terra mutation capsule may start, and any running one stops at its
next safe boundary for Luna xhigh handoff. Independent read-only and disjoint
absolute-path lanes may run in parallel. Shared and production surfaces retain
one explicit owner at a time. Claude remains limited to at most three
usage-gated calls after Sections 4B, 5A, and 9A. The [August 30 research and
review ledger](</Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md>) records planning findings only.

The Section 6B static inventory and operator orientation are prepared on this
branch, with the required review still pending. They do not make future bridge
behavior current. Account lifecycle and audit work in Section 4A;
duplicate-account transfer in Section 4B; support-session policy and interface
in Sections 5A and 5B; Firebase ingestion, sender safeguards, authoring,
release readiness, production release, high-risk enablement, and redirect or
cutover remain `PLANNED` in Sections 7 through 10. These items remain subject
to their stated verification, review, backup, privacy, rollback, stability,
parity, and owner-authorization gates.

## Owner walkthrough status

On August 9, Anthony reported that sign-in succeeds, but the tested account has
no visible app information, no duty schedule, no Presider song-selection
control, and no admin controls to add or change anything. A read-only production
check now confirms that the account he identified is active and verified, has
an active canonical `app_admin` appointment, an active administrator
membership, and two usable sessions. **No owner grant or replacement account is
needed.**

The missing personal duty information is now a source-data state: 134 Worship
services are published, and the app's canonical `LV Zion Schedule` tab still
contains zero duty cells because the connected Sheet account is read-only. The
human `2026 Entry` tab contains 457 assignment values for services in the app's
July–December window. The 376 exact active-roster matches are now published in
production through six verified batches; 81 source values do not match an active
roster entry in the required department and remain held for owner mapping. No
notifications were created. The 49 imported roster names remain unlinked to
accounts, as designed, so Anthony's owner account still has no personal roster
duty until an invitation links it. The
509-song catalog, setlists, and sung history were imported from the approved
export, and `WORSHIP_SONG_PLANNER_ENABLED=true` is now active on the
published [production build](https://lvzion.vercel.app/). Admin controls should
be reachable directly at [Members & access](https://lvzion.vercel.app/partner/manage?tab=access);
if that screen still does not show, it is a live UI/session-projection defect to
diagnose next. The other E2 checkpoints were not reported individually, so E2
remains open and not passed.

## Documentation map

- [User Manual](USER-MANUAL.md) — member and coordinator actions
- [Setup Guide](SETUP-GUIDE.md) — operator procedures and environment boundaries
- [Troubleshooting](TROUBLESHOOTING.md) — current recovery and failure paths
- [Operations Runbook](OPERATIONS-RUNBOOK.md): Worship authority, Sheet precedence, bridge boundary, and rollback
- [Firebase Data Inventory](FIREBASE-DATA-INVENTORY.md): static 13-resource authority ledger
- [Worship Firebase Sync Contract](WORSHIP-FIREBASE-SYNC-CONTRACT.md): frozen future bridge wire contract
- [Handoff](</Users/anthony/Projects/preaching/docs/HANDOFF.md>): measured release facts and historical context
- [LV Zion App plan](</Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md>): ordered work and Build log
- [August 30 research and review ledger](</Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md>): planning evidence for Sections 4A through 10
- [Simple Sign-in Plan](</Users/anthony/Projects/preaching/docs/PLAN-SIMPLE-SIGNIN-STEPS.md>): completed historical work and Build log
- [Creation Guide](CREATION-GUIDE.md) — architecture and decisions
- [Authentication History](AUTHENTICATION-HISTORY.md) — retired flows and the
  boundary between current instructions and dated evidence

Design research, audit reports, UI reports, and older handoffs are preserved as
dated records. Their old PIN/passkey/demo/pilot language is historical unless a
section explicitly points back to this contract as current.
