# Preaching Companion — User Manual

Last updated: July 30, 2026

Preaching Companion is live at https://lv-preaching.vercel.app and remains fully available as Anthony’s separate private, fictional-data Mac/iPhone app. On July 29, 2026, Anthony installed the private app from Safari and confirmed that it opened from the iPhone Home Screen without an app sign-in. The July 30 production release is enabled only for the exact Male Young Adults pilot; real member imports, broader group rollout, texting, and old-tracker retirement remain deferred. Anthony’s existing shared-production administrator account is not placed in Male Young Adults, so personal Contacts/profile controls stay hidden there until an authorized roster decision is made.

The separate preview at https://lv-preaching-partner-preview.vercel.app contains fictional sample data. It is useful for exploring the design, but it cannot invite members, send texts, or change the real schedule.

The protected Companion branch also includes a complete clickable approval model at `/companion-directions/companion-path`. Use its screen chooser to try Today, report, contact, follow-up, empty, loading, error, and success moments on phone or desktop. Everything in that model is fictional and cannot change the real schedule or contact database.

### Anthony’s private local pilot

The local Mac app at http://localhost:3012/partner intentionally has no sign-in step. On Anthony’s iPhone, turn on Tailscale and open the private iPhone address printed by `./scripts/install-private-pilot.sh`. Both paths open automatically as **Anthony** with app-administrator authority and Male Young Adults member access. The phone path is private to the tailnet and also requires Anthony’s exact Tailscale identity.

Silver Harbor, Copper Meadow, Quiet Summit, their units, and names such as Cedar Lantern and Meadow Compass are fictional word combinations. Jordan Sample demonstrates an overdue follow-up; Casey Sample demonstrates completed Staff of Moses subjects and a scheduled next study. The sample report, contacts, phone number, meeting details, schedules, and history are all fictional.

### Add it to the iPhone Home Screen

1. Turn on **Tailscale** on the iPhone.
2. Open the private iPhone address above in **Safari**.
3. Tap **Share**, then **Add to Home Screen**, then **Add**.
4. Open **Preaching Companion** from the new Home Screen icon. No app sign-in is required.

The Mac must be awake. The app starts automatically after Mac login or a service restart, and saved sample activity stays in its dedicated private database.

## Join and sign in

1. A leader may create a one-person invitation or share the reusable join link for the group/unit.
2. With the reusable link, enter your name and title, then keep the private status page. A group or unit leader must approve each request before the page reveals a one-use setup link.
3. If contact information was entered for a one-person invitation, the app attempts delivery. The leader can always use **Share invitation** or **Copy link**.
4. Open the one-use setup link within 72 hours. It can be revoked.
5. Confirm the invitation, choose a unique username, then create and confirm your personal six-digit PIN. Your account and placement become active when the PIN is saved.
6. On later visits, enter your username and PIN. If you want, add Face ID/fingerprint from setup or **Me**.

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

- For each day Monday through Sunday, choose your available window between 6 AM and 10 PM. The app stores the underlying 30-minute blocks.
- Keep at least two adjacent blocks if you can; every assignment requires one continuous shared hour.
- Select **Repeat this schedule until I change it** when the week is normally the same. Turn on weekly confirmation when you still want to approve each week.
- Confirm the week.

You can revise the current or next week later, including on the preaching day. A leader may enter availability for a nonresponder, but the app records who entered it, for whom, what changed, when, and why. Your later response replaces the delegated answer without erasing its history.

## Receive a schedule

The app can create private recommendations for leaders or **Cast lots** among availability-safe matches. Both modes preserve shared availability, conflicts, and safety rules. Same-group partners appear first in the regular recommendation; bridge handoffs are not used.

Only a group leader, overseer, or assistant overseer can publish. Before the Sabbath publication action, the app shows all seven days, the planning revision, draft assignments, and unresolved availability, partner, location, or conflict items. After publication:

- **Today** shows your current assignment and actions.
- **Schedule** shows all published Male Young Adults assignments.
- Members can see published age-group schedules and confirmed positive availability for partner selection, but not units, leadership roles, unavailable times, private notes, or phone numbers.

### Plan your own preaching

Open **Schedule**, choose **Current week** or **Next planning week**, select the day, then choose **Plan my preaching**.

- Your full selected time must be confirmed Available.
- You may leave the partner open, choose an available member in your age group, or enter the exact username of a known member outside the age group.
- Choose your current or requested preaching place. The schedule becomes active immediately.
- Your leaders are notified and may confirm it or request changes. The other partner can confirm, but neither response blocks you from preaching together.
- The creator or an authorized leader may cancel the member-created schedule.

## Choose or change a location

Open **Places** and choose **Favorites**, **Browse**, **My requests**, or leader-only **Review**. Browse includes dedicated **University campuses**, **The Strip**, and **Community** categories, plus region/cluster search. Favorites help recommendations; they do not reserve a place.

If a place is missing, request it with its name, address, and reason. A leader must approve it before it can be selected.

Either assigned partner may set or change the assignment location immediately. If a location is expected to be crowded, the app warns you but does not block the choice. A deliberate override requires a reason. Every location change:

- records who changed it,
- alerts both partners and leaders,
- and resets both partners’ publication and day-of confirmations.

Always recheck the assignment after a location change.

## Add schedules to your calendar

Open **Me → My preaching details**.

- **Download one-time calendar** adds the schedules currently present. It cannot remove a later app cancellation by itself.
- **Create always-sync calendar** gives you a private subscription address for Apple Calendar, Google Calendar, Outlook, or another calendar that accepts calendar subscriptions.
- The always-sync feed keeps one stable event per assignment. Changes increase its version; app cancellations are published as cancelled so the calendar can remove or update them on its next refresh.
- Treat the subscription address like a password. Replacing or revoking it stops the previous address.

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

Before completion, record each person preached to in exactly one required category:

- **Male Adult** and **Female Adult:** 20s, 30s, 40s, 50s, 60s, or 70s.
- **Young Adult:** Office Worker (M/F) or Univ. Student (M/F).
- **Student:** High Sch. Student (M/F) or Middle Sch. Student (M/F).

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

The person who creates a contact is its owner. The owner’s current group sees the activity feed by default; assigned partners are added automatically when a contact comes from a shared assignment report.

- The owner controls the contact’s name, phone, visibility, and partner list.
- A named partner may view the contact, record activity or study progress, and remove themselves.
- The owner may switch the contact to **Owner and partners only**. A group member must be added as a named partner before recording activity or changing status.
- The owner may add a **Bible teacher**. That person can read the feed and log Bible-study/activity progress without owning the contact.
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

## Complete My preaching details

Open **Me** to save the information used when planning:

- preferred preaching place;
- home location and work location;
- work hours and work schedule;
- all seven days/times of preaching availability; and
- whether the same availability repeats until you change it.

Home/work locations, work hours, and the free-text work schedule are encrypted. Only your signed-in account receives them.

## What each role can do

- **Member:** confirm availability, see confirmed age-group availability, create an active preaching schedule, choose a partner/place, confirm assignments, manage calendar sync, contacts, studies, and optional texts.
- **Unit leader:** share a reusable unit link, approve unit join requests, manage people in the unit, enter delegated availability, and prepare/review suggestions. Cannot publish.
- **Group leader:** share a reusable group link, approve group requests, manage the group/units, review member-created schedules, prepare or cast-lots suggestions, approve places, and publish.
- **Overseer or assistant overseer:** schedule and publish across the pilot.
- **App administrator:** create multiple groups/units, invite administrators, edit every placement and role, preview/delete records, manage support requests, and handle protected recovery. An administrator does not receive scheduling powers unless separately appointed.

## Message support

Choose the small **Support** link when needed. Send a short Suggestion, Error, Account help, or Other request. The administrator inbox receives the request; notification messages contain only a secure app link, not roster or request details.

## Legacy Prime Time fallback

The previous Prime Time home remains temporarily available at https://lv-preaching.vercel.app/prime-time for controlled fallback and historical sign-ups. Its public board shows occupancy totals only; names and groups require coordinator sign-in. Each browser keeps a private owner token for viewing or cancelling its own entries. Legacy typed names are never reinterpreted as Partner member accounts.
