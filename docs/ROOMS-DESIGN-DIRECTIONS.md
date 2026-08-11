# Study Rooms — Three Clickable Design Directions

Last updated: August 9, 2026 (design record refreshed)

> **Current-release note — August 9, 2026:** These are fictional design
> directions for a future booking surface. The live [Study Rooms board](https://lvzion.vercel.app/rooms)
> is public, redacted, and read-only; protected APIs enforce Rooms grants. See
> [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for current behavior.

Status: **Open Span selected by Anthony on July 31, 2026.** All names and
reservations are fictional. No production data or booking behavior is connected
to these routes.

## Direction brief

- **Audience truth:** LV Zion members usually open Study Rooms on a phone shortly
  before planning or arriving for a study. They recognize the service day and
  numbered rooms, but should not need to understand capacity calculations.
- **First successful moment:** A signed-in member sees a genuinely open start,
  chooses the exact ending, selects a purpose, and receives a numbered room with
  no hidden extra half hour.
- **Primary task:** Reserve one continuously available Study Room, Whiteboard, or
  TV for an exact Tuesday or Saturday range.
- **Constraints:** Shared LV Zion identity; phone-first member use; efficient
  coordinator desktop; public lobby TV; WCAG 2.2 AA; no cross/church imagery or
  emoji; abbreviated public names; existing booking policy unchanged.
- **Character:** calm, clear, organized. Study Rooms inherits Instrument Sans,
  warm paper, hairline rules, Lucide, and restrained shadows from LV Zion while
  using evergreen and mineral teal instead of Worship oxblood or Companion
  terracotta.
- **Realistic content:** Saturday, August 1 and Tuesday, August 4; Study Rooms
  1–4; Elena M., Isaac V., and Grace L.; Contact, New Member, and Meeting.
- **Canonical viewports:** phone 390 × 844; desktop 1440 × 900; lobby TV 1280 ×
  720 and 1920 × 1080 after a direction is selected.
- **Clickable routes:** `/rooms-directions`, `/rooms-directions/open-span`,
  `/rooms-directions/quiet-ledger`, and `/rooms-directions/service-day`.

## 01 · Open Span

- **Concept:** Available time reads as an uninterrupted opening in the day, not
  as an empty spreadsheet cell.
- **Adjectives:** measured, breathable, precise.
- **Signature move:** The chosen start and exact ending become one continuous
  teal span, followed by a fixed reservation summary only after the range is
  complete.
- **Composition:** Airy room lanes and strong time orientation; desktop uses the
  available width while phone uses a vertical full-day timeline with numbered
  unit columns and connected reservation blocks.
- **Type voice:** Large range headlines, tabular times, and restrained
  sentence-case guidance.
- **Color/material:** Cool paper, evergreen ink, mineral teal selection, pale
  mint open states, minimal shadow.
- **Interaction:** Direct opening selection followed by explicit ending and
  purpose controls; no drag requirement.
- **Anti-goals:** Calendar heatmap, tiny spreadsheet text, repeated floating
  cards.

## 02 · Quiet Ledger

- **Concept:** The shared rooms behave like a carefully maintained reservation
  book where every time and assignment has a clear place.
- **Adjectives:** precise, compact, assured.
- **Signature move:** A ruled reservation receipt stays beside the schedule and
  records each completed choice.
- **Composition:** Asymmetric date/step margin, ruled availability record, and
  narrow receipt. Phone keeps the rules but collapses the margin into a header.
- **Type voice:** Compact orientation labels, strong names and tabular times,
  medium editorial headings.
- **Color/material:** Oat paper, spruce ink, oxidized teal, thin brass service
  rules, square edges, no faux texture.
- **Interaction:** Choosing a ruled time moves directly to ending and purpose;
  desktop keeps several times visible together.
- **Anti-goals:** Decorative notebook cosplay, cramped spreadsheet, ornamental
  serif type.

## 03 · Service-Day Chapters

- **Concept:** The day unfolds around services, so members understand when rooms
  close, reopen, and become useful again.
- **Adjectives:** paced, contextual, welcoming.
- **Signature move:** Service bands become chapter breaks between three
  bookable parts of the day.
- **Composition:** Large service-day headline followed by closed, open, and next
  chapters. Desktop uses a broad narrative timeline; phone keeps the chapter
  order and features only the next useful openings.
- **Type voice:** Expressive but restrained headlines, conversational chapter
  guidance, tabular opening times.
- **Color/material:** Warm mineral canvas, evergreen chapters, clay service
  accents, clipped rounded corners.
- **Interaction:** Members choose from featured openings within the active
  chapter and continue through the same exact-ending path.
- **Anti-goals:** Marketing landing page, hidden availability comparison,
  decorative timeline animation.

## Distinctiveness check

| Axis | Open Span | Quiet Ledger | Service-Day Chapters |
| --- | --- | --- | --- |
| Composition | Room lanes and broad openings | Date margin, ruled list, receipt | Closed/open service chapters |
| Type scale | Large ranges | Compact register labels | Large contextual headlines |
| Density | Medium and breathable | Dense and exact | Spacious and paced |
| Material | Cool schedule paper | Oat ledger with brass rules | Warm mineral chapter bands |
| Interaction | Direct range path | Ruled row progression | Guided chapter opening |
| Silhouette | Wide horizontal lanes | Three-column register | Tall unequal chapters |

All three differ across at least four visual axes and remain recognizably
different in grayscale.

## Journey and state coverage

Each direction includes a clickable Availability → exact ending → purpose →
confirmed reservation journey, cross-device My reservations, a coordinator day
board, and empty/loading/error/success states. Preview controls expose every
state and member/coordinator role without production authentication.

## External asset decision

No new external asset category performs a useful job in the direction round.
The project already ships the licensed Instrument Sans font and Lucide icon
family. Photography, illustration, templates, third-party components, and
signature motion would add weight or decoration without improving scheduling.

## Approval rule

Anthony explicitly selected **Open Span** by replying **1** after reviewing the
three complete directions. The project freezes phone, desktop, decisive-action,
empty, loading, error, success, My reservations, and coordinator references
under `tests/rooms-design-fidelity/approved` before production UI work begins.
References are never replaced to hide a production mismatch.

On August 1, Anthony rejected the first phone translation because its compact
room lanes hid three of five loaded times, then rejected a card-based correction
because it lost the timeline. He approved the final phone composition: one
full-day time axis, numbered unit columns, connected blocks showing who reserved
each unit and for how long, open half-hours, compact full-width service rows,
horizontal resource tabs, and a one-line availability heading. Approval
revision 3 freezes the exact protected-preview phone screen; revisions 1 and 2
remain in Git history as prior records.

## August 10 unified scheduler revision — Revision 4 frozen; implementation gap recorded

Section 1 adds a separate local-only review route, `/rooms-unification-preview`,
that evolves Open Span into the requested unified scheduler journey. It keeps the
three direction routes and protected approval references intact. The revision
includes public Open/Reserved privacy, access request, member booking with
explicit confirmation and unlimited reservations, priority override
alternatives/request/displacement/recovery, priority waitlist, My Reservations
actions and history, and a coordinator full-day operations map. Whiteboard
features are explicit in the fictional fixture: 1–3 Large, 4–5 Vertical, with
matching podiums. Anthony explicitly approved the complete phone and desktop
prototype on August 10, 2026. Anthony explicitly waived Opus review with “No
opus needed”; Sol’s independent correction verification remains APPROVED.
The separate Revision 4 approval package is frozen at
`tests/rooms-unification-design-fidelity/approved/` with 15 PNG references and a
SHA-256 manifest in reference commit
`8c775fbc97812f63d6ba6faefe287f606574cb56`. Post-commit integrity verification
passes all 15 manifest/reference hashes, and `design:review` report generation
passes. The deliberate legacy `/rooms-preview?...` comparison differs by
3.173%–17.229%;
that is the open Sections 2–7 implementation target, not a Section 1 failure.
Section 1 is complete, Sections 2–9 are unstarted, and no production behavior
changed.
