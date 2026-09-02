# LV Zion — Troubleshooting

Last updated: September 1, 2026

> Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for the live route and
> permission map. This guide keeps a few historical Companion and migration
> diagnostics, which are labeled when they do not describe the current release.

## Worship data and bridge status

The Firebase Worship Duty app remains the current materialized schedule
authority during transition. Current production uses [Members & access](https://lvzion.vercel.app/partner/manage)
and [account](https://lvzion.vercel.app/partner/me); branch-only `/manage` and
repurposed `/me` are not live until a later release. The static [Firebase data inventory](FIREBASE-DATA-INVENTORY.md)
covers exactly 13 resources and has SHA-256
`4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c`.
Counts are `not measured` and live metadata is `not queried`.

The future Firebase-to-Vercel bridge is `PLANNED`. Its sender source is
`BRANCH ONLY` and `DEFAULT OFF`. A difference between Firebase and the shared
app is not proof that a sender or receiver is running. Do not edit unrelated
records to force parity, run a broad deploy, apply a migration, freeze a
writer, or change a feature flag while diagnosing this state. Use the
[Operations Runbook](OPERATIONS-RUNBOOK.md) and the [frozen sync contract](WORSHIP-FIREBASE-SYNC-CONTRACT.md)
for the future boundary.

## A Sheet change did not update the schedule

The Sheet has field-level precedence only for fields and duties it explicitly
represents. For an existing service, non-empty `time`, `worship`, and
`choirSong` values update Firebase. Blank optional values preserve the existing
Firebase field. For a new service, blank optional values are stored blank. A
represented duty with a blank member cell clears that duty. An omitted duty
remains unchanged. Date and service identity are not patched. A zero-service
parse leaves Firebase unchanged.

If the intended correction is a field the Sheet does not represent, use the
documented Firebase Manage procedure. Do not delete a Sheet row to clear a
duty, because a deleted row is an omitted duty and is preserved by design.

## A roster identity or duty cannot be mapped

Treat the item as a manual-review issue. Do not create an account, grant,
department link, or cross-department mapping to make the warning disappear.
Name-map corrections and future reconciliation must be explicit, scoped, and
audited. Historical actors and audit evidence remain unchanged.

## A rollback or bridge stop was requested

This documentation task did not deploy, enable, or stop the bridge. Keep the
Firebase schedule as rollback evidence and route the request through the
written Section 9B and Section 10 gates in the [active plan](PLAN-LV-ZION-APP.md).
Failed, stale, partial, malformed, oversized, unauthorized, or conflicting
future input must leave the last-good projection unchanged. Do not restore an
older build or remove the existing Firebase schedule, reminder, ICS, or Sheet
sync functions as a diagnostic step.

Preaching remains `CLOSED` and is shown as `Coming soon`; do not enable it to
test a Worship issue.

## I can sign in, but I see no apps or duty information

Sign-in and module access are separate. A new account starts with no module
grants, so the home page can be empty even when the password works. Ask an
existing app administrator to open [Members & access](https://lvzion.vercel.app/partner/manage)
and add the needed Worship or Rooms access. A personal Worship duty also
requires the account to be connected to the imported roster entry through the
Worship invitation process. Do not create another account or try to grant
yourself access in the browser; the server is the authority for permissions.

If you are the only account-holder and the intended administrator, do not sign
up again. Production verifies the identified owner account through its active
canonical `app_admin` appointment. Open [Members & access](https://lvzion.vercel.app/partner/manage?tab=access)
directly; if the admin panel is still missing there, report the exact screen or
message because the remaining problem is UI/session projection, not ownership.
The schedule currently has 376 exact imported assignments; the remaining 81
source values are held for name mapping, and a personal duty still requires an
account-to-roster invitation.

## Presider song selection is missing

The 509-song catalog is now imported and `WORSHIP_SONG_PLANNER_ENABLED=true`
is active in production. Sign out and sign back in once, then open [Worship Duty](https://lvzion.vercel.app/worship).
If the picker is still absent for the verified owner account, report the exact
screen; that is now a live UI/session-projection defect, not an empty-catalog
state.

## The Worship header or Menu is hidden on a phone

The shared LV Zion app bar stays above the Worship header, and the mobile Menu
opens below the header. If an installed page still shows the old overlap after
the release, reload [Worship Duty](https://lvzion.vercel.app/worship) once and
sign in again; do not clear the app's site data.

## Worship Duty says “Not published yet”

This is the truthful member empty state. It does not mean a sync is active or
failed. Ask the department coordinator whether the next schedule has been
reviewed and published.

## Study Rooms shows a public board

This is currently expected at [https://lvzion.vercel.app/rooms](https://lvzion.vercel.app/rooms).
The page is the redacted, read-only public board and does not poll the private
Rooms snapshot API. Authenticated `/api/rooms/*` routes require a signed-in
actor with a Rooms grant or app-administrator authority. If a Rooms grant is
present but the page still has no booking or manage controls, report that as a
product walkthrough finding; use the separately live [Firebase scheduler](https://lvrooms.web.app)
for actual booking while the calendars remain independent.

## A coordinator cannot assign anyone

Open the department roster and confirm the current revision. Adding, editing,
archiving, or importing a roster member invalidates the previous confirmation.
The coordinator must be signed in with an account that has Worship Duty access.

## A Worship publish says the Sheet changed

Another Sheet or app edit changed the revision after the draft was opened.
Refresh the draft, review the new values, and publish again. The stale attempt
did not publish assignments.

## A Worship publish failed after writing

Refresh the Sheet and publish-batch status before retrying. The server rereads
every intended cell and records whether the write verified, failed, or needs
recovery.

## A role cannot be removed

A role or department with history is archived so old schedules remain
understandable. Permanent deletion is available only when it was never used.

## A member is blocked from assignment

Check unavailability, department membership, roster status, role compatibility,
and same-service duties. An unavailability override needs that member’s
confirmation. An incompatible double duty needs a documented override.

## A Presider song plan will not save

Refresh if another device saved a newer version. Version checks prevent silent
overwrites. Manual song selection remains available when rules or AI are
unavailable.

## Worship push details are missing on the lock screen

That is intentional. Push notifications say only that LV Zion has an update.
Open the authenticated app to see private details.

## Worship is offline

The offline page never caches a private schedule. Reconnect and reload to see
the latest published information.

The current LV Zion address is https://lvzion.vercel.app. The old
`lv-preaching.vercel.app` address redirects there. Signed-out visitors are sent
to the shared sign-in form for Worship and private account surfaces; the public
Rooms board remains reachable without a session.

## The local private pilot shows sign-in

Run `./scripts/install-private-pilot.sh` again. It rebuilds, reinstalls, starts, and verifies the supervised loopback service without replacing the sample database. Do not “fix” this by adding the bypass flag to `.env.local` or Vercel.

For diagnosis, run `launchctl print gui/$(id -u)/com.anthony.preaching-companion` and inspect the gitignored `data/private-pilot.stderr.log`. Never paste the runtime environment file or its keys into chat, source control, or screenshots.

## The iPhone says there is no connection

`localhost` on an iPhone means the iPhone itself, not the Mac. Turn on Tailscale on the iPhone and open the private iPhone address printed by `./scripts/install-private-pilot.sh` instead. The Mac must be awake. If the page still does not open, run the installer on the Mac to restore and verify the LaunchAgent plus private port `10000`. Do not replace Serve with Funnel or bind Companion to the Wi-Fi network.

## The Home Screen icon opens in Safari

Delete that shortcut, reopen the private address directly in Safari, then use **Share → Add to Home Screen → Add**. The installed icon uses the Companion manifest and standalone display mode. Keep Tailscale on before opening it.

## An invitation does not work

Invitation links work once, expire after 72 hours, and can be revoked. Ask the leader who invited you to create a new link. Do not use someone else’s invitation; it carries an assigned group or unit placement.

## Password sign-in fails

- Enter your username or confirmed email address and your password. Usernames are
  not case-sensitive.
- Passwords need at least 10 characters, and the app refuses the handful of
  strings attackers try first and anything containing the front of your own
  address.
- After repeated failures, wait for the visible rate-limit message before trying
  again. The message intentionally does not reveal whether the account exists.
- The same form is used by members, coordinators, and administrators.

An operator should verify `PARTNER_PASSWORD_PEPPER` or its documented fallback
`PARTNER_PIN_PEPPER` exists in the production environment. Never print or log
either value. These are server-side hashing secrets, not member credentials.

If **Signing in…** takes too long, wait for the visible retry message. A manual
logout always clears the current device cookie even if the server is unavailable.

## I can't sign in

Choose **Forgot password?** on the [sign-in page](https://lvzion.vercel.app/signin),
enter the confirmed email address on the account, and use the one-use reset link
to choose a new password. Then sign in with the username or email address and the
new password.

If the account has no confirmed email address, ask a coordinator or administrator
to add or confirm a recovery address. Password reset is the only self-service
recovery path and it requires a verified address.

If the reset message does not arrive, check junk mail, confirm the spelling of the
address, and request a new link. The app gives the same response whether or not
the address belongs to an account, so the response is not proof that the address
is correct.

An operator should confirm `PARTNER_EMAIL_FROM`, `PARTNER_EMAIL_LOOKUP_KEY`,
`PARTNER_EMAIL_ENCRYPTION_KEY_V1`, and one of `RESEND_API_KEY` or `BREVO_API_KEY`
all exist in the production environment, and that migration `027` has been
applied. When any is missing, the reset endpoint answers
`503 email_auth_unavailable` rather than half-working; username/password sign-in
still works.

## An emailed link says it is no longer usable

Every link is single-use and short-lived, and several ordinary things retire one early:

- it was already opened, or a newer link of the same kind was requested;
- more than 20 minutes passed (24 hours for an address confirmation);
- the account's email address changed after the link was sent;
- the password was reset, or the account was recovered, after the link was sent.

Ask for a new one from the sign-in screen. The message is deliberately the same for every cause so a stranger holding an old link learns nothing from it.

## The reset link says it is no longer usable

Every reset link is single-use and short-lived. It may have been opened already,
replaced by a newer request, or allowed to expire. Request a fresh link from the
sign-in page. The message is deliberately the same for every cause so an old link
cannot reveal account information.

## The email address is not accepted for sign-in

Only a confirmed address can be used as a sign-in identifier or for password
reset. Open the verification message sent during sign-up or an address change;
then use the email address and password on the normal sign-in form.

## Archive appears blocked

The archive dialog now shows why it cannot continue. Use **Edit leader**, **Review people**, or **Review invitations** inside that dialog, resolve every active leader/member/setup invitation, then open Archive again. Empty child units/groups are included automatically. Nothing is deleted; restore the parent before restoring a child from **Archived records**.

## Delete appears blocked

Delete is intentionally stricter than Archive. Review the impact, remove active/history blockers within your authority, and type the exact name when prompted. Group leaders can delete only unused, history-free units and members in their group. Administrators can cascade broader deletions, but historical schedules/audits become anonymous tombstones and cannot be restored. The last active administrator cannot delete their own admin authority.

## A group or unit name already exists

The invitation’s unfinished name, title, role, and placement remain in place. Correct the highlighted group/unit name (for example, “Group 2 already exists”) and create it again.

## My saved availability is missing

A reusable default only pre-fills the form. It is not a response until you select **Confirm this week**. Check the displayed week before confirming.

If a leader answered for you, you may submit your own response. The old delegated entry remains in the audit history but no longer controls your current availability.

## I cannot generate or publish

Members cannot generate suggestions. Unit and group leaders can prepare/review suggestions in their scope. Unit leaders cannot publish. Group leaders, overseers, and assistant overseers can publish. App administrators need a separate scheduling appointment.

If your role recently changed, sign out and back in. If access is still wrong, ask an administrator to inspect your active canonical appointment rather than adding a second account.

## I cannot see another unit, role, availability, phone, or age group

That is an intentional privacy boundary. Members see active names/groups and published Male Young Adults schedules. Units, leadership roles, availability, phone numbers, and every other age group remain hidden.

## A suggestion leaves someone unmatched

The solver requires one continuous shared hour. Check that the person confirmed the week and has at least two adjacent half-hour blocks matching another member. A three-person team is used only when it prevents an unmatched member. Launch suggestions never use bridge handoffs.

## A schedule edit says it is stale

Another leader or partner changed the assignment after your screen loaded. Refresh, review the current version, and make the change again if it is still needed. This prevents silent overwrites.

## My confirmations disappeared

A partner changed the location or a leader revised the assignment. Both confirmation stages reset for both partners so everyone acknowledges the same version. Confirm publication again, then confirm day-of on the actual date.

## The day-of confirmation button is unavailable

Day-of confirmation opens only on the assignment date in `America/Los_Angeles`. A missing response does not cancel the team.

## A location is unavailable or shows a warning

Only approved active locations are selectable. In **Places**, use Browse search/region filters or request a genuinely new place under **My requests** and wait for leader approval.

A capacity warning is advisory. You may deliberately continue, but the app requires a reason and stores it in history.

## Verification text or reminder does not arrive

- Confirm the number and country code are correct.
- Check that texting and the relevant reminder category are enabled.
- Wait for carrier delivery and check blocked/spam messages.
- Messages may be deferred during 8 PM–8 AM quiet hours.
- Replying STOP disables messages until the member explicitly opts in again.

An operator should inspect the delivery event and retry queue without exposing the phone number. A `provider_result_unknown` job is deliberately held for reconciliation and must not be blindly resent because Twilio may already have accepted it. Also confirm Twilio Verify, toll-free approval, Messaging Service, webhooks, scheduler, and credentials.

## Historical Companion database diagnosis

This describes the parked Companion rollout, not the current production state.
The module-grants-era record below documented Partner schema `1032`. A later
[August 28 production activation record](HANDOFF.md#verified-production-activation)
documents migration `042` / schema `1042` as the last locally documented and
verified state. Live schema was not queried in this troubleshooting pass. For a
new isolated database,
verify the restorable backup, run the migration rehearsal, apply the checked
legacy base with `npm run migrate:legacy`, then apply Partner migrations with
`npm run migrate:partner`; never add tables manually or weaken the checks.

## Contacts does not appear in the parked Companion

Preaching Companion is closed in production, so its Contacts screen is not a
current member surface. If an isolated preview uses the parked Companion code,
the master switch, pilot boundary, migrations, and ministry key still apply.
Do not enable the production flag to diagnose a missing screen.

## A group-shared member cannot record activity

This is intentional. Whole-group sharing is read-only. The contact owner must add that person as a named partner before they can append activity, study progress, follow-ups, ratings, or DNC status.

## A completed assignment report rejects another result

This protects the shared team record. Refresh the report first. If it is complete, do not reopen or edit its history; record later contact care directly on the contact without linking it back to the completed report.

## A migration fails

Stop. Each file is transactional, and the migration runner checks filenames and checksums. Preserve the error, confirm `DATABASE_URL` points to the intended isolated environment, and restore only from the verified backup if data was actually damaged. Never point a preview deployment at production to “test” the fix.

## Signup, password reset, or enroll returns "Password setup is temporarily unavailable"

This means the server could not read the pinned password screening asset at
`src/lib/partner/password-blocklist.sha256.bin` (`policy_unavailable` /
`password_unavailable`, HTTP 503) in `src/lib/partner/password-policy.ts`.
That loader resolves the asset with a plain `path.join(process.cwd(),
"src/lib/partner", <fileName>)`, not `new URL(<pattern>, import.meta.url)`.
Do not reintroduce that pattern: a literal specifier makes Turbopack's Next 16
default build treat each call as its own static asset, but a computed or
template-literal specifier is not recognized as static, so Turbopack silently
collapsed both the asset path and the metadata path onto the same wrong
bundled module; that same literal form is also read by webpack as a
browser-style "Asset Modules" reference, which rewrites the file into a
public-path string that is not a real file path and fails the build outright.
`scripts/check-password-policy-bundle.mjs` (run after any production build,
with `node scripts/check-password-policy-bundle.mjs`) boots the just-built
server and screens a known blocklisted password against a password setter
route to catch this class of regression before it reaches production; do not
weaken or remove that runtime probe to make the checker pass faster.

## The reminder cron does not run

Confirm `CRON_SECRET`, the `/api/partner/reminders/process` endpoint, deployment logs, and the external ten-minute scheduler. Vercel Hobby can run a cron only once per day, which is not sufficient. Do not expose the endpoint or remove its authentication.

## Legacy sign-ups and Partner members do not match

This is intentional. Typed legacy names are not identities. Partner membership is created only through scoped invitations.

## Reporting a serious privacy or security problem

Choose **Message support → Error** for ordinary problems. For a serious privacy or security problem, stop invitations, publishing, and reminders; preserve audit logs; and use a security-compatible read-only deployment. Never restore an older build that exposes partner tables. Follow the rollback steps in [SETUP-GUIDE.md](SETUP-GUIDE.md).
