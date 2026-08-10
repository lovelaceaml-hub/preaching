# LV Zion Authentication History

Last reconciled: August 10, 2026

This page preserves why older LV Zion documents mention several authentication
systems without letting those systems become current instructions.

## Current contract

Since the evening of August 7, 2026, every account uses one form: username or
confirmed email, plus a password. This includes administrators and
coordinators. Open sign-up creates an account with no module grants. A verified
email is required for self-service password reset.

The live contract is [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md). The current
implementation briefing is [HANDOFF.md](HANDOFF.md), beginning with fact −1.

## Retired flows

Earlier builds used or proposed personal PINs, passkeys/WebAuthn, passwordless
email links, recent-authentication step-ups, and a temporary shared Worship
administrator PIN. Those UI flows and routes are retired. The shared Worship
credential and its bypass code were removed from production. Legacy credential
tables remain in the database only to preserve data and migration integrity;
the live UI and routes cannot reach them.

Historical documents may still describe these systems because they explain
design decisions, migrations, tests, or release evidence. They are not setup
instructions and must not be used to restore a retired authentication path.

## Reading order

1. [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) — current behavior.
2. [HANDOFF.md](HANDOFF.md) — measured release facts; fact −1 outranks its older
   historical body.
3. [PLAN-SIMPLE-SIGNIN-STEPS.md](PLAN-SIMPLE-SIGNIN-STEPS.md) — current ordered
   work and Build log.
4. Dated research, audit, design, and archived handoff files — provenance only.

The original July 31 Codex handoff is preserved at
[history/CODEX-HANDOFF-2026-07-31.md](history/CODEX-HANDOFF-2026-07-31.md). Its
authentication and rollout descriptions are historical.
