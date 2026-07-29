# Preaching Companion — User Manual

Last updated: July 29, 2026

Preaching Companion is the next version of the private app at https://lv-preaching.vercel.app. Its protected database foundation is ready, but contact features remain disabled until the Male Young Adults preview, first-time-user test, and pilot-week checks are complete. Sign-in uses the same username and personal six-digit PIN; Face ID or fingerprint remains an optional username-free shortcut.

The separate preview at https://lv-preaching-partner-preview.vercel.app contains fictional sample data. It is useful for exploring the design, but it cannot invite members, send texts, or change the real schedule.

The protected Companion branch also includes a complete clickable approval model at `/companion-directions/companion-path`. Use its screen chooser to try Today, report, contact, follow-up, empty, loading, error, and success moments on phone or desktop. Everything in that model is fictional and cannot change the real schedule or contact database.

## Join and sign in

1. A leader creates an invitation with your correct title, group, unit, and roles. Email and phone are optional.
2. If contact information was entered, the app attempts delivery. The invitation remains available even if delivery fails. The leader can always use **Share invitation** or **Copy link**.
3. Open the link within 72 hours. It works once and can be revoked.
4. Confirm the invitation, choose a unique username, then create and confirm your personal six-digit PIN. Your account, placement, and roles become active when the PIN is saved.
5. On later visits, enter your username and PIN. The device stays signed in until you choose **Sign out**, recover credentials, remove the account, or clear browser data.
6. If you want, choose **Add Face ID/fingerprint** after joining or later from **Me**. Cancelling that optional setup does not block access.

Existing members without a username use their current name and PIN or passkey once, then choose a username before continuing. Usernames use 3–30 letters, numbers, periods, underscores, or hyphens and are not case-sensitive.

To invite a new group leader, open **Organization → Structure**, choose **Add leader** (or **Edit leader** when replacing someone), then choose **Invite new leader**. An administrator can also select **Grant app administrator authority**. Email and phone remain optional. The current leader stays active until an invited replacement finishes setup.

If a leader chooses **Replace link**, the existing link stops working immediately. When the person has already started setup, the person must begin again with the new link.

If you forget your PIN, ask your authorized leader for a recovery link. Recovery links last 15 minutes. Administrators handle recovery for group leaders and global leaders. Saving a replacement PIN signs out old sessions and removes old passkeys; you may add a fresh passkey afterward.

Do not forward an invitation or recovery link. It grants access to the person for whom it was created.

Existing members who do not have a PIN can sign in with an existing passkey, open **Me**, and create their PIN and username. The initial administrator may use the bootstrap passcode once if no PIN exists.

Full titles and names appear in identity editing and member-selection controls. Other screens abbreviate titles (for example, Elder becomes **E.**) and show first names only. A last initial appears only for matching first names; a full surname appears only if the initial still collides.

## Use Today

**Today** joins the whole path in one place:

- prepare or confirm this week’s availability;
- see the next published assignment, place, and partners;
- choose **Record results** after the assignment;
- open overdue follow-ups;
- and see upcoming Bible studies.

The progress path shows where you are: **Prepare → Assigned → Report → Follow up**. Schedule, Contacts, Places, and Me remain available in the phone navigation. Leaders and administrators open organization tools through **Organization**; private contact information is not shown there.

## Manage people and structure

Open **Organization**. Clear **Edit** actions are available beside every record you are allowed to manage.

- **People:** administrators can change title, full name, placement, app-admin authority, and scoped leadership in one workflow. Moving a person preserves valid overlapping roles.
- **Leaders:** a person can simultaneously be an app administrator, group leader, and unit leader in their group. App administrators do not automatically receive scheduling authority.
- **Structure:** number steppers create multiple groups and units at once, previewing editable names such as **Group 1** and **Unit A**. Administrators manage all structures; group leaders manage units in their group.
- **Archive:** review active-person, leader, and invitation blockers inside the dialog. Empty child units/groups are archived together. Use **Archived records** to restore parents before their children.
- **Delete:** review the permanent impact and type the exact name when required. Deletion cannot be undone; historical schedules and audits keep anonymous tombstones. The last administrator cannot remove their own admin authority.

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

Open **Places** and choose **Favorites**, **Browse**, **My requests**, or leader-only **Review**. Browse is grouped by region and cluster, supports search and region filters, and pins favorites first. Favorites help with recommendations; they do not reserve a place.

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

## Record assignment results

After a published assignment, choose **Record results** on Today. The shared team report already contains the assignment date, place, and preaching partners.

1. Choose **No new contact** when the team did not meet a new contact.
2. Use **Add contact** once or several times when the team met new contacts.
3. Use **Log existing contact** when the activity belongs to someone already in Contacts.
4. Review the report totals, then choose **Complete report**.

Every assigned partner can use the same report. Safe retries do not create a second report or duplicate the same saved action.

## Care for contacts

Open **Contacts** to switch between **Follow up**, **All contacts**, and **Studies**.

- Add a name and, if available, a phone number, meeting details, and private notes.
- Use **Call** or **Text**, then record what happened.
- Add a quick activity, schedule a follow-up or Bible study, rate the response from 1–5, or mark **Do not contact**.
- A normal activity can create a follow-up seven days later. Today and Contacts bring overdue follow-ups forward.
- For a study, choose the completed subject by its real title in Elohim Academy, Staff of Moses, or Preaching Academy. Progress remains in the append-only history.

Contact names, phone numbers, meeting details, and free-text notes are encrypted. They are never placed in audit details, URLs, reminder payloads, or ordinary server logs.

## Understand contact privacy

The person who creates a contact is its owner. By default, only that owner and named preaching partners can open it. Assigned partners are added automatically when a contact is created from their shared assignment report.

- The owner controls the contact’s name, phone, visibility, and partner list.
- A named partner may view the contact, record activity or study progress, and remove themselves.
- The owner may optionally share a read-only view with the owner’s current group. A group member must be added as a named partner before recording activity or changing status. Moving groups changes which group can see that shared view.
- Group leaders, overseers, and app administrators receive **no automatic access** to private contact details.
- Members in another age group cannot open the pilot or its contacts.

If the owner marks a contact **Do not contact**, treat that as the current instruction and do not call or text.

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
- **Group leader:** create, rename, archive, or delete unused units; move ordinary members between units in the group; invite and recover group members; prepare/review suggestions; approve places; and publish.
- **Overseer or assistant overseer:** schedule and publish across the pilot.
- **App administrator:** create multiple groups/units, invite administrators, edit every placement and role, preview/delete records, manage support requests, and handle protected recovery. An administrator does not receive scheduling powers unless separately appointed.

## Message support

Choose **Message support** from any normal, loading, error, or signed-out screen. Select Suggestion, Error, Account help, or Other and optionally add a reply contact. The request appears in the administrator support inbox with Open, In progress, and Resolved status. Active administrators can opt into encrypted email alerts from that inbox; each alert contains only a secure app link, not roster or request details.

## Legacy Prime Time fallback

The previous Prime Time home remains temporarily available at https://lv-preaching.vercel.app/prime-time for controlled fallback and historical sign-ups. Its public board shows occupancy totals only; names and groups require coordinator sign-in. Each browser keeps a private owner token for viewing or cancelling its own entries. Legacy typed names are never reinterpreted as Partner member accounts.
