# Preaching Partner Scheduling — User Journeys

## Journey: Plan and publish a day

- **User:** Group leader
- **Starting situation:** The Monday–Thursday week contains availability, but some brothers are unpaired or have not responded.
- **Goal:** Publish complete, conflict-free pairs for one day.
- **Success is observable when:** Every published assignment has a time, place, two named members (or an explicitly approved group of three), and a visible response state for each person.
- **Steps the product must make clear:**
  1. Open **This week** and choose a day with unresolved items.
  2. Review the **Needs pairing**, **Awaiting response**, **Declined**, and **Conflict** queues.
  3. Select an unpaired member, then choose from compatible partners in either team within the leader's cohort.
  4. Confirm the overlapping time range and location; resolve any warning.
  5. Save as draft, review the day, then publish once.
- **Empty / loading / error / success behavior:** Empty says the day is ready and shows the published schedule. Loading uses skeleton rows without changing scope. A save race preserves the leader's choices and explains who became unavailable. Success announces the saved pair and offers **Undo** or **Pair next**.
- **Recovery or Undo:** Undo the most recent routine pair/unpair; keep cancelled or changed assignments in the audit trail. Publishing and destructive deletion require explicit review.
- **Phone-specific consideration:** Use a four-step full-screen flow: first member → partner → time/place → review. Keep one sticky primary action.
- **Keyboard / assistive-technology consideration:** Pairing is fully operable through buttons and lists; drag-and-drop is optional desktop enhancement only. Focus returns to the originating member after closing the picker.

## Journey: Confirm this week's preaching

- **User:** Brother/member
- **Starting situation:** A leader has published one or more assignments.
- **Goal:** Know exactly when, where, and with whom he is scheduled, then respond.
- **Success is observable when:** His assignment shows **Confirmed** or **Can't make it**, the leader sees the same response, and an accessible status message confirms the update.
- **Steps the product must make clear:**
  1. Open **My week** and see Monday–Thursday at a glance.
  2. Open an assignment card with partner, date, continuous time range, location, and directions.
  3. Choose **Confirm I'm preaching** or **I can't make it**.
  4. Review the updated state and any next step.
- **Empty / loading / error / success behavior:** No assignment is distinct from awaiting publication. Offline/network failure retains the chosen response and provides Retry. Success uses text plus color/icon reinforcement.
- **Recovery or Undo:** A member may change a confirmation; a later decline reopens the assignment as **Needs partner** and alerts the leader without deleting history.
- **Phone-specific consideration:** The next assignment and response buttons appear before the broader cohort schedule.
- **Keyboard / assistive-technology consideration:** Buttons have visible labels and at least 44px preferred height; status changes use `role="status"` and do not rely on color.

## Journey: See both groups without seeing another age cohort

- **User:** Brother/member or group leader
- **Starting situation:** The user belongs to one age cohort containing two operational teams.
- **Goal:** Browse the roster and published daily schedule for both teams in that cohort.
- **Success is observable when:** Both allowed teams are visible, and no name, count, search result, URL, export, or API response reveals another cohort.
- **Steps the product must make clear:**
  1. Open **People** or **Schedule**.
  2. Choose **Both groups**, **Group 1**, or **Group 2**.
  3. Search or filter within the permitted cohort.
- **Empty / loading / error / success behavior:** A forbidden or nonexistent cohort returns the same generic not-found state. Cached protected responses are private and not shown after sign-out.
- **Recovery or Undo:** If a person is assigned to the wrong cohort, only the overseer can correct membership; the change is audited.
- **Phone-specific consideration:** Group filter is a segmented control; it never changes the privacy boundary.
- **Keyboard / assistive-technology consideration:** The selected group is announced and reflected in the page heading; hidden cohorts are not present in the accessibility tree or response payload.

## Journey: Overseer resolves exceptions across cohorts

- **User:** Overseer
- **Starting situation:** Multiple age cohorts may have unfinished schedules.
- **Goal:** Find the cohorts needing attention without exposing all details at once.
- **Success is observable when:** The overseer can see exception counts by cohort, enter one cohort, make an authorized correction, and return to the same overview.
- **Steps the product must make clear:**
  1. Open the all-cohort dashboard.
  2. Sort by unpaired, declined, awaiting response, or conflict count.
  3. Enter a cohort and use the same leader scheduling workspace.
  4. Make and audit an override when necessary.
- **Empty / loading / error / success behavior:** A complete cohort says **Ready**. Errors never fall back to stale cross-cohort data.
- **Recovery or Undo:** Routine corrections offer Undo; role/scope changes require re-authentication and are append-only audited.
- **Phone-specific consideration:** Cohort cards replace the desktop roll-up table.
- **Keyboard / assistive-technology consideration:** Scope changes update the document title/heading and move focus to the new page heading.

## Journey: Establish the roster safely

- **User:** Overseer during rollout
- **Starting situation:** Legacy sign-ups contain free-text names and four combined demographic labels, with possible duplicates and multiple devices.
- **Goal:** Create an authoritative member roster and map history without guessing.
- **Success is observable when:** Every active profile has one verified cohort, one of its two teams, and the correct role; ambiguous legacy rows remain in a review queue.
- **Steps the product must make clear:**
  1. Create cohort and team names.
  2. Import/invite members and set membership explicitly.
  3. Review duplicate names, unknown people, and unclear legacy mappings.
  4. Approve staged history/availability migration.
- **Empty / loading / error / success behavior:** Imports provide a preview, exact row errors, and a downloadable exception report. Nothing is partially promoted on failure.
- **Recovery or Undo:** Backup and rollback are verified before cutover; legacy tables remain read-only temporarily.
- **Phone-specific consideration:** Roster import and bulk mapping are desktop-only administrative tasks.
- **Keyboard / assistive-technology consideration:** The mapping table supports native controls, error summaries, and logical row navigation.
