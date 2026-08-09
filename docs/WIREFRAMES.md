# Preaching Partner Scheduling — Annotated Wireframes

> **Historical wireframes — refreshed August 9, 2026:** These are fictional
> Companion design artifacts, not current production screens. The route is parked
> and closed; use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for live behavior.

> Historical wireframes for the fictional preview. Labels such as Saturday planning, delivery address, or bridge handoff are not launch requirements. See the [current user journeys](USER-JOURNEYS.md) and [User Manual](USER-MANUAL.md).

These layouts define hierarchy and behavior, not final pixels. Names and units are realistic placeholders.

## 1. App admin — organization and leadership

### Desktop

```text
┌──────────────────────┬───────────────────────────────────────────────┐
│ ORGANIZATION         │ Female Young Adults                           │
│                      │ [Rename] [Reorder] [Archive age group]        │
│ Male Adult           │                                               │
│ Female Adult         │ Groups (3)                        [Add group] │
│ Female Young Adult ◀ │ ┌───────────────────────────────────────────┐ │
│                      │ │ Group 1 · Leader: Sarah M.      [Manage] │ │
│ [Add age group]      │ │ Units: Unit A · Unit B        [Add unit] │ │
│                      │ └───────────────────────────────────────────┘ │
│                      │ ┌───────────────────────────────────────────┐ │
│                      │ │ Group 2 · No leader        [Appoint]     │ │
│                      │ │ Units: none                 [Add unit]   │ │
│                      │ └───────────────────────────────────────────┘ │
│                      │ Group 3 · Leader: Elena R.       [Manage]    │
└──────────────────────┴───────────────────────────────────────────────┘
```

- Age groups, groups, and units are database records with no fixed count.
- Reorder always has Move up/down controls; drag may supplement them.
- Archive opens an impact review listing active members, leaders, pending invites, and future assignments. Hard delete is unavailable when history exists.
- **Appoint** creates a scoped group-leader invite; replacement ends the previous active role without deleting history.

### Phone

```text
┌────────────────────────────────────┐
│ Organization                       │
│ [Female Young Adults          ▾]   │
│                                    │
│ Groups (3)             [Add group] │
│ ┌────────────────────────────────┐ │
│ │ Group 1                       │ │
│ │ Leader · Sarah M.             │ │
│ │ 2 units · 18 members          │ │
│ │ [Open group]                  │ │
│ └────────────────────────────────┘ │
│ [Group 2 card] [Group 3 card]      │
└────────────────────────────────────┘
```

## 2. Scoped invitation

### Group leader invites a unit leader/member

```text
┌────────────────────────────────────┐
│ Invite person                      │
│                                    │
│ Role                               │
│ ( ) Member  (•) Unit leader        │
│                                    │
│ Placement                          │
│ Female Young Adults                │  [1] Inherited and locked.
│ Group 1                            │
│ [Unit A                         ▾]  │  [2] Only units in Group 1.
│                                    │
│ Email or approved delivery address │
│ [_______________________________]  │
│                                    │
│ This person will automatically     │
│ join Female YA · Group 1 · Unit A. │
│                                    │
│ [Cancel]          [Send invitation]│
└────────────────────────────────────┘
```

### Recipient accepts

```text
┌────────────────────────────────────┐
│ You're invited                     │
│                                    │
│ Female Young Adults                │
│ Group 1 · Unit A                   │
│ Role: Unit leader                  │
│ Invited by Sarah M.                │
│                                    │
│ [ Accept and join ]                │
└────────────────────────────────────┘
```

- Recipient cannot select another placement or role.
- Expired, used, revoked, or wrong-recipient invites expose no roster information.
- Success repeats the exact placement; pending invitation list supports Revoke and Resend.
- Unit leaders see only **Invite member**, with age group/group/unit fully inherited.

## 3. Group leader — Saturday planning overview

### Phone

```text
┌────────────────────────────────────┐
│ LV Preaching              Profile  │
│ Female Young Adults                │  [1] Fixed age group.
│ [All groups ▾]                      │  [2] Dynamic: G1, G2, G3 today.
│                                    │
│ Saturday planning                  │
│ Week of Jul 20–23                  │
│ [Mon  Ready] [Tue  3] [Wed  1] →  │
│                                    │
│ Tuesday needs attention            │
│ ┌──────────┐ ┌──────────┐          │
│ │2 Partner │ │1 Location│          │
│ │needed    │ │needed    │          │
│ └──────────┘ └──────────┘          │
│                                    │
│ Missing availability (2)           │
│ [Priya K. · Group 2 · Ask/update]  │
│                                    │
│ Needs pairing                      │
│ ┌────────────────────────────────┐ │
│ │ Ruth M. · Group 1 · Unit A    │ │
│ │ Available 5:00–7:00 PM        │ │
│ │                    [Pair her]  │ │
│ └────────────────────────────────┘ │
│                                    │
│        [ Plan / pair people ]      │
│ Today · Schedule · People · Me     │
└────────────────────────────────────┘
```

### Desktop

```text
┌──────────────┬──────────────────────────────────────┬──────────────────────┐
│ NEXT WEEK    │ TUESDAY · JUL 21                     │ NEEDS ATTENTION       │
│ Mon  Ready   │ Female Young Adults                  │ 2 Partner needed     │
│ Tue  3  ◀    │ [All groups ▾] [Review & publish]   │ 1 Needs location     │
│ Wed  1       │                                      │ 2 Unknown availability│
│ Thu  Ready   │ DRAFT PAIRS                          │                      │
│              │ ┌──────────────────────────────────┐ │ Ruth M. [Pair]       │
│ Group filter │ │ Ruth M. · G1 + Open seat        │ │ Elena V. [Pair]     │
│ All groups   │ │ 5:00–7:00 · Location needed     │ │                      │
│ Group 1      │ │ [Choose partner] [Set location] │ │                      │
│ Group 2      │ └──────────────────────────────────┘ │                      │
│ Group 3      │ PUBLISHED PAIRS                      │                      │
└──────────────┴──────────────────────────────────────┴──────────────────────┘
```

- Group filters are generated from active groups; the layout never assumes two.
- Roster editing controls appear only for the leader's assigned group, but scheduling search covers the entire age group.
- At 200% zoom: age group/week → needs attention → schedule.

## 4. Guided pair builder — same group first, cross-group allowed

```text
┌────────────────────────────────────┐
│ Pair people                    [×] │
│ Step 2 of 4 · Choose a partner     │
│                                    │
│ Ruth M. · Group 1 · Unit A         │
│ Tue · Available 5:00–7:00          │
│                                    │
│ Same group                         │
│ ○ Sofia T. · Group 1 · Unit B      │
│   Common time 5:30–7:00 · Unpaired│
│ ○ Priya K. · Group 1 · Unit A      │
│   Common time 5:00–6:00 · Unpaired│
│                                    │
│ Other groups in this age group     │
│ ○ Elena V. · Group 2               │
│   Common time 5:00–7:00 · Unpaired│
│ ○ Grace L. · Group 3 · Unit C      │
│   Common time 6:00–7:00 · Unpaired│
│                                    │
│ Not available                      │
│ × Anna S. · Already scheduled      │
│                                    │
│ [Back]              [Continue]     │
└────────────────────────────────────┘
```

Steps:

1. **First member:** exception queue or searchable age-group roster.
2. **Partner:** compatible same-group members first; other groups in the same age group next. Other age groups are absent.
3. **Time and place:** maximum shared continuous range by default; choose final location.
4. **Review:** both names/groups/units, date/range/place, warnings, **Save draft**.

Cross-group pairing is informational, not an error. Double-booking, cross-age-group pairing, and no shared time are blocked. Success announces the draft and offers **Undo** / **Pair next**.

## 5. Publish the coming week

```text
┌────────────────────────────────────┐
│ Review week of July 20             │
│ Revision 7 · 14 draft pairs        │
│                                    │
│ Monday       4 ready               │
│ Tuesday      5 ready · 1 warning   │
│ Wednesday    3 ready               │
│ Thursday     2 ready               │
│                                    │
│ Needs decision                     │
│ Group of 3 · reason required       │
│                                    │
│ 28 people will receive assignments │
│ 2 have no delivery channel         │
│                                    │
│ [Back]        [Publish next week]  │
└────────────────────────────────────┘
```

- Publication is age group + Monday week start + revision, atomic and idempotent.
- Success reports published assignments, recipients, and delivery failures.
- A changed revision publishes nothing until the leader reviews the changed cards.

## 6. Member — weekday confirmation

```text
┌────────────────────────────────────┐
│ LV Preaching              Profile  │
│ Female Young Adults                │
│                                    │
│ Today · Tuesday, July 21            │
│ ┌────────────────────────────────┐ │
│ │ Check in for tonight          │ │
│ │ You · Group 1                 │ │
│ │ with Elena V. · Group 2       │ │
│ │ 5:30–7:00 PM · Target         │ │
│ │                               │ │
│ │ Elena: Awaiting response      │ │
│ │                               │ │
│ │ [ Still available—we're going]│ │
│ │ [ Plans changed ]             │ │
│ └────────────────────────────────┘ │
│                                    │
│ Today's age-group schedule         │
│ [All groups ▾]                      │
│ [Pair card] [Pair card]            │
└────────────────────────────────────┘
```

```text
Awaiting ──Still available──> Confirmed
    └──────Plans changed────> Changed / leader action needed
```

- Member sees only their own response and assigned partner's simple response state.
- Private reasons, other pairs' confirmation states, and other age groups remain hidden.
- Network failure retains the choice with Retry and never looks confirmed.

## 7. App admin — all-age-group overview and migration

```text
┌────────────────────────────────────────────────────────────────────┐
│ All age groups                                   [Organization]    │
│ Week of July 20                                                   │
│                                                                    │
│ Age group             Unpaired  Awaiting  Changed  Conflict  State │
│ Female Young Adult       0         2         0         0      Review│
│ Male Adult               3         1         1         0      Action│
│ Female Adult             0         0         0         0      Ready │
└────────────────────────────────────────────────────────────────────┘
```

```text
┌────────────────────────────────────────────────────────────────────┐
│ Roster migration · Preview only                                   │
│ 42 matched · 5 need review · 0 changed until approved             │
│                                                                    │
│ Legacy name  Old label     Age group / Group / Unit          Result│
│ Ruth M.      ya_female     Female YA / Group 1 / Unit A      Ready │
│ John S.      adult_male    [Choose placement]                 Review│
│                                                                    │
│ [Download exceptions]                 [Approve ready mappings]     │
└────────────────────────────────────────────────────────────────────┘
```

## Component variants

| Component | Required variants |
| --- | --- |
| `OrganizationTree` | Empty age group, active groups, archived group, active-history warning, reorder |
| `InvitationCard` | Pending, accepted, expired, revoked, used, delivery failed, resend |
| `LeaderAppointment` | Vacant, invited, active, replacing, ended |
| `PairCard` | Open seat, cross-group, draft-ready, awaiting, both confirmed, changed, conflict, cancelled, group of three |
| `MemberRow` | Available, unavailable, unsure, unknown, scheduled, inactive, duplicate name; role/group/unit labels |
| `DayChip` | Ready, missing availability, needs partner/location, awaiting, changed, conflict, selected, today, loading |
| `StatusMessage` | Invite sent, placement accepted, save/Undo, publish partial failure, offline/retry, stale revision, forbidden/not found |
| `DynamicGroupFilter` | All groups, 1 group, 3+ groups, long names, archived-history filter |

## Responsive and focus rules

- Phone uses one column and one sticky primary action; desktop may use three panes.
- No important action is swipe-only, hover-only, icon-only, color-only, or drag-only.
- Dialog/sheet opens on its heading, traps focus, closes with Escape, and restores focus to the origin.
- Background refresh never discards an in-progress invite or pair.
- Bottom navigation cannot obscure focused controls or status messages at 200% zoom.
