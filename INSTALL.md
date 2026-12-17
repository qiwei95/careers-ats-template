# Install guide

This guide takes you from a fresh copy of the code to a live careers site with a protected admin. Plan on one to two hours for the required steps. The optional integrations (Google Calendar, email, WhatsApp, AI) can be added later, one at a time.

Everything runs on Cloudflare: a Worker serves the pages and the API, D1 is the database, and R2 stores resumes and backups. There is no server to manage and no Docker. The Cloudflare free plan is enough for a small team; R2 and Workers bill beyond their free limits.

## What you need

- A Cloudflare account, with your domain added to it (Cloudflare manages its DNS). The careers site lives on a subdomain such as `careers.yourcompany.com`.
- Node.js 22 or newer, and Git.
- About 15 minutes for each optional integration you turn on.

## 1. Get the code

```bash
git clone <your copy of this repository>
```

```bash
cd careers-ats && npm ci
```

## 2. Put in your company details

Edit **`shared/brand.ts`**. It holds your company name, short name, contact email, website, logo path, time zone, currency and phone country code. Everything the candidate sees (pages, emails, WhatsApp messages, calendar invites) reads from this file.

- **Logo**: replace `public/brand/logo.png` (a PNG about 640×160 works well; email apps often hide SVG). Replace the icons in `public/brand/` (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `favicon-32.png`) and `public/favicon.ico` the same way.
- **Colours**: change the colour values near the top of `src/index.css` (`--primary`, `--color-gold`, `--color-careers-*`).
- **Careers home page**: rewrite the example text in `src/public/home-content.ts`, in Chinese and English. Add photos to `public/photos/` and list them in `PHOTOS` in the same file. Empty sections hide themselves.
- **Time zone**: set `timeZone` and `utcOffsetHours` together. Only zones without daylight saving time are supported (for example Malaysia, Singapore, Hong Kong, Indonesia, the Philippines, UTC).
- **Application form regions**: the "where do you live" choices are in `shared/form.ts` (`STATES`). The defaults are Malaysian states.

The site has two languages, Simplified Chinese (default) and English (`/en`). Both sets of text ship with the template.

## 3. Create the Cloudflare resources

Sign in to Cloudflare from the terminal, then run the setup script:

```bash
npx wrangler login
```

```bash
npm run setup
```

The script asks for a name, your domain and your email, then:

- creates the D1 database and two private R2 buckets (`<name>-files`, `<name>-backup`);
- writes your answers into `wrangler.jsonc`;
- creates the database tables;
- stores a random `TOKEN_ENCRYPTION_KEY` secret (used to encrypt Google sign-in tokens).

If the encryption key step fails, run this after your first deploy in step 6:

```bash
openssl rand -base64 32 | npx wrangler secret put TOKEN_ENCRYPTION_KEY
```

## 4. Spam protection for the form (Turnstile, required)

Applications are refused until this is set.

1. Cloudflare dashboard → **Turnstile** → Add widget. Hostname: your careers domain. Mode: Managed.
2. Put the **Site Key** in `wrangler.jsonc` → `TURNSTILE_SITE_KEY`.
3. Store the **Secret Key**:

```bash
npx wrangler secret put TURNSTILE_SECRET
```

## 5. Admin sign-in (Cloudflare Access, required)

The admin (`/admin`) is protected by Cloudflare Access. Until it is set up, every admin request is refused.

1. Cloudflare dashboard → **Zero Trust** (pick a team name if asked; the free plan covers 50 users).
2. Settings → Authentication → add a login method. "One-time PIN" (a code sent by email) works with no extra setup; Google login is optional.
3. Access → Applications → Add an application → **Self-hosted**.
   - Destinations: `careers.yourcompany.com/admin` and `careers.yourcompany.com/api/admin`. Only these two paths: the careers pages must stay public.
   - Policy: Allow, and include your staff, for example "Emails ending in `@yourcompany.com`" plus any outside interviewers by full address.
4. Copy two values into `wrangler.jsonc`:
   - `ACCESS_TEAM_DOMAIN`: your team domain, like `yourteam.cloudflareaccess.com` (Zero Trust → Settings → Custom pages, or the URL of the login page).
   - `ACCESS_AUD`: the **Application Audience (AUD) Tag** on the application's Overview tab.

Access decides who may reach the admin. The system then decides what each person can do: the first sign-in by `BOOTSTRAP_ADMIN_EMAIL` becomes Admin, and everyone else asks for access and waits for an Admin to approve them on the Team page.

## 6. Deploy

```bash
npm run check && npm test && npm run deploy
```

The first deploy also connects your domain (the `routes` entry in `wrangler.jsonc`). Then:

1. Open `https://careers.yourcompany.com/` and check the home page.
2. Open `https://careers.yourcompany.com/admin`, sign in with the email you gave the setup script. You are now Admin.
3. **Settings → Overview** shows which connections are ready.
4. **Jobs** → add your first job (Chinese fields are required; English is optional).

To deploy changes later, run `npm run deploy` again. When you pull an update that adds files to `migrations/`, run `npm run db:remote` before deploying.

## Optional integrations

Each one stays off until you set it up. Settings in the admin shows the status of each.

### Google Calendar, Meet and booking links

Interviews go into the interviewers' Google Calendar with a Meet link, and candidates can pick their own time from the interviewers' free slots.

1. [Google Cloud Console](https://console.cloud.google.com/) → create a project.
2. APIs & Services → Library → enable **Google Calendar API**. For recording summaries, also enable **Google Meet REST API** and **Google Drive API**.
3. OAuth consent screen → External (or Internal if all users share one Google Workspace) → add scopes `calendar.events`, `calendar.freebusy`, `openid`, `email`; for recordings also `meetings.space.readonly`, `meetings.space.settings`, `drive.meet.readonly`.
4. Credentials → Create OAuth client ID → Web application → Authorized redirect URI: `https://careers.yourcompany.com/api/admin/google/callback`.
5. In `wrangler.jsonc`: `GOOGLE_CLIENT_ID`, and `GOOGLE_CALENDAR_ID` (the calendar's ID from Google Calendar → Settings → Integrate calendar; use a shared recruitment calendar). Store the secret:

```bash
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

6. Deploy, then in the admin: Settings → Google Calendar → Connect, signed in as your recruitment Google account.

Interviewers' calendars must show free/busy to that account. Inside one Google Workspace this is usually on by default.

### Candidate emails (Gmail)

Application received, interview invitations, changes, reminders and "not selected" messages, sent from your HR mailbox. All are off until you switch them on.

1. In the same Google Cloud project: enable **Gmail API**, add the `gmail.send` scope to the consent screen. Google shows an "unverified app" warning for this scope until the app is verified; your own staff can click Advanced → Continue.
2. `wrangler.jsonc`: `EMAIL_FROM` (the mailbox), `EMAIL_FROM_NAME`, and optionally `EMAIL_BCC` (hidden copy, comma-separated).
3. Deploy. Admin → Settings → Candidate messages → connect the mailbox, send yourself a test, then switch on the emails you want.

### Google Sheet copy of all applications

A read-only copy of all applications in a Google Sheet tab, refreshed every 10 minutes.

1. Google Cloud → enable **Google Sheets API** → IAM → Service Accounts → create one (no roles) → Keys → Add key → JSON.
2. Share your spreadsheet with the service account's email as Editor.
3. `wrangler.jsonc` → `SHEET_SYNC_SPREADSHEET_ID` (the long ID in the sheet's URL). Store the key, then delete the downloaded file:

```bash
npx wrangler secret put GOOGLE_SHEETS_SA_KEY < key.json
```

The system writes only to the "All candidates" tab it creates, and leaves your other tabs alone.

### AI helpers (job descriptions, resume summaries)

"Paste full JD" and "Draft with AI" in the job editor, and "Summarise resume" on the applicant page. Summaries quote the source for every point and never score candidates. Phone numbers and emails are masked before text is sent.

Use OpenAI directly (`AI_PROVIDER` `"openai"`):

```bash
npx wrangler secret put OPENAI_API_KEY
```

Or OpenRouter (`AI_PROVIDER` `"openrouter"`):

```bash
npx wrangler secret put OPENROUTER_API_KEY
```

The model names are in `wrangler.jsonc`. Set a monthly limit in Settings → AI help, and a spending limit with your AI provider.

### Interview recording summaries (Gemini)

Upload an interview recording (MP3, M4A, MP4 and others, up to 95 MB) on the interview card, and Gemini writes a transcript and summary. With a Google Workspace plan that can record Meet, online interviews are picked up automatically. Use a **billed** Gemini key: free-tier data may be reviewed by Google.

```bash
npx wrangler secret put GEMINI_API_KEY
```

Tell candidates before recording. The privacy page already explains it.

### WhatsApp notifications (YCloud)

Automatic WhatsApp messages with "confirm" and "change time" buttons, replies shown on the applicant page, and a reply box for HR. Needs a [YCloud](https://www.ycloud.com/) account with a WhatsApp Business number and wallet balance.

```bash
npx wrangler secret put YCLOUD_API_KEY
```

Then in the admin: Settings → Candidate messages → Candidate WhatsApp → enter the number, load the WhatsApp Business Account, connect the webhook, submit the templates to Meta, and switch on the messages once they are approved. Template names start with `waTemplatePrefix` from `shared/brand.ts`.

### New-application alerts in Discord

```bash
npx wrangler secret put HIRING_DISCORD_WEBHOOK
```

Paste a Discord channel webhook URL. Each alert has the name, job, source and admin link only.

### Meta pixel for job ads

Put your pixel ID in `META_PIXEL_ID`. For server-side events (Conversions API):

```bash
npx wrangler secret put META_CAPI_TOKEN
```

The pixel loads on public pages only, never in the admin, and not for browsers that send Global Privacy Control. The application form's consent text and the privacy page mention it; if you do not use Meta ads, leave `META_PIXEL_ID` empty and edit those two texts (`src/public/i18n.ts`, `src/public/PrivacyPage.tsx`).

## Roles

| Role | Can do |
|---|---|
| Admin / HR | Everything: team, settings, message templates, export, delete candidates |
| HOD | Add and edit jobs, see all candidates and resumes, fill in results for their interviews |
| Interviewer | See only candidates assigned to them, fill in interview results |

## Backups

Every day at 02:00 local time the Worker copies all database tables to `<name>-backup/db/YYYY-MM-DD.json` (kept 30 days) and copies new resumes and portfolios. Recordings are not included. You can run a backup by hand in Settings. D1 also has Time Travel for recent restore points (`npx wrangler d1 time-travel`).

To restore: create a new D1 database, apply `migrations/`, insert the rows from the backup JSON (staff, jobs, candidates, applications first, then the rest), and do not bring back candidates whose deletion is recorded in `activity_log` (`candidate.deleted`).

## Local development

```bash
cp .dev.vars.example .dev.vars
```

Fill in random values for `LOCAL_DEV_KEY` and `TOKEN_ENCRYPTION_KEY`, then:

```bash
npm run db:local && npm run build && npm run dev:worker
```

Open `http://127.0.0.1:8787/admin` and sign in with `LOCAL_DEV_KEY` and the `BOOTSTRAP_ADMIN_EMAIL` from `.dev.vars`. This sign-in works only on localhost with `APP_ENV=local`. Turnstile is skipped locally.

Checks before every deploy:

```bash
npm run check && npm test && npm run build
```

## Privacy

You are the data controller for the applications you collect. Read `src/public/PrivacyPage.tsx` and adjust it to your company and the integrations you use; it is a starting point, not legal advice. Resumes are stored privately in R2 and are only served to signed-in staff.
