# Preaching Partner Scheduling — Product Brief

## Product

- **Name:** LV Preaching — Preaching Partner Scheduling
- **Audience:** Brothers who confirm their own preaching schedule; group leaders who maintain a roster and pair brothers; the overseer who supervises every age cohort.
- **Problem it solves:** The current app collects availability and locations, but it cannot show a complete roster, persist intentional pairs, collect each brother's response, or keep age cohorts private.
- **First successful moment:** A leader has succeeded when they can open this week, see every member in their allowed cohort, pair two compatible brothers for a day/time/place, publish the assignment, and see each response without a spreadsheet or group chat.

## Main tasks

1. Leaders view both operational groups inside their age cohort and create or change preaching pairs.
2. Brothers review Monday–Thursday assignments, confirm or decline their own schedule, and see the published schedule for both groups in their cohort.
3. The overseer switches between cohorts or uses an all-cohort exception summary to resolve missing partners, declines, and conflicts.

## Constraints

- **Devices / context of use:** Mobile-first for brothers and day-of leader use; a detailed desktop workspace for weekly planning. Prime Time remains Monday–Thursday, 4–8 PM, in 30-minute increments unless church leadership changes it.
- **Accessibility needs:** WCAG 2.2 AA, keyboard completion, visible focus, text status labels, 44px preferred phone targets, and a non-drag pairing method.
- **Brand or content constraints:** Professional and minimal; no cross/church imagery, no emoji, and one Lucide icon family. Preserve English/Spanish support and the calm visual intent in the archived July 11 redesign.
- **Privacy / permissions considerations:** Provisional decision: age cohort is the privacy boundary. Leaders and brothers see both teams in their own cohort only; the overseer sees all cohorts. Church leadership must approve that model before migration. The server must enforce every roster, schedule, search, total, and export query. Contact details, private notes, and decline reasons are never part of the ordinary roster view.

## Risks and exclusions

- **Likely confusion or failure points:** “Two groups” does not map cleanly to today's four age/gender labels; unknown availability may be mistaken for available; a leader may pair overlapping time ranges; two leaders may edit the same person; and a declined response may be overlooked.
- **Out of scope for the first release:** Preaching counter, casting lots, automatic matching, SMS, analytics, and new location discovery. These can follow after the roster–pair–confirm journey is proven.
- **What must not change:** The live location directory, existing sign-up history, Monday–Thursday date rules, 4–8 PM schedule, private GitHub/Supabase/Vercel ownership, or production data until a reviewed migration and rollback plan exists.

## Required church decision before migration

Confirm the canonical structure and names: each **age cohort** is a private boundary containing exactly two **operational groups/teams**. Also confirm whether leaders may edit both teams or may only edit their own while viewing both. No legacy member or role will be auto-mapped from a typed name, old group label, device token, or shared passcode.
