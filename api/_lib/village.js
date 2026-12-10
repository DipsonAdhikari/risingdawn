// Reads the village JSON players copy from Clash of Clans
// (Settings -> More Settings -> Data Export -> Copy) and finds the upgrades in progress.
//
// Every running upgrade is a row with a `timer`: the seconds left at the moment of the export,
// so it finishes at `timestamp + timer`. `lvl` is the current level.
const GAME = require("./gamedata.json"); // id -> { n: name, k: kind, b: Builder Base, i: icon, t: seconds to reach each level }
const { normTag, validTag } = require("./coc");

const DAY = 86400;
const MAX_UPGRADES = 80;
// Export lists that can hold running upgrades, with a fallback name for items newer than gamedata.json.
const LISTS = {
  buildings: "Building", traps: "Trap", heroes: "Hero", guardians: "Guardian",
  units: "Troop", siege_machines: "Siege machine", spells: "Spell", pets: "Pet",
  buildings2: "Building", traps2: "Trap", heroes2: "Hero", units2: "Troop",
};

class VillageError extends Error {}

function groupOf(list) {
  if (list.endsWith("2")) return "Builder Base";
  if (["units", "spells", "siege_machines"].includes(list)) return "Laboratory";
  if (list === "pets") return "Pet House";
  return "Builders";
}

function upgradeFrom(row, list, exportedAt) {
  const timer = Number(row.timer);
  if (!Number.isFinite(timer) || timer <= 0 || timer > 60 * DAY) return null;
  const item = GAME[row.data];
  const level = Number.isInteger(row.lvl) ? row.lvl : 0;
  const supercharge = Object.keys(row).some((k) => /charge/i.test(k));
  // A gear-up, a supercharge or a Town Hall weapon isn't the next level, so don't claim one.
  const to = supercharge || row.gear_up || row.weapon !== undefined ? null : level + 1;
  const total = to && item ? item.t[to] || null : null;
  return {
    name: (item ? item.n : `New ${LISTS[list].toLowerCase()}`) + (supercharge ? " supercharge" : ""),
    icon: item ? item.i : null,
    group: groupOf(list),
    to,
    finishAt: new Date((exportedAt + timer) * 1000).toISOString(),
    total: total && total >= timer ? total : null,
    helper: !!row.helper_recurrent, // a helper works on it every day, so it ends sooner than the timer says
  };
}

// Returns { tag, exportedAt, townHall, upgrades, boosted }. Throws VillageError with a message for the player.
function parseVillage(input, now = Date.now()) {
  let data = input;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch {
      throw new VillageError("That isn't complete village data. In the game, go to Settings → More Settings → Data Export and press Copy, then paste all of it.");
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.buildings) || !data.tag) {
    throw new VillageError("That doesn't look like Clash of Clans village data.");
  }
  const tag = normTag(data.tag);
  if (!validTag(tag)) throw new VillageError("The player tag in that data isn't valid.");
  const exportedAt = Number(data.timestamp);
  const nowSec = now / 1000;
  if (!Number.isFinite(exportedAt) || exportedAt > nowSec + 600) throw new VillageError("The export time in that data isn't valid. Copy it from the game again.");
  if (exportedAt < nowSec - 60 * DAY) throw new VillageError("That export is more than 60 days old. Copy a fresh one from the game.");

  const upgrades = [];
  for (const list of Object.keys(LISTS)) {
    for (const row of Array.isArray(data[list]) ? data[list] : []) {
      if (!row || typeof row !== "object") continue;
      // Crafted Defenses keep their timers on the modules inside the Crafting Station.
      const modules = (Array.isArray(row.types) ? row.types : []).flatMap((t) => (t && Array.isArray(t.modules) ? t.modules : []));
      for (const r of [row, ...modules]) {
        const u = r && typeof r === "object" ? upgradeFrom(r, list, exportedAt) : null;
        if (u) upgrades.push(u);
      }
    }
  }
  upgrades.sort((a, b) => a.finishAt.localeCompare(b.finishAt));
  const th = data.buildings.find((b) => b && b.data === 1000001);
  return {
    tag,
    exportedAt: new Date(exportedAt * 1000).toISOString(),
    townHall: th && Number.isInteger(th.lvl) ? th.lvl : null,
    upgrades: upgrades.slice(0, MAX_UPGRADES),
    // Timers copied while a potion is active run out faster than they say.
    boosted: !!data.boosts && typeof data.boosts === "object" && Object.keys(data.boosts).some((k) => /build|lab|pet|research|clock/i.test(k)),
  };
}

module.exports = { parseVillage, VillageError };
