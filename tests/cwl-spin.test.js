// CWL spin tracker (api/_lib/spin.js): around the spin date it checks each clan's CWL group, saves the
// roster the first time the clan matches, makes the rotation from signed-up players on that roster,
// tells staff once, and tracks the league. Uses an in-memory database and a fake Clash API.
const { beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");

// ---- In-memory tables ----
const DATA = {};
const KEYS = { cwl_seasons: "id", cwl_rotations: "id", registrations: "player_tag", notify_queue: "id", staff_log: null };
function filters(query) {
  const p = new URLSearchParams(query);
  return (row) => [...p].every(([k, v]) => {
    if (["select", "order", "limit"].includes(k)) return true;
    if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
    if (v === "not.is.null") return row[k] != null;
    return true;
  });
}
const dbPath = require.resolve("../api/_lib/db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  db: async (path, opts = {}) => {
    const [table, q = ""] = path.split("?"), method = opts.method || "GET", key = KEYS[table];
    const list = DATA[table] || (DATA[table] = []);
    const match = list.filter(filters(decodeURIComponent(q)));
    if (method === "POST") {
      for (const row of [].concat(opts.body)) {
        const old = key && list.find((r) => r[key] === row[key]);
        if (old && /ignore-duplicates/.test(opts.prefer || "")) continue;
        if (old) Object.assign(old, row); else list.push({ ...row });
      }
      return null;
    }
    if (method === "PATCH") { match.forEach((r) => Object.assign(r, opts.body)); return null; }
    return match.map((r) => JSON.parse(JSON.stringify(r)));
  },
} };

// ---- Fake Clash API: GROUPS[clanTag] = league group (or an Error), LEAGUE[clanTag] = league name ----
let GROUPS = {}, LEAGUE = {}, CALLS = 0;
const cocPath = require.resolve("../api/_lib/coc");
const realCoc = require("../api/_lib/coc");
require.cache[cocPath].exports = { ...realCoc, coc: async (path) => {
  CALLS++;
  const tag = decodeURIComponent(path.split("/")[2]);
  if (path.endsWith("/currentwar/leaguegroup")) {
    const g = GROUPS[tag];
    if (g instanceof Error) throw g;
    return g || null;
  }
  return { tag, name: tag, warLeague: { id: 1, name: LEAGUE[tag] || "Unranked" } };
} };

process.env.STAFF_DISCORD_IDS = "100000000000000001";
const { checkSpin, splitPlayers } = require("../api/_lib/spin");

const SPIN = Date.parse("2027-01-02T08:00:00Z");
const A = "#2YUYLJCGV", B = "#LQQ99UV8";
const season = () => DATA.cwl_seasons[0];
const member = (tag, name, th) => ({ tag, name, townHallLevel: th });
const group = (clanTag, members, seasonId = "2027-01", state = "preparation") => ({
  state, season: seasonId,
  clans: [{ tag: clanTag, name: "Us", members }, { tag: "#OTHER", name: "Them", members: [] }],
});

beforeEach(() => {
  for (const t of Object.keys(KEYS)) DATA[t] = [];
  GROUPS = {}; LEAGUE = {}; CALLS = 0;
  DATA.cwl_seasons.push({ id: "2027-01", spin_at: new Date(SPIN).toISOString(), spin: {},
    clans: [{ tag: A, name: "Top", size: 15 }, { tag: B, name: "Second", size: 15 }] });
  DATA.registrations.push(
    { player_tag: "#P1", name: "Strong", town_hall: 17, weight: 180000, assigned_clan: A },
    { player_tag: "#P2", name: "Stronger", town_hall: 17, weight: 190000, assigned_clan: A },
    { player_tag: "#P3", name: "Left early", town_hall: 16, weight: 170000, assigned_clan: A },
    { player_tag: "#P4", name: "In B", town_hall: 15, weight: 160000, assigned_clan: B },
  );
});

test("outside the spin window nothing is checked", async () => {
  assert.equal(await checkSpin(season(), { now: SPIN - 2 * 86400000 }), null);
  assert.equal(await checkSpin(season(), { now: SPIN + 2 * 86400000 }), null);
  assert.equal(CALLS, 0);
});

test("not matched yet, or only last month's group: waiting, no rotation", async () => {
  GROUPS[B] = group(B, [member("#P4", "In B", 15)], "2026-12", "ended");
  const spin = await checkSpin(season(), { now: SPIN - 3600000 });
  assert.equal(spin[A].state, "waiting");
  assert.equal(spin[B].state, "waiting", "December's group doesn't count for January");
  assert.equal(spin[A].league, "Unranked");
  assert.equal(DATA.cwl_rotations.length, 0);
  assert.deepEqual(season().spin[A].roster, undefined);
});

test("matched: roster saved, rotation only from signed-up players on it, staff told once", async () => {
  GROUPS[A] = group(A, [member("#P1", "Strong", 17), member("#P2", "Stronger", 17), member("#X9", "Not signed up", 14)]);
  const spin = await checkSpin(season(), { now: SPIN + 60000 });
  assert.equal(spin[A].state, "matched");
  assert.deepEqual(spin[A].roster.map((m) => m.tag), ["#P1", "#P2", "#X9"]);
  assert.deepEqual(spin[A].opponents, ["Them"]);

  const rot = DATA.cwl_rotations.find((r) => r.clan_tag === A);
  assert.ok(rot, "rotation made");
  assert.deepEqual(rot.players.map((p) => p.tag), ["#P2", "#P1"], "strongest first; #P3 missed, #X9 not signed up");
  assert.equal(DATA.cwl_rotations.some((r) => r.clan_tag === B), false, "B hasn't matched");

  const alerts = DATA.notify_queue.filter((q) => q.kind === "staff");
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /Top matched/);
  assert.match(alerts[0].body, /2 signed-up players made it in\. No rotation needed: they all play every day, and 13 more spots are free/);
  assert.ok(rot.players.every((p) => p.days.every(Boolean)), "2 players for a 15-player war: nobody sits out");
  assert.match(alerts[0].body, /Missed the spin: Left early/);

  // Later: players leave (the group now lists fewer) and the clan gets ranked.
  GROUPS[A] = group(A, [member("#X9", "Not signed up", 14)]);
  LEAGUE[A] = "Champion League II";
  rot.players[0].days[0] = false; // a staff edit must survive
  const again = await checkSpin(season(), { now: SPIN + 600000 });
  assert.deepEqual(again[A].roster.map((m) => m.tag), ["#P1", "#P2", "#X9"], "the roster from the spin is kept");
  assert.equal(again[A].leagueBefore, "Unranked");
  assert.equal(again[A].league, "Champion League II");
  assert.equal(DATA.notify_queue.filter((q) => q.kind === "staff").length, 1, "no second alert");
  assert.equal(DATA.cwl_rotations.find((r) => r.clan_tag === A).players[0].days[0], false, "rotation not remade");
});

test("a group that is being fought counts, even if the game labels it with another month", async () => {
  GROUPS[A] = group(A, [member("#P1", "Strong", 17)], "2026-12", "inWar");
  const spin = await checkSpin(season(), { now: SPIN + 60000 });
  assert.equal(spin[A].state, "matched");
  assert.equal(spin[B].game, "no group");
});

test("the game may write the season as a full date, also after the last war", () => {
  const { isThisCwl } = require("../api/_lib/wars");
  assert.equal(isThisCwl({ season: "2027-01-02", state: "ended" }, "2027-01"), true);
  assert.equal(isThisCwl({ season: "2026-12-02", state: "ended" }, "2027-01"), false);
  assert.equal(isThisCwl(null, "2027-01"), false);
});

test("a private war log is reported, not treated as matched", async () => {
  GROUPS[A] = Object.assign(new Error("Clash API 403"), { status: 403 });
  const spin = await checkSpin(season(), { now: SPIN });
  assert.equal(spin[A].state, "error");
  assert.equal(spin[A].error, "private");
  assert.equal(DATA.cwl_rotations.length, 0);
});

test("staff \"Check now\" works outside the window", async () => {
  GROUPS[A] = group(A, [member("#P1", "Strong", 17)]);
  const spin = await checkSpin(season(), { force: true, now: SPIN + 5 * 86400000 });
  assert.equal(spin[A].state, "matched");
});

test("someone who went to another CWL clan shows up as missed, with where they went", () => {
  const regs = DATA.registrations;
  const spin = { [A]: { roster: [{ tag: "#P1" }] }, [B]: { roster: [{ tag: "#P3" }, { tag: "#P4" }] } };
  const split = splitPlayers(A, regs, spin);
  assert.deepEqual(split.madeIt.map((r) => r.player_tag), ["#P1"]);
  const p3 = split.missed.find((r) => r.player_tag === "#P3");
  assert.equal(p3.inClan, B);
  assert.equal(splitPlayers(B, regs, {}), null, "not matched: nothing to split");
});

test("only players who signed up and joined count for a rotation", async () => {
  // 15v15: 16 signed up, 15 of them joined, plus 3 who joined without signing up -> nobody sits out.
  DATA.registrations.length = 0;
  for (let i = 0; i < 16; i++) DATA.registrations.push({ player_tag: `#S${i}`, name: `s${i}`, town_hall: 17, weight: 180000 - i, assigned_clan: A });
  const roster = (n) => [...Array.from({ length: n }, (_, i) => member(`#S${i}`, `s${i}`, 17)), ...["#X1", "#X2", "#X3"].map((t) => member(t, t, 17))];
  GROUPS[A] = group(A, roster(15));
  await checkSpin(season(), { now: SPIN + 60000 });
  const rot = () => DATA.cwl_rotations.find((r) => r.clan_tag === A).players;
  assert.equal(rot().length, 15);
  assert.ok(rot().every((p) => p.days.every(Boolean)), "no rotation");
  // All 16 joined -> one sits out each day, still without the 3 others.
  DATA.cwl_seasons[0].spin = {}; GROUPS[A] = group(A, roster(16));
  await checkSpin(season(), { now: SPIN + 120000 });
  assert.equal(rot().length, 16);
  for (let d = 0; d < 7; d++) assert.equal(rot().filter((p) => p.days[d]).length, 15);
});
