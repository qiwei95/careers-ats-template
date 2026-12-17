import { createRemoteJWKSet, jwtVerify } from "jose";
import { Problem, constantTimeEqual, now, uid } from "./lib";
import type { Env, Staff } from "./types";
import type { Role } from "../shared/labels";

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Identity comes from Cloudflare Access; the role comes from our own staff table. */
export async function identify(request: Request, env: Env): Promise<string> {
  const url = new URL(request.url);
  if (
    env.APP_ENV === "local" &&
    LOCAL_HOSTS.includes(url.hostname) &&
    env.LOCAL_DEV_KEY &&
    constantTimeEqual(request.headers.get("X-Local-Dev-Key") || "", env.LOCAL_DEV_KEY)
  )
    return (request.headers.get("X-Local-Dev-User") || "").trim().toLowerCase();

  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD)
    throw new Problem(503, "ACCESS_SETUP_REQUIRED", "Admin sign-in (Cloudflare Access) is not set up. Contact an admin.");
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new Problem(401, "LOGIN_REQUIRED", "Please sign in.");
  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  if (!jwks.has(issuer))
    jwks.set(issuer, createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)));
  try {
    const { payload } = await jwtVerify(token, jwks.get(issuer)!, {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ["RS256"],
    });
    return String(payload.email || "").trim().toLowerCase();
  } catch {
    throw new Problem(401, "INVALID_IDENTITY", "Your session has expired. Sign in again.");
  }
}

export async function authenticate(request: Request, env: Env): Promise<Staff> {
  const email = await identify(request, env);
  if (!email) throw new Problem(401, "LOGIN_REQUIRED", "Please sign in.");
  let user = await env.DB.prepare("SELECT * FROM staff WHERE email=?")
    .bind(email)
    .first<Staff>();
  // First run: the configured bootstrap email becomes the first Admin, only while no Admin exists.
  if (!user && env.BOOTSTRAP_ADMIN_EMAIL && email === env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase()) {
    const admins = await env.DB.prepare("SELECT COUNT(*) n FROM staff WHERE role='admin'").first<{ n: number }>();
    if (!admins?.n) {
      const created: Staff = { id: uid(), email, name: email.split("@")[0], role: "admin", active: 1, created_at: now() };
      await env.DB.prepare("INSERT INTO staff(id,email,name,role,active,created_at) VALUES (?,?,?,?,?,?)")
        .bind(created.id, created.email, created.name, created.role, 1, created.created_at)
        .run();
      user = created;
    }
  }
  if (user && !user.active) throw new Problem(403, "DEACTIVATED", "This account is inactive. Contact an admin.", { email });
  if (!user) throw new Problem(403, "NOT_ON_TEAM", "This account does not have access yet.", { email });
  return user;
}

export function requireRole(user: Staff, roles: Role[]) {
  if (!roles.includes(user.role))
    throw new Problem(403, "FORBIDDEN", "Your role does not have permission to do this.");
}

/** Interviewers may only read applications that have an interview assigned to them. */
export async function assertCanReadApplication(env: Env, user: Staff, applicationId: string) {
  if (user.role !== "interviewer") return;
  const ok = await env.DB.prepare(
    "SELECT 1 FROM interviews i JOIN interview_interviewers p ON p.interview_id=i.id WHERE i.application_id=? AND p.staff_id=? LIMIT 1",
  )
    .bind(applicationId, user.id)
    .first();
  if (!ok) throw new Problem(403, "FORBIDDEN", "You can only view candidates assigned to you.");
}
