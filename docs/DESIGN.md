# Preaching Partner Scheduling — Design Direction

Last updated: July 28, 2026

> Historical design record for the fictional preview. The launch candidate evolved this direction with passkeys, automatic reviewed suggestions, partner-selected locations, two confirmation stages, and optional texting. [Product Brief](PRODUCT-BRIEF.md) and [User Manual](USER-MANUAL.md) are authoritative for launch behavior.

## Direction exploration

### A. Week Command Board — recommended foundation

- **Adjectives:** composed, operational, panoramic
- **Motif:** A printed weekly agenda with a narrow colored readiness rail.
- **Hierarchy:** Week readiness → day exceptions → scheduled pairs → roster/details.
- **Phone journey:** Saturday planning → next week → Needs pairing → guided pair sheet → Review → Save draft → Publish week → success/Undo.
- **Desktop journey:** Monday–Thursday rail, selected day schedule in the center, exception rail on the right; dynamic All groups/group filters above.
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
- **Visual motif:** Monday–Thursday day strip plus explicit two-seat pair cards and an exception rail.
- **Why this supports the audience and first successful moment:** Week Command Board provides the Saturday planning foundation, Pairing Studio contributes the guided same-group-first/cross-group-allowed pair flow, and Readiness Pulse contributes weekday confirmation states. Leaders see unfinished work before detail, members see one unambiguous next assignment, and the existing high-fidelity design is evolved instead of discarded.
- **Reference files:** `Preaching app UI redesign.zip` (July 11 prototype and screenshots). It is visual reference only, never production code.

## July 28 visual integration

The supplied direction is now applied to the real `/partner` shell and the highest-frequency member/leader journeys:

- Instrument Sans is self-hosted by Next.js.
- Warm paper, slate text, quiet blue identity, darker accessible terracotta actions, restrained borders, and 16–22px shapes are centralized as semantic tokens.
- The phone navigation is a safe-area-aware floating bar with labeled icons. Desktop retains the planning rail.
- Availability uses visible **Yes / Maybe / No** choices for every half-hour.
- Success, information, and failure feedback are visually and semantically distinct.
- Publication now has a four-day review showing revision, drafts, and unresolved items before the final action.
- Suggestion rejection uses a labeled recorded-reason dialog.
- Confirmation badges appear only when the server supplies a real state; private omission is never presented as “Awaiting.”

The prototype’s Counter, Casting Lots, public named board, anonymous member workflow, “Live,” and Spanish control remain excluded from Partner Scheduling. See [Agentic Design Research](DESIGN-RESEARCH-2026-07-28.md) and its [source ledger](DESIGN-RESEARCH-SOURCES.md).

## Hierarchy and content

- **Leader desktop:** sticky age-group/dynamic-group scope and week rail; center day schedule; right exception rail and pair inspector.
- **Leader phone:** Saturday planning strip; readiness summary; exception cards; pair cards; full-screen pair flow.
- **Member phone:** next assignment and weekday response first; My week second; published age-group schedule third.
- **App admin:** organization/leadership tools and all-age-group exception roll-up, then the same scoped planning workspace.
- **Dominant action:** **Plan next week** / **Pair people** for leaders; **Still available — we're going** for a member awaiting confirmation; **Appoint leader** or **Open age group** for the admin.
- **Navigation model:** Today, Schedule, People, Places, Me. Saturday promotes **Plan next week**. Organization/Admin lives under the app-admin menu. Role-specific actions appear inside pages, not as unexplained icon-only tabs.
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
