# LV Preaching App — Setup Guide

There are two very different audiences for this guide:

- **Most people** just need to open the app on their phone. See **Part A** below.
- **Only Anthony** (or whoever maintains the app) needs to run it on a computer to make changes. See **Part B**.

---

## Part A: Using the live app (for everyone)

The app lives at this web address:

```
https://lv-preaching.vercel.app
```

You do not need to download anything from an app store. It works right in your phone's web browser. For the best experience, add it to your home screen so it opens like a regular app with one tap.

### On iPhone (Safari)

1. Open **https://lv-preaching.vercel.app** in the **Safari** app (this only works in Safari, not Chrome, on iPhone).
2. Tap the **Share** button — the square with an arrow pointing up, at the bottom of the screen.
3. Scroll down the menu that pops up and tap **"Add to Home Screen."**
4. You can rename it if you want (it will suggest "LV Preaching"). Tap **Add** in the top-right corner.
5. A new icon appears on your home screen. Tap it any time to open the app.

### On Android (Chrome)

1. Open **https://lv-preaching.vercel.app** in the **Chrome** app.
2. Tap the **three dots** (⋮) in the top-right corner.
3. Tap **"Add to Home screen"** (on some phones it says **"Install app"**).
4. Confirm the name and tap **Add**, then **Add to Home screen** again if asked.
5. A new icon appears on your home screen. Tap it any time to open the app.

That's it — no account, no password. Just open the app and sign up.

### Exploring the new phone design safely

Open **https://lv-preaching-partner-preview.vercel.app**. This is a separate sample-only website with fictional people, groups, availability, teams, and confirmations. It has no production database, contacts, passkeys, or secrets. Change **View as** to try Member, Unit Leader, Group Leader, Overseer, Assistant Overseer, and App Admin. Use **Reset sample organization** to erase only your browser's sample changes.

Do not invite real members or enter real phone numbers there. The official private pilot is at **https://lv-preaching.vercel.app/partner** and is reserved for administrator setup and invited pilot users. It is not yet a broad member launch.

---

## Part B: Running it on a Mac from scratch

This is only for the person maintaining the app (normally Anthony). It sets up a private copy on your own Mac so you can test changes before they go live.

### Step 1: Install Node.js

Node.js is the free program that lets your Mac run this app.

1. Open a web browser and go to **nodejs.org**.
2. Click the big green button that says **"Download Node.js (LTS)"** — LTS means the stable, recommended version.
3. Once it downloads, double-click the file (it will be in your Downloads folder, named something like `node-v20.x.x.pkg`).
4. Click **Continue** through the installer screens, agree to the license, and click **Install**. Enter your Mac password if asked.
5. When it finishes, click **Close**.

### Step 2: Open the Terminal app

The Terminal is a plain window where you type commands instead of clicking. Don't worry — you'll just be copying and pasting the lines below.

1. Press **Command (⌘) + Space** to open Spotlight search.
2. Type `Terminal` and press **Return**.
3. A black or white window will open. This is the Terminal.

### Step 3: Download (clone) the app's code

Copy each line below one at a time, paste it into the Terminal window, and press **Return** after each one.

```bash
cd ~/Desktop
git clone https://github.com/lovelaceaml-hub/preaching.git
cd preaching
```

This downloads a folder called `preaching` onto your Desktop with all the app's code inside it, and moves you into that folder.

*(If you get a message about installing "command line developer tools," click **Install**, wait for it to finish, then run the three lines above again.)*

### Step 4: Install the app's building blocks

Still in the Terminal, type:

```bash
npm install
```

Press **Return** and wait — this downloads everything the app needs to run. It can take a minute or two. You'll see a lot of text scroll by; that's normal.

### Step 5: Create your settings file

The app needs a passcode for the Dispatch and Admin pages. You set that here.

1. In the Terminal, type this (replace `your-passcode-here` with a real passcode of your choosing):

   ```bash
   echo "ADMIN_PASSCODE=your-passcode-here" > .env.local
   ```

2. Press **Return**. This creates a hidden settings file called `.env.local` inside the `preaching` folder with your passcode in it.
3. Only share this passcode with trusted coordinators and admins.
4. This is a **local-only** passcode for testing on your Mac. It's separate from the real coordinator passcode used on the live site (that one lives in Vercel's settings — see the Handoff doc). Changing one does not change the other.

### Step 6: Start the app

In the Terminal, type:

```bash
npm run dev
```

Press **Return**. After a few seconds you'll see a message that includes something like `http://localhost:3000`.

1. Open a web browser (Safari, Chrome, etc.).
2. Go to **http://localhost:3000**.
3. You should see the app running, exactly like the live version — but this copy only works on your Mac, and only while the Terminal window stays open.

To stop the app, click back into the Terminal window and press **Control + C**. To start it again later, open Terminal, type `cd ~/Desktop/preaching`, press Return, then `npm run dev` again.

### Notes

- The first time you run the app, it automatically fills its own database with the full list of ~290 Las Vegas preaching locations. You don't need to do anything for this.
- This local copy stores its data in a file on your Mac (`data/preaching.db`), completely separate from the live app online. Sign-ups made here won't show up on the real site, and vice versa — this is intentional, so you can test safely.
- This local copy is just for testing. To actually change the live site, changes need to be saved to GitHub — see `docs/HANDOFF.md` for how that works (in short: ask Claude, and it's automatic).
- The local sample design starts at `http://localhost:3000/partner-preview`. It is intentionally browser-only and does not use the local or production database.
- Validate the four ordered pilot migrations with `npm run migrate:partner:check`. Applying them with `npm run migrate:partner` requires an explicitly supplied pilot Postgres connection and must happen only after backup and rehearsal.
- `node scripts/prepare-preview-deploy.mjs` creates a new temporary isolated preview folder and prints its path. That artifact contains only the static preview route and its fictional data; never deploy the full production repository to the sample preview project.
