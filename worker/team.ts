// Team (staff list, add, change role / active) and Admin's handling of access requests.
// The self-service "request access" routes stay in index.ts: they run before sign-in is required.
import type { Hono } from "hono";
import { z } from "zod";
import { requireRole } from "./auth";
import { Problem, logStatement, now, uid } from "./lib";
import type { App, BodyFn, C } from "./http";
import type { Staff } from "./types";
import { ROLES } from "../shared/labels";

const me = (c: C) => c.get("user");

const staffSchema = z.object({
  email: z.email().transform((x) => x.trim().toLowerCase()),
  name: z.string().trim().min(1).max(80),
  role: z.enum(ROLES),
});



// Access requests (Admin)

/** Registered where these routes used to sit in index.ts, after the admin sign-in check. */
export function registerTeamRoutes(app: Hono<App>, body: BodyFn) {
  app.get("/api/admin/staff", async (c) => {
    requireRole(me(c), ["admin", "hod"]);
    // Upcoming interviews each person is on (as interviewer, or as the HR contact), so Team can warn before
    // someone is deactivated or loses Admin while candidates still expect them.
    const { results } = await c.env.DB.prepare(
      `SELECT s.id, s.email, s.name, s.role, s.active, s.created_at,
         (SELECT COUNT(*) FROM interview_interviewers p JOIN interviews i ON i.id=p.interview_id
           WHERE p.staff_id=s.id AND i.start_at>? AND i.status NOT IN ('cancelled','completed','no_show')) AS upcoming_interviews,
         (SELECT COUNT(*) FROM interviews i WHERE i.owner_staff_id=s.id AND i.start_at>? AND i.status NOT IN ('cancelled','completed','no_show')) AS upcoming_owned
       FROM staff s ORDER BY s.active DESC, s.name`,
    )
      .bind(now(), now())
      .all();
    return c.json({ staff: results });
  });

  app.post("/api/admin/staff", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const data = await body(c, staffSchema);
    if (await c.env.DB.prepare("SELECT 1 FROM staff WHERE email=?").bind(data.email).first())
      throw new Problem(409, "EXISTS", "This email address is already on the team.");
    const id = uid();
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO staff(id,email,name,role,active,created_at) VALUES (?,?,?,?,1,?)").bind(id, data.email, data.name, data.role, now()),
      c.env.DB.prepare("DELETE FROM access_requests WHERE email=?").bind(data.email),
      logStatement(c.env, u.email, "staff.added", id, null, { role: data.role }),
    ]);
    return c.json({ ok: true, id }, 201);
  });

  app.patch("/api/admin/staff/:id", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const data = await body(c, z.object({ name: z.string().trim().min(1).max(80).optional(), role: z.enum(ROLES).optional(), active: z.boolean().optional() }));
    const s = await c.env.DB.prepare("SELECT * FROM staff WHERE id=?").bind(c.req.param("id")).first<Staff>();
    if (!s) throw new Problem(404, "NOT_FOUND", "Team member not found.");
    const losingAdmin = s.role === "admin" && s.active && ((data.role && data.role !== "admin") || data.active === false);
    if (losingAdmin) {
      const n = await c.env.DB.prepare("SELECT COUNT(*) n FROM staff WHERE role='admin' AND active=1").first<{ n: number }>();
      if ((n?.n || 0) <= 1) throw new Problem(409, "LAST_ADMIN", "At least one admin must stay active.");
    }
    // The admin count is re-checked inside the UPDATE, so two admins demoting each other at once cannot leave none.
    const r = await c.env.DB.prepare(
      "UPDATE staff SET name=?, role=?, active=? WHERE id=? AND (?=0 OR (SELECT COUNT(*) FROM staff WHERE role='admin' AND active=1 AND id!=?) >= 1)",
    )
      .bind(data.name ?? s.name, data.role ?? s.role, data.active === undefined ? s.active : data.active ? 1 : 0, s.id, losingAdmin ? 1 : 0, s.id)
      .run();
    if (!r.meta.changes) throw new Problem(409, "LAST_ADMIN", "At least one admin must stay active.");
    await logStatement(c.env, u.email, "staff.updated", s.id, null, { role: data.role, active: data.active }).run();
    return c.json({ ok: true });
  });

  app.get("/api/admin/access-requests", async (c) => {
    requireRole(me(c), ["admin"]);
    const { results: pending } = await c.env.DB.prepare(
      "SELECT email, name, note, requested_at FROM access_requests WHERE status='pending' ORDER BY requested_at",
    ).all();
    const { results: rejected } = await c.env.DB.prepare(
      "SELECT email, name, decided_at, decided_by FROM access_requests WHERE status='rejected' ORDER BY decided_at DESC LIMIT 20",
    ).all();
    return c.json({ pending, rejected });
  });

  app.post("/api/admin/access-requests/approve", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const data = await body(c, z.object({ email: z.email().transform((x) => x.trim().toLowerCase()), role: z.enum(ROLES), name: z.string().trim().min(1).max(80).optional() }));
    const req = await c.env.DB.prepare("SELECT * FROM access_requests WHERE email=?").bind(data.email).first<{ name: string }>();
    if (!req) throw new Problem(404, "NOT_FOUND", "Access request not found.");
    if (await c.env.DB.prepare("SELECT 1 FROM staff WHERE email=?").bind(data.email).first()) {
      await c.env.DB.prepare("DELETE FROM access_requests WHERE email=?").bind(data.email).run();
      throw new Problem(409, "EXISTS", "This email address is already on the team. The request has been cleared.");
    }
    const id = uid();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO staff(id,email,name,role,active,created_at) VALUES (?,?,?,?,1,?)").bind(id, data.email, data.name || req.name, data.role, now()),
        c.env.DB.prepare("DELETE FROM access_requests WHERE email=?").bind(data.email),
        logStatement(c.env, u.email, "access.approved", data.email, null, { role: data.role }),
      ]);
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw new Problem(409, "EXISTS", "This email address is already on the team.");
      throw e;
    }
    return c.json({ ok: true, id });
  });

  app.post("/api/admin/access-requests/reject", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const { email } = await body(c, z.object({ email: z.email().transform((x) => x.trim().toLowerCase()) }));
    const r = await c.env.DB.prepare("UPDATE access_requests SET status='rejected', decided_at=?, decided_by=? WHERE email=?").bind(now(), u.email, email).run();
    if (!r.meta.changes) throw new Problem(404, "NOT_FOUND", "Access request not found.");
    await logStatement(c.env, u.email, "access.rejected", email, null).run();
    return c.json({ ok: true });
  });

  app.post("/api/admin/access-requests/reject-all", async (c) => {
    const u = me(c);
    requireRole(u, ["admin"]);
    const r = await c.env.DB.prepare("UPDATE access_requests SET status='rejected', decided_at=?, decided_by=? WHERE status='pending'").bind(now(), u.email).run();
    await logStatement(c.env, u.email, "access.rejected_all", "", null, { count: r.meta.changes }).run();
    return c.json({ ok: true, rejected: r.meta.changes });
  });

  app.post("/api/admin/access-requests/forget", async (c) => {
    requireRole(me(c), ["admin"]);
    const { email } = await body(c, z.object({ email: z.email().transform((x) => x.trim().toLowerCase()) }));
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM access_requests WHERE email=?").bind(email),
      logStatement(c.env, me(c).email, "access.forgotten", email, null),
    ]);
    return c.json({ ok: true });
  });
}
