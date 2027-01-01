const test = require("node:test");
const assert = require("node:assert");
const path = require.resolve("../api/_lib/settings");
const store = {};
require.cache[path] = { id: path, filename: path, loaded: true, exports: { readSetting: async (k) => store[k] || null, saveSetting: async (k, v) => { store[k] = v; } } };
const { clanPoints, parsePoints } = require("../api/_lib/points");

test("reads the point balance from the page", () => {
  assert.equal(parsePoints("<br><b>Point Balance</b>: 19<br>"), 19);
  assert.equal(parsePoints("<b>Point Balance</b>: -3<br>"), -3);
  assert.equal(parsePoints("Clan not found."), null);
});

test("asks once an hour, keeps old numbers for a day when the site is down", async (t) => {
  let calls = 0, up = true;
  t.mock.method(global, "fetch", async () => { calls++; if (!up) throw new Error("down"); return { ok: true, text: async () => "<b>Point Balance</b>: 7<br>" }; });
  const H = 3600e3, now = 1e12;
  assert.deepEqual(await clanPoints(["#A", "#B"], now), { "#A": 7, "#B": 7 });
  await clanPoints(["#A", "#B"], now + H / 2);
  assert.equal(calls, 2);
  up = false;
  assert.deepEqual(await clanPoints(["#A", "#B"], now + 2 * H), { "#A": 7, "#B": 7 });
  await clanPoints(["#A", "#B"], now + 2.5 * H);
  assert.equal(calls, 4);
  assert.deepEqual(await clanPoints(["#A", "#B"], now + 30 * H), {});
});
