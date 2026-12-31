# Munora

Munora is a local-first Model United Nations (MUN) chairing desk, Secretariat administration panel, and built-in conference messaging application. Every piece of conference data is stored on your own computer in a single SQLite file (`data/munora.sqlite`). No cloud account or external database is required.

## Quick Start on Your Laptop

1. Install Node.js 18 or newer (https://nodejs.org).
2. Open a terminal inside this `munora` folder.
3. Run:
   ```bash
   npm install
   npm start
   ```
4. Open `http://localhost:3000` in your browser.

The terminal will also print a `Mobile:` address such as `http://192.168.1.12:3000`. Any phone or tablet connected to the same Wi-Fi network can open that address and install Munora via "Add to Home Screen".

## Sample Login Accounts

All passwords are hashed with per-user salted `scrypt` inside `data/munora.sqlite`.

| Role Tab | Username | Password | Access |
| --- | --- | --- | --- |
| Chair / EB | `chair.unsc` | `Munora2026!` | UNSC committee desk + Messaging |
| Chair / EB | `vc.unsc` | `Munora2026!` | UNSC committee desk + Messaging |
| Chair / EB | `chair.unhrc` | `Munora2026!` | UNHRC committee desk + Messaging |
| Chair / EB | `chair.ecosoc` | `Munora2026!` | ECOSOC committee desk + Messaging |
| OC Logistics | `oc.logistics1` | `Logistics2026!` | Messaging & room calls only |
| OC Logistics | `oc.logistics2` | `Logistics2026!` | Messaging & room calls only |
| Secretariat / IT | `admin` | `Admin2026!` | Full Admin Panel + all committees + Messaging |
| Secretariat / IT | `secgen` | `SecGen2026!` | Full Admin Panel + all committees + Messaging |

## Key Features

- **Direct Committee Assignment**: Each Chair, Vice-Chair, and Director logs in and lands immediately inside their assigned committee workspace. There is no confusing "new session vs. your committee" menu.
- **Chairing Workspace**: Live session stopwatch, Roll Call with automatic quorum calculation (Simple Majority and Two-Thirds), General Speakers List with live countdown timer, Moderated and Unmoderated Caucuses with live timers, Motions & Voting tallying, Chair session notes, and Delegate evaluation scoring.
- **Secretariat & Head of IT Admin Panel**: Live committee status cards, online staff indicators, create new committees (auto-creates matching EB chat channel), create and reassign user accounts, audit logs, and one-click JSON backup export.
- **Dedicated OC Logistics Portal**: Separate login tab restricted strictly on both the frontend and backend API (`403 Forbidden` on committee and admin endpoints) to Conference Messaging and Room Calls.
- **Built-in Conference Messaging**: Group channels (`#general-conference`, `#oc-logistics-requests`, `#eb-secretariat`, and committee EB channels), 1-on-1 Direct Messages across the full member directory, and structured Call OC / Urgent Requests with Acknowledge and Mark Resolved workflow.
- **Mobile Ready (PWA)**: Responsive phone layout with bottom tab navigation, mobile back-button thread switching in chat, and installable web app manifest.

## Commands

- `npm start`: Start the server and serve both API and frontend on port 3000.
- `npm run dev`: Start with Node file watching during development.
- `npm run reset-db`: Delete `data/munora.sqlite` so the next `npm start` recreates fresh sample data.

## Free 24/7 Online Hosting (Turso + Render)

Want Munora online 24/7 without leaving your laptop turned on? Follow the 3-step free guide in `DEPLOY_FREE.md` (no credit card needed). The same codebase automatically switches from `data/munora.sqlite` to your free Turso database when `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are set.

## Local Backup & Portability

Your local database lives in `data/munora.sqlite`. To back up or move conferences between laptops, copy the `munora` folder (or download a readable JSON snapshot anytime from the Admin Panel using **Download Backup**).
