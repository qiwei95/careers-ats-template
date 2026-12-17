# Verification record

## v1.0.0 (2026-12-17)

**What was checked**: the template made from the SUMA College ATS source (commit `2e332dc` of the private source repository), with company details moved into `shared/brand.ts`.

**When**: 2026-12-17, Asia/Kuala_Lumpur.

**Method and results**

| Check | How | Result |
|---|---|---|
| Types | `npm run check` | Pass |
| Automated tests | `npm test` (in-memory SQLite, fake Google / Gmail / YCloud / OpenAI / Meta APIs) | 13 files, 200 tests pass |
| Build | `npm run build` | Pass |
| Worker bundle and config | `npx wrangler deploy --dry-run` | Pass; bindings DB, RESUMES, BACKUPS, ASSETS and all vars read correctly |
| Setup script | `scripts/setup.mjs` run against a fake `wrangler` (`ATS_SETUP_WRANGLER`), with an invalid email retried and one bucket already existing | Calls whoami, d1 create, two r2 bucket create, d1 migrations apply, secret put in order; wrangler.jsonc and package.json filled in correctly; cron stays `0 18` for UTC+8 |
| Careers pages | Local `wrangler dev`, opened `/`, `/en`, `/privacy`, `/talent-pool/apply` in a browser | Show "Acme Sdn Bhd" and the placeholder logo; empty sections (quotes, Instagram, perk, photos) hidden; no console errors |
| Admin | Local sign-in with the development key, `/admin` Today page | Loads, title "Acme Sdn Bhd Applicant Tracking System" |
| Private data removed | Text search of the whole tree for SUMA, staff names, emails, phone numbers, Cloudflare / Google / Meta / WhatsApp IDs | None left; git history starts fresh, so the source repository's history is not included |

**Not verified yet**

- `npm run setup` and `npm run deploy` against a real, new Cloudflare account (the setup script was only run against a fake wrangler). Most uncertain step: `wrangler secret put` before the first deploy; the script prints the fallback command if it fails.
- Cloudflare Access and Turnstile set-up following INSTALL.md, end to end.
- Google Calendar, Gmail, Sheets, Gemini, YCloud and Meta with brand-new accounts. These run unchanged code from the source system, where they were tested live; only names and texts changed.
- Time zones other than UTC+8 (the code supports any fixed offset, but tests run only with UTC+8).

**Reproduce**

```bash
npm ci && npm run check && npm test && npm run build && npx wrangler deploy --dry-run --outdir .work/worker-build
```
