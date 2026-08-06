# LV Zion — User Manual

Last updated: August 1, 2026

Worship Duty is the first module in the shared LV Zion app. Preaching
Companion is the second. Study Rooms is the live third module at
https://lvzion.vercel.app/rooms. The established Firebase scheduler at
https://lvrooms.web.app also remains live by owner decision. They are separate
calendars: a reservation in one does not appear in the other.

## Temporary public demo

Open https://lvzion.vercel.app. For now, no one needs to sign in. The home
screen and the bar at the top of every module let you switch between **Home**,
**Worship Duty**, **Preaching**, and **Study Rooms**.

Worship Duty shows the same live published schedule as the established Firebase
app. Study Rooms shows the same live, read-only lobby schedule as its Firebase
app; it does not offer booking controls or private reservation notes. Both are
shown through a schedule-only feed, so this public page receives none of the
source apps' private records. Preaching is the only fictional module and is
clearly marked **Not released yet — public demo view**. The normal private app
is restored only after the owner turns this temporary public mode off.

## Reserve a Study Room

1. Sign in to LV Zion and choose **Study Rooms**.
2. Under **Availability**, choose the next eligible Tuesday or Saturday and
   select **Study rooms**, **Whiteboards**, or **TVs**.
3. On a phone, read time down the left and numbered units across the top.
   Reservation blocks show the member, purpose, and complete reserved range;
   taller blocks last longer. Every open half-hour remains a tappable **Open**
   cell. Tap the time at the left to choose a start; the server assigns one
   continuously open numbered unit after confirmation. Service blocks span the
   entire timeline and cannot be reserved.
4. Choose the exact ending. LV Zion shows only endings for which one numbered
   unit stays continuously open.
5. Choose Contact, New Member, Group Study, Study Member, Meeting, or Other.
   Other requires a short explanation.
6. Review the exact day, range, resource, and purpose, then choose
   **Confirm reservation**.
   The server assigns the numbered unit and confirms it immediately.

The signed-in account supplies the member name. There is no typed-name or
device-only ownership. If the requested range was just taken, LV Zion offers a
shorter available ending when one exists.

## Manage my room reservations

Open **My reservations** on any signed-in device. Upcoming reservations show
their numbered resources, purpose, and status. A member may cancel a confirmed
reservation or use **End early** to release the unused half-hour boundaries.

## Coordinate Study Rooms

App administrators automatically manage Rooms and may appoint active members
as Room Coordinators. Privileged screens require a recently confirmed device
passkey. A coordinator can add a named member or guest reservation, approve a
legacy pending request, cancel a reservation, end it early, and save an
encrypted private note. Every privileged change creates an immutable audit
event. Only administrators appoint or end coordinator appointments.

## Use the lobby display

The public lobby route is `/rooms/tv`. It shows Study Rooms 1–4 only, service
bands, a current-time marker, and abbreviated names and purposes for the chosen
Tuesday or Saturday. It never exposes whiteboard/TV bookings, account IDs,
private notes, or management data. A privacy-safe local cache keeps the last
display visible through a brief connection loss and refreshes after reconnect.

## Open Worship Duty

### Temporary public launch access

While LV Zion completes member sign-in, anyone may open the published Worship
schedule without an account at https://lvzion.vercel.app/worship. This view
shows only published services and published duties. It cannot change a roster,
assignment, service, or Sheet.

The schedule opens on the current Las Vegas calendar month. Use **Previous**
and **Next** above the services to move between months; this makes past
published services and filled duties easy to review without scrolling through
the whole season.

The **Temporary Admin access** link is at the bottom of that schedule. It is
for Anthony’s short-term administration only, creates a 12-hour session, and
will be removed once member sign-in is ready. Use **Lock admin** in the
Worship header when you are done, especially on a shared device. Do not share
the temporary PIN in a group chat, document, or screenshot.

### Member sign-in (returning after temporary launch access)

1. Sign in with the shared username and six-digit PIN, or use a registered
   passkey.
2. Choose **Worship Duty**. A member opens directly to **Schedule**.
3. If no schedule has been published, the page says **Not published yet**.
4. When a schedule is available, every published duty is visible and your own
   duties are highlighted.

## Record unavailable dates

1. Open **Availability** from the member menu.
2. Choose the department when your account belongs to more than one.
3. Enter when the unavailable time starts and ends in **Las Vegas time**. The
   optional private note is encrypted even when you are traveling.
4. If a coordinator asks you to cover a duty during that time, confirm only
   the exact service, role, and position shown under **Unavailable-duty
   exceptions**. The coordinator must retry the assignment after you confirm.

## Acknowledge or request a change

1. Open your highlighted duty.
2. Choose **Acknowledge** to tell the coordinator you received it.
3. Choose **Request change** when a replacement is needed.
4. A request is approved only after the coordinator saves the replacement.
5. You may cancel your pending request before it is reviewed. A coordinator
   may approve it after saving the exact replacement, or decline it.

## Coordinator roster setup

1. Sign in with Face ID, fingerprint, or your device passkey.
2. Before the first assignment, review every current roster member,
   unavailability record, and accommodation.
3. Add, edit, archive, or CSV-import roster members as needed.
4. Choose **Roster is current**. Any later roster change requires another
   confirmation.
5. Department instructions and sensitive accommodations remain private to the
   member, appropriate coordinators, and administrators.
6. An accommodation may block selected roles from Auto Assign. Manual
   assignment remains possible only through explicit coordinator review.

The coordinator workspace also provides:

- **Invites & requests** for roster-linked member invitations and replacement
  approvals.
- **Song plans** for save, finalize, reopen, and audience controls.
- **Settings** for the opening assignment mode, Auto Assign strategy,
  encrypted instructions, compatible same-service roles, and stored-only
  department Google links.
- A **Department** selector when the coordinator serves more than one
  department. Each selection loads only that department’s workspace.

## Assign Worship duties

1. Manual assignment opens by default. A department may choose Auto Assign as
   its opening mode in Settings.
2. Auto Assign supports **Balanced**, **Fixed order**, and **Cast lots**. It
   always creates an unpublished draft.
3. Unavailable members remain blocked unless that member confirms an override.
4. Same-service double duty remains blocked across every department linked to
   the same account unless the role pair is compatible or the coordinator
   records an override reason.
5. Review every draft before publishing.

Manual assignment is not a bypass: the server also enforces unavailable-member
confirmation and same-service double-duty rules. Auto Assign never publishes.

## Publish to the master Sheet

1. Review shows the Sheet revision and only the department columns that will
   change.
2. Review creates a token for the exact assignments and cell changes shown. A
   stale or changed draft cannot publish; refresh it to review the new facts.
3. Publishing writes the owned columns, reads them back, and succeeds only when
   they match.
4. Editing or cancelling a published duty keeps the current published duty
   visible to members until the replacement or cancellation is republished.
5. If the Sheet write succeeds but database finalization fails, the app
   restores the prior cells when the Sheet revision is still exact. Otherwise
   it stops and requires administrator reconciliation.

## Import the canonical master Sheet

1. An administrator opens **Sheet import preview**.
2. The preview checks stable service and role IDs, dates, times, roster names,
   role capacity, and unpublished app conflicts without changing data.
3. Correct unknown or duplicate roster names in the copied Sheet or roster.
4. Apply only the exact previewed revision. The server reads the Sheet again;
   any intervening edit blocks the import.
5. Imported published assignments receive a verified publish record. Draft
   rows remain unpublished.
6. Renaming a service in the Sheet updates the app. Removing a Sheet-owned
   service cancels it in the app while preserving its audit history; the
   preview blocks removal when an unpublished app edit still exists.

## Prepare a Presider song plan

1. The assigned Presider opens the service’s saved song plan.
2. Choose songs manually or ask the rule engine for least-used choices from
   the preserved 509-song catalog.
3. Save and reopen without losing the draft. A stale browser cannot overwrite a
   newer plan.
4. Finalize when ready. Authorized coordinator or administrator help requires a
   recorded reason.
5. AI assistance is optional and currently falls back to the same privacy-safe
   rules when no AI provider is configured. Manual selection always works.

## Worship invitation structure

- An administrator sends a private invitation to a coordinator.
- A coordinator sends private invitations to department members.
- One account may join several departments.
- Coordinators and administrators need a passkey for management actions.
- Members may use a PIN and may add a passkey later.
- Invitation links keep the private token out of browser history and hosting
  access logs after the join screen opens. Do not forward the link.

## Administrator Sheet setup

1. Open **Administration**.
2. Add or rename departments and preview a new role before creating its Sheet
   column. Used departments and roles are archived; **Delete if unused** works
   only when the server and Sheet prove there is no history.
3. Generate the standard Tuesday and Saturday services as drafts. Enter the
   Trumpets and Passover dates so the seasonal times are reviewed before any
   Sheet write.
4. Preview generated rows or the canonical Sheet import. Apply only the exact
   revision shown; any intervening edit blocks the action.
5. Keep the protected metadata tab intact because it maps stable role IDs to
   Sheet columns through later renames.

## Notifications

Members may enable browser notifications from Schedule. Lock-screen messages
are generic and never include a person, duty, schedule, or private note. Open
the authenticated app to see the details.

## Preaching Companion

Preaching Companion is live at https://lvzion.vercel.app and remains fully available as Anthony’s separate private, fictional-data Mac/iPhone app. On July 29, 2026, Anthony installed the private app from Safari and confirmed that it opened from the iPhone Home Screen without an app sign-in. The July 30 production release is enabled only for the exact Male Young Adults pilot; real member imports, broader group rollout, texting, and old-tracker retirement remain deferred. Anthony’s existing shared-production administrator account is not placed in Male Young Adults, so personal Contacts/profile controls stay hidden there until an authorized roster decision is made.

Sign-in uses the same username and personal six-digit PIN; Face ID or fingerprint remains an optional username-free shortcut.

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

### Sign in with your email instead

Adding an email address to your account gives you two easier ways in, and one way to rescue yourself.

1. Open **Me → Email and password** and enter your address. Nothing changes yet.
2. Open the link we send to that address. Your address is now on the account.
3. From then on, at **Sign in**, choose **Email link**, type your address, and open the link we send. There is no password to remember. The link works once and expires in 20 minutes.
4. If you would rather have a password, set one at **Me → Email and password**. Use at least 10 characters — a short phrase you will remember beats a scramble you will not. Then choose **Password** at sign-in. **Forgot your password?** on that screen emails you a link to set a new one.

Your address is stored encrypted, and the app only ever shows it back to you partly hidden (`m•••@example.com`). Changing it or removing it sends a notice to the old address, so nobody can move it quietly.

**Coordinators and administrators cannot use email links or passwords.** They sign in with Face ID, fingerprint, or a device passkey, because those accounts can open other members' details.

### If you cannot sign in at all

If you forget your PIN, ask your authorized leader for a recovery link. Recovery links last 15 minutes. Administrators handle recovery for group leaders and global leaders. Saving a replacement PIN signs out old sessions and removes old passkeys; you may add a fresh passkey afterward.

If your passkey is gone — a new phone, a lost device — and your account has a confirmed email address, you can rescue it yourself. At **Sign in**, open **I can't sign in**, enter your address, and open the link we email you. You will set a new PIN, and then add a passkey from **Me**. Everything signed in anywhere else is signed out, and the other administrators are told that the account was recovered.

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

You may replace or delete your number, switch off categories, or opt out entirely. Reply **STOP** to stop texts or **HELP** for help. See [Privacy](https://lvzion.vercel.app/privacy) and [Terms](https://lvzion.vercel.app/terms).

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

The previous Prime Time home remains temporarily available at https://lvzion.vercel.app/prime-time for controlled fallback and historical sign-ups. Its public board shows occupancy totals only; names and groups require coordinator sign-in. Each browser keeps a private owner token for viewing or cancelling its own entries. Legacy typed names are never reinterpreted as Partner member accounts.
