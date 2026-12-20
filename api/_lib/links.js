// Discord <-> Clash of Clans account links, stored in this site's own database (player_links).
const { db } = require("./db");
const { verifyPlayerToken, normTag, validTag, enc } = require("./coc");
const { fetchOwnMemberContext } = require("./dusk-member");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// Checks the in-game API token against the player tag. Throws HttpError with a user-facing message.
// The token is only forwarded to the Clash API and never stored.
async function verifyOwnership(tag, token) {
  token = String(token || "").trim();
  if (!token || token.length > 128) throw new HttpError(400, "Enter the in-game API token for this player.");
  let result;
  try {
    result = await verifyPlayerToken(tag, token);
  } catch (e) {
    if (e.status === 403) throw new HttpError(403, "Clash token verification is unavailable for this API key. Ask the site admin to enable the verify-token endpoint.");
    if (e.status === 401) throw new HttpError(502, "The site's Clash API credentials were rejected.");
    if (e.status === 429) throw new HttpError(503, "Clash API is busy. Please wait a moment and try again.");
    if (e.status === 404) throw new HttpError(404, "Player not found in Clash of Clans.");
    throw e;
  }
  if (result.status === "invalid") throw new HttpError(400, "That API token does not match this player. Tokens expire quickly: copy a fresh one and try again.");
  if (result.status !== "ok") throw new HttpError(502, "Clash of Clans could not confirm ownership. Please try again.");
  return new Date().toISOString();
}

// ---------- Optional: the clan Discord bot's link table (read-only) ----------
// Off until these Vercel env vars are set. Only enable it if the bot also proves ownership
// (e.g. with the in-game API token), because a bot link lets that Discord user register the account.
//   BOT_LINKS_URL         the bot's Supabase project URL, e.g. https://abcd.supabase.co
//   BOT_LINKS_KEY         a key that can only SELECT the link table (never the service_role key)
//   BOT_LINKS_TABLE       table or view name (default: links)
//   BOT_LINKS_DISCORD_COL column holding the Discord user ID (default: discord_id)
//   BOT_LINKS_TAG_COL     column holding the player tag (default: player_tag)
function botConfig() {
  const url = process.env.BOT_LINKS_URL, key = process.env.BOT_LINKS_KEY;
  if (!url || !key) return null;
  return {
    url: url.replace(/\/+$/, ""),
    key,
    table: process.env.BOT_LINKS_TABLE || "links",
    discordCol: process.env.BOT_LINKS_DISCORD_COL || "discord_id",
    tagCol: process.env.BOT_LINKS_TAG_COL || "player_tag",
  };
}

// Player tags the bot has linked to this Discord user. Never throws: if the bot's database is
// down or misconfigured, the site just falls back to its own links.
async function botTags(discordId, onlyTag) {
  const c = botConfig();
  if (!c) return [];
  const q = new URLSearchParams({ select: c.tagCol, [c.discordCol]: `eq.${discordId}` });
  // Bots store tags with or without "#", so match both spellings.
  if (onlyTag) q.set(c.tagCol, `in.("${onlyTag}","${onlyTag.slice(1)}")`);
  try {
    const r = await fetch(`${c.url}/rest/v1/${encodeURIComponent(c.table)}?${q}`, {
      headers: { apikey: c.key, Authorization: `Bearer ${c.key}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return [];
    const rows = await r.json();
    return [...new Set(rows.map((row) => normTag(row[c.tagCol])).filter(validTag))];
  } catch {
    return [];
  }
}

// ---------- Dusk: accounts this Discord user proved they own in Dusk ----------
// On when DUSK_MEMBER_API_MODE is "live" (or "mock" for local tests). Dusk's member API answers
// for one signed-in person at a time and is rate limited, so it is only asked while that member
// is using the site (opts.dusk). Their Dusk-verified accounts are then copied into player_links
// with source "dusk", so everything else, including the reminder jobs, just reads our database.
//  - Every Dusk link is copied (the community trusts Dusk's links), except revoked ones.
//  - If Dusk answered completely, copies it no longer lists are removed.
//    If Dusk is down or answered only partly, nothing is removed.
//  - A member's own site links are never replaced. An account linked to someone else here only
//    moves if Dusk has it ownership-verified (in-game API token) more recently than that link;
//    an unverified Dusk link never takes an account away from anyone.
const MAX_DUSK_PAGES = 5; // 20 accounts per page

// { complete, accounts: Map(tag -> { verified, at, name, th }) }. Never throws.
async function readDusk(discordId, firstPage) {
  const accounts = new Map();
  let complete = false;
  try {
    let ctx = firstPage !== undefined ? firstPage : await fetchOwnMemberContext({ id: discordId });
    for (let page = 0; ctx && ctx.links && ctx.links.status === "available" && page < MAX_DUSK_PAGES; page++) {
      if (!ctx.discord || ctx.discord.userId !== discordId) break;
      for (const a of ctx.links.accounts || []) {
        const tag = normTag(a.tag);
        if (a.verificationStatus === "REVOKED" || a.trustTier === "revoked" || !validTag(tag)) continue;
        const verifiedAt = Date.parse(a.verifiedAt), linkedAt = Date.parse(a.linkedAt);
        const verified = a.ownershipVerified === true && !!verifiedAt;
        const at = verified ? verifiedAt : linkedAt;
        const p = a.profile || {};
        accounts.set(tag, { verified, at: at ? new Date(at).toISOString() : null,
          name: typeof p.name === "string" ? p.name.slice(0, 40) : null, th: Number.isInteger(p.townHall) ? p.townHall : null });
      }
      if (!ctx.links.nextCursor) { complete = true; break; }
      ctx = await fetchOwnMemberContext({ id: discordId }, { cursor: ctx.links.nextCursor });
    }
  } catch {
    // Keep whatever pages already arrived; complete stays false.
  }
  return { complete, accounts };
}

// Returns true when it added, moved or removed a link.
async function syncDusk(discordId, firstPage) {
  if ((process.env.DUSK_MEMBER_API_MODE || "off") === "off") return false;
  let changed = false;
  try {
    const { complete, accounts } = await readDusk(discordId, firstPage);
    const mine = await db(`player_links?discord_id=eq.${enc(discordId)}&select=player_tag,source,verified_at`);
    const mineBy = new Map(mine.map((l) => [l.player_tag, l]));

    if (accounts.size) {
      const tags = [...accounts.keys()].map((t) => `"${t}"`).join(",");
      const others = await db(`player_links?player_tag=in.(${encodeURIComponent(tags)})&discord_id=neq.${enc(discordId)}&select=player_tag,verified_at`);
      const othersBy = new Map(others.map((o) => [o.player_tag, o]));
      for (const [tag, a] of accounts) {
        const own = mineBy.get(tag), other = othersBy.get(tag);
        if (own && own.source !== "dusk") continue;                                    // their own site link stays
        if (own && (!a.at || Date.parse(own.verified_at) === Date.parse(a.at))) continue; // already copied
        if (other && !(a.verified && Date.parse(a.at) > Date.parse(other.verified_at))) continue; // never take it from someone without a newer token check
        await db("player_links", {
          method: "POST",
          body: { player_tag: tag, discord_id: discordId, discord_username: null, name: a.name, town_hall: a.th, source: "dusk", verified_at: a.at || new Date().toISOString() },
          prefer: "resolution=merge-duplicates,return=minimal",
        });
        changed = true;
      }
    }

    if (complete) {
      for (const l of mine) if (l.source === "dusk" && !accounts.has(l.player_tag)) { await removeLink(discordId, l.player_tag); changed = true; }
    }
  } catch (e) {
    console.error("dusk sync:", e.message); // members keep the links already saved
  }
  return changed;
}

// Discord roles from Dusk that let someone into the staff panel (env DUSK_STAFF_ROLES: role
// names or IDs, comma separated; default "Staff"). Never throws; false when Dusk can't say.
async function duskStaffRole(discordId) {
  if ((process.env.DUSK_MEMBER_API_MODE || "off") === "off") return false;
  const wanted = String(process.env.DUSK_STAFF_ROLES || "Staff").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  try {
    const ctx = await fetchOwnMemberContext({ id: discordId });
    if (!ctx || !ctx.discord || ctx.discord.userId !== discordId || ctx.discord.status !== "member") return false;
    return ctx.discord.roles.some((r) => wanted.includes(String(r.id)) || wanted.includes(String(r.name).trim().toLowerCase()));
  } catch {
    return false;
  }
}

// Links for a Discord user: this site's own links (including copies from Dusk), then the bot's.
// opts.dusk: refresh the Dusk copies first (only while that member is using the site);
// opts.duskPage: a first Dusk page already fetched, to save a request.
async function linksFor(discordId, opts = {}) {
  if (opts.dusk) await syncDusk(discordId, opts.duskPage);
  const [own, bot] = await Promise.all([
    db(`player_links?discord_id=eq.${enc(discordId)}&select=*&order=town_hall.desc`),
    botTags(discordId),
  ]);
  const have = new Set(own.map((l) => l.player_tag));
  const fromBot = bot.filter((t) => !have.has(t))
    .map((t) => ({ player_tag: t, discord_id: discordId, source: "bot", verified_at: null }));
  return [...own, ...fromBot];
}

async function linkFor(discordId, tag, opts = {}) {
  if (opts.dusk) await syncDusk(discordId, opts.duskPage);
  const rows = await db(`player_links?discord_id=eq.${enc(discordId)}&player_tag=eq.${enc(tag)}&select=*`);
  if (rows[0]) return rows[0];
  const bot = await botTags(discordId, tag);
  return bot.includes(tag) ? { player_tag: tag, discord_id: discordId, source: "bot", verified_at: null } : null;
}

async function saveLink(discordUser, player, verifiedAt, source = "api_token") {
  await db("player_links", {
    method: "POST",
    body: {
      player_tag: player.tag,
      discord_id: discordUser.id,
      discord_username: discordUser.username,
      name: player.name,
      town_hall: player.townHallLevel,
      source,
      verified_at: verifiedAt,
    },
    prefer: "resolution=merge-duplicates,return=minimal",
  });
}

async function removeLink(discordId, tag) {
  await db(`player_links?discord_id=eq.${enc(discordId)}&player_tag=eq.${enc(tag)}`, { method: "DELETE" });
  // Stop tracking its upgrades too (ignored if the tracker's tables don't exist yet).
  const mine = `discord_id=eq.${enc(discordId)}&player_tag=eq.${enc(tag)}`;
  await db(`notify_queue?${mine}&sent_at=is.null`, { method: "DELETE" }).catch(() => {});
  await db(`villages?${mine}`, { method: "DELETE" }).catch(() => {});
}

// Maps known errors to a JSON response; returns false if the error is unexpected.
function sendKnownError(res, e) {
  if (e && e.expose) {
    res.status(e.status).json({ error: e.message });
    return true;
  }
  if (/Database \d+:/i.test((e && e.message) || "") && /player_links|discord_id|auth_method|ownership_verified_at/i.test(e.message)) {
    res.status(500).json({ error: "The database needs the latest schema.sql migration." });
    return true;
  }
  if (e && e.status === 403) {
    res.status(502).json({ error: "Clash of Clans could not load this player. Check the API key's IP and endpoint access." });
    return true;
  }
  if (e && e.status === 429) {
    res.status(503).json({ error: "Clash API is busy. Please wait a moment and try again." });
    return true;
  }
  return false;
}

module.exports = { HttpError, verifyOwnership, linksFor, linkFor, saveLink, removeLink, sendKnownError, syncDusk, duskStaffRole };
