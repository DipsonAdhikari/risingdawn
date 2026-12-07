const { db } = require("./_lib/db");
const { coc, normTag, validTag, enc } = require("./_lib/coc");

function authed(req) {
  const pw = process.env.ADMIN_PASSWORD;
  return !!pw && req.headers["x-admin-password"] === pw;
}

// Bulk import: look every player up in the game, then save them all in one go.
async function importEntries(body) {
  const clan = body.clan || null;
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

  const results = [];
  const rows = [];
  for (let i = 0; i < queue.length; i += 6) {
    await Promise.all(
      queue.slice(i, i + 6).map(async (e) => {
        if (!validTag(e.tag)) return results.push({ tag: e.tag, ok: false, error: "Invalid tag" });
        try {
          const p = await coc(`/players/${enc(e.tag)}`);
          if (!p) return results.push({ tag: e.tag, ok: false, error: "Not found in game" });
          const row = { player_tag: e.tag, name: p.name, town_hall: p.townHallLevel, weight: e.weight, discord: e.discord };
          if (clan) row.assigned_clan = clan; // otherwise keep any existing assignment
          rows.push(row);
          results.push({ tag: e.tag, ok: true, name: p.name, th: p.townHallLevel });
        } catch (err) {
          results.push({ tag: e.tag, ok: false, error: err.message });
        }
      })
    );
  }

  let note = null;
  if (rows.length) {
    const prefer = "resolution=merge-duplicates,return=minimal";
    try {
      await db("registrations", { method: "POST", body: rows, prefer });
    } catch (err) {
      // The optional "discord" column may not exist yet: save without it.
      if (/discord/i.test(err.message)) {
        await db("registrations", {
          method: "POST",
          body: rows.map(({ discord, ...rest }) => rest),
          prefer,
        });
        note = "Saved, but the 'discord' column is missing so usernames were skipped. Run the SQL from the README to add it.";
      } else {
        throw err;
      }
    }
  }
  results.sort((a, b) => Number(a.ok) - Number(b.ok));
  return { saved: rows.length, failed: results.filter((r) => !r.ok).length, results, note };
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
    if (req.method === "POST" && body.action === "import") {
      return res.status(200).json(await importEntries(body));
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
