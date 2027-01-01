// Who is signing up (member, visitor or guest) and the CWL notifications for staff and players.
const { db } = require("./db");
const { enc } = require("./coc");
const { staffDiscordIds } = require("./auth");
const { staffWebhook } = require("./push");
const { DEFAULT_FAMILY } = require("./family");

// ---------- Member types ----------
// member:  the account is in one of the family clans, or the person has a member role in
//          Discord (env DUSK_MEMBER_ROLES, role names or IDs, default "Member").
// visitor: in the Discord server, but not a member.
// guest:   not in the Discord server (website only). If Dusk can't say, they count as a visitor.
const TIERS = ["member", "visitor", "guest"];
const TIER_NAMES = { member: "Clan member", visitor: "Visitor", guest: "Guest" };
const defaultTags = new Set(DEFAULT_FAMILY.map((c) => c.tag));

// family: the tags of the current family clans (familyTags() in family.js).
function tierOf(player, memberContext, family = defaultTags) {
  if (player?.clan && family.has(player.clan.tag)) return "member";
  const d = memberContext?.discord;
  if (!d || !["member", "nonmember"].includes(d.status)) return "visitor"; // Dusk down or unsure
  if (d.status === "nonmember") return "guest";
  const wanted = String(process.env.DUSK_MEMBER_ROLES || "Member").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return (d.roles || []).some((r) => wanted.includes(String(r.id)) || wanted.includes(String(r.name).trim().toLowerCase())) ? "member" : "visitor";
}

// The season's limit for a group, or null for no limit. Members have no limit.
function tierLimit(season, tier) {
  const v = tier === "visitor" ? season.visitor_limit : tier === "guest" ? season.guest_limit : null;
  return Number.isInteger(v) && v >= 0 ? v : null;
}

// ---------- Notifications ----------
// They go through notify_queue and are sent by the timer (/api/notify tick), like other alerts.
const CHANNEL = "staff-channel";
const DAY = 24 * 3600 * 1000;

// Everyone who should get staff alerts: STAFF_DISCORD_IDS, plus anyone who logged in to the
// staff panel with Discord in the last 30 days (that includes people let in by their Staff role).
async function staffRecipients() {
  const since = enc(new Date(Date.now() - 30 * DAY).toISOString());
  const logins = await db(`staff_log?action=eq.login&at=gt.${since}&select=detail&limit=500`).catch(() => []);
  const ids = new Set(staffDiscordIds());
  for (const l of logins) if (l.detail && /^\d{15,22}$/.test(String(l.detail.id || ""))) ids.add(String(l.detail.id));
  return [...ids];
}

const queue = (rows) => rows.length
  ? db("notify_queue", { method: "POST", body: rows, prefer: "resolution=ignore-duplicates,return=minimal" })
  : Promise.resolve();

// A message for all staff (their devices, and the staff Discord channel if STAFF_WEBHOOK_URL is set).
async function tellStaff(key, title, body, { webhook = !!staffWebhook() } = {}) {
  const now = new Date();
  const ids = [...(await staffRecipients()), ...(webhook ? [CHANNEL] : [])];
  await queue(ids.map((id) => ({
    id: `staff|${id}|${key}`, discord_id: id, kind: "staff", player_tag: null, title, body, url: "/staff",
    due_at: now.toISOString(), expires_at: new Date(+now + DAY).toISOString(),
  })));
}

// "You're in <clan>" for players staff placed or moved. regs: [{ player_tag, name, discord_id }].
async function tellPlaced(regs, clan, season) {
  const now = new Date();
  await queue(regs.filter((r) => r.discord_id).map((r) => ({
    id: `cwl_placed|${season.id}|${r.player_tag}|${clan.tag}`, discord_id: r.discord_id, kind: "cwl_placed", player_tag: r.player_tag,
    title: `⚔️ ${r.name} is in ${clan.name} for CWL`,
    body: `Join ${clan.name} in the game before ${new Date(season.join_by).toUTCString().slice(0, 22)} UTC.`,
    url: "/lazy-cwl#status", due_at: now.toISOString(), expires_at: season.join_by,
  })));
}

// 24 hours before "join by": a reminder for every placed player who has a Discord ID. Whether
// they already joined is checked when it is sent (see cwlJoinBody), so nobody who joined gets it.
async function queueJoinReminders(season, now = Date.now()) {
  if (!season || season.spun_at) return;
  const joinBy = Date.parse(season.join_by);
  if (!(now >= joinBy - DAY && now < joinBy)) return;
  const regs = await db("registrations?assigned_clan=not.is.null&discord_id=not.is.null&select=player_tag,name,discord_id,assigned_clan");
  const names = new Map(season.clans.map((c) => [c.tag, c.name]));
  await queue(regs.filter((r) => names.has(r.assigned_clan)).map((r) => ({
    id: `cwl_join|${season.id}|${r.player_tag}`, discord_id: r.discord_id, kind: "cwl_join", player_tag: r.player_tag,
    title: `⏰ ${r.name}: join ${names.get(r.assigned_clan)}`,
    body: `CWL starts soon. Join ${names.get(r.assigned_clan)} in the game within 24 hours.`,
    url: "/lazy-cwl#status", due_at: new Date(now).toISOString(), expires_at: season.join_by,
  })));
}

module.exports = { TIERS, TIER_NAMES, tierOf, tierLimit, staffRecipients, tellStaff, tellPlaced, queueJoinReminders, CHANNEL };
