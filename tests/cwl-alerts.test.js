// CWL on the My Village page and in the war alerts, for players who are back in their FWA clan.
const { test } = require("node:test");
const assert = require("node:assert/strict");

let QUEUE = [], DELETED = [], CALLS = [];
const stub = (name, exports) => { const p = require.resolve(name); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub("../api/_lib/db", { db: async (path, o = {}) => {
  if (path.startsWith("notify_settings")) return [{ discord_id: "u1" }, { discord_id: "u2" }];
  if (!path.startsWith("notify_queue")) return [];
  if (o.method === "POST") { for (const r of o.body) QUEUE = [...QUEUE.filter((x) => x.id !== r.id), r]; return null; }
  if (o.method === "DELETE") { DELETED.push(...[...decodeURIComponent(path).matchAll(/"([^"]+)"/g)].map((m) => m[1])); return null; }
  return QUEUE.map((r) => ({ id: r.id }));
} });
stub("../api/_lib/links", { linksFor: async (id) => [{ player_tag: id === "u1" ? "#A" : "#B" }] });
const realCoc = require("../api/_lib/coc");
stub("../api/_lib/coc", { ...realCoc, coc: async (path) => {
  CALLS.push(decodeURIComponent(path));
  if (path.startsWith("/players/")) return { clan: { tag: "#FWA", name: "Rising Dawn" } };
  return path.endsWith("/currentwar") ? { state: "notInWar" } : null;
} });
const { scanWars } = require("../api/_lib/wars");
const { cwlProgress, cwlEvent } = require("../api/_lib/events");

const at = (s) => Date.parse(`2027-01-${s}:00Z`);
const row = (clan, day, tags, used = []) => ({ clan_tag: clan, day, rounds: 7, war_tag: `#W${clan.slice(1)}${day}`, war: {
  start: new Date(at("03T02:00") + (day - 1) * 864e5).toISOString(), end: new Date(at("04T02:00") + (day - 1) * 864e5).toISOString(),
  us: { tag: clan, name: "Rising Doom" }, them: { tag: "#E", name: "Enemy" },
  players: tags.map((t) => ({ tag: t, name: "P" + t, attack: used.includes(t) ? { stars: 3 } : null })) } });
const season = { id: "2027-01", clans: [{ tag: "#DOOM", name: "Rising Doom" }, { tag: "#RED", name: "Rising Red" }] };

test("alerts come for the CWL war while the player is in an FWA clan, and go away when the line-up changes", async () => {
  await scanWars({ cwl: [row("#DOOM", 1, ["#A", "#B"])], now: at("02T12:00") });
  assert.deepEqual(QUEUE.map((r) => r.id).sort(), ["war_12h|u1|WDOOM1", "war_12h|u2|WDOOM1", "war_3h|u1|WDOOM1", "war_3h|u2|WDOOM1", "war_start|u1|WDOOM1", "war_start|u2|WDOOM1"]);
  const start = QUEUE.find((r) => r.id === "war_start|u1|WDOOM1");
  assert.equal(start.due_at, "2027-01-03T02:00:00.000Z");
  assert.equal(start.title, "⚔️ War has started! CWL: Rising Doom vs Enemy");
  assert.match(start.url, /tag=DOOM$/);
  assert.deepEqual(DELETED, []);

  await scanWars({ cwl: [row("#DOOM", 1, ["#A"])], now: at("02T13:00") });
  assert.deepEqual(DELETED.sort(), ["war_12h|u2|WDOOM1", "war_3h|u2|WDOOM1", "war_start|u2|WDOOM1"]);
});

test("the 3-hour alert is empty, so not sent, once the CWL attack is done", async () => {
  QUEUE = [];
  await scanWars({ cwl: [row("#DOOM", 1, ["#A", "#B"], ["#A"])], now: at("03T12:00") });
  assert.equal(QUEUE.find((r) => r.id === "war_3h|u1|WDOOM1").body, "");
  assert.equal(QUEUE.find((r) => r.id === "war_3h|u2|WDOOM1").body, "P#B: 1 attack left");
});

test("My Village: starts in, attack left, done, day off, finished, and not in CWL", () => {
  const rows = [row("#DOOM", 1, ["#A"], ["#A"]), row("#DOOM", 2, ["#A", "#B"])], now = at("03T12:00");
  const a = cwlProgress("#A", "#DOOM", season, rows, now), b = cwlProgress("#B", "#DOOM", season, rows, now);
  assert.deepEqual([a.clan, a.day, a.plays, a.used, a.limit], ["Rising Doom", 1, true, 1, 1]);
  assert.deepEqual([b.day, b.plays, b.next.day], [1, false, 2], "off on day 1, plays day 2");
  assert.equal(cwlProgress("#C", "#DOOM", season, rows, now).plays, false, "signed up, not in the line-up");
  assert.equal(cwlProgress("#C", null, season, rows, now), null);
  assert.equal(cwlProgress("#C", "#RED", season, rows, now), null, "clan not matched");
  const over = cwlProgress("#A", "#DOOM", season, rows, at("06T00:00"));
  assert.deepEqual([over.over, over.used, over.limit], [true, 1, 2]);
});

test("the CWL card: preparation, battle day, own clan first, and the next CWL at the end", () => {
  const rows = [row("#DOOM", 1, []), row("#DOOM", 2, [])];
  assert.deepEqual([cwlEvent(rows, [], at("02T12:00")).war.day, cwlEvent(rows, [], at("02T12:00")).war.start], [1, at("03T02:00")]);
  assert.equal(cwlEvent(rows, [], at("04T03:00")).war.day, 2);
  const red = row("#RED", 1, []); red.war.start = new Date(at("03T05:00")).toISOString();
  assert.equal(cwlEvent([...rows, red], ["#RED"], at("02T12:00")).war.start, at("03T05:00"));
  const last = cwlEvent([row("#DOOM", 7, [])], [], at("10T12:00"));
  assert.deepEqual([last.over, last.start], [true, Date.parse("2027-02-01T08:00:00Z")]);
  assert.equal(cwlEvent([], [], at("02T12:00")).war, undefined);
});
