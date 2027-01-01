// GET: this month's CWL wars of our CWL clans, day by day, with every player's attack. Public.
//   ?donations=1 sends the donation ranking and the published bonus winners instead.
//   ?summary=1 sends only each clan's current war without the players (for the home page cards).
const { currentSeason } = require("./_lib/season");
const { currentWars, warsOverview, mainWar } = require("./_lib/cwl-wars");
const { publicDonations } = require("./_lib/donations");

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  try {
    const season = await currentSeason(), query = new URL(req.url, "http://localhost").searchParams;
    if (query.get("donations")) {
      const data = await publicDonations(season);
      res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=3600");
      return res.status(200).json(data);
    }
    const data = season ? warsOverview(season, await currentWars(season)) : { season: null, phase: "none", day: 0, rounds: 7, clans: [] };
    if (query.get("summary")) data.clans = data.clans.map(({ days, ...c }) => ({ ...c, now: mainWar(days) }));
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=600");
    res.status(200).json(data);
  } catch (e) {
    console.error("cwl:", e.message);
    res.status(500).json({ error: "Could not load the CWL wars." });
  }
};
