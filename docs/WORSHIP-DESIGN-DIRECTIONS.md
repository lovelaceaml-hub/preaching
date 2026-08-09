# Worship Duty — Three Clickable Design Directions

Last updated: August 9, 2026 (design record refreshed)

> **Current-release note — August 9, 2026:** Service Timeline remains the
> approved Worship visual direction and is live at
> [lvzion.vercel.app/worship](https://lvzion.vercel.app/worship). Current access
> uses the server-derived Worship boundary and the shared username/email-plus-
> password sign-in; this file does not define authentication.

Status: **Service Timeline selected by Anthony on July 29, 2026.** These remain
fictional approval models. Direction 02 is the frozen production target;
Command Board and Department Desk remain unapproved comparison records.

## Direction brief

- **Audience truth:** Members need to understand their next duty immediately. A small coordinator group needs to prepare several services without losing roster constraints, Sheet ownership, or publication status.
- **First successful moment:** A coordinator fills the one open duty, reviews the exact change, publishes it, and sees that it was verified against the master Sheet. A member opens the app and recognizes their own duty without searching.
- **Primary task:** Move safely from current roster and service dates to a complete, published department schedule.
- **Constraints:** Phone-first member use; efficient desktop coordination; one shared LV Zion identity; WCAG 2.2 AA; Instrument Sans and Lucide; no external assets; no church/cross imagery; no emoji; fictional privacy-safe data.
- **Realistic content:** Tuesday at 7:30 PM and Saturday at 10:00 AM, 2:30 PM, and 7:30 PM; Worship duties for Presider, Opening Prayer, Song Support, and Closing Prayer; four fictional roster members.
- **Canonical viewports:** Phone 390 × 844; desktop 1440 × 900.
- **Clickable routes:** `/worship-directions`, `/worship-directions/command-board`, `/worship-directions/service-timeline`, and `/worship-directions/department-desk`.

## 01 · Command Board

- **Concept:** The schedule behaves like a dispatch board: unfinished work interrupts the grid, and every published cell has an owner.
- **Adjectives:** decisive, panoramic, exact.
- **Signature move:** A high-contrast exception band sits directly above the service matrix and points to the unresolved duty.
- **Composition:** Dense weekly matrix in the center, compact service columns, persistent selected-service inspector. Phone turns the matrix into a deliberately horizontal scheduling surface and puts the decision card beneath it.
- **Type voice:** Compact Instrument Sans labels, strong tabular numerals, terse operational sentences.
- **Color/material:** Dark slate ink, warm ledger paper, amber exception band, square edges, visible cell rules.
- **Interaction:** Direct cell selection and immediate inspector changes; no decorative animation.
- **Anti-goals:** Generic KPI dashboard, rounded card grid, decorative data visualization.

## 02 · Service Timeline

- **Approval:** Selected by Anthony as “2” on July 29, 2026.
- **Frozen route:** `/worship-directions/service-timeline`.
- **Canonical references:** Phone 390 × 844, desktop 1440 × 900, coordinator
  assignment/review, member schedule, and empty/loading/error/success states.
- **Concept:** Each service is a composed sequence in time, so coordinators plan one gathering at a time and members see where their duty belongs.
- **Adjectives:** ceremonial, paced, reassuring.
- **Signature move:** A continuous time spine joins the service start, duties, review, and publication.
- **Composition:** Spacious date rail, editorial service story, narrow review ledger. Phone turns the date rail horizontal while preserving a vertical duty sequence.
- **Type voice:** Large, softly weighted Instrument Sans headlines with measured labels and full-sentence guidance.
- **Color/material:** Warm ivory, oxblood, aged-gold rules, open paper, restrained rounded action only where sequence continues.
- **Interaction:** Guided disclosure from service to person to quiet review; reduced motion requires no substitute because hierarchy is static.
- **Anti-goals:** Calendar grid, command center, dense administration console.

## 03 · Department Desk

- **Concept:** Scheduling begins with a trusted roster: people and accommodations stay visible while duties are placed into a shared service tray.
- **Adjectives:** tactile, collegial, adaptable.
- **Signature move:** The roster rail and assignment tray remain paired as a single working surface.
- **Composition:** Roster rail, block-based assignment tray, and a clipped-corner inspector. Phone places the assignment tray first and turns the roster into a horizontal work strip.
- **Type voice:** Friendly but firm labels, shorter headlines, named people emphasized over status language.
- **Color/material:** Cool green textile grid, ink-green tabs, saffron roster marker, squared paper modules.
- **Interaction:** Choose a person from the roster and inspect constraints before placement; the inspector functions as a non-drag alternative.
- **Anti-goals:** HR directory, kanban board, floating-card dashboard.

## Distinctiveness check

| Axis | Command Board | Service Timeline | Department Desk |
| --- | --- | --- | --- |
| Composition | Weekly matrix + inspector | Date rail + vertical time spine | Roster + tray + drawer |
| Type scale | Compact and dense | Editorial and oversized | Medium, person-forward |
| Spacing | Tight operational rhythm | Spacious paced rhythm | Modular workbench rhythm |
| Color/material | Slate ledger + amber band | Ivory paper + oxblood/gold | Green textile + saffron tabs |
| Silhouette | Wide rectangular grid | Tall central spine | Three unequal work surfaces |
| Interaction | Direct cell changes | Guided sequential reveal | Roster-to-placement inspection |

All three differ across at least four visual axes and remain recognizably different in grayscale.

## Journey and state coverage

Each route provides:

1. **Coordinator:** Services → required roster confirmation → Assign → Review → Publish/verified success.
2. **Member:** Schedule → duty details → acknowledge → optional change request → saved success.
3. **States:** Empty (“Not published yet” for members), loading, stale-revision error with recovery, and verified success.
4. **Accessibility:** Visible focus, 44px minimum primary targets, labeled form fields, semantic buttons and landmarks, keyboard-operable role/screen navigation, readable status text, and reduced-motion-safe loading.

## External asset decision

No external imagery, components, fonts, templates, or motion assets are relevant to this round. The existing self-hosted Instrument Sans and Lucide dependency are sufficient. The visual character comes from product-specific composition, not decoration.

## Approval rule

Service Timeline is approved and its nine privacy-safe phone/desktop references
are frozen under `tests/worship-design-fidelity/approved`. The real `/worship`
module and fictional `/worship-preview` walkthrough use this direction. Do not
refresh or replace those references unless Anthony explicitly approves a
material revision.
