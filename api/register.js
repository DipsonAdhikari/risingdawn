const { coc, verifyPlayerToken, normTag, validTag, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const { readSession } = require("./_lib/auth");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  res.setHeader("Cache-Control", "no-store");
  try {
    const body = req.body || {};
    const tag = normTag(body.tag);
    if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

    const method = body.method;
    const discord = method === "discord" ? readSession(req) : null;
    if (method !== "guest" && method !== "discord") {
      return res.status(400).json({ error: "Choose Discord registration or guest verification." });
    }
    if (method === "discord" && !discord) {
      return res.status(401).json({ error: "Sign in with Discord before registering." });
    }

    let weight = body.weight === "" || body.weight == null ? 0 : Number(body.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 400000) {
      return res.status(400).json({ error: "Weight must be a number between 0 and 400000." });
    }

    // Look the player up in the game so name and town hall can't be faked.
    const player = await coc(`/players/${enc(tag)}`);
    if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });

    let ownershipVerifiedAt = null;
    if (method === "guest") {
      const token = String(body.apiToken || "").trim();
      if (!token || token.length > 128) {
        return res.status(400).json({ error: "Enter the in-game API token for this player." });
      }
      let verification;
      try {
        verification = await verifyPlayerToken(tag, token);
      } catch (e) {
        if (e.status === 403) {
          return res.status(403).json({ error: "Clash token verification is unavailable for this API key. Sign in with Discord or ask the site admin to enable the verify-token endpoint." });
        }
        if (e.status === 401) {
          return res.status(502).json({ error: "The site's Clash API credentials were rejected." });
        }
        if (e.status === 429) {
          return res.status(503).json({ error: "Clash API is busy. Please wait a moment and try again." });
        }
        throw e;
      }
      if (verification.status === "invalid") {
        return res.status(400).json({ error: "That in-game API token does not match this player. Check the tag and token, then try again." });
      }
      if (verification.status !== "ok") {
        return res.status(502).json({ error: "Clash of Clans could not confirm ownership. Please try again or sign in with Discord." });
      }
      ownershipVerifiedAt = new Date().toISOString();
    }

    const row = {
      player_tag: tag,
      name: player.name,
      town_hall: player.townHallLevel,
      weight: Math.round(weight),
      discord: discord ? discord.username : null,
      discord_id: discord ? discord.id : null,
      auth_method: method,
      ownership_verified_at: ownershipVerifiedAt,
    };
    // Upsert so re-registering updates the details but keeps any clan assignment.
    await db("registrations", {
      method: "POST",
      body: row,
      prefer: "resolution=merge-duplicates,return=minimal",
    });

    res.status(200).json({ ok: true, name: player.name, th: player.townHallLevel, method });
  } catch (e) {
    if (/Database \d+:/i.test(e.message || "") && /(discord_id|auth_method|ownership_verified_at|discord)/i.test(e.message || "")) {
      return res.status(500).json({ error: "The registration database needs the latest schema.sql migration." });
    }
    if (e.status === 403) {
      return res.status(502).json({ error: "Clash of Clans could not load this player. Check the API key's IP and endpoint access." });
    }
    if (e.status === 429) {
      return res.status(503).json({ error: "Clash API is busy. Please wait a moment and try again." });
    }
    res.status(500).json({ error: "Registration could not be saved. Please try again." });
  }
};
