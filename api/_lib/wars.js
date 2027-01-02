// Finds the wars that members' linked accounts are in and queues the alerts for each:
// when battle day starts, when 12 hours are left, and when 3 hours are left if they still have attacks. Covers normal wars and CWL.
const { coc, enc } = require("./coc");
const { db } = require("./db");
const { linksFor } = require("./links");

const HOUR = 3600 * 1000;

// Runs fn over items, a few at a time, to stay inside the Clash API's rate limit.
async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

// "20261210T120000.000Z" -> milliseconds
function cocTime(s) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/.exec(s || "");
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

// Is this CWL group the one of this month (id, "2027-01")? The game writes its season as "2027-01" or as a full date, "2027-01-02".
// Last month's group stays in the game, as "ended", until
// the clan spins again. A group that is still being fought is always the current one, whatever month the game put on it.
const isThisCwl = (group, id) => !!group && (String(group.season || "").slice(0, 7) === id || group.state === "preparation" || group.state === "inWar");
// What the game answered, in a few words, to find out why a clan isn't matched: "2026-12 ended", "no group".
const groupNote = (group) => (group ? `${group.season || "no season"} ${group.state || "no state"}` : "no group");

const running = (w) => w && (w.state === "preparation" || w.state === "inWar");

// The clan's current war, or its CWL wars (the one being fought and the one in preparation).
async function warsOf(clanTag) {
  const out = { wars: [], isPrivate: false };
  const war = await coc(`/clans/${enc(clanTag)}/currentwar`).catch((e) => {
    if (e.status === 403) out.isPrivate = true;
    else console.error("currentwar:", e.message);
    return null;
  });
  if (running(war)) { out.wars.push(war); return out; }

  const group = await coc(`/clans/${enc(clanTag)}/currentwar/leaguegroup`).catch(() => null);
  if (!group || !Array.isArray(group.rounds) || group.state === "ended") return out;
  const rounds = group.rounds.map((r) => (r.warTags || []).filter((t) => t && t !== "#0")).filter((r) => r.length).slice(-2);
  for (const round of rounds) {
    for (const warTag of round) {
      const w = await coc(`/clanwarleagues/wars/${enc(warTag)}`).catch(() => null);
      if (!w || (w.clan?.tag !== clanTag && w.opponent?.tag !== clanTag)) continue;
      if (running(w)) out.wars.push({ ...w, warTag, attacksPerMember: 1 });
      break;
    }
  }
  return out;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The queue rows for one war, one set per member (a member with several accounts in it gets one alert, not several).
function alertsFor(war, clanTag, ownersByTag, now) {
  const ours = war.clan?.tag === clanTag ? war.clan : war.opponent;
  const enemy = ours === war.clan ? war.opponent : war.clan;
  const start = cocTime(war.startTime), end = cocTime(war.endTime);
  if (!ours || !Number.isFinite(start) || !Number.isFinite(end) || end <= now) return [];

  const perUser = new Map();
  for (const m of ours.members || []) {
    for (const id of ownersByTag.get(m.tag) || []) {
      if (!perUser.has(id)) perUser.set(id, []);
      perUser.get(id).push({ name: m.name, left: Math.max(0, (war.attacksPerMember || 2) - (m.attacks || []).length) });
    }
  }
  // Not based on the start time: a maintenance break moves it, and that must not create a second alert.
  const warId = (war.warTag || `${ours.tag}-${enemy?.tag}-${String(war.preparationStartTime).slice(0, 8)}`).replace(/#/g, "");
  const versus = `${war.warTag ? "CWL: " : ""}${ours.name} vs ${enemy?.name || "?"}`;
  const url = `https://link.clashofclans.com/en?action=OpenClanProfile&tag=${enc(ours.tag.slice(1))}`;
  const half = end - 12 * HOUR, last = end - 3 * HOUR;

  const rows = [];
  for (const [id, accounts] of perUser) {
    const row = (kind, due, lasts, title, body) => {
      if (due + lasts <= now) return; // too late to be useful
      rows.push({
        id: `${kind}|${id}|${warId}`, discord_id: id, kind, player_tag: null, title, body, url,
        due_at: new Date(due).toISOString(), expires_at: new Date(due + lasts).toISOString(),
      });
    };
    row("war_start", start, 2 * HOUR, `⚔️ War has started! ${versus}`,
      `${plural(Math.round((end - start) / HOUR), "hour")} to attack with ${accounts.map((a) => a.name).join(", ")}.`);
    if (half > start) {
      row("war_12h", half, 3 * HOUR, `⏳ 12 hours left! ${versus}`,
        accounts.map((a) => `${a.name}: ${a.left ? plural(a.left, "attack") + " left" : "all attacks done ✅"}`).join("\n"));
    }
    if (last > start) {
      // An empty body means every attack is done: the row stays, but it isn't sent.
      row("war_3h", last, 2 * HOUR, `⏰ 3 hours left! ${versus}`,
        accounts.filter((a) => a.left).map((a) => `${a.name}: ${plural(a.left, "attack")} left`).join("\n"));
    }
  }
  return rows;
}

// A saved CWL war (a cwl_wars row, see cwl-wars.js) in the shape the Clash API uses.
const savedWar = ({ war_tag, war }) => ({
  warTag: war_tag, attacksPerMember: 1, startTime: war.start.replace(/[-:]/g, ""), endTime: war.end.replace(/[-:]/g, ""),
  clan: { tag: war.us.tag, name: war.us.name, members: war.players.map((p) => ({ tag: p.tag, name: p.name, attacks: p.attack ? [p.attack] : [] })) },
  opponent: { tag: war.them.tag, name: war.them.name },
});

// Line-ups change while a war is being prepared. Takes back waiting alerts of players who are no longer in the war.
async function dropOld(rows, warIds, onlyUser) {
  const waiting = await db(`notify_queue?kind=in.(war_start,war_12h,war_3h)&sent_at=is.null&expires_at=gt.${enc(new Date().toISOString())}${onlyUser ? `&discord_id=eq.${enc(onlyUser)}` : ""}&select=id`);
  const old = waiting.map((r) => r.id).filter((id) => warIds.has(id.split("|")[2]) && !rows.has(id));
  for (let i = 0; i < old.length; i += 50) await db(`notify_queue?sent_at=is.null&id=in.(${enc(old.slice(i, i + 50).map((id) => `"${id}"`).join(","))})`, { method: "DELETE" });
}

// Checks every opted-in member (or only `onlyUser`). `cwl`: the season's saved CWL wars. Those count whichever clan the
// player is in right now, because after the spin players go back to their FWA clan and only visit to attack.
// Safe to run as often as you like: each alert has a fixed ID.
async function scanWars({ onlyUser, cwl = [], now = Date.now() } = {}) {
  const users = onlyUser ? [onlyUser] : (await db("notify_settings?war=is.true&select=discord_id")).map((u) => u.discord_id);
  const owners = new Map(); // player tag -> Discord IDs
  await pool(users, 8, async (id) => {
    for (const l of await linksFor(id)) owners.set(l.player_tag, [...(owners.get(l.player_tag) || []), id]);
  });

  const clans = new Map(); // clan tag -> name
  await pool(owners.keys(), 8, async (tag) => {
    const p = await coc(`/players/${enc(tag)}`).catch(() => null);
    if (p && p.clan) clans.set(p.clan.tag, p.clan.name);
  });

  const rows = new Map(), privateLogs = [], warIds = new Set();
  const add = (w, clanTag) => {
    if (w.warTag) warIds.add(w.warTag.replace(/#/g, ""));
    for (const r of alertsFor(w, clanTag, owners, now)) rows.set(r.id, r);
  };
  const live = cwl.filter((r) => Date.parse(r.war.end) > now), inCwl = new Set(live.map((r) => r.clan_tag));
  for (const r of live) add(savedWar(r), r.war.us.tag);
  await pool(clans.keys(), 5, async (clanTag) => {
    if (inCwl.has(clanTag)) return;
    const { wars, isPrivate } = await warsOf(clanTag);
    if (isPrivate) privateLogs.push(clans.get(clanTag));
    for (const w of wars) add(w, clanTag);
  });
  // Upsert without touching sent_at, so times and attack counts stay fresh but nothing is sent twice.
  if (rows.size) await db("notify_queue", { method: "POST", body: [...rows.values()], prefer: "resolution=merge-duplicates,return=minimal" });
  if (warIds.size) await dropOld(rows, warIds, onlyUser).catch((e) => console.error("old war alerts:", e.message));
  return { alerts: rows.size, privateLogs };
}

module.exports = { isThisCwl, groupNote, scanWars, warsOf, pool, cocTime, plural };
