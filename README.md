# Careers site + Applicant Tracking System (template)

A careers website and a hiring admin for small and medium companies, running entirely on Cloudflare (Workers, D1, R2). Candidates browse open jobs and apply with their resume, in Chinese or English; your team reviews applications, schedules interviews into Google Calendar, and messages candidates by email and WhatsApp.

> **中文简介**：这是一套招聘网站 + 招聘后台的模板。候选人在网站看岗位、上传简历申请（中英文）；HR 在后台看申请、约面试（自动进 Google Calendar）、发 Email 和 WhatsApp 通知，还有 AI 帮写 JD、整理简历和面试摘要。全部跑在 Cloudflare 上，不用 Docker，也不用自己管服务器。安装步骤见 [INSTALL.md](INSTALL.md)，改公司资料只要改 `shared/brand.ts`。

## Features

- **Careers site**: home page, job list, job pages with structured data for Google Jobs, application form with resume (PDF / Word / Google Drive link) and optional portfolio, talent pool, privacy notice. Chinese and English.
- **Admin**: "Today" dashboard, applications list with filters and bulk status changes, candidate panel, phone screening, interview scheduling with conflict checks, interview results, notes, CSV export, team roles (Admin / HOD / Interviewer).
- **Google Calendar and Meet**: interviews go into the interviewers' calendars with a Meet link; candidates can pick a time from the interviewers' free slots through a private booking link.
- **Candidate messages**: automatic emails through Gmail and WhatsApp messages through YCloud, with editable templates, reminders, and confirm / reschedule buttons.
- **AI helpers** (optional): split or draft job descriptions, summarise resumes, and summarise interview recordings. Every point quotes its source; no scoring.
- **Operations**: daily backup to R2, Google Sheet copy, Discord alerts, Meta pixel for job ads.

Every integration is optional except Cloudflare Access (admin sign-in) and Turnstile (form spam check).

## How to use

Start with **[INSTALL.md](INSTALL.md)**. In short:

```bash
npm ci
```

```bash
npx wrangler login && npm run setup
```

Then edit `shared/brand.ts` and `src/public/home-content.ts`, set up Turnstile and Cloudflare Access (INSTALL.md steps 4–5), and deploy:

```bash
npm run deploy
```

The careers site is at your domain; the admin is at `/admin`.

## What's in here

| Path | What it is |
|---|---|
| `shared/brand.ts` | Your company name, logo, contact email, time zone, currency. Edit this first. |
| `src/public/home-content.ts` | Careers home page text (Chinese and English) and photos. |
| `wrangler.jsonc` | Cloudflare settings: domain, database, buckets, non-secret integration settings. |
| `scripts/setup.mjs` | One-time setup (`npm run setup`): creates the database and buckets and fills in `wrangler.jsonc`. |
| `worker/` | API and server (Hono on Cloudflare Workers): applications, interviews, calendar, email, WhatsApp, AI, backups. |
| `src/` | React front end. `public/` is the careers site, `admin/` the hiring admin. |
| `shared/` | Code used by both: job format, message templates, phone and time helpers. |
| `migrations/` | Database tables (D1). |
| `tests/` | Automated tests with an in-memory database and fake Google / YCloud APIs. |
| `public/` | Logo, icons, fonts, security headers. |
| `docs/ASSETS.md` | Where the fonts and placeholder artwork come from, and their licences. |

## Source and verification

This template was made from a hiring system in production use. The company-specific names, settings, photos and IDs were taken out and replaced by `shared/brand.ts` and placeholders. What was checked is in [VERIFY.md](VERIFY.md). Not yet done: a full install on a brand-new Cloudflare account, and the optional integrations against a new Google / YCloud account.

## Licence

MIT. See [LICENSE](LICENSE). The bundled fonts are under the SIL Open Font License (see [docs/ASSETS.md](docs/ASSETS.md)).

Issues and pull requests are welcome.

## Changes

- 2026-12-17: v1.0.0, first template release, published under the MIT licence.
