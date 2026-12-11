const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const { clanList } = require("./_lib/season");

// Public player lookup: in-game name, Town Hall and clan, plus this month's CWL registration status.
// Registration status is already public on the CWL clan cards, so it is safe to show here.
module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  const tag = normTag(new URL(req.url, "http://localhost").searchParams.get("tag"));
  if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

  try {
    const player = await coc(`/players/${enc(tag)}`);
    if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });

    let registration = null;
    try {
      const rows = await db(`registrations?player_tag=eq.${enc(player.tag)}&select=assigned_clan`);
      if (rows[0]) {
        const clan = rows[0].assigned_clan ? (await clanList()).find((c) => c.tag === rows[0].assigned_clan) : null;
        registration = {
          assignedClan: rows[0].assigned_clan
            ? {
                tag: rows[0].assigned_clan,
                name: clan ? clan.name : rows[0].assigned_clan,
                joined: !!(player.clan && player.clan.tag === rows[0].assigned_clan),
              }
            : null,
        };
      }
    } catch {
      registration = undefined; // database unavailable: status unknown
    }

    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).json({
      player: {
        tag: player.tag,
        name: player.name,
        townHall: player.townHallLevel,
        clan: player.clan ? player.clan.name : null,
        clanTag: player.clan ? player.clan.tag : null,
      },
      registration,
    });
  } catch {
    return res.status(502).json({ error: "Clash of Clans could not check that player right now. Please try again." });
  }
};
