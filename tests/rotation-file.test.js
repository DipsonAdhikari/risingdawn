// The online Excel link (api/_lib/rotation-file.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require.resolve("../api/_lib/season");
let SEASON;
require.cache[path] = { id: path, filename: path, loaded: true, exports: { publicSeason: async () => SEASON } };
const { rotationFile } = require("../api/_lib/rotation-file");

const get = async (kind) => {
  const r = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, end(b) { this.body = b; return this; } };
  await rotationFile({ headers: { host: "site.test" } }, r, kind);
  return r;
};
const players = (n) => Array.from({ length: n }, (_, i) => ({ tag: "#P" + i, name: "Player " + i, days: [1, 1, 1, 1, 1, 1, i < 15 ? 1 : 0].map(Boolean) }));
const clans = [{ tag: "#A", name: "Rising Doom", lazy: false, label: "Champion League 2A", code: "Champion 2A" }, { tag: "#B", name: "Rising Red" }];

test("before the spin is confirmed, or with no rotations, both links go to the rotations page", async () => {
  for (SEASON of [{ state: "none" }, { state: "closed", id: "2027-01", clans }, { state: "spun", id: "2027-01", clans, rotations: [{ clan: "#B", size: 15, players: players(15) }] }])
    for (const kind of ["view", "xlsx"]) assert.equal((await get(kind)).headers.Location, "/rotations");
});

test("the link opens the viewer, with a new address when a rotation changes; the file has only clans with a rotation", async () => {
  SEASON = { state: "spun", id: "2027-01", clans, rotations: [{ clan: "#B", size: 15, players: players(15) }, { clan: "#A", size: 15, players: players(16) }] };
  const first = (await get("view")).headers.Location;
  const src = new URL(new URL(first).searchParams.get("src"));
  assert.equal(new URL(first).host, "view.officeapps.live.com");
  assert.equal(src.origin + src.pathname, "https://site.test/rotations.xlsx");
  assert.equal((await get("view")).headers.Location, first);
  const file = String((await get("xlsx")).body);
  assert.match(file, /^PK/); assert.match(file, /name="Ch2A \| Normal CWL \| Rising Doom"/); assert.doesNotMatch(file, /Rising Red/);
  SEASON.rotations[1].players[0].days[0] = false;
  assert.notEqual((await get("view")).headers.Location, first);
});
