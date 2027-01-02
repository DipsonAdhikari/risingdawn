// Upgrade tracker and alerts.
//   GET                                       -> the signed-in member's settings, villages and upcoming alerts (from our database, fast)
//   GET ?sync=1                               -> the same, after asking Dusk for newly linked accounts (slower)
//   GET ?week=1                               -> raid weekend, clan games, CWL and war progress of their accounts
//   POST { action: "settings", war, raid, games, upgrades, dm }
//   POST { action: "subscribe", subscription } / { action: "unsubscribe", endpoint }  this device's browser notifications
//   POST { action: "import", data }           -> save a village export (must be an account linked to this member)
//   POST { action: "forget", tag }            -> stop tracking a village
//   POST { action: "test" }                   -> send a test alert
//   POST { action: "tick" }                   -> called every 2 minutes by Supabase (see cron.sql), needs CRON_SECRET
const crypto = require("node:crypto");
const { db } = require("./_lib/db");
const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { readSession, constantTimeEqual } = require("./_lib/auth");
const { linksFor, linkFor } = require("./_lib/links");
const { parseVillage, VillageError } = require("./_lib/village");
const { pushReady, dmReady, validSubscription, deliver, staffWebhook, sendToStaffChannel } = require("./_lib/push");
const { scanWars, pool } = require("./_lib/wars");
const { currentSeason, takenSpots, shortAlert } = require("./_lib/season");
const { thisWeek, queueReminders, reminderBody, saveStartingPoints, settingFor, isReminder } = require("./_lib/events");
const { staffRecipients, queueJoinReminders } = require("./_lib/cwl-people");
const { checkSpin } = require("./_lib/spin");
const { refreshWars, currentWars } = require("./_lib/cwl-wars");
const { countIfDue } = require("./_lib/donations");

// CWL messages to players ("you're placed", "join your clan") have no on/off switch: anyone
// who turned on notifications on this device gets them.
const isCwl = (kind) => kind === "cwl_placed" || kind === "cwl_join";

// The "join your clan" reminder is only sent if the account is still placed and not in its clan yet.
async function stillNeedsToJoin(row) {
  const [reg] = await db(`registrations?player_tag=eq.${enc(row.player_tag)}&select=assigned_clan`);
  if (!reg || !reg.assigned_clan) return false;
  const p = await coc(`/players/${enc(row.player_tag)}`).catch(() => null);
  return !(p && p.clan && p.clan.tag === reg.assigned_clan);
}

const MAX_DEVICES = 10;
const SWITCHES = ["war", "raid", "games", "upgrades", "dm"];
const inList = (values) => `in.(${enc(values.map((v) => `"${v}"`).join(","))})`;
const upsert = (table, body) => db(table, { method: "POST", body, prefer: "resolution=merge-duplicates,return=minimal" });

async function settingsOf(id) {
  const [row] = await db(`notify_settings?discord_id=eq.${enc(id)}&select=${SWITCHES},tested_at`);
  return row || { ...Object.fromEntries(SWITCHES.map((k) => [k, false])), tested_at: null };
}
const subsOf = (id) => db(`push_subs?discord_id=eq.${enc(id)}&select=*`);

async function overview(user, { dusk = false } = {}) {
  const now = enc(new Date().toISOString());
  const [links, settings, subs, villages, alerts] = await Promise.all([
    linksFor(user.id, { dusk }),
    settingsOf(user.id),
    subsOf(user.id),
    db(`villages?discord_id=eq.${enc(user.id)}&select=*&order=town_hall.desc.nullslast`),
    db(`notify_queue?discord_id=eq.${enc(user.id)}&kind=neq.upgrade&sent_at=is.null&due_at=gt.${now}&select=kind,title,body,due_at&order=due_at&limit=30`),
  ]);
  const linked = new Set(links.map((l) => l.player_tag));
  return {
    user: { id: user.id, username: user.displayName },
    accounts: links.map((l) => ({ tag: l.player_tag, name: l.name || l.player_tag, th: l.town_hall || null })),
    settings: Object.fromEntries(SWITCHES.map((k) => [k, settings[k]])),
    endpoints: subs.map((s) => s.endpoint),
    villages: villages.filter((v) => linked.has(v.player_tag))
      .map((v) => ({ tag: v.player_tag, name: v.name, th: v.town_hall, exportedAt: v.exported_at, upgrades: v.upgrades, boosted: v.boosted })),
    // Leaves out alerts that are switched off, and "3 hours left" when every attack is already done.
    alerts: alerts.filter((a) => settings[settingFor(a.kind)] && !(a.kind === "war_3h" && !a.body))
      .slice(0, 8).map((a) => ({ kind: a.kind, title: a.title, at: a.due_at })),
  };
}

async function importVillage(user, input) {
  const v = parseVillage(input);
  const link = await linkFor(user.id, v.tag, { dusk: true });
  if (!link) throw new VillageError(`That village is ${v.tag}, which isn't linked to your Discord yet. Link it first, then paste again.`);
  const [old] = await db(`villages?player_tag=eq.${enc(v.tag)}&discord_id=eq.${enc(user.id)}&select=exported_at`);
  if (old && new Date(old.exported_at) > new Date(v.exportedAt)) throw new VillageError("You already pasted newer data for this village. Copy a fresh export from the game.");
  const name = link.name || (await coc(`/players/${enc(v.tag)}`).catch(() => null))?.name || v.tag;

  await upsert("villages", {
    player_tag: v.tag, discord_id: user.id, name, town_hall: v.townHall, exported_at: v.exportedAt,
    upgrades: v.upgrades, boosted: v.boosted, updated_at: new Date().toISOString(),
  });
  // The new export replaces every alert still waiting for this village.
  await db(`notify_queue?player_tag=eq.${enc(v.tag)}&kind=eq.upgrade&sent_at=is.null`, { method: "DELETE" });
  const rows = v.upgrades.filter((u) => new Date(u.finishAt) > new Date()).map((u) => ({
    id: `upgrade|${crypto.randomUUID()}`, discord_id: user.id, kind: "upgrade", player_tag: v.tag,
    title: u.name + (u.to ? ` level ${u.to}` : ""), body: name, url: "/tracker",
    due_at: u.finishAt, expires_at: new Date(new Date(u.finishAt).getTime() + 12 * 3600 * 1000).toISOString(),
  }));
  if (rows.length) await db("notify_queue", { method: "POST", body: rows, prefer: "return=minimal" });
  return { name, found: rows.length };
}

// What the member reads. Upgrades of one village that finish together become one alert.
function messageFor(rows) {
  const [r] = rows;
  if (r.kind !== "upgrade") return { title: r.title, body: r.body, url: r.url, tag: r.id };
  const title = rows.length === 1 ? `🔨 ${r.title} is ready!` : `🔨 ${rows.length} upgrades are ready!`;
  return { title, body: rows.length === 1 ? r.body : `${r.body}: ${rows.map((x) => x.title).join(", ")}`, url: r.url, tag: r.id };
}

// Tells staff when a clan doesn't have enough players for its war, 24 and 12 hours before the CWL spin.
// Each alert has a fixed ID per person, so it is only queued once.
const STAFF = "staff", CHANNEL = "staff-channel";
async function queueStaffAlerts() {
  const season = await currentSeason();
  const alert = season && shortAlert(season, await takenSpots());
  if (!alert) return;
  const rows = [...(await staffRecipients()), ...(staffWebhook() ? [CHANNEL] : [])].map((id) => ({
    id: `${STAFF}|${id}|${alert.key}`, discord_id: id, kind: STAFF, player_tag: null, title: alert.title, body: alert.body, url: "/staff",
    due_at: new Date().toISOString(), expires_at: alert.expiresAt,
  }));
  if (rows.length) await db("notify_queue", { method: "POST", body: rows, prefer: "resolution=ignore-duplicates,return=minimal" });
}

async function sendDue() {
  const now = enc(new Date().toISOString());
  const due = await db(`notify_queue?sent_at=is.null&due_at=lte.${now}&expires_at=gt.${now}&attempts=lt.4&select=*&order=due_at&limit=200`);
  if (!due.length) return 0;

  const ids = [...new Set(due.map((r) => r.discord_id))];
  const [settings, subs] = await Promise.all([
    db(`notify_settings?discord_id=${inList(ids)}&select=*`),
    db(`push_subs?discord_id=${inList(ids)}&select=*`),
  ]);
  const groups = new Map();
  for (const r of due) {
    const key = r.kind === "upgrade" ? `${r.discord_id}|${r.player_tag}` : r.id;
    groups.set(key, [...(groups.get(key) || []), r]);
  }

  let sent = 0;
  await pool(groups.values(), 10, async (group) => {
    // Claim the rows first: if two runs overlap, only one of them gets each alert.
    const rows = await db(`notify_queue?id=${inList(group.map((r) => r.id))}&sent_at=is.null`, {
      method: "PATCH", body: { sent_at: new Date().toISOString() }, prefer: "return=representation",
    });
    if (!rows || !rows.length) return;
    const id = rows[0].discord_id, s = settings.find((x) => x.discord_id === id);
    const forStaff = rows[0].kind === STAFF; // goes to all staff, so it has no on/off switch
    const cwl = isCwl(rows[0].kind);
    if (!forStaff && !cwl && (!s || !s[settingFor(rows[0].kind)])) return; // turned off since
    if (rows[0].kind === "cwl_join" && !(await stillNeedsToJoin(rows[0]).catch(() => true))) return; // already joined
    const tryLater = () => db(`notify_queue?id=${inList(rows.map((r) => r.id))}`, { method: "PATCH", body: { sent_at: null, attempts: rows[0].attempts + 1 }, prefer: "return=minimal" });
    if (isReminder(rows[0].kind)) {
      try {
        rows[0].body = await reminderBody(rows[0].kind, id);
      } catch (e) {
        console.error("reminder:", e.message);
        if (rows[0].attempts < 3) return tryLater();
        rows[0].body = "Check the game to see if you have anything left to do."; // Clash API still down: better than silence
      }
    }
    if (!rows[0].body) return; // nothing left to do, so no reminder
    const result = id === CHANNEL ? await sendToStaffChannel(messageFor(rows))
      : await deliver({ discordId: id, subs: subs.filter((x) => x.discord_id === id), dm: forStaff || !!(s && s.dm) }, messageFor(rows));
    sent += result.sent ? 1 : 0;
    if (result.retry) await tryLater();
  });
  return sent;
}

async function tick(now = new Date()) {
  const iso = enc(now.toISOString());
  // First, so nothing slow further down can hold it up: donations given and received.
  const season = await currentSeason().catch(() => null);
  await countIfDue(season, +now).catch((e) => console.error("donations:", e.message));
  // Look for wars twice an hour, and again right before a war alert, so its line-up and attack count are current.
  const soon = await db(`notify_queue?sent_at=is.null&kind=${inList(["war_start", "war_12h", "war_3h"])}&due_at=lte.${iso}&expires_at=gt.${iso}&select=id&limit=1`);
  const halfHour = now.getUTCMinutes() % 30 < 2;
  if (halfHour || soon.length) {
    const cwl = season ? await refreshWars(season, { now: +now }).catch((e) => { console.error("cwl wars:", e.message); return []; }) : [];
    await scanWars({ cwl }).catch((e) => console.error("war scan:", e.message));
  }
  if (halfHour) await queueReminders().catch((e) => console.error("reminders:", e.message));
  await queueStaffAlerts().catch((e) => console.error("staff alerts:", e.message));
  if (halfHour) await queueJoinReminders(await currentSeason()).catch((e) => console.error("cwl join reminders:", e.message));
  // Around the CWL spin (a day either side), every run: has each clan matched yet? (see _lib/spin.js)
  await checkSpin(await currentSeason(), { now: +now }).catch((e) => console.error("cwl spin:", e.message));
  const sent = await sendDue();
  // Every 10 minutes during CWL: save the war results for the Lazy CWL page.
  if (season && now.getUTCMinutes() % 10 >= 4 && now.getUTCMinutes() % 10 < 6) {
    await refreshWars(season, { now: +now }).catch((e) => console.error("cwl wars:", e.message));
  }
  if (now.getUTCMinutes() % 10 < 2) await saveStartingPoints().catch((e) => console.error("clan games totals:", e.message));
  if (now.getUTCHours() === 4 && now.getUTCMinutes() < 2) {
    await db(`notify_queue?due_at=lt.${enc(new Date(now - 14 * 86400000).toISOString())}`, { method: "DELETE" });
    await db(`games_start?taken_at=lt.${enc(new Date(now - 60 * 86400000).toISOString())}`, { method: "DELETE" });
  }
  return { ok: true, sent };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const features = { vapidKey: pushReady() ? process.env.VAPID_PUBLIC_KEY : null, dm: dmReady() };
    const user = readSession(req);
    if (req.method === "GET" && new URL(req.url, "http://localhost").searchParams.get("week")) {
      if (!user) return res.status(401).json({ error: "Log in with Discord first." });
      return res.status(200).json(await thisWeek(user.id));
    }
    const dusk = new URL(req.url, "http://localhost").searchParams.has("sync");
    if (req.method === "GET") return res.status(200).json({ ...features, ...(user ? await overview(user, { dusk }) : { user: null }) });

    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST only" });
    // JSON only: another website's form can't send this, so it can't act for a signed-in member.
    if (!String(req.headers["content-type"] || "").includes("application/json")) return res.status(415).json({ error: "Send JSON." });
    const body = req.body && typeof req.body === "object" ? req.body : {};

    if (body.action === "tick") {
      const secret = process.env.CRON_SECRET || "";
      if (secret.length < 16 || !constantTimeEqual(req.headers.authorization, `Bearer ${secret}`)) return res.status(401).json({ error: "Wrong secret." });
      return res.status(200).json(await tick());
    }

    if (!user) return res.status(401).json({ error: "Log in with Discord first." });
    const done = async (extra) => res.status(200).json({ ok: true, ...features, ...(await overview(user)), ...extra });

    switch (body.action) {
      case "settings": {
        const now = { ...(await settingsOf(user.id)) };
        const next = { discord_id: user.id, updated_at: new Date().toISOString() };
        for (const k of SWITCHES) next[k] = typeof body[k] === "boolean" ? body[k] : now[k];
        if (next.dm && !dmReady()) next.dm = false;
        if (next.dm && !now.dm) {
          const r = await deliver({ discordId: user.id, subs: [], dm: true }, { title: "Rising Dawn alerts are on 🎉", body: "I'll message you here from now on." });
          if (!r.sent) return res.status(400).json({ error: "Couldn't message you on Discord. Join the Rising Dawn server and allow direct messages from server members, then try again." });
        }
        await upsert("notify_settings", next);
        let privateLogs = [];
        if (next.war && !now.war) {
          const season = await currentSeason().catch(() => null), cwl = season ? await currentWars(season).catch(() => []) : [];
          privateLogs = (await scanWars({ onlyUser: user.id, cwl })).privateLogs;
        }
        if ((next.raid && !now.raid) || (next.games && !now.games)) await queueReminders({ onlyUser: user.id });
        return done({ privateLogs });
      }
      case "subscribe": {
        const s = body.subscription;
        if (!pushReady()) return res.status(503).json({ error: "Browser notifications aren't set up on the site yet." });
        if (!validSubscription(s)) return res.status(400).json({ error: "This browser's notification address isn't supported." });
        const subs = await subsOf(user.id);
        if (subs.length >= MAX_DEVICES && !subs.some((x) => x.endpoint === s.endpoint)) return res.status(400).json({ error: `You can use up to ${MAX_DEVICES} devices.` });
        await upsert("push_subs", { endpoint: s.endpoint, discord_id: user.id, p256dh: s.keys.p256dh, auth: s.keys.auth });
        return done();
      }
      case "unsubscribe":
        await db(`push_subs?endpoint=eq.${enc(String(body.endpoint || ""))}&discord_id=eq.${enc(user.id)}`, { method: "DELETE" });
        return done();
      case "import":
        return done({ imported: await importVillage(user, body.data) });
      case "forget": {
        const tag = normTag(body.tag);
        if (!validTag(tag)) return res.status(400).json({ error: "That player tag isn't valid." });
        const mine = `player_tag=eq.${enc(tag)}&discord_id=eq.${enc(user.id)}`;
        await db(`notify_queue?${mine}&sent_at=is.null`, { method: "DELETE" });
        await db(`villages?${mine}`, { method: "DELETE" });
        return done();
      }
      case "test": {
        const s = await settingsOf(user.id);
        if (s.tested_at && Date.now() - new Date(s.tested_at) < 20000) return res.status(429).json({ error: "Wait a few seconds before sending another test." });
        await upsert("notify_settings", { ...s, discord_id: user.id, tested_at: new Date().toISOString() });
        const r = await deliver({ discordId: user.id, subs: await subsOf(user.id), dm: s.dm }, { title: "🔔 It works!", body: "Your Rising Dawn alerts will look like this.", url: "/tracker", tag: "test" });
        if (!r.sent) return res.status(400).json({ error: "The test couldn't be delivered. Turn notifications on for this device, then try again." });
        return res.status(200).json({ ok: true });
      }
      default:
        return res.status(400).json({ error: "Unknown action." });
    }
  } catch (e) {
    if (e instanceof VillageError) return res.status(400).json({ error: e.message });
    console.error("notify:", e.message);
    if (/Database \d+/.test(e.message) && /notify_|push_subs|villages|games_start/.test(e.message)) return res.status(500).json({ error: "The tracker's database tables are missing. Run the latest schema.sql in Supabase." });
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};
