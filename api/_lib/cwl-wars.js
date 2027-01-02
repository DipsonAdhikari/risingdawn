// CWL war results for the Lazy CWL page: for each CWL clan, every day's war with each player's attack.
// Only the season's CWL clans are read, never the FWA clans' normal wars.
// The timer (/api/notify tick) saves them in the cwl_wars table, one row per clan and day, because the
// Clash API drops them when the next CWL starts. If the timer hasn't run lately, /api/cwl reads them itself.
const { db } = require("./db");
const { clanLabels } = require("./season");
const { coc, enc } = require("./coc");
const { pool, cocTime, isThisCwl } = require("./wars");

const MINUTE = 60 * 1000, STALE = 12 * MINUTE;
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

// The parts of a war the page shows, from our side.
function compactWar(war, clanTag) {
  const [us, them] = war.clan?.tag === clanTag ? [war.clan, war.opponent] : [war.opponent, war.clan];
  const enemies = new Map((them?.members || []).map((m) => [m.tag, m]));
  const side = (c) => ({ tag: c?.tag || null, name: c?.name || "?", badge: c?.badgeUrls?.small || null, stars: c?.stars || 0, pct: round1(c?.destructionPercentage), attacks: c?.attacks || 0 });
  return {
    state: war.state, // preparation, inWar, warEnded
    start: new Date(cocTime(war.startTime)).toISOString(),
    end: new Date(cocTime(war.endTime)).toISOString(),
    size: war.teamSize,
    us: side(us), them: side(them),
    players: [...(us?.members || [])].sort((a, b) => a.mapPosition - b.mapPosition).map((m, i) => {
      const a = (m.attacks || [])[0], target = a && enemies.get(a.defenderTag), d = m.bestOpponentAttack;
      return {
        tag: m.tag, name: m.name, th: m.townhallLevel, pos: i + 1,
        attack: a ? { stars: a.stars, pct: round1(a.destructionPercentage), name: target?.name || "?", th: target?.townhallLevel || null } : null,
        defense: d ? { stars: d.stars, pct: round1(d.destructionPercentage) } : null,
      };
    }),
  };
}

// Bonus medal packages the leaders can give out: a number set by the league, double in 30v30, and one
// more for each win. null = the league isn't known (unranked).
const LEAGUES = ["Legend League", ...["Titan", "Champion", "Master", "Crystal", "Gold", "Silver", "Bronze"].flatMap((n) => ["I", "II", "III"].map((d) => `${n} League ${d}`))];
const BONUSES = { Bronze: 1, Silver: 1, Gold: 2, Crystal: 2, Master: 3, Champion: 4, Titan: 5, Legend: 6 };
function bonusCount(league, size, wins) {
  const base = BONUSES[String(league || "").split(" ")[0]];
  return base ? base * (size >= 30 ? 2 : 1) + wins : null;
}

// A new clan stays "Unranked" in the game until its first CWL is over, but all 8 clans of a group are in
// the same league. So for those, use the league most of the other clans have. null = can't tell.
const ranked = (info) => (info?.warLeague?.name && info.warLeague.name !== "Unranked" ? info.warLeague.name : null);
const leagueOf = (tag) => coc(`/clans/${enc(tag)}`).then(ranked).catch(() => null);
async function groupLeague(tag, group) {
  const own = await leagueOf(tag);
  if (own) return own;
  const count = new Map();
  for (const name of await Promise.all((group.clans || []).filter((c) => c.tag !== tag).map((c) => leagueOf(c.tag)))) if (name) count.set(name, (count.get(name) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

const rowId = (season, tag, day) => `${season}|${tag}|${day}`;
const isDone = (rows) => rows.length > 0 && rows.length >= rows[0].rounds && rows.every((r) => r.war.state === "warEnded");

// Reads what changed for one clan. saved: its rows so far. Returns the new or updated rows.
async function readClanWars(season, clan, saved) {
  if (isDone(saved)) return [];
  const group = await coc(`/clans/${enc(clan.tag)}/currentwar/leaguegroup`).catch(() => null);
  // Last month's group can still be there, so it must be this season's.
  if (!isThisCwl(group, season.id) || !Array.isArray(group.rounds)) return [];
  const byDay = new Map(saved.map((r) => [r.day, r])), out = [];
  for (const [i, round] of group.rounds.entries()) {
    const day = i + 1, old = byDay.get(day), tags = (round.warTags || []).filter((t) => t && t !== "#0");
    if (!tags.length || (old && old.war.state === "warEnded")) continue;
    for (const warTag of old ? [old.war_tag] : tags) {
      const w = await coc(`/clanwarleagues/wars/${enc(warTag)}`).catch(() => null);
      if (!w || (w.clan?.tag !== clan.tag && w.opponent?.tag !== clan.tag)) continue;
      out.push({ id: rowId(season.id, clan.tag, day), season: season.id, clan_tag: clan.tag, day, rounds: group.rounds.length, war_tag: warTag,
        war: compactWar(w, clan.tag), updated_at: new Date().toISOString() });
      break;
    }
  }
  // The league this CWL is played in. Kept from the first read, because the clan moves up or down afterwards.
  if (out.length) {
    const league = saved.find((r) => r.war.league)?.war.league || (await groupLeague(clan.tag, group));
    for (const r of out) r.war.league = league;
  }
  return out;
}

const savedWars = (id) => db(`cwl_wars?season=eq.${enc(id)}&select=*&order=day`);
// CWL is finished by the 11th, and can't start before the 1st.
const inSeason = (season, now) => now >= Date.parse(`${season.id}-01T00:00:00Z`) && now < Date.parse(`${season.id}-13T00:00:00Z`);

// Brings the saved wars up to date. Returns all rows of the season.
async function refreshWars(season, { now = Date.now(), saved } = {}) {
  const rows = saved || (await savedWars(season.id));
  if (!inSeason(season, now)) return rows;
  const all = new Map(rows.map((r) => [r.id, r])), fresh = [];
  await pool(season.clans, 4, async (clan) => {
    fresh.push(...(await readClanWars(season, clan, rows.filter((r) => r.clan_tag === clan.tag))));
  });
  for (const r of fresh) all.set(r.id, r);
  if (fresh.length) {
    await db("cwl_wars", { method: "POST", body: fresh, prefer: "resolution=merge-duplicates,return=minimal" })
      .catch((e) => console.error("save cwl wars:", e.message)); // still shown, just not kept
  }
  return [...all.values()];
}

// For the public page. Reads the database, and the game only when the saved data is old.
const memory = { id: null, at: 0, rows: [] };
async function currentWars(season, now = Date.now()) {
  if (memory.id === season.id && now - memory.at < MINUTE) return memory.rows;
  let rows = await savedWars(season.id).catch((e) => { console.error("cwl wars:", e.message); return memory.id === season.id ? memory.rows : []; });
  const finished = season.clans.every((c) => isDone(rows.filter((r) => r.clan_tag === c.tag)));
  const newest = Math.max(0, ...rows.map((r) => Date.parse(r.updated_at)));
  if (!finished && now - newest > STALE) rows = await refreshWars(season, { now, saved: rows });
  Object.assign(memory, { id: season.id, at: now, rows });
  return rows;
}

const outcome = ({ us, them, state }) => state !== "warEnded" ? null
  : us.stars !== them.stars ? (us.stars > them.stars ? "win" : "loss") : us.pct !== them.pct ? (us.pct > them.pct ? "win" : "loss") : "draw";

// What /api/cwl sends. day/phase: what most of the page is about right now.
function warsOverview(season, rows) {
  const clans = season.clans.map((c) => {
    const days = rows.filter((r) => r.clan_tag === c.tag).sort((a, b) => a.day - b.day).map((r) => ({ day: r.day, result: outcome(r.war), ...r.war }));
    const count = (k) => days.filter((d) => d.result === k).length;
    const league = days.find((d) => d.league)?.league || null, wins = count("win");
    return { tag: c.tag, name: c.name, size: c.size, lazy: c.lazy !== false, league, expected: league ? null : c.expect || null,
      bonuses: days.length ? bonusCount(league || c.expect, days[0].size, wins) : null, rounds: rows.find((r) => r.clan_tag === c.tag)?.rounds || 7, days,
      wins, losses: count("loss"), draws: count("draw"), stars: days.reduce((a, d) => a + d.us.stars, 0) };
  });
  const labels = clanLabels(season, Object.fromEntries(clans.map((c) => [c.tag, c.league])));
  for (const c of clans) c.label = labels[c.tag]?.label || null;
  const days = clans.flatMap((c) => c.days), last = (state) => Math.max(0, ...days.filter((d) => d.state === state).map((d) => d.day));
  const phase = !days.length ? "none" : last("inWar") ? "war" : last("preparation") ? "preparation" : "ended";
  return { season: season.id, phase, day: phase === "war" ? last("inWar") : phase === "preparation" ? last("preparation") : last("warEnded"),
    rounds: Math.max(7, ...clans.map((c) => c.rounds)), clans };
}

// The war a clan's home page card shows: being fought, else coming up, else the last one. null = none.
function mainWar(days) {
  const d = days.find((x) => x.state === "inWar") || days.find((x) => x.state === "preparation") || days[days.length - 1];
  if (!d) return null;
  const { players, ...rest } = d;
  return rest;
}

module.exports = { LEAGUES, bonusCount, mainWar, compactWar, refreshWars, currentWars, warsOverview, inSeason, memory };
