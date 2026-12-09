// Staff panel API. Every action needs a staff session (cookie), created by logging in with
// ADMIN_PASSWORD or by signing in with Discord as a user listed in STAFF_DISCORD_IDS.
//
//   GET  /api/staff                      -> { staff, registrations, clans, slots }
//   GET  /api/staff?view=log             -> { log }
//   POST { action: "login", password, name }
//   POST { action: "discord-login" }     (uses the Discord session cookie)
//   POST { action: "logout" }
//   POST { action: "assign", tags: [], clan }      clan null = unassign
//   POST { action: "update", tag, weight, discord }
//   POST { action: "delete", tags: [] }
//   POST { action: "import", clan, entries: [] }
//   POST { action: "reset", mode: "assignments" | "all", confirm }
const crypto = require("node:crypto");
const { db } = require("./_lib/db");
const { coc, normTag, validTag, enc } = require("./_lib/coc");
const CLANS = require("./_lib/config");
const {
  appendCookies, createStaffCookie, readStaffCookie, clearStaffCookie, readSession, staffDiscordIds,
} = require("./_lib/auth");

const MAX_FAILED = 8;          // failed password attempts per IP...
const LOCK_MINUTES = 15;       // ...within this window lock the login

function clientIp(req) {
  return String(req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0] || "").trim().slice(0, 64) || null;
}

function samePassword(given) {
  const pw = process.env.ADMIN_PASSWORD || "";
  if (!pw) return false;
  // Hash both sides so the comparison takes the same time whatever the input length.
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(pw).digest();
  return crypto.timingSafeEqual(a, b);
}

// Audit log. Never lets a logging failure break the action itself.
async function log(req, actor, action, detail) {
  try {
    await db("staff_log", { method: "POST", body: { actor, action, detail: detail || null, ip: clientIp(req) }, prefer: "return=minimal" });
  } catch {}
}

async function recentFailures(ip) {
  if (!ip) return 0;
  const since = new Date(Date.now() - LOCK_MINUTES * 60 * 1000).toISOString();
  try {
    const rows = await db(`staff_log?ip=eq.${enc(ip)}&action=eq.login_failed&at=gte.${enc(since)}&select=id`);
    return rows.length;
  } catch {
    return 0; // log table missing: no lockout, but login still works
  }
}

const tagList = (tags) => [...new Set((Array.isArray(tags) ? tags : []).map(normTag))].filter(validTag).slice(0, 200);
const inList = (tags) => `in.(${encodeURIComponent(tags.map((t) => `"${t}"`).join(","))})`;

// Bulk import: look every player up in the game, then save them all in one go.
async function importEntries(body) {
  const clan = body.clan && CLANS.some((c) => c.tag === body.clan) ? body.clan : null;
  const seen = new Set();
  const queue = [];
  for (const e of (Array.isArray(body.entries) ? body.entries : []).slice(0, 100)) {
    const tag = normTag(e.tag);
    if (seen.has(tag)) continue;
    seen.add(tag);
    queue.push({
      tag,
      weight: Math.max(0, Math.min(400000, Math.round(Number(e.weight) || 0))),
      discord: e.discord ? String(e.discord).slice(0, 64) : null,
    });
  }

  const valid = queue.map((e) => e.tag).filter(validTag);
  const existing = new Set(valid.length ? (await db(`registrations?player_tag=${inList(valid)}&select=player_tag`)).map((r) => r.player_tag) : []);

  const results = [];
  const rows = [];
  for (let i = 0; i < queue.length; i += 6) {
    await Promise.all(
      queue.slice(i, i + 6).map(async (e) => {
        if (!validTag(e.tag)) return results.push({ tag: e.tag, ok: false, error: "Invalid tag" });
        try {
          const p = await coc(`/players/${enc(e.tag)}`);
          if (!p) return results.push({ tag: e.tag, ok: false, error: "Not found in game" });
          // Only send values the pasted line contains, so re-importing never blanks existing data.
          const row = { player_tag: e.tag, name: p.name, town_hall: p.townHallLevel };
          if (e.weight) row.weight = e.weight;
          if (e.discord) row.discord = e.discord;
          if (!existing.has(e.tag)) row.auth_method = "staff";
          if (clan) row.assigned_clan = clan; // otherwise keep any existing assignment
          rows.push(row);
          results.push({ tag: e.tag, ok: true, name: p.name, th: p.townHallLevel });
        } catch (err) {
          results.push({ tag: e.tag, ok: false, error: "Clash API error" });
        }
      })
    );
  }

  // PostgREST bulk upserts need every row to have the same columns, so save each shape separately.
  const groups = new Map();
  for (const r of rows) {
    const key = Object.keys(r).sort().join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const group of groups.values()) {
    await db("registrations", { method: "POST", body: group, prefer: "resolution=merge-duplicates,return=minimal" });
  }
  results.sort((a, b) => Number(a.ok) - Number(b.ok));
  return { saved: rows.length, failed: results.filter((r) => !r.ok).length, results, clan };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const action = req.method === "POST" ? body.action : null;

  // JSON only for changes: a cross-site form can't send this content type without CORS.
  if (req.method !== "GET" && !String(req.headers["content-type"] || "").includes("application/json")) {
    return res.status(415).json({ error: "Send JSON." });
  }

  try {
    // ---------- login / logout ----------
    if (action === "login") {
      if (!process.env.ADMIN_PASSWORD) return res.status(503).json({ error: "ADMIN_PASSWORD is not set in Vercel." });
      const ip = clientIp(req);
      if ((await recentFailures(ip)) >= MAX_FAILED) {
        return res.status(429).json({ error: `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.` });
      }
      const name = String(body.name || "").trim().slice(0, 40) || "Staff";
      if (!samePassword(body.password)) {
        await log(req, name, "login_failed", null);
        await new Promise((r) => setTimeout(r, 600)); // slow down guessing
        return res.status(401).json({ error: "Wrong password." });
      }
      appendCookies(res, [createStaffCookie(req, { name, via: "password" })]);
      await log(req, name, "login", { via: "password" });
      return res.status(200).json({ ok: true, staff: { name, via: "password" } });
    }

    if (action === "discord-login") {
      const user = readSession(req);
      if (!user) return res.status(401).json({ error: "Sign in with Discord first." });
      if (!staffDiscordIds().includes(user.id)) {
        await log(req, user.username, "login_failed", { via: "discord", id: user.id });
        return res.status(403).json({ error: `${user.displayName} is not on the staff list. Ask an admin to add Discord ID ${user.id} to STAFF_DISCORD_IDS.` });
      }
      const staff = { name: user.displayName, via: "discord" };
      appendCookies(res, [createStaffCookie(req, staff)]);
      await log(req, staff.name, "login", { via: "discord", id: user.id });
      return res.status(200).json({ ok: true, staff });
    }

    if (action === "logout") {
      appendCookies(res, [clearStaffCookie(req)]);
      return res.status(200).json({ ok: true });
    }

    // ---------- everything else needs a staff session ----------
    const staff = readStaffCookie(req);
    if (!staff) return res.status(401).json({ error: "Please log in.", code: "login" });

    if (req.method === "GET") {
      const view = new URL(req.url, "http://localhost").searchParams.get("view");
      if (view === "log") {
        const rows = await db("staff_log?select=at,actor,action,detail&order=at.desc&limit=150").catch(() => null);
        return res.status(200).json({ log: rows, missing: rows === null });
      }
      const rows = await db("registrations?select=*&order=created_at.desc");
      return res.status(200).json({
        staff,
        registrations: rows,
        clans: CLANS.map((c) => ({ name: c.name, tag: c.tag })),
        slots: CLANS.SLOTS,
      });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    if (action === "assign") {
      const tags = tagList(body.tags);
      const clan = body.clan || null;
      if (!tags.length) return res.status(400).json({ error: "No players selected." });
      if (clan && !CLANS.some((c) => c.tag === clan)) return res.status(400).json({ error: "Unknown clan." });
      await db(`registrations?player_tag=${inList(tags)}`, { method: "PATCH", body: { assigned_clan: clan }, prefer: "return=minimal" });
      await log(req, staff.name, clan ? "assign" : "unassign", { tags, clan });
      return res.status(200).json({ ok: true, count: tags.length });
    }

    if (action === "update") {
      const tag = normTag(body.tag);
      if (!validTag(tag)) return res.status(400).json({ error: "Invalid tag." });
      const patch = {};
      if (body.weight !== undefined) {
        const w = Number(body.weight === "" ? 0 : body.weight);
        if (!Number.isFinite(w) || w < 0 || w > 400000) return res.status(400).json({ error: "Weight must be 0 to 400000." });
        patch.weight = Math.round(w);
      }
      if (body.discord !== undefined) patch.discord = String(body.discord || "").trim().slice(0, 64) || null;
      if (!Object.keys(patch).length) return res.status(400).json({ error: "Nothing to update." });
      await db(`registrations?player_tag=eq.${enc(tag)}`, { method: "PATCH", body: patch, prefer: "return=minimal" });
      await log(req, staff.name, "update", { tag, ...patch });
      return res.status(200).json({ ok: true });
    }

    if (action === "delete") {
      const tags = tagList(body.tags);
      if (!tags.length) return res.status(400).json({ error: "No players selected." });
      await db(`registrations?player_tag=${inList(tags)}`, { method: "DELETE" });
      await log(req, staff.name, "delete", { tags });
      return res.status(200).json({ ok: true, count: tags.length });
    }

    if (action === "import") {
      const result = await importEntries(body);
      await log(req, staff.name, "import", { saved: result.saved, failed: result.failed, clan: result.clan });
      return res.status(200).json(result);
    }

    if (action === "reset") {
      if (body.mode === "assignments" && body.confirm === "UNASSIGN") {
        await db("registrations?assigned_clan=not.is.null", { method: "PATCH", body: { assigned_clan: null }, prefer: "return=minimal" });
        await log(req, staff.name, "reset_assignments", null);
        return res.status(200).json({ ok: true });
      }
      if (body.mode === "all" && body.confirm === "DELETE ALL") {
        await db("registrations?player_tag=not.is.null", { method: "DELETE" });
        await log(req, staff.name, "reset_all", null);
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: "Type the confirmation text exactly." });
    }

    return res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    if (/staff_log/i.test(e.message || "")) return res.status(500).json({ error: "Run the latest schema.sql in Supabase (staff_log table)." });
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};
