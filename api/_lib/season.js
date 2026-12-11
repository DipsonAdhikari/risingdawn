// The current CWL season: dates, clan rules, and whether sign-ups are open.
const { db } = require("./db");
const { enc } = require("./coc");
const DEFAULT_CLANS = require("./config");

const MIN_PLAYERS = 15, MAX_PLAYERS = 40;

// Newest published season, or null.
async function currentSeason() {
  const [s] = await db("cwl_seasons?published_at=not.is.null&select=*&order=id.desc&limit=1");
  return s || null;
}

// This month's clans. Falls back to the usual list, so pages still work before the first season.
async function clanList() {
  const s = await currentSeason().catch(() => null);
  return s ? s.clans : DEFAULT_CLANS;
}

// none = nothing published, open, full, closed, spun = the clans are in CWL
function stateOf(s, taken, now = Date.now()) {
  if (!s) return "none";
  if (s.spun_at) return "spun";
  if (s.closed_at || now >= new Date(s.signups_close_at) || now >= endOf(s)) return "closed";
  return s.clans.every((c) => (taken.get(c.tag) || 0) >= c.max) ? "full" : "open";
}

// CWL is finished by the 11th, so a season stops showing on the 12th.
const endOf = (s) => Date.parse(`${s.id}-12T00:00:00Z`);

// Players placed in each clan: Map(clan tag -> count)
async function takenSpots() {
  const taken = new Map();
  for (const r of await db("registrations?assigned_clan=not.is.null&select=assigned_clan")) taken.set(r.assigned_clan, (taken.get(r.assigned_clan) || 0) + 1);
  return taken;
}

const k = (w) => `${w / 1000}k`;
// Why this account can't join this clan, or null if it can.
function ruleProblem(clan, th, weight) {
  if (th < clan.minTh || th > clan.maxTh) {
    const range = clan.minTh === clan.maxTh ? `Town Hall ${clan.minTh}` : clan.minTh <= 1 ? `Town Hall ${clan.maxTh} and below` : `Town Hall ${clan.minTh} to ${clan.maxTh}`;
    return `${clan.name} is for ${range} only.`;
  }
  if ((clan.minWeight || clan.maxWeight) && !weight) return `${clan.name} has a war weight limit, so enter your war weight.`;
  if (clan.minWeight && weight < clan.minWeight) return `${clan.name} needs a war weight of at least ${k(clan.minWeight)}.`;
  if (clan.maxWeight && weight > clan.maxWeight) return `${clan.name} takes a war weight of ${k(clan.maxWeight)} at most.`;
  return null;
}

const rotationsOf = (id) => db(`cwl_rotations?season=eq.${enc(id)}&select=clan_tag,size,players,updated_at`);

// What every visitor may see.
async function publicSeason() {
  const s = await currentSeason();
  if (!s || Date.now() >= endOf(s)) return { state: "none" };
  const taken = await takenSpots(), state = stateOf(s, taken);
  return {
    state,
    id: s.id,
    closeAt: s.signups_close_at, joinBy: s.join_by, spinAt: s.spin_at,
    clans: s.clans.map((c) => ({ ...c, taken: taken.get(c.tag) || 0 })),
    ...(state === "spun" ? { message: s.message || "", rotations: (await rotationsOf(s.id)).map((r) => ({ clan: r.clan_tag, size: r.size, players: r.players })) } : {}),
  };
}

module.exports = { MIN_PLAYERS, MAX_PLAYERS, DEFAULT_CLANS, currentSeason, clanList, stateOf, takenSpots, ruleProblem, rotationsOf, publicSeason };
