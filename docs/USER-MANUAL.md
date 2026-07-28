# Preaching Partner — User Manual

Last updated: July 28, 2026

Preaching Partner is live at https://lv-preaching.vercel.app for the controlled Male Young Adults rollout. Sign-in uses a personal six-digit PIN; Face ID or fingerprint can be added afterward as an optional convenience.

The separate preview at https://lv-preaching-partner-preview.vercel.app contains fictional sample data. It is useful for exploring the design, but it cannot invite members, send texts, or change the real schedule.

## Join and sign in

1. A leader creates an invitation with your correct title, group, and unit. No email address is required.
2. The leader chooses **Share invitation** to open the phone’s sharing menu, or **Copy link** to paste it into a text, Signal, WhatsApp, or another trusted one-to-one message.
3. Open the link within 72 hours. It works once and can be revoked.
4. Confirm the invitation, then create and confirm your personal six-digit PIN. Your account and assigned placement become active when the PIN is saved.
5. On later visits, enter your full name and PIN. The app does not reveal whether a name exists, and people with the same name can still sign in with their own PIN.
6. If you want, choose **Add Face ID/fingerprint** after joining or later from **Me**. Cancelling that optional setup does not block access.

The app does not automatically email the invitation. Leaders choose the trusted channel themselves. Send each invitation only to its named recipient, never to a group chat.

To invite a new group leader, open **Organization → Structure**, choose **Add leader** (or **Edit leader** when replacing someone), then choose **Invite new leader**. Choose the leader’s title and name, then create the private link—an email address is never requested. When replacing a leader this way, the current leader stays active until the invited replacement finishes PIN setup.

If a leader chooses **Replace link**, the existing link stops working immediately. When the person has already started setup, the person must begin again with the new link.

If you forget your PIN, ask your authorized leader for a recovery link. Recovery links last 15 minutes. Administrators handle recovery for group leaders and global leaders. Saving a replacement PIN signs out old sessions and removes old passkeys; you may add a fresh passkey afterward.

Do not forward an invitation or recovery link. It grants access to the person for whom it was created.

Existing members who do not have a PIN can sign in with an existing passkey, open **Me**, and create their PIN. The initial administrator may use the bootstrap passcode once if no PIN exists.

## Manage people and structure

Open **Organization**. Clear **Edit** actions are available beside every record you are allowed to manage.

- **People:** edit title, full name, age group, group, unit, and account status. A leader must be replaced or have the leadership role ended before moving.
- **Leaders:** appoint an existing member, invite a new leader, replace the current leader, or end the role.
- **Structure:** rename age groups, groups, and units. While creating an invitation, administrators can create a group and administrators/group leaders can create a unit without losing the unfinished form.
- **Archive:** review active-person, leader, and invitation blockers inside the dialog. Empty child units/groups are archived together. Use **Archived records** to restore parents before their children.

Existing people without a reviewed title show **Title needed**. New invitations require one of Pastor, Elder, Missionary, Deacon, Brother, or Sister.

## Set weekly availability

Open **Schedule**, then **Availability**.

- For each 30-minute block from Monday through Thursday, 4–8 PM, choose **Yes**, **Maybe**, or **No**.
- Keep at least two adjacent blocks if you can; every assignment requires one continuous shared hour.
- Select **Use these times as my weekly default** if this is your usual schedule.
- Confirm the week.

Your saved default only pre-fills the form. It never counts as this week’s response until you confirm. You can revise your week later. A leader may enter availability for a nonresponder, but the app records who entered it, for whom, what changed, when, and why. Your later response replaces the delegated answer without erasing its history.

## Receive a schedule

The app first creates private suggestions for leaders to review. It prefers partners from the same group, then another Male Young Adults group. It does not penalize repeat partners. A three-person team is suggested only when it prevents someone from being left unmatched. Bridge handoffs are not used.

Only a group leader, overseer, or assistant overseer can publish. Before the final action, the app shows all four days, the planning revision, draft assignments, and unresolved availability, partner, location, or conflict items. After publication:

- **Today** shows your current assignment and actions.
- **Schedule** shows all published Male Young Adults assignments.
- Other members can see active names and groups, but not units, leadership roles, availability, or phone numbers.

## Choose or change a location

Open **Places** to save favorite regions and locations. These help with recommendations; they do not reserve a place.

If a place is missing, request it with its name, address, and reason. A leader must approve it before it can be selected.

Either assigned partner may set or change the assignment location immediately. If a location is expected to be crowded, the app warns you but does not block the choice. A deliberate override requires a reason. Every location change:

- records who changed it,
- alerts both partners and leaders,
- and resets both partners’ publication and day-of confirmations.

Always recheck the assignment after a location change.

## Confirm twice

Each partner confirms separately:

1. **Publication confirmation:** after the Sabbath schedule is published, confirm that you saw and accept the current assignment.
2. **Day-of confirmation:** on the actual preaching day, confirm again.

A missing day-of confirmation does not cancel the assignment. The assignment stays active while the partner and leaders receive an action-needed alert.

Any schedule or location revision may require both partners to reconfirm the new version.

## Optional text reminders

Open **Me** to add or replace a phone number. The app verifies that you own it before saving it. You can independently choose:

- Friday 6 PM availability reminders,
- immediate publication notices,
- confirmation reminders,
- and immediate assignment-change notices.

Day-of confirmation reminders are scheduled for 10 AM in `America/Los_Angeles`. Quiet-hour safeguards defer ordinary messages between 8 PM and 8 AM.

Phone numbers are optional, lookup-hashed, and separately encrypted. The app never displays them to administrators or leaders. Only the sending service decrypts a number briefly to deliver a message.

You may replace or delete your number, switch off categories, or opt out entirely. Reply **STOP** to stop texts or **HELP** for help. See [Privacy](https://lv-preaching.vercel.app/privacy) and [Terms](https://lv-preaching.vercel.app/terms).

Text messages will not be enabled for the pilot until the toll-free sender has been approved and real-device tests pass.

## What each role can do

- **Member:** confirm availability, view published schedules, manage favorites and requests, change an assigned location, confirm both stages, and manage optional texts.
- **Unit leader:** invite and manage people only in the assigned unit, enter delegated availability, and prepare/review suggestions. Cannot publish.
- **Group leader:** create/archive units, invite within the group, recover group members, prepare/review suggestions, approve places, and publish.
- **Overseer or assistant overseer:** schedule and publish across the pilot.
- **App administrator:** create groups, appoint leaders, manage identities and protected recovery. An administrator does not receive scheduling powers unless separately appointed.

## Legacy Prime Time fallback

The previous Prime Time home remains temporarily available at https://lv-preaching.vercel.app/prime-time for controlled fallback and historical sign-ups. Its public board shows occupancy totals only; names and groups require coordinator sign-in. Each browser keeps a private owner token for viewing or cancelling its own entries. Legacy typed names are never reinterpreted as Partner member accounts.
