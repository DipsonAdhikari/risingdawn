const { coc, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const CLANS = require("./_lib/config");

module.exports = async (req, res) => {
  try {
    const regs = await db("registrations?select=*&assigned_clan=not.is.null");

    const clans = await Promise.all(
      CLANS.map(async (c) => {
        const [info, group] = await Promise.all([
          coc(`/clans/${enc(c.tag)}`),
          coc(`/clans/${enc(c.tag)}/currentwar/leaguegroup`).catch(() => null),
        ]);

        const inClan = new Set(((info && info.memberList) || []).map((m) => m.tag));
        const members = regs
          .filter((r) => r.assigned_clan === c.tag)
          .map((r) => ({
            tag: r.player_tag,
            name: r.name,
            th: r.town_hall,
            weight: r.weight,
            joined: inClan.has(r.player_tag),
          }));

        const weights = members.map((m) => m.weight).filter((w) => w > 0);
        const avgWeight = weights.length
          ? Math.round(weights.reduce((a, b) => a + b, 0) / weights.length)
          : 0;

        return {
          name: (info && info.name) || c.name,
          tag: c.tag,
          badge: info && info.badgeUrls ? info.badgeUrls.medium : null,
          league: info && info.warLeague ? info.warLeague.name : null,
          membersInClan: info ? info.members : 0,
          inCwl: !!group,
          assigned: members.length,
          slots: CLANS.SLOTS,
          joined: members.filter((m) => m.joined).length,
          avgWeight,
          members,
        };
      })
    );

    // Cache for a minute so we don't hammer the Clash API.
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json({ month: new Date().toISOString().slice(0, 7), clans });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
