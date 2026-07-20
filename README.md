# LV Preaching — Prime Time Sign-ups

A mobile-friendly web app for our Las Vegas church's preaching work.

## Quick links

- **Current member website:** https://lv-preaching.vercel.app — the existing sign-up app remains available at the root
- **Private Partner Scheduling pilot:** https://lv-preaching.vercel.app/partner — official administrator and invitation access surface
- **Phone design preview:** https://lv-preaching-partner-preview.vercel.app — fictional sample data only; safe to explore and reset
- **Status:** The verified Partner Scheduling build is deployed and connected to the production database for private setup and pilot testing. No members have been invited and the broad public cutover has not happened.
- **Docs:**
  - [User Manual](docs/USER-MANUAL.md) — how to sign up for Prime Time preaching
  - [Setup Guide](docs/SETUP-GUIDE.md) — how to open or set up the app
  - [Creation Guide](docs/CREATION-GUIDE.md) — how the app was built, explained simply
  - [Partner Scheduling Plan](docs/PARTNER-SCHEDULING-PLAN.md) — age groups, groups, units, invitations, Saturday pairing, and weekday confirmations
    - [Product Brief](docs/PRODUCT-BRIEF.md) · [User Journeys](docs/USER-JOURNEYS.md) · [Design Direction](docs/DESIGN.md) · [Wireframes](docs/WIREFRAMES.md) · [UI Quality Gate](docs/UI-QUALITY-REPORT.md)
  - [Troubleshooting](docs/TROUBLESHOOTING.md) — answers to common problems and questions
  - [Handoff](docs/HANDOFF.md) — what the app is and where it lives
  - [All documents →](docs/)

**Live at: https://lv-preaching.vercel.app** (hosted on Vercel, data in Supabase; every push to `main` on GitHub deploys automatically.)

Features:

- **New Partner Scheduling (sample preview):** Today-first command board, Sabbath Weekly Preparation, dynamic age groups/groups/units, every role including assistant overseer, 30-minute availability, two-person/three-person/bridge suggestions, review actions, publication confirmation, daily schedule, people, and places. The preview is a separate static site with fictional browser-only data and no production APIs or secrets.

- **Locations directory** — every Smith's, Albertsons, Vons, Target, Walmart, Costco, and Sam's Club in the valley, plus malls and major shopping centers (290 locations, including the big Strip hotel malls like the Grand Canal Shoppes and the Forum Shops), organized into 9 regions and 134 "clusters" of stores that sit in the same plaza or across the street from each other.
- **Prime Time sign-ups** — Monday–Thursday, members pick a day, a location, and one or more 30-minute slots between 4–8 PM, then enter their name and group (Young Adult Male/Female, Adult Male/Female — Spanish-speaking members are part of the adult groups). Their name and group are remembered on their phone. No accounts or passwords.
- **Preaching Board** — coordinators see who is where and when for any date, color-coded by group, with a ⚠ "needs a partner" badge on slots that have only one person.
- **English/Español toggle** in the top-right corner.
- **Admin page** (`/admin`) — protected by a passcode; delete any sign-up, add new locations/plazas, or disable locations we stop using.

## Running it on this computer

```bash
npm run dev
```

Then open http://localhost:3000. Data is stored in `data/preaching.db` (created and filled automatically on first run).

The admin passcode lives in `.env.local` (`ADMIN_PASSCODE`), e.g. `ADMIN_PASSCODE=your-passcode-here`. Pick your own secret value — anyone who knows it can delete sign-ups and edit locations — and never commit the real one.

## How it's hosted (already live)

The app runs on **Vercel** (hosting, free Hobby plan) with its data in **Supabase** (database, free tier). Both are already set up — this section is here for reference, not as a setup step.

- The code lives on GitHub at `github.com/lovelaceaml-hub/preaching` (private repo). Every push to the `main` branch automatically deploys to the live site within about a minute — there is no manual "deploy" button to press.
- The live site reads two environment variables, set in the Vercel project's *Settings → Environment Variables* (values are not stored in this repo — only placeholders below):
  - `DATABASE_URL` = the Supabase database connection string
  - `ADMIN_PASSCODE` = the coordinator passcode (protects `/admin` and `/dispatch`)
- Locations were seeded into the live database once, the first time it started up; new locations are now added through the Admin page, not by redeploying.

## How the data works

- The master location list is in [src/data/locations-seed.json](src/data/locations-seed.json) — regions → clusters → locations. It only seeds an **empty** database; after that, use the Admin page to add/disable locations.
- Locally the app uses SQLite (`data/preaching.db`); in production it uses Postgres automatically when `DATABASE_URL` is set. Same code everywhere else.
- Members can only cancel their own sign-ups (each phone gets a hidden token). Admins can delete anything.
- Preaching days are Monday–Thursday; the sign-up form, board, and server all enforce this.

## Things worth checking with the members

The location list was compiled from each chain's public store directories (July 2026). A few cross-street labels are best-effort — if one looks off, it's a one-line fix in the seed file or an edit in the Admin page.
