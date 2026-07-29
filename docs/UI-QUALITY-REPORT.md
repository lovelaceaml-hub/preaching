# UI Quality Report — Preaching App

Last updated: July 28, 2026

## Decision

- **Current live Prime Time UI:** hold for the remediated build; production was not changed by this work.
- **Remediated Prime Time UI:** suitable for protected preview and controlled release after backup verification.
- **Partner Scheduling UI:** the July 28 visual integration is suitable for a protected internal preview, but not a real-member pilot until physical-device, representative-user, SMS, restoration, and pilot-week gates pass.
- **Fictional preview:** sample-only and safe to explore.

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

The required shared-app no-instructions study (5–8 representative first-time users) has not happened. Record completion time, wrong turns, hesitation, false completion, errors, and confidence before calling the Partner pilot ready.
