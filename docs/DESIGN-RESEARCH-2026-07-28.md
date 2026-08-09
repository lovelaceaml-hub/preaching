# Preaching Partner — Agentic Design Research

> **Historical research — refreshed August 9, 2026:** This research predates the
> simple-sign-in release. Its passkey, private-pilot, and pre-cutover language is
> not current production behavior. Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md)
> for the live contract.

Date: July 28, 2026

## Executive conclusion

The supplied `Preaching app UI redesign.zip` is the right visual reference and the wrong product model.

The strongest result is a private Partner Scheduling app that feels **composed, operational, and reassuring**: warm near-white pages, dark slate text, restrained terracotta, quiet blue identity details, soft 18–20px cards, compact readiness chips, and one dominant action per screen. The real workflow remains invitation-scoped, passkey-protected, age-group-limited, leader-reviewed, revision-checked, and independently confirmed by both partners.

The prototype’s anonymous names, public named board, “Join” action, shared-passcode dispatch, “Live” claim, counter, casting lots, and nonfunctional Spanish control are not part of the Partner pilot. Copying them would conflict with the product brief and reopen a privacy failure already closed on this branch.

## Decision frame

- **Audience:** Male Young Adults members, unit/group leaders, overseers, assistant overseers, and app administrators.
- **First successful member moment:** The member sees one clear assignment and can confidently confirm the current stage.
- **First successful leader moment:** The leader sees what is unfinished, creates or reviews valid pairs, then deliberately reviews all four days before publication.
- **Device context:** Primarily phones during preparation and preaching; wider command-board layout for leader planning.
- **Non-negotiable constraints:** No cross/church imagery or emoji; no public member identity/location leak; no invented realtime state; no weakening passkeys, role scope, audit history, version checks, texting consent, or two-stage confirmation.
- **Release boundary:** Preview and branch work only. Production, migrations, invitations, Twilio, and root cutover remain outside this design task.

## Independent findings

### Primary standards lane

WCAG 2.2 Level AA remains the correct conformance target; WCAG 3 is still not a conformance standard. The interface must reflow to 320 CSS pixels, retain visible keyboard focus, expose status changes programmatically, avoid color-only meaning, preserve user input after errors, and provide accessible authentication paths. [W3C WCAG overview](https://www.w3.org/WAI/standards-guidelines/wcag/) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

The team adopted 48px for repeated/high-frequency controls as a conservative product target. This exceeds WCAG’s 24px AA minimum and aligns with current Apple and Android platform guidance, though CSS pixels, points, and density-independent pixels are not identical units. [W3C target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) · [Apple buttons](https://developer.apple.com/design/human-interface-guidelines/buttons) · [Android core quality](https://developer.android.com/develop/adaptive-apps/quality-guidelines/core-app-quality)

The approved four-or-five visible destinations are appropriate when each destination is labeled and authorized. People stays hidden for ordinary members unless it becomes a genuinely safe read-only destination. Navigation uses ordinary links in a labeled landmark, not ARIA menu behavior. [W3C landmarks](https://www.w3.org/WAI/ARIA/apg/patterns/landmarks/) · [Android navigation patterns](https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns)

Native dialogs are suitable for short review/reason tasks when they have an accessible name, move focus inside, close with Escape, keep background content inert, and restore focus to the opener. Multi-step pairing remains a full staged workflow. [W3C modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

### Practical integration lane

The prototype’s best transferable ideas are its warm canvas, compact stat tiles, exception-first hierarchy, location-centered cards, restrained border-first elevation, and phone-friendly rhythm.

The real Partner UI already had the correct product architecture, but six design defects materially reduced trust:

1. `needsPartner` was hardcoded to zero.
2. Confirmation states intentionally omitted by the server were converted to “Awaiting.”
3. Failed mutations were displayed as green successes.
4. “Review & publish” published immediately without a four-day review.
5. Suggestion rejection used a browser prompt instead of a labeled recorded-reason dialog.
6. Weekly availability used 32 compact select menus rather than an immediately readable yes/maybe/no rhythm.

These are interface defects, not permission to alter scheduling services, migrations, role scope, privacy, or texting behavior.

### Skeptical lane

The reviewer confirmed two P0 risks:

- The prototype’s public named board conflicts with the anonymous occupancy-only boundary in `src/app/api/signups/route.ts`.
- The prototype’s typed-name/self-join/shared-passcode workflow conflicts with the authoritative invitation, passkey, reviewed-suggestion, publish, location, and confirmation journeys.

The reviewer also measured the prototype colors and found that white on `#C9856B` and several muted text colors fail 4.5:1 for ordinary text. The design therefore keeps light terracotta for decorative/tinted surfaces and uses the darker `#9f4f39` / `#803e2d` pair for small text and primary controls. [W3C contrast requirements](https://www.w3.org/TR/WCAG22/)

## Disagreements and resolutions

| Question | Competing view | Resolution |
| --- | --- | --- |
| Should the zip be reproduced literally? | Its handoff requests high-fidelity behavior. | No. High fidelity applies to visual intent; the repository’s product brief, privacy boundary, and launch journeys are authoritative. |
| Should Counter and Casting Lots be added? | They are polished prototype screens. | No. They are explicit Partner-pilot exclusions and have no authoritative backend truth. |
| Should “Live” appear in the header? | It looks reassuring. | No. The current Partner snapshot loads once; no polling or realtime acceptance test supports the claim. |
| Should People always be the fifth tab? | Five tabs are platform-appropriate. | Only when authorized. Ordinary members currently receive four labeled destinations; forcing a privileged dead end would be worse. |
| Is 48px required by WCAG? | One lane recommended 48px universally. | No. WCAG AA’s normative minimum is 24px with exceptions. The project uses 48px as a stronger product target for repeated controls. |
| Should every hidden confirmation become “Awaiting”? | It simplifies card rendering. | No. Hidden is not awaiting. The badge is omitted unless the API supplies a real state. |

## Implemented design system

- **Identity:** Instrument Sans, locally served through Next.js font handling; blue `LV` mark; truthful **Private pilot** label.
- **Canvas:** warm `#f6f3ef` with `#fbfbfa` paper and `#fffdf9` cards.
- **Accent:** light terracotta `#c9856b` for visual character; accessible dark terracotta `#9f4f39` / `#803e2d` for text and actions.
- **Shape:** 16–22px cards and controls; pills only for status and compact selection.
- **Navigation:** labeled icon-and-text destinations; floating phone bar with safe-area clearance; desktop rail retained for planning density.
- **Availability:** explicit Yes / Maybe / No segments for every 30-minute block.
- **Feedback:** typed success, warning/info, and error messages with correct `status` or `alert` semantics.
- **Publication:** four-day final review with revision, draft count, unresolved items, and a separate explicit publish action.
- **Privacy:** missing confirmation data renders no badge; anonymous legacy data remains occupancy-only.

## Confidence and remaining gaps

- **High confidence:** the visual direction, privacy boundary, truthful state corrections, publication review, error treatment, and confirmation omission behavior.
- **High confidence:** keyboard/dialog semantics in Chromium based on native dialog behavior and automated checks.
- **Medium-high confidence:** 48px product target and floating phone navigation; physical iPhone/Android testing is still required.
- **Medium confidence:** no-instructions usability. The redesign is clearer, but representative members and leaders have not yet completed a coached-free test.
- **Unresolved:** VoiceOver/TalkBack, physical passkeys, 200% text in the target browsers, real SMS, and one live Monday–Thursday pilot remain launch gates.

## Recommended next action

Keep this branch as a protected preview. Complete the existing backup/restore, isolated database, real-device passkey, Twilio, representative-user, and pilot-week gates before any Partner invitation or production cutover.
