# LV Zion — Design Direction

Last updated: August 10, 2026

> **Current-release note — August 9, 2026:** This is the approved visual system,
> not the live permission contract. Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md)
> for production behavior: Worship is available, Study Rooms is currently a
> public read-only board, and Preaching Companion is parked.

> Anthony selected **Service Timeline** for Worship Duty on July 29, 2026.
> Keep its continuous time spine, editorial type, warm paper, and guided
> service-by-service sequence intact. Preaching Companion’s previously approved
> Companion Path remains unchanged.

## Worship Duty direction brief

- **Audience:** Members checking their duty quickly and a small coordinator
  group preparing several departments.
- **First successful moment:** A coordinator confirms the roster, fills an open
  duty, reviews the exact Sheet patch, publishes, and sees verified success. A
  member opens Schedule and recognizes their own duty immediately.
- **Primary task:** Move from current roster and services to a complete,
  published department schedule without losing Sheet ownership or constraints.
- **Constraints:** One shared identity, phone-first member view, efficient
  desktop coordination, WCAG 2.2 AA, Instrument Sans, Lucide, no emoji, no
  church/cross imagery, and fictional approval data.
- **Canonical viewports:** 390 × 844 and 1440 × 900.
- **Gallery:** `/worship-directions`.

### Command Board

- Decisive, panoramic, exact.
- Weekly service matrix, high-contrast exception band, and selected-service
  inspector.
- Best for coordinators who need unfinished work and ownership visible at once.

### Service Timeline

- Ceremonial, paced, reassuring.
- Date rail and continuous time spine from service through publish.
- Best for one-service-at-a-time planning and member context.
- **Approved by Anthony:** July 29, 2026.
- **Approved route:** `/worship-directions/service-timeline`.
- **Approval revision:** 1.
- **Fidelity package:** `tests/worship-design-fidelity/approved`.
- **2026 redesign refinement:** Keep the cream, burgundy, navy, and gold
  editorial direction while changing the signed-in information architecture to
  Schedule, My Duties, authorized Songs/Manage, and More. Remove the role switch.
  Member desktop stays compact and centered; coordinator workspaces may widen.
- **Dark-mode exception:** Follow-device dark mode ships with complete semantic
  tokens and WCAG 2.2 AA contrast. Anthony explicitly left its art direction to
  implementation judgment, so there is no separately approved dark Figma frame.
- **Frozen exception:** `/demo/worship` remains visually and functionally
  unchanged. Signed-in and public Worship intentionally differ.

### Department Desk

- Tactile, collegial, adaptable.
- Trusted roster rail paired with an assignment tray and constraint inspector.
- Best when roster conditions must remain beside every placement decision.

The complete fictional coordinator/member journeys and empty, loading, stale,
and success states are recorded in
[WORSHIP-DESIGN-DIRECTIONS.md](WORSHIP-DESIGN-DIRECTIONS.md). Command Board and
Department Desk remain decision records only and must not be blended into the
approved implementation.

## Preaching Companion

> Anthony approved **Companion Path** on July 29, 2026. The three fictional phone-and-desktop directions remain available at `/companion-directions` as the decision record. The existing scheduling design record remains below as historical context.

## Preaching Companion direction brief

- **Audience:** Male Young Adults members and the leaders who prepare their schedule.
- **First successful moment:** A member records the result of a published assignment and sees the resulting private contact/follow-up already connected to the correct partner, place, and date.
- **Primary task:** Move from today’s assignment to the next ministry action with minimal re-entry.
- **Constraints:** Phone-first, installable, English-only pilot, WCAG 2.2 AA, private contacts, no church/cross imagery, no emoji, one Lucide icon family, and the current secure role model.
- **Realistic content:** Monday 5:30–6:30 PM at Boca Park with Br. Samuel and Br. Mateo; new contact Jordan; follow up after seven days; Staff of Moses study scheduled Tuesday at 6 PM.

## Approved Companion art direction

- **Audience truth:** Male Young Adults members are usually checking the app between other responsibilities. They need the next clear action and enough context to trust it, not a dense contact-management system.
- **Moment:** A partner finishes preaching, records the result once, and immediately sees that the place, team, contact, next follow-up, and study progress stayed connected.
- **Concept sentence:** Preaching Companion is one calm path from weekly preparation to faithful follow-up.
- **Three adjectives:** connected, composed, encouraging.
- **Signature move:** A slim terracotta route visually joins **Prepare → Assigned → Report → Follow up**. The active step, not decoration, receives the strongest emphasis.
- **Composition rule:** Phone uses one action-led stream. Desktop keeps the same stream as the wide main column and places upcoming studies/follow-ups in one narrow right rail.
- **Type voice:** Instrument Sans, direct sentence-case labels, strong action verbs, short supportive explanations, and restrained uppercase only for small orientation labels.
- **Color and material logic:** Warm paper and quiet borders feel private and human; slate carries identity and sensitive report surfaces; terracotta identifies the next action; sage confirms completion. Color always accompanies text or an icon.
- **References:** The existing calm Preaching Partner system and the July 11 internal prototype provide continuity. The approved result evolves them; it does not import prototype behavior.
- **Anti-goals:** No CRM dashboard, public leaderboard, church/cross motif, gamified score, drag-only workflow, emoji, leader surveillance, or decorative animation.
- **Phone translation:** Today opens on the path, next assignment, **Record results**, overdue follow-ups, and upcoming studies. Bottom navigation is Today, Schedule, Contacts, Places, Me.
- **Desktop translation:** The path and assignment occupy the main column; the right rail contains only time-sensitive contact care. Organization tools remain separate.

## Companion direction exploration

### A. Companion Path — recommended

- **Adjectives:** connected, composed, encouraging
- **Motif:** One continuous route from Assignment to Result to Follow-up.
- **Hierarchy:** Next action → assignment context → shared result → upcoming follow-up.
- **Phone:** A single action-led stream with a narrow progress path and one prominent **Record results** button.
- **Desktop:** A calm main journey with today/assignment at left-center and follow-up/study commitments in a narrow right rail.
- **Why:** It best explains that scheduling and contact care are one workflow while preserving the current warm, trusted visual system.

### B. Field Notes

- **Adjectives:** grounded, personal, attentive
- **Motif:** A structured field notebook with dated entries and labeled sections.
- **Hierarchy:** People and notes → today’s appointment → activity log → study progress.
- **Phone:** Contact-forward cards with a compact assignment bookmark and a persistent **Log activity** action.
- **Desktop:** Contact index on the left, active contact journal in the center, next actions on the right.
- **Tradeoff:** Best for ongoing ministry care, but weekly scheduling feels more like supporting context.

### C. Ready Board

- **Adjectives:** clear, efficient, accountable
- **Motif:** A four-lane readiness board: Prepare, Assigned, Report, Follow up.
- **Hierarchy:** Action queue → current lane → exceptions → completed work.
- **Phone:** Stacked readiness lanes showing only items that need the member now.
- **Desktop:** Operational board with counts, assignment/report status, and compact follow-up cards.
- **Tradeoff:** Best for leader oversight and high-volume use, but feels less personal for contact care.

## Companion approval status

- **Selected direction:** Companion Path, approved by Anthony on July 29, 2026.
- **Implementation:** The member shell, Today, Contacts, contact detail, and assignment-report journeys now follow this direction.
- **Release instruction:** Preserve the complete journey, all privacy states, and the quality gate in `UI-QUALITY-REPORT.md`; the design decision does not waive the preview, first-time-user, physical-device, or pilot-week gates.

## Direction exploration

### A. Week Command Board — recommended foundation

- **Adjectives:** composed, operational, panoramic
- **Motif:** A printed weekly agenda with a narrow colored readiness rail.
- **Hierarchy:** Week readiness → day exceptions → scheduled pairs → roster/details.
- **Phone journey:** Saturday planning → next week → Needs pairing → guided pair sheet → Review → Save draft → Publish week → success/Undo.
- **Desktop journey:** Monday–Sunday rail, selected day schedule in the center, exception rail on the right; dynamic All groups/group filters above.
- **Why:** It best answers both week-to-week planning and daily visibility while extending the archived warm near-white/terracotta design.

### B. Pairing Studio

- **Adjectives:** focused, tactile, deliberate
- **Motif:** Two facing member cards connected by one match line.
- **Hierarchy:** Unpaired people → same-group matches → other groups in the same age group → time/location → published schedule.
- **Phone journey:** Choose first member → compatible same-group or cross-group partner → common time → location → create pair → Pair next.
- **Desktop journey:** Roster/availability left, pairing canvas center, location/coverage inspector right.
- **Tradeoff:** Most intuitive for repeated manual pairing, but weaker for week oversight unless paired with a full Schedule view.

### C. Readiness Pulse

- **Adjectives:** calm, reassuring, exception-led
- **Motif:** A horizontal readiness ribbon moving from Unpaired → Awaiting response → Confirmed.
- **Hierarchy:** What needs attention now → today's pairs → week readiness → age-group roster.
- **Phone journey:** Today → “3 actions needed” → resolve an unpaired pair → publish → response updates readiness.
- **Desktop journey:** Member-by-day status matrix with a side panel for pairing and assignment.
- **Tradeoff:** Best for confirmation follow-through and day-of use, but pairing is less natural and the matrix needs a careful phone translation.

## Approved direction for planning

- **Three adjectives:** composed, operational, reassuring
- **Visual motif:** Monday–Sunday day strip plus explicit two-seat pair cards and an exception rail.
- **Why this supports the audience and first successful moment:** Week Command Board provides the Saturday planning foundation, Pairing Studio contributes the guided same-group-first/cross-group-allowed pair flow, and Readiness Pulse contributes weekday confirmation states. Leaders see unfinished work before detail, members see one unambiguous next assignment, and the existing high-fidelity design is evolved instead of discarded.
- **Reference files:** `Preaching app UI redesign.zip` (July 11 prototype and screenshots). It is visual reference only, never production code.

## July 28 visual integration

The supplied direction is now applied to the real `/partner` shell and the highest-frequency member/leader journeys:

- Instrument Sans is self-hosted by Next.js.
- Warm paper, slate text, quiet blue identity, darker accessible terracotta actions, restrained borders, and 16–22px shapes are centralized as semantic tokens.
- The phone navigation is a safe-area-aware floating bar with labeled icons. Desktop retains the planning rail.
- Availability uses visible **Yes / Maybe / No** choices for every half-hour.
- Success, information, and failure feedback are visually and semantically distinct.
- Publication now has a seven-day review showing revision, drafts, and unresolved items before the final action.
- Suggestion rejection uses a labeled recorded-reason dialog.
- Confirmation badges appear only when the server supplies a real state; private omission is never presented as “Awaiting.”

The July 28 baseline excluded Counter and Casting Lots. Anthony’s July 29 Companion expansion explicitly approved both: counts now use the required screenshot taxonomy inside shared reports, and casting lots randomizes only availability-safe solver tie-breaking. The public named board, uncontrolled anonymous join, “Live” claim, and nonfunctional Spanish control remain excluded. See [Agentic Design Research](DESIGN-RESEARCH-2026-07-28.md) and its [source ledger](DESIGN-RESEARCH-SOURCES.md).

## July 29 clickable approval model

- **Selected direction:** Companion Path, approved by Anthony on July 29, 2026.
- **Clickable route:** `/companion-directions/companion-path`
- **Phone target:** 390 × 844.
- **Desktop target:** 1440 × 900.
- **Complete primary journey:** Today → shared report → private contact → follow-up → success.
- **Important states:** Empty, loading, error, and success are selectable inside the model.
- **Other directions:** Field Notes and Ready Board each have clickable key moments so their interaction character can be judged, but they are not approved for implementation.
- **Data:** All names, contact details, places, and results in the approval model are fictional.
- **Mechanical proof:** `npm run design:contract` opens and activates all three phone/desktop directions, walks the four-moment selected journey, checks every important state, and validates the candidate evidence in `DESIGN-CANDIDATES.json`.
- **Motion decision:** No signature animation is approved for this pilot. Functional state transitions remain usable with reduced motion.
- **Fidelity status:** The approval package is frozen by `design:approve`. The real Today, report, contacts, contact-detail, follow-up, and important-state targets must pass `design:verify`; references may not be refreshed to hide mismatches.

## Study Rooms approved direction — Open Span

Anthony selected **Open Span** by replying **1** on July 31, 2026 after reviewing all three complete fictional phone-and-desktop journeys. Quiet Ledger and Service-Day Chapters remain preserved as unapproved alternatives.

| Direction | Character | Desktop structure | Phone structure |
| --- | --- | --- | --- |
| **Open Span** | measured, breathable, precise | A wide availability canvas with parallel resource lanes and open time spans | A full-day vertical timeline with numbered unit columns and connected duration blocks |
| **Quiet Ledger** | orderly, grounded, dependable | A compact ruled register with schedule, detail, and reservation columns | A calm chronological register with explicit row actions |
| **Service-Day Chapters** | welcoming, guided, contextual | Tuesday and Saturday presented as distinct service-day chapters | A narrative day-first path that reveals the next choice in sequence |

- **Gallery route:** `/rooms-directions`
- **Approved clickable route:** `/rooms-directions/open-span`
- **Other preserved routes:** `/rooms-directions/quiet-ledger` and `/rooms-directions/service-day`
- **Canonical phone target:** 390 × 844.
- **Canonical desktop target:** 1440 × 900.
- **Complete primary journey in every direction:** Availability → open start → exact end → purpose → confirm → success → My reservations.
- **Role view:** Member and Room Coordinator views are selectable.
- **Important states:** Empty, loading, error, and success are selectable in every direction.
- **Identity:** All directions retain Instrument Sans and the LV Zion family restraint while introducing evergreen/mineral-teal Rooms cues.
- **External assets:** None. The prototypes use typography, layout, CSS surfaces, and the existing icon system only.
- **Data:** Every name, time, reservation, and coordinator record is fictional.
- **Approved composition:** Open Span's broad availability lanes, continuous teal selected range, large exact-time typography, cool paper, evergreen ink, minimal shadow, and direct start → ending → purpose journey.
- **Deterministic fixture:** Saturday, August 1 and Tuesday, August 4 with fictional names, purposes, and reservations only.
- **Allowed deviations:** None. Accessibility semantics and focus treatment may improve without changing the approved composition or signature span.
- **Fidelity package:** `tests/rooms-design-fidelity/approved`, generated only through `npm run design:rooms:approve`.
- **Implementation target:** The real member/coordinator component renders at
  `/rooms`; the privacy-safe `/rooms-preview` route uses that same component.
  Approval revision 3 freezes the exact owner-approved phone preview capture;
  all 10 real-component cases now pass at 0.000–0.513% changed pixels.
- **Approval boundary:** The reference package must be committed as its own milestone before production Rooms UI implementation. References may never be replaced to hide a mismatch.

### August 1 phone-layout correction

Anthony reported that the first phone implementation hid most of each room's
time choices. A first correction changed the schedule into time cards; Anthony
rejected that because it removed the timeline relationship. The current phone
composition preserves the scheduler's timeline: time runs vertically, numbered
units stay in aligned columns, one reservation block spans its exact duration,
every open half-hour is visible, and each Saturday service blocks the complete
timeline width. The full 9:00 AM–11:00 PM day fits without horizontal scrolling.
The desktop lane composition is unchanged.

Anthony approved this corrected phone composition on August 1, 2026. Approval
revision 3 freezes the exact protected-preview phone screen: the full-day
timeline, connected reservation blocks, compact full-width service rows,
horizontal resource tabs, and the one-line availability heading. Revisions 1
and 2 remain in Git history as prior design records.

The rationale and tradeoffs are recorded in [ROOMS-DESIGN-DIRECTIONS.md](ROOMS-DESIGN-DIRECTIONS.md). Machine-readable candidates are recorded in [ROOMS-DESIGN-CANDIDATES.json](ROOMS-DESIGN-CANDIDATES.json).

### Study Rooms unified scheduler review — Section 1

The next Rooms revision evolves the selected Open Span direction rather than
replacing its history. A local-only fictional preview at
`/rooms-unification-preview` provides one full-day vertical timeline with sticky
time/resource headers on phone and desktop, cool paper, evergreen ink, mineral
teal range cues, concise resource features, and no additional external assets.
Unsigned visitors see only generic Open/Reserved occupancy. Signed-in fixture data
uses abbreviated names; owner/coordinator detail is represented only inside the
fictional review states. The current production `/rooms` route and the approved
fidelity package are unchanged. Anthony explicitly approved the complete phone
and desktop unified Rooms prototype on August 10, 2026. Anthony explicitly
waived Opus review with “No opus needed”; Sol’s independent correction
verification remains APPROVED. The separate Revision 4 approval package is
frozen at `tests/rooms-unification-design-fidelity/approved/` with 15 PNG
references and a SHA-256 manifest in reference commit
`8c775fbc97812f63d6ba6faefe287f606574cb56`. Post-commit integrity verification
passes all 15 manifest/reference hashes and `design:review` report generation
passes. The deliberate
legacy `/rooms-preview?...` comparison differs by 3.173%–17.229%; that is the
open Sections 2–7 implementation target, not a Section 1 failure. No production
behavior or approved revision 3 reference changes are authorized. Section 1 is
complete; Sections 2–9 are unstarted.

## Hierarchy and content

- **Leader desktop:** sticky age-group/dynamic-group scope and week rail; center day schedule; right exception rail and pair inspector.
- **Leader phone:** Saturday planning strip; readiness summary; exception cards; pair cards; full-screen pair flow.
- **Member phone:** next assignment and Today action first; current/next seven-day schedule and confirmed partner availability second.
- **App admin:** organization/leadership tools and all-age-group exception roll-up, then the same scoped planning workspace.
- **Dominant action:** **Plan next week** / **Pair people** for leaders; **Still available — we're going** for a member awaiting confirmation; **Appoint leader** or **Open age group** for the admin.
- **Navigation model:** Today, Schedule, Contacts, Places, Me. Saturday promotes **Plan next week**. Organization/Admin lives under the leader menu. Role-specific actions appear inside pages, not as unexplained icon-only tabs.
- **Content tone:** Direct labels such as **Partner needed**, **Awaiting response**, **Confirmed**, **Declined**, **Draft**, and **Published**. Never use “available” to mean “not yet answered.”
- **Imagery / illustration purpose:** None required. Use typography, layout, and one Lucide icon family.
- **Motion purpose:** Briefly explain a saved, moved, published, or reopened assignment; respect reduced-motion preferences.

## Tokens

| Token group | Decision |
| --- | --- |
| Color | Preserve warm `#fbfbfa`, dark slate `#2c3440`, restrained terracotta accent, and cool neutral surfaces. Add semantic colors that always accompany text labels. |
| Typography | Instrument Sans if locally/self-hosted and licensed; otherwise the current Geist/system stack. 16px body baseline and restrained compact labels. |
| Spacing | 22px phone page padding, 8px compact gaps, 24–32px section rhythm; wider desktop grid with purposeful density. |
| Radius | 16–20px cards, 14–16px controls, pill only for filters/status. |
| Elevation | Borders first; subtle shadow for floating phone navigation and active inspector only. |
| Motion | 120–180ms state feedback; no decorative or blocking animation. |

## Components and responsive behavior

- **Core components:** `AppShell`, `AgeGroupScope`, `DynamicGroupFilter`, `WeekStrip`, `ReadinessSummary`, `ExceptionQueue`, `PairCard`, `PairBuilder`, `MemberPicker`, `InvitationCard`, `OrganizationTree`, `LeaderAppointment`, `ResponseBadge`, `PublishReview`, `StatusMessage`, `EmptyState`, and `ConflictAlert`.
- **PairCard:** two explicit named seats, group/unit labels for each member, one response label per member, continuous time range, place, and text actions for Change/Unpair.
- **Use / avoid:** Use lists, segmented filters, sheets for short phone choices, and full pages for multi-step work. Avoid emoji, Unicode action symbols, color-only chips, tiny controls, drag-only pairing, and a 290-location matrix as the default.
- **Phone behavior:** One column; sticky primary action; partner selection is a staged list, not simultaneous side-by-side panes.
- **Desktop behavior:** Three-pane workspace with exception rail and inspector; drag may supplement, never replace, button/list pairing.
- **Empty, loading, error, success states:** Defined per journey in `USER-JOURNEYS.md`; never clear a user's in-progress pair during background refresh.
- **Accessibility decisions:** WCAG 2.2 AA, 44px preferred phone controls, keyboard pairing, visible focus, live status messages, plain-text states, reduced motion, 200% zoom/reflow, and no information exposed only through hover.

## Public surface — August 7, 2026 (Section 5)

Anthony approved the scope on August 7, 2026, choosing **"fix the public wrapper"**
over a fresh three-direction exploration. The reason is recorded because it is the
kind of decision a later chat will want to re-litigate: Service Timeline, Companion
Path, and Open Span are all approved and frozen with fidelity packages, and inventing
a fourth art direction for pages that are mostly already-approved components would
have competed with them and put those packages at risk. Section 5's subject is
therefore the *wrapper* around the approved modules, not the modules.

**In scope and changed:** the home page `/`, the shared `LvZionModuleNav` switcher,
the demo framing and copy on all three demo pages, the lobby display `/rooms/tv`, and
the signed-out `PartnerAppShell`.

**Deliberately unchanged:** the interiors of `/demo/worship`, `/demo/rooms`, and
`/demo/preaching`. Proof, not assertion — `npm run design:rooms:verify` passes 10/10
at 0.000–0.513%, and the Worship and Companion packages return numbers identical to
the pre-section baseline (both have pre-existing failures that this section neither
caused nor fixed; see the Build log in the plan).

### Decisions

| Decision | Why |
| --- | --- |
| The app switcher carries **visible text labels**, not icons alone | A door glyph does not say "Study Rooms" to a first-time visitor. This document already ruled out unexplained icon-only tabs; the switcher was the one place still breaking that rule, on every public page. |
| Icons appear **only from `sm:` up** | Four labels plus four icons do not fit a 375px phone without truncation. Text is the part that carries meaning, so text is the part that always renders. |
| **"LV Zion" wordmark** is the way home, replacing a house icon | A wordmark reads as the site's name and costs no extra row. |
| Every public page states **sign-in is not open yet**, with no date | Anthony's choice. A member who reads a schedule and then hunts for a sign-in button that does not exist concludes the app is broken. No date means the line never has to be walked back. |
| The public pages **never name Firebase, Vercel, or "demo mode"** to the congregation | Internal plumbing is not user-facing copy. Asserted by the e2e suite. |
| The Preaching sample week is **derived from the current date** | It was five hard-coded copies of "July 20–23" and had gone stale by August. |
| A signed-out stranger gets a **stripped shell** | The member sidebar and five-tab bar all require a session; on the front door they were five links that bounced the visitor back to sign-in. |
| The lobby display gets **its own route and its own type scale** | `/rooms/tv` used to redirect to the 375-wide member page. The board hangs on a wall and is read from across the room, so labels scale up at `min-width: 1400px`. |

### Accessibility

`tests/e2e/public-demo.spec.ts` runs axe over `/`, all three demo pages, and
`/demo/rooms/tv`, and fails on any critical or serious violation. Two real WCAG 2.2 AA
contrast failures were found and fixed by this section: the home-page footer
(`#6b716d` on warm paper, 4.42:1 → `#656b67`, 4.83:1) and the lobby display's two
muted tokens (`--tv-soft` 4.24:1 → 5.12:1, `--tv-accent` 4.23:1 → 4.79:1).
