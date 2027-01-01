# START HERE: Moving Munora to Your Laptop or Another AI

This file is written so you can zip the entire `munora/` folder, save it on your own laptop, run it offline, or paste the folder into any other AI coding tool later without losing context.

## Stack Overview (Zero Build Step, Zero Cloud)

- **Backend**: Node.js + Express (`server/index.js`)
- **Database**: Pure-JS SQLite (`sql.js`) saved directly to `data/munora.sqlite` (no C++ compiler required on Windows, macOS, or Linux)
- **Live Updates**: Server-Sent Events (`/api/stream`) with graceful presence tracking
- **Frontend**: Plain HTML, Vanilla CSS (`Times New Roman` diplomatic ivory and navy palette), and ES-module JavaScript in `public/`
- **Mobile**: Responsive CSS + PWA (`public/manifest.json`, `public/sw.js`, icons in `public/images/`)

## Folder Map

```
munora/
  package.json
  README.md
  START_HERE.md
  data/
    munora.sqlite                  (auto-created & seeded on first run)
  server/
    index.js                       (Express server, SSE bus, LAN IP printout)
    db.js                          (sql.js schema & atomic disk persistence)
    auth.js                        (scrypt password hashing, HttpOnly cookie sessions, RBAC)
    events.js                      (in-memory SSE broadcast helper)
    seed.js                        (first admin account and shared channels)
    routes/
      auth.routes.js               (/api/auth/*)
      committee.routes.js          (/api/committees/* - blocks oc_logistics with 403)
      admin.routes.js              (/api/admin/* - admin & secretariat only)
      messaging.routes.js          (/api/messaging/* - channels, DMs, OC calls)
  public/
    index.html
    manifest.json
    sw.js
    images/
      munora-logo.png
      icon-192.png
      icon-512.png
      favicon.png
    css/
      styles.css
    js/
      app.js                       (router, shell, mobile bottom bar, SSE)
      api.js                       (fetch wrapper + SSE client)
      utils.js                     (escaping, clocks, toast, modal)
      login.js                     (3 role login tabs: Chair/EB, OC Logistics, Secretariat/IT)
      chair.js                     (assigned committee workspace)
      admin.js                     (admin oversight console)
      messaging.js                 (channels, directory, DMs, room call workflow)
```

## Prompt Tip for Continuing in Another AI

If you ever hand this folder to another AI assistant, paste this summary:

> "This is Munora, a local-first Node.js + Express + sql.js SQLite + Vanilla JS MUN chairing app. Chairs are assigned to one committee and open it directly after login. OC Logistics users have a separate login tab and are strictly limited to messaging and room calls. Please keep all data stored locally in `data/munora.sqlite`, preserve the classic Times New Roman ivory/navy design, and avoid em dashes."
