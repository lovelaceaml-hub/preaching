# LV Preaching App — Creation Guide

This explains how the app was built and how it works under the hood, in plain language. You don't need to be a programmer to follow along — think of this as a tour, not a manual.

## What it's built with

The app is built with **Next.js**, a popular free toolkit for building websites that work well on both phones and computers. It's the same kind of technology used by many modern apps — nothing custom or exotic. The visual styling (colors, spacing, rounded corners) uses a tool called **Tailwind CSS**, which is just a shorthand way of writing style rules directly in the page code.

The whole thing is one project, written in a language called **TypeScript** (a stricter version of JavaScript, the language most websites are built with).

## The pages

The redesigned Partner Scheduling product is being released in stages. Its phone-safe design preview lives in a completely separate Vercel project. The private production build is now deployed under `/partner` beside the original sign-up pages for administrator setup and pilot testing; the original pages remain primary until Anthony approves the final cutover.

Every page in the app is its own file, and each one is a screen you can visit:

| Page | Address | What it's for |
|---|---|---|
| Home | `/` | Quick "I'm available" sign-up, plus a peek at the board |
| Sign Up | `/signup` | The full, step-by-step sign-up wizard |
| Board | `/board` | Shows who's preaching where, for any day |
| Locations | `/locations` | Searchable directory of every store/plaza |
| My Sign-ups | `/me` | Your own sign-ups on this phone, with cancel |
| Dispatch | `/dispatch` | Coordinators assign the "anywhere" pool to stores |
| Admin | `/admin` | Manage sign-ups and the location list |

Behind these pages sit three small "API routes" — think of these as the app's kitchen, out of sight, where the actual reading and writing of data happens:

- `/api/signups` — creating, listing, and canceling sign-ups
- `/api/directory` — reading the list of regions, plazas, and stores
- `/api/admin` — the passcode-protected actions (deleting sign-ups, adding locations, changing traffic grades, assigning people)

The deployed `/api/partner/*` surface includes earlier prototype endpoints and remains private-pilot code, not a broad-launch release. The new foundation uses central derived capabilities, encrypted phone storage, WebAuthn/passkey policy, versioned availability and suggestion records, and checked-in ordered migrations. The remaining authoritative endpoint and security work must be completed before real member invitations or the final cutover.

## The isolated sample preview

The preview is deliberately smaller than the production repository. A preparation script copies only the preview page, its fictional sample data, and the minimum Next.js styling files into a clean temporary folder. The separate Vercel project has no environment variables and exposes no production API routes. Browser changes are stored only in local storage and can be reset from every screen.

## Scheduling engine foundation

The deterministic TypeScript optimizer divides availability into 30-minute blocks. It keeps suggestions inside the selected group by default; units are informational and do not influence priority. A leader may explicitly include other groups inside the same age group, while another age group is never considered. The optimizer can form a three-person team to cover an otherwise unmatched member and can create a linked two-block bridge handoff only when normal coverage is not as good. Locked assignments remain untouched, repeated inputs produce the same result, and every run has a material input hash and algorithm version for later audit.

The phone schedule uses one shared day-accordion component in Review Week and Schedule. Each day summarizes team count, unique people count, and the total covered span. Expanding a day reveals a chronological list, which stays readable when multiple teams overlap and avoids squeezing a desktop calendar grid onto a phone. Native buttons, `aria-expanded`, labelled regions, visible focus, and text status labels make the same interaction work by touch, keyboard, and screen reader.

## Identity and database foundation

Four ordered Postgres migrations define roster placements separately from scoped and global appointments, including multiple assistant overseers supervised by an active overseer. Phone numbers use a keyed lookup hash plus authenticated encryption; only an app admin capability may reveal them. Sessions, invitations, recovery, passkeys, weekly availability, suggestion runs, assignment revisions, and audit history have explicit tables and expiry/version rules. The migration runner validates ordering and checksums before any database is changed.

## The two databases

A database is just a place the app stores its information permanently, so it's still there after you close the browser. This app uses two different databases depending on where it's running, and it switches between them automatically — nobody has to choose:

- **On your Mac (local testing):** it uses **SQLite**, which is just a single file (`data/preaching.db`) sitting in the project folder. Nothing to install or configure — the app creates the file itself the first time it runs.
- **Live on the internet:** it uses **Supabase**, which is a hosted version of a database system called **Postgres**. This is necessary because the live version of the app runs on shared, temporary computers (via a hosting service called Vercel) that don't keep local files around between visits — so the data has to live somewhere permanent and separate. The app switches to this automatically whenever it detects a setting called `DATABASE_URL` in its environment; otherwise it falls back to the local file.

The code that talks to "the database" is written once and shared — the app doesn't know or care which of the two it's actually talking to at any given moment.

## How the live setup fits together

Three free services work together to keep the app online, each doing one job:

1. **GitHub** — this is where the app's code is backed up and stored (`github.com/lovelaceaml-hub/preaching`, a private repository). Think of it as the master copy.
2. **Vercel** — this is the hosting service that actually runs the website at `https://lv-preaching.vercel.app`. It watches the GitHub repository, and every time new code is pushed to the `main` branch, Vercel automatically builds it and puts the new version live — usually within about a minute. Nobody has to click "deploy."
3. **Supabase** — this is where the real data lives: every sign-up, every location, every traffic grade. It's a separate service from Vercel on purpose, so the sign-up data survives even when the website code is updated or redeployed.

So the flow for any change is always: **edit the code → push to GitHub → Vercel rebuilds and republishes automatically → Supabase keeps holding the data the whole time, untouched.**

## How the location list was seeded

The starting list of Las Vegas preaching locations — grocery stores, big-box stores, malls, shopping centers, and so on — lives in a file called `src/data/locations-seed.json`. It's organized as:

**Region → Cluster → Location**

- A **region** is a broad area of the valley, like "Summerlin & The Lakes" or "Henderson & Green Valley" (there are 9 regions).
- A **cluster** is a specific plaza or intersection where several stores sit close together (there are about 134 clusters).
- A **location** is one specific store inside that cluster (there are about 290 locations in total).

This file only fills the database the very first time it's empty — for example, the first time the live app starts up. After that, any changes (adding a new store, disabling one that closed, adjusting a traffic grade) happen through the Admin page and are saved straight to the database, not to this file. So the seed file is really just the starting point, not something that needs to be kept in sync afterward.

## How sign-ups are stored

Each sign-up is one row of information: the date, the 30-minute time slot, which location (or nothing, if the person chose "anywhere"), the person's name, their group, and a hidden device code (explained below).

A safety rule is built directly into the database: **the same name can't be signed up twice for the same date and time slot.** If someone accidentally taps "sign up" twice, the second attempt is quietly ignored instead of creating a duplicate — no error, no double-booking.

## No accounts — how the app remembers you

There are no logins or passwords for regular members. Instead, the first time you use the app on a phone, it generates a random, invisible code and stores it in that phone's browser (this is called a "device token"). Every sign-up you make is tagged with that code behind the scenes.

- The **My Sign-ups** page asks the database "show me everything tagged with my device's code" — which is why it only shows sign-ups made on that same phone.
- **Canceling** works the same way: you can only cancel a sign-up if your phone's code matches the one attached to it.
- If someone needs to cancel a sign-up made on a different phone (lost phone, signed up on a friend's phone, etc.), a coordinator has to do it from the Admin page instead, since admins can delete any sign-up regardless of device.

This keeps things simple for members (nothing to remember, nothing to log into) while still preventing random people from canceling each other's sign-ups.

## How the coordinator passcode works

The Dispatch and Admin pages are protected by a single shared passcode, not individual logins. The real passcode is kept in a private setting called `ADMIN_PASSCODE` — it's never stored in the app's code itself, only in a settings file that isn't shared publicly (locally it's `.env.local`; on the live site it's set in Vercel's project settings, under Environment Variables).

When a coordinator types the passcode into Dispatch or Admin, the app sends it to the server and checks it against `ADMIN_PASSCODE`. If it matches, the browser remembers it for that visit (until the tab is closed) so the coordinator doesn't have to retype it on every action. If it doesn't match, access is refused.

Because it's one shared passcode rather than individual accounts, treat it like a spare key: share it only with people who need to dispatch or manage the directory, and change it (in the settings file) if it's ever shared too widely.

## Traffic grades and the dispatch workflow

Every location has a "traffic grade" from 1 (Light) to 4 (Very busy), representing how many teams of preachers it typically needs. Coordinators set this on the Admin page, either when adding a new location or by adjusting an existing one as they learn how busy it actually is.

On the Dispatch page, this grade drives the whole workflow: people who sign up "anywhere" land in a shared pool instead of a specific store, and coordinators work through that pool, sending people to locations — prioritizing the busiest, least-covered ones first. The app also flags any "Very busy" location that still has nobody assigned, so nothing important gets missed.
