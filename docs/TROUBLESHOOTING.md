# LV Zion — Troubleshooting

Last updated: July 29, 2026

## Worship Duty says “Not published yet”

This is the truthful member empty state. It does not mean a sync is active or
failed. Ask the department coordinator whether the next schedule has been
reviewed and published.

## A coordinator cannot assign anyone

Open the department roster and confirm the current revision. Adding, editing,
archiving, or importing a roster member invalidates the previous confirmation.
The coordinator must also have an active passkey.

## A coordinator action keeps asking for a passkey

Coordinator and administrator writes require a recent Face ID, fingerprint, or
device-passkey sign-in. A recent PIN does not authorize privileged Worship
changes.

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
`lv-preaching.vercel.app` address redirects there. Signed-out people are sent to
the shared access screen.

## Face ID or fingerprint stopped working after the address change

Expected once. A passkey belongs to the exact address that created it, so the
move to `lvzion.vercel.app` retired every passkey created on the old address.
Sign in with your username and six-digit PIN, open **Me**, and tap **Add Face ID
or fingerprint** to register again. Administrators and Worship coordinators
cannot sign in with a PIN — see "The address moved to lvzion.vercel.app" in
`docs/HANDOFF.md`.

## The local private pilot shows sign-in

Run `./scripts/install-private-pilot.sh` again. It rebuilds, reinstalls, starts, and verifies the supervised loopback service without replacing the sample database. Do not “fix” this by adding the bypass flag to `.env.local` or Vercel.

For diagnosis, run `launchctl print gui/$(id -u)/com.anthony.preaching-companion` and inspect the gitignored `data/private-pilot.stderr.log`. Never paste the runtime environment file or its keys into chat, source control, or screenshots.

## The iPhone says there is no connection

`localhost` on an iPhone means the iPhone itself, not the Mac. Turn on Tailscale on the iPhone and open the private iPhone address printed by `./scripts/install-private-pilot.sh` instead. The Mac must be awake. If the page still does not open, run the installer on the Mac to restore and verify the LaunchAgent plus private port `10000`. Do not replace Serve with Funnel or bind Companion to the Wi-Fi network.

## The Home Screen icon opens in Safari

Delete that shortcut, reopen the private address directly in Safari, then use **Share → Add to Home Screen → Add**. The installed icon uses the Companion manifest and standalone display mode. Keep Tailscale on before opening it.

## An invitation does not work

Invitation links work once, expire after 72 hours, and can be revoked. Ask the leader who invited you to create a new link. Do not use someone else’s invitation; it carries an assigned group or unit placement.

## PIN sign-in fails

- Enter your username and personal six-digit PIN. Usernames are not case-sensitive.
- If you have never chosen a username, enter the old full name once; after successful verification the app opens **Me** so you can choose one.
- After repeated failures, wait 15 minutes before trying again. The message intentionally does not reveal whether the username exists.
- If the PIN is forgotten, ask your authorized leader for a 15-minute recovery link. Group leaders and global roles need administrator recovery.
- Existing members without a PIN can use an existing passkey, open **Me**, and create one.

An operator should verify `PARTNER_PIN_PEPPER` exists in the production environment. Never print or log its value. PIN operations deliberately fail closed when it is absent.

If **Signing in…**, **Checking…**, or **Checking your secure sign-in…** takes too long, wait for the visible retry message. Schedule also provides **Try again**, **Go to sign in**, and **Go back**. A manual logout always clears the current device cookie even if the server is unavailable.

## The sign-in link never arrives

- Check junk mail first, then ask for a fresh link. Asking again cancels the old one, so use the newest message.
- The screen says the same thing whether or not the address is on an account, on purpose — it must not become a way to find out who is a member. So "we sent it" is not proof the address is right. Confirm the spelling with the member.
- Only a **confirmed** address receives links. An address typed at **Me → Email and password** but never confirmed does not exist to the sign-in screen yet.
- Coordinators and administrators are refused on purpose; they sign in with a passkey. If one of them has lost their passkey, use **I can't sign in** instead, which sends a recovery link rather than a sign-in link.

An operator should confirm `PARTNER_EMAIL_FROM`, `PARTNER_EMAIL_LOOKUP_KEY`, `PARTNER_EMAIL_ENCRYPTION_KEY_V1`, and one of `RESEND_API_KEY` or `BREVO_API_KEY` all exist in the production environment, and that migration `027` has been applied. On Resend, also confirm the sending domain still shows verified — a lapsed DNS record stops delivery without anything changing in the app. When any of them is missing the endpoints answer `503 email_auth_unavailable` rather than half-working, and PIN and passkey sign-in keep working.

## An emailed link says it is no longer usable

Every link is single-use and short-lived, and several ordinary things retire one early:

- it was already opened, or a newer link of the same kind was requested;
- more than 20 minutes passed (24 hours for an address confirmation);
- the account's email address changed after the link was sent;
- the password was reset, or the account was recovered, after the link was sent.

Ask for a new one from the sign-in screen. The message is deliberately the same for every cause so a stranger holding an old link learns nothing from it.

## Email sign-in works but the password is refused

- Passwords need at least 10 characters, and the app refuses the handful of strings attackers try first and anything containing the front of your own address.
- The refusal message is identical for a wrong password and an unknown address. If a member is sure of both, have them use **Forgot your password?** rather than guessing.
- Setting a password requires a confirmed email address first — the address is the name you sign in with.

## Optional Face ID/fingerprint fails

PIN access still works. Confirm the real HTTPS site is open and the device has Face ID, fingerprint, Windows Hello, or device unlock enabled. An operator should verify `PARTNER_WEBAUTHN_ORIGIN` exactly matches the site origin and `PARTNER_WEBAUTHN_RP_ID` contains only the hostname. Cancelling optional passkey setup never deactivates the account.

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

## The app says the partner database is not ready

The Companion branch fails closed when required ordered migrations through `021` are absent. Production remains on its verified `017` build until the expanded rollout is approved. Do not add tables manually or weaken the check. Verify a restorable backup, run the migration rehearsal, apply the checked legacy base with `npm run migrate:legacy`, then apply Partner migrations with `npm run migrate:partner`.

## Contacts does not appear

This is normally the pilot safeguard. Contacts appears only when `PREACHING_COMPANION_ENABLED=true`, `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` matches the signed-in member’s stable age-group ID, migrations through `021` are present, and the ministry encryption key is configured. Do not enable the flag to diagnose production. Omitting or disabling it safely hides Companion screens without deleting data.

## A group-shared member cannot record activity

This is intentional. Whole-group sharing is read-only. The contact owner must add that person as a named partner before they can append activity, study progress, follow-ups, ratings, or DNC status.

## A completed assignment report rejects another result

This protects the shared team record. Refresh the report first. If it is complete, do not reopen or edit its history; record later contact care directly on the contact without linking it back to the completed report.

## A migration fails

Stop. Each file is transactional, and the migration runner checks filenames and checksums. Preserve the error, confirm `DATABASE_URL` points to the intended isolated environment, and restore only from the verified backup if data was actually damaged. Never point a preview deployment at production to “test” the fix.

## The reminder cron does not run

Confirm `CRON_SECRET`, the `/api/partner/reminders/process` endpoint, deployment logs, and the external ten-minute scheduler. Vercel Hobby can run a cron only once per day, which is not sufficient. Do not expose the endpoint or remove its authentication.

## Legacy sign-ups and Partner members do not match

This is intentional. Typed legacy names are not identities. Partner membership is created only through scoped invitations.

## Reporting a serious privacy or security problem

Choose **Message support → Error** for ordinary problems. For a serious privacy or security problem, stop invitations, publishing, and reminders; preserve audit logs; and use a security-compatible read-only deployment. Never restore an older build that exposes partner tables. Follow the rollback steps in [SETUP-GUIDE.md](SETUP-GUIDE.md).
