# LV Zion — User Manual

Last updated: September 1, 2026

Worship Duty and Study Rooms are the live member modules in the shared LV Zion
app. Preaching Companion is parked for a later release. Study Rooms is at
https://lvzion.vercel.app/rooms. The established Firebase scheduler at
https://lvrooms.web.app also remains live by owner decision. They are separate
calendars: a reservation in one does not appear in the other.

Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for the compact live route and
permission map.

> **Current release note — August 9, 2026:** the live LV Zion `/rooms` page is a
> public, redacted, read-only board. The authenticated `/api/rooms/*` endpoints
> enforce a Rooms grant, but the current page does not expose member booking or
> management controls. Use the established [Firebase Study Rooms scheduler](https://lvrooms.web.app)
> for actual booking while the two calendars remain dual-live. Do not treat the
> booking steps below as proof that the public LV Zion board can book a room.

## Worship schedule source during transition

The Firebase Worship Duty app remains the current schedule source while the
shared LV Zion transition is unfinished. Members should use the shared app's
current [Worship Duty route](https://lvzion.vercel.app/worship) for their
published duties and ask an authorized coordinator about a schedule correction.
The static [Firebase data inventory](FIREBASE-DATA-INVENTORY.md) lists all 13
resources. Its SHA-256 is
`4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c`.

The approved Google Sheet updates only the fields and duties it represents. For
an existing service, a blank optional Sheet value preserves the current Firebase
value. For a new service, a blank optional value is stored blank. A blank member
cell on a represented duty row clears that duty. A duty omitted from the Sheet
is left alone. Firebase-only corrections are used for fields the Sheet does not
represent. These rules are field-level, so a missing change is not proof that a
whole schedule was replaced.

The future signed bridge from Firebase to Vercel is `PLANNED`; its sender source
is `BRANCH ONLY` and `DEFAULT OFF`. It is not a current member action, and the
two systems must not be edited to force parity. The [Operations Runbook](OPERATIONS-RUNBOOK.md)
has the operator details. Preaching remains `CLOSED` and is shown as `Coming
soon` where a module card appears.

## Open LV Zion

Open https://lvzion.vercel.app. Sign in before opening Worship Duty. The public
Rooms board can be viewed without signing in, while authenticated Rooms APIs
require a Rooms grant. The home screen and the bar at the top of the live modules let you switch
between **Home**, **Worship Duty**, and **Study Rooms**.

The public Study Rooms board shows which rooms are taken without exposing
private reservation details. Worship Duty asks a signed-out visitor to sign in.
Preaching Companion is not offered from the home screen while it is parked.

## If sign-in works but the home is empty

Sign-in proves the account's identity; it does not automatically grant access
to a module. A new account starts with no module access. If the home page shows
no apps, or Worship shows no duty information, do not create another account.
Ask an existing app administrator to add the needed Worship or Rooms access at
[Members & access](https://lvzion.vercel.app/partner/manage). To see a personal
Worship duty, the account must also be connected to its imported roster name
through the Worship invitation process.

If you are the only account-holder and the intended administrator, do not sign
up again. Production already recognizes the owner account as an app
administrator. Open [Members & access](https://lvzion.vercel.app/partner/manage?tab=access)
directly; if that panel is missing, report the exact result rather than creating
another account.

The 509-song catalog is imported and the Presider planner is enabled in
production. Sign out and back in once, then open [Worship Duty](https://lvzion.vercel.app/worship).
If the picker is still missing for the owner account, report the exact screen;
do not create another account.

The production schedule currently includes 376 exact imported assignments. The
remaining 81 source values are held until their roster names are mapped, and a
personal duty appears only after the account is linked to its roster entry.

## Future authenticated Study Rooms journey (not exposed in current page)

The following booking, reservation-management, and coordinator steps describe
the protected workspace preserved for a future release. They are not available
from the current public LV Zion `/rooms` page. Use [lvrooms.web.app](https://lvrooms.web.app)
for actual booking while the calendars remain separate.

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

## Future: manage my room reservations

Open **My reservations** on any signed-in device. Upcoming reservations show
their numbered resources, purpose, and status. A member may cancel a confirmed
reservation or use **End early** to release the unused half-hour boundaries.

## Future: coordinate Study Rooms

App administrators automatically manage Rooms and may appoint active members
as Room Coordinators. A signed-in coordinator can add a named member or guest
reservation, approve a legacy pending request, cancel a reservation, end it
early, and save an encrypted private note. Every privileged change creates an
immutable audit event. Only administrators appoint or end coordinator
appointments.

## Use the lobby display

The public lobby route is `/rooms/tv`. It shows Study Rooms 1–4 only, service
bands, a current-time marker, and abbreviated names and purposes for the chosen
Tuesday or Saturday. It never exposes whiteboard/TV bookings, account IDs,
private notes, or management data. A privacy-safe local cache keeps the last
display visible through a brief connection loss and refreshes after reconnect.

## Open Worship Duty

> **Revised Worship Duty is LIVE (released August 11, 2026; verification
> closed August 13, 2026).** The Schedule, My Duties, availability, requests,
> unified Songs, redesigned Manage, alerts/calendar, offline copy, dark mode,
> roster merge, backup, and aggregate-usage steps below describe the current
> production app at <https://lvzion.vercel.app/worship>.

### Sign in to Worship Duty

Open https://lvzion.vercel.app/signin when prompted. Enter your username or
email address and your password. A signed-out visitor who opens
https://lvzion.vercel.app/worship is sent to that same sign-in form.

1. Choose **Worship Duty** from the home screen. The signed-in page opens the
   next church service, not simply the next service where you are assigned.
2. A later-duty notice appears when your next personal assignment is on a later
   service. Choose it to open **My Duties**.
3. Expand **Service team** to see the published departments. Your department
   opens first when you serve in that service. Open duty slots never appear to
   members.
4. Use the phone navigation for **Schedule**, **My Duties**, authorized
   **Songs** or **Manage**, and **More**. The app follows the device's light or
   dark appearance setting.
5. If no schedule has been published, the page says **Not published yet**.

### Use My Duties

- **My Duties** lists every upcoming personal assignment in time order and the
  prior 12 months of your own history.
- Opening a duty records **Seen** for that exact assignment version. This does
  not confirm that you can serve.
- Choose **Confirm I can serve** explicitly. A material assignment change clears
  the old confirmation and asks again.
- Duty detail may include short role guidance and one coordinator-provided
  resource link.

## Record unavailable dates

1. Open **More**, then **Unavailable dates**.
2. Choose one date or a date range. It is all day unless you add start and end
   times.
3. To repeat it weekly, choose weekly repetition and enter the required end
   date. Times are interpreted in Las Vegas time, including daylight-saving
   changes.
4. If the new unavailability overlaps a published duty, it still saves. The
   duty remains active and the app immediately offers a change request linked
   to that duty.

## Confirm or request a change

1. Open your duty and choose **Request a change**.
2. Select **Unavailable**, **Schedule conflict**, **Emergency**, or **Other**.
   The optional note is private to authorized coordinators and administrators.
3. The original assignment remains active while the request is pending.
4. Coordinators may claim the request for 24 hours, prepare a replacement, and
   then republish. It becomes **Resolved** only after the replacement is
   verified in the canonical Sheet and republished.
5. If a request is declined, the member sees a preset reason and any optional
   member-visible note; private scheduling notes are never exposed.

## Coordinator roster setup

1. Sign in with your username or email address and your password.
2. Before the first assignment, review every current roster member,
   unavailability record, and accommodation.
3. Add, edit, archive, or CSV-import roster members as needed.
4. Choose **Roster is current**. Any later roster change requires another
   confirmation.
5. Department instructions and sensitive accommodations remain private to the
   member, appropriate coordinators, and administrators.
6. An accommodation may block selected roles from Auto Assign. Manual
   assignment remains possible only through explicit coordinator review.

The coordinator starts with a combined readiness view across every managed
department. Each department/service is labeled **Requests waiting**, **Needs
assignments**, **Draft changes**, **Ready to publish**, or **Published**. Open
**Manage** for People, Requests, Songs, Department settings, and (for
administrators) System tools. A department selector never grants access to an
unmanaged department.

## Assign Worship duties

1. Choose either **Assign manually** or **Create automatic draft**; neither is
   hidden behind the other.
2. Manual assignment supports several row changes followed by one **Save
   draft**. Unsaved work remains in that browser and offers **Resume** or
   **Discard** after a reload.
3. Auto Assign supports **Balanced**, **Fixed order**, and auditable **Cast
   lots**. Select the exact incomplete services first. It fills open duties only
   and never replaces an existing assignment.
4. Unavailable members remain blocked unless the exact exception is confirmed.
   Same-service double duty remains blocked unless the pair is compatible or an
   authorized exception is recorded.
5. Encrypted scheduling details require a deliberate reveal. The audit records
   who viewed which record, never the private text.

Manual assignment is not a bypass: the server also enforces unavailable-member
confirmation and same-service double-duty rules. Auto Assign never publishes.

## Publish to the master Sheet

1. Review shows the Sheet revision and only the department columns that will
   change.
2. Review creates a token for the exact assignments and cell changes shown. A
   stale or changed draft cannot publish; refresh it to review the new facts.
3. Publishing writes the owned columns, reads them back, and succeeds only when
   they match.
4. Gaps, response counts, and unlinked roster names are visible. Gaps and
   unlinked names require an explicit warning acknowledgement but do not block
   publishing; invitations are offered for unlinked assignees.
5. Editing a published duty keeps the current published duty visible until the
   verified replacement is republished.
6. If the Sheet write succeeds but database finalization fails, the app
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

1. Open **Songs** from navigation or directly from an assigned Presider duty.
2. Use the one workspace for **Service plan**, **Runsheet**, **Library**, and
   **History & insights**.
3. Choose songs manually from the preserved catalog and select **Save plan**.
   Unsaved edits survive a reload in that browser.
4. If someone else saved a newer version, the stale save is rejected without
   deleting the Presider's local work.
5. Assigned Presiders, Worship coordinators, and administrators may edit.
   Worship members and departments on the administrator's viewer allowlist may
   read saved drafts; other allowed departments remain read-only.

## Alerts, calendar, offline copy, and support

- In **More**, members control assignment alerts, timed duty reminders, and
  change-request updates separately. Turning alerts on initially selects all
  three and 24-hour plus 2-hour reminders. **Send test alert** is rate-limited
  and can notify only the signed-in member.
- Notification previews are generic; names, duties, and private notes appear
  only after opening the signed-in app.
- A member may create one private calendar subscription, replace or revoke it,
  or download an authenticated `.ics` file. Events contain only the service
  label, time, and that member's role. Treat the subscription URL like a
  password.
- Optional offline storage contains only a bounded copy of the member's own next
  duties and is cleared on sign-out. It excludes team names, notes, resources,
  requests, accommodations, and coordinator data.
- **Support** sends Worship scheduling/app reports to administrators and the
  relevant coordinators. Account, privacy, and security reports go only to
  administrators.

## Worship invitation structure

- An administrator sends a private invitation to a coordinator.
- A coordinator sends private invitations to department members.
- One account may join several departments.
- Members, coordinators, and administrators use the same sign-in: a username or
  email address plus a password. Your account's module access and role decide
  which screens and actions are available after sign-in.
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

### Merge a duplicate roster entry

1. In **Manage → System tools**, choose exactly two entries from the same
   department.
2. Review both entries' assignments, history, account links, and canonical
   Sheet cells. Choose the survivor and enter an audit reason.
3. The app patches the canonical Sheet first, verifies the observed revision,
   and only then merges database references. It does not fuzzy-match names or
   merge automatically.

### Backup and aggregate usage

- **Create verified backup now** runs the encrypted backup pipeline and shows
  completion time, SHA-256 integrity hash, and destination status. It never
  offers raw private JSON in the browser.
- Aggregate Worship usage shows daily opens, unique signed-in users,
  confirmations, calendar setups, and change requests for one year. There is no
  member drill-down or retained cross-day visitor identity.

## Notifications

Members configure browser notifications in **More**. Lock-screen messages are
generic and never include a person, duty, schedule, or private note. Open the
authenticated app to see the details.

## Preaching Companion

Preaching Companion is parked in the production app for now. Anthony’s separate
private, fictional-data Mac/iPhone app remains available for his own testing. On
July 29, 2026, Anthony installed that private app from Safari and confirmed that
it opened from the iPhone Home Screen without an app sign-in. It uses its own
private identity and database; it is not the congregation's sign-in flow.

If Preaching Companion is opened for the congregation later, it will use the
same LV Zion account sign-in: username or email address plus password.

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

## Join and sign in to the shared app

1. Create an account at https://lvzion.vercel.app/signup, or open the private
   invitation link a leader gives you.
2. If you have no account or invitation, use [Ask for an account](https://lvzion.vercel.app/partner/request-access)
   and confirm your email address. A coordinator reviews the request and sends
   a one-use invitation when it is approved.
3. Open the one-use invitation within 72 hours. It can be revoked and replaced
   by the coordinator.
4. Choose a unique username and a password of at least 10 characters. Your
   account and any invitation placement become active when setup finishes.
5. On later visits, enter your username or email address and your password at
   https://lvzion.vercel.app/signin.

Usernames use 3–30 letters, numbers, periods, underscores, or hyphens and are
not case-sensitive. A new account starts without Worship Duty or Study Rooms;
ask a coordinator to add the module you need.

### Historical Preaching Companion invitations (parked)

The next two paragraphs describe the older Preaching Companion organization
prototype. That module is parked and closed in the current production release;
do not use these organization controls as a current member workflow.

To invite a new group leader, open **Organization → Structure**, choose **Add leader** (or **Edit leader** when replacing someone), then choose **Invite new leader**. An administrator can also select **Grant app administrator authority**. Email and phone remain optional. The current leader stays active until an invited replacement finishes setup.

If a leader chooses **Replace link**, the existing link stops working immediately. When the person has already started setup, the person must begin again with the new link.

### Use your email address to sign in (current shared app)

After your email address is confirmed, you can use it instead of your username
on the same sign-in form. Email is an identifier here, not a passwordless sign-in
link.

1. Confirm the address when LV Zion emails a verification link during sign-up or
   an address change.
2. At **Sign in**, enter that address and your password.
3. If you forget the password, choose **Forgot password?** and request a
   one-use reset link. The reset link sets a new password; it does not sign you
   in by itself.

Your address is stored encrypted, and the app only ever shows it back to you partly hidden (`m•••@example.com`). Changing it or removing it sends a notice to the old address, so nobody can move it quietly.

Coordinators and administrators use the same username-or-email plus password
form. Their account permissions control which member details and management
actions they can open.

### If you cannot sign in at all

Choose **Forgot password?** on https://lvzion.vercel.app/signin, enter the
confirmed email address on your account, and open the one-use reset link. Choose
a new password, then return to the sign-in form and use your username or email
with that password.

If your account has no confirmed email address, ask a coordinator or
administrator to add or confirm a recovery address for you. The reset link is
the only self-service way back in; it requires a verified address.

Do not forward an invitation or recovery link. It grants access to the person for whom it was created.

Existing members who were created before passwords were introduced should use
**Forgot password?** once before trying to sign in. The initial administrator
setup on a brand-new installation creates a username and password; its one-time
bootstrap passcode is an operator setup secret, not a member sign-in method.

## Historical Preaching Companion member workflows (parked)

The remaining sections describe the parked Preaching Companion prototype and
its fictional or unreleased scheduling workflows. They are not current live
Worship Duty or Study Rooms instructions.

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

## Historical Prime Time fallback

The previous Prime Time home is closed in the current production release. Its
route, public-board rules, and typed-name records remain preserved as historical
reference only. Legacy typed names are never reinterpreted as shared member
accounts.
