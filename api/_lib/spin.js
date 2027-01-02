// CWL spin tracker. Around the spin date (one day either side) the timer asks the Clash API every
// 2 minutes, for each CWL clan, whether it has matched into its CWL group yet. The first time a clan
// shows up matched, its CWL roster (the members who were in the clan when the spin started) is saved,
// so players leaving the clan afterwards change nothing. Then:
//   - "made it":  signed up, placed in that clan, and on its CWL roster
//   - "missed":   signed up and placed there, but not on the roster (not in the clan at the spin)
//   - "extra":    on the roster but not signed up (not put in the rotation)
// and a rotation is made for that clan from the "made it" players only, and staff are told.
// The clan's CWL league (for example Unranked -> Champion League II) is tracked too.
// Everything is kept in cwl_seasons.spin (jsonb), keyed by clan tag.
const { db } = require("./db");
const { coc, enc } = require("./coc");
const { tellStaff } = require("./cwl-people");
const { pool, isThisCwl, groupNote } = require("./wars");
const Rotation = require("../../public/rotation.js");

const DAY = 24 * 3600 * 1000;
const inWindow = (season, now = Date.now()) => {
  const spin = Date.parse(season.spin_at);
  return now >= spin - DAY && now <= spin + DAY;
};

// Strongest first, like the staff panel, so days off go to the weakest accounts.
const strongest = (a, b) => (b.town_hall || 0) - (a.town_hall || 0) || (b.weight || 0) - (a.weight || 0);

// Who made it, who missed, who is extra. regs: registrations placed in any clan; spin: cwl_seasons.spin.
function splitPlayers(clanTag, regs, spin) {
  const entry = spin && spin[clanTag];
  if (!entry || !entry.roster) return null;
  const onRoster = new Set(entry.roster.map((m) => m.tag));
  const placed = regs.filter((r) => r.assigned_clan === clanTag);
  const elsewhere = (tag) => Object.entries(spin).find(([t, e]) => t !== clanTag && e.roster && e.roster.some((m) => m.tag === tag))?.[0] || null;
  const signedUp = new Set(regs.map((r) => r.player_tag));
  return {
    madeIt: placed.filter((r) => onRoster.has(r.player_tag)).sort(strongest),
    missed: placed.filter((r) => !onRoster.has(r.player_tag)).map((r) => ({ ...r, inClan: elsewhere(r.player_tag) })),
    extra: entry.roster.filter((m) => !signedUp.has(m.tag)),
  };
}

async function readClan(season, clan, old) {
  const now = new Date().toISOString();
  const entry = { ...(old || {}), checkedAt: now };
  const info = await coc(`/clans/${enc(clan.tag)}`).catch(() => null);
  // Once matched, a ranked clan's league is this CWL's. It moves up or down when CWL ends, so don't read it again.
  if (info && info.warLeague && !(entry.roster && entry.league && entry.league !== "Unranked")) {
    entry.league = info.warLeague.name;
    if (!entry.leagueBefore) entry.leagueBefore = info.warLeague.name; // the league when we first looked
  }
  if (entry.roster) return entry; // matched before: only the league can still change

  let group = null;
  try {
    group = await coc(`/clans/${enc(clan.tag)}/currentwar/leaguegroup`);
    entry.state = "waiting"; // not matched yet (the Clash API doesn't say when a clan is searching)
    entry.game = groupNote(group);
    delete entry.error;
  } catch (e) {
    entry.state = "error";
    entry.error = e.status === 403 ? "private" : "clash";
    entry.game = `HTTP ${e.status || "error"}`;
    return entry;
  }
  // Last month's group can still be there, so it must be this season's.
  const mine = isThisCwl(group, season.id) && (group.clans || []).find((c) => c.tag === clan.tag);
  if (!mine) return entry;
  entry.state = "matched";
  entry.matchedAt = now;
  entry.groupState = group.state;
  entry.opponents = group.clans.filter((c) => c.tag !== clan.tag).map((c) => c.name).slice(0, 7);
  entry.roster = (mine.members || []).map((m) => ({ tag: m.tag, name: m.name, th: m.townHallLevel }));
  return entry;
}

// Checks every clan that hasn't matched yet (and every clan's league). Saves, makes rotations for
// clans that just matched, and tells staff. force: also outside the spin window (staff "Check now").
async function checkSpin(season, { force = false, now = Date.now() } = {}) {
  if (!season || !season.clans || (!force && !inWindow(season, now))) return null;
  const spin = { ...(season.spin || {}) };
  const before = new Set(Object.keys(spin).filter((t) => spin[t].roster));
  await pool(season.clans, 5, async (clan) => { spin[clan.tag] = await readClan(season, clan, spin[clan.tag]); });
  await db(`cwl_seasons?id=eq.${enc(season.id)}`, { method: "PATCH", body: { spin }, prefer: "return=minimal" });

  const fresh = season.clans.filter((c) => spin[c.tag].roster && !before.has(c.tag));
  if (fresh.length) {
    const regs = await db("registrations?assigned_clan=not.is.null&select=player_tag,name,town_hall,weight,assigned_clan");
    for (const clan of fresh) {
      const { madeIt, missed } = splitPlayers(clan.tag, regs, spin);
      // With no more players than the war needs there is no rotation; saving everyone as IN tells the pages so.
      if (madeIt.length) {
        const players = Rotation.make(madeIt.map((r) => ({ tag: r.player_tag, name: r.name })), clan.size);
        await db("cwl_rotations", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: {
          id: `${season.id}|${clan.tag}`, season: season.id, clan_tag: clan.tag, size: clan.size, players, updated_at: new Date().toISOString(),
        } });
      }
      const names = missed.slice(0, 5).map((r) => r.name).join(", ") + (missed.length > 5 ? ` and ${missed.length - 5} more` : "");
      await tellStaff(`spin|${season.id}|${clan.tag}`, `⚔️ ${clan.name} matched in CWL`,
        `${madeIt.length} signed-up player${madeIt.length === 1 ? "" : "s"} made it in${madeIt.length > clan.size ? " and their rotation is ready to check" : ""}.`
        + (madeIt.length && madeIt.length <= clan.size ? ` No rotation needed: they all play every day${madeIt.length < clan.size ? `, and ${clan.size - madeIt.length} more spot${clan.size - madeIt.length === 1 ? " is" : "s are"} free` : ""}.` : "")
        + (missed.length ? ` Missed the spin: ${names}.` : " Nobody missed the spin.")).catch((e) => console.error("spin alert:", e.message));
    }
  }
  return spin;
}

module.exports = { checkSpin, splitPlayers, inWindow };
