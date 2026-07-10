# LV Preaching App — Handoff Document

This is a plain-language summary for Anthony (or anyone else who ends up responsible for this app). It covers what the app is, where the pieces live, and what to do if something goes wrong. You don't need to know anything technical to follow it.

---

## What this is and where it lives

The app is live at:

```
https://lv-preaching.vercel.app
```

Anyone can open that address on their phone or computer, right now, to sign up for Prime Time preaching.

Behind the scenes, three free online accounts work together to keep it running. You don't need to log into any of them yourself day-to-day — this is just so you know what exists:

1. **GitHub** (account: `lovelaceaml-hub`) — this stores the app's code, like a backup safe. Every change ever made is saved here permanently.
2. **Vercel** (team: `lvzion`, project: `lv-preaching`) — this actually runs the website. It's on the free "Hobby" plan, so it costs nothing.
3. **Supabase** (project: `lv-preaching`) — this stores all the real data: every sign-up, every location, every traffic grade. Also free.

All three cost **$0 per month**.

---

## How updates work

If you ever want something changed — a wording tweak, a new feature, a bug fixed — here's what happens:

1. You ask Claude to make the change.
2. Claude edits the code and saves it to GitHub.
3. The live site at lv-preaching.vercel.app updates itself automatically, usually within about a minute.

That's it. There's no button to press, no file to upload, nothing to manually "publish." It just happens.

---

## The coordinator passcode

The `/admin` and `/dispatch` pages (used by coordinators to manage sign-ups and assign people to stores) are locked behind a shared passcode.

- The real passcode is **not written down in any document** — it only exists in two places: Vercel's project settings, and a file called `.env.local` on Anthony's Mac.
- It was changed (rotated) when the app went live, so any older passcode that may have been written down before no longer works anywhere.
- **To change it:** ask Claude to update it, or do it yourself — go to Vercel → the `lv-preaching` project → Settings → Environment Variables, edit `ADMIN_PASSCODE`, then trigger a redeploy (Claude can do this in seconds).
- Only share the passcode with people who need to dispatch preachers or manage the location list.

---

## Your data

- Every sign-up lives in Supabase, completely separate from the website code. Updating or redeploying the app never touches or erases this data.
- The list of preaching locations (stores, plazas, regions) can be edited any time from the `/admin` page — no need to touch any code or ask Claude, unless you want to.
- If you ever want a copy of all the sign-up or location data (for a spreadsheet, a report, whatever), just ask Claude for an export.

---

## If something breaks

1. Check `docs/TROUBLESHOOTING.md` first — it covers the most common issues (wrong passcode, can't cancel a sign-up, stale-looking pages, and more).
2. If it's something deeper, here are the three places to look (or have Claude look):
   - **vercel.com** — is the website itself down or showing a build error?
   - **supabase.com** — is the data missing or wrong?
   - **github.com** — is the code backed up and intact? (It always should be.)
3. Worst case, just ask Claude to investigate. Because everything is backed up on GitHub, nothing is ever truly lost — even a bad change can always be undone.

---

## Ideas for later

Nothing here is urgent — just things worth considering down the road:

- **A custom domain**, like `lvpreaching.org` or `lvpreaching.com`, instead of the `lv-preaching.vercel.app` address. Costs roughly **$10–15 per year** for the domain name itself; Vercel connects it for free. Ask Claude to check availability and set it up whenever you're ready.
- As the church grows, keep an eye on whether Supabase's free tier is still enough — it's generous, but if data volume grows a lot, ask Claude to check.
