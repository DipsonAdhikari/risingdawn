// Donations given and received, per Clash league season, and the CWL bonus picks made from them.
// The timer (/api/notify tick) reads every FWA and CWL clan every 6 minutes. The game sets a player's counters
// back to 0 when the season ends or they change clan, so we add up what is new since the last read.
// Seasons from before the site tracked them can be pasted from the ClashPerk leaderboard (staff panel, Bonuses tab).
const crypto = require("node:crypto");
const { db } = require("./db");
const { coc, enc, normTag, validTag } = require("./coc");
const { pool } = require("./wars");
const { familyClans } = require("./family");
const { readSetting, saveSetting } = require("./settings");

// League seasons are 28 days and end on a Monday at 05:00 UTC (counted from 6 October 2025).
const DAY = 86400000, LENGTH = 28 * DAY, FIRST = Date.UTC(2025, 9, 6, 5);
const dateId = (ms) => new Date(ms).toISOString().slice(0, 10);
const at = (n) => ({ id: dateId(FIRST + n * LENGTH), start: new Date(FIRST + n * LENGTH).toISOString(), end: new Date(FIRST + (n + 1) * LENGTH).toISOString() });
const leagueSeason = (now = Date.now(), back = 0) => at(Math.floor((now - FIRST) / LENGTH) - back);
// The season a month's CWL bonuses use: the last one that has ended when that CWL starts.
const bonusSeason = (month) => leagueSeason(Date.parse(`${month}-02T00:00:00Z`), 1);
// The month whose bonuses use this season, or null (there are 13 seasons in 12 months).
function monthOf(season) {
  const end = new Date(season.end), month = (add) => new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + add, 1)).toISOString().slice(0, 7);
  return [month(0), month(1)].find((m) => bonusSeason(m).id === season.id) || null;
}

// Every player of a season. The database sends at most 1000 rows at a time, so read it in pages.
async function rowsOf(id) {
  const out = [];
  for (;;) {
    const page = await db(`donations?season=eq.${enc(id)}&select=*&order=id&limit=1000&offset=${out.length}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

// What is new since the last read of a counter. Lower than before = it was set back to 0 in between.
const added = (now, last) => (last === undefined || now < last ? now : now - last);
// The season's total after a read. A pasted ClashPerk number (never read yet) already includes the game's counter.
const sum = (row, k, now, last) => (row && row[`last_${k}`] === null ? Math.max(row[k], now) : (row?.[k] || 0) + added(now, last?.[`last_${k}`] ?? undefined));
const plain = (name) => String(name || "").normalize("NFKC").replace(/[\p{Cf}\p{Cc}\s]/gu, "").toLowerCase();

// Which of our members a pasted name belongs to. Several with the same name: the one whose own counters are closest.
function memberFor(p, members) {
  const off = (m) => Math.abs((m.donations || 0) - p.given) + Math.abs((m.donationsReceived || 0) - p.received);
  return members.filter((m) => plain(m.name) === plain(p.name)).sort((a, b) => off(a) - off(b))[0] || null;
}
// Pasted players without a tag -> Map(tag of the member they turned out to be -> their row).
function matchNamed(rows, members) {
  const out = new Map();
  for (const r of rows) { const m = !r.player_tag && memberFor(r, members); if (m && !out.has(m.tag)) out.set(m.tag, r); }
  return out;
}

// Adds one read of the clans to the season's rows. Returns the rows that changed.
function countDonations(season, members, rows, before = []) {
  const have = new Map(rows.filter((r) => r.player_tag).map((r) => [r.player_tag, r])), old = new Map(before.map((r) => [r.player_tag, r])), out = [];
  const named = matchNamed(rows, members);
  for (const m of members) {
    const own = have.get(m.tag), pasted = named.get(m.tag);
    const row = own && pasted ? { ...own, given: Math.max(own.given, pasted.given), received: Math.max(own.received, pasted.received) } : own || pasted, last = row || old.get(m.tag), g = m.donations || 0, r = m.donationsReceived || 0;
    const next = {
      id: `${season.id}|${m.tag}`, season: season.id, player_tag: m.tag, name: m.name, clan_tag: m.clan,
      given: sum(row, "given", g, last), received: sum(row, "received", r, last),
      last_given: g, last_received: r, source: "site",
    };
    if (!own || pasted || ["name", "clan_tag", "last_given", "last_received"].some((k) => row[k] !== next[k])) out.push({ ...next, updated_at: new Date().toISOString() });
  }
  return out;
}

async function readMembers(clans) {
  const members = new Map();
  await pool(clans, 5, async (c) => {
    const info = await coc(`/clans/${enc(c.tag)}`).catch(() => null);
    for (const m of (info && info.memberList) || []) members.set(m.tag, { ...m, clan: c.tag });
  });
  return [...members.values()];
}
const allClans = async (cwl) => [...new Map([...(await familyClans()), ...((cwl && cwl.clans) || [])].map((c) => [c.tag, c])).values()];

async function trackDonations(cwl, now = Date.now()) {
  const season = leagueSeason(now), [rows, members] = await Promise.all([rowsOf(season.id), allClans(cwl).then(readMembers)]);
  if (!members.length) throw new Error("no clan could be read");
  // Last season's counters are only needed for players who have no row in this season yet.
  const known = new Set(rows.map((r) => r.player_tag)), before = members.some((m) => !known.has(m.tag)) ? await rowsOf(leagueSeason(now, 1).id) : [];
  const fresh = countDonations(season, members, rows, before);
  if (fresh.length) await db("donations", { method: "POST", body: fresh, prefer: "resolution=merge-duplicates,return=minimal" });
  // Only the pasted rows that were added to a member's own row above.
  for (const r of matchNamed(rows, members).values()) await db(`donations?id=eq.${enc(r.id)}`, { method: "DELETE" });
  return members.length;
}

// Called on every run of the timer (each 2 minutes): counts when the last count is long enough ago, and notes how it went.
const EVERY = 5 * 60000; // in practice every 6 minutes
async function countIfDue(cwl, now = Date.now()) {
  const last = await readSetting("donation_count");
  if (last && now - Date.parse(last.at) < EVERY) return false;
  const note = { at: new Date(now).toISOString(), players: 0, problem: null };
  try { note.players = await trackDonations(cwl, now); }
  catch (e) {
    console.error("donations:", e.message);
    note.problem = /^Database/.test(e.message) ? "database" : /no clan/.test(e.message) ? "clash" : "other";
  }
  await saveSetting("donation_count", note);
  return true;
}

// ---------- ClashPerk leaderboard, pasted ----------
// ":2: 17858 16589  Dipson" (also "2. 17858 16589 Dipson"). A player tag anywhere in the line is used if there is one.
function parseLeaderboard(text) {
  const out = [];
  for (const line of String(text || "").slice(0, 200000).split(/\r?\n/)) {
    const m = /^[\s\p{Cf}]*(?::?\d+[:.)]+)?[\s\p{Cf}]*(\d+)\s+(\d+)\s+(.+)$/u.exec(line.replace(/[`*|](?=\s|$)/g, " "));
    if (!m) continue;
    const tag = /#[0289PYLQGRJCUV]{4,}/i.exec(m[3]), name = m[3].replace(tag ? tag[0] : "", "").replace(/[\p{Cf}]/gu, "").trim().slice(0, 40);
    if (name || tag) out.push({ name: name || tag[0], given: Number(m[1]), received: Number(m[2]), tag: tag ? normTag(tag[0]) : null });
  }
  return out.slice(0, 1000);
}

// "30 Nov – 28 Dec 2026" above or below the list: the season that ends on that last date. null = no dates, or not a season.
function seasonInText(text) {
  const m = /[–—-]\s*(\d{1,2}) ([A-Z][a-z]{2})[a-z]* (20\d\d)/.exec(String(text || "")), end = m && Date.parse(`${m[1]} ${m[2]} ${m[3]} 05:00 UTC`);
  return end && (end - FIRST) % LENGTH === 0 ? leagueSeason(end, 1) : null;
}

// Numbers never go down for players the site already counts itself, so the list can also be this season's starting point.
// The list only has names, so find each player's tag among our members and sign-ups. Two players with the same name: no match.
async function importLeaderboard(season, text, cwl) {
  const list = parseLeaderboard(text);
  if (!list.length) return null;
  const [members, regs, old] = await Promise.all([readMembers(await allClans(cwl)), db("registrations?select=player_tag,name"), rowsOf(season.id)]);
  const mine = new Map(old.filter((r) => r.source === "site").map((r) => [r.player_tag, r]));
  const byName = new Map();
  for (const [tag, name] of [...members.map((m) => [m.tag, m.name]), ...regs.map((r) => [r.player_tag, r.name])]) {
    const k = plain(name); byName.set(k, (byName.get(k) || new Set()).add(tag));
  }
  const rows = new Map();
  for (const p of list) {
    const found = byName.get(plain(p.name)), tag = p.tag && validTag(p.tag) ? p.tag : found && found.size === 1 ? [...found][0]
      : season.id === leagueSeason().id ? memberFor(p, members)?.tag || null : null; // same name twice: only this season's counters can tell them apart
    const id = `${season.id}|${tag || `name:${p.name}`}`;
    const have = (tag && mine.get(tag)) || { id, season: season.id, player_tag: tag, name: p.name, clan_tag: null, given: 0, received: 0, last_given: null, last_received: null, source: "clashperk" };
    rows.set(id, { ...have, given: Math.max(have.given, p.given), received: Math.max(have.received, p.received), updated_at: new Date().toISOString() });
  }
  await db(`donations?season=eq.${enc(season.id)}&source=eq.clashperk`, { method: "DELETE" });
  await db("donations", { method: "POST", body: [...rows.values()], prefer: "resolution=merge-duplicates,return=minimal" });
  return { players: rows.size, unmatched: [...rows.values()].filter((r) => !r.player_tag).map((r) => r.name) };
}

const ranked = (rows) => rows.map((r) => ({ tag: r.player_tag, clan: r.clan_tag, name: r.name, given: r.given, received: r.received, total: r.given + r.received }))
  .filter((r) => r.total > 0).sort((a, b) => b.total - a.total || b.given - a.given || a.name.localeCompare(b.name));

// ---------- Bonuses ----------
// 1. FWA representatives, 2. most donations given + received, 3. random players with the Member role.
// Random is used when nobody with donations is left, or for the number of spots staff set aside for it (random).
// players: [{ tag, name, member, total }]. add: chosen by staff, they come first. out: left out by staff. keep: earlier random picks that stay.
function pickBonuses(players, { total, random, reps = [], add = [], out = [], keep = [] }) {
  const left = players.filter((p) => !out.includes(p.tag)), won = [];
  const take = (list, n, why) => { for (const p of list.slice(0, Math.max(0, n))) { won.push({ tag: p.tag, name: p.name, why, ...(why === "donations" ? { total: p.total } : {}) }); left.splice(left.indexOf(p), 1); } };
  const most = (a, b) => b.total - a.total;
  take(left.filter((p) => add.includes(p.tag)), total, "staff");
  take(left.filter((p) => reps.includes(p.tag)).sort(most), total - won.length, "rep");
  take(left.filter((p) => p.total > 0).sort(most), total - won.length - random, "donations");
  const pot = left.filter((p) => p.member), order = pot.map((p) => [keep.includes(p.tag) ? -1 : crypto.randomInt(2 ** 40), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  take(order, total - won.length, "random");
  take(left.filter((p) => p.total > 0).sort(most), total - won.length, "donations"); // not enough members to draw from
  return won;
}

const savedBonuses = async (month) => { const b = await readSetting("bonuses"); return b && b.month === month ? b : { month, public: false, clans: {} }; };
const savedReps = async () => { const r = await readSetting("fwa_reps"); return Array.isArray(r) ? r : []; };

// Dusk only tells us the Discord roles of the person who is logged in, so remember who has the FWA rep role
// when they use the site. Staff see them as suggestions. Role names: env DUSK_REP_ROLES, or any "FWA rep..." role.
async function noteRep(user, context) {
  const d = context?.discord;
  if (!d || d.status !== "member" || !Array.isArray(d.roles)) return; // Dusk down or unsure: keep what we know
  const wanted = String(process.env.DUSK_REP_ROLES || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const has = d.roles.some((r) => wanted.length ? wanted.includes(String(r.id)) || wanted.includes(String(r.name).trim().toLowerCase()) : /\bfwa[\s_-]*rep/i.test(r.name));
  const seen = (await readSetting("rep_roles")) || {};
  if (has === !!seen[user.id]) return;
  if (has) seen[user.id] = String(user.displayName || user.username || "").slice(0, 64) || "?"; else delete seen[user.id];
  await saveSetting("rep_roles", seen);
}
const repRoles = async () => (await readSetting("rep_roles")) || {};

// What everyone can see on the Lazy CWL page: the top 100. Everyone is recorded: staff see the full list, and the bonuses use it.
const TOP = 100;
async function publicDonations(cwl, now = Date.now()) {
  const month = cwl ? cwl.id : new Date(now).toISOString().slice(0, 7), use = bonusSeason(month).id;
  const seasons = await Promise.all([0, 1, 2].map(async (back) => { const s = leagueSeason(now, back); return { ...s, month: monthOf(s), live: !back, players: ranked(await rowsOf(s.id)).slice(0, TOP).map(({ tag, clan, ...p }) => p) }; }));
  const [bonuses, counted] = await Promise.all([savedBonuses(month), readSetting("donation_count")]);
  return { month, use, counted, seasons: seasons.filter((s) => s.players.length), winners: bonuses.public ? cwl.clans.filter((c) => bonuses.clans[c.tag]?.list.length)
    .map((c) => ({ tag: c.tag, name: c.name, list: bonuses.clans[c.tag].list.map(({ name, why }) => ({ name, why })) })) : [] };
}

module.exports = { noteRep, repRoles, leagueSeason, bonusSeason, monthOf, rowsOf, countDonations, trackDonations, countIfDue, parseLeaderboard, seasonInText, importLeaderboard, ranked, pickBonuses, savedBonuses, savedReps, saveSetting, publicDonations };
