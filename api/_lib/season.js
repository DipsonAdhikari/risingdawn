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

// The warning for staff when clans can't fill their war, in the last 24 hours before the spin. null = no warning.
// There are two: one from 24 hours before, one from 12 hours before.
const HOUR = 3600 * 1000;
function shortAlert(s, taken, now = Date.now()) {
  const left = s ? new Date(s.spin_at) - now : 0;
  if (!s || s.spun_at || left <= 0 || left > 24 * HOUR) return null;
  const short = s.clans.filter((c) => (taken.get(c.tag) || 0) < c.size);
  if (!short.length) return null;
  const hours = Math.max(1, Math.round(left / HOUR)), from = left > 12 * HOUR ? 24 : 12, spin = +new Date(s.spin_at);
  const lines = short.slice(0, 25).map((c) => `${c.name}: ${taken.get(c.tag) || 0} of ${c.size} players (${c.size - (taken.get(c.tag) || 0)} more needed)`);
  if (short.length > 25) lines.push(`and ${short.length - 25} more`);
  return {
    key: `${from}h|${new Date(spin).toISOString()}`,
    title: `⚠️ CWL spin in ${hours} hour${hours === 1 ? "" : "s"}: ${short.length === 1 ? `${short[0].name} doesn't` : `${short.length} clans don't`} have enough players`,
    body: lines.join("\n") + "\n\nYou might need to search for players or add your own filler accounts.",
    expiresAt: new Date(from === 24 ? spin - 12 * HOUR : spin).toISOString(),
  };
}

const k = (w) => `${w / 1000}k`;
// Why this account can't join this clan, or null if it can.
function ruleProblem(clan, th, weight) {
  if (th < clan.minTh || th > clan.maxTh) {
    const range = clan.minTh === clan.maxTh ? `Town Hall ${clan.minTh}` : clan.minTh <= 1 ? `Town Hall ${clan.maxTh} and below` : `Town Hall ${clan.minTh} to ${clan.maxTh}`;
    return `${clan.name} is for ${range} only.`;
  }
  if ((clan.minWeight || clan.maxWeight) && !weight) return `${clan.name} checks war weight, so enter your war weight.`;
  if (clan.minWeight && weight < clan.minWeight) return `${clan.name} needs a war weight of at least ${k(clan.minWeight)}.`;
  if (clan.maxWeight && weight > clan.maxWeight) return `${clan.name} takes a war weight of ${k(clan.maxWeight)} at most.`;
  return null;
}

const rotationsOf = (id) => db(`cwl_rotations?season=eq.${enc(id)}&select=clan_tag,size,players,updated_at`);

// What every visitor may see.
// ---------- League names with a letter ----------
// "Champion League 2A", "2B", "2C": the clans planned for the same league, in the order staff keep them in Season.
// Planned = the league staff expected, or the clan's own one. If the game put the clan somewhere else, the name stays
// and the real league is added: "Champion League 3A (now Champion League 2)". A clan alone in its league has no letter.
// leagues: { "#TAG": "Champion League II" }, used when the spin tracker hasn't seen the clan yet.
// Returns { "#TAG": { label, code } }; code is short, for Excel tabs: "Champion 3A".
const ROMAN = { I: "1", II: "2", III: "3" };
const numbered = (league) => league.replace(/ (I{1,3})$/, (_, n) => ` ${ROMAN[n]}`);
function clanLabels(season, leagues = {}) {
  const rows = season.clans.map((c) => {
    const real = [season.spin?.[c.tag]?.league, leagues[c.tag]].find((l) => l && l !== "Unranked") || null;
    return { tag: c.tag, real, plan: c.expect || real };
  });
  const sure = rows.every((r) => r.plan), out = {}; // letters only when every clan's league is known, so they don't shift
  for (const r of rows) {
    if (!r.plan) continue;
    const same = rows.filter((x) => x.plan === r.plan), name = numbered(r.plan), letter = sure && same.length > 1 ? String.fromCharCode(65 + same.indexOf(r)) : "";
    const full = name + (letter && !/\d$/.test(name) ? " " : "") + letter;
    out[r.tag] = { label: full + (!r.real ? " (expected)" : r.real !== r.plan ? ` (now ${numbered(r.real)})` : ""), code: full.replace(" League", "") };
  }
  return out;
}

// The same, with the leagues saved with this season's CWL wars.
async function seasonLabels(season) {
  const rows = await db(`cwl_wars?season=eq.${enc(season.id)}&select=clan_tag,league:war->>league`).catch(() => []);
  return clanLabels(season, Object.fromEntries((rows || []).filter((r) => r.league).map((r) => [r.clan_tag, r.league])));
}

async function publicSeason() {
  const [s, taken] = await Promise.all([currentSeason(), takenSpots()]);
  if (!s || Date.now() >= endOf(s)) return { state: "none" };
  const state = stateOf(s, taken);
  const labels = await seasonLabels(s);
  return {
    state,
    id: s.id,
    closeAt: s.signups_close_at, joinBy: s.join_by, spinAt: s.spin_at,
    clans: s.clans.map((c) => ({ ...c, ...labels[c.tag], taken: taken.get(c.tag) || 0 })),
    ...(state === "spun" ? { message: s.message || "", rotations: (await rotationsOf(s.id)).map((r) => ({ clan: r.clan_tag, size: r.size, players: r.players })) } : {}),
  };
}

module.exports = { clanLabels, seasonLabels, MIN_PLAYERS, MAX_PLAYERS, DEFAULT_CLANS, currentSeason, clanList, stateOf, takenSpots, ruleProblem, rotationsOf, publicSeason, shortAlert };
