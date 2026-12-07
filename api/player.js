const { coc, normTag, validTag, enc } = require("./_lib/coc");

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  const tag = normTag(new URL(req.url, "http://localhost").searchParams.get("tag"));
  if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

  try {
    const player = await coc(`/players/${enc(tag)}`);
    if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({
      player: {
        tag: player.tag,
        name: player.name,
        townHall: player.townHallLevel,
        clan: player.clan ? player.clan.name : null,
      },
    });
  } catch {
    return res.status(502).json({ error: "Clash of Clans could not check that player right now. Please try again." });
  }
};
