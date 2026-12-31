# Put Munora Online 24/7 for Free (\$0, No Credit Card)

Munora works in **two modes** with the exact same files:
- **On your laptop (default):** Leave `TURSO_DATABASE_URL` empty. Everything saves in `data/munora.sqlite` on your computer.
- **Online 24/7 for free (Render + Turso):** Your chairs and OC can open Munora from any phone or laptop even when your laptop is shut, and **your data never gets wiped**.

---

## Step 1: Create Your Free Database on Turso (2 minutes)

1. Go to https://turso.tech and sign up with GitHub (free, no credit card).
2. Click **Create Database**, name it `munora`, pick the closest region (for example Singapore or Mumbai).
3. Click on your `munora` database and copy:
   - **Database URL** (starts with `libsql://...`)
   - Click **Create Token** and copy the **Auth Token**

Save those two values somewhere safe for Step 3.

---

## Step 2: Upload the `munora` Folder to GitHub (2 minutes)

1. Go to https://github.com and create a **new repository** named `munora` (Private is totally fine!).
2. Upload the contents of this `munora` folder to that repo (do **not** upload `node_modules`).
   - Easiest way without coding: drag and drop the files on GitHub using "uploading an existing file", or use GitHub Desktop.

---

## Step 3: Put Munora Live on Render (2 minutes)

1. Go to https://render.com and sign up with GitHub (free, no credit card).
2. Click **New** -> **Web Service** and select your `munora` GitHub repository.
3. Choose the **Free** plan and confirm:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Scroll to **Environment Variables** and add these 3 items:
   - `TURSO_DATABASE_URL` = the `libsql://...` URL from Step 1
   - `TURSO_AUTH_TOKEN` = the token from Step 1
   - `SHOW_DEMO_ACCOUNTS` = `true` (change to `false` right before your conference so the sample password buttons are hidden!)
5. Click **Create Web Service**.

In about 1 minute, Render gives you a real link like:
`https://munora.onrender.com`

Share that link with your chairs, Secretariat, and OC Logistics team! Phones can open it and tap **Add to Home Screen** like a real app.

---

## Good to Know About Free Render

- **Sleep mode:** If nobody uses Munora for 15 minutes, Render pauses it to stay free. The next person to open the link waits ~30 to 50 seconds for it to wake up. **Your data is completely safe in Turso.**
- **During the conference:** Since chairs and OC keep using it, it stays awake automatically!
- **Before conference day:** Log in as `admin` (`Admin2026!`), create your real committee and chair accounts, disable or change sample passwords, and set `SHOW_DEMO_ACCOUNTS` to `false` on Render.
- **Backup anytime:** Click **Download Backup** in the Admin Panel to save a full JSON copy onto your laptop.
