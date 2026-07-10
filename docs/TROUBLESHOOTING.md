# LV Preaching App — Troubleshooting

For the live app, go to **https://lv-preaching.vercel.app**.

Quick answers to the most common questions. If your problem isn't listed here, see **"How to get help"** at the bottom.

---

## "It says preaching is Monday–Thursday only"

This isn't a mistake — it's how the app is designed. Prime Time preaching happens **Monday through Thursday, 4 PM to 8 PM only**. The app won't let you (or anyone) pick a Friday, Saturday, or Sunday date, because the church doesn't schedule Prime Time on those days. If you need a day that isn't showing up, it's simply not an available preaching day.

---

## "I can't cancel a sign-up"

The most common reason: **you're on a different phone or browser than the one you used to sign up.**

The app doesn't use accounts or passwords — instead, each phone gets its own hidden code, and it only shows and lets you cancel sign-ups made on that same phone. So if you signed up on your spouse's phone, a shared computer, or you got a new phone since signing up, the **My Sign-ups** page on your current phone won't show it.

**What to do:** Ask a coordinator to remove it for you from the Admin page — they can delete any sign-up regardless of which phone made it.

---

## "Wrong passcode"

The Dispatch and Admin pages are protected by a shared coordinator passcode. If you get a "Wrong passcode" message:

- Double-check for typos — the passcode is case-sensitive and often includes numbers or dashes.
- Make sure you're not adding an extra space before or after it.
- If you still can't get in, ask your coordinator for the correct current passcode (never posted here for security).

---

## "The page looks stale" (out-of-date information)

The Board and Dispatch pages refresh themselves automatically every 30 seconds, but sometimes a page can look stuck, especially if your phone was asleep or lost signal for a bit.

**What to do:** Pull down to refresh (on most phone browsers), or simply close and reopen the page. That always pulls the latest information.

---

## "My name is already signed up for that slot"

This isn't really an error — it's a built-in safety net. The app won't let the same name get signed up twice for the same day and time slot. If you accidentally tap "sign up" twice for the same slot, nothing bad happens: the second tap is simply ignored, and you're not double-booked or shown an error.

If you meant to sign up for a **different** time slot or location and it's not showing up as expected, check the **My Sign-ups** page to see exactly what you're currently signed up for, and cancel anything that's wrong before signing up again.

---

## "The live site shows an error about DATABASE_URL"

This means the live site can't find its database connection setting. It almost always means the `DATABASE_URL` environment variable was accidentally removed or changed in Vercel's project settings.

**What to do:** Ask Claude to check the `DATABASE_URL` environment variable in Vercel (Settings → Environment Variables for the `lv-preaching` project) and re-add it if it's missing. The real value isn't written down anywhere except Vercel's settings and the `.env.local` file on Anthony's Mac, so this has to be fixed there — it can't be fixed by editing code.

---

## The three dashboards

If something needs checking or fixing behind the scenes, it happens in one of three places:

- **vercel.com** — where the website itself lives and runs. Check here if the site is down, slow, or showing a build error.
- **supabase.com** — where all the sign-up and location data is stored. Check here if data looks wrong or missing.
- **github.com** — where the app's code is backed up. Every change ever made is saved here, so nothing is ever truly lost.

You don't need to log into any of these yourself — just ask Claude, and it can look into all three.

---

## Coordinator issues

**"I can't see the Dispatch or Admin page at all"**
Make sure you're going to the right address: `/dispatch` or `/admin` (there are small links at the bottom of the Home page). You'll be asked for the coordinator passcode — see "Wrong passcode" above.

**"There's a red warning about uncovered busy spots"**
That's expected behavior, not a bug — it means a "Very busy" (🔴) location has no one assigned yet for the slot you're viewing. Use the Dispatch page's **Available — awaiting assignment** pool to send someone there.

**"I assigned someone to the wrong store"**
On the Dispatch page, find that person under their (wrong) location and tap the **↔** button to reassign them, or **Unassign** to send them back to the pool and reassign from there.

**"I need to remove someone's sign-up entirely"**
Use the Admin page's Sign-ups list — pick the date, find the sign-up, and tap **Delete**.

---

## How to get help

If something still isn't working, or you're not sure what happened, reach out to **Anthony** — he maintains the app and can look into it or make a fix. It's always fine to ask; nothing here is something you're expected to troubleshoot alone.
