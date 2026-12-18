// Read-only Dusk member-context adapter. Call only with a readSession() result.
// The mock mode is for local UI validation and is disabled in production.
const { createHmac, randomBytes } = require("node:crypto");

const HEADER = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
const SNOWFLAKE = /^[1-9]\d{14,21}$/;
const CREDENTIAL = /^[A-Za-z0-9_-]{43}$/;
const MOCK_CURSOR = `local-page.${"m".repeat(43)}`;

const MOCK_ACCOUNTS = [
  {
    tag: "#PYLQ0289", linkedAt: "2026-12-10T18:00:00.000Z", trustTier: "verified",
    verificationStatus: "VERIFIED", ownershipVerified: true, verifiedAt: "2026-12-11T18:00:00.000Z",
    profile: {
      name: "Synthetic Archer", townHall: 17,
      clan: { status: "known", tag: "#PQLG0289", name: "Synthetic Dawn", freshness: { status: "fresh", observedAt: "2026-12-12T17:00:00.000Z" } },
      effectiveWeight: 172000, weightFreshness: { status: "stale", observedAt: "2026-12-11T18:00:00.000Z" },
      townHallFreshness: { status: "unknown", observedAt: null },
    },
  },
  {
    tag: "#QGRJ0289", linkedAt: "2026-12-11T18:00:00.000Z", trustTier: "untrusted",
    verificationStatus: "UNVERIFIED", ownershipVerified: false, verifiedAt: null,
    profile: {
      name: "Synthetic Builder", townHall: 14,
      clan: { status: "no_clan", tag: null, name: null, freshness: { status: "stale", observedAt: "2026-12-11T18:00:00.000Z" } },
      effectiveWeight: null, weightFreshness: { status: "withheld", observedAt: null },
      townHallFreshness: { status: "unknown", observedAt: null },
    },
  },
];

function mockContext(session, cursor) {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") throw new Error("Dusk mock is unavailable in production.");
  const userId = String(session?.id || "");
  if (!SNOWFLAKE.test(userId)) throw new Error("Dusk member context is unavailable.");
  const checkedAt = new Date().toISOString();
  const mode = process.env.DUSK_MEMBER_API_MOCK_CASE || "member";
  const discord = mode === "unavailable"
    ? { userId, guildId: "100000000000000002", status: "unavailable", checkedAt: null, roles: [] }
    : { userId, guildId: "100000000000000002", status: mode === "guest" ? "nonmember" : "member", checkedAt, roles: mode === "guest" ? [] : [{ id: "100000000000000003", name: "Member" }] };
  const paged = mode === "paged";
  const links = mode === "unavailable"
    ? { status: "unavailable", nextCursor: null, profilesStatus: "unavailable", accounts: [] }
    : { status: "available", nextCursor: paged && !cursor ? MOCK_CURSOR : null,
      profilesStatus: "available", accounts: mode === "guest" ? [] : paged ? [MOCK_ACCOUNTS[cursor ? 1 : 0]] : MOCK_ACCOUNTS };
  return { apiVersion: "v1", discord, links };
}

async function fetchOwnMemberContext(session, { cursor } = {}) {
  const mode = process.env.DUSK_MEMBER_API_MODE || "off";
  if (mode === "off") return null;
  if (mode === "mock") return mockContext(session, cursor);
  if (mode !== "live") throw new Error("Dusk member context is unavailable.");

  const subject = String(session?.id || "");
  const guild = process.env.DUSK_MEMBER_API_GUILD_ID || "";
  const key = process.env.DUSK_MEMBER_API_KEY || "";
  const secret = process.env.DUSK_MEMBER_API_SIGNING_SECRET || "";
  if (!SNOWFLAKE.test(subject) || !SNOWFLAKE.test(guild) || !CREDENTIAL.test(key) || !CREDENTIAL.test(secret) || key === secret) {
    throw new Error("Dusk member context is unavailable.");
  }
  if (cursor != null && (typeof cursor !== "string" || cursor.length > 998 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(cursor))) {
    throw new Error("Invalid member cursor.");
  }

  const base = new URL(process.env.DUSK_API_URL || "");
  if (base.username || base.password || base.search || base.hash || base.pathname.replace(/\/+$/, "") !== "/api/v1" || base.protocol !== "https:") {
    throw new Error("Dusk member context is unavailable.");
  }
  base.pathname = "/api/v1/members/me";
  if (cursor) base.searchParams.set("cursor", cursor);

  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "risingdawn-vercel", aud: "dusk-api", scope: "members:read:self", guild, sub: subject,
    iat: issuedAt, exp: issuedAt + 30, jti: randomBytes(16).toString("base64url"),
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const unsigned = `${HEADER}.${payload}`;
  const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
  const response = await fetch(base, {
    headers: { Accept: "application/json", Authorization: `Bearer ${key}`, "Dusk-Identity": `${unsigned}.${signature}` },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("Dusk member context is unavailable.");
  const context = await response.json();
  const links = context?.links;
  if (context?.apiVersion !== "v1" || context.discord?.userId !== subject || context.discord?.guildId !== guild ||
      !links || !["available", "unavailable"].includes(links.status) || !Array.isArray(links.accounts) ||
      !["available", "unavailable"].includes(links.profilesStatus) ||
      (links.nextCursor != null && (typeof links.nextCursor !== "string" || links.nextCursor.length > 998))) {
    throw new Error("Dusk member context is unavailable.");
  }
  return context;
}

module.exports = { fetchOwnMemberContext };
