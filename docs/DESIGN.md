# Preaching Partner Scheduling — Design Direction

## Direction exploration

### A. Week Command Board — recommended foundation

- **Adjectives:** composed, operational, panoramic
- **Motif:** A printed weekly agenda with a narrow colored readiness rail.
- **Hierarchy:** Week readiness → day exceptions → scheduled teams → roster/details.
- **Phone journey:** This week → Tuesday → Needs pairing → guided pair sheet → Review → Save draft → Publish → success/Undo.
- **Desktop journey:** Monday–Thursday rail, selected day schedule in the center, exception rail on the right.
- **Why:** It best answers both week-to-week planning and daily visibility while extending the archived warm near-white/terracotta design.

### B. Pairing Studio

- **Adjectives:** focused, tactile, deliberate
- **Motif:** Two facing member cards connected by one match line.
- **Hierarchy:** Unpaired people → partner compatibility → time/location → published schedule.
- **Phone journey:** Choose first member → compatible second member → common time → location → create team → Pair next.
- **Desktop journey:** Roster/availability left, pairing canvas center, location/coverage inspector right.
- **Tradeoff:** Most intuitive for repeated manual pairing, but weaker for week oversight unless paired with a full Schedule view.

### C. Readiness Pulse

- **Adjectives:** calm, reassuring, exception-led
- **Motif:** A horizontal readiness ribbon moving from Unpaired → Awaiting response → Confirmed.
- **Hierarchy:** What needs attention now → today's teams → week readiness → full roster.
- **Phone journey:** Today → “3 actions needed” → resolve an unpaired team → publish → response updates readiness.
- **Desktop journey:** Member-by-day status matrix with a side panel for pairing and assignment.
- **Tradeoff:** Best for confirmation follow-through and day-of use, but pairing is less natural and the matrix needs a careful phone translation.

## Approved direction for planning

- **Three adjectives:** composed, operational, reassuring
- **Visual motif:** Monday–Thursday day strip plus explicit two-seat pair cards and an exception rail.
- **Why this supports the audience and first successful moment:** Week Command Board provides the foundation, Pairing Studio contributes the guided pair flow, and Readiness Pulse contributes explicit response states. Leaders see unfinished work before detail, brothers see one unambiguous next assignment, and the existing high-fidelity design is evolved instead of discarded.
- **Reference files:** `Preaching app UI redesign.zip` (July 11 prototype and screenshots). It is visual reference only, never production code.

## Hierarchy and content

- **Leader desktop:** sticky cohort/group scope and week rail; center day schedule; right exception rail and pair inspector.
- **Leader phone:** week strip; readiness summary; exception cards; team cards; full-screen pair flow.
- **Brother phone:** next assignment and response first; My week second; published cohort schedule third.
- **Overseer:** all-cohort exception roll-up, then the same scoped leader workspace.
- **Dominant action:** **Pair people** for leaders; **Confirm I'm preaching** for a brother with a pending assignment; **Review cohort** for the overseer roll-up.
- **Navigation model:** Today, This week, People, Places, Me. Role-specific actions appear inside pages, not as unexplained icon-only tabs.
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

- **Core components:** `AppShell`, `ScopeSwitcher`, `WeekStrip`, `ReadinessSummary`, `ExceptionQueue`, `PairCard`, `PairBuilder`, `MemberPicker`, `ResponseBadge`, `PublishReview`, `StatusMessage`, `EmptyState`, and `ConflictAlert`.
- **PairCard:** two explicit named seats, one response label per member, continuous time range, place, team, and text actions for Change/Unpair.
- **Use / avoid:** Use lists, segmented filters, sheets for short phone choices, and full pages for multi-step work. Avoid emoji, Unicode action symbols, color-only chips, tiny controls, drag-only pairing, and a 290-location matrix as the default.
- **Phone behavior:** One column; sticky primary action; partner selection is a staged list, not simultaneous side-by-side panes.
- **Desktop behavior:** Three-pane workspace with exception rail and inspector; drag may supplement, never replace, button/list pairing.
- **Empty, loading, error, success states:** Defined per journey in `USER-JOURNEYS.md`; never clear a user's in-progress pair during background refresh.
- **Accessibility decisions:** WCAG 2.2 AA, 44px preferred phone controls, keyboard pairing, visible focus, live status messages, plain-text states, reduced motion, 200% zoom/reflow, and no information exposed only through hover.
