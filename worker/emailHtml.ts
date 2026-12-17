// Candidate emails go out as plain text plus a simple HTML version: the company logo on top, the message,
// then the footer and the company signature from the Message flows page. Mail apps that block images
// or show only text still get every word.

import type { EmailBrand, Lang } from "../shared/messages";
import { fillText, messageSettings } from "./messages";
import type { Env } from "./types";
import { BRAND } from "../shared/brand";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Escapes a paragraph, keeps its line breaks and makes http(s) links clickable (ASCII URL characters only,
 * so a link written right before Chinese text or a closing quote does not swallow it). */
function paragraphHtml(p: string) {
  return p
    .split(/(https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]+)/)
    .map((part, i) => {
      if (i % 2 === 0) return esc(part);
      const m = /^(.*?)([.,;:!?)'"]*)$/.exec(part)!;
      const url = esc(m[1]);
      return `<a href="${url}" style="color:#0f75bc">${url}</a>${esc(m[2])}`;
    })
    .join("")
    .replace(/\n/g, "<br>");
}

const blocks = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

export function signatureLines(b: EmailBrand) {
  return [b.company, b.address, b.website, b.phone, b.extra].map((x) => (x || "").trim()).filter(Boolean);
}

/** The finished email: text version (body, footer, signature) and the HTML version of the same. */
export async function composeEmail(env: Env, lang: Lang, body: string, values: Record<string, string>) {
  const s = await messageSettings(env);
  const footer = fillText(s.footer[lang], values);
  const sig = signatureLines(s.brand);
  const text = [body.trim(), "—", footer, sig.join("\n")].filter(Boolean).join("\n\n");

  const origin = (env.PUBLIC_ORIGIN || "https://careers.example.com").replace(/\/$/, "");
  const logo = s.brand.logo
    ? `<tr><td style="padding:24px 28px 8px"><img src="${origin}${BRAND.logo}" alt="${BRAND.name}" width="160" style="display:block;width:160px;height:auto;border:0"></td></tr>`
    : "";
  const bodyHtml = blocks(body)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.6">${paragraphHtml(p)}</p>`)
    .join("");
  const footerHtml = blocks(footer)
    .map((p) => `<p style="margin:0 0 8px;line-height:1.5">${paragraphHtml(p)}</p>`)
    .join("");
  const sigHtml = sig.length
    ? `<p style="margin:12px 0 0;line-height:1.5;color:#374151">${sig.map((l, i) => (i === 0 ? `<strong>${paragraphHtml(l)}</strong>` : paragraphHtml(l))).join("<br>")}</p>`
    : "";
  const html = `<!doctype html><html lang="${lang === "zh" ? "zh" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;color:#111827">
${logo}
<tr><td style="padding:16px 28px 8px">${bodyHtml}</td></tr>
<tr><td style="padding:8px 28px 24px;border-top:1px solid #e5e7eb;font-size:13px;color:#6b7280">${footerHtml}${sigHtml}</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}
