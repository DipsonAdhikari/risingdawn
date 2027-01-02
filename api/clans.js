const { coc, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const { isThisCwl, groupNote } = require("./_lib/wars");
const { currentWars, warsOverview } = require("./_lib/cwl-wars");
const { DEFAULT_CLANS, currentSeason, clanLabels } = require("./_lib/season");

module.exports = async (req, res) => {
  try {
    // All sign-ups (assigned or not) so we can tell who in a clan has registered.
    const [regs, season] = await Promise.all([db("registrations?select=*"), currentSeason().catch(() => null)]);
    const CLANS = season ? season.clans : DEFAULT_CLANS, month = season ? season.id : new Date().toISOString().slice(0, 7);
    // The league of this CWL: the real one once the wars are read, before that the one staff expect.
    const overview = season ? warsOverview(season, await currentWars(season).catch(() => [])).clans : [];
    const leagues = new Map(overview.map((c) => [c.tag, c]));
    const regMap = new Map(regs.map((r) => [r.player_tag, r]));

    const clans = await Promise.all(
      CLANS.map(async (c) => {
        let failed = null;
        const [info, latest] = await Promise.all([
          coc(`/clans/${enc(c.tag)}`),
          coc(`/clans/${enc(c.tag)}/currentwar/leaguegroup`).catch((e) => { failed = `HTTP ${e.status || "error"}`; return null; }),
        ]);

        // Last month's group stays in the game until the clan spins again: that isn't "in CWL".
        const group = isThisCwl(latest, month) ? latest : null;
        const memberList = (info && info.memberList) || [];
        const inClan = new Set(memberList.map((m) => m.tag));

        // CWL lineup = the players the clan entered into the league group.
        // Only exists while a CWL is running (null otherwise).
        let lineup = null;
        if (group) {
          const g = (group.clans || []).find((x) => x.tag === c.tag);
          lineup = new Set(((g && g.members) || []).map((m) => m.tag));
        }

        const rows = [];

        // 1) Everyone currently in the clan
        for (const m of memberList) {
          const r = regMap.get(m.tag);
          rows.push({
            tag: m.tag,
            name: m.name,
            th: m.townHallLevel,
            role: m.role,
            weight: r ? r.weight : 0,
            inClan: true,
            registered: !!r,
            assignedHere: !!r && r.assigned_clan === c.tag,
            assignedElsewhere: !!r && !!r.assigned_clan && r.assigned_clan !== c.tag,
            inLineup: lineup ? lineup.has(m.tag) : null,
          });
        }

        // 2) Players assigned to this clan who haven't joined it yet
        for (const r of regs) {
          if (r.assigned_clan === c.tag && !inClan.has(r.player_tag)) {
            rows.push({
              tag: r.player_tag,
              name: r.name,
              th: r.town_hall,
              role: null,
              weight: r.weight,
              inClan: false,
              registered: true,
              assignedHere: true,
              assignedElsewhere: false,
              inLineup: lineup ? lineup.has(r.player_tag) : null,
            });
          }
        }

        // Assigned first, then registered, then unregistered; higher TH first.
        const rank = (x) => (x.assignedHere ? 0 : x.registered ? 1 : 2);
        rows.sort((a, b) => rank(a) - rank(b) || b.th - a.th || a.name.localeCompare(b.name));

        const assigned = rows.filter((x) => x.assignedHere);
        // Average of the heaviest 15 (or 30) placed players: the war size, without the spares.
        const weights = assigned.map((x) => x.weight).filter((w) => w > 0).sort((a, b) => b - a).slice(0, c.size);

        return {
          name: (info && info.name) || c.name,
          tag: c.tag,
          badge: info && info.badgeUrls ? info.badgeUrls.medium : null,
          league: leagues.get(c.tag)?.league || (info && info.warLeague ? info.warLeague.name : null),
          cwlGroup: failed || groupNote(latest), // what the game says, to check problems
          expected: leagues.get(c.tag)?.expected || null, // only counts while the league is "Unranked"
          membersInClan: info ? info.members : 0,
          inCwl: !!group,
          assigned: assigned.length,
          slots: c.max,
          rules: { size: c.size, minTh: c.minTh, maxTh: c.maxTh, minWeight: c.minWeight || null, maxWeight: c.maxWeight || null, lazy: c.lazy !== false },
          joined: assigned.filter((x) => x.inClan).length,
          unregistered: rows.filter((x) => !x.registered).length,
          lineupSize: lineup ? lineup.size : null,
          avgWeight: weights.length
            ? Math.round(weights.reduce((a, b) => a + b, 0) / weights.length)
            : 0,
          members: rows,
        };
      })
    );

    // Cache for a minute so we don't hammer the Clash API.
    // "Champion League 2A": the league with a letter (see clanLabels).
    const labels = clanLabels({ clans: CLANS, spin: season && season.spin }, Object.fromEntries(clans.map((c) => [c.tag, c.league])));
    for (const c of clans) Object.assign(c, labels[c.tag]);
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=3600");
    res.status(200).json({ month: new Date().toISOString().slice(0, 7), clans });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
