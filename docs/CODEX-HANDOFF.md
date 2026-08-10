# LV Zion shared app — retired Codex handoff

Status: **SUPERSEDED**

Do not use this file as an implementation briefing. Start with these current
sources, in order:

1. [Current Release Contract](CURRENT-CONTRACT.md) — the compact live truth.
2. [Implementation and Release Handoff](HANDOFF.md) — read fact −1 first.
3. [Simple Sign-in Plan](PLAN-SIMPLE-SIGNIN-STEPS.md) — the current ordered work
   and Build log.

Every account now uses one sign-in form: username or email, plus a password.
That includes administrators and coordinators. PIN sign-in, passkey sign-in,
passwordless magic links, and step-up prompts are retired from the UI and
routes. Their database tables remain only as unreachable legacy storage.

The original July 31 Codex handoff is preserved as a dated historical record at
[history/CODEX-HANDOFF-2026-07-31.md](history/CODEX-HANDOFF-2026-07-31.md). It
must not override any of the three current sources above.
