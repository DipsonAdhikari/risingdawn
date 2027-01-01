// CWL war results (api/_lib/cwl-wars.js), special event dates (calendar.js) and the staff lists for
// FWA clans and events. Uses an in-memory database and a fake Clash API.
const { beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");

const DATA = {};
const LEAGUE = {};
let DOWN = false, GROUP = null, WARS = {}, CALLS = [];
const dbPath = require.resolve("../api/_lib/db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { db: async (path, opts = {}) => {
  const [table, q = ""] = path.split("?");
  if (DOWN) throw new Error(`Database 404: ${table}`);
  const key = table === "site_settings" ? "key" : "id", list = (DATA[table] ||= []);
  if (opts.method === "POST") {
    for (const row of [].concat(opts.body)) { const old = list.find((r) => r[key] && r[key] === row[key]); old ? Object.assign(old, row) : list.push({ ...row }); }
    return null;
  }
  const eq = [...new URLSearchParams(q)].filter(([, v]) => v.startsWith("eq."));
  return structuredClone(list.filter((r) => eq.every(([k, v]) => String(r[k]) === v.slice(3))));
} } };
const cocPath = require.resolve("../api/_lib/coc");
const realCoc = require("../api/_lib/coc");
require.cache[cocPath].exports = { ...realCoc, coc: async (path) => {
  path = decodeURIComponent(path); CALLS.push(path);
  if (path.endsWith("/leaguegroup")) return GROUP;
  if (path.startsWith("/clanwarleagues/wars/")) return WARS[path.split("/").pop()] || null;
  const tag = path.split("/")[2];
  if (LEAGUE[tag]) return { tag, name: tag, warLeague: { name: LEAGUE[tag] } };
  return tag === "#Y0Y0Y0" ? null : { tag, name: `Clan ${tag}`, badgeUrls: {} };
} };
process.env.SESSION_SECRET = "synthetic-session-secret-for-local-tests-only-000000";

const { bonusCount, refreshWars, currentWars, warsOverview, memory } = require("../api/_lib/cwl-wars");
const { nextRun, DEFAULT_EVENTS } = require("../api/_lib/calendar");
const { familyTags, DEFAULT_FAMILY } = require("../api/_lib/family");
const { createStaffCookie } = require("../api/_lib/auth");
const staff = require("../api/staff");

const US = "#2CUQCR0GJ", NOW = Date.parse("2027-01-04T12:00:00Z");
const season = { id: "2027-01", clans: [{ tag: US, name: "Rising Doom", size: 15 }] };
const member = (tag, pos, attacks, hit) => ({ tag, name: `P${tag}`, townhallLevel: 18, mapPosition: pos, attacks, bestOpponentAttack: hit });
function war(state, { flip = false, ours = 3, theirs = 2 } = {}) {
  const us = { tag: US, name: "Rising Doom", stars: ours, destructionPercentage: 90.456, attacks: 1, members: [
    member("#B", 9, undefined, { stars: 2, destructionPercentage: 70 }),
    member("#A", 4, state === "preparation" ? undefined : [{ attackerTag: "#A", defenderTag: "#X", stars: 3, destructionPercentage: 100 }]) ] };
  const them = { tag: "#ENEMY", name: "Enemy", stars: theirs, destructionPercentage: 80, attacks: 1, members: [member("#X", 1)] };
  return { state, teamSize: 15, startTime: "20270103T080000.000Z", endTime: "20270104T080000.000Z", clan: flip ? them : us, opponent: flip ? us : them };
}
const other = { state: "inWar", clan: { tag: "#1" }, opponent: { tag: "#2" } };

beforeEach(() => {
  for (const k of Object.keys(DATA)) delete DATA[k];
  DOWN = false; CALLS = []; Object.assign(memory, { id: null, at: 0, rows: [] });
  WARS = { "#W1": other, "#W2": war("warEnded", { flip: true }), "#W3": war("inWar"), "#W4": war("preparation", { ours: 0, theirs: 0 }) };
  GROUP = { season: "2027-01", rounds: [{ warTags: ["#W1", "#W2"] }, { warTags: ["#W3"] }, { warTags: ["#W4"] }, { warTags: ["#0", "#0"] }] };
});

test("finds our war each day, from our side, with attacks, defenses and the record", async () => {
  const view = warsOverview(season, await refreshWars(season, { now: NOW }));
  const [c] = view.clans, [d1, d2, d3] = c.days;
  assert.deepEqual([view.phase, view.day, c.wins, c.losses, c.stars], ["war", 2, 1, 0, 6]);
  assert.deepEqual([d1.result, d2.result, d3.state], ["win", null, "preparation"]);
  assert.equal(d1.them.name, "Enemy");
  assert.deepEqual(d1.players.map((p) => [p.pos, p.tag]), [[1, "#A"], [2, "#B"]], "numbered 1, 2, … in map order");
  assert.deepEqual(d1.players[0].attack, { stars: 3, pct: 100, name: "P#X", th: 18 });
  assert.equal(d1.players[1].attack, null);
  assert.deepEqual(d1.players[1].defense, { stars: 2, pct: 70 });
  assert.equal(DATA.cwl_wars.length, 3);
});

test("finished wars are not read again, and survive the game dropping them", async () => {
  await refreshWars(season, { now: NOW }); CALLS = [];
  await refreshWars(season, { now: NOW });
  assert.ok(!CALLS.some((c) => /#W1|#W2/.test(c)));
  GROUP = null;
  assert.equal((await refreshWars(season, { now: NOW })).length, 3);
});

test("last month's group is ignored", async () => {
  GROUP.season = "2026-12";
  assert.equal(warsOverview(season, await refreshWars(season, { now: NOW })).phase, "none");
});

test("the page reads the game itself only when the saved wars are old, and works without the table", async () => {
  DATA.cwl_wars = []; await refreshWars(season, { now: NOW });
  for (const r of DATA.cwl_wars) r.updated_at = new Date(NOW).toISOString();
  CALLS = [];
  await currentWars(season, NOW + 5 * 60000);
  assert.equal(CALLS.length, 0, "fresh: database only");
  await currentWars(season, NOW + 30 * 60000);
  assert.ok(CALLS.length > 0, "old: asks the game");
  memory.at = 0; memory.rows = []; DOWN = true;
  assert.equal((await currentWars(season, NOW)).length, 3, "no table: straight from the game");
});

test("events: on now, next run, every 4 months, short months, and one-offs that are over", () => {
  const rush = DEFAULT_EVENTS[0], run = (e, at) => { const r = nextRun(e, Date.parse(at)); return r && [r.start, r.end].map((t) => new Date(t).toISOString().slice(0, 13)); };
  assert.deepEqual(run(rush, "2027-01-01"), ["2027-01-14T08", "2027-01-19T08"]);
  assert.deepEqual(run(rush, "2027-01-18"), ["2027-01-14T08", "2027-01-19T08"]);
  assert.deepEqual(run(rush, "2027-01-20"), ["2027-05-14T08", "2027-05-19T08"]);
  assert.deepEqual(run(rush, "2027-12-01"), ["2028-01-14T08", "2028-01-19T08"]);
  assert.deepEqual(run({ start: "2027-01-31", end: "2027-02-02", every: 1 }, "2027-02-10"), ["2027-02-28T08", "2027-03-02T08"]);
  assert.equal(run({ start: "2027-01-02", end: "2027-01-03", every: 0 }, "2027-02-01"), null);
});

async function post(body, signedIn = true) {
  const req = { method: "POST", url: "/api/staff", headers: { "content-type": "application/json" }, body };
  if (signedIn) req.headers.cookie = createStaffCookie(req, { name: "Tester", via: "password" }).split(";")[0];
  const out = { status: 200 };
  const res = { setHeader() {}, getHeader() {}, status(s) { out.status = s; return res; }, json(v) { out.body = v; return res; } };
  await staff(req, res);
  return out;
}

test("staff can add and remove FWA clans, and that changes who counts as a clan member", async () => {
  const keep = DEFAULT_FAMILY[0];
  assert.ok((await familyTags()).has(DEFAULT_FAMILY[1].tag), "the built-in list until staff save one");
  const r = await post({ action: "family-save", clans: [{ tag: keep.tag, tier: "comp" }, { tag: "#2PP", tier: "nonsense" }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.family.map((c) => [c.slug, c.tier]), [[keep.slug, "comp"], ["clan-2pp", ""]]);
  assert.deepEqual([...(await familyTags())], [keep.tag, "#2PP"]);
  assert.equal((await post({ action: "family-save", clans: [] })).status, 400);
  assert.equal((await post({ action: "family-save", clans: [{ tag: "#2PP" }, { tag: "#2PP" }] })).status, 400);
  assert.equal((await post({ action: "family-save", clans: [{ tag: "#Y0Y0Y0" }] })).status, 400, "no such clan");
  assert.equal((await post({ action: "family-save", clans: [{ tag: "#2PP" }] }, false)).status, 401);
});

test("staff can save events; bad dates are refused", async () => {
  const e = { name: "Clan Rush", start: "2027-01-14", end: "2027-01-19", every: 4, giveaway: true, text: "x" };
  assert.equal((await post({ action: "events-save", events: [e] })).status, 200);
  for (const bad of [{ name: " " }, { end: "2027-01-14" }, { start: "2027-02-31" }, { every: 5 }, { every: 1, end: "2027-03-01" }]) {
    assert.equal((await post({ action: "events-save", events: [{ ...e, ...bad }] })).status, 400, JSON.stringify(bad));
  }
});

test("bonuses: by league, double in 30v30, one more for each win", () => {
  assert.equal(bonusCount("Champion League III", 15, 0), 4);
  assert.equal(bonusCount("Champion League I", 30, 2), 10);
  assert.equal(bonusCount("Master League II", 30, 5), 11);
  assert.equal(bonusCount("Titan League I", 15, 3), 8);
  assert.equal(bonusCount("Legend League", 15, 7), 13);
  assert.equal(bonusCount("Unranked", 15, 1), null);
});

test("the league of a CWL is kept from the first read, and clans are lazy unless staff say otherwise", () => {
  const day = (n, league) => ({ season: "2027-01", clan_tag: US, day: n, rounds: 7, war: { state: "warEnded", size: 15, league, us: { stars: 30, pct: 90 }, them: { stars: 20, pct: 80 } } });
  const clan = (c) => warsOverview({ id: "2027-01", clans: [{ ...season.clans[0], ...c }] }, [day(1, "Master League I"), day(2, "Master League I")]).clans[0];
  assert.deepEqual([clan({}).lazy, clan({}).league, clan({}).bonuses], [true, "Master League I", 5]);
  assert.equal(clan({ lazy: false }).lazy, false);
});

test("an unranked clan: the expected league first, then the league of its group", async () => {
  const clan = { ...season.clans[0], expect: "Champion League II" }, s = { id: "2027-01", clans: [clan] };
  const before = warsOverview(s, []).clans[0];
  assert.deepEqual([before.league, before.expected, before.bonuses], [null, "Champion League II", null]);
  Object.assign(LEAGUE, { [US]: "Unranked", "#A1": "Champion League III", "#A2": "Unranked", "#A3": "Champion League III", "#A4": "Champion League II" });
  GROUP = { season: "2027-01", clans: [US, "#A1", "#A2", "#A3", "#A4"].map((tag) => ({ tag })), rounds: [{ warTags: ["#WX"] }] };
  WARS = { "#WX": war("inWar") };
  const now = warsOverview(s, await refreshWars(s, { now: NOW })).clans[0];
  assert.deepEqual([now.league, now.expected, now.bonuses], ["Champion League III", null, 4]);
  for (const k of Object.keys(LEAGUE)) delete LEAGUE[k];
});
