const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const { readSession } = require("./_lib/auth");
const { linkFor, sendKnownError } = require("./_lib/links");
const { currentSeason, stateOf, takenSpots, ruleProblem, publicSeason } = require("./_lib/season");
const { fetchOwnMemberContext } = require("./_lib/dusk-member");
const { rotationFile } = require("./_lib/rotation-file");
const { familyTags } = require("./_lib/family");
const { noteRep } = require("./_lib/donations");
const { tierOf, tierLimit, TIER_NAMES, tellStaff } = require("./_lib/cwl-people");

const OVER = "CWL sign-ups are over. See you next month!";
const duskOn = () => (process.env.DUSK_MEMBER_API_MODE || "off") !== "off";

// GET: the current CWL season (dates, clans, free spots, and rotations once the clans have spun).
// POST { tag, clan }: signs up one of the signed-in Discord user's linked accounts
//   (linked here with its API token, or in Discord through Dusk). Everyone signs in with Discord.
//   - Member type: clan member, visitor or guest (see _lib/cwl-people.js). Staff can limit how
//     many visitors and guests get a place; members always can.
//   - War weight: set by staff, else Dusk's. Players can't type one. Without a verified weight
//     an account can only join clans that have no weight limit.
// DELETE ?tag=#TAG: the member cancels that account's sign-up. Staff are told.
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const file = req.method === "GET" && ((req.query && req.query.file) || new URL(req.url, "http://x").searchParams.get("file")); // /excel and /rotations.xlsx
    if (file) return await rotationFile(req, res, file);
    if (req.method === "GET") return res.status(200).json(await publicSeason());
    if (req.method === "DELETE") return cancel(req, res);
    if (req.method !== "POST") return res.status(405).json({ error: "GET, POST or DELETE only" });
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const tag = normTag(body.tag);
    if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

    const session = readSession(req);
    if (!session) return res.status(401).json({ error: "Sign in with Discord to register for CWL." });

    const season = await currentSeason();
    if (stateOf(season, season ? await takenSpots() : new Map()) !== "open") return res.status(409).json({ error: OVER, code: "over" });
    const clan = season.clans.find((c) => c.tag === body.clan);
    if (!clan) return res.status(400).json({ error: "Choose a CWL clan." });

    // One Dusk read serves the link check, the member type and the weight.
    const ctx = duskOn() ? await fetchOwnMemberContext(session).catch(() => null) : null;
    await noteRep(session, ctx).catch((e) => console.error("fwa rep role:", e.message));
    const link = await linkFor(session.id, tag, { dusk: true, duskPage: ctx || { links: null } });
    if (!link) {
      return res.status(403).json({ error: "Link this account first: in our Discord with Dusk, or here with its in-game API token.", code: "not_linked" });
    }
    const method = link.source === "bot" ? "discord_bot" : link.source === "dusk" ? "discord_dusk" : "discord";

    // Look the player up in the game so name and town hall can't be faked.
    const player = await coc(`/players/${enc(tag)}`);
    if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });
    const tier = tierOf(player, ctx, await familyTags());

    const [old] = await db(`registrations?player_tag=eq.${enc(tag)}&select=weight,weight_source`);
    const fromDusk = (ctx?.links?.accounts || []).find((a) => a.tag === tag)?.profile?.effectiveWeight;
    let weight = 0, source = null;
    if (Number.isFinite(fromDusk) && fromDusk > 0) { weight = Math.round(fromDusk); source = "dusk"; }
    if (old && old.weight_source === "staff" && old.weight > 0) { weight = old.weight; source = "staff"; }

    if ((clan.minWeight || clan.maxWeight) && !weight) {
      return res.status(400).json({ code: "weight_needed",
        error: `${clan.name} has a war weight limit, so it needs a verified weight. Join our Discord, link the account with Dusk and open a ticket so staff can verify it. Until then, pick a clan without a weight limit.` });
    }
    const problem = ruleProblem(clan, player.townHallLevel, weight);
    if (problem) return res.status(400).json({ error: problem });

    const row = {
      player_tag: tag, name: player.name, town_hall: player.townHallLevel, weight, weight_source: source, tier,
      auth_method: method, ownership_verified_at: link.verified_at || new Date().toISOString(),
      discord: session.username, discord_id: session.id,
    };
    const result = await db("rpc/cwl_signup2", { method: "POST", body: {
      p_player: row, p_clan: clan.tag, p_max: clan.max, p_clans: season.clans.map((c) => c.tag), p_tier_max: tierLimit(season, tier),
    } });
    if (result === "full") return res.status(409).json({ error: `${clan.name} just filled up. Pick another clan.`, code: "full" });
    if (result === "placed") return res.status(409).json({ error: `${player.name} is already signed up. Cancel it first to change clans.` });
    if (result === "group_full") {
      return res.status(409).json({ error: `All places for ${TIER_NAMES[tier].toLowerCase()}s are taken for now. Clan members come first; staff may open more places later.`, code: "group_full" });
    }

    res.status(200).json({ ok: true, name: player.name, th: player.townHallLevel, clan: clan.name, method, tier, weight });
  } catch (e) {
    if (sendKnownError(res, e)) return;
    console.error("register:", e.message);
    res.status(500).json({ error: req.method === "GET" ? "Could not load the CWL season." : "Registration could not be saved. Please try again." });
  }
};

// The member cancels one of their own sign-ups. Allowed until the clans have spun; staff are told.
async function cancel(req, res) {
  const session = readSession(req);
  if (!session) return res.status(401).json({ error: "Sign in with Discord first." });
  const tag = normTag(new URL(req.url, "http://localhost").searchParams.get("tag"));
  if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });

  const [reg] = await db(`registrations?player_tag=eq.${enc(tag)}&select=*`);
  if (!reg) return res.status(404).json({ error: "That account isn't signed up." });
  if (reg.discord_id !== session.id && !(await linkFor(session.id, tag))) {
    return res.status(403).json({ error: "You can only cancel your own accounts." });
  }
  const season = await currentSeason();
  if (season && season.spun_at) return res.status(409).json({ error: "CWL has already started. Ask a leader in Discord if you can't play." });

  await db(`registrations?player_tag=eq.${enc(tag)}`, { method: "DELETE" });
  await db(`notify_queue?player_tag=eq.${enc(tag)}&kind=in.("cwl_placed","cwl_join")&sent_at=is.null`, { method: "DELETE" }).catch(() => {});

  const clan = season && season.clans.find((c) => c.tag === reg.assigned_clan);
  const left = clan ? (await takenSpots()).get(clan.tag) || 0 : null;
  await db("staff_log", { method: "POST", body: { actor: session.username, action: "member_cancel", detail: { tag, name: reg.name, clan: reg.assigned_clan, id: session.id } }, prefer: "return=minimal" }).catch(() => {});
  await tellStaff(`cancel|${tag}|${Date.now()}`, `❌ ${reg.name} cancelled their CWL sign-up`,
    `${reg.name} (${tag}, TH${reg.town_hall})${clan ? ` left ${clan.name}, which now has ${left}/${clan.max} players` : " cancelled"}. Cancelled by ${session.username} on the website.`).catch((e) => console.error("cancel alert:", e.message));
  return res.status(200).json({ ok: true });
}
