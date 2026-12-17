// AI calls (job description help). Chat Completions with Structured Outputs (json_schema, strict),
// so the reply always has the shape we ask for. A monthly cap (settings "ai_monthly_limit", default 300 calls)
// protects the bill.
//
// Provider (var AI_PROVIDER):
//  - "openai" (default): secret OPENAI_API_KEY, var OPENAI_MODEL.
//  - "openrouter" (for testing): secret OPENROUTER_API_KEY, var OPENROUTER_MODEL (e.g. "openai/gpt-5.5").
//    OpenRouter uses the same request format; we ask it to route only to providers that support every parameter.
// OPENAI_REASONING_EFFORT (var, e.g. "low") is sent for reasoning models; dropped automatically if the model rejects it.

import { Problem, getSetting, now, uid } from "./lib";
import type { Env } from "./types";
import { BRAND, TZ_OFFSET_MS } from "../shared/brand";

export const DEFAULT_AI_MONTHLY_LIMIT = 300;

export function aiProvider(env: Env): "openai" | "openrouter" {
  return env.AI_PROVIDER === "openrouter" ? "openrouter" : "openai";
}

function providerConfig(env: Env) {
  return aiProvider(env) === "openrouter"
    ? { url: "https://openrouter.ai/api/v1/chat/completions", key: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || "openai/gpt-5.5", name: "OpenRouter" }
    : { url: "https://api.openai.com/v1/chat/completions", key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || "gpt-5.5", name: "OpenAI" };
}

export function aiModel(env: Env) {
  return providerConfig(env).model;
}

export function aiConfigured(env: Env) {
  return Boolean(providerConfig(env).key);
}

const monthStart = (t: number) => {
  const d = new Date(t + TZ_OFFSET_MS); // local month
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - TZ_OFFSET_MS;
};

/** AI calls this month (every call is logged as activity "ai.<feature>" before it starts). */
export async function aiUsage(env: Env, at = now()) {
  // A range instead of LIKE so the (action, created_at) index is used.
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action>='ai.' AND action<'ai/' AND created_at>=?")
    .bind(monthStart(at))
    .first<{ n: number }>();
  const limitRaw = await getSetting(env, "ai_monthly_limit");
  const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : DEFAULT_AI_MONTHLY_LIMIT;
  return { used: row?.n || 0, limit };
}

export interface AiCall {
  feature: string;
  actor: string;
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
}

async function post(env: Env, payload: Record<string, unknown>) {
  const p = providerConfig(env);
  try {
    return await fetch(p.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${p.key}`,
        "Content-Type": "application/json",
        ...(aiProvider(env) === "openrouter" ? { "X-Title": `${BRAND.name} ${BRAND.systemName}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new Problem(504, timeout ? "AI_TIMEOUT" : "AI_NETWORK", timeout ? "The AI took too long to answer. Please try again, or use shorter text." : `Could not reach ${p.name}. Please try again.`);
  }
}

/** One structured call. Throws Problem with a message that is safe to show. Logs the call (no content). */
export async function aiJson<T>(env: Env, call: AiCall): Promise<T> {
  const prov = providerConfig(env);
  if (!aiConfigured(env)) throw new Problem(503, "AI_NOT_CONFIGURED", `AI is not set up yet. Ask an admin to add the ${prov.name} API key.`);
  const { used, limit } = await aiUsage(env);
  if (used >= limit)
    throw new Problem(429, "AI_LIMIT", `This month's AI limit (${limit} uses) has been reached. An admin can raise it in Settings.`);
  const model = aiModel(env);
  // Count the call before it starts, so parallel calls cannot run past the monthly limit.
  const logId = uid();
  await env.DB.prepare("INSERT INTO activity_log(id,actor,action,target,application_id,detail,created_at) VALUES (?,?,?,?,NULL,?,?)")
    .bind(logId, call.actor, `ai.${call.feature}`, "", JSON.stringify({ model, status: "started" }), now())
    .run();
  const finish = (detail: Record<string, unknown>) =>
    env.DB.prepare("UPDATE activity_log SET detail=? WHERE id=?").bind(JSON.stringify({ model, ...detail }), logId).run();

  const payload: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: call.system },
      { role: "user", content: call.user },
    ],
    response_format: { type: "json_schema", json_schema: { name: call.schemaName, strict: true, schema: call.schema } },
  };
  const openrouter = aiProvider(env) === "openrouter";
  // Reasoning models count hidden reasoning in this budget, so leave room.
  if (openrouter) {
    payload.max_tokens = call.maxTokens || 16000;
    // Only send the request to providers that honour json_schema (strict).
    payload.provider = { require_parameters: true };
  } else payload.max_completion_tokens = call.maxTokens || 16000;
  const effort = env.OPENAI_REASONING_EFFORT;
  if (effort) {
    if (openrouter) payload.reasoning = { effort };
    else payload.reasoning_effort = effort;
  }

  let r: Response;
  try {
    r = await post(env, payload);
    // Models without reasoning reject reasoning_effort: try once more without it.
    if (r.status === 400 && effort) {
      const peek = (await r.clone().json().catch(() => ({}))) as any;
      if (/reasoning/.test(String(peek.error?.param || peek.error?.message || ""))) {
        delete payload.reasoning_effort;
        delete payload.reasoning;
        r = await post(env, payload);
      }
    }
  } catch (e) {
    await finish({ ok: false, error: e instanceof Problem ? e.code : "network" });
    throw e;
  }
  const x = (await r.json().catch(() => ({}))) as any;
  const usage = { input: x.usage?.prompt_tokens || 0, output: x.usage?.completion_tokens || 0 };
  if (!r.ok) {
    const code = String(x.error?.code || "");
    await finish({ ok: false, status: r.status, code });
    if (r.status === 401) throw new Problem(502, "AI_KEY", `The ${prov.name} API key was refused. Ask an admin to check it.`);
    if (code === "insufficient_quota" || r.status === 402)
      throw new Problem(502, "AI_NO_CREDIT", `The ${prov.name} account has no credit left. Ask an admin to top it up.`);
    if (code === "context_length_exceeded") throw new Problem(413, "AI_TOO_LONG", "The text is too long for the AI. Please paste a shorter part.");
    if (code === "model_not_found" || r.status === 404)
      throw new Problem(502, "AI_MODEL", `${prov.name} does not offer the model "${model}" to this account. An admin should update the model setting.`);
    if (r.status === 429) throw new Problem(502, "AI_BUSY", `${prov.name} is busy. Please try again in a minute.`);
    if (r.status === 400) throw new Problem(502, "AI_REJECTED", `${prov.name} did not accept the request. ${String(x.error?.message || "").slice(0, 200)}`);
    throw new Problem(502, "AI_FAILED", `${prov.name} error (HTTP ${r.status}). Please try again.`);
  }
  const choice = x.choices?.[0];
  await finish({ ok: true, ...usage, finish: choice?.finish_reason || "" });
  if (choice?.message?.refusal) throw new Problem(422, "AI_REFUSED", "The AI could not process this text.");
  if (choice?.finish_reason === "length")
    throw new Problem(413, "AI_TOO_LONG", "The AI ran out of room before finishing. Please paste a shorter part, or turn off translation.");
  try {
    return JSON.parse(choice?.message?.content || "") as T;
  } catch {
    throw new Problem(502, "AI_BAD_REPLY", "The AI reply was incomplete. Please try again, or use shorter text.");
  }
}
