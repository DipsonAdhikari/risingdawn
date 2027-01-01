// Donation counting, the ClashPerk import and the CWL bonus picks (api/_lib/donations.js).
const { beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");

const DATA = {}; let CLANS = {};
const dbPath = require.resolve("../api/_lib/db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { db: async (path, opts = {}) => {
  const [table, q = ""] = path.split("?"), list = (DATA[table] ||= []), key = table === "site_settings" ? "key" : "id";
  const eq = [...new URLSearchParams(q)].filter(([, v]) => v.startsWith("eq.")), hit = (r) => eq.every(([k, v]) => String(r[k]) === v.slice(3));
  if (opts.method === "POST") { for (const row of [].concat(opts.body)) { const old = list.find((r) => r[key] === row[key]); old ? Object.assign(old, row) : list.push({ ...row }); } return null; }
  if (opts.method === "DELETE") { DATA[table] = list.filter((r) => !hit(r)); return null; }
  return structuredClone(list.filter(hit));
} } };
const cocPath = require.resolve("../api/_lib/coc"), realCoc = require("../api/_lib/coc");
require.cache[cocPath].exports = { ...realCoc, coc: async (path) => ({ memberList: CLANS[decodeURIComponent(path).split("/")[2]] || [] }) };
const D = require("../api/_lib/donations");
const { DEFAULT_FAMILY } = require("../api/_lib/family");

const A = DEFAULT_FAMILY[0].tag, B = DEFAULT_FAMILY[1].tag, NOW = Date.parse("2027-01-02T10:00:00Z");
const m = (tag, name, donations, donationsReceived) => ({ tag, name, donations, donationsReceived });
const row = (tag) => { const r = DATA.donations.find((x) => x.player_tag === tag && x.season === "2026-12-28"); return [r.given, r.received]; };
beforeEach(() => { for (const k of Object.keys(DATA)) delete DATA[k]; CLANS = {}; });

test("seasons are 28 days; each CWL month uses the last one that ended", () => {
  assert.deepEqual([D.leagueSeason(NOW).id, D.leagueSeason(NOW).end.slice(0, 13)], ["2026-12-28", "2027-01-25T05"]);
  assert.deepEqual(["2027-01", "2027-02", "2027-03"].map((x) => D.bonusSeason(x).id), ["2026-11-30", "2026-12-28", "2027-01-25"]);
  assert.equal(D.monthOf(D.bonusSeason("2027-02")), "2027-02");
});

test("counting: only what is new, across clan changes, and from zero in a new season", async () => {
  CLANS = { [A]: [m("#P1", "Ann", 100, 40)] }; await D.trackDonations(null, NOW);
  CLANS = { [A]: [m("#P1", "Ann", 130, 40)] }; await D.trackDonations(null, NOW);
  assert.deepEqual(row("#P1"), [130, 40]);
  CLANS = { [B]: [m("#P1", "Ann", 5, 0)] }; await D.trackDonations(null, NOW); // changed clan: counters restart
  assert.deepEqual(row("#P1"), [135, 40]);
  CLANS = { [B]: [m("#P1", "Ann", 2, 1)] }; await D.trackDonations(null, NOW + 28 * 864e5);
  assert.deepEqual(row("#P1"), [135, 40], "the old season stays");
  assert.equal(DATA.donations.find((r) => r.season === "2027-01-25").given, 2);
});

const LIST = "Donation Leaderboard for 28 Dec 2026 – 25 Jan 2027\n:Hash:   DON   REC  PLAYER\n:1:  2108   868  Ann     \n:15: ‎  377    56  محمد علي       ‏\n:33:   164     0  Gone Guy \n";
test("a ClashPerk list: season from its dates, tags by name, then the site counts on from it", async () => {
  assert.deepEqual(D.parseLeaderboard(LIST).map((p) => [p.name, p.given, p.received]), [["Ann", 2108, 868], ["محمد علي", 377, 56], ["Gone Guy", 164, 0]]);
  assert.equal(D.seasonInText(LIST).id, "2026-12-28");
  assert.equal(D.seasonInText("30 Nov – 28 Dec 2026").id, "2026-11-30");
  assert.equal(D.seasonInText("no dates"), null);
  CLANS = { [A]: [m("#P1", "Ann", 2000, 800)] };
  assert.deepEqual((await D.importLeaderboard(D.seasonInText(LIST), LIST, null)).unmatched, ["محمد علي", "Gone Guy"]);
  await D.trackDonations(null, NOW);
  assert.deepEqual(row("#P1"), [2108, 868], "the pasted number already includes the game's counter");
  CLANS = { [A]: [m("#P1", "Ann", 2050, 800), m("#P2", "Gone Guy", 170, 3)] }; await D.trackDonations(null, NOW);
  assert.deepEqual([row("#P1"), row("#P2")], [[2158, 868], [170, 3]]);
  assert.equal(DATA.donations.filter((r) => r.name === "Gone Guy").length, 1, "no double entry");
  await D.importLeaderboard(D.seasonInText(LIST), LIST, null);
  assert.deepEqual(row("#P1"), [2158, 868], "importing again never lowers a number");
});

test("bonuses: reps, then donations, then random members only", () => {
  const p = (tag, total, member = true) => ({ tag, name: tag, total, member });
  const players = [p("a", 50), p("b", 900, false), p("rep", 0), p("c", 300), p("d", 0), p("e", 0, false), p("f", 10)];
  const won = D.pickBonuses(players, { total: 5, random: 2, reps: ["rep"] });
  assert.deepEqual(won.slice(0, 3).map((w) => [w.tag, w.why]), [["rep", "rep"], ["b", "donations"], ["c", "donations"]]);
  assert.deepEqual(won.slice(3).map((w) => w.why), ["random", "random"]);
  assert.ok(won.slice(3).every((w) => ["a", "d", "f"].includes(w.tag)));
  const plain = D.pickBonuses(players, { total: 6, random: 0, add: ["f"], out: ["rep"] });
  assert.deepEqual(plain.map((w) => w.why), ["staff", "donations", "donations", "donations", "random"], "random only when nobody with donations is left");
  const keep = [won[3].tag], again = D.pickBonuses(players, { total: 5, random: 2, reps: ["rep"], out: [won[4].tag], keep });
  assert.ok(again.some((w) => w.tag === keep[0]) && !again.some((w) => w.tag === won[4].tag));
  assert.equal(D.pickBonuses(players, { total: 30, random: 0 }).length, 6, "a non-member without donations never gets one");
  assert.deepEqual(D.pickBonuses([p("x", 9, false), p("y", 5, false)], { total: 2, random: 1 }).map((w) => w.why), ["donations", "donations"], "no members left: the next donor gets it");
});

test("the FWA rep role is remembered when someone with it logs in, and forgotten when they lose it", async () => {
  const ctx = (status, ...names) => ({ discord: { status, roles: names.map((name) => ({ id: "1", name })) } }), user = { id: "42", displayName: "Rep" };
  await D.noteRep({ id: "7", username: "x" }, ctx("member", "Member", "Report Team"));
  await D.noteRep(user, ctx("member", "FWA Representative"));
  assert.deepEqual(await D.repRoles(), { 42: "Rep" });
  await D.noteRep(user, ctx("unavailable"));
  assert.deepEqual(await D.repRoles(), { 42: "Rep" }, "Dusk down changes nothing");
  await D.noteRep(user, ctx("member", "Member"));
  assert.deepEqual(await D.repRoles(), {});
});

test("the timer counts every few minutes, records everyone, and notes a failed count", async () => {
  CLANS = { [A]: Array.from({ length: 50 }, (_, i) => m(`#A${i}`, `a${i}`, i + 1, 0)), [B]: Array.from({ length: 70 }, (_, i) => m(`#B${i}`, `b${i}`, 1, 1)) };
  const note = () => DATA.site_settings.find((r) => r.key === "donation_count").value;
  assert.equal(await D.countIfDue(null, NOW), true);
  assert.equal(await D.countIfDue(null, NOW + 2 * 60000), false, "too soon");
  assert.equal(await D.countIfDue(null, NOW + 6 * 60000), true);
  assert.deepEqual([note().players, note().problem, DATA.donations.length], [120, null, 120]);
  assert.equal((await D.publicDonations(null, NOW)).seasons[0].players.length, 100, "the website gets the top 100");
  CLANS = {};
  await D.countIfDue(null, NOW + 12 * 60000);
  assert.equal(note().problem, "clash");
  assert.equal(DATA.donations.length, 120, "a failed count changes nothing");
});

test("two members with the same pasted name: the closest one gets the numbers, nothing is lost", async () => {
  const same = [m("#P1", "Twin", 20, 5), m("#P2", "Twin", 1700, 1100)];
  CLANS = { [A]: same }; await D.trackDonations(null, NOW); // both already have a row of their own
  DATA.donations.push({ id: "2026-12-28|name:Twin", season: "2026-12-28", player_tag: null, name: "Twin", given: 1767, received: 1192, last_given: null, last_received: null, source: "clashperk" });
  await D.trackDonations(null, NOW);
  assert.deepEqual([row("#P1"), row("#P2")], [[20, 5], [1767, 1192]]);
  assert.equal(DATA.donations.length, 2, "the pasted row is merged, not counted twice");
  DATA.donations.push({ id: "x", season: "2026-12-28", player_tag: null, name: "Nobody", given: 9, received: 9, last_given: null, last_received: null, source: "clashperk" });
  await D.trackDonations(null, NOW);
  assert.equal(DATA.donations.length, 3, "a player we can't find stays");
});
