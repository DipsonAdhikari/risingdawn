// Discord <-> Clash of Clans account links, stored in this site's own database (player_links).
const { db } = require("./db");
const { verifyPlayerToken, normTag, validTag, enc } = require("./coc");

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

// Links for a Discord user: this site's own links plus any from the bot (own links win).
async function linksFor(discordId) {
  const [own, bot] = await Promise.all([
    db(`player_links?discord_id=eq.${enc(discordId)}&select=*&order=town_hall.desc`),
    botTags(discordId),
  ]);
  const have = new Set(own.map((l) => l.player_tag));
  const fromBot = bot.filter((t) => !have.has(t))
    .map((t) => ({ player_tag: t, discord_id: discordId, source: "bot", verified_at: null }));
  return [...own, ...fromBot];
}

async function linkFor(discordId, tag) {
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

module.exports = { HttpError, verifyOwnership, linksFor, linkFor, saveLink, removeLink, sendKnownError };
