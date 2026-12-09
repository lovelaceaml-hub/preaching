# LV Zion

Last reviewed: November 4, 2026

LV Zion is the church's private, installable web app. Members sign in with one
form (username or email, plus a password) and see the apps a coordinator has
given them:

- **Worship Duty**: the published service schedule, each member's own duties,
  and the presider's song planner.
- **Study Rooms**: room reservations. The day board is public and read-only;
  signed-in Rooms features need a Rooms grant.
- **Preaching Companion**: built but closed. The home page shows it as
  "Coming soon".

New accounts start with no apps until a coordinator adds them.

## Where it runs

- Live app: [https://lvzion.vercel.app](https://lvzion.vercel.app). Real
  congregation members use it, and there is no staging environment.
- Code: [github.com/lovelaceaml-hub/preaching](https://github.com/lovelaceaml-hub/preaching) (private).
- Current status: [docs/HANDOFF.md](docs/HANDOFF.md).
- Lobby wall display: [https://lvzion.vercel.app/rooms/tv](https://lvzion.vercel.app/rooms/tv)
- The older Study Rooms scheduler on Firebase is still live separately. The two
  calendars do not sync.

## Run it locally

Use Node.js 22, the version used in CI.

```bash
npm ci
npm run dev
```

Then open http://localhost:3000. Local settings go in an untracked
`.env.local`, as described in the [Setup Guide](docs/SETUP-GUIDE.md). Never
commit `.env.local`, connection strings, keys, passcodes, member exports or
database backups.

## Run the tests

```bash
npm run lint                            # ESLint
npm run typecheck                       # type check
npm run test:smoke                      # focused calendar and song-library checks
npx vitest run <file>                   # focused Vitest files for what you changed
```

The song-library agreement tests use a sibling `worship-duty-app` checkout
when available. Set `WORSHIP_DUTY_APP_ROOT` if that checkout is elsewhere.

Run the full `npm test` suite only when Anthony explicitly asks for it. In
GitHub Actions it runs only from the Actions tab with `full_suite_approved`
ticked.

Some Vitest files are integration tests that need a Postgres database, the
native SQLite module (run `npm rebuild better-sqlite3` after an install made with
`--ignore-scripts`). A few still expect Mac-style folders, which the GitHub
Actions workflow recreates; see `.github/workflows/tests.yml`.
Browser tests use Playwright (`npm run test:e2e` and the other `test:e2e:*`
scripts in `package.json`). The migration files can be checked offline with
`npm run migrate:partner:check` and `npm run migrate:partner:rehearse`, which
never touch a live database.

## How it's deployed

- Hosting is Vercel; live data is in Supabase (Postgres).
- Pushing to `main` deploys to production automatically. All planning and
  implementation work happens on other branches, and only the reviewed release
  step in the [active plan](docs/PLAN-LV-ZION-APP.md) merges into `main`.
- `vercel.json` sets the region and the daily scheduled jobs (reminders,
  backup, maintenance, Worship notifications, outbox).
- Database migrations live in `migrations/` and are applied to production only
  through the release procedure in the active plan, never by hand.

## Documents

Start with [AGENTS.md](AGENTS.md), the rules every contributor and agent reads
first. Then:

| Document | What it covers |
| --- | --- |
| [Current Contract](docs/CURRENT-CONTRACT.md) | What production does today, in short |
| [Handoff](docs/HANDOFF.md) | Verified state, open items, rollback |
| [Active plan](docs/PLAN-LV-ZION-APP.md) | Sections, gates and the Build log |
| [User Manual](docs/USER-MANUAL.md) | What members and leaders do |
| [Setup Guide](docs/SETUP-GUIDE.md) | Setup, secrets, migrations, deployment |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Common member and operator problems |
| [Operations Runbook](docs/OPERATIONS-RUNBOOK.md) | Worship data authority, Sheet rules, rollback |
| [Sheet Connect](docs/SHEET-CONNECT.md) | Connecting the Worship Google Sheet |
| [Creation Guide](docs/CREATION-GUIDE.md) | Architecture and design decisions |
| [Hosting Decision](docs/HOSTING-DECISION.md) | Why Vercel and Supabase |
| [Research review](docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md) | Planning ledger for Sections 4A to 10 |
| [Authentication History](docs/AUTHENTICATION-HISTORY.md) | Retired sign-in flows (PINs, passkeys) |
| [All documents](docs/) | Design records, audits, older plans and history |

Design, audit, research and older planning documents are dated records, not
live instructions. The detailed release history that used to live in this
README is in the Handoff, the active plan's Build log, and this file's Git
history.
