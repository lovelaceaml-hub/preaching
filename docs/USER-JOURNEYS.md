# Preaching Partner Scheduling — User Journeys

## Journey: Build the organization and appoint leaders

- **User:** App admin
- **Starting situation:** The church has age groups, a variable number of groups inside each one, and smaller units that change over time.
- **Goal:** Keep the app structure and leadership accurate without editing code.
- **Success is observable when:** The admin creates Female Young Adults with Groups 1–3, adds units where needed, sends a Group 1 leader invite, and the accepted account receives exactly that scope.
- **Steps the product must make clear:**
  1. Open **Organization** and add or select an age group.
  2. Add, rename, reorder, archive, or restore groups and units.
  3. Choose a group, select **Appoint group leader**, and send an invite.
  4. See Pending, Accepted, Expired, or Revoked status and replace a leader safely.
- **Empty / loading / error / success behavior:** New age group explains the next step: add its first group. Archiving previews affected members, leaders, invitations, and future assignments. Success repeats the person's role and full placement.
- **Recovery or Undo:** Archive rather than hard-delete; restoring preserves history. Revoking an unaccepted invite immediately invalidates it. Replacing a leader ends the old role without deleting past activity.
- **Phone-specific consideration:** Simple add/edit works on phone; bulk organization and migration use desktop.
- **Keyboard / assistive-technology consideration:** Hierarchy is represented with headings/lists, not visual indentation alone; reorder has Move up/down buttons as an alternative to dragging.

## Journey: Invite a unit leader or member

- **User:** Group leader or unit leader
- **Starting situation:** The inviter already has an authoritative age-group/group/unit scope.
- **Goal:** Invite someone who joins the correct place automatically.
- **Success is observable when:** A group leader invites a unit leader or member into the assigned group, or a unit leader invites a member into the assigned unit, and the recipient never chooses a different age group/group/unit.
- **Steps the product must make clear:**
  1. Select **Invite person**.
  2. Confirm role and the inherited placement shown in plain text.
  3. Enter the approved delivery address and send.
  4. Recipient opens the one-use invite, verifies identity, reviews placement, and accepts.
- **Empty / loading / error / success behavior:** Expired/revoked/used/wrong-recipient links reveal no private roster data and provide a contact-leader recovery path. Success shows “Joined Female Young Adults · Group 1 · Unit A.”
- **Recovery or Undo:** Inviter can revoke/resend a pending invite. Moving an accepted member later is a separate audited action; invites are never silently edited after sending.
- **Phone-specific consideration:** Acceptance is one short page with large Accept button; it does not ask the recipient to recreate known information.
- **Keyboard / assistive-technology consideration:** Placement and role are visible text; errors attach to the relevant field and summarize at the top.

## Journey: Plan the coming week on Saturday

- **User:** Group leader, assisted by unit leaders
- **Starting situation:** All groups in the age group are together. Members have posted availability for the coming Monday–Thursday week, with some Unknown responses.
- **Goal:** Schedule time, partner, and location for every available member.
- **Success is observable when:** Each published assignment has two explicit members, date, continuous time range, location, and no unresolved conflict.
- **Steps the product must make clear:**
  1. Open **Saturday planning**; it defaults to the next Monday–Thursday week.
  2. Review Missing availability, Needs partner, Needs location, and Conflict queues.
  3. Select an unpaired person. See compatible candidates from the same group first, followed by **Other groups in this age group**.
  4. Choose a partner, common time, and location; save the draft and continue with **Pair next**.
  5. Review all four days and publish the whole week once.
- **Empty / loading / error / success behavior:** A ready week says how many pairs will be published. No compatible partner explains availability/overlap conflicts. A stale save preserves selections and shows what another leader changed. Publication reports exact assignments and notification failures.
- **Recovery or Undo:** Routine pair/unpair actions offer Undo. Publication is revisioned and idempotent; changed assignments retain history.
- **Phone-specific consideration:** Four-step full-screen flow: first member → partner → time/place → review. Tablet/desktop uses week, schedule, and exception panes.
- **Keyboard / assistive-technology consideration:** Pairing is fully operable with buttons/lists; drag is never required. Focus returns to the saved pair.

## Journey: Confirm the pair during the week

- **User:** Assigned member
- **Starting situation:** Saturday's schedule is published and the person's assignment is awaiting a weekday check-in.
- **Goal:** Confirm that the member is still available and still going with the scheduled partner, or report a change.
- **Success is observable when:** The assignment shows **Still available — we're going** or **Plans changed**, the assigned partner sees the simple state, and leaders see the action needed.
- **Steps the product must make clear:**
  1. Open **Today** or the notification deep link.
  2. Review partner, day, time, and location.
  3. Select **Still available — we're going** or **Plans changed**.
  4. See the updated personal state and the partner's Awaiting/Confirmed/Changed state.
- **Empty / loading / error / success behavior:** No assignment is distinct from unpublished. Network failure retains the attempted response with Retry and never looks confirmed. A changed partner or location is emphasized before reconfirmation.
- **Recovery or Undo:** Response may be changed; a later Plans changed response preserves history and reopens the leader's Needs attention queue.
- **Phone-specific consideration:** The next assignment and response buttons appear before the broader age-group schedule.
- **Keyboard / assistive-technology consideration:** Status changes use `role="status"`, visible text, and 44px preferred controls.

## Journey: See every group in the age group—and no other age group

- **User:** Member, unit leader, or group leader
- **Starting situation:** The user belongs to one age group that may contain one, three, or more groups.
- **Goal:** Browse the display-safe roster and published schedule for the entire age group.
- **Success is observable when:** **All groups** and every current group appear dynamically, cross-group pairs are understandable, and no name/count/search/API response reveals another age group.
- **Steps the product must make clear:**
  1. Open **People** or **Schedule**.
  2. Choose **All groups** or any current group; optionally narrow to a unit.
  3. Search or filter inside the age group.
- **Empty / loading / error / success behavior:** A forbidden and nonexistent age-group URL return the same generic state. Archived groups remain in historical assignments but not ordinary active filters.
- **Recovery or Undo:** Placement changes require an authorized leader/admin and are audited.
- **Phone-specific consideration:** Group filters horizontally scroll or open a labeled chooser when there are many; the interface never assumes exactly two.
- **Keyboard / assistive-technology consideration:** Dynamic filters announce selection/count; hidden age groups never enter the accessibility tree or payload.

## Journey: Migrate the current free-text sign-ups safely

- **User:** App admin during rollout
- **Starting situation:** Legacy rows contain typed names and combined labels such as Young Adult Female, without stable people or group/unit placement.
- **Goal:** Establish the authoritative hierarchy and preserve history without guessing.
- **Success is observable when:** Every active profile has one verified age group, group, optional unit, and role; ambiguous rows remain in a review queue.
- **Steps the product must make clear:**
  1. Create the real age groups, groups, units, and group-leader appointments.
  2. Import/invite members and map legacy identities explicitly.
  3. Review duplicates, multiple devices, unknown names, and unclear placement.
  4. Approve staged availability/assignment history.
- **Empty / loading / error / success behavior:** Preview shows exact row errors and a downloadable exception report; nothing partially promotes on failure.
- **Recovery or Undo:** Restore-tested backup and rollback precede cutover; legacy tables remain temporarily read-only.
- **Phone-specific consideration:** Bulk mapping is desktop-only.
- **Keyboard / assistive-technology consideration:** Native controls, error summaries, and logical row navigation.
