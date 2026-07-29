# UI Quality Report — Preaching Companion

Last updated: July 29, 2026

## Decision

- **Current live Prime Time UI:** hold for the remediated build; production was not changed by this work.
- **Remediated Prime Time UI:** suitable for protected preview and controlled release after backup verification.
- **Preaching Companion UI:** Anthony approved Companion Path. The protected fictional direction preview is live, and the implementation plus additive database foundation are ready for isolated journey testing. Production contact use still waits on physical-device, representative-user, restoration, and pilot-week gates.
- **Fictional preview:** sample-only and safe to explore.

## July 29 Companion Path evidence

The approved direction connects weekly preparation, assignment, report, follow-up, and Bible-study care without turning Today into a leader dashboard. Phone navigation is **Today, Schedule, Contacts, Places, Me**; organization tools remain separate. Private contact care uses action-led cards and the desktop right rail only for overdue follow-ups and upcoming studies.

### Permanent prototype, fidelity, hosting, and performance gate

- All three design directions now have clickable key moments. Companion Path has the complete primary journey plus empty, loading, error, and success states at `/companion-directions/companion-path`.
- `design:approve`, `design:verify`, and `design:review` are installed with deterministic fictional fixtures and the canonical 390 × 844 and 1440 × 900 viewports.
- The configured real targets include Today, assignment report, contacts, contact detail, follow-up, and important states. A mismatch above 1% blocks completion.
- `performance:verify` is installed for phone/desktop Core Web Vitals, transfer size, response time, cold-start evidence, and 50 simultaneous requests.
- [Hosting Decision](HOSTING-DECISION.md) preserves the existing protected Vercel + Supabase architecture because migration has no documented benefit. Production remains unchanged.
- **Completion status:** The gate is active and correctly blocking the current implementation. The approved references were committed before verification; all nine real-route comparisons exceeded the 1% limit. The local difference gallery is at `test-results/design-fidelity/local/report.html`.

| Screen | Viewport | Changed pixels | Gate result |
| --- | --- | ---: | --- |
| Today | 390 × 844 | 28.799% | Fail — correct implementation |
| Today | 1440 × 900 | 15.228% | Fail — correct implementation |
| Assignment report | 390 × 844 | 10.220% | Fail — correct implementation |
| Contacts empty | 390 × 844 | 14.076% | Fail — correct implementation |
| Contacts loading | 390 × 844 | 3.120% | Fail — correct implementation |
| Contacts error | 390 × 844 | 14.028% | Fail — correct implementation |
| Report success | 390 × 844 | 10.563% | Fail — correct implementation |
| Contact | 390 × 844 | 10.779% | Fail — correct implementation |
| Follow-up | 1440 × 900 | 3.562% | Fail — correct implementation |

The production-build performance run remains blocked by unrelated in-progress scheduling/profile work in the same branch: TypeScript currently fails in `src/app/partner/places/page.tsx`, and three existing integration tests fail around ministry group visibility and the expanded availability window. Those files were not changed or reset by the gate work. Production and contact-data rollout remain unchanged.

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

Fresh final branch evidence on July 29:

- ESLint and TypeScript: passed
- Vitest: 63 passed, including the ministry authorization/encryption/report suite and PostgreSQL completion-versus-write race
- Legacy migration inventory: 1
- Partner migration inventory and rehearsal: 18 migrations through `017`, including an exact `015` → `016` → `017` upgrade, RLS, direct-grant, append-only-trigger, and safe-function-search-path assertions
- Playwright: 81 passed across desktop and Pixel-size Chromium; 5 intentional duplicate-phone cases skipped
- Next.js production build: passed
- Production dependency audit: 0 known vulnerabilities
- Fresh independent review: all original P1/P2 findings corrected and re-reviewed; the remaining concurrency-evidence request was added and passed
- Protected branch preview: commit `8afab78` built successfully; `/companion-directions` returned `200` with fictional data, `noindex`, no-store caching, and expected security headers

These checks verify the branch; they do not grant permission to enable production contact data. The protected visual preview, pre-Companion snapshot, and additive schema are verified. Isolated authenticated journey, physical-device, representative-user, restoration-rehearsal, and pilot-week gates remain open.

## July 28 visual integration evidence

The supplied redesign was applied as a visual language for `/partner`, not as a replacement product model. The production Partner routes now use the warm/slate/terracotta system, Instrument Sans, 48-pixel repeated controls, a safe-area-aware floating phone navigation bar, explicit Yes/Maybe/No availability rows, typed feedback, a four-day publication review, and accessible management dialogs.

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

The branch’s browser suite covers both desktop Chromium and a Pixel-size viewport. It includes axe scanning, keyboard/focus behavior, long-name handling, slow and failed API recovery, role visibility, management/archive/delete feedback, bulk group/unit creation with duplicate-click protection, overlapping administrator/group/unit invitations, organized Places, signed-out support, PIN-first access, private-draft boundaries, publishing boundaries, optional passkey enrollment/sign-in with a virtual authenticator, and the remediated legacy API privacy boundary.

The production build, lint, TypeScript, unit/integration suite, dependency audit, migration checks, and preview isolation check must all pass in the same release verification run. See [HANDOFF.md](HANDOFF.md) for the authoritative release state.

## Human checks still required

Automated Chromium and simulated viewports cannot close these gates:

- VoiceOver/TalkBack reading order and announcements on real phones;
- PIN setup/sign-in/recovery and optional Face ID, fingerprint, and synced-passkey behavior on real devices;
- 200% browser zoom and 320-pixel reflow in the target users’ actual browsers;
- reduced-motion and high-text-size comfort on physical devices;
- coached-free first-use by representative members and leaders;
- real SMS consent, STOP, HELP, delivery, and failure behavior.

The required shared-app no-instructions study (5–8 representative first-time users) has not happened. Record completion time, wrong turns, hesitation, false completion, errors, and confidence before calling the Companion pilot ready. One successful real Monday–Thursday pilot week is also required before the old tracker is changed to its read-only retirement notice.
