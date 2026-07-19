# UI Quality Report — Preaching Partner Scheduling

This is the release gate for the new implementation. Local engineering checks are recorded below; device and representative-user testing still gate deployment.

## Release and evidence

- **App / version / date:** Local `codex/partner-scheduling-app`, July 18, 2026
- **Tester:** Codex implementation plus an independent delegated reviewer
- **Browser and device / viewport:** Production Next.js build and local API server; physical device walkthrough remains required
- **Primary journey evidence:** Clean production build, ESLint, TypeScript, and local API walkthrough covering organization creation, targeted invitation acceptance, existing-person leader promotion, cross-age-group denial, cross-group pairing, publishing, and weekday confirmation

## Quality gate

| Check | Result | Evidence / issue | Owner / follow-up |
| --- | --- | --- | --- |
| Admin adds/archives/restores age groups, groups, and units | Partial | Add age group, group, and unit passed locally; archive/restore UI exists but was not manually exercised | Before deployment |
| Admin appoints/replaces a group leader through a scoped invite | Not run | | |
| Group leader invites a unit leader/member into inherited scope | Not run | | |
| Unit leader can invite only into the assigned unit | Not run | | |
| Invite acceptance applies exact placement without self-selection | Pass | Targeted invite placed the test member directly into Unit A | Codex |
| Leader plans and publishes the coming week on desktop | Not run | | |
| Leader plans and publishes the coming week on phone | Not run | | |
| Same-group partners rank first; cross-group same-age pairing works | Pass | UI ranks same group first; API created and published a cross-group pair inside one age group | Codex |
| Member confirms and later changes a weekday response | Partial | Confirmation persisted; changing the same response remains to be manually exercised | Before deployment |
| Member sees assigned partner's simple response, not private notes | Pass | Partner calendar returned the simple `confirmed` state and no private note | Codex |
| Admin changes age-group scope without leakage | Partial | Admin organization returned all scopes; leader direct request for another age group returned generic 404 | Add visual selector walkthrough |
| Direct API tests reject every cross-age-group role × endpoint case | Partial | Representative group-leader denial passed; full automated role × endpoint matrix remains required | Before deployment |
| Member cannot confirm/decline another person's seat | Not run | | |
| Member/unit leader cannot see draft assignments or private notes | Not run | | |
| Group/unit leaders cannot manage membership outside assigned scope | Not run | | |
| Guessed age-group/group/unit/member/assignment IDs reveal no distinction | Not run | | |
| Searches, counts, invites, exports, notifications, and errors leak no hidden age-group data | Not run | | |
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

Use 5–8 representative first-time users across members, unit leaders, group leaders, and app-admin roles.

| Participant type | Goal | Completed? | Time | Wrong turns / hesitation / errors | Confidence | Finding and fix |
| --- | --- | --- | --- | --- | --- | --- |
| | Create Group 3 and appoint its leader | | | | | |
| | Accept a unit-scoped member invitation | | | | | |
| | Plan and publish a cross-group Tuesday pair | | | | | |
| | Find tonight's assignment and confirm still going | | | | | |
| | Find and replace a partner whose plans changed | | | | | |

## Authorization test matrix

For every row, test the interface and a direct request with an allowed ID, another age group's valid ID, another group/unit in the same age group, a guessed ID, inactive membership, and an expired/revoked session.

| Resource / action | Member | Unit leader | Group leader | App admin |
| --- | --- | --- | --- | --- |
| Age-group list/counts | Own age group only | Own age group only | Own age group only | All |
| Display-safe roster/schedule | All groups in own age group | All groups in own age group | All groups in own age group | All |
| Invite member | Denied | Assigned unit only | Assigned group/optional unit | Any valid scope |
| Invite/replace unit leader | Denied | Denied | Assigned group's units | Any unit |
| Appoint/replace group leader | Denied | Denied | Denied | Any group, re-authenticated |
| Manage age group/group/unit | Denied | Denied | Units in assigned group only | All organization records |
| Availability read/write | Own only | Read assigned unit; own write | Read own age group; scoped verbal override | Global audited override |
| Pair/create/change | Denied | Denied | Own age group | All age groups |
| Publish/retry notification | Denied | Denied | Own age group/week | All age groups |
| Move/deactivate/restore member | Denied | Unit placement/removal only if explicitly allowed | Assigned group/unit only | Any scope, impact preview |
| End/replace leader appointment | Denied | Denied | Unit leaders in assigned group only | Any group/unit leader |
| Revoke/resend invitation | Denied | Own unit invitations | Own group/unit invitations | Any invitation |
| Archive/restore organization | Denied | Denied | Assigned units only | Any age group/group/unit |
| Confirm/change response | Own seat only | Own seat; scoped verbal note if enabled | Own seat; scoped verbal note | Audited override |
| Contact/private notes/audit/export | Own fields only | Need-to-know unit | Need-to-know age group/scoped history | Full authorized administration |

Also inspect response payloads, status-code consistency, cache headers, browser history after sign-out, search suggestions, aggregate counts, export files, notification recipients/content, and logs.

## Decision

- **Release decision:** Local implementation ready for device/usability review; not approved for deployment
- **Known limitations and next action:** Add automated authorization-matrix tests, complete phone/desktop visual and keyboard testing, configure a dedicated recipient-hash secret, replace the reusable admin bootstrap passcode with individual admin recovery/sign-in, and obtain Anthony's deployment approval.
