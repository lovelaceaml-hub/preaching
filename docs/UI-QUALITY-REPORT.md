# UI Quality Report — Preaching App

Last updated: July 27, 2026

## Decision

- **Current live Prime Time UI:** hold for the remediated build; production was not changed by this work.
- **Remediated Prime Time UI:** suitable for protected preview and controlled release after backup verification.
- **Partner Scheduling UI:** suitable for an internal leader/admin preview, but not a real-member pilot until physical-device, SMS, restoration, and pilot-week gates pass.
- **Fictional preview:** sample-only and safe to explore.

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

The branch’s browser suite covers both desktop Chromium and a Pixel-size viewport. It includes axe scanning, keyboard/focus behavior, long-name handling, slow and failed API recovery, role visibility, private-draft boundaries, publishing boundaries, passkey enrollment/sign-in with a virtual authenticator, and the remediated legacy API privacy boundary.

The production build, lint, TypeScript, unit/integration suite, dependency audit, migration checks, and preview isolation check must all pass in the same release verification run. See [HANDOFF.md](HANDOFF.md) for the authoritative release state.

## Human checks still required

Automated Chromium and simulated viewports cannot close these gates:

- VoiceOver/TalkBack reading order and announcements on real phones;
- Face ID, fingerprint, synced-passkey, and recovery behavior on real devices;
- 200% browser zoom and 320-pixel reflow in the target users’ actual browsers;
- reduced-motion and high-text-size comfort on physical devices;
- coached-free first-use by representative members and leaders;
- real SMS consent, STOP, HELP, delivery, and failure behavior.

Record those results before calling the Partner pilot ready.
