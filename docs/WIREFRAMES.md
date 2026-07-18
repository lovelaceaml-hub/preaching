# Preaching Partner Scheduling — Annotated Wireframes

These low-fidelity layouts define hierarchy and behavior, not final pixels. Names and group labels are realistic placeholders until the decision register is approved.

## 1. Group leader — week overview

### Phone

```text
┌────────────────────────────────────┐
│ LV Preaching              Profile  │
│ Adult Brothers                     │  [1] Fixed cohort label; not a menu.
│ [Both groups] [Group 1] [Group 2] │  [2] Filter inside allowed cohort.
│                                    │
│ This week                          │
│ Jul 20–23                          │
│ [Mon  Ready] [Tue  3] [Wed  1] →  │  [3] Horizontal day strip; counts have text.
│                                    │
│ Tuesday needs attention            │
│ ┌──────────┐ ┌──────────┐          │
│ │2 Partner │ │1 Awaiting│          │  [4] Status label + number, never color alone.
│ │needed    │ │response  │          │
│ └──────────┘ └──────────┘          │
│                                    │
│ Needs pairing                      │
│ ┌────────────────────────────────┐ │
│ │ Br. Daniel R. · Group 1        │ │
│ │ Available 5:00–7:00 PM         │ │
│ │ Preferred: West / Anywhere     │ │
│ │                    [Pair him]  │ │  [5] Dominant row action, 44px+.
│ └────────────────────────────────┘ │
│                                    │
│ Published pairs (4)                │
│ [Pair card] [Pair card]            │
│                                    │
│          [ Pair people ]           │  [6] Sticky primary action.
│ Today · Schedule · People · Me     │
└────────────────────────────────────┘
```

### Desktop

```text
┌──────────────┬──────────────────────────────────────┬──────────────────────┐
│ THIS WEEK    │ TUESDAY · JUL 21                     │ NEEDS ATTENTION       │
│ Mon  Ready   │ Adult Brothers · Both groups         │ 2 Partner needed     │
│ Tue  3  ◀    │                                      │ 1 Awaiting response  │
│ Wed  1       │ [Pair people] [Review & publish]     │ 0 Declined           │
│ Thu  Ready   │                                      │                      │
│              │ DRAFT PAIRS                          │ Daniel R. [Pair]     │
│ Scope        │ ┌──────────────────────────────────┐ │ Marcus J. [Pair]     │
│ Adult Bros.  │ │ Daniel R.   +   Open seat       │ │                      │
│ Both groups  │ │ 5:00–7:00 · Boca Park           │ │ AWAITING             │
│              │ │ [Change] [Unpair]               │ │ Samuel T. [Remind]   │
│              │ └──────────────────────────────────┘ │                      │
│              │ PUBLISHED PAIRS                      │                      │
│              │ [Pair card] [Pair card]              │                      │
└──────────────┴──────────────────────────────────────┴──────────────────────┘
```

- Left rail changes day but preserves cohort/group scope.
- Center contains only scheduled/exception content, not 290 empty places.
- Right rail opens a pair inspector without replacing the day.
- At 200% zoom, panes stack in order: scope/day → attention → schedule.

## 2. Group leader — guided pair builder

```text
┌────────────────────────────────────┐
│ Pair people                    [×] │
│ Step 2 of 4 · Choose a partner     │
│                                    │
│ First member                       │
│ ┌────────────────────────────────┐ │
│ │ Br. Daniel R. · Group 1        │ │
│ │ Tue · Available 5:00–7:00      │ │
│ └────────────────────────────────┘ │
│                                    │
│ Search members                     │
│ [______________________________]   │
│ Compatible first                   │
│ ○ Br. Marcus J. · Group 2          │
│   Common time 5:30–7:00 · Unpaired│
│ ○ Br. Samuel T. · Group 1          │
│   Common time 5:00–6:00 · Unpaired│
│                                    │
│ Not available                      │
│ × Br. David K.                     │
│   Already scheduled 5:00–6:30     │  [1] Reason stays readable.
│                                    │
│ [Back]              [Continue]     │
└────────────────────────────────────┘
```

Steps and validation:

1. **First member:** from exception queue or searchable roster.
2. **Partner:** compatible/unpaired/conflict-free first; inaccessible cohorts are absent, not disabled.
3. **Time and place:** defaults to maximum common continuous range and any shared/preferred place. Partial overlap is explicit.
4. **Review:** two seats, roster groups, date/range/place, warnings, and **Save draft**.

On success, close to the same day, focus the new pair card, announce “Draft pair saved,” and offer **Undo** and **Pair next**. A stale save retains selections and identifies the conflicting assignment.

## 3. Publish the day

```text
┌────────────────────────────────────┐
│ Review Tuesday                     │
│ Revision 7 · 5 draft pairs         │
│                                    │
│ Ready to publish (4)               │
│ [Pair summary] [Pair summary]      │
│                                    │
│ Needs decision (1)                 │
│ Group of 3 · reason required       │
│ [Add reason]                       │
│                                    │
│ Notifications                     │
│ 10 people will be invited          │
│ 0 have no delivery channel         │
│                                    │
│ [Back to schedule]                 │
│ [ Publish Tuesday's schedule ]     │
└────────────────────────────────────┘
```

- Publication is cohort + day + revision, atomic and idempotent.
- Success states exact counts: published, invited, and delivery failures.
- If revision changed, nothing publishes; show the changed cards and return to review.
- A notification failure does not erase the saved schedule; it creates a retry queue without duplicate messages.

## 4. Brother/member — Today and confirmation

```text
┌────────────────────────────────────┐
│ LV Preaching              Profile  │
│ Adult Brothers                     │
│                                    │
│ Today                              │
│ Tuesday, July 21                   │
│ ┌────────────────────────────────┐ │
│ │ Awaiting your response         │ │
│ │ You + Br. Marcus J.            │ │
│ │ 5:30–7:00 PM                   │ │
│ │ Target · Boca Park             │ │
│ │ [Directions]                   │ │
│ │                                │ │
│ │ [ Confirm I'm preaching ]      │ │
│ │ [ I can't make it ]            │ │
│ └────────────────────────────────┘ │
│                                    │
│ Today's published schedule         │
│ [Both groups] [Group 1] [Group 2] │
│ [Pair card] [Pair card]            │
│ Today · Schedule · Groups · Me     │
└────────────────────────────────────┘
```

Response transition:

```text
Awaiting response ──Confirm──> Confirmed
        │                           │
        └──Can't make it──> Declined│
                                    └──Change response──> Declined
```

- The decision always repeats partner/date/time/place.
- Decline reason is optional and follows the field-level visibility matrix.
- Failed submission remains visibly unsaved with Retry; offline never looks confirmed.
- Changing to Declined preserves the old response and makes the leader's pair readiness **Needs partner**.

## 5. Overseer — all-cohort overview

```text
┌────────────────────────────────────────────────────────────────────┐
│ All cohorts                                      [Admin] [Profile] │
│ Week of July 20                                                   │
│                                                                    │
│ Cohort               Unpaired  Awaiting  Declined  Conflict  State │
│ Young Adult Brothers    0         2         0         0      Review│
│ Adult Brothers          3         1         1         0      Action│
│ [Other approved cohort] 0         0         0         0      Ready │
│                                                                    │
│ [Open selected cohort]                                             │
└────────────────────────────────────────────────────────────────────┘
```

- Global view shows only the detail needed to choose a cohort; selecting one opens the same leader workspace with a persistent scope banner.
- An overseer override requires a reason and produces an audit event.
- Ordinary users never receive this cohort list or its counts.

## 6. Overseer — roster setup and legacy mapping

```text
┌────────────────────────────────────────────────────────────────────┐
│ Roster setup · Preview only                                        │
│ 42 matched · 5 need review · 0 will be changed until approved      │
│                                                                    │
│ Legacy name   Old label       Proposed profile/cohort/group  Result│
│ Daniel R.     adult_male      [Daniel Ruiz ▼] [Adult][G1]    Ready │
│ John S.       ya_male         [Choose profile ▼]              Review│
│ John S.       ya_male         Duplicate name / 2 devices      Review│
│                                                                    │
│ [Download exception report]        [Approve 42 ready mappings]     │
└────────────────────────────────────────────────────────────────────┘
```

- Import is preview-first, with exact row errors and no partial promotion.
- Duplicate names, multiple devices, partial slot overlap, more-than-two people, and unclear cohort mappings require human review.
- Every migrated record keeps source-row provenance; reconciliation must account for every source row.

## Component variants

| Component | Required variants |
| --- | --- |
| `PairCard` | Open seat, draft-ready, awaiting, both confirmed, one declined, conflict, changed, cancelled, group of three |
| `MemberRow` | Available, unavailable with reason, unsure, unknown, already scheduled, inactive, duplicate display name |
| `DayChip` | Ready, needs pairing, awaiting, declined, conflict, selected, today, loading |
| `StatusMessage` | Save success with Undo, publish partial failure, offline/retry, stale revision, forbidden/not found |
| `ScopeSwitcher` | Fixed member/leader cohort, overseer cohort menu, both/group 1/group 2 filter |
| `PublishReview` | Ready, blocking warning, advisory warning, stale revision, publishing, success, notification retry |

## Responsive and focus rules

- Phone uses one column and one sticky primary action; desktop may use three panes.
- No important action is swipe-only, hover-only, icon-only, color-only, or drag-only.
- Dialog/sheet opens on its heading, traps focus, closes with Escape, and restores focus to the origin.
- Background refresh never discards an in-progress pair; changed records are reconciled with a visible message.
- Bottom navigation cannot obscure focused controls or status messages at 200% zoom.
