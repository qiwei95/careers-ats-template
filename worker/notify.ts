// Tells HR on Discord that a new application arrived. Only the name, role, type and source are
// sent; phone, email and the resume stay in the admin.

import { HEARD_FROM, optionLabel, trackLabel, type ApplicationDetails } from "../shared/form";
import type { Env } from "./types";
import { BRAND } from "../shared/brand";

const DISCORD = /^https:\/\/(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\S+$/;

export function newApplicationMessage(
  a: { id: string; name: string; jobTitle: string; pool: boolean; details: ApplicationDetails; source: Record<string, string> },
  adminOrigin: string,
) {
  const d = a.details;
  const ad = [a.source.utm_source, a.source.utm_campaign, a.source.utm_content].filter(Boolean).join(" · ");
  const heard = (d.heard_from || []).map((h) => optionLabel(HEARD_FROM, h, "en")).join(", ");
  const fields = [
    { name: "Job", value: a.pool ? "Talent pool (general applications)" : a.jobTitle, inline: true },
    ...(d.track ? [{ name: "Employment type", value: trackLabel(d.track, "en"), inline: true }] : []),
    { name: "Source", value: ad || heard || "—", inline: false },
  ];
  return {
    username: `${BRAND.shortName} ATS`,
    allowed_mentions: { parse: [] as string[] },
    embeds: [
      {
        title: `📥 New application: ${a.name}`.slice(0, 250),
        url: `${adminOrigin.replace(/\/$/, "")}/admin/applications/${a.id}`,
        color: 0x0f75bc,
        fields: fields.map((f) => ({ ...f, value: String(f.value).slice(0, 1000) })),
      },
    ],
  };
}

export async function notifyNewApplication(env: Env, message: ReturnType<typeof newApplicationMessage>) {
  const url = env.HIRING_DISCORD_WEBHOOK;
  if (!url || !DISCORD.test(url)) return;
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("Discord notify failed", r.status);
  } catch (e) {
    console.error("Discord notify failed", e instanceof Error ? e.message : String(e));
  }
}

/** A short operations alert to the same HR Discord channel (e.g. the daily backup failed). No candidate data. */
export async function notifyOps(env: Env, title: string, detail: string) {
  await notifyNewApplication(env, {
    username: `${BRAND.shortName} ATS`,
    allowed_mentions: { parse: [] },
    embeds: [{ title: `⚠️ ${title}`.slice(0, 250), url: `${(env.ADMIN_ORIGIN || env.PUBLIC_ORIGIN || "").replace(/\/$/, "")}/admin/settings?tab=system`, color: 0xd97706, fields: [{ name: "Detail", value: detail.slice(0, 1000) || "—", inline: false }] }],
  });
}
