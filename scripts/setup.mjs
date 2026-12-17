#!/usr/bin/env node
// One-time setup: creates the Cloudflare database and file buckets, fills in wrangler.jsonc,
// creates the tables and stores the encryption key. Run it once with `npm run setup`.
// Needs: `npx wrangler login` done first. Safe to run again: existing buckets are reused.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

// For testing the script without touching a Cloudflare account: ATS_SETUP_WRANGLER="node fake.mjs".
const WRANGLER = (process.env.ATS_SETUP_WRANGLER || "npx wrangler").split(" ");

function wrangler(args, input) {
  try {
    return execFileSync(WRANGLER[0], [...WRANGLER.slice(1), ...args], {
      encoding: "utf8",
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
  } catch (e) {
    const out = `${e.stdout || ""}${e.stderr || ""}`;
    const err = new Error(out || e.message);
    err.output = out;
    throw err;
  }
}

const rl = createInterface({ input: stdin });
const lines = rl[Symbol.asyncIterator]();
async function ask(question, fallback = "") {
  stdout.write(fallback ? `${question} [${fallback}]: ` : `${question}: `);
  const { value, done } = await lines.next();
  if (done) {
    console.error("\nNo answer given. Setup stopped.");
    process.exit(1);
  }
  if (!stdin.isTTY) stdout.write(`${value}\n`);
  return value.trim() || fallback;
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);

console.log("\nApplicant Tracking System setup\n");

try {
  const who = wrangler(["whoami"]);
  if (/not authenticated|You are not logged in/i.test(who)) throw new Error("not logged in");
} catch {
  console.error("Wrangler is not signed in to Cloudflare. Run `npx wrangler login` first, then run `npm run setup` again.");
  process.exit(1);
}

const name = slug(await ask("Worker name (lowercase, dashes)", "careers-ats"));
const domain = (await ask("Domain for the careers site and admin (must be on your Cloudflare account)", "careers.example.com"))
  .replace(/^https?:\/\//, "")
  .replace(/\/.*$/, "");
let admin = "";
while (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(admin)) admin = (await ask("Your email (you become the first Admin)")).toLowerCase();
const mailbox = (await ask("HR mailbox that sends candidate emails (optional, Enter to skip)", "")).toLowerCase();
const fromName = mailbox ? await ask("Sender name shown in those emails", "HR Team") : "";
rl.close();

// 1. Database
console.log(`\nCreating database ${name} …`);
let dbId = "";
try {
  const out = wrangler(["d1", "create", name]);
  dbId = (/"?database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/.exec(out) || [])[1] || "";
} catch (e) {
  if (!/already exists/i.test(e.output || "")) throw e;
}
if (!dbId) {
  const list = JSON.parse(wrangler(["d1", "list", "--json"]));
  dbId = (list.find((d) => d.name === name) || {}).uuid || "";
}
if (!dbId) {
  console.error("Could not find the database ID. Check `npx wrangler d1 list`.");
  process.exit(1);
}
console.log(`  database ID ${dbId}`);

// 2. File buckets (resumes, portfolios, recordings; and the daily backup)
for (const bucket of [`${name}-files`, `${name}-backup`]) {
  console.log(`Creating file bucket ${bucket} …`);
  try {
    wrangler(["r2", "bucket", "create", bucket]);
  } catch (e) {
    if (!/already exists|already own/i.test(e.output || "")) throw e;
    console.log("  already exists, reusing it");
  }
}

// 3. Daily jobs at 02:00 local time, from the offset in shared/brand.ts
const brand = readFileSync("shared/brand.ts", "utf8");
const offset = Number((/utcOffsetHours:\s*(-?[\d.]+)/.exec(brand) || [])[1] || 0);
const cronHour = (((2 - Math.round(offset)) % 24) + 24) % 24;

// 4. wrangler.jsonc
let cfg = readFileSync("wrangler.jsonc", "utf8");
const setVar = (key, value) => {
  cfg = cfg.replace(new RegExp(`("${key}":\\s*)"[^"]*"`), `$1${JSON.stringify(value)}`);
};
setVar("name", name);
setVar("database_name", name);
setVar("database_id", dbId);
cfg = cfg.replace(/"pattern":\s*"[^"]*"/, `"pattern": ${JSON.stringify(domain)}`);
cfg = cfg.replace(/("binding": "RESUMES", )"bucket_name":\s*"[^"]*"/, `$1"bucket_name": "${name}-files"`);
cfg = cfg.replace(/("binding": "BACKUPS", )"bucket_name":\s*"[^"]*"/, `$1"bucket_name": "${name}-backup"`);
cfg = cfg.replace(/"crons":\s*\["[^"]*"/, `"crons": ["0 ${cronHour} * * *"`);
setVar("PUBLIC_ORIGIN", `https://${domain}`);
setVar("ADMIN_ORIGIN", `https://${domain}`);
setVar("BOOTSTRAP_ADMIN_EMAIL", admin);
setVar("EMAIL_FROM", mailbox);
setVar("EMAIL_FROM_NAME", fromName);
writeFileSync("wrangler.jsonc", cfg);
writeFileSync("package.json", readFileSync("package.json", "utf8").replace(/d1 migrations apply [^ "]+/g, `d1 migrations apply ${name}`));
console.log("Saved your settings in wrangler.jsonc.");

// 5. Tables
console.log("Creating the database tables …");
wrangler(["d1", "migrations", "apply", name, "--remote"], "y\n");

// 6. Encryption key for stored Google sign-ins (a draft Worker is created if it does not exist yet)
console.log("Storing a new encryption key (secret TOKEN_ENCRYPTION_KEY) …");
try {
  wrangler(["secret", "put", "TOKEN_ENCRYPTION_KEY", "--name", name], randomBytes(32).toString("base64url"));
} catch (e) {
  console.log("  Could not store it now. After your first deploy, run:\n  openssl rand -base64 32 | npx wrangler secret put TOKEN_ENCRYPTION_KEY");
  console.log(`  (${String(e.output || e.message).trim().split("\n").pop()})`);
}

console.log(`
Done. Next steps (details in INSTALL.md):
  1. Edit shared/brand.ts (company name, logo, time zone) and src/public/home-content.ts (careers page text).
  2. Set up Turnstile and Cloudflare Access, then put their values in wrangler.jsonc (INSTALL.md steps 4 and 5).
  3. npm run deploy
  4. Open https://${domain}/admin and sign in as ${admin}.
`);
