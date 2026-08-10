# LV Zion — Current Release Contract

Last updated: August 9, 2026

Use this page for the live contract. Older design, audit, and handoff records
remain in `docs/` for history, but their dated authentication and rollout
descriptions do not override this page, `docs/HANDOFF.md` fact −1, or the
current simple sign-in plan.

## Production

- **Live app:** [https://lvzion.vercel.app](https://lvzion.vercel.app)
- **Published baseline:** commit `8a3334a` on `main`
- **Production schema:** Partner schema `1032`, including module grants
- **Current code plan:** [PLAN-SIMPLE-SIGNIN-STEPS.md](PLAN-SIMPLE-SIGNIN-STEPS.md)
- **Current briefing:** [HANDOFF.md](HANDOFF.md), starting with fact −1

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
- Invitations expire after 72 hours and can be revoked or replaced.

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
- [Handoff](HANDOFF.md) — measured release facts and historical context
- [Simple Sign-in Plan](PLAN-SIMPLE-SIGNIN-STEPS.md) — ordered work and Build log
- [Creation Guide](CREATION-GUIDE.md) — architecture and decisions
- [Authentication History](AUTHENTICATION-HISTORY.md) — retired flows and the
  boundary between current instructions and dated evidence

Design research, audit reports, UI reports, and older handoffs are preserved as
dated records. Their old PIN/passkey/demo/pilot language is historical unless a
section explicitly points back to this contract as current.
