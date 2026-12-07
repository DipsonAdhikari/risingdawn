const { db } = require("./_lib/db");

function authed(req) {
  const pw = process.env.ADMIN_PASSWORD;
  return !!pw && req.headers["x-admin-password"] === pw;
}

module.exports = async (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: "Wrong password." });
  try {
    const body = req.body || {};
    const tag = encodeURIComponent(body.tag || "");

    if (req.method === "GET") {
      const rows = await db("registrations?select=*&order=created_at.desc");
      return res.status(200).json({ registrations: rows });
    }
    if (req.method === "POST") {
      // Assign (or unassign with clan = null) a player to a clan.
      await db(`registrations?player_tag=eq.${tag}`, {
        method: "PATCH",
        body: { assigned_clan: body.clan || null },
        prefer: "return=minimal",
      });
      return res.status(200).json({ ok: true });
    }
    if (req.method === "DELETE") {
      await db(`registrations?player_tag=eq.${tag}`, { method: "DELETE" });
      return res.status(200).json({ ok: true });
    }
    res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
