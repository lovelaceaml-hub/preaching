<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Start here

**This app is LIVE.** Real congregation members use https://lvzion.vercel.app.
There is no staging environment. Pushing to `main` auto-deploys to production;
follow the current step's publication workflow.

Read these two, in this order, before any work:

1. `docs/HANDOFF.md` — the briefing. **Read fact −1 at the very top first.**
   Sign-in changed completely on 2026-08-07: one form, username or email plus a
   password, administrators included. Passkeys, PINs, magic-link sign-in and
   every step-up were removed. Much of that file below fact −1 is history.
2. `docs/PLAN-LV-ZION-APP.md` is the active plan and Build log. It is a
   Sol-controlled Luna Steps plan on `codex/lv-zion-app`. Implementation is
   complete through Section 2. Section 2 closed under Anthony's explicit owner
   waiver after five unsuccessful Claude review results. Section 3 is next in a
   fresh chat. No independent Section 2 approval is claimed.
   `docs/PLAN-2026-ENTRY-REPAIR.md` is the completed August repair record.

`docs/CODEX-HANDOFF.md` is **superseded** — it still describes PIN and passkey
sign-in. Do not work from it.

The Postgres pool is `max: 1`: never put concurrent database reads in a
`Promise.all` on the server. As of August 14, 2026 every query is serialized
through an in-process lock and carries a hard deadline, so breaking that rule
now fails fast instead of hanging for 300 seconds — the rule still stands,
because each read then burns its own deadline waiting in line. See
`src/lib/db/connection.ts`.
