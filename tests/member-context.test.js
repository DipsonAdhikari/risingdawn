const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { fetchOwnMemberContext, validateMemberContext } = require("../api/_lib/dusk-member");
const { createLocalVercelServer } = require("./support/local-vercel");

const ORIGINAL_FETCH = global.fetch;
const originalEnv = { ...process.env };
let server;
let base;

before(async () => {
  server = createLocalVercelServer();
  base = await server.start();
});

after(async () => {
  global.fetch = ORIGINAL_FETCH;
  for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
  Object.assign(process.env, originalEnv);
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
});

function setLiveMode() {
  process.env.DUSK_MEMBER_API_MODE = "live";
  process.env.DUSK_API_URL = "https://dusk.synthetic.test/api/v1";
  process.env.DUSK_MEMBER_API_GUILD_ID = "100000000000000002";
  process.env.DUSK_MEMBER_API_KEY = "k".repeat(43);
  process.env.DUSK_MEMBER_API_SIGNING_SECRET = "s".repeat(43);
  process.env.NODE_ENV = "test";
  process.env.VERCEL_ENV = "development";
}

async function localSession(mode) {
  const response = await fetch(`${base}/__local/state?mode=${mode}`, { redirect: "manual" });
  assert.equal(response.status, 302);
  return response.headers.getSetCookie()[0].split(";")[0];
}

test("Dusk member adapter and Vercel handlers stay bound to the verified session", async (t) => {
  await t.test("signs only the session subject, uses a unique short-lived assertion, and forwards cursor", async () => {
    setLiveMode();
    const cursor = `page.${"m".repeat(43)}`;
    const original = global.fetch;
    let captured;
    global.fetch = async (input, options) => {
      const url = new URL(input);
      assert.equal(url.hostname, "dusk.synthetic.test");
      captured = { url, options };
      return { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "100000000000000002", status: "member", roles: [{ id: "100000000000000003", name: "Member" }], checkedAt: null }, links: { status: "available", profilesStatus: "available", accounts: [], nextCursor: null } }) };
    };
    try {
      await fetchOwnMemberContext({ id: "100000000000000001", discord_id: "100000000000000099" }, { cursor });
    } finally { global.fetch = original; }
    assert.equal(captured.url.pathname, "/api/v1/members/me");
    assert.equal(captured.url.searchParams.get("cursor"), cursor);
    assert.equal(captured.options.cache, "no-store");
    assert.equal(captured.options.method, undefined);
    const [header, payload, signature] = captured.options.headers["Dusk-Identity"].split(".");
    assert.equal(Buffer.from(header, "base64url").toString(), '{"alg":"HS256","typ":"JWT"}');
    assert.equal(signature, createHmac("sha256", process.env.DUSK_MEMBER_API_SIGNING_SECRET).update(`${header}.${payload}`).digest("base64url"));
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.deepEqual([claims.iss, claims.aud, claims.scope, claims.guild, claims.sub], ["risingdawn-vercel", "dusk-api", "members:read:self", "100000000000000002", "100000000000000001"]);
    assert.ok(claims.exp - claims.iat > 0 && claims.exp - claims.iat <= 30);
    assert.equal(typeof claims.jti, "string");
    assert.equal(claims.sub === "100000000000000099", false);
  });

  await t.test("rejects unavailable and malformed Dusk responses", async () => {
    setLiveMode();
    const original = global.fetch;
    for (const response of [
      { ok: false, status: 503, json: async () => ({}) },
      { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000099", guildId: "100000000000000002" }, links: { status: "available", accounts: [] } }) },
      { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "wrong" }, links: { status: "available", accounts: [] } }) },
      { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "100000000000000002" }, links: { status: "available", profilesStatus: "available", accounts: {} } }) },
      { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "100000000000000002", status: "member", roles: [{ name: "Missing role ID" }] }, links: { status: "available", profilesStatus: "available", accounts: [] } }) },
      { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "100000000000000002", status: "member", roles: [] }, links: { status: "available", profilesStatus: "available", accounts: [{ tag: "#SYNTH", trustTier: "verified", verificationStatus: "VERIFIED", ownershipVerified: true, profile: { townHall: "17" } }] } }) },
      { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "100000000000000002", status: "member", roles: [] }, links: { status: "available", profilesStatus: "available", accounts: [{ tag: "#SYNTH", trustTier: "verified", verificationStatus: "VERIFIED", ownershipVerified: true, profile: { townHall: 17, effectiveWeight: "170000" } }] } }) },
      { ok: true, json: async () => { throw new SyntaxError("synthetic malformed JSON"); } },
    ]) {
      global.fetch = async () => response;
      await assert.rejects(fetchOwnMemberContext({ id: "100000000000000001" }), /unavailable|Unexpected|synthetic malformed/i);
    }
    global.fetch = original;
  });

  await t.test("rejects spoofed identity and reports upstream failures as unavailable from /api/me", async () => {
    const cookie = await localSession("member");
    setLiveMode();
    const original = global.fetch;
    let duskRequests = 0;
    global.fetch = async (input, init) => {
      const url = new URL(input);
      if (url.hostname === "dusk.synthetic.test") {
        duskRequests += 1;
        return duskRequests === 1
          ? { ok: false, status: 503, json: async () => ({}) }
          : { ok: true, json: async () => ({ apiVersion: "v1", discord: { userId: "100000000000000001", guildId: "100000000000000002", status: "member", roles: [] }, links: { status: "available", profilesStatus: "available", accounts: [{ tag: "#SYNTH", trustTier: "verified", verificationStatus: "VERIFIED", ownershipVerified: true, profile: { townHall: "<svg onload=alert(1)>" } }] } }) };
      }
      return original(input, init);
    };
    try {
      const spoofed = await (await fetch(`${base}/api/me?discord_id=100000000000000099`, { headers: { Cookie: "cwl_discord=not-a-session" } })).json();
      assert.equal(spoofed.user, null);
      assert.equal(duskRequests, 0);
      const unavailable = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
      assert.equal(unavailable.memberContext.status, "unavailable");
      assert.equal(duskRequests, 1);
      const malformed = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
      assert.equal(malformed.memberContext.status, "unavailable");
      assert.equal(duskRequests, 2);
    } finally { global.fetch = original; }
  });

  await t.test("handler paginates and distinguishes empty links from unavailable links", async () => {
    process.env.DUSK_MEMBER_API_MODE = "mock";
    process.env.NODE_ENV = "test";
    const pagedCookie = await localSession("paged");
    const first = await (await fetch(`${base}/api/me`, { headers: { Cookie: pagedCookie } })).json();
    assert.deepEqual(first.memberContext.links.accounts.map((a) => a.tag), ["#PYLQ0289"]);
    assert.equal(first.memberContext.discord.roles[0].name, "Member");
    assert.ok(first.memberContext.links.nextCursor);
    const second = await (await fetch(`${base}/api/me?cursor=${encodeURIComponent(first.memberContext.links.nextCursor)}`, { headers: { Cookie: pagedCookie } })).json();
    assert.deepEqual(second.memberContext.links.accounts.map((a) => a.tag), ["#QGRJ0289"]);
    assert.equal(second.memberContext.discord.roles[0].name, "Elder", "a page refreshes the Discord role snapshot");
    assert.equal(second.memberContext.links.nextCursor, null);
    const guestCookie = await localSession("guest");
    const empty = await (await fetch(`${base}/api/me`, { headers: { Cookie: guestCookie } })).json();
    assert.equal(empty.memberContext.links.status, "available");
    assert.equal(empty.memberContext.links.accounts.length, 0);
    assert.equal(empty.memberContext.discord.status, "nonmember");
    const unavailableCookie = await localSession("unavailable");
    const unavailable = await (await fetch(`${base}/api/me`, { headers: { Cookie: unavailableCookie } })).json();
    assert.equal(unavailable.memberContext.links.status, "unavailable");
  });

  await t.test("refuses mock mode in production", async () => {
    process.env.DUSK_MEMBER_API_MODE = "mock";
    process.env.NODE_ENV = "production";
    process.env.VERCEL_ENV = "production";
    await assert.rejects(fetchOwnMemberContext({ id: "100000000000000001" }), /unavailable in production/);
    process.env.NODE_ENV = "test";
    process.env.VERCEL_ENV = "development";
  });

  await t.test("guest signup and staff password authorization keep the existing routes", async () => {
    process.env.DUSK_MEMBER_API_MODE = "mock";
    const registration = await fetch(`${base}/api/register`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag: "#PYLQ0289", method: "guest", apiToken: "SYNTHETIC-TOKEN", clan: "#2C9Y229GC", weight: 0 }),
    });
    assert.equal(registration.status, 200);
    assert.equal((await registration.json()).method, "guest");
    assert.equal(server.signupCalls(), 1);
    assert.equal(JSON.stringify(server.lastSignupPayload()).includes("SYNTHETIC-TOKEN"), false);

    const discordCookie = await localSession("member");
    const denied = await fetch(`${base}/api/staff`, { headers: { Cookie: discordCookie } });
    assert.equal(denied.status, 401);
    const login = await fetch(`${base}/api/staff`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "login", name: "Local staff", password: "synthetic-staff-password-only" }),
    });
    assert.equal(login.status, 200);
    const staffCookie = login.headers.getSetCookie().find((value) => value.startsWith("cwl_staff=")).split(";")[0];
    const staff = await fetch(`${base}/api/staff`, { headers: { Cookie: staffCookie } });
    assert.equal(staff.status, 200);
    assert.equal((await staff.json()).staff.name, "Local staff");
  });
});

test("member-context validator rejects malformed account and role shapes", () => {
  const base = { apiVersion: "v1", discord: { userId: "u", guildId: "g", status: "member", roles: [], checkedAt: null }, links: { status: "available", profilesStatus: "available", accounts: [], nextCursor: null } };
  assert.equal(validateMemberContext(base, "u", "g"), true);
  assert.equal(validateMemberContext({ ...base, discord: { ...base.discord, roles: [{ name: "No id" }] } }, "u", "g"), false);
  const account = { tag: "#SYNTH", trustTier: "verified", verificationStatus: "VERIFIED", ownershipVerified: true, linkedAt: null, verifiedAt: null, profile: { townHall: 17, effectiveWeight: 170000, townHallFreshness: { status: "fresh", observedAt: null }, weightFreshness: { status: "fresh", observedAt: null }, clan: null } };
  assert.equal(validateMemberContext({ ...base, links: { ...base.links, accounts: [account] } }, "u", "g"), true);
  assert.equal(validateMemberContext({ ...base, links: { ...base.links, accounts: [{ ...account, profile: { ...account.profile, townHall: "17" } }] } }, "u", "g"), false);
  assert.equal(validateMemberContext({ ...base, links: { ...base.links, accounts: [null] } }, "u", "g"), false);
});
