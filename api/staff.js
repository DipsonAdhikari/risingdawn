// Staff panel API. Every action needs a staff session (cookie), created by logging in with
// ADMIN_PASSWORD or by signing in with Discord as a user listed in STAFF_DISCORD_IDS.
//
//   GET  /api/staff                      -> { staff, registrations, clans, slots }
//   GET  /api/staff?view=log             -> { log }
//   POST { action: "login", password, name }
//   POST { action: "discord-login" }     (uses the Discord session cookie)
//   POST { action: "logout" }
//   POST { action: "assign", tags: [], clan }      clan null = unassign
//   POST { action: "update", tag, weight, discord }
//   POST { action: "delete", tags: [] }
//   POST { action: "import", clan, entries: [] }
//   POST { action: "reset", mode: "assignments" | "all", confirm }
//   POST { action: "season-save", season, closeAt, joinBy, spinAt, clans, publish, fresh }
//   POST { action: "season-state", closed | spun, message }   close / reopen sign-ups, confirm the spin
//   POST { action: "spin-check" }      check now which CWL clans have matched (normally the timer does it)
//   POST { action: "season-limits", visitor, guest }   places for visitors / guests this season (null = no limit)
//   POST { action: "clan-lookup", tag }
//   POST { action: "rotations-save", rotations: [{ clan, size, players }] }
//   POST { action: "family-save", clans: [{ tag, tier }] }      the FWA family clans
//   POST { action: "events-save", events: [{ name, start, end, every, giveaway, text }] }
//   GET  /api/staff?view=bonuses         -> donation season, FWA reps and bonus picks of this CWL
//   POST { action: "donations-import", text }      a ClashPerk leaderboard (the season comes from its dates)
//   POST { action: "reps-save", tags: [] }         the FWA representatives' accounts
//   POST { action: "bonus-pick", clan, total, random, out: [], add: [] }   pick who gets a clan's bonuses
//   POST { action: "bonus-public", on }            show or hide the picks on the Lazy CWL page
//   POST { action: "sheet", url }              download a shared Google Sheet so the browser can read it
const crypto = require("node:crypto");
const { db } = require("./_lib/db");
const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { MIN_PLAYERS, MAX_PLAYERS, DEFAULT_CLANS, currentSeason, clanList, rotationsOf, seasonLabels } = require("./_lib/season");
const {
  appendCookies, createStaffCookie, readStaffCookie, clearStaffCookie, readSession, staffDiscordIds,
} = require("./_lib/auth");
const { duskStaffRole } = require("./_lib/links");
const { tellPlaced, tierOf } = require("./_lib/cwl-people");
const { checkSpin } = require("./_lib/spin");
const { DEFAULT_FAMILY, FAMILY_TIERS, familyClans, familyTags } = require("./_lib/family");
const { REPEATS, savedEvents } = require("./_lib/calendar");
const { readSetting, saveSetting } = require("./_lib/settings");
const { leagueSeason, bonusSeason, seasonInText, rowsOf, ranked, importLeaderboard, pickBonuses, savedBonuses, savedReps, repRoles } = require("./_lib/donations");
const { LEAGUES, currentWars, warsOverview } = require("./_lib/cwl-wars");

const MAX_FAILED = 8;          // failed password attempts per IP...
const LOCK_MINUTES = 15;       // ...within this window lock the login

function clientIp(req) {
  return String(req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0] || "").trim().slice(0, 64) || null;
}

function samePassword(given) {
  const pw = process.env.ADMIN_PASSWORD || "";
  if (!pw) return false;
  // Hash both sides so the comparison takes the same time whatever the input length.
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(pw).digest();
  return crypto.timingSafeEqual(a, b);
}

// Audit log. Never lets a logging failure break the action itself.
async function log(req, actor, action, detail) {
  try {
    await db("staff_log", { method: "POST", body: { actor, action, detail: detail || null, ip: clientIp(req) }, prefer: "return=minimal" });
  } catch {}
}

async function recentFailures(ip) {
  if (!ip) return 0;
  const since = new Date(Date.now() - LOCK_MINUTES * 60 * 1000).toISOString();
  try {
    const rows = await db(`staff_log?ip=eq.${enc(ip)}&action=eq.login_failed&at=gte.${enc(since)}&select=id`);
    return rows.length;
  } catch {
    return 0; // log table missing: no lockout, but login still works
  }
}

const tagList = (tags) => [...new Set((Array.isArray(tags) ? tags : []).map(normTag))].filter(validTag).slice(0, 200);
const inList = (tags) => `in.(${encodeURIComponent(tags.map((t) => `"${t}"`).join(","))})`;

// Bulk import: look every player up in the game, then save them all in one go.
async function importEntries(body, CLANS) {
  const clan = body.clan && CLANS.some((c) => c.tag === body.clan) ? body.clan : null;
  const seen = new Set();
  const queue = [];
  for (const e of (Array.isArray(body.entries) ? body.entries : []).slice(0, 100)) {
    const tag = normTag(e.tag);
    if (seen.has(tag)) continue;
    seen.add(tag);
    queue.push({
      tag,
      weight: Math.max(0, Math.min(400000, Math.round(Number(e.weight) || 0))),
      discord: e.discord ? String(e.discord).slice(0, 64) : null,
    });
  }

  const valid = queue.map((e) => e.tag).filter(validTag);
  const existing = new Set(valid.length ? (await db(`registrations?player_tag=${inList(valid)}&select=player_tag`)).map((r) => r.player_tag) : []);

  const results = [];
  const rows = [];
  const family = await familyTags();
  for (let i = 0; i < queue.length; i += 6) {
    await Promise.all(
      queue.slice(i, i + 6).map(async (e) => {
        if (!validTag(e.tag)) return results.push({ tag: e.tag, ok: false, error: "Invalid tag" });
        try {
          const p = await coc(`/players/${enc(e.tag)}`);
          if (!p) return results.push({ tag: e.tag, ok: false, error: "Not found in game" });
          // Only send values the pasted line contains, so re-importing never blanks existing data.
          const row = { player_tag: e.tag, name: p.name, town_hall: p.townHallLevel };
          if (e.weight) { row.weight = e.weight; row.weight_source = "staff"; }
          if (e.discord) row.discord = e.discord;
          if (!existing.has(e.tag)) { row.auth_method = "staff"; row.tier = tierOf(p, null, family); }
          if (clan) row.assigned_clan = clan; // otherwise keep any existing assignment
          rows.push(row);
          results.push({ tag: e.tag, ok: true, name: p.name, th: p.townHallLevel });
        } catch (err) {
          results.push({ tag: e.tag, ok: false, error: "Clash API error" });
        }
      })
    );
  }

  // PostgREST bulk upserts need every row to have the same columns, so save each shape separately.
  const groups = new Map();
  for (const r of rows) {
    const key = Object.keys(r).sort().join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const group of groups.values()) {
    await db("registrations", { method: "POST", body: group, prefer: "resolution=merge-duplicates,return=minimal" });
  }
  results.sort((a, b) => Number(a.ok) - Number(b.ok));
  return { saved: rows.length, failed: results.filter((r) => !r.ok).length, results, clan };
}

class BadInput extends Error {}

// Checks the Season form and fills in the clan names from the game.
async function readSeason(body) {
  const id = String(body.season || "");
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(id)) throw new BadInput("Choose the CWL month.");
  const date = (v, name) => {
    const d = new Date(v || NaN);
    if (!Number.isFinite(+d)) throw new BadInput(`Enter the date for "${name}".`);
    return d;
  };
  const close = date(body.closeAt, "Sign-ups close"), join = date(body.joinBy, "Join CWL clan by"), spin = date(body.spinAt, "CWL spin");
  if (close > join || join > spin) throw new BadInput("The dates should go in this order: sign-ups close, join clan, spin.");

  const list = Array.isArray(body.clans) ? body.clans.slice(0, 40) : [];
  if (!list.length) throw new BadInput("Add at least one clan.");
  const seen = new Set();
  const clans = await Promise.all(list.map(async (c) => {
    const tag = normTag(c.tag), int = (v) => Math.round(Number(v) || 0);
    if (!validTag(tag)) throw new BadInput(`"${String(c.tag || "").slice(0, 20)}" isn't a valid clan tag.`);
    if (seen.has(tag)) throw new BadInput(`${tag} is in the list twice.`);
    seen.add(tag);
    const info = await coc(`/clans/${enc(tag)}`);
    if (!info) throw new BadInput(`No clan has the tag ${tag}.`);
    const out = { tag, name: info.name, size: int(c.size), max: int(c.max), minTh: int(c.minTh), maxTh: int(c.maxTh), minWeight: int(c.minWeight) || null, maxWeight: int(c.maxWeight) || null, lazy: c.lazy !== false, expect: LEAGUES.includes(c.expect) ? c.expect : null };
    if (out.size !== 15 && out.size !== 30) throw new BadInput(`${info.name}: the war size must be 15 or 30.`);
    if (out.max < MIN_PLAYERS || out.max > MAX_PLAYERS) throw new BadInput(`${info.name}: players must be ${MIN_PLAYERS} to ${MAX_PLAYERS}.`);
    if (out.max < out.size) throw new BadInput(`${info.name}: ${out.size}-player wars need at least ${out.size} players.`);
    if (out.minTh < 1 || out.maxTh > 30 || out.minTh > out.maxTh) throw new BadInput(`${info.name}: check the Town Hall range.`);
    if (out.minWeight && out.maxWeight && out.minWeight > out.maxWeight) throw new BadInput(`${info.name}: the lowest weight is above the highest.`);
    return out;
  }));
  return { id, signups_close_at: close.toISOString(), join_by: join.toISOString(), spin_at: spin.toISOString(), clans, updated_at: new Date().toISOString() };
}

async function saveSeason(body) {
  const row = await readSeason(body);
  const [old] = await db(`cwl_seasons?id=eq.${enc(row.id)}&select=id,published_at`);
  const current = await currentSeason();
  if (current && current.id > row.id) throw new BadInput(`A newer season (${current.id}) is already published.`);
  const starting = !!body.publish && !(old && old.published_at), fresh = starting && !!body.fresh;
  if (starting && new Date(row.signups_close_at) <= new Date()) throw new BadInput("The sign-up closing date has already passed. Choose a later one.");

  // A clan can't be taken off the list while players are still in it.
  if (!fresh && (starting || (old && old.published_at))) {
    const keep = new Set(row.clans.map((c) => c.tag)), names = new Map((current ? current.clans : DEFAULT_CLANS).map((c) => [c.tag, c.name])), stuck = new Map();
    for (const r of await db("registrations?assigned_clan=not.is.null&select=assigned_clan")) if (!keep.has(r.assigned_clan)) stuck.set(r.assigned_clan, (stuck.get(r.assigned_clan) || 0) + 1);
    const [first] = stuck;
    if (first) throw new BadInput(`Move the ${first[1]} player${first[1] === 1 ? "" : "s"} out of ${names.get(first[0]) || first[0]} before removing it.`);
  }
  if (fresh) {
    const regs = await db("registrations?select=*");
    if (regs.length) {
      await db("cwl_archive", { method: "POST", body: { season: current ? current.id : null, registrations: regs }, prefer: "return=minimal" });
      await db("registrations?player_tag=not.is.null", { method: "DELETE" });
    }
  }
  if (starting) row.published_at = new Date().toISOString();
  await db("cwl_seasons", { method: "POST", body: row, prefer: "resolution=merge-duplicates,return=minimal" });
  return { id: row.id, clans: row.clans.length, published: starting, fresh };
}

function readRotations(list, season) {
  if (!Array.isArray(list) || !list.length || list.length > 40) throw new BadInput("There are no rotations to save.");
  return list.map((r) => {
    const clan = season.clans.find((c) => c.tag === r.clan);
    if (!clan) throw new BadInput(`${String(r.clan || "A clan").slice(0, 20)} isn't in this month's CWL.`);
    if (r.size !== 15 && r.size !== 30) throw new BadInput(`${clan.name}: the war size must be 15 or 30.`);
    const players = (Array.isArray(r.players) ? r.players : []).slice(0, 50).map((p) => {
      const tag = normTag(p.tag);
      if (!validTag(tag) || !Array.isArray(p.days) || p.days.length !== 7) throw new BadInput(`${clan.name}: a player row isn't valid.`);
      return { tag, name: String(p.name || tag).slice(0, 40), days: p.days.map(Boolean) };
    });
    if (new Set(players.map((p) => p.tag)).size !== players.length) throw new BadInput(`${clan.name}: a player is listed twice.`);
    if (players.length <= r.size) for (const p of players) p.days = Array(7).fill(true); // no extra players: no rotation, everyone plays
    return { id: `${season.id}|${clan.tag}`, season: season.id, clan_tag: clan.tag, size: r.size, players, updated_at: new Date().toISOString() };
  });
}

// The FWA family list. Names and badges come from the game, so a wrong tag can't be saved.
async function readFamily(list) {
  if (!Array.isArray(list) || !list.length) throw new BadInput("Keep at least one clan in the list.");
  if (list.length > 30) throw new BadInput("You can add up to 30 clans.");
  const known = new Map([...DEFAULT_FAMILY, ...(await familyClans())].map((c) => [c.tag, c])), seen = new Set();
  return Promise.all(list.map(async (c) => {
    const tag = normTag(c.tag), tier = FAMILY_TIERS.includes(c.tier) ? c.tier : "";
    if (!validTag(tag)) throw new BadInput(`"${String(c.tag || "").slice(0, 20)}" isn't a valid clan tag.`);
    if (seen.has(tag)) throw new BadInput(`${tag} is in the list twice.`);
    seen.add(tag);
    const info = await coc(`/clans/${enc(tag)}`);
    if (!info) throw new BadInput(`No clan has the tag ${tag}.`);
    return { name: info.name, tag, slug: known.get(tag)?.slug || `clan-${tag.slice(1).toLowerCase()}`, tier, badge: info.badgeUrls ? info.badgeUrls.large || info.badgeUrls.medium || null : null };
  }));
}

function readEvents(list) {
  if (!Array.isArray(list) || list.length > 20) throw new BadInput("You can have up to 20 events.");
  const day = (v) => /^20\d\d-\d\d-\d\d$/.test(String(v)) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v) ? v : null;
  return list.map((e, i) => {
    const name = String(e.name || "").trim().slice(0, 40), start = day(e.start), end = day(e.end), every = Number(e.every);
    if (!name) throw new BadInput("Give every event a name.");
    if (!start || !end) throw new BadInput(`${name}: choose the start and end dates.`);
    if (end <= start) throw new BadInput(`${name}: it has to end after it starts.`);
    if (!REPEATS.includes(every)) throw new BadInput(`${name}: choose how often it repeats.`);
    if (every && Date.parse(end) - Date.parse(start) > every * 28 * 864e5) throw new BadInput(`${name}: it would start again before it ends.`);
    return { id: `event-${i + 1}`, name, start, end, every, giveaway: !!e.giveaway, text: String(e.text || "").trim().slice(0, 200) };
  });
}

// Only Google Sheets links, so this can't be used to reach anything else.
// Everything the Bonuses tab shows.
async function bonusView(season) {
  const from = bonusSeason(season.id), [rows, reps, saved, wars, roles, regs] = await Promise.all([rowsOf(from.id), savedReps(), savedBonuses(season.id), currentWars(season).catch(() => []), repRoles(),
    db("registrations?assigned_clan=not.is.null&select=player_tag,name,discord_id")]);
  // The full ranking (everyone), for the season these bonuses use and the one running now.
  const now = leagueSeason(), seasons = [{ ...from, players: ranked(rows) }];
  if (now.id !== from.id) seasons.push({ ...now, live: true, players: ranked(await rowsOf(now.id)) });
  const suggested = regs.filter((r) => roles[r.discord_id] && !reps.includes(r.player_tag)).map((r) => ({ tag: r.player_tag, name: r.name, who: roles[r.discord_id] }));
  return { month: season.id, from, seasons, counted: await readSetting("donation_count"), players: seasons[0].players.length, unmatched: rows.filter((r) => !r.player_tag).map((r) => r.name), reps, suggested, public: saved.public,
    clans: warsOverview(season, wars).clans.map((c) => ({ tag: c.tag, name: c.name, league: c.league, expected: c.expected, count: c.bonuses, ...saved.clans[c.tag] })) };
}

async function downloadSheet(url) {
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/(e\/)?([\w-]{20,200})/.exec(String(url || "").trim());
  if (!m) throw new BadInput("Paste a Google Sheets link.");
  const r = await fetch(`https://docs.google.com/spreadsheets/d/${m[1] ? `e/${m[2]}/pub?output=xlsx` : `${m[2]}/export?format=xlsx`}`, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!r || !r.ok || !/spreadsheetml/.test(r.headers.get("content-type") || "")) throw new BadInput("Couldn't open that sheet. Make sure anyone with the link can view it.");
  const data = Buffer.from(await r.arrayBuffer());
  if (data.length > 3e6) throw new BadInput("That sheet is too big.");
  return data.toString("base64");
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const action = req.method === "POST" ? body.action : null;

  // JSON only for changes: a cross-site form can't send this content type without CORS.
  if (req.method !== "GET" && !String(req.headers["content-type"] || "").includes("application/json")) {
    return res.status(415).json({ error: "Send JSON." });
  }

  try {
    // ---------- login / logout ----------
    if (action === "login") {
      if (!process.env.ADMIN_PASSWORD) return res.status(503).json({ error: "ADMIN_PASSWORD is not set in Vercel." });
      const ip = clientIp(req);
      if ((await recentFailures(ip)) >= MAX_FAILED) {
        return res.status(429).json({ error: `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.` });
      }
      const name = String(body.name || "").trim().slice(0, 40) || "Staff";
      if (!samePassword(body.password)) {
        await log(req, name, "login_failed", null);
        await new Promise((r) => setTimeout(r, 600)); // slow down guessing
        return res.status(401).json({ error: "Wrong password." });
      }
      appendCookies(res, [createStaffCookie(req, { name, via: "password" })]);
      await log(req, name, "login", { via: "password" });
      return res.status(200).json({ ok: true, staff: { name, via: "password" } });
    }

    if (action === "discord-login") {
      const user = readSession(req);
      if (!user) return res.status(401).json({ error: "Sign in with Discord first." });
      // Allowed: listed in STAFF_DISCORD_IDS, or holding a staff role in Discord (read through Dusk).
      const byRole = !staffDiscordIds().includes(user.id) && await duskStaffRole(user.id);
      if (!staffDiscordIds().includes(user.id) && !byRole) {
        await log(req, user.username, "login_failed", { via: "discord", id: user.id });
        return res.status(403).json({ error: `${user.displayName} doesn't have a staff role in the Rising Dawn Discord.` });
      }
      const staff = { name: user.displayName, via: "discord" };
      appendCookies(res, [createStaffCookie(req, staff)]);
      await log(req, staff.name, "login", { via: byRole ? "discord_role" : "discord", id: user.id });
      return res.status(200).json({ ok: true, staff });
    }

    if (action === "logout") {
      appendCookies(res, [clearStaffCookie(req)]);
      return res.status(200).json({ ok: true });
    }

    // ---------- everything else needs a staff session ----------
    const staff = readStaffCookie(req);
    if (!staff) return res.status(401).json({ error: "Please log in.", code: "login" });

    if (req.method === "GET") {
      const view = new URL(req.url, "http://localhost").searchParams.get("view");
      if (view === "log") {
        const rows = await db("staff_log?select=at,actor,action,detail&order=at.desc&limit=150").catch(() => null);
        return res.status(200).json({ log: rows, missing: rows === null });
      }
      if (view === "bonuses") {
        const season = await currentSeason();
        return season ? res.status(200).json(await bonusView(season)) : res.status(400).json({ error: "Publish a season first." });
      }
      const [rows, seasons, family, events] = await Promise.all([
        db("registrations?select=*&order=created_at.desc"),
        db("cwl_seasons?select=*&order=id.desc&limit=2"),
        familyClans(),
        savedEvents(),
      ]);
      const season = seasons.find((s) => s.published_at) || null;
      return res.status(200).json({
        staff,
        registrations: rows,
        clans: season ? season.clans : DEFAULT_CLANS,
        season,
        labels: season ? await seasonLabels(season) : {},
        draft: seasons.find((s) => !s.published_at && (!season || s.id > season.id)) || null,
        rotations: season ? await rotationsOf(season.id) : [],
        family, events,
      });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    if (action === "clan-lookup") {
      const tag = normTag(body.tag), info = validTag(tag) ? await coc(`/clans/${enc(tag)}`) : null;
      return info ? res.status(200).json({ tag, name: info.name, badge: info.badgeUrls?.medium || null }) : res.status(404).json({ error: "No clan has that tag." });
    }

    if (action === "season-save") {
      const result = await saveSeason(body);
      await log(req, staff.name, "season_save", result);
      return res.status(200).json({ ok: true, ...result });
    }

    if (action === "season-state") {
      const season = await currentSeason();
      if (!season) return res.status(400).json({ error: "Publish a season first." });
      const patch = { updated_at: new Date().toISOString() };
      if (typeof body.closed === "boolean") {
        if (!body.closed && new Date(season.signups_close_at) <= new Date()) return res.status(400).json({ error: "The closing date has passed. Set a later date and save to reopen." });
        patch.closed_at = body.closed ? patch.updated_at : null;
      }
      if (typeof body.spun === "boolean") patch.spun_at = body.spun ? season.spun_at || patch.updated_at : null;
      if (typeof body.message === "string") patch.message = body.message.trim().slice(0, 4000);
      await db(`cwl_seasons?id=eq.${enc(season.id)}`, { method: "PATCH", body: patch, prefer: "return=minimal" });
      await log(req, staff.name, "season_state", { id: season.id, closed: body.closed, spun: body.spun });
      return res.status(200).json({ ok: true });
    }

    if (action === "spin-check") {
      const season = await currentSeason();
      if (!season) return res.status(400).json({ error: "Publish a season first." });
      return res.status(200).json({ ok: true, spin: await checkSpin(season, { force: true }) });
    }

    if (action === "season-limits") {
      const season = await currentSeason();
      if (!season) return res.status(400).json({ error: "Publish a season first." });
      const limit = (v, who) => {
        if (v === null || v === undefined || v === "") return null;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 500) throw new BadInput(`The limit for ${who} must be a whole number from 0 to 500, or empty for no limit.`);
        return n;
      };
      const patch = { visitor_limit: limit(body.visitor, "visitors"), guest_limit: limit(body.guest, "guests"), updated_at: new Date().toISOString() };
      await db(`cwl_seasons?id=eq.${enc(season.id)}`, { method: "PATCH", body: patch, prefer: "return=minimal" });
      await log(req, staff.name, "season_limits", { id: season.id, visitor: patch.visitor_limit, guest: patch.guest_limit });
      return res.status(200).json({ ok: true });
    }

    if (action === "rotations-save") {
      const season = await currentSeason();
      if (!season) return res.status(400).json({ error: "Publish a season first." });
      const rows = readRotations(body.rotations, season);
      await db("cwl_rotations", { method: "POST", body: rows, prefer: "resolution=merge-duplicates,return=minimal" });
      await log(req, staff.name, "rotations_save", { clans: rows.map((r) => r.clan_tag) });
      return res.status(200).json({ ok: true, count: rows.length });
    }

    if (action === "family-save") {
      const clans = await readFamily(body.clans), before = await familyClans();
      await saveSetting("family", clans);
      const has = (list, tag) => list.some((c) => c.tag === tag);
      await log(req, staff.name, "family_save", { clans: clans.length, added: clans.filter((c) => !has(before, c.tag)).map((c) => c.name), removed: before.filter((c) => !has(clans, c.tag)).map((c) => c.name) });
      return res.status(200).json({ ok: true, family: clans });
    }

    if (action === "events-save") {
      const events = readEvents(body.events);
      await saveSetting("events", events);
      await log(req, staff.name, "events_save", { events: events.map((e) => e.name) });
      return res.status(200).json({ ok: true, events });
    }

    if (["donations-import", "reps-save", "bonus-pick", "bonus-public"].includes(action)) {
      const season = await currentSeason();
      if (!season) return res.status(400).json({ error: "Publish a season first." });
      if (action === "donations-import") {
        const from = seasonInText(body.text);
        if (!from) return res.status(400).json({ error: 'The dates are missing. Also copy the line with the season, like "30 Nov – 28 Dec 2026".' });
        if (Date.parse(from.start) > Date.now()) return res.status(400).json({ error: "That season hasn't started yet." });
        const result = await importLeaderboard(from, body.text, season);
        if (!result) return res.status(400).json({ error: "No players found. Paste the list as it is in Discord, one player per line." });
        await log(req, staff.name, "donations_import", { season: from.id, players: result.players });
        return res.status(200).json({ ...(await bonusView(season)), imported: { ...from, ...result } });
      }
      if (action === "reps-save") {
        const tags = tagList(body.tags);
        await saveSetting("fwa_reps", tags);
        await log(req, staff.name, "reps_save", { count: tags.length });
      }
      if (action === "bonus-pick") {
        const clan = season.clans.find((c) => c.tag === body.clan), total = Number(body.total), random = Number(body.random);
        if (!clan) return res.status(400).json({ error: "Unknown clan." });
        if (!Number.isInteger(total) || total < 1 || total > 30 || !Number.isInteger(random) || random < 0 || random > total) return res.status(400).json({ error: "Check the number of bonuses: 1 to 30, and no more random picks than bonuses." });
        const [regs, rows, reps, saved] = await Promise.all([db(`registrations?assigned_clan=eq.${enc(clan.tag)}&select=player_tag,name,tier`), rowsOf(bonusSeason(season.id).id), savedReps(), savedBonuses(season.id)]);
        const sums = new Map(rows.filter((r) => r.player_tag).map((r) => [r.player_tag, r.given + r.received])), old = saved.clans[clan.tag], out = tagList(body.out), add = tagList(body.add);
        // Leaving someone out or adding someone keeps the other random picks. A new pick draws all of them again.
        const keep = old && (out.length || add.length) ? old.list.filter((p) => p.why === "random").map((p) => p.tag) : [];
        const list = pickBonuses(regs.map((r) => ({ tag: r.player_tag, name: r.name, member: r.tier === "member", total: sums.get(r.player_tag) || 0 })), { total, random, reps, add, out, keep });
        saved.clans[clan.tag] = { total, random, out, add, list };
        await saveSetting("bonuses", saved);
        await log(req, staff.name, "bonus_pick", { clan: clan.tag, names: list.map((p) => p.name) });
      }
      if (action === "bonus-public") {
        const saved = await savedBonuses(season.id);
        saved.public = !!body.on;
        await saveSetting("bonuses", saved);
        await log(req, staff.name, "bonus_public", { on: saved.public });
      }
      return res.status(200).json(await bonusView(season));
    }

    if (action === "sheet") return res.status(200).json({ xlsx: await downloadSheet(body.url) });

    if (action === "assign") {
      const tags = tagList(body.tags);
      const clan = body.clan || null;
      if (!tags.length) return res.status(400).json({ error: "No players selected." });
      if (clan && !(await clanList()).some((c) => c.tag === clan)) return res.status(400).json({ error: "Unknown clan." });
      const before = clan ? await db(`registrations?player_tag=${inList(tags)}&select=player_tag,name,discord_id,assigned_clan`) : [];
      await db(`registrations?player_tag=${inList(tags)}`, { method: "PATCH", body: { assigned_clan: clan }, prefer: "return=minimal" });
      await log(req, staff.name, clan ? "assign" : "unassign", { tags, clan });
      // Tell the players who were placed or moved ("you're in <clan>").
      const season = clan ? await currentSeason() : null;
      const target = season && season.clans.find((c) => c.tag === clan);
      if (target && !season.spun_at) await tellPlaced(before.filter((r) => r.assigned_clan !== clan), target, season).catch((e) => console.error("placed alerts:", e.message));
      return res.status(200).json({ ok: true, count: tags.length });
    }

    if (action === "update") {
      const tag = normTag(body.tag);
      if (!validTag(tag)) return res.status(400).json({ error: "Invalid tag." });
      const patch = {};
      if (body.weight !== undefined) {
        const w = Number(body.weight === "" ? 0 : body.weight);
        if (!Number.isFinite(w) || w < 0 || w > 400000) return res.status(400).json({ error: "Weight must be 0 to 400000." });
        patch.weight = Math.round(w);
        patch.weight_source = "staff"; // kept from now on, even when the member signs up again
      }
      if (body.discord !== undefined) patch.discord = String(body.discord || "").trim().slice(0, 64) || null;
      if (!Object.keys(patch).length) return res.status(400).json({ error: "Nothing to update." });
      await db(`registrations?player_tag=eq.${enc(tag)}`, { method: "PATCH", body: patch, prefer: "return=minimal" });
      await log(req, staff.name, "update", { tag, ...patch });
      return res.status(200).json({ ok: true });
    }

    if (action === "delete") {
      const tags = tagList(body.tags);
      if (!tags.length) return res.status(400).json({ error: "No players selected." });
      await db(`registrations?player_tag=${inList(tags)}`, { method: "DELETE" });
      await log(req, staff.name, "delete", { tags });
      return res.status(200).json({ ok: true, count: tags.length });
    }

    if (action === "import") {
      const result = await importEntries(body, await clanList());
      await log(req, staff.name, "import", { saved: result.saved, failed: result.failed, clan: result.clan });
      return res.status(200).json(result);
    }

    if (action === "reset") {
      if (body.mode === "assignments" && body.confirm === "UNASSIGN") {
        await db("registrations?assigned_clan=not.is.null", { method: "PATCH", body: { assigned_clan: null }, prefer: "return=minimal" });
        await log(req, staff.name, "reset_assignments", null);
        return res.status(200).json({ ok: true });
      }
      if (body.mode === "all" && body.confirm === "DELETE ALL") {
        await db("registrations?player_tag=not.is.null", { method: "DELETE" });
        await log(req, staff.name, "reset_all", null);
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: "Type the confirmation text exactly." });
    }

    return res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    if (e instanceof BadInput) return res.status(400).json({ error: e.message });
    console.error("staff:", e.message);
    if (/Database \d+/.test(e.message || "") && /donations/.test(e.message)) return res.status(500).json({ error: "Run the latest schema.sql in Supabase (donations table)." });
    if (/site_settings/.test(e.message || "")) return res.status(500).json({ error: "Run the latest schema.sql in Supabase (site_settings table)." });
    if (/Database \d+/.test(e.message || "") && /cwl_/.test(e.message)) return res.status(500).json({ error: "Run the latest schema.sql in Supabase (CWL season tables)." });
    if (/staff_log/i.test(e.message || "")) return res.status(500).json({ error: "Run the latest schema.sql in Supabase (staff_log table)." });
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};
