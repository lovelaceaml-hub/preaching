# UI Quality Report — Preaching Partner Scheduling

This is the release gate for the future implementation. Planning work alone does not satisfy it.

## Release and evidence

- **App / version / date:**
- **Tester:**
- **Browser and device / viewport:**
- **Primary journey evidence (links, screenshots, or test run):**

## Quality gate

| Check | Result | Evidence / issue | Owner / follow-up |
| --- | --- | --- | --- |
| Leader pairs and publishes a day on desktop | Not run | | |
| Leader pairs and publishes a day on phone | Not run | | |
| Brother confirms and later changes a response | Not run | | |
| Overseer changes cohort scope without leakage | Not run | | |
| Direct API tests reject every cross-cohort role × endpoint case | Not run | | |
| Member cannot confirm/decline another person's seat | Not run | | |
| Member cannot see drafts, private availability, or decline notes | Not run | | |
| Leader cannot edit outside approved cohort/group scope | Not run | | |
| Guessed cohort/member/assignment IDs reveal no useful distinction | Not run | | |
| Searches, counts, exports, notifications, and errors leak no hidden cohort data | Not run | | |
| Sign-out clears protected caches/history; responses use `private, no-store` | Not run | | |
| Empty, loading, error, conflict, stale, and success states | Not run | | |
| Concurrent leaders cannot double-book a member | Not run | | |
| Keyboard-only completion and visible focus | Not run | | |
| WCAG 2.2 AA manual review | Not run | | |
| Automated axe scan | Not run | | |
| Phone and desktop visual screenshots reviewed | Not run | | |
| 200% zoom, long names, Spanish, and narrow screens | Not run | | |
| Text contrast ≥4.5:1 (large text ≥3:1); controls/focus ≥3:1 | Not run | | |
| Targets meet WCAG 24px minimum/spacing and preferred 44px phone size | Not run | | |
| Landmarks, headings, focus order, error associations, screen-reader labels | Not run | | |
| Backup restore and migration rollback rehearsal | Not run | | |

## No-instructions usability test

Use 5–8 representative first-time users across brothers, group leaders, and overseer roles.

| Participant type | Goal | Completed? | Time | Wrong turns / hesitation / errors | Confidence | Finding and fix |
| --- | --- | --- | --- | --- | --- | --- |
| | Pair and publish two brothers for Wednesday | | | | | |
| | Find Thursday's assignment and confirm it | | | | | |
| | Find and replace a declined partner | | | | | |

## Authorization test matrix

For every row, test the normal interface and a direct request with an allowed ID, another cohort's valid ID, a guessed ID, an inactive membership, and an expired/revoked session.

| Resource / action | Brother/member expected result | Group leader expected result | Overseer expected result |
| --- | --- | --- | --- |
| Cohort list and exception counts | Own cohort only; no hidden counts | Own authorized cohort only | All cohorts |
| Display-safe roster read/search | Both groups in own cohort | Both groups in authorized cohort | All cohorts |
| Contact/private-note read | Own fields only | Need-to-know policy only | Authorized admin read, audited |
| Availability read/write | Own only | Read authorized cohort; write override only if approved/audited | Global audited override |
| Published schedule read | Own cohort | Authorized cohort | All cohorts |
| Draft schedule read | Hidden except own invitation if approved | Authorized cohort | All cohorts |
| Pair/create/change/unpair | Denied | Authorized write scope only | All cohorts, audited |
| Publish/retry notification | Denied | Authorized cohort/day only | All cohorts, audited |
| Confirm/decline seat | Own active seat only | Own seat; verbal override only with reason | Audited override |
| Role/membership/export/audit administration | Denied | Denied unless separately approved | Overseer only, re-authenticated |

Also inspect response payloads, status-code consistency, cache headers, browser history after sign-out, search suggestions, aggregate counts, export files, notification recipients/content, and logs.

## Decision

- **Release decision:** Not ready — implementation and evidence pending
- **Known limitations and next action:** Complete the church terminology decision and phased build in `PARTNER-SCHEDULING-PLAN.md`.
