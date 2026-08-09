# LV Zion Worship Duty — Approved Repair and Shared-App Plan

Last updated: August 9, 2026

Status: Worship Duty is available in production at
[lvzion.vercel.app/worship](https://lvzion.vercel.app/worship). The canonical
`LV Zion Schedule` Sheet connection and production roster load are complete.
The old Firebase scheduler remains separately live and unsynchronized.

> **Current-release note — August 9, 2026:** This is the approved Worship design
> and implementation record. Current sign-in is one username/email-plus-password
> form for every account; PIN, passkey, and step-up wording below is historical.
> Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for live route and permission
> behavior. Preaching Companion is parked; Study Rooms is currently a public
> read-only board.

## Frozen product decisions

- One LV Zion PWA will serve `/`, `/worship`, and later `/preaching`.
- The intended free address is `lvzion.vercel.app`; `lv-zion.vercel.app` is the
  fallback. A custom paid domain is not required.
- Worship launches first. Preaching stays hidden until its separate release
  gates pass.
- Worship and the other shared surfaces use the same account and session. Every
  account signs in with username/email plus password; the former PIN and passkey
  split is retired.
- Administrators invite coordinators. Coordinators invite department members.
  One account may belong to several departments.
- Administrators, coordinators, and members use the same sign-in form. Access to
  Worship actions is derived on the server from current membership, module grant,
  or administrator authority.
- The master Google Sheet remains the canonical scheduling editor.
- Manual assignment is the default. A department can choose Auto Assign as its
  opening mode, but every automatic result remains an unpublished draft.
- A coordinator must confirm the current roster before assigning. Any roster
  change invalidates that confirmation.
- Linked department Docs or Sheets are stored only as links. The app does not
  parse arbitrary linked documents.

## Scheduling rules

- Standard drafts include Tuesday plus Saturday morning, afternoon, and evening
  services. Administrators review them before they become schedule records.
- From Trumpets through the day before Passover:
  - Tuesday: 7:30 PM
  - Saturday morning: 10:00 AM
  - Saturday afternoon: 2:30 PM
  - Saturday evening: 7:30 PM
- Normal times resume on Passover:
  - Tuesday: 8:00 PM
  - Saturday morning: 9:00 AM
  - Saturday afternoon: 3:00 PM
  - Saturday evening: 8:00 PM
- Coordinators can edit only their department assignments. Publishing checks
  the Sheet revision, writes only owned role columns, reads the result back,
  verifies it, and records an audit event.
- A published edit returns to draft and requires another publish.
- Unavailability is a hard block unless the member confirms an override.
- Double duty is blocked unless the role pair is configured as compatible or a
  documented override is saved.

## Roster, songs, and member actions

- Coordinators can add, edit, archive, and CSV-import their roster.
- Global and department accommodations are encrypted with versioned
  AES-256-GCM. AI receives anonymized constraints only.
- Auto Assign supports balanced rotation, fixed order, and auditable Cast Lots.
  The default planning range is one month.
- Members see the full published schedule with their own duties highlighted.
  They can acknowledge a duty and request a change.
- A change request is approved only after its replacement assignment is saved.
- The assigned Presider finalizes the song plan. A Worship coordinator or
  administrator may assist or correct it only with an audit reason.
- Song plans default to Worship-team visibility. Administrators may add
  department, duty-role, or individual grants.
- Manual song selection remains available when rules, AI, or a budget is
  unavailable.

## Security and retention

- Browser database roles cannot read or write application tables directly.
- Server responses containing private data use `private, no-store`.
- Sessions use encrypted host-only cookies and are revoked on account recovery.
- Absolute session limits are 12 hours for administrators, 30 days for
  coordinators, and 180 days for members.
- Lock-screen pushes contain only a generic LV Zion update message.
- Encrypted backups run daily to a private Google Drive folder. Backup files
  expire after 30 days, and restore rehearsal is a release gate.
- Identifiable Worship and Preaching schedule history expires after six months;
  only anonymous fairness/reporting totals remain.
- Preaching contacts archive after 12 inactive months. At 24 months they enter a
  warning and 30-day undo period before identity and notes are deleted.
- Do-not-contact records retain only a keyed phone hash and a block marker.

## Capacity and cost guardrails

- Plan for 300 enrolled accounts, about 75 daily users, and ten opens per user
  per day.
- Plan for roughly 50 preaching contacts per member each year.
- Inspect database, function, and bandwidth usage at 50%, 70%, and 85%.
- Investigate database growth at 300 MB before considering a paid upgrade.
- Vercel Hobby remains acceptable only while the project is non-commercial and
  its current terms permit the intended use. Model-training opt-out is a
  production privacy gate.

## Historical rollout checklist (superseded by current release)

1. Present and select one complete phone/desktop direction: Command Board,
   Service Timeline, or Department Desk.
2. Freeze the selected privacy-safe reference and implement production UI to
   that reference.
3. Run the app against a copied Google Sheet with one coordinator.
4. Verify invitations, username/password authorization, assignments, publishing, songs,
   notifications, retention, backup restore, accessibility, performance, and
   offline/reconnect behavior.
5. Migrate the live Sheet and retire Firebase only after parity is proven.

## Current implementation boundary

- The published baseline is `8a3334a` at Partner schema `1032`. Worship Duty is
  available behind server-derived access; the connected `LV Zion Schedule` Sheet
  contains the published service rows and the production roster load is complete.
- Shared identity/session policy, Worship database migration, encryption,
  authorization, deterministic assignment engines, seasonal calendar,
  Sheet gateway, encrypted backup, PWA shell, member schedule, and three
  clickable directions are implemented on the branch.
- Core coordinator APIs, shared Worship invitations, generated-service Sheet
  review/write, two-read canonical Sheet import, encrypted member-confirmed
  unavailability overrides, change-request resolution, department resource
  links, compatible-role settings, special-service drafts, retention and DNC
  enforcement, generic push delivery, and repeatable-read encrypted backup
  rehearsal are implemented.
- The member schedule can acknowledge duties and submit change requests. Song
  authority is limited to assignments whose role is explicitly marked
  Presider, and a saved replacement rewires the plan without losing it.
- The older copied-Sheet, migration, restore, and deployment gates are closed
  records below. The separate Firebase scheduler remains preserved and does not
  synchronize with the LV Zion calendar.
- No production migration, Sheet write, Firebase retirement, or public release
  has occurred from this branch.
