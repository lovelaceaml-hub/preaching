# UI Quality Report — LV Zion

Last updated: August 15, 2026 (Study Rooms Section 6 branch verification)

> **Current-release note — August 9, 2026:** This report preserves dated visual
> and accessibility evidence. The live contract is [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md):
> baseline `8a3334a`, one username/email-plus-password sign-in, Worship Duty
> available, a public read-only Study Rooms board, and Preaching Companion closed.
> The older Companion and passkey claims below are evidence from earlier builds.

## Decision

- **Current redesign gate:** The revised Worship work is not yet release-ready.
  Anthony is the only approved preview tester; representative-member usability
  is explicitly unverified. Follow-device dark mode has no separately approved
  Figma reference. These accepted risks must remain visible in the final report.
- **Preview isolation:** The implementation uses an authenticated,
  non-production-only Test mode with one persistent banner, real schedule reads,
  browser-local mutations, and Reset preview data. `/demo/worship` has a separate
  frozen presentation component and must remain unchanged.

- **Current production:** the shared LV Zion app is live at https://lvzion.vercel.app with Worship Duty available, the public redacted Study Rooms board live, and Preaching Companion closed. The report's older commit `f77ef88` is preserved as historical rollback evidence; current baseline is `8a3334a`.
- **Worship Duty:** Anthony selected **Service Timeline**. The real coordinator,
  member, and administrator workspaces use it in production; the other two
  directions remain preserved design records.
- **Worship member schedule:** secure server-rendered route exists, opens on
  Schedule, uses **Not published yet** truthfully, and highlights the signed-in
  member’s published duties.
- **Remediated Prime Time UI:** suitable for protected preview and controlled release after backup verification.
- **Preaching Companion UI:** Anthony approved Companion Path as a preserved
  design direction. Its production route is currently closed; the older feature,
  accessibility, and security evidence remains a parked release record.
- **Anthony’s private Companion:** the real Mac/iPhone-sized app completed the full fictional plan → confirmation → report → contact → follow-up/study journey and persisted it through a supervised restart. The phone and desktop layouts passed a fresh qualitative visual review, reflow/accessibility browser coverage, and the private performance checks described below.
- **Fictional preview:** sample-only and safe to explore.
- **Study Rooms Section 6 branch evidence (not production):** the member waitlist
  inbox exposes offer claim/pass/withdraw and expiry copy only when the server
  capability is enabled; public/member/lobby/coordinator surfaces show explicit
  last-verified, stale, offline, and reconnecting states. Binding component tests
  cover <=8-second polling, sequential max:1 reads, privacy-safe public/TV
  projections, generic push consent, and the fixed `/rooms`/`/worship` service-worker
  destination allow-list. Migration `042` and the three child flags remain absent
  in production, so the live page remains the redacted read-only board and
  `lvrooms.web.app` remains authoritative.

## Private Mac/iPhone evidence

- Phone layout: 390 × 844, no horizontal overflow, safe-area bottom navigation, readable action hierarchy, and 44-pixel-or-larger primary controls.
- Desktop layout: 1440 × 900, persistent primary navigation, clear next action, visible follow-up/study rail, and the same Companion Path color/type system.
- Real SQLite journey: selected partner/place and created an active plan; saved day-of confirmation; completed a report with an exact preaching count; created Riley Sample; appended a call; and inspected Casey Sample’s 2/20 Staff of Moses progress and scheduled next study.
- Persistence: LaunchAgent restart preserved 12 active assignments, 2 completed reports, 3 contacts, and 8 ministry events. Local and tailnet identity endpoints both returned `200` after restart.
- Privacy: the dedicated database has zero legacy sign-up rows. Fictional contact/event plaintext is absent from encrypted database payloads. The service binds only to `127.0.0.1`; Tailscale port `10000` is tailnet-only and existing ports `443`/`8443` were preserved.
- Installability: manifest, Apple icon, standalone metadata, service-worker activation, and public-static-only caching passed automated checks. On July 29, 2026, Anthony used Safari **Share → Add to Home Screen**, opened the installed icon, and confirmed the sign-in-free private app worked.

The original production-bound performance gate remains intentionally fail-closed because it requires a dated protected-Vercel cold-start artifact and authenticated production test cookie, both outside this private phase. The private gate instead measures primary data under 1.5 seconds, 50 concurrent identity reads under 1.5 seconds, warm loopback responses in milliseconds, and a supervised local/tailnet restart.

## July 29 Worship Duty direction evidence

- `/worship-directions` compares Command Board, Service Timeline, and Department
  Desk without blending their composition, density, typography, or material.
- Every direction includes coordinator Services → roster confirmation → Assign
  → Review → Publish, plus member Schedule → Duty → Acknowledge → Request.
- Every direction exposes empty, loading, stale-revision error, and verified
  success states.
- Canonical checks passed at 390 × 844 and 1440 × 900.
- Focused axe scans reported zero violations; primary controls are keyboard
  operable, visibly focused, labeled, and at least 44 CSS pixels.
- Page-level overflow checks passed. No emoji, church, cross, or external visual
  asset is used.
- The final service verification contains 155 passing automated tests. ESLint,
  TypeScript, the dependency audit, and all 26 branch migration checks and
  rehearsals through schema `1025` pass. The optimized Next.js production build
  passes.
- Anthony selected Service Timeline and nine privacy-safe references were
  frozen. The implementation previously passed 22 of 22 dedicated phone/desktop
  workflows, including roster confirmation, manual/automatic drafts,
  cross-department switching, invitations, replacement approval,
  unavailable-duty confirmation, role-column creation, generated services,
  Sheet import, and song-plan reopen. The expanded 26-case suite also covers
  arbitrary-slot editing and assigned-member Presider suggestions; it compiles
  but must rerun after the final integrity repairs.
- The latest pixel comparison could not relaunch after the final additive
  controls because the local visual-check allowance was exhausted. The earlier
  nine-reference run passed at 0%–0.822% changed pixels; a fresh
  `npm run design:worship:verify` remains required before release.


## Historical Companion Path evidence

The approved direction connects weekly preparation, assignment, report, follow-up, and Bible-study care without turning Today into a leader dashboard. Phone navigation is **Today, Schedule, Contacts, Places, Me**; organization tools remain separate. Private contact care uses action-led cards and the desktop right rail only for overdue follow-ups and upcoming studies.

### Permanent prototype, fidelity, hosting, and performance gate

- All three design directions now have clickable key moments. Companion Path has the complete primary journey plus empty, loading, error, and success states at `/companion-directions/companion-path`.
- `design:contract` mechanically activates all three directions and all four selected-journey transitions at phone and desktop sizes, proves each outcome was absent before activation, checks a unique visible selector for every important state at both sizes, and requires five exact candidates for every relevant asset category. The design manifest is `DESIGN-CANDIDATES.json`.
- `design:approve`, `design:verify`, and `design:review` are installed with deterministic fictional fixtures and the canonical 390 × 844 and 1440 × 900 viewports.
- The configured real targets include Today, assignment report, contacts, contact detail, follow-up, and important states. A mismatch above 1% blocks completion.
- `performance:verify` is installed for the authenticated production-build `/partner` experience, phone/desktop Core Web Vitals, same-URL repeat visits, transfer size, response time, dated provider cold-start evidence, and 50 simultaneous authenticated API requests. It intentionally fails closed until a privacy-safe test cookie and dated protected-preview evidence are supplied.
- [Hosting Decision](HOSTING-DECISION.md) preserves the existing Vercel + Supabase architecture because migration has no documented benefit. The controlled Male Young Adults pilot is live there.
- **Acceptance status:** the exact-pixel gate is preserved, but it is not a valid private-app acceptance comparison because the approved captures include prototype-authoring controls that are intentionally absent from the real product. The references and hashes remain unchanged. The local difference gallery is at `test-results/design-fidelity/local/report.html`; private acceptance uses the real phone/desktop qualitative review, accessibility checks, full workflows, and performance evidence above.

| Screen | Viewport | Changed pixels | Gate result |
| --- | --- | ---: | --- |
| Today | 390 × 844 | 31.123% | Invalid acceptance comparison — reference includes authoring UI |
| Today | 1440 × 900 | 15.072% | Invalid acceptance comparison — reference includes authoring UI |
| Assignment report | 390 × 844 | 8.140% | Invalid acceptance comparison — reference includes authoring UI |
| Contacts empty | 390 × 844 | 11.954% | Invalid acceptance comparison — reference includes authoring UI |
| Contacts loading | 390 × 844 | 3.120% | Invalid acceptance comparison — reference includes authoring UI |
| Contacts error | 390 × 844 | 11.905% | Invalid acceptance comparison — reference includes authoring UI |
| Report success | 390 × 844 | 8.440% | Invalid acceptance comparison — reference includes authoring UI |
| Contact | 390 × 844 | 8.693% | Invalid acceptance comparison — reference includes authoring UI |
| Follow-up | 1440 × 900 | 3.027% | Invalid acceptance comparison — reference includes authoring UI |

The current release preserves the Companion Path visual language and real user journey as a parked design record. The invalid authoring chrome will not be added to the product merely to reduce the diff, and the approved files will not be replaced without Anthony’s approval. The Companion production route is closed; real contact-data rollout has not begun.

### Permanent-gate verification at commit `5063bda` (historical)

- `design:contract` passed the five-link candidate audit, all three clickable directions, four selected-journey interactions, mutually exclusive important states, and phone/desktop evidence.
- The reusable system passed 20 UI browser checks plus asset, clickable-design, state, motion, hosting, performance, workflow, and fidelity regression suites. A fresh independent reviewer found no remaining P1/P2 false-pass loopholes.
- Preaching passed 71 unit/integration tests, TypeScript, focused gate lint, production dependency audit, and the Next.js production build.
- `design:verify` correctly failed all nine current real-screen comparisons at 3.027%–31.123% changed pixels. Approved references and hashes remain unchanged.
- `performance:verify` correctly stopped because the protected preview does not yet have a dated provider cold-start artifact and privacy-safe authenticated test cookie.
- The full current Preaching Playwright run is not green: 8 passed, 73 failed, and 5 were skipped. Early failures exposed changed Companion/management controls; the local test server then stopped, causing most later cases to fail with connection refused. This blocks app completion but does not invalidate the isolated reusable gate.
- Historical evidence: Vercel reported the protected branch deployment successful; it remained behind Vercel SSO and returned `noindex` before the later controlled production release.

| Check | Result | Evidence / limitation |
| --- | --- | --- |
| Three phone/desktop directions | Pass | Companion Path, Field Notes, and Ready Board remain at `/companion-directions` with fictional data; Anthony selected Companion Path. |
| New private contact journey | Pass | Desktop and Pixel Chromium: add a private contact, open it, record a completed study subject, then add a named partner using the keyboard. Scheduled-study behavior is covered at the service/API level and remains a human preview walkthrough item. |
| Shared assignment report | Pass | Desktop and Pixel Chromium: published assignment context, new contact creation, shared team totals, and completion. |
| Authorization matrix | Pass in integration tests | Owner, named partner, unrelated group member, explicitly group-shared member, leader, administrator, and cross-age denial. Leaders/admins have no authority-derived contact access. |
| Encryption round trip | Pass in integration tests | Name, phone, meeting details, and notes round-trip while plaintext is absent from stored contact/event rows. |
| Append-only, stale-write, and retry behavior | Pass | Event history and subjects are append-only in migration; service tests cover stale versions and idempotent report opening. |
| Accessibility | Pass in focused Chromium | Companion journeys pass axe, keyboard use, focus, progressbar naming, minimum route reflow, and desktop/Pixel checks. Contrast defects found on the dark report surface were corrected. |
| Existing passkey journey | Pass | Username/PIN and optional passkey enrollment/sign-in still complete after the shell rename. |
| Existing phone scheduling journey | Pass | Planning/publishing separation and suggestion editing still complete on Pixel Chromium. |
| Production build | Pass | Next.js 16.2.11 optimized build completed with the Companion pages and APIs. |
| Exact preaching categories | Pass in policy/service tests | Male/Female Adult 20s–70s; Young Adult Office Worker/Univ. Student M/F; Student High/Middle School M/F. |
| Member schedule and calendar lifecycle | Pass in PostgreSQL service test | Confirmed availability → active member schedule → leader review → calendar version update → cancellation → revoked private feed. |
| Reusable join approval | Pass in SQLite service test | One link accepts multiple applications; each approval is scoped, encrypted, transactional, and stale-review protected. |
| Compact mobile density | Pass in desktop and Pixel Chromium | Contact cards are three compact information lines with slim call/text controls; Support is a small icon instead of a floating text pill. |

Historical branch evidence from before the private-app build:

- ESLint and TypeScript: passed
- Vitest: 80 passed, including the loopback-only private-pilot boundary, real-launcher/key setup, fictional fixture idempotency, nonempty-database preservation, older-local-database upgrade, ministry authorization/encryption/report suite, and PostgreSQL completion-versus-write race
- Legacy migration inventory: 1
- Partner migration inventory and rehearsal: 22 migrations through `021`, including an exact production `017` → `018` → `019` → `020` → `021` upgrade, RLS, direct-grant, append-only-trigger, and safe-function-search-path assertions
- Playwright: 81 passed across desktop and Pixel-size Chromium; 5 intentional duplicate-phone cases skipped
- Next.js production build: passed
- Production dependency audit: 0 known vulnerabilities
- Fresh independent review: all original P1/P2 findings corrected and re-reviewed; the remaining concurrency-evidence request was added and passed
- Protected branch preview: commit `8afab78` built successfully; `/companion-directions` returned `200` with fictional data, `noindex`, no-store caching, and expected security headers

The earlier local-pilot convenience passed 4 of 4 dedicated desktop/Pixel browser checks through `start:pilot`: `/partner/access` redirected to Today, no Sign in control appeared, **Anthony**, Organization, Contacts, all 3 fictional groups, 13 members including Anthony, and the then-current 10 two-person schedules were available; logout re-entered automatically, and a return path back to the access screen could not create a spinner loop. This paragraph is historical; the current private verification is recorded in the handoff. Normal Playwright authentication runs explicitly disable the bypass.

Local loading evidence after the July 29 optimization: the auto-warmed static page shell returned in 48 ms, the warmed authenticated API returned in 180 ms, a fresh phone browser showed primary Today data in 3.46 seconds, and returning from Contacts to the cached Today schedule took 55 ms. The first-browser result is materially better but remains above the 1.5-second primary-data completion target; it is an open optimization item rather than a claimed performance pass.

These checks verify the branch; they do not grant permission to enable production contact data. The protected visual preview, pre-Companion snapshot, additive schema, and private physical-device launch are verified. Shared authenticated-preview, representative-user, restoration-rehearsal, and pilot-week gates remain open.

## July 28 visual integration evidence

The supplied redesign was applied as a visual language for `/partner`, not as a replacement product model. The Partner routes use the warm/slate/terracotta system, Instrument Sans, accessible repeated controls, a safe-area-aware floating phone navigation bar, seven-day availability windows, typed feedback, a seven-day publication review, and accessible management dialogs.

| Check | Result | Evidence / limitation |
| --- | --- | --- |
| Availability completes on desktop | Pass | Real production route with mocked private APIs; all 32 half-hours submitted. |
| Availability completes on phone | Pass | Pixel-size Chromium; all 32 half-hours submitted. |
| Leader publication review | Pass | Four-day review exposes revision, draft count, unresolved items, and requires a second explicit publish action. |
| Suggestion rejection | Pass | Labeled native dialog records the reason; no browser prompt. |
| Invitation sharing | Pass | Desktop and phone routes create a private link without email, hand it to the device share menu, copy it with announced feedback, and warn before replacing an in-progress setup. |
| Management discoverability | Pass | Structure, member, and leader records use text-labeled Edit actions; invitations can create/select a group or unit without losing entered fields. |
| Archive feedback | Pass | Preview progress, structured blockers, direct review actions, empty-child cascade, success/error, and ordered restore are visible in the dialog. |
| PIN-first access | Pass | Full name and six-digit PIN are primary; optional Face ID/fingerprint is visually secondary and cancelling it does not block access. |
| Hidden confirmation privacy | Pass | An ordinary-member test proves omitted private states do not render false “Awaiting” badges. |
| Truthful readiness | Pass | Partner-needed counts derive from confirmed available members absent from current non-cancelled assignments; changing the visible group filter cannot create false exceptions. |
| Loading, empty, success, info, and error states | Pass in automated Chromium | Mutation failures use `role=alert` and danger styling; pair-save errors remain inside the open dialog, while failed publish/reject dialogs close so their alerts are visible and announced. |
| Keyboard focus and dialogs | Pass in automated Chromium | Publication heading receives focus; native dialogs support Escape/inert background/focus return; existing pair-builder checks remain green. |
| Automated axe scan | Pass | Real availability and publication-review routes pass in desktop and phone Chromium. One low-contrast label and duplicate complementary landmark found during the pass were corrected. |
| 320 CSS-pixel reflow | Pass | No meaningful horizontal overflow; one browser rounding pixel is tolerated. |
| 200% text | Pass | 1280-pixel viewport with 200% root text has no horizontal overflow. |
| Visual screenshots | Pass for implementation review | Full-page availability and publication-review captures were inspected in desktop and Pixel viewports from Playwright output. |
| Production build | Pass | Next.js 16 optimized build completed with all routes. |

Fresh July 28 verification:

- ESLint: pass
- TypeScript: pass
- Vitest: 58 passed
- Playwright: 77 passed, 5 intentionally skipped duplicate project cases
- Next.js production build: pass
- Legacy migration inventory: 1 ordered migration
- Partner migration inventory: 16 ordered migrations
- Preview artifact isolation: pass; preview root 200, production APIs and `/partner` 404
- Production dependency audit: 0 known vulnerabilities

## What was reviewed and corrected

Desktop and narrow-phone journeys were checked for first-use clarity, privacy, long names, empty/loading/success/error states, keyboard operation, focus, reflow, touch targets, and assistive-technology landmarks.

Corrections include:

- explicit loading, retry, and mutation-error feedback instead of silent empty states;
- accessible labels and pressed/expanded state for legacy day, slot, board, and location controls;
- aggregate-only public board and home occupancy;
- skip links and focusable main regions;
- native modal dialog behavior for the Partner pair builder, including Escape, focus containment, and trigger restoration;
- equivalent focus containment and restoration for legacy dispatch;
- ordinary pressed-button semantics for the week selector instead of an incomplete tabs pattern;
- stronger AA text/control contrast and 44-pixel phone targets;
- page-language synchronization for English/Spanish;
- meaningful time and state names instead of emoji or icon-only state;
- no-store and security headers for member/coordinator surfaces.

## Automated evidence

The branch’s browser suite covers both desktop Chromium and a Pixel-size viewport. It includes axe scanning, keyboard/focus behavior, long-name handling, slow and failed API recovery, role visibility, management/archive/delete feedback, bulk group/unit creation with duplicate-click protection, overlapping administrator/group/unit invitations, organized Places, signed-out support, the current username/email-plus-password sign-in, private-draft boundaries, publishing boundaries, and the remediated legacy API privacy boundary. Historical passkey and PIN coverage remains below only as dated evidence from older builds.

The production build, lint, TypeScript, unit/integration suite, dependency audit, migration checks, and preview isolation check must all pass in the same release verification run. See [HANDOFF.md](HANDOFF.md) for the authoritative release state.

## Human checks still required

Automated Chromium and simulated viewports cannot close these gates:

- VoiceOver/TalkBack reading order and announcements on real phones;
- username/email-plus-password sign-in, recovery, and account-state behavior on real devices;
- 200% browser zoom and 320-pixel reflow in the target users’ actual browsers;
- reduced-motion and high-text-size comfort on physical devices;
- coached-free first-use by representative members and leaders;
- real SMS consent, STOP, HELP, delivery, and failure behavior.

The required shared-app no-instructions study (5–8 representative first-time users) has not happened. Record completion time, wrong turns, hesitation, false completion, errors, and confidence before calling the Companion pilot ready. One successful real Monday–Sunday pilot week is also required before the old tracker is changed to its read-only retirement notice.

## August 10 unified scheduler design review — Section 1 complete; implementation gap recorded

The controller-approved [Rooms unification plan](PLAN-ROOMS-UNIFICATION.md) now
has a separate fictional, local-only review route at
`/rooms-unification-preview`, a design contract config, a 15-case Revision 4
fidelity manifest, and a focused Playwright contract. The route evolves Open
Span with a sticky full-day timeline, generic public occupancy, abbreviated
shared data, priority override/waitlist and recovery states, and a coordinator
operations map.
The candidate decision uses existing Instrument Sans and Lucide only; no external
assets or production data are present. Final current evidence is: TypeScript,
targeted ESLint, and `git diff --check` PASS; isolated Next 16.2.11 Webpack
production build (31 pages) PASS; design contract PASS; Playwright 28/28
desktop+phone PASS including multi-surface Axe, keyboard, 320px, and resource-map
coverage; final screenshots inspected; and fresh Sol correction verification
APPROVED. Anthony explicitly approved the complete phone/desktop prototype on
August 10, 2026 and waived Opus review with “No opus needed.” The separate
Revision 4 approval package is frozen at
`tests/rooms-unification-design-fidelity/approved/` with 15 PNG references and a
SHA-256 manifest in reference commit
`8c775fbc97812f63d6ba6faefe287f606574cb56`. Post-commit integrity verification
passes all 15 manifest/reference hashes, and `design:review` report generation
passes. The deliberate legacy `/rooms-preview?...` comparison differs by
3.173%–17.229%;
that is the open Sections 2–7 implementation target, not a Section 1 failure.
Section 1 is COMPLETE; Sections 2–9 remain unstarted. This record is **not** a
production quality pass. Existing approved references and the live `/rooms`
behavior are unchanged.

## July 31 Study Rooms direction-stage evidence

This evidence covers the three clickable design candidates and Anthony's July 31 selection of **Open Span**. It does not claim that production Study Rooms is complete.

| Check | Result | Evidence / limitation |
| --- | --- | --- |
| Three genuinely different directions | Pass | Open Span, Quiet Ledger, and Service-Day Chapters use different hierarchy, density, layout, and interaction rhythm while remaining in the LV Zion family. |
| Complete member booking journey | Pass in Chromium | Each direction completes open start → exact end → purpose → confirm → success → My reservations. |
| Coordinator and important-state review | Pass | Manage plus empty, loading, error, and success views are directly selectable in every prototype. |
| Canonical phone viewport | Pass | All three directions were exercised at 390 × 844 with no horizontal overflow. |
| Canonical desktop viewport | Pass | All three directions were exercised at 1440 × 900 with no horizontal overflow. |
| Browser console | Pass | The six canonical direction/viewport checks produced no console errors. |
| Keyboard and touch foundations | Pass at prototype stage | Controls have visible focus treatment, semantic labels, and 44-pixel minimum interactive targets on phone. Full production accessibility testing remains required. |
| Static checks | Pass | ESLint, generated Next.js route types, TypeScript, and 186 Vitest tests passed with the direction routes present. |
| Visual review | Pass for owner selection | Full desktop and phone captures were inspected for every direction. This is not the later approved-reference fidelity gate. |
| Independent design-stage review | Pass after correction | A fresh reviewer found misleading day/resource content, hard-coded Room confirmation, missing Other-purpose validation, lost direction signatures, and inert visible actions. The prototypes now change their fictional schedules and service bands by day/resource, confirm the selected unit type, preserve Study Member and required Other detail, carry each signature through ending/details, and give every visible action a handler. |
| Open Span approval package | Pass | `npm run design:rooms:approve` passed the three-direction phone/desktop interaction contract and froze 10 privacy-safe references under `tests/rooms-design-fidelity/approved`. Anthony approved the rendered phone revision; the revision-3 manifest records each SHA-256 hash, the exact owner-approved phone capture, viewport, role, source, future real-component target, and zero masks. All 10 captures were visually inspected. |

## July 31 Study Rooms implementation evidence

The real Open Span component now powers `/rooms` and the privacy-safe
`/rooms-preview` references. The feature branch also contains the public
`/rooms/tv` lobby, server-only APIs, migration `026`, encrypted backup coverage,
and the idempotent Firebase importer. Production and Firebase remain unchanged.

| Check | Result | Evidence / limitation |
| --- | --- | --- |
| Approved-reference fidelity | Pass — approval revision 3 | The owner-approved full-day phone timeline is frozen as a durable fictional capture. All 10 real-component cases pass at 0.000–0.513% changed pixels. |
| Member and coordinator browser paths | Pass in Chromium | Desktop and Pixel journeys cover booking, exact ending, purpose, success, My reservations, the real owner-linked add form, private-note reading, End early, cancellation controls, and coordinator appointment controls. |
| Lobby privacy and reconnect | Pass in Chromium | Only Study Rooms appear; whiteboards, TVs, notes, account IDs, and management data are absent. Cached display and reconnect behavior pass, including clearing the prior day on a failed date switch. |
| Lobby display fit | Pass | Automated geometry checks pass at 1280 × 720 and 1920 × 1080 without document overflow. |
| Accessibility automation | Pass | The real preview has no Axe serious or critical violations on desktop or Pixel, with semantic controls and 44-pixel targets. |
| Policy and database integration | Pass | Tuesday/Saturday rules, half-hour/service blocks, exact `[start,end)` unit conflicts, simultaneous last-room allocation, ownership, four-per-day protection, cancellation, End early, audit immutability, passkey management, TV privacy, and imported-owner behavior are covered. |
| Independent implementation review | Pass after correction | Review corrected stale TV dates, failed-write idempotency, direct-add ownership, member-forged notes, false fallback availability, static Manage coverage, destructive confirmations, private-note visibility, shorter-ending recovery, and status/copy regressions. |

Still open before production: a real isolated authenticated API rehearsal,
production performance measurement, physical-device keyboard/assistive-technology
and 200%/320-pixel checks, the 5–8 person no-instructions study, fresh Firebase
and Supabase backups, a real restore, source/import count comparison, and the
single-system compatibility-page cutover.

### August 1 Study Rooms phone correction

Anthony's phone review found that the narrow layout exposed only two of five
loaded starts per room. Anthony then rejected a time-card correction because it
no longer read as a timeline. The current implementation restores the original
scheduler relationship: time runs vertically, units remain aligned in numbered
columns, each reservation is one connected block spanning its exact range, all
22 reservable Saturday half-hours are visible, and the morning, afternoon, and
evening services block the complete timeline width. At Anthony's final mobile
review, each service was compacted to one visible timeline row, the resource
tabs became short horizontal controls, and the availability heading was sized
to remain on one line. The desktop lane board remains unchanged.

Verification after the correction: ESLint passed; all 218 Vitest checks passed;
the Next.js production build passed; and all 8 Rooms Playwright checks passed on
desktop and 390 × 844 phone Chromium. The phone test now proves all 22
reservable full-day time rows, all three service blocks, a four-slot 10:00 AM–12:00 PM
reservation block, the final 10:30 PM opening, an open Study Room 4 action at
10:00 AM, exact 390 × 844 and 320-pixel reflow, no document overflow, the full
booking journey, and no serious or critical Axe finding. Anthony then approved
the rendered phone revision. The revision-3 fidelity package preserves the
exact fictional phone capture he approved and the final comparison passes all
10 cases at 0.000–0.513% changed pixels.

A fresh usability review found and corrected two phone-specific ambiguities:
30-minute reservations retain member, purpose, and exact range at readable
timeline type sizes, and the single start-time control now sits on the time axis
instead of making any open unit cell look like a member-selected assignment.
The numbered unit remains server-assigned after confirmation.

## August 13, 2026 — Worship Duty live-verification UI findings

Found during Anthony-only authenticated live verification of production commit
`de0b95d` (full evidence in `docs/PLAN-WORSHIP-DESIGN-FUNCTION.md` Section 9
and `docs/CLAUDE-WORSHIP-RELEASE-HANDOFF.md`). Anthony approved both as
documented noncritical on 2026-08-13; neither is an auth, privacy, or data-leak
issue, and both are scheduled for a follow-up fix rather than blocking release.

| Finding | Evidence | Workaround |
| --- | --- | --- |
| Manage readiness overlay's "Close readiness overview" button renders underneath the fixed LV Zion app navigation at both 460px and 1280px widths (button top ≈20px vs. nav bottom ≈57px); `elementFromPoint` at its center hits the "Rooms" nav link, so tapping Close navigates to Study Rooms instead of dismissing the overlay. Escape does not dismiss it either. | Measured live in the Claude-controlled Browser pane during verification. | Use "Open workspace" to proceed into the department workspace instead of Close. |
| Songs workspace "Your presider duties" lists every service since July with "Plan songs" links for Anthony's account, which has no presider duties — an all-services list under a personal label, likely an administrator-view mislabeling. | Measured live on Anthony's administrator account, which correctly has Songs authorization; the list content is what is mislabeled. | None needed for use — administrator authorization is correct and no other member's private data is exposed. |
