import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationForm, harness } from "./harness";
import { cleanMetaContext, leadEvent, sha256Hex } from "../worker/metaCapi";
import { securityHeaders } from "../worker/pages";

const ORIGIN = "http://127.0.0.1:8787";
const PROD = { APP_ENV: "production", TURNSTILE_SECRET: "ts", META_PIXEL_ID: "1234567890123456", META_CAPI_TOKEN: "capi-token" };

describe("Meta context from the browser", () => {
  it("keeps only well-formed cookies and our own page address", () => {
    const ok = cleanMetaContext(JSON.stringify({ fbp: "fb.1.1700000000000.123456", fbc: "fb.1.1700000000000.AbC-12_x", url: `${ORIGIN}/ops-exec/apply` }), ORIGIN);
    expect(ok).toEqual({ fbp: "fb.1.1700000000000.123456", fbc: "fb.1.1700000000000.AbC-12_x", url: `${ORIGIN}/ops-exec/apply` });
    const bad = cleanMetaContext(JSON.stringify({ fbp: "<script>", fbc: "x", url: "https://evil.example/" }), ORIGIN);
    expect(bad).toEqual({ fbp: "", fbc: "", url: ORIGIN });
    expect(cleanMetaContext("", ORIGIN)).toBeNull();
    expect(cleanMetaContext("not json", ORIGIN)).toBeNull();
  });

  it("hashes email (lowercased) and phone (digits only), and sends no plain contact details", async () => {
    const e = await leadEvent({
      eventId: "lead-1",
      email: " Candidate@Example.TEST ",
      phone: "+60123456789",
      ip: "1.2.3.4",
      userAgent: "UA",
      jobSlug: "ops-exec",
      context: { fbp: "", fbc: "", url: ORIGIN },
      at: 1_700_000_000_000,
    });
    expect(e.user_data.em).toEqual([await sha256Hex("candidate@example.test")]);
    expect(e.user_data.ph).toEqual([await sha256Hex("60123456789")]);
    expect(e.event_time).toBe(1_700_000_000);
    expect(JSON.stringify(e)).not.toMatch(/example\.test|60123456789/i);
    expect(e.user_data).not.toHaveProperty("fbp");
  });
});

describe("Lead event on a new application", () => {
  let h: ReturnType<typeof harness>;
  let sent: { url: string; body: any }[];
  let metaStatus: number;
  beforeEach(() => {
    sent = [];
    metaStatus = 200;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.startsWith("https://challenges.cloudflare.com/")) return Response.json({ success: true, hostname: "127.0.0.1" });
      if (url.startsWith("https://graph.facebook.com/")) {
        sent.push({ url, body: JSON.parse(String(init.body)) });
        return Response.json({ events_received: 1 }, { status: metaStatus });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    h.close();
  });
  const meta = JSON.stringify({ fbp: "fb.1.1700000000000.42", fbc: "", url: `${ORIGIN}/ops-exec/apply` });

  it("sends one hashed Lead with the browser's event id", async () => {
    h = harness(PROD);
    const key = crypto.randomUUID();
    const r = await h.call("/api/public/applications", { method: "POST", body: applicationForm({ submission_key: key, meta }) });
    expect(r.status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain("/1234567890123456/events?access_token=capi-token");
    const ev = sent[0].body.data[0];
    expect(ev).toMatchObject({ event_name: "Lead", event_id: `lead-${key}`, action_source: "website", custom_data: { content_name: "ops-exec" } });
    expect(ev.user_data.fbp).toBe("fb.1.1700000000000.42");
    expect(ev.user_data.em).toEqual([await sha256Hex("candidate@example.test")]);
    expect(JSON.stringify(sent[0].body)).not.toMatch(/Synthetic|example\.test/i);
  });

  it("sends nothing when the browser opted out, or Meta isn't set up", async () => {
    h = harness(PROD);
    expect((await h.call("/api/public/applications", { method: "POST", body: applicationForm() })).status).toBe(201);
    h.close();
    h = harness({ ...PROD, META_CAPI_TOKEN: undefined });
    expect((await h.call("/api/public/applications", { method: "POST", body: applicationForm({ meta }) })).status).toBe(201);
    expect(sent).toHaveLength(0);
  });

  it("still accepts the application when Meta refuses", async () => {
    h = harness(PROD);
    metaStatus = 500;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await h.call("/api/public/applications", { method: "POST", body: applicationForm({ meta }) });
    expect(r.status).toBe(201);
    expect(sent).toHaveLength(1);
    err.mockRestore();
  });

  it("gives the pixel ID to public pages, but not on the local dev server", async () => {
    h = harness(PROD);
    expect((await h.call("/api/public/config")).data.meta_pixel_id).toBe("1234567890123456");
    h.close();
    h = harness({ META_PIXEL_ID: "1234567890123456" });
    expect((await h.call("/api/public/config")).data.meta_pixel_id).toBe("");
  });
});

describe("page security policy", () => {
  it("allows the Meta pixel on public pages only", () => {
    expect(securityHeaders("apply")["Content-Security-Policy"]).toContain("https://connect.facebook.net");
    expect(securityHeaders("home")["Content-Security-Policy"]).toContain("img-src 'self' data: blob: https://www.facebook.com");
    expect(securityHeaders("admin")["Content-Security-Policy"]).not.toContain("facebook");
  });
});
