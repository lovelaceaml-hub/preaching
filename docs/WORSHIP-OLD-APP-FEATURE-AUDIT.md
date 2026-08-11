# Worship Duty old-to-new feature audit

Reviewed: August 10, 2026

Sources: the live-app records and code in
`/Users/anthony/Projects/worship-duty-app`, especially `docs/PLAYBOOK.md`,
`docs/HANDOFF.md`, `docs/FEATURES.md`, `app.js`, `functions/index.js`,
`functions/ics-lib.js`, and `song-app.js`.

This audit answers one question: what did the old Firebase Worship Duty app do
that the signed-in LV Zion Worship section must preserve, replace, or retire?

## Restored or expanded in the revised plan

| Old-app behavior | Revised LV Zion behavior | Classification |
| --- | --- | --- |
| Schedule showed every upcoming service and its full team. | Schedule opens the next service with a compact summary; the published team expands by department. | Restored and refined |
| My Duties filtered the schedule to the selected person's assignments. | A signed-in My Duties view lists the account's own duties without a name picker. | Restored more safely |
| A member could acknowledge a duty. | Seen and Confirm I can serve are separate, version-aware actions. | Expanded |
| Members could submit a swap/change request. | Structured category, optional private note, coordinator claim, replacement-prepared state, and verified-republish resolution. | Expanded |
| Members could add duties to a downloaded calendar with one-day and two-hour alarms. | Authenticated `.ics` download plus one private replaceable subscription feed and member-selected alarms. | Restored and expanded |
| Push alerted on new duties and sent a roughly 24-hour reminder. | Separate assignment, timed-reminder, and request-update preferences; default 24-hour and 2-hour reminders; exact early timing and deduplication. | Restored and expanded |
| iPhone install/PWA support allowed closed-tab push. | The shared LV Zion PWA remains installable and documents platform requirements. | Restored |
| Manage supported quick manual assignment changes. | Multi-row manual drafts save once and publish only after review/Sheet verification. | Restored and safer |
| Google Sheet sync imported canonical schedule rows and warned on unknown duties. | Canonical Sheet preview/import, owned-column patching, revision verification, and explicit gap/unlinked warnings remain. | Already superseded and preserved |
| Missing duties in a Sheet row did not erase app-only assignments. | Auto assign fills only open duties; publication changes only reviewed owned slots. | Restored as a permanent safeguard |
| Double-duty warnings could be deliberately marked OK and reappeared after material changes. | Conflict checks remain permanent; compatible-role pairs or documented overrides are version-aware and audited. | Already superseded and preserved |
| New names from the Sheet could be added to the People list. | Canonical import preserves unlinked names, warns, and offers invitations. | Restored more safely |
| Editors could add one-off services. | Administrator service generation/import and special-service support remain. | Already superseded and preserved |
| Editors could export/import a full JSON backup. | Administrators can create a verified encrypted backup and see its time, hash, and destination; no raw private JSON is exposed. | Replaced more safely |
| The old app had app-wide feature toggles. | Settings are explicit organization, department, and member scopes with permanent safeguards that cannot be disabled. | Expanded |
| The embedded song tool had service plans, library, history, song timing, quick add, and runsheet. | One Songs workspace restores plan, library, history/insights, and runsheet with explicit permissions and stale-save protection. | Restored and expanded |
| Presiders could enter from My Duties and plan a scheduled service. | A Presider duty deep-links directly to the unified Songs workspace. | Restored |
| Song plans could be used offline/local when live sync was unavailable. | Unsaved plan edits recover from browser storage; saved data remains server-authorized. | Restored with a narrower boundary |
| The app tracked daily privacy-safe open counts. | Administrator aggregate usage adds opens, unique signed-in users, confirmations, calendar setups, and requests for one year without member drill-down. | Expanded |

## Already superseded by the current LV Zion architecture

| Old-app behavior | Current replacement | Classification |
| --- | --- | --- |
| Site and editor passcodes stored as client-compared hashes. | One shared username/email-plus-password sign-in and server-derived module/department authority. | Superseded |
| Members selected their identity from a dropdown and devices registered to a name. | The authenticated account is the identity; alerts and duties are self-only by server authorization. | Superseded |
| Firestore listeners provided live schedule updates. | Private signed-in reads plus a safe 15-second revision check; local drafts are protected. | Superseded |
| Anonymous Firebase Auth existed only to satisfy Firestore write rules. | Shared LV Zion sessions and server APIs authorize every operation. | Superseded |
| Broad Firestore collections held shared schedule, settings, device tokens, and dedupe markers. | Typed relational records, encrypted private details, audited access, and bounded retention. | Superseded |
| The client could fall back to localStorage as a whole-app database. | Offline storage is intentionally limited to the signed-in member's own next duties and clears on sign-out. | Superseded |
| A single editor surface controlled all departments. | Coordinators are department-scoped; administrators hold organization structure authority. | Superseded |
| Sheet sync could run on client open or manually from Manage. | Canonical import/publish occurs through guarded server operations with revision checks and audit records. | Superseded |
| A separate song editor passcode and manually maintained presider list controlled song access. | Assignment and department-based server authorization controls Songs. | Superseded |

## Intentionally retired

| Old-app behavior | Reason |
| --- | --- |
| Choosing a member name on a shared device | Signed-in identity removes ambiguity and prevents another person's duties or notifications from being selected. |
| App-wide shared site/editor passcodes | They were deterrents rather than account authorization and could not safely express department scope. |
| Raw private JSON export/import/reset in the browser | The revised recovery contract is encrypted, verified, audited backup output with no destructive reset surface. |
| Reset to the baked May–July 2026 seed | Production schedule history and canonical Sheet state must not be replaced from stale bundled data. |
| Silent automatic creation or fuzzy merging of roster identities | Unlinked names remain visible and inviteable; merges require an administrator preview, Sheet-first patch, reason, and audit. |
| Client-wide localStorage fallback containing the full schedule/team | Offline data is minimized to the member's own bounded upcoming duties. |
| Separate Song plans and New Song destinations | One Songs workspace removes duplicate navigation while retaining the underlying functions. |
| Coordinator/Member mode switch | Authorization determines destinations; coordinators can still reach ordinary Schedule and My Duties without changing modes. |
| Designed service-cancellation workflow | Owner confirmed cancellations are outside normal church operations; defensive backend handling remains only. |
| Public-demo parity with signed-in Worship | `/demo/worship` is frozen by explicit owner decision and intentionally differs. |

## Previously missing from both old and current member experience

The revised plan newly supplies: version-aware Seen versus confirmation; reconfirmation
after material changes; recurring availability; audited private constraint reveals;
request claims and verified-republish resolution; multi-department readiness; local
draft recovery; private calendar subscription lifecycle; independently timed early
reminders; authenticated freshness review; guarded roster merge; role guidance and a
resource; aggregate usage beyond opens; scoped support routing; follow-device dark
mode; and a safe authenticated Test mode.

## Retirement boundary

The old Firebase repository is evidence and remains unchanged during implementation.
After Anthony approves the full preview and all critical release gates pass, it will
become read-only for one complete published schedule cycle with a prominent link to
https://lvzion.vercel.app/worship. Only after that cycle will it redirect.
