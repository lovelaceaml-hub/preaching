# Connecting the Worship Sheet

Last reviewed: August 9, 2026

Written during Section 8 of the launch plan. Everything below was read from the
live Sheet, not assumed. Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for the
current authentication and module boundary; this file records the connection
work and its dated operator details.

This is the one launch step that turned out to be a working session rather than a
confirmation tap. It is written down so it can be picked up cleanly instead of
being rediscovered.

**Current state on August 9, 2026: THE SERVICE CONNECTION IS COMPLETE.** The
canonical import applied cleanly — the database holds **134 services, all
published, July 4 through December 29, all five slots**, and the member Service
Timeline shows the live published schedule. Step 5 rosters were loaded on
August 6: **49 entries across five departments; Media has no names in the
Sheet.** The song source was imported on August 9: 509 catalog songs, 110
source setlists, 659 source setlist items, and 1,016 source history rows. The
Presider planner is enabled in [production](https://lvzion.vercel.app/worship).

| Step | State |
|---|---|
| 1. Tab and 134 rows | **Done.** The `LV Zion Schedule` tab holds all 134 rows. Re-read from the live Sheet and validated column by column: 0 bad service IDs, dates, slots, times, timezones, states, revisions |
| 2. `WORSHIP_GOOGLE_SHEET_TAB` | **Done.** Changed from `2026 Entry` to `LV Zion Schedule` in Vercel production and redeployed |
| 3. Six departments | **Done.** Created in order through the admin UI, verified in the database |
| 4. Sixteen duty roles | **Done.** Created in the exact planned order; verified both in the database (16 rows, all mapped, Presider flag only on Presider) and in the live Sheet (headers I–X read back exactly Presider … Media Booth #2). The hidden `_LVZION_META` tab exists and is protected |
| 5. Roster imports | **Done August 6.** 49 entries across five departments were loaded; Media remains empty because the Sheet lists no Media names |
| 6. import-preview → import | **Done.** Preview read exactly 134 services / 0 assignments / 6 departments / 0 removals, clean; applied; database verified 134 published `source='sheet'` services spanning 2026-07-04 → 2026-12-29 |

The zero-assignment result in step 6 describes the app-owned canonical tab, not
the human grid. A fresh read on August 9 found **192 service rows and 1,100
app-role name values** in `2026 Entry`. Of those, **457 values** belong to the
134-service July–December window currently in LV Zion; **376 match** an active
roster entry in the required department and **81 do not**. The canonical import
made no assignment or roster mutation from that tab. Near-duplicate names require Anthony's
explicit mapping before they can be imported safely, and the app's contract
continues to forbid editing the human grid. The 376 exact values are now
published in production through six verified batches with no notifications; the
81 unresolved values remain held for Anthony's mapping. The connected Sheet
account returned `403 PERMISSION_DENIED` for the canonical-tab write, so the
hidden app tab remains blank and needs a later authorized Sheet write before it
can become the matching source-of-truth record.

The import surfaced one more code-level mismatch first: the plan builder
validated Sheet row keys with the app's internal prefix+32-hex ID regex instead
of the Sheet contract's stable-ID rule, so the first preview rejected all 134
rows ("A Sheet service ID is invalid"). Fixed the same night —
`SHEET_SERVICE_ID_PATTERN` in `src/lib/worship/service.ts`, with the
generated-rows test now asserting both layers accept the same IDs.

Every write in steps 3–6 requires a signed-in account with server-derived
Worship authorization. The former passkey step-up requirement is not part of
the current sign-in flow; all accounts use username/email plus password.

### The production hang found on the way (fixed)

Connecting the Sheet surfaced a real production bug: the signed-in `/worship`
page hung for the full 300-second function limit and returned 504, against
completely empty tables, while the every-5-minute notification cron failed
intermittently with `57014`. `WORSHIP_ENABLED=false` was used as the kill
switch while the cause was isolated. The Worship read path's concurrent
database fan-outs now run sequentially — the reasoning lives in
`src/lib/db/connection.ts` — and after deploying the fix the page returns 200
and the cron has run clean (nine consecutive 200s verified). If a Worship page
ever hangs like this again, read that note first.

Two earlier traps, both measured: the first paste went in without the
plain-text step and Sheets silently rewrote `09:00` as `9:00` in 43 rows
(re-pasting into plain-text columns fixed it), and the Chrome extension's
`navigate` reported success while tabs stayed on `chrome://newtab` — that
turned out to be the 300-second hang above, not an extension fault.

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

`2026 Entry`, read August 9, 2026, has **192 service rows** in the human source
grid. The app-owned window is the 134 services from Saturday July 4 through
Tuesday December 29, 2026. Its current assignment-source totals are:

| Source slice | Measured values |
|---|---|
| Full `2026 Entry` app-role columns | 1,100 name values across 192 service rows |
| 134-service LV Zion window | 457 assignment values |
| Exact active-roster matches in that window | 376 |
| Values needing explicit roster-name mapping | 81 |

The 457 values are the assignment source Anthony approved for review. The 376
exact matches are already live in production. The 81 non-matches are
intentionally paused rather than guessed or silently added as new roster
members. Once the names are mapped, the canonical app tab still needs an
authorized Sheet write and reconciliation; the app never edits `2026 Entry`.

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

## Everything that can be prepared in advance now is (July 31, 2026)

`scripts/build-worship-sheet-rows.mjs` reads the two published tabs over the
Sheet's existing view-by-link grant — no credentials, no writes — and builds
every value the sequence needs. What used to be "type 134 rows by hand" is now
one paste.

```bash
node scripts/build-worship-sheet-rows.mjs --early-morning 05:00 --commemoration 13:00 --state published
```

It writes into `data/sheet-connect/`, which is gitignored, so the member names
never leave this Mac:

| File | What it is |
|---|---|
| `schedule-rows.tsv` | Row 1 headers plus all **134** service rows for columns A–H |
| `roster-<department>.csv` | One `display_name` list per department, ready to paste |
| `REPORT.md` | Counts, the slot breakdown, and anything a person must resolve |

The script fails loudly rather than guessing. It confirms the weekday the Sheet
prints against the 2026 calendar (the grid records no year), rejects a duplicate
service ID, rejects a second non-`special` service on a date the database holds
unique, and refuses to emit a row with no start time.

`src/lib/worship/sheet-connect-rows.test.ts` then feeds the generated file
through the app's own `readCanonicalWorshipSheet`, so the rows are known to pass
the contract **before** anybody pastes them. It skips when the file has not been
built. Verified July 31, 2026: 3 checks pass on the 134 generated rows.

### The decisions, made

| Question | Anthony's answer, July 31, 2026 |
|---|---|
| Start time for the 16 `Early Morning` services | `05:00` |
| Start time for `Commemoration`, Monday November 9 | `13:00` |
| Import state | `published` |
| `B. Gio` and `B. Giomar` | One person — `B. Giomar` |
| `D. Chris` and `D. Chris Kane` | One person — `D. Chris Kane` |

**`published` sends nobody a notification.** Measured, not assumed:
`applyCanonicalWorshipSheetImport` in `src/lib/worship/service.ts` writes
services, assignments, publish batches and one audit row, and never touches
`worship_notifications`; no database trigger does either. The three
`INSERT INTO worship_notifications` sites all sit in other flows.

### What the generated rows look like

| Slot | Rows |
|---|---|
| `saturday_morning` | 26 |
| `saturday_afternoon` | 26 |
| `saturday_evening` | 26 |
| `tuesday` | 26 |
| `special` | 30 |

Service IDs read as `svc_20260704_morning`. Standard services keep the Sheet's
own Worship name ("Sabbath Day"); a `special` one carries its service label too
("Prayer Week (Early Morning)"), because `special` alone does not say which
service of the day it is.

Two mapping details the original table above left open, both resolved in the
script: **`Early Morning` and `Commemoration` are always `special`**, even on a
Tuesday, because they sit beside that day's normal service rather than replacing
it — so Tuesday September 15 keeps its `tuesday` evening service and gains a
`special` dawn one. And several `special` services may share a date; the
database's uniqueness index deliberately excludes `special`, so September 21
correctly carries three.

### The roster the grid actually contains

The Worship columns spell the same people two ways — `B. Anthony` and
`B.Anthony`. The app matches roster names on trim, collapsed whitespace and
lowercase, which would have made those two different members. The script puts
the space back after the title, then applies the two merges above.

| Department | Duty roles | Names |
|---|---|---|
| Worship | Presider, Sermon, Prayer of Thanks, Closing Prayer | 19 |
| Usher Sisters | Usher Door, Usher Front, Usher Back | 9 |
| Usher Brothers | Usher #1, Usher #2, Lobby Security | 8 |
| Lobby | Lobby Desk #1, Lobby Desk #2 | 6 |
| Translation | Translation #1, Translation #2 | 7 |
| Media | Media Booth #1, Media Booth #2 | 0 |

32 distinct names are visible in the original six-department grid; the later
production roster load contains 49 entries across five departments. **Media has
no names** — so its department and roles remain defined but its roster import is
empty.

## The sequence

Anthony's part is now roughly 20 minutes at a laptop, not a phone. Every write
step requires the signed-in administrator account and server-derived Worship
authorization; no passkey step-up is part of the current flow. The administrator
is treated as coordinator of every department, so no extra memberships are
needed.

1. **Add the tab.** In [LV Zion Worship Duty Schedule](https://docs.google.com/spreadsheets/d/17YrNykmijnJ_LQPky512X47LZUDUot3KfiWJbeWnLuQ/edit),
   add a tab named `LV Zion Schedule`. **Before pasting, select columns A to H
   and set Format → Number → Plain text.** Then click cell A1 and paste the
   whole of `data/sheet-connect/schedule-rows.tsv`. That lands the eight headers
   and all 134 service rows in one action. Leave everything right of column H
   empty.

   **The plain-text step is not optional.** Measured on July 31, 2026: pasting
   into a default-formatted tab makes Sheets parse `09:00` as a time value and
   render it back as `9:00`. The app reads with `FORMATTED_VALUE`
   (`src/lib/worship/google-sheets.ts`) and requires two-digit `HH:MM`, so 43 of
   the 134 rows — every `09:00` morning and `05:00` early-morning service — fail
   `import-preview`. Dates, IDs, slots, timezone, state and revision survive a
   default paste unharmed; only the time column is destroyed. Plain text makes
   every column round-trip literally, including anything typed later.
2. **Point the app at it:** change `WORSHIP_GOOGLE_SHEET_TAB` in Vercel
   production from `2026 Entry` to `LV Zion Schedule`, then redeploy.
3. **Create the six departments** at https://lvzion.vercel.app/worship, in this
   exact order — the order fixes which Sheet column each later role claims:

   `Worship`, `Usher Sisters`, `Usher Brothers`, `Lobby`, `Translation`, `Media`

4. **Create the duty roles**, department by department, in this exact order.
   Each one appends its own column to the right of H, and the first one creates
   the hidden, protected `_LVZION_META` tab. Press **Preview the next protected
   Sheet column** before each — that is what supplies the expected revision.

   | # | Department | Role | Lands in column |
   |---|---|---|---|
   | 1 | Worship | Presider | I |
   | 2 | Worship | Sermon | J |
   | 3 | Worship | Prayer of Thanks | K |
   | 4 | Worship | Closing Prayer | L |
   | 5 | Usher Sisters | Usher Door | M |
   | 6 | Usher Sisters | Usher Front | N |
   | 7 | Usher Sisters | Usher Back | O |
   | 8 | Usher Brothers | Usher #1 | P |
   | 9 | Usher Brothers | Usher #2 | Q |
   | 10 | Usher Brothers | Lobby Security | R |
   | 11 | Lobby | Lobby Desk #1 | S |
   | 12 | Lobby | Lobby Desk #2 | T |
   | 13 | Translation | Translation #1 | U |
   | 14 | Translation | Translation #2 | V |
   | 15 | Media | Media Booth #1 | W |
   | 16 | Media | Media Booth #2 | X |

   Leave **Positions per service** at 1 for every one of these; no duty column in
   `2026 Entry` ever held two names. Tick **Presider** only on role 1.

5. **Import the roster** per department: open the department's coordinator
   tools, paste the matching `roster-<department>.csv` into the CSV box, press
   **Preview CSV**, then **Import**. Five files, in the same department order.
   **Skip Media** — the Sheet has no Media names, and the import needs at least one.

6. **`import-preview`.** It should report **134 services, 0 assignments, 6
   departments, 0 removed, no errors**. If those four numbers match, run
   **import**. If any number differs, stop and read the error list rather than
   importing — the preview is the only cheap place to catch a mistake.

Step 1 is the only one that touches the Sheet by hand, and it is a single paste.
Everything after belongs to the app.

## After the import

- The 134 duty cells stay empty on purpose. About five Saturdays of assignments
  exist in `2026 Entry`; re-entering them through the app's own assignment flow
  is faster than migrating them and exercises that flow at the same time.
- The four existing **Choir Song** entries can become song plans whenever
  Anthony wants; nothing is blocked on them.
- Re-running the generator after the Sheet's calendar changes reproduces the
  same service IDs for unchanged rows, so a later re-import updates rather than
  duplicates.
