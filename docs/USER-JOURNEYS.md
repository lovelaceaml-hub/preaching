# LV Zion — Launch User Journeys

Last updated: August 10, 2026

> **Current-release note — August 9, 2026:** Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md)
> for the live route and permission boundary. The Worship workflows below remain
> current; the Companion journeys are parked history, and the current `/rooms`
> page is a public read-only board rather than a booking workspace.

## Current shared-account journey

1. **Create or accept access:** A visitor can open [Sign up](https://lvzion.vercel.app/signup),
   or request access at [Request access](https://lvzion.vercel.app/partner/request-access).
   Invitation acceptance ends in the ordinary username/email-plus-password form.
2. **Sign in:** Every account uses [Sign in](https://lvzion.vercel.app/signin) with
   a username or confirmed email and a password. [Forgot password](https://lvzion.vercel.app/signin)
   requires a confirmed email. Manual logout ends the current session.
3. **Home:** The server derives module cards. A new grant-less account sees
   **No apps yet — ask your coordinator**; Preaching is a non-clickable
   **Coming soon** card.
4. **Worship:** A signed-out visitor opening [Worship Duty](https://lvzion.vercel.app/worship)
   returns to sign-in with its return path. A signed-in actor must have Worship
   access or administrator authority; denial is shown before Worship data is read.
5. **Study Rooms:** [The public board](https://lvzion.vercel.app/rooms) is redacted
   and read-only. Protected `/api/rooms/*` calls require a server-derived Rooms
   grant or administrator authority. The current page does not expose booking or
   manage controls; actual booking remains at [lvrooms.web.app](https://lvrooms.web.app).

## Member checks Worship Duty

- **Start:** The member signs in once with the shared LV Zion account.
- **Journey:** `/worship` opens the next church service as a compact summary. A
  later-duty notice links to My Duties. The published team expands into
  department accordions, opening the member's relevant department first.
- **My Duties:** A separate chronological view shows every upcoming personal
  assignment and 12 months of the member's own history.
- **Empty state:** When nothing has been published, the page says **Not
  published yet**.
- **Success:** Opening detail records Seen for that assignment version. The
  member explicitly selects Confirm I can serve or submits a categorized change
  request with an optional private note. Material changes require reconfirmation.
- **Personal controls:** More holds availability, alert categories/timing,
  private calendar feed/download, offline-own-duty storage, and support.
- **Privacy:** Lock-screen notifications are generic. Offline storage excludes
  team names, notes, resources, requests, accommodations, and coordinator data.

## Member records unavailable time

- **Journey:** Choose an all-day date/range, optional times, or weekly repetition
  with a required end date, then save.
- **Overlap:** The availability saves even when it overlaps an active duty. The
  app states that the duty remains active and offers a pre-linked change request.
- **Control:** Only authorized scheduling roles can deliberately reveal encrypted
  scheduling details; the reveal audit records actor and record, never the text.

## Coordinator confirms a department roster

- **Start:** The coordinator signs in with the shared username/email-plus-password
  form and has a server-derived Worship membership, grant, or administrator role.
- **Journey:** A blocking first-use review shows the current roster revision,
  members, unavailability, and accommodations. The coordinator may add, edit,
  archive, or CSV-import roster entries.
- **Constraint:** Every roster mutation advances the revision and invalidates
  the prior confirmation.
- **Success:** Assignment tools unlock only after the current revision is
  confirmed.

## Coordinator prepares and publishes Worship duties

- **Start:** A readiness view combines every managed department and labels the
  next action: Requests waiting, Needs assignments, Draft changes, Ready to
  publish, or Published.
- **Journey:** Assign manually and Create automatic draft are equal entry
  actions. Manual changes save as one multi-row draft. Auto Assign uses an
  explicit service checklist, fills open duties only, and preserves existing
  assignments. Balanced, fixed-order, and auditable Cast Lots remain.
- **Recovery:** Unsaved drafts survive reload in that browser and offer Resume
  or Discard. A detected server revision offers Review update without replacing
  local work.
- **Review:** The coordinator sees every affected service, changed cell, current
  Sheet revision, gaps, unlinked names, and nonblocking response counts.
- **Publish:** The server rejects stale revisions, writes only the
  coordinator’s department role columns, rereads the Sheet, and verifies the
  result.
- **Success:** A verified match publishes. Gaps or unlinked names may publish
  only after an explicit warning; unlinked assignees offer invitations. Any
  material edit returns to draft and resets member confirmation.

## Coordinator resolves a duty change request

- **Start:** Every coordinator in the affected department receives a generic
  alert. A coordinator may claim the request; the visible claim is nonexclusive,
  takeover-capable, and expires after 24 hours.
- **Journey:** Pending → Claimed → Replacement prepared. The original duty stays
  active and the member sees a preset status/reason.
- **Success:** Resolved is allowed only after the replacement is verified in the
  canonical Sheet and republished.

## Administrator creates standard services and roles

- **Start:** The administrator records the Trumpets and Passover dates.
- **Journey:** The app drafts Tuesday and three Saturday services using the
  seasonal or normal times. The administrator reviews the drafts before saving.
- **Role creation:** Preview identifies the new Sheet column. Confirmation
  writes the role header and protected metadata row, reads them back, and then
  saves the stable role identity.
- **History:** Used departments and roles can be archived. Only never-used
  records may be permanently deleted.

## Presider prepares the song plan

- **Start:** The assigned Presider opens the service and creates or reopens the
  saved plan.
- **Journey:** One Songs workspace contains plan, library, history/insights, and
  runsheet. Manual selection always works and Save plan is explicit. Unsaved
  edits survive locally; a stale save is rejected without losing them.
- **Authority:** The assigned Presider, Worship coordinators, and administrators
  edit.
- **Visibility:** Worship members, administrators, and members of an
  administrator-controlled department allowlist view every saved draft. Other
  authorized departments remain read-only.

## Production Sheet connection

- The app-owned `LV Zion Schedule` tab is connected through the restricted Google
  service account; the human `2026 Entry` tab remains untouched.
- The production import contains 134 published services and the roster import
  contains 49 entries across five departments; Media has no names in the Sheet.
- The live app keeps the Firebase Worship scheduler as a preserved rollback
  reference. No browser path reads Firebase directly.

## Historical Preaching Companion journeys (parked)

## Member completes the preaching-to-follow-up loop

- **User:** A Male Young Adults member with a published assignment.
- **Starting situation:** The member and assigned partner have confirmed a date, time, and place.
- **Goal:** Record what happened without re-entering the assignment context, then know the next ministry action.
- **Success is observable when:** The shared assignment report is complete and any new or existing contacts show the correct partner, place, date, activity, and next follow-up.
- **Steps the product must make clear:**
  1. Open **Record results** from the assignment.
  2. Choose **No new contact**, **Add new contact**, or **Update existing contact**; repeat contact actions when the team met more than one person.
  3. Count each person using the exact adult/young-adult/student category and age/sex segment.
  4. Review the shared report and finish it once.
- **Empty / loading / error / success behavior:** No-contact is a valid completed result. Saving shows bounded progress, failed items retain entered content, and success links directly to the contact or Today.
- **Recovery or Undo:** A team member can reopen an unfinished report. Duplicate taps reuse one idempotency key. A completed report can receive additional append-only contact activity without rewriting history.
- **Phone-specific consideration:** The journey is one column with one dominant action and no side-by-side form.
- **Keyboard / assistive-technology consideration:** Every choice has a text label; step changes move focus to the new heading and announce save/error status.

## Member follows up with a private contact

- **User:** A contact owner or named collaborator.
- **Starting situation:** A contact was created from an assignment or manually.
- **Goal:** Call, text, schedule a study, record an interaction, or update study progress.
- **Success is observable when:** The append-only history identifies the actor and activity, the seven-day follow-up calculation changes, and completed subjects appear in course progress.
- **Steps the product must make clear:**
  1. Open the contact from **Follow up today**, **Upcoming studies**, or **Contacts**.
  2. Choose Call, Text, Log activity, or Schedule study.
  3. Record outcome, optional response score, subjects, and an optional note.
- **Empty / loading / error / success behavior:** First-contact and no-phone states explain the next available action; private data never appears in an error message.
- **Recovery or Undo:** Draft input stays in place after a recoverable error. DNC removes reminders but preserves history.
- **Phone-specific consideration:** Call and Text use native phone links, followed by a visible **Log what happened** prompt.
- **Keyboard / assistive-technology consideration:** Course/subject choices are labeled checkboxes or buttons with pressed state, never color-only chips.

## Owner controls contact sharing

- **User:** The member who owns a contact.
- **Starting situation:** The owner’s current group has read-only activity-feed visibility by default.
- **Goal:** Restrict the contact to owner/partners, add/remove a preaching partner, or appoint a Bible teacher.
- **Success is observable when:** The sharing summary names exactly who can see the contact and the server returns it only to that scope.
- **Steps the product must make clear:**
  1. Open **Privacy & partners** from the contact.
  2. Choose Partner or Bible teacher, or switch between **My current group** and **Owner and partners only**.
  3. Review and save the exact visibility change.
- **Empty / loading / error / success behavior:** No eligible partners is a valid empty state. Group moves immediately follow the owner’s current group.
- **Recovery or Undo:** The owner can remove a collaborator; a collaborator can remove themself. Other collaborators cannot broaden access.
- **Phone-specific consideration:** Privacy changes use a focused page, not an icon-only popover.
- **Keyboard / assistive-technology consideration:** The visibility sentence updates in a polite live region.

## Administrator builds the pilot organization

- **Start:** No authoritative roster is imported.
- **Journey:** Create/edit Male Young Adults groups, appoint/edit group and unit leaders, and enroll Anthony plus a backup administrator.
- **Success:** Every appointment and placement is explicit, scoped, historical, and recoverable without exposing another age group.
- **Failure handling:** Archive previews active people, leaders, and invitations inside the dialog; empty children cascade transactionally. Stale or conflicting changes fail visibly, and archived parents are restored before children.

## Leader invites a person

- **Start:** The leader has an active canonical group or unit appointment.
- **Journey:** Choose the recipient title/name and fixed role/placement, optionally create a missing group/unit in place, create a 72-hour one-use link, then manually share or copy it.
- **Recipient:** Open the link, review title and placement, accept, and complete the ordinary username/email-plus-password account setup.
- **Success:** The member never selects a different scope, and the server grants only the placement and modules approved in the invitation.
- **Recovery:** The leader can revoke or replace a pending link. A member with a verified address uses **Forgot password**; otherwise a coordinator first adds or confirms the recovery address in **Members & access**.

## Leader shares one reusable group link

- **Start:** A group or unit leader opens Organization → Invitations.
- **Journey:** Create/replace the scoped reusable link and send it to the whole group. Each recipient enters a name/title and receives a private status page.
- **Approval:** The leader records a reason and approves or declines each request. Approval atomically creates a private one-use setup invitation.
- **Success:** Reusing the shared link never creates an account by itself, and one person’s approval does not approve another.
- **Concurrency:** The first completed review wins; a stale second review is rejected.

## Member confirms weekly availability

- **Start:** The saved template covers Monday–Sunday, 6 AM–10 PM.
- **Journey:** Choose each day’s state/window, choose whether it repeats until changed or needs weekly confirmation, and save the displayed week.
- **Success:** Confirmed positive availability appears to same-age members for partner selection; private notes and unavailable times do not.
- **Delegation:** An authorized leader may answer for a nonresponder with method/reason; the member’s later self-response replaces it while preserving history.

## Leaders prepare and publish

- **Start:** Members have confirmed availability.
- **Journey:** Generate regular suggestions or cast lots, inspect gaps/warnings, approve/edit/reject/lock, apply selected teams, review all seven days, and publish with the current revision on Sabbath.
- **Success:** Each assignment has two partners (or a justified three-person exception), at least one shared hour, no overlap, and an approved location.
- **Concurrency:** If another leader changes the week, a stale action is rejected and the user refreshes.
- **Authority:** Unit leaders prepare but cannot publish. Group leaders and global schedulers publish.

## Member creates a preaching schedule

- **Start:** The member has confirmed Available for the complete chosen time.
- **Journey:** Open Current week or Next planning week, choose the day/time/place, optionally select an available same-age partner, enter a known cross-age username, or leave Partner needed.
- **Success:** The schedule is immediately active, the partner/leaders are notified, and the schedule visibly awaits leader review without blocking preaching.
- **Safety:** The server rejects unavailable/unknown same-age time, overlaps, inactive people, and invalid places. Cross-age roster details are never exposed.
- **Change:** The creator or authorized leader may cancel. Either partner can change the current/requested location.

## Member keeps a calendar synchronized

- **One time:** Download the current noncancelled schedule as an `.ics` file.
- **Always:** Create a private subscription feed with stable assignment UIDs and increasing versions.
- **Change/cancel:** Location/schedule changes update the event. Cancellation remains in the feed as `STATUS:CANCELLED` so a subscribed calendar can remove/update it.
- **Control:** Replacing or revoking the feed invalidates the previous secret address.

## Partner chooses or changes a place

- **Start:** A published assignment is visible to its partners.
- **Journey:** Browse University campuses, The Strip, Community, regions/clusters, save favorites, select a location, or request a genuinely new place for leader approval.
- **Change:** Either assigned partner can change the location with a reason. A capacity warning requires a deliberate override reason.
- **Success:** History records the actor and old/new place, both partners’ confirmations reset, and action-needed notices are queued.

## Each partner confirms twice

- **Publication:** After the Sabbath publication, each partner personally confirms the current assignment version.
- **Day-of:** On the actual date in `America/Los_Angeles`, each partner confirms again.
- **Success:** Both independent states show confirmed.
- **Missing response:** The assignment remains active; the partner and leaders see action needed.
- **Revision:** A changed location or schedule resets the relevant current state and requires reconfirmation.

## Member chooses optional texting

- **Start:** No phone is required or stored.
- **Journey:** Enter a phone, receive a Twilio Verify code, confirm ownership, consent, and choose reminder categories.
- **Success:** The number is encrypted and hidden; only the sending service decrypts it transiently.
- **Control:** The member can replace/delete the number, disable categories, opt out, or reply STOP. HELP returns assistance instructions.
- **Operations:** Failed/duplicate webhooks and deliveries are tracked without revealing the number.

## Member browses safely

- **Journey:** View active names/groups, all published Male Young Adults schedules, and confirmed positive availability.
- **Success:** Private drafts, units, roles, unavailable times, availability notes, phones, and other age groups are absent from both the screen and API payload.
- **Cross-group teams:** Group labels explain the pairing without revealing unit membership.

## Controlled rollout and cutover

- **Start:** Legacy root remains public.
- **Journey:** Back up Supabase, rehearse migration in an isolated preview, pass real-device/Twilio tests, train leaders, and invite one group at a time.
- **Go-live:** Complete one Monday–Sunday cycle without a serious privacy/security defect.
- **Cutover:** Keep Preaching Companion at the existing root only after the gate. Preserve legacy rows as private/read-only history; never infer identities from typed names. Retire the empty contact tracker with a link, not deletion.

## Study Rooms public board and protected API boundary

### Planned unified scheduler review (Section 1)

The local-only fictional route `/rooms-unification-preview` exercises the next
Rooms journey without changing the live public board. It covers generic public
Open/Reserved occupancy; one-tap Rooms access request and submitted success;
member availability → exact ending → purpose/details → explicit confirmation →
success → My Reservations; two abbreviated recent updates; collapsed 90-day
history; check-in, extension, cancellation, End Early, calendar, transfer, issue,
and reminder actions; priority alternatives/request/submitted notice; displaced
member recovery; priority waitlist offer/claim; and the coordinator day map with
access, override, appeal, waitlist, transfer, issue, and push-failure queues.
Public fixture content has no names or purposes, shared names are abbreviated, and
override text explicitly excludes sensitive details. Anthony approved the
complete phone/desktop prototype on August 10, 2026; the separate Revision 4
fidelity package is frozen with 15 references and a SHA-256 manifest in commit
`8c775fbc97812f63d6ba6faefe287f606574cb56`. Post-commit integrity verification
passes all 15 manifest/reference hashes and `design:review` report generation
passes. The deliberate legacy `/rooms-preview?...` comparison differs by
3.173%–17.229%; that is the
open Sections 2–7 implementation target, not a Section 1 failure. This is not a
claim that production booking is enabled.

- **Start:** Anyone opens [Study Rooms](https://lvzion.vercel.app/rooms) without
  a session.
- **Journey:** Read the redacted day board. The current page does not offer a
  booking or management workflow.
- **Protected boundary:** Authenticated `/api/rooms/*` endpoints require a
  signed-in actor with Rooms access or administrator authority; the browser never
  derives that access.
- **Booking:** Use [lvrooms.web.app](https://lvrooms.web.app), whose calendar is
  separate from LV Zion's imported board.

## Room Coordinator manages the service day

- **Start:** An app administrator has appointed the signed-in person as an
  active Room Coordinator.
- **Journey:** The current public LV Zion page does not expose coordinator
  management controls. Protected Rooms APIs retain server-side authorization for
  any future management surface.
- **Success:** Every privileged change is authorized server-side, conflict
  checked, and written with an immutable audit event in the same transaction.
- **Boundary:** App administrators may manage all rooms and appoint or end Room
  Coordinators through any future protected management surface. The retired
  shared Admin PIN and passkey step-up flow are not current LV Zion
  authentication paths and no fixed credential value belongs in documentation.

## Lobby TV shows the safe room timetable

- **Start:** A lobby display opens `/rooms/tv` without a member session.
- **Journey:** Choose an eligible Tuesday or Saturday and read four Study Room
  lanes, service bands, current-time position, and connection status.
- **Privacy:** Show confirmed Study Room allocations only, abbreviated names,
  and safe purpose labels. Never expose owner IDs, notes, free-text Other
  details, pending requests, Whiteboards, TVs, or management controls.
- **Recovery:** Keep the last privacy-safe schedule during reconnect and refresh
  it when the public endpoint verifies newer data.
