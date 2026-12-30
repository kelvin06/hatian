# Hatian

Hatian records the expenses of group rides and divides them among the members who joined. It does
not handle payments or track who has paid. Amounts are in Philippine pesos and the screens use light
Taglish.

One Cloudflare Worker serves the React app and the JSON API, with a D1 database for data.

- [Member guide](docs/member-guide.md): for riders and the admin.
- [How costs are split](docs/how-costs-are-split.md): the rule and a worked example.
- [Removing the service worker](docs/service-worker-removal.md): if the offline page misbehaves.
- [Changelog](CHANGELOG.md).

## Requirements

- Node.js 22.22.2 or later on the 22 line, 24.15.0 or later on the 24 line, or 26 and above. These
  come from the installed tools (the screen test environment is the strictest). Tried with Node
  26.12.0 and npm 11.20.0 on Windows 11.
- npm.
- A Cloudflare account, only for deploying.

## Local setup

1. Install the packages.

   ```sh
   npm install
   ```

2. Create the local secrets file.

   ```sh
   cp .dev.vars.example .dev.vars
   ```

3. In `.dev.vars`, set `SETUP_TOKEN` to your own random value of at least 32 characters. One way to
   make one:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   The placeholder in the example file is too short on purpose. Setup and admin recovery refuse a
   missing or shorter key with "Mali ang setup key." Keep `.dev.vars` out of git (it is
   listed in `.gitignore`).

4. Create the local database tables. Confirm if asked.

   ```sh
   npm run db:migrate:local
   ```

   Run this again after pulling a new file into `migrations/`. A local database made before
   `migrations/0003_rate_limit.sql` needs it too, or login, setup and admin recovery return a
   500 error.

5. Start the app.

   ```sh
   npm run dev
   ```

   Open the address Vite prints. Use `localhost`: the session cookie is marked `Secure`, so logging
   in over a plain `http` network address is not expected to work.

### Keep local data in another folder (Windows)

Windows limits paths to 260 characters, and the local database file can exceed that when the project
sits in a deeply nested folder. Set `HATIAN_STATE_DIR` to a short folder to keep the local data
there instead. In PowerShell, use these in place of steps 4 and 5, all in the same window:

```powershell
$env:HATIAN_STATE_DIR = "$env:TEMP\hatian-state"
npm run db:migrate:local -- --persist-to $env:HATIAN_STATE_DIR
npm run dev
```

The dev server reads the variable (see `vite.config.ts`). The migration command does not, so it needs
the same folder in `--persist-to` every time, or the two will not share a database. Stop the dev
server before migrating. In a new window, set the variable again. Windows may clean out the temporary
folder, so choose another short folder for data you want to keep.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | App and API on a local dev server |
| `npm run build` | Production build into `dist/` |
| `npm test` | API tests in the local Workers runtime with a local D1, and screen tests in a simulated browser |
| `npm run typecheck` | TypeScript checks for worker, tests and client |
| `npm run db:migrate:local` | Apply D1 migrations to the local database |

## Screens, install and offline

A bottom bar holds **Rides**, **New ride** and **Account**. Inside an open ride, **Add expense** takes
its place. See the [member guide](docs/member-guide.md).

### Install to the home screen

The web app manifest (`public/manifest.webmanifest`) and the icons (`public/icons/`) let a phone add
Hatian to its home screen and open it in its own window. The `/install` screen gives the steps for
Android and iPhone, and has an **Install** button when the browser offers one. Because the app keeps
that offer for its own button, Chrome on Android is not expected to show its automatic install
banner; the browser menu can still install.

### Service worker

`src/pwa/sw.js` is written to `/sw.js` by the build (see `vite.config.ts`) and is registered in
production builds only, so `npm run dev` has no worker. It does one thing: when a page cannot be
loaded, or has not started answering after 8 seconds, it shows the offline page
(`public/offline.html`).

It stores only that page, its CSS and script, and two fonts. The app's pages, scripts and styles and
everything under `/api` are not stored. There is no offline use of rides or expenses.

The cache version is a hash of the worker and of `public/`, filled in by the build. There is no
number to change by hand. `public/_headers` sends `/sw.js` with `Cache-Control: no-cache`.

To remove a worker that misbehaves, do not just revert the deploy. Follow
[Removing the service worker](docs/service-worker-removal.md).

### Fonts

The app serves Barlow and Barlow Semi Condensed (latin subset) from `public/fonts/`. Copyright 2017
The Barlow Project Authors, under the SIL Open Font License 1.1. The licence texts are
[OFL-Barlow.txt](public/fonts/OFL-Barlow.txt) and
[OFL-Barlow-Semi-Condensed.txt](public/fonts/OFL-Barlow-Semi-Condensed.txt); keep them with the
fonts. The subset does not include the peso sign, so the device's own font draws it.

## Accounts

### First admin

With an empty database, **Log in** shows **I-setup ang unang account** (address `/setup`). Enter the
setup key, a username, a display name and a password, then choose **Create admin account**. That
account is the only admin. Setup works only while there are no users.

### Invites

The admin chooses **Account**, then **Invites and resets**, then **Create invite link**, and sends
the link to one person. There is no open sign-up. An invite link works once and expires after 7 days.

### Password resets

On the same screen, the admin picks a user and chooses **Create reset link**. The link works once
and expires after 7 days. A new reset link cancels that person's older unused ones. Using it ends
all of that user's sessions and clears a login lockout.

### Admin recovery

If the admin forgets the password, choose **Password recovery (admin lang)** on **Log in** (address
`/recover`), enter the setup key and choose **Get reset link**. Choose **Copy link**, paste it
into the address bar and set a new password. Keep the setup key somewhere safe: whoever has it
can take over the admin account.

Five wrong setup keys in a row lock setup and admin recovery for 15 minutes. Five wrong passwords
in a row lock that username for 15 minutes.

### Limit per address

Log in, first-admin setup and admin recovery share one limit of 20 requests in 10 minutes for each
address, successful ones included. After that they answer "Masyadong maraming tries. Try ulit
after 10 minutes." The 10 minutes start with the first request. For IPv6 the limit covers the whole /64
block. Only a SHA-256 hash of the address is stored. The address comes from Cloudflare's
`CF-Connecting-IP` header, and `npm run dev` sets it too, so the limit also applies on your own
computer.

The same three requests also delete expired sessions, invite links and reset links, ended limit
counters, expired lockouts, and failed-login counts that have not changed for 24 hours.

## Security headers

The app and the API send `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, `Strict-Transport-Security` (one year, without subdomains) and
`Permissions-Policy`. The values are in `src/worker/security-headers.ts` for the API and in
`public/_headers` for the static files. Change both together. `public/_headers` also has the
`/sw.js` cache rule. The `npm run dev` server does not
send them with the pages. The content policy allows only files from the app's own address, so a
script, style or font from another site is blocked in the built app.

## Deploy to Cloudflare

Hatian is deployed on Cloudflare's Free plan, and setup and login work there. The individual
commands below have not been verified one by one, so check the output of each step.

The new screens, home-screen install and offline page have not been checked on a deployment. They
add no database migration. The app and the Worker changed together (the ride list now returns the
payer), and `npm run build` followed by `npx wrangler deploy` ships both.

`wrangler.jsonc` holds the `database_id` of that deployment's `hatian` database.

- **Updating that deployment:** the database and the setup key secret already exist. Do not create a
  second database. Log in (step 1), apply any new migrations (step 4), then build and deploy
  (step 5).
- **Deploying your own copy** to your own Cloudflare account: follow every step.

**Apply new migrations before you deploy the new Worker.** `migrations/0003_rate_limit.sql` adds
what the new login code needs: deploy without it and login, setup and admin recovery fail.

1. Log in to Cloudflare.

   ```sh
   npx wrangler login
   ```

2. Create the database. Only for your own copy.

   ```sh
   npx wrangler d1 create hatian
   ```

3. Copy the `database_id` it prints into `wrangler.jsonc`, replacing the one that is there. If
   Wrangler offers to add the entry for you, keep a single entry with `"binding": "DB"`.

   Changing the id also gives you a new, empty local database. Run `npm run db:migrate:local`
   again before `npm run dev`; earlier local test data will not appear.
4. Create the tables in the remote database.

   ```sh
   npx wrangler d1 migrations apply hatian --remote
   ```

5. Build, then deploy. Build after step 3, because the build copies the configuration into `dist/`.

   ```sh
   npm run build
   npx wrangler deploy
   ```

6. Set the setup key as a Worker secret. Use a new random value of at least 32
   characters (the command in Local setup makes one), not your local one. Paste it when asked.

   ```sh
   npx wrangler secret put SETUP_TOKEN
   ```

   Setup is refused until this secret exists.

7. **Check setup and login on the deployed address.** Create the first admin straight away, log out,
   log in again and reload the page.

   Passwords are hashed with PBKDF2-SHA256, 100,000 iterations (`PBKDF2_ITERATIONS` in
   `src/worker/crypto.ts`). Setup and login work on the Free plan deployment. If they fail only when
   your copy is deployed, watch the log with `npx wrangler tail`. Look for a PBKDF2 iteration error
   or an exceeded CPU limit.

   On screen, such a failure would look like a network fault: "Hindi na-save. Check your connection,
   then try ulit." on setup, or "Hindi ka naka-log in. Check your connection, then try ulit." on **Log
   in**. Check the log instead of retrying: failed login tries still count, and after five the
   username is locked for 15 minutes.

After deploying, check on a phone that the Rides list loads, that Hatian installs, and that opening
it in airplane mode after an earlier visit shows **Wala kang signal**.

The local build also writes a copy of `.dev.vars` into `dist/`. Do not share or upload that folder
by hand.

## Known limits

- No payment handling, paid or unpaid status, partial payments or deposits.
- Equal splits only. No guests: everyone in a split has an account.
- One group. No edit history or shareable summary.
- Installing does not add offline use. Without signal, rides cannot be viewed or saved.
- A connection that always takes more than 8 seconds to answer keeps getting the offline page.
- On a very short screen, for example with very large text, the top and bottom bars and the "Wala kang signal" bar
  scroll with the page.
- Up to 50 members in a ride. One expense is ₱0.01 to ₱1,000,000.00.
- One admin (the first account). There are no screens to hand that role over, delete an account,
  change your own password or name, or cancel an unused invite link.
- The admin can reset any account's password, and so could get into that person's rides.
- Anyone who can open the app and knows a username can lock it for 15 minutes with wrong passwords.
  The same applies to setup and admin recovery with wrong setup keys.
- People on the same Wi-Fi or mobile network address share one limit of 20 tries in 10 minutes.
- The per-address limit does not cover invite and reset links, and does not stop a flood from many
  addresses. Each counted request writes to the database.
- Any logged-in member can see every account's username and display name, to pick ride members.

Not verified:

- The deployed app beyond setup and login, for example invites, resets, rides, expenses and staying
  logged in after a reload.
- The deploy commands above, one by one.
- Safari, Firefox, real Android and iPhone (including on-screen keyboards, install, home-screen
  icon, safe areas, weak signal and logging in again on iPhone) and screen readers.
- The Chrome, Safari and Messenger menu names in the install steps.
