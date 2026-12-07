const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const body = req.body || {};
    const tag = normTag(body.tag);
    if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

    let weight = body.weight === "" || body.weight == null ? 0 : Number(body.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 400000) {
      return res.status(400).json({ error: "Weight must be a number between 0 and 400000." });
    }

    // Look the player up in the game so name and town hall can't be faked.
    const player = await coc(`/players/${enc(tag)}`);
    if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });

    const row = {
      player_tag: tag,
      name: player.name,
      town_hall: player.townHallLevel,
      weight: Math.round(weight),
    };
    // Upsert so re-registering updates the details but keeps any clan assignment.
    await db("registrations", {
      method: "POST",
      body: row,
      prefer: "resolution=merge-duplicates,return=minimal",
    });

    res.status(200).json({ ok: true, name: player.name, th: player.townHallLevel });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
