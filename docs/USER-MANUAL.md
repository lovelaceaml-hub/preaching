# LV Preaching App — User Manual

**The current sign-up app is live at: https://lv-preaching.vercel.app** — open it on your phone and add it to your home screen (see the Setup Guide).

**The new Partner Scheduling phone preview is at: https://lv-preaching-partner-preview.vercel.app**. Everything in that preview is fictional. It cannot contact members, alter the real schedule, or access the production database. Use **View as** to try each role and **Reset sample organization** whenever you want a fresh start.

This app helps our Las Vegas church organize "Prime Time" preaching — going out to stores and shopping centers to preach.

**Prime Time is Monday through Thursday, 4 PM to 8 PM, in 30-minute time slots.** The app will not let you sign up for Friday, Saturday, or Sunday — that's on purpose, not a bug.

> **Release status:** The design preview is public and safe to explore. The private production build is now deployed at the stable official `/partner` address for administrator setup and invited pilot testing. No members have been invited yet. Do not enter real names or phone numbers in the sample preview.

## New Partner Scheduling workflow

### App admin

1. Open `/partner/access` and enter the administrator name and passcode.
2. Open **People → Structure** to add any number of age groups, groups, and optional units.
3. Appoint or replace a group leader from the group's card, or create a scoped group-leader invitation.
4. Create invitations for unit leaders and members. The app shows a secure one-use link once; copy and send it to that person.

### Group and unit leaders

- A group leader manages people and units in the assigned group, while seeing and scheduling all groups inside the same age group.
- A unit leader invites members into the assigned unit and can record availability and prepare private team drafts throughout the age group. Unit leaders cannot publish.
- Invitations already contain the age group, group, unit, and role. The recipient never chooses a different placement.

### Weekly Preparation on the Sabbath

1. Everyone enters Monday–Thursday availability in exact 30-minute blocks from 4–8 PM. A blank response remains **Not answered**; it is never treated as unavailable.
2. Weekly Preparation moves through **Availability**, **Coverage**, **Team suggestions**, and **Review week**.
3. An authorized leader generates private suggestions for the selected group. Units are shown for context but do not affect priority. **Include other groups** must be switched on to consider another group in the same age group; another age group is never included.
4. Leaders review two-person teams, three-person exception teams, and linked bridge handoffs. They can apply, change, reject, lock, or regenerate suggestions; generation never publishes automatically.
5. Group leaders publish their age group. Overseers and assistant overseers may publish globally. Unit leaders can prepare drafts but cannot publish. App admins manage the organization and identities but need a separate scheduling appointment to schedule.

### During the week

- **Today** shows the member's next assignment, partner, time, location, and simple confirmation state.
- Tap **Still available — we're going** or **Plans changed**. The assigned partner sees only the simple response state, not private notes.
- **Schedule** shows Monday through Thursday as four day summaries. Each summary gives the number of teams, the number of unique people preaching, and the day's covered time span. Open a day to see every team chronologically with its exact time, people, group, place, and simple confirmation state.
- A bridge handoff shows both adjacent time blocks and the bridge member's full continuous commitment. Members see only published teams; authorized leaders may also see private drafts while preparing the week.

There are four groups:
- Young Adult Male
- Young Adult Female
- Adult Male
- Adult Female

Spanish-speaking members sign up under the Adult Male or Adult Female group — there is no separate Spanish group.

You do **not** need to create an account or remember a password. You just type your name and pick your group each time. Your phone remembers you after that.

---

## Getting around the app

At the bottom of the screen you'll see a few buttons to move between pages:

- **Home** — the quick sign-up page
- **Sign Up** — the full, step-by-step sign-up
- **Board** — see who is preaching where, for any day
- **Locations** — the full directory of stores and shopping centers
- **My Sign-ups** — your own sign-ups, with a Cancel button

There's a language toggle (English / Español) near the top of the screen. Tap it any time to switch languages.

---

## Signing up — the quick way (Home page)

This is the fastest way to sign up if you don't care which specific store you go to. A coordinator will place you somewhere that needs help.

1. Open the app. You'll land on the Home page, titled **"When can you preach?"**
2. Pick a day using the row of day buttons near the top (only Monday–Thursday will show).
3. Tap every 30-minute time block you're free between 4 PM and 8 PM. Tap a block again to un-select it. You can pick as many blocks as you want.
4. Type your name in the box below.
5. Tap your group (Young Adult Male, Young Adult Female, Adult Male, or Adult Female).
6. Tap **"I'm available!"**

That's it. You're now in the **availability pool** for that day. A coordinator will assign you to a specific store — check the **My Sign-ups** page later to see where you were sent.

If you already know exactly which store you want to go to, tap **"Want a specific store? Full sign-up"** at the bottom of the card instead, and follow the steps below.

---

## Signing up — the full way (Sign Up page)

Use this if you want to pick a specific store or shopping center yourself, instead of letting a coordinator assign you.

1. Tap **Sign Up** at the bottom of the screen.
2. **Pick a day.** Only Monday–Thursday dates are shown.
3. **Pick a place.** You have two choices:
   - Tap **"Anywhere — send me where I'm needed"** if you don't want to pick a store (this puts you in the same availability pool as the quick sign-up).
   - Or tap a region (like "Summerlin & The Lakes" or "Henderson & Green Valley"), then tap a specific store or shopping plaza from the list. Each location shows a colored traffic badge (see "Traffic badges" below) and, if anyone else is already signed up there, a green checkmark with a number.
4. **Pick your time.** Tap one or more 30-minute slots between 4 PM and 8 PM. If someone is already signed up for a slot, you'll see their name and group chip — and a ⚠ "needs a partner" note if there's only one person so far, since it's safer to preach in pairs.
5. Tap **Next**.
6. **Type your name** and **tap your group.**
7. Tap **Confirm Sign-up.**

You'll see a confirmation screen. From there you can view the Board or sign up for another slot.

---

## Reading the Board

The Board (tap **Board** at the bottom) shows who is preaching where, for any day.

- Use the **←** and **→** arrows, or the date box, to change the day.
- Colored buttons at the top show a total count for each group — tap one to show only that group.
- Use the region dropdown to narrow the list to one part of the valley.
- Check **"Show locations with no sign-ups"** if you want to see every location, not just the ones with people signed up.
- If anyone signed up "anywhere" and hasn't been assigned a store yet, you'll see an orange **"Available — awaiting assignment"** section near the top, sorted by time slot.
- Each store shows a grid of time slots. A slot with one person has an orange ⚠ "needs a partner" note. A slot with two or more people is shown in green.
- The Board refreshes itself automatically every 30 seconds, but you can also just leave the page and come back.

---

## My Sign-ups (and how to cancel)

Tap **My Sign-ups** at the bottom to see everything you've signed up for on this phone.

- Sign-ups are grouped by date.
- Each one shows the time slot and the location — or **"Awaiting assignment"** if you signed up "anywhere" and a coordinator hasn't placed you yet.
- To cancel, tap the red **Cancel** button next to that sign-up, then confirm.

**Important:** the app remembers you by a hidden code stored on your phone, not by an account. This means:
- You can only see and cancel sign-ups made **on the same phone/browser** you're using right now.
- If you signed up on a different phone, or someone else's phone, you won't see it here — ask a coordinator to remove it for you instead (see the Admin section below).

---

## Browsing the Locations directory

Tap **Locations** to see every store and shopping center in the directory — about 290 locations across 9 regions of the Las Vegas valley.

- Type in the search box to find a store by name, chain, or street.
- Tap a region name to expand or collapse it.
- Each location shows a traffic badge and its address. Tap **"Map"** next to any location to open it in Google Maps for directions.

---

## Traffic badges — what they mean

Every location has a colored badge showing how busy it typically is with foot traffic. This tells you (and coordinators) roughly how many teams a location needs:

| Badge | Meaning | Teams needed |
|---|---|---|
| 🟢 Light | Quiet location | 1 team |
| 🟡 Moderate | Normal traffic | 1 team |
| 🟠 Busy | Gets a lot of foot traffic | 2 teams |
| 🔴 Very busy | Our busiest locations | 2–3 teams |

Coordinators set and adjust these grades on the Admin page as they learn more about each location.

---

## For Coordinators: Dispatch page

The Dispatch page (`/dispatch`) is where coordinators assign the people in the "available anywhere" pool to specific stores. It's protected by the coordinator passcode (ask your coordinator).

1. Go to `/dispatch` (there's also a small link at the bottom of the Home page).
2. Enter the coordinator passcode and tap **Enter**.
3. Pick a day using the date chips at the top.
4. Pick a time slot using the four slot tabs. Each tab shows how many people signed up for that slot, and how many are still unassigned (shown with a ⏳).
5. If any "Very busy" (🔴) location has nobody assigned yet, you'll see a red warning banner at the top telling you how many busy spots still need a team.
6. In the **"Available — awaiting assignment"** section, find a person and tap **Assign →**.
7. A list of locations pops up, sorted with the busiest, least-covered locations first. Search by name if you want. Tap a location to send that person there.
8. Once assigned, that person appears under their location further down the page. You can tap the **↔** button to move them to a different location, or **Unassign** to put them back in the pool.

The Dispatch page refreshes automatically every 30 seconds.

---

## For Coordinators/Admins: Admin page

The Admin page (`/admin`) is for managing sign-ups and the location directory. It's protected by the same coordinator passcode.

1. Go to `/admin`.
2. Enter the coordinator passcode and tap **Enter**.

From here you can:

- **Manage sign-ups.** Pick a date at the top of the Sign-ups section to see everyone signed up that day. Tap **Delete** next to any sign-up to remove it — this is how you cancel a sign-up made on someone else's phone.
- **Add a location.** Fill in the form under "Add a location": choose an existing plaza/cluster from the dropdown, or leave it blank and fill in a region, a new cluster name, and cross streets to create a new one. Then enter the store name, type (grocery, big-box, mall, etc.), chain, full address, and starting traffic grade. Tap **Add location**.
- **Enable, disable, or re-grade locations.** Under "All locations," tap a region/plaza to expand it, then use the traffic dropdown to change a location's grade, or tap **on/off** to hide a location members shouldn't see anymore (for example, if a store closed). Turning a location off doesn't delete its history — it just hides it from the sign-up pages.
