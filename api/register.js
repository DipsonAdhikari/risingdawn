const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const { readSession } = require("./_lib/auth");
const { verifyOwnership, linkFor, saveLink, sendKnownError } = require("./_lib/links");
const { currentSeason, stateOf, takenSpots, ruleProblem, publicSeason } = require("./_lib/season");

const OVER = "CWL sign-ups are over. See you next month!";

// GET: the current CWL season (dates, clans, free spots, and rotations once the clans have spun).
// POST: signs a player up for one clan, if they fit its rules and it still has room.
// - method "discord": the signed-in Discord user must already have this account linked
//   (linking proves ownership once with the in-game API token, see /api/me).
// - method "guest": ownership is proven right now with the in-game API token.
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") return res.status(200).json(await publicSeason());
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST only" });
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const tag = normTag(body.tag);
    if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

    let method = body.method;
    if (method !== "guest" && method !== "discord") {
      return res.status(400).json({ error: "Choose Discord registration or guest verification." });
    }
    const session = readSession(req);
    if (method === "discord" && !session) {
      return res.status(401).json({ error: "Sign in with Discord before registering." });
    }

    let weight = body.weight === "" || body.weight == null ? 0 : Number(body.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 400000) {
      return res.status(400).json({ error: "Weight must be a number between 0 and 400000." });
    }

    const season = await currentSeason();
    if (stateOf(season, season ? await takenSpots() : new Map()) !== "open") return res.status(409).json({ error: OVER, code: "over" });
    const clan = season.clans.find((c) => c.tag === body.clan);
    if (!clan) return res.status(400).json({ error: "Choose a CWL clan." });

    let ownershipVerifiedAt;
    if (method === "discord") {
      const link = await linkFor(session.id, tag, { dusk: true });
      if (!link) {
        return res.status(403).json({ error: "Link this account to your Discord first (a one-time API token check).", code: "not_linked" });
      }
      ownershipVerifiedAt = link.verified_at || new Date().toISOString();
      if (link.source === "bot") method = "discord_bot"; // linked through the clan Discord bot
      if (link.source === "dusk") method = "discord_dusk"; // ownership verified in Dusk
    }

    // Look the player up in the game so name and town hall can't be faked.
    const player = await coc(`/players/${enc(tag)}`);
    if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });

    const problem = ruleProblem(clan, player.townHallLevel, Math.round(weight));
    if (problem) return res.status(400).json({ error: problem });

    if (method === "guest") {
      ownershipVerifiedAt = await verifyOwnership(tag, body.apiToken);
      // Signed in with Discord too? Remember the link so next time is one tap.
      if (session) await saveLink(session, player, ownershipVerifiedAt).catch(() => {});
    }

    const row = {
      player_tag: tag,
      name: player.name,
      town_hall: player.townHallLevel,
      weight: Math.round(weight),
      auth_method: method,
      ownership_verified_at: ownershipVerifiedAt,
    };
    // Only set Discord fields when signed in, so a guest re-registration keeps
    // any Discord name staff already saved (the upsert leaves missing columns alone).
    if (session) {
      row.discord = session.username;
      row.discord_id = session.id;
    }
    const result = await db("rpc/cwl_signup", { method: "POST", body: { p_player: row, p_clan: clan.tag, p_max: clan.max, p_clans: season.clans.map((c) => c.tag) } });
    if (result === "full") return res.status(409).json({ error: `${clan.name} just filled up. Pick another clan.`, code: "full" });
    if (result === "placed") return res.status(409).json({ error: `${player.name} is already signed up. Ask a leader if you need to change clans.` });

    res.status(200).json({ ok: true, name: player.name, th: player.townHallLevel, clan: clan.name, method });
  } catch (e) {
    if (sendKnownError(res, e)) return;
    console.error("register:", e.message);
    res.status(500).json({ error: req.method === "GET" ? "Could not load the CWL season." : "Registration could not be saved. Please try again." });
  }
};
