import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES, formatMalaysiaTime, messageValues, renderTemplate, waLink, waNumber } from "../shared/whatsapp";
import { malaysiaInputToUtc, utcToMalaysiaInput } from "../shared/time";
import { normalizePhone } from "../worker/lib";
import { BRAND, TZ_LABEL_EN } from "../shared/brand";

describe("phone numbers", () => {
  it("normalises Malaysian local numbers to E.164", () => {
    expect(normalizePhone("+60", "012-345 6789")).toBe("+60123456789");
    expect(normalizePhone("+60", "60123456789")).toBe("+60123456789");
    expect(normalizePhone("+60", "+65 9123 4567")).toBe("+6591234567");
    expect(normalizePhone("+65", "9123 4567")).toBe("+6591234567");
  });
  it("builds wa.me numbers without + or spaces", () => {
    expect(waNumber("+60 12-345 6789")).toBe("60123456789");
    expect(waNumber("012-345 6789")).toBe("60123456789");
    expect(waNumber("+60123456789")).toBe("60123456789");
  });
});

describe(`${BRAND.timeZoneLabel.en}`, () => {
  it("converts datetime-local input as UTC+8 and back", () => {
    const ms = malaysiaInputToUtc("2026-12-07T10:00");
    expect(new Date(ms).toISOString()).toBe("2026-12-07T02:00:00.000Z");
    expect(utcToMalaysiaInput(ms)).toBe("2026-12-07T10:00");
    expect(formatMalaysiaTime(ms)).toBe("Mon, 7 Dec 2026, 10:00 AM");
  });
});

describe("WhatsApp message", () => {
  const data = {
    candidate_name: "Mei Ling",
    hr_name: "Hana",
    job_title: "Operations Executive",
    start_at: malaysiaInputToUtc("2026-12-07T14:30"),
    duration_min: 45,
    mode: "online" as const,
    meet_link: "https://meet.google.com/abc-defg-hij",
    location: "",
  };
  it("fills every placeholder in the invite", () => {
    const text = renderTemplate(DEFAULT_TEMPLATES.invite, messageValues(data));
    expect(text).toContain(`Hi Mei Ling, this is Hana from ${BRAND.name}.`);
    expect(text).toContain(`Date & time: Mon, 7 Dec 2026, 2:30 PM (${TZ_LABEL_EN})`);
    expect(text).toContain("Duration: 45 minutes");
    expect(text).toContain("Meeting link: https://meet.google.com/abc-defg-hij");
    expect(text).not.toMatch(/\{[a-z_]+\}/);
  });
  it("uses the address for in-person interviews", () => {
    const text = renderTemplate(DEFAULT_TEMPLATES.invite, messageValues({ ...data, mode: "onsite", location: `${BRAND.name}, Level 3` }));
    expect(text).toContain("Format: In person");
    expect(text).toContain(`Location: ${BRAND.name}, Level 3`);
  });
  it("keeps line breaks and special characters through URL encoding", () => {
    const msg = "Line 1\nLine 2 & ? #";
    const link = waLink("+60123456789", msg);
    expect(link.startsWith("https://wa.me/60123456789?text=")).toBe(true);
    expect(decodeURIComponent(link.split("text=")[1])).toBe(msg);
  });
  it("leaves unknown placeholders visible instead of blank", () => {
    expect(renderTemplate("Hi {candidate_name} {oops}", { candidate_name: "A" })).toBe("Hi A {oops}");
  });
});
