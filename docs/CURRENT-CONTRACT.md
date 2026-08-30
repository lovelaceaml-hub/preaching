# LV Zion Current Release Contract

Last updated: August 30, 2026

Use this page for the live contract. Older design, audit, and handoff records
remain in `docs/` for history, but their dated authentication and rollout
descriptions do not override this page, fact −1 in
`/Users/anthony/Projects/preaching/docs/HANDOFF.md`, or the active plan at
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`.

## Production

- **Live app:** [https://lvzion.vercel.app](https://lvzion.vercel.app)
- **Published production baseline:** commit `8a3334a` on `main`; the current
  branch work remains non-production
- **Production schema:** Partner schema `1032`, including module grants
- **Active plan:** [PLAN-LV-ZION-APP.md](</Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md>), with Sections 1A, 1B, 2, and 3 complete, the August 30 planning gate complete, and Section 4A ready and not started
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
| [Study Rooms](https://lvzion.vercel.app/rooms) | Public, redacted, read-only day board. It does not expose private bookings, management controls, or authenticated polling. |
| Authenticated `/api/rooms/*` | Requires a signed-in actor with the Rooms module; app administrators also qualify. The server enforces this; the browser never derives it. |
| [Lobby TV](https://lvzion.vercel.app/rooms/tv) | Public redacted Study Rooms 1–4 display. Its feed is LV Zion’s own calendar. |
| [Preaching Companion](https://lvzion.vercel.app/partner) | Parked and closed in production; not offered by the home page or module switcher. |
| [Firebase scheduler](https://lvrooms.web.app) | Separately live by owner decision. Its calendar and LV Zion’s calendar do not synchronize. |

The current `/rooms` page is the public board path. If the live page does not
show authenticated booking or manage controls after a Rooms grant, record that
as a walkthrough finding; do not describe the public board as a successful
booking test. Protected Rooms APIs remain the server-side permission boundary.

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

The [LV Zion App plan](</Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md>) is the active sequential plan. Sections 1A, 1B, 2, and 3 are complete, the August 30 research and review planning gate is complete, and Section 4A is the next code unit, ready and not started. The current branch baseline is `codex/lv-zion-app` at `2683e7054aec20ebf18b08fe02b9118e91973ded`; production remains on `main` and is unchanged by this branch work.

Current routing keeps root Sol controller-only for oversight, coordination,
planning, review, and recorded decisions. Root Sol never implements or mutates
project or production state. The fast-mode caps are 10 Sol, 20 Terra, and 100
Luna agents, subject to the platform limit of 100 active agents including root
Sol. Additional Sol and Terra subagents may take any bounded role, including
implementation, testing, documentation, Git operations, release, feature-flag,
monitoring, and cutover work, when the weekly availability of their model family
is at least 40 percent. Every Sol or Terra subagent capsule names an explicit
model and effort, and each Luna implementation agent uses Luna Max. When a Sol
or Terra family falls below 40 percent weekly availability, no new mutation
capsule for that family may start. A running mutation capsule stops at the next
safe boundary and hands off to a Luna Max agent. At that point, Sol subagents
return to planning, architecture, coordination, and review only; Terra
subagents return to read-only challenge and review only; and Luna Max is the
only implementation lane for that family's work. A Terra reviewer is read-only
for its review, but Terra is not globally review-only. Independent read-only and
disjoint absolute-path lanes may run in parallel. Shared and production surfaces
retain one explicit owner at a time. Claude remains limited to at most three
usage-gated calls after Sections 4B, 5A, and 9A. The [August 30 research and
review ledger](</Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md>) records planning findings only.

The following remain planned and are not current production behavior: account
lifecycle and audit work in Section 4A; duplicate-account transfer in Section
4B; support-session policy and interface in Sections 5A and 5B; Firebase
ingestion, sender safeguards, authoring, release readiness, production release,
high-risk enablement, and redirect or cutover in Sections 6B through 10. These
items remain subject to their stated verification, review, backup, privacy,
rollback, stability, parity, and owner-authorization gates.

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
