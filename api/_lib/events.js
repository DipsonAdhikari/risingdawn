// Raid weekend, clan games and CWL: when they run, what each account has done, and the reminders for them.
const { coc, enc } = require("./coc");
const { db } = require("./db");
const { linksFor } = require("./links");
const { currentSeason } = require("./season");
const { currentWars, inSeason } = require("./cwl-wars");
const { warsOf, cocTime, pool, plural } = require("./wars");

const HOUR = 3600 * 1000, DAY = 24 * HOUR;
// 4,000 points earns a player the extra clan games reward. They can go on to 10,000.
const GAMES_GOAL = 4000;
const MIN_TH = 6; // raids and clan games both unlock at Town Hall 6

// ---------- Dates (UTC) ----------
// These follow Supercell's usual schedule. If an event moves, change it here.
// Each one gives the event that is running now or, if none is, the next one.
function raidWindow(now = Date.now()) {
  const d = new Date(now - 7 * HOUR); // pretend the weekend ends at midnight
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 7 - sinceMonday, 7);
  return { start: end - 3 * DAY, end }; // Friday 07:00 to Monday 07:00
}

function monthly(now, firstDay, lastDay) {
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const next = now >= Date.UTC(y, m, lastDay, 8) ? 1 : 0;
  return { start: Date.UTC(y, m + next, firstDay, 8), end: Date.UTC(y, m + next, lastDay, 8) };
}
const gamesWindow = (now = Date.now()) => monthly(now, 22, 28);
function cwlWindow(now = Date.now()) {
  const w = monthly(now, 1, 11);
  return { ...w, signupEnd: w.start + 2 * DAY };
}

// ---------- Clash API, remembered for a minute so several accounts in one clan cost one request ----------
const memory = new Map();
function remember(key, load) {
  const now = Date.now(), hit = memory.get(key);
  if (hit && hit.until > now) return hit.value;
  if (memory.size > 1000) memory.clear();
  const value = load();
  memory.set(key, { value, until: now + 60000 });
  value.catch(() => memory.delete(key));
  return value;
}
const playerOf = (tag) => remember(`player|${tag}`, () => coc(`/players/${enc(tag)}`));
const raidOf = (clanTag) => remember(`raid|${clanTag}`, () => coc(`/clans/${enc(clanTag)}/capitalraidseasons?limit=1`));
const clanWars = (clanTag) => remember(`war|${clanTag}`, () => warsOf(clanTag));

// ---------- Raid weekend ----------
// null = can't raid (no clan, or Town Hall too low), so there is nothing to do.
async function raidProgress(player, now = Date.now()) {
  if (!player?.clan || player.townHallLevel < MIN_TH) return null;
  let data;
  try {
    data = await raidOf(player.clan.tag);
  } catch (e) {
    if (e.status === 403) return { isPrivate: true };
    throw e;
  }
  const season = data?.items?.[0];
  // Before the clan's first attack of the weekend, the newest entry is still last week's.
  const current = season && cocTime(season.endTime) > now ? season : null;
  const m = (current?.members || []).find((x) => x.tag === player.tag);
  // Everyone gets 5 attacks, plus 1 for finishing off a district.
  return m ? { used: m.attacks, limit: m.attackLimit + m.bonusAttackLimit, looted: m.capitalResourcesLooted } : { used: 0, limit: 5, looted: 0 };
}

// ---------- Clan games ----------
const lifetimePoints = (player) => (player?.achievements || []).find((a) => a.name === "Games Champion")?.value;
const gamesId = (w, tag) => `${new Date(w.start).toISOString().slice(0, 7)}|${tag}`;
const listOf = (values) => `in.(${enc(values.map((v) => `"${v}"`).join(","))})`;

// Saved starting totals for these tags. Saves the missing ones, from two days before the start.
async function startingPoints(tags, now = Date.now()) {
  const w = gamesWindow(now), out = new Map();
  if (!tags.length || now < w.start - 2 * DAY) return out;
  const rows = await db(`games_start?id=${listOf(tags.map((t) => gamesId(w, t)))}&select=id,points,late`);
  for (const r of rows) out.set(r.id.split("|")[1], { points: r.points, late: r.late });

  const fresh = [];
  await pool(tags.filter((t) => !out.has(t)), 8, async (tag) => {
    const points = lifetimePoints(await playerOf(tag).catch(() => null));
    if (points === undefined) return;
    const late = now >= w.start;
    out.set(tag, { points, late });
    fresh.push({ id: gamesId(w, tag), points, late });
  });
  if (fresh.length) await db("games_start", { method: "POST", body: fresh, prefer: "resolution=ignore-duplicates,return=minimal" });
  return out;
}

function gamesProgress(player, base, now = Date.now()) {
  const total = lifetimePoints(player);
  if (total === undefined || !base || player.townHallLevel < MIN_TH || now < gamesWindow(now).start) return null;
  return { points: Math.max(0, total - base.points), goal: GAMES_GOAL, late: base.late };
}

// Called by the timer around the games: saves the starting total of every linked account, a batch at a time.
async function saveStartingPoints(now = Date.now(), batch = 100) {
  const w = gamesWindow(now);
  if (now < w.start - 2 * DAY) return 0;
  const month = gamesId(w, "");
  const all = async (path) => {
    const out = [];
    for (let page; !page || page.length === 1000; out.push(...page)) page = await db(`${path}&limit=1000&offset=${out.length}`);
    return out;
  };
  const [links, saved] = await Promise.all([
    all("player_links?select=player_tag&order=player_tag"),
    all(`games_start?taken_at=gte.${enc(new Date(w.start - 2 * DAY).toISOString())}&select=id&order=id`),
  ]);
  const have = new Set(saved.map((r) => r.id));
  const missing = links.map((l) => l.player_tag).filter((t) => !have.has(month + t)).slice(0, batch);
  await startingPoints(missing, now);
  return missing.length;
}

// ---------- Clan war and CWL ----------
async function warProgress(player, now = Date.now()) {
  if (!player?.clan) return null;
  const { wars, isPrivate } = await clanWars(player.clan.tag);
  if (isPrivate) return { isPrivate: true };
  const mine = [];
  for (const w of wars) {
    const ours = w.clan?.tag === player.clan.tag ? w.clan : w.opponent, enemy = ours === w.clan ? w.opponent : w.clan;
    const m = (ours?.members || []).find((x) => x.tag === player.tag), end = cocTime(w.endTime);
    if (m && end > now) mine.push({ cwl: !!w.warTag, enemy: enemy?.name || "?", start: cocTime(w.startTime), end, used: (m.attacks || []).length, limit: w.attacksPerMember || 2 });
  }
  mine.sort((a, b) => a.start - b.start); // the one being fought comes before the one being prepared
  return mine[0] || { none: true, clanAtWar: wars.length > 0 };
}

// ---------- Our own CWL ----------
// From the saved CWL wars, so it also works while the player is back in an FWA clan.
const endOf = (r) => Date.parse(r.war.end), startOf = (r) => Date.parse(r.war.start);
const liveWars = (rows, now) => rows.filter((r) => endOf(r) > now).sort((a, b) => startOf(a) - startOf(b));

// One account: today's war, or the one being prepared. placed = the clan they signed up for. null = not in our CWL.
function cwlProgress(tag, placed, season, rows, now = Date.now()) {
  const playing = (r) => r.war.players.find((p) => p.tag === tag);
  const mine = rows.filter(playing).sort((a, b) => a.day - b.day);
  const clanTag = mine.length ? mine[mine.length - 1].clan_tag : placed;
  const all = rows.filter((r) => r.clan_tag === clanTag);
  if (!all.length) return null;
  const clan = season.clans.find((c) => c.tag === clanTag)?.name || all[0].war.us.name;
  const [today, next] = liveWars(all, now);
  if (!today) return { clan, over: true, used: mine.filter((r) => playing(r).attack).length, limit: mine.length };
  const me = playing(today);
  return { clan, clanTag, day: today.day, enemy: today.war.them.name, start: startOf(today), end: endOf(today), plays: !!me, used: me && me.attack ? 1 : 0, limit: 1,
    next: next && playing(next) ? { day: next.day, start: startOf(next) } : null };
}

// The CWL card: the day being fought or prepared, in the member's own CWL clans if they have any.
function cwlEvent(rows, clanTags, now = Date.now()) {
  const w = cwlWindow(now);
  if (!rows.length) return w;
  const own = rows.filter((r) => clanTags.includes(r.clan_tag)), list = own.length ? own : rows, [r] = liveWars(list, now);
  if (r) return { ...w, war: { day: r.day, rounds: r.rounds, start: startOf(r), end: endOf(r) } };
  return Math.max(...list.map((x) => x.day)) >= list[0].rounds ? { ...cwlWindow(w.end), over: true } : w;
}

// ---------- The "This week" part of the Tracker page ----------
async function thisWeek(discordId, now = Date.now(), linkOpts = {}) {
  const raid = raidWindow(now), games = gamesWindow(now);
  const links = await linksFor(discordId, linkOpts);
  const base = await startingPoints(links.map((l) => l.player_tag), now);
  const season = await currentSeason().catch(() => null);
  const rows = season && inSeason(season, now) ? await currentWars(season, now).catch(() => []) : [];
  const signed = rows.length && links.length ? await db(`registrations?player_tag=${listOf(links.map((l) => l.player_tag))}&select=player_tag,assigned_clan`).catch(() => []) : [];
  const placed = new Map(signed.map((r) => [r.player_tag, r.assigned_clan]));
  const accounts = new Array(links.length);
  await pool(links.entries(), 5, async ([i, l]) => {
    const a = { tag: l.player_tag, name: l.name || l.player_tag, clan: null, cwl: cwlProgress(l.player_tag, placed.get(l.player_tag), season, rows, now) };
    accounts[i] = a;
    // One part failing (say, the game is in maintenance) must not hide the others.
    const part = (p) => Promise.resolve(p).catch((e) => { console.error("this week:", e.message); return { failed: true }; });
    const player = await playerOf(l.player_tag).catch(() => null);
    if (!player) { a.failed = true; return; }
    a.name = player.name; a.clan = player.clan?.name || null;
    const [w, r] = await Promise.all([part(warProgress(player, now)), now >= raid.start ? part(raidProgress(player, now)) : null]);
    a.war = a.cwl && w && w.cwl ? { none: true } : w; // CWL has its own column
    a.raid = r; a.games = gamesProgress(player, base.get(l.player_tag), now);
  });
  const cwl = cwlEvent(rows, accounts.filter((a) => a.cwl && a.cwl.clanTag).map((a) => a.cwl.clanTag), now);
  return { now, events: { raid, games, cwl }, accounts };
}

// ---------- Reminders ----------
const REMINDERS = [
  { kind: "raid_12h", setting: "raid", window: raidWindow, before: 12, lasts: 2, title: "🏰 12 hours of raid weekend left!" },
  { kind: "raid_3h", setting: "raid", window: raidWindow, before: 3, lasts: 2, title: "🏰 3 hours of raid weekend left!" },
  { kind: "games_24h", setting: "games", window: gamesWindow, before: 24, lasts: 6, title: "🎮 Clan games end in 24 hours!" },
];
const settingFor = (kind) => (kind === "upgrade" ? "upgrades" : REMINDERS.find((r) => r.kind === kind)?.setting || "war");
const isReminder = (kind) => REMINDERS.some((r) => r.kind === kind);

// Queues the next raid and clan games reminders. Each has a fixed ID, so doing this again changes nothing.
async function queueReminders({ onlyUser, now = Date.now() } = {}) {
  const users = await db(`notify_settings?select=discord_id,raid,games${onlyUser ? `&discord_id=eq.${enc(onlyUser)}` : ""}`);
  const rows = [];
  for (const r of REMINDERS) {
    const { end } = r.window(now), due = end - r.before * HOUR, expires = due + r.lasts * HOUR;
    if (expires <= now) continue;
    for (const u of users.filter((x) => x[r.setting])) {
      rows.push({
        id: `${r.kind}|${u.discord_id}|${new Date(end).toISOString().slice(0, 10)}`, discord_id: u.discord_id, kind: r.kind, player_tag: null,
        title: r.title, body: "", url: "/tracker", due_at: new Date(due).toISOString(), expires_at: new Date(expires).toISOString(),
      });
    }
  }
  if (rows.length) await db("notify_queue", { method: "POST", body: rows, prefer: "resolution=merge-duplicates,return=minimal" });
}

// The reminder's text, worked out at the moment it is sent. "" = everything is done, so don't send it.
async function reminderBody(kind, discordId, now = Date.now()) {
  const tags = (await linksFor(discordId)).map((l) => l.player_tag);
  const players = (await Promise.all(tags.map(playerOf))).filter((p) => p && p.clan);
  const lines = [];
  if (kind === "games_24h") {
    const base = await startingPoints(players.map((p) => p.tag), now);
    for (const p of players) {
      const g = gamesProgress(p, base.get(p.tag), now);
      if (g && g.points < g.goal) lines.push(`${p.name}: ${g.late ? "at least " : ""}${g.points.toLocaleString("en-US")} of ${g.goal.toLocaleString("en-US")} points`);
    }
  } else {
    for (const p of players) {
      const r = await raidProgress(p, now);
      if (r && !r.isPrivate && r.used < r.limit) lines.push(`${p.name}: ${plural(r.limit - r.used, "attack")} left`);
    }
  }
  return lines.join("\n");
}

module.exports = { cwlProgress, cwlEvent, raidWindow, gamesWindow, cwlWindow, thisWeek, queueReminders, reminderBody, saveStartingPoints, settingFor, isReminder, memory };
