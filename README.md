# LV Preaching — Prime Time Sign-ups

A mobile-friendly web app for our Las Vegas church's preaching work.

**Live at: https://lv-preaching.vercel.app** (hosted on Vercel, data in Supabase; every push to `main` on GitHub deploys automatically.)

Features:

- **Locations directory** — every Smith's, Albertsons, Vons, Target, Walmart, Costco, and Sam's Club in the valley, plus malls and major shopping centers (~145 locations), organized into 9 regions and ~104 "clusters" of stores that sit in the same plaza or across the street from each other.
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

## Putting it online (one-time setup, ~15 minutes)

The app is ready to deploy to **Vercel** (hosting, free) + **Supabase** (database, free). Ask Claude to walk through this with you, or:

1. **Supabase** (supabase.com) → create a free account and a new project. In *Project Settings → Database*, copy the **Transaction pooler** connection string (port 6543). Replace `[YOUR-PASSWORD]` in it with your database password.
2. **Vercel** (vercel.com) → create a free account, import this folder as a project (via GitHub, or `npx vercel` from this directory).
3. In the Vercel project's *Settings → Environment Variables* add:
   - `DATABASE_URL` = the Supabase pooler connection string
   - `ADMIN_PASSCODE` = a passcode of your choosing (only share with coordinators)
4. Deploy. On the first visit the app creates its tables and loads all ~145 locations automatically.
5. Share the Vercel link (e.g. `https://lv-preaching.vercel.app`) with the members — it works straight from any phone browser, no app store needed.

## How the data works

- The master location list is in [src/data/locations-seed.json](src/data/locations-seed.json) — regions → clusters → locations. It only seeds an **empty** database; after that, use the Admin page to add/disable locations.
- Locally the app uses SQLite (`data/preaching.db`); in production it uses Postgres automatically when `DATABASE_URL` is set. Same code everywhere else.
- Members can only cancel their own sign-ups (each phone gets a hidden token). Admins can delete anything.
- Preaching days are Monday–Thursday; the sign-up form, board, and server all enforce this.

## Things worth checking with the members

The location list was compiled from each chain's public store directories (July 2026). A few cross-street labels are best-effort — if one looks off, it's a one-line fix in the seed file or an edit in the Admin page.
