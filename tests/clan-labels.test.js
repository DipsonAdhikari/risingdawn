// "Champion League 2A": league names with a letter (api/_lib/season.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { clanLabels } = require("../api/_lib/season");

const C2 = "Champion League II", C3 = "Champion League III", M1 = "Master League I", M3 = "Master League III";
const list = [["Doom", C2, C2], ["Norm", C2, C2], ["Fever", C2, C2], ["Sewage", C2, C3], ["Snow", C3], ["Ruin", M1], ["Cowboys", M1], ["Red", M3]];
const season = (over = {}) => ({ clans: list.map(([tag, , expect]) => ({ tag, expect: expect || null })), spin: Object.fromEntries(list.map(([tag, league]) => [tag, { league, ...over }])) });
const text = (s, leagues) => list.map(([t]) => clanLabels(s, leagues)[t]?.label);

test("letters follow the planned league; a clan placed elsewhere keeps its name and shows the real league", () => {
  assert.deepEqual(text(season()), ["Champion League 2A", "Champion League 2B", "Champion League 2C", "Champion League 3A (now Champion League 2)", "Champion League 3B", "Master League 1A", "Master League 1B", "Master League 3"]);
  assert.equal(clanLabels(season()).Sewage.code, "Champion 3A");
});

test("before the spin: expected, and no letters while a league is still unknown", () => {
  const s = season(); s.spin = {};
  const known = Object.fromEntries(list.map(([t, l]) => [t, ["Doom", "Norm", "Fever", "Sewage"].includes(t) ? "Unranked" : l]));
  assert.deepEqual(text(s, known).slice(0, 5), ["Champion League 2A (expected)", "Champion League 2B (expected)", "Champion League 2C (expected)", "Champion League 3A (expected)", "Champion League 3B"]);
  assert.deepEqual(text(s).slice(0, 5), ["Champion League 2 (expected)", "Champion League 2 (expected)", "Champion League 2 (expected)", "Champion League 3 (expected)", undefined]);
});

test("Excel: details in the Roster line, a short name on the tab", () => {
  const { sheetNames } = require("../public/rotation.js");
  const clan = (name, more) => ({ name, tag: "#X", minTh: 19, maxTh: 19, ...more });
  assert.deepEqual(sheetNames({ clan: clan("Rising Doom", { lazy: false, minWeight: 183000 }), label: "Champion League 2A", code: "Champion 2A" }),
    { roster: "Champions 2 [A] | Normal CWL WW 183k+", tab: "Ch2A | Normal CWL | Rising Doom" });
  assert.deepEqual(sheetNames({ clan: clan("Rising Sewage", { minWeight: 183000, maxWeight: 184000 }), label: "Champion League 3A (now Champion League 2)", code: "Champion 3A" }),
    { roster: "Champions 3 [A] (now Champions 2) | TH19 WW 183k-184k", tab: "Ch3A | TH19 | Rising Sewage" });
  assert.deepEqual(sheetNames({ clan: clan("Rising Red", { minTh: 9, maxTh: 14 }), label: "Master League 3", code: "Master 3" }), { roster: "Masters 3 | TH9-14", tab: "M3 | Rising Red" });
  assert.equal(sheetNames({ clan: clan("Rising Cowboys", { lazy: false }), code: "Champion 2A" }).tab, "Ch2A | Rising Cowboys"); // too long with the type
  assert.equal(sheetNames({ clan: clan("Rising Red"), code: "Crystal 2B" }).tab, "C2B | TH19 | Rising Red");
  assert.equal(sheetNames({ clan: clan("Rising Snow") }).tab, "TH19 | Rising Snow"); // league not known yet
});
