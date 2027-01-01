const test = require("node:test");
const assert = require("node:assert");
const path = require.resolve("../api/_lib/settings");
const store = {};
require.cache[path] = { id: path, filename: path, loaded: true, exports: { readSetting: async (k) => store[k] || null, saveSetting: async (k, v) => { store[k] = v; } } };
const { clanPoints, parsePoints, pointsProblem } = require("../api/_lib/points");

test("reads the point balance from the page", () => {
  assert.equal(parsePoints("<br><b>Point Balance</b>: 19<br>"), 19);
  assert.equal(parsePoints("<b>Point Balance</b>: -3<br>"), -3);
  assert.equal(parsePoints("Clan not found."), null);
});

test("after a change: 2 days of rest, then every 2 hours until the next change", async (t) => {
  let calls = 0, up = true, n = 7;
  t.mock.method(global, "fetch", async () => { calls++; if (!up) throw new Error("down"); return { ok: true, text: async () => `<b>Point Balance</b>: ${n}<br>` }; });
  const H = 3600e3, T = 1e12, at = async (h) => { const before = calls, r = await clanPoints(["#A"], T + h * H); return [r["#A"], calls - before]; };
  assert.deepEqual(await at(0), [7, 1]);
  assert.deepEqual(await at(1), [7, 0]);
  assert.deepEqual(await at(2), [7, 1], "no change seen yet: every 2 hours");
  n = 8;
  assert.deepEqual(await at(4), [8, 1]);
  assert.deepEqual(await at(7), [8, 0]);
  assert.deepEqual(await at(49), [8, 0], "resting");
  assert.deepEqual(await at(51), [8, 1]);
  assert.deepEqual(await at(52), [8, 0]);
  n = 6;
  assert.deepEqual(await at(53), [6, 1]);
  assert.deepEqual(await at(98), [6, 0]);
  up = false;
  assert.deepEqual(await at(100), [6, 1], "their site is down: the old number stays");
  assert.equal(pointsProblem(), "no connection");
  assert.deepEqual(await at(100.1), [6, 0], "not again within 10 minutes");
  assert.deepEqual(await at(100.5), [6, 1]);
  assert.deepEqual(await at(130), [undefined, 1], "too old after 3 days");
});
