// The signed-in Discord user's linked Clash of Clans accounts.
//   GET                      -> { user, accounts: [...] }  (user is null when signed out)
//   POST   { tag, apiToken } -> link an account after checking its in-game API token
//   DELETE ?tag=#TAG         -> unlink an account
const { coc, normTag, validTag, enc } = require("./_lib/coc");
const { db } = require("./_lib/db");
const { readSession, renewSession } = require("./_lib/auth");
const { clanList } = require("./_lib/season");
const { verifyOwnership, linksFor, saveLink, removeLink, sendKnownError, syncDusk } = require("./_lib/links");
const { fetchOwnMemberContext } = require("./_lib/dusk-member");
const { noteRep } = require("./_lib/donations");

const MAX_LINKS = 20;

async function accountsFor(discordId, opts) {
  const links = await linksFor(discordId, opts);
  if (!links.length) return [];
  const tags = links.map((l) => `"${l.player_tag}"`).join(",");
  const regs = await db(`registrations?player_tag=in.(${encodeURIComponent(tags)})&select=player_tag,weight,weight_source,assigned_clan,created_at`);
  const regMap = new Map(regs.map((r) => [r.player_tag, r]));
  const clanName = new Map((await clanList()).map((c) => [c.tag, c.name]));

  return Promise.all(
    links.map(async (l) => {
      // Fresh name/Town Hall/clan from the game; fall back to what was saved at link time.
      const p = await coc(`/players/${enc(l.player_tag)}`).catch(() => null);
      const r = regMap.get(l.player_tag);
      return {
        tag: l.player_tag,
        name: (p && p.name) || l.name,
        th: (p && p.townHallLevel) || l.town_hall,
        clan: p && p.clan ? { name: p.clan.name, tag: p.clan.tag } : null,
        linkedAt: l.verified_at,
        source: l.source === "bot" || l.source === "dusk" ? l.source : "site",
        verified: l.source !== "bot" && l.source !== "dusk", // website links always checked the token
        registered: !!r,
        weight: r ? r.weight : 0,
        weightBy: r ? r.weight_source || null : null, // dusk, member or staff
        assignedClan: r && r.assigned_clan
          ? { tag: r.assigned_clan, name: clanName.get(r.assigned_clan) || r.assigned_clan, joined: !!(p && p.clan && p.clan.tag === r.assigned_clan) }
          : null,
      };
    })
  ).then((list) => list.sort((a, b) => (b.th || 0) - (a.th || 0) || String(a.name).localeCompare(String(b.name))));
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const session = readSession(req);
  try {
    if (req.method === "GET") {
      if (!session) return res.status(200).json({ user: null, accounts: [] });
      renewSession(req, res, session);
      const cursors = new URL(req.url, "https://site.invalid").searchParams.getAll("cursor");
      if (cursors.length > 1 || cursors[0] === "") return res.status(400).json({ error: "Invalid member cursor." });
      const contextRequest = (process.env.DUSK_MEMBER_API_MODE || "off") === "off"
        ? Promise.resolve(null)
        : fetchOwnMemberContext(session, { cursor: cursors[0] }).catch(() => ({ status: "unavailable", discord: null, links: null }));
      // Ask Dusk and load the saved accounts at the same time (Dusk takes about a second).
      // Then copy Dusk's links into our database; only if that changed something is the list
      // loaded again. A "load more" page request leaves the links alone.
      const [memberContext, saved] = await Promise.all([contextRequest, accountsFor(session.id)]);
      await noteRep(session, memberContext).catch((e) => console.error("fwa rep role:", e.message));
      let accounts = saved;
      if (!cursors[0] && memberContext && await syncDusk(session.id, memberContext)) accounts = await accountsFor(session.id);
      // War weight and roles from Dusk, for display (weight also pre-fills the sign-up form).
      const duskAccounts = memberContext?.links?.accounts || [];
      for (const a of accounts) {
        const d = duskAccounts.find((x) => x.tag === a.tag), w = d?.profile?.effectiveWeight;
        if (Number.isFinite(w) && w > 0) a.duskWeight = Math.round(w);
        // ✓ = proven with the in-game API token: here on the website, or in Dusk (/link verify).
        if (d && d.ownershipVerified === true) a.verified = true;
      }
      const roles = memberContext?.discord?.status === "member" ? memberContext.discord.roles.map((r) => r.name) : [];
      return res.status(200).json({
        user: { id: session.id, username: session.displayName, handle: session.username },
        accounts,
        roles,
        // true / false when Dusk knows whether they're in our Discord server, null when it doesn't.
        inServer: ["member", "nonmember"].includes(memberContext?.discord?.status) ? memberContext.discord.status === "member" : null,
        memberContext,
      });
    }

    if (!session) return res.status(401).json({ error: "Sign in with Discord first." });

    if (req.method === "POST") {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const tag = normTag(body.tag);
      if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });
      const existing = await linksFor(session.id);  // the 20-account limit counts saved links, Dusk copies included
      if (existing.length >= MAX_LINKS && !existing.some((l) => l.player_tag === tag)) {
        return res.status(400).json({ error: `You can link up to ${MAX_LINKS} accounts.` });
      }
      const player = await coc(`/players/${enc(tag)}`);
      if (!player) return res.status(404).json({ error: "Player not found in Clash of Clans." });
      const verifiedAt = await verifyOwnership(tag, body.apiToken);
      await saveLink(session, player, verifiedAt);
      return res.status(200).json({ ok: true, name: player.name, th: player.townHallLevel, accounts: await accountsFor(session.id, { dusk: true }) });
    }

    if (req.method === "DELETE") {
      const tag = normTag(new URL(req.url, "http://localhost").searchParams.get("tag"));
      if (!validTag(tag)) return res.status(400).json({ error: "That player tag doesn't look valid." });
      await removeLink(session.id, tag);
      return res.status(200).json({ ok: true, accounts: await accountsFor(session.id, { dusk: true }) });
    }

    return res.status(405).json({ error: "GET, POST or DELETE only" });
  } catch (e) {
    if (sendKnownError(res, e)) return;
    return res.status(500).json({ error: "Could not load your linked accounts. Please try again." });
  }
};
