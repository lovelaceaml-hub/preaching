# Connecting the Worship Sheet

Written July 31, 2026, during Section 8 of the launch plan. Everything below was
read from the live Sheet, not assumed.

This is the one launch step that turned out to be a working session rather than a
confirmation tap. It is written down so it can be picked up cleanly instead of
being rediscovered.

## The decision

Anthony chose, on July 31, 2026: **the app gets its own new tab inside the
existing "LV Zion Worship Duty Schedule"**, beside `2026 Entry`. The human grid
everyone reads stays exactly as it is and the app never edits it. The service
account already has Editor access on that file, granted when Anthony sent the
invitation.

This replaces the earlier plan assumption that the app could read `2026 Entry`
directly.

## Why `2026 Entry` cannot be the app's tab

Not a header-row offset, which is how it first looked. Three separate mismatches:

1. **Row 1 is a merged category banner** (`2026 WORSHIP DUTY SCHEDULE`,
   `WORSHIP`, `USHER SISTERS`, …). The app reads row 1 as its header row.
2. **The column layout is different.** The app requires its first eight columns
   to be exactly, in this order:

   | A | B | C | D | E | F | G | H |
   |---|---|---|---|---|---|---|---|
   | `Service ID` | `Service Date` | `Service Slot` | `Service Name` | `Local Start Time` | `Timezone` | `Service State` | `Revision` |

   `2026 Entry` has a blank column A, then Date, Service, Worship, then duty
   columns. There is no service ID and no start time anywhere in it.
3. **The app needs a hidden `_LVZION_META` tab** that it creates and protects
   itself, mapping each duty-role column back to a role in the database. It
   creates this on first use and needs Editor access to do it.

Rules the app enforces on those eight columns
(`src/lib/worship/service.ts`, `buildCanonicalSheetImportPlan`):

- `Service ID` — lowercase stable id, `^[a-z][a-z0-9_-]{1,127}$`, unique per row.
- `Service Date` — `YYYY-MM-DD`.
- `Service Slot` — one of `tuesday`, `saturday_morning`, `saturday_afternoon`,
  `saturday_evening`, `special`.
- `Service Name` — 2 to 120 characters.
- `Local Start Time` — 24-hour `HH:MM`.
- `Timezone` — the literal string `America/Los_Angeles`.
- `Service State` — one of `draft`, `published`, `changed`, `cancelled`.
- `Revision` — a whole number, 1 or greater.

Duty-role columns are added **by the app**, to the right of column H, when an
administrator creates a duty role. They must never be typed in by hand — the
hidden metadata tab is what ties a column to a role.

## What is actually in the live Sheet today

`2026 Entry`, read July 31, 2026: **134 service rows**, Saturday July 4 through
Tuesday December 29, 2026.

Most of it is an empty calendar. Cells that actually carry a name:

| Column | Rows filled (of 134) |
|---|---|
| Presider, Sermon, Closing Prayer | 35 |
| Usher Door / Front / Back, Usher #1 / #2, Lobby Security, Lobby Desk #1 / #2, Translation #1 | 16 |
| Translation #2 | 12 |
| Prayer of Thanks | 9 |
| Choir Song | 4 |
| Media Booth #1 and #2 | 0 |

So the thing worth migrating is **the calendar**, not the assignments. About five
Saturdays' worth of duties are filled in; those are quicker to re-enter in the app
than to migrate, and doing so proves the app's own assignment flow at the same
time.

### Departments and duty roles

From the `Raw Data` tab's Category and Duty columns:

| Department | Duty roles |
|---|---|
| Worship | Presider, Sermon, Prayer of Thanks, Closing Prayer |
| Usher Sisters | Usher Door, Usher Front, Usher Back |
| Usher Brothers | Usher #1, Usher #2, Lobby Security |
| Lobby | Lobby Desk #1, Lobby Desk #2 |
| Translation | Translation #1, Translation #2 |
| Media | Media Booth #1, Media Booth #2 |

**Choir Song is not a duty role.** Its cells hold hymn titles
(`#318 Cleanse Me From My Sin`, `App 29 Father, I Miss You So Much`), not people.
The app has its own song plans for this; do not create it as a duty role or the
hymn titles become roster members.

Media appears in the grid but has never been filled in.

### People

About 36 real names appear across the duty columns, written as
`B. Anthony`, `S. Melissa`, `D. Chloe`, `E. Simon`, `M. Chad`. The app keeps
these as roster entries per department — a roster entry is just a name, it does
not need an account. There is a CSV import for them:
`POST /api/worship/departments/<id>/roster/import`, needing only a
`display_name` header and one name per line.

### Times

`Raw Data` gives the standard start times: Morning `09:00`, Afternoon `15:00`,
Evening `20:00`. **`Early Morning` and `Commemoration` services have no recorded
time** — Anthony has to supply those before those rows can be imported.

### Slot mapping

| Sheet says | App slot |
|---|---|
| Saturday + Morning | `saturday_morning` |
| Saturday + Afternoon | `saturday_afternoon` |
| Saturday + Evening | `saturday_evening` |
| any Tuesday | `tuesday` |
| everything else (feast days, Early Morning, Commemoration) | `special` |

## The sequence

Anthony's part is roughly 30 to 40 minutes at a laptop, not on a phone, and every
write step needs a passkey step-up.

1. **Add the tab.** In "LV Zion Worship Duty Schedule", add a tab (suggested name
   `LV Zion Schedule`) and paste the eight system headers into row 1.
2. **Point the app at it:** change `WORSHIP_GOOGLE_SHEET_TAB` in Vercel
   production from `2026 Entry` to the new tab name, and redeploy.
3. **Create the six departments** in the app's admin panel.
4. **Create the duty roles** in each department. Each one adds its own column to
   the new tab and creates the hidden `_LVZION_META` tab on first use.
5. **Import the roster** per department from a CSV of names.
6. **Fill columns A–H** with the 134 services: a stable id, the date, the mapped
   slot, the name already in the Worship column, the mapped time,
   `America/Los_Angeles`, a state, and `1`.
7. **`import-preview`**, Anthony confirms the counts match, then **`import`**.

Steps 1 and 6 are the only ones that touch the Sheet by hand; everything after
belongs to the app.

## Decide before step 6

- **Start times** for the `Early Morning` and `Commemoration` rows.
- **`draft` or `published`** on import. `published` is what members see; check
  whether importing 134 published services sends anybody a notification before
  choosing it.
- Whether the four existing **Choir Song** entries become song plans now or later.
