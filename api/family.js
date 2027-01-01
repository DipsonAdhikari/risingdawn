// Live public info for the home and clans pages:
//   clans   - the FWA family clans, live from the game, with their FWA points (see _lib/points.js)
//   discord - members and people online in our Discord server (from the public invite link, no key needed)
//   events  - special events with their current or next dates (see _lib/calendar.js)
const { coc, enc } = require("./_lib/coc");
const { familyClans } = require("./_lib/family");
const { upcomingEvents } = require("./_lib/calendar");
const { clanPoints, pointsProblem } = require("./_lib/points");

const INVITE = "risingdawn"; // discord.gg/<this>, same as in public/brand.js

let lastDiscord = null; // kept if Discord is briefly unavailable
async function discordCounts() {
  try {
    const r = await fetch(`https://discord.com/api/v10/invites/${INVITE}?with_counts=true`, { signal: AbortSignal.timeout(4000) });
    const d = r.ok ? await r.json() : null;
    if (d && d.approximate_member_count) lastDiscord = { members: d.approximate_member_count, online: d.approximate_presence_count || 0 };
  } catch (e) {
    console.error("discord counts:", e.message);
  }
  return lastDiscord;
}

async function liveClan(c) {
  try {
    const info = await coc(`/clans/${enc(c.tag)}`);
    if (!info) return { ...c, live: false };
    return {
      ...c,
      live: true,
      name: info.name || c.name,
      badge: info.badgeUrls ? info.badgeUrls.large || info.badgeUrls.medium : c.badge || null,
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
}

module.exports = async (req, res) => {
  const now = Date.now(), family = await familyClans();
  const [clans, discord, events, points] = await Promise.all([
    Promise.all(family.map(liveClan)),
    discordCounts(),
    upcomingEvents(now),
    clanPoints(family.map((c) => c.tag), now).catch(() => ({})),
  ]);

  // Public clan info changes slowly: cache for 5 minutes at the edge.
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=86400");
  res.status(200).json({ clans: clans.map((c) => ({ ...c, points: points[c.tag] ?? null })), discord, events, ...(pointsProblem() ? { pointsProblem: pointsProblem() } : {}) });
};
