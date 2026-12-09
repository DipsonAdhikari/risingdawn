// Live public info for the Rising Dawn FWA family clans (home page).
const { coc, enc } = require("./_lib/coc");
const FAMILY = require("./_lib/family");

module.exports = async (req, res) => {
  const clans = await Promise.all(
    FAMILY.map(async (c) => {
      try {
        const info = await coc(`/clans/${enc(c.tag)}`);
        if (!info) return { ...c, live: false };
        return {
          ...c,
          live: true,
          name: info.name || c.name,
          badge: info.badgeUrls ? info.badgeUrls.large || info.badgeUrls.medium : null,
          level: info.clanLevel,
          members: info.members,
          capitalHall: info.clanCapital ? info.clanCapital.capitalHallLevel : null,
          warWins: info.warWins,
          warWinStreak: info.warWinStreak,
          warLeague: info.warLeague ? info.warLeague.name : null,
          capitalLeague: info.capitalLeague ? info.capitalLeague.name : null,
          requiredTownhall: info.requiredTownhallLevel || null,
          type: info.type,
        };
      } catch (e) {
        return { ...c, live: false };
      }
    })
  );

  // Public clan info changes slowly: cache for 5 minutes at the edge.
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  res.status(200).json({ clans });
};
