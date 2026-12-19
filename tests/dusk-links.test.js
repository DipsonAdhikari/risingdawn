// Dusk-verified accounts are copied into player_links (source "dusk") while the member uses the
// site, so they count as the member's own everywhere: the account list, one-tap Discord sign-up,
// and the reminder jobs (which never call Dusk). Uses the synthetic Dusk mock: #PYLQ0289 is
// ownership-verified (2026-12-11T18:00Z), #QGRJ0289 is linked in Dusk but not verified.
const { after, before, beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");

// ---- An in-memory player_links table; every other request goes to the synthetic server. ----
const LINKS = new Map(); // player_tag -> row
const dbPath = require.resolve("../api/_lib/db");
const real = require("../api/_lib/db");
function filters(query) {
  const p = new URLSearchParams(query);
  return (row) => [...p].every(([k, v]) => {
    if (k === "select" || k === "order") return true;
    if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
    if (v.startsWith("neq.")) return String(row[k]) !== v.slice(4);
    if (v.startsWith("in.(")) return v.slice(4, -1).split(",").map((s) => s.replace(/^"|"$/g, "")).includes(String(row[k]));
    return true;
  });
}
require.cache[dbPath].exports = {
  ...real,
  db: async (path, opts = {}) => {
    if (!path.startsWith("player_links")) return real.db(path, opts);
    const query = decodeURIComponent(path.split("?")[1] || "");
    const method = opts.method || "GET";
    if (method === "POST") { LINKS.set(opts.body.player_tag, { ...LINKS.get(opts.body.player_tag), ...opts.body }); return null; }
    const match = [...LINKS.values()].filter(filters(query));
    if (method === "DELETE") { match.forEach((r) => LINKS.delete(r.player_tag)); return null; }
    return match.map((r) => ({ ...r }));
  },
};

const { createLocalVercelServer } = require("./support/local-vercel");
const ME_ID = "100000000000000001", OTHER = "100000000000000777";
const originalEnv = { ...process.env };
let server, base;

before(async () => { server = createLocalVercelServer(); base = await server.start(); });
beforeEach(() => { LINKS.clear(); process.env.DUSK_MEMBER_API_MODE = "mock"; });
after(async () => {
  for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
  Object.assign(process.env, originalEnv);
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
});

async function session(mode) {
  const r = await fetch(`${base}/__local/state?mode=${mode}`, { redirect: "manual" });
  return r.headers.getSetCookie()[0].split(";")[0];
}
const me = async (cookie) => (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
const signUp = (cookie, tag) => fetch(`${base}/api/register`, {
  method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ tag, method: "discord", clan: "#2C9Y229GC", weight: 0 }),
});
const reminderLinks = async (id = ME_ID) => (await require("../api/_lib/links").linksFor(id)).map((l) => l.player_tag);

test("a visit copies only the verified Dusk account and lists it as the member's own", async () => {
  const body = await me(await session("member"));
  assert.deepEqual(body.accounts.filter((a) => a.source === "dusk").map((a) => a.tag), ["#PYLQ0289"]);
  assert.equal(body.accounts.some((a) => a.tag === "#QGRJ0289"), false, "linked but unverified stays out");
  const row = LINKS.get("#PYLQ0289");
  assert.equal(row.discord_id, ME_ID);
  assert.equal(row.source, "dusk");
  assert.equal(row.verified_at, "2026-12-11T18:00:00.000Z");
  assert.equal(LINKS.has("#QGRJ0289"), false);
  assert.equal(body.memberContext.links.accounts.length, 2, "the preview data is unchanged");
});

test("reminder jobs then cover it without calling Dusk", async () => {
  await me(await session("member"));
  process.env.DUSK_MEMBER_API_MODE = "mock";
  process.env.DUSK_MEMBER_API_MOCK_CASE = "unavailable"; // Dusk "down" for the background job
  assert.deepEqual(await reminderLinks(), ["#PYLQ0289"]);
});

test("a verified Dusk account signs up with one tap; an unverified one doesn't", async () => {
  const cookie = await session("member");
  const before = server.signupCalls();
  const ok = await signUp(cookie, "#PYLQ0289");
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(server.signupCalls(), before + 1);
  assert.equal(server.lastSignupPayload().p_player.auth_method, "discord_dusk");
  const no = await signUp(cookie, "#QGRJ0289");
  assert.equal(no.status, 403);
  assert.equal((await no.json()).code, "not_linked");
});

test("someone else can't sign it up", async () => {
  await me(await session("member")); // copied for ME_ID
  const r = await signUp(await session("guest"), "#PYLQ0289"); // same synthetic ID, but Dusk now lists nothing
  assert.equal(r.status, 403, "the copy was removed because Dusk no longer lists it");
});

test("removed in Dusk: the copy and its reminders go at the next visit", async () => {
  await me(await session("member"));
  assert.ok(LINKS.has("#PYLQ0289"));
  await me(await session("guest")); // Dusk answers completely with no accounts
  assert.equal(LINKS.has("#PYLQ0289"), false);
  assert.deepEqual(await reminderLinks(), []);
});

test("Dusk down: nothing is removed, nothing breaks", async () => {
  await me(await session("member"));
  const body = await me(await session("unavailable"));
  assert.deepEqual(body.accounts.map((a) => a.tag), ["#PYLQ0289"], "the saved copy stays");
  assert.ok(LINKS.has("#PYLQ0289"));
});

test("a member's own website link is never replaced", async () => {
  LINKS.set("#PYLQ0289", { player_tag: "#PYLQ0289", discord_id: ME_ID, source: "api_token", verified_at: "2026-01-01T00:00:00.000Z", name: "Mine" });
  await me(await session("member"));
  assert.equal(LINKS.get("#PYLQ0289").source, "api_token");
});

test("linked to someone else here: newer link stays, older link moves", async () => {
  LINKS.set("#PYLQ0289", { player_tag: "#PYLQ0289", discord_id: OTHER, source: "api_token", verified_at: "2026-12-12T00:00:00.000Z" });
  await me(await session("member"));
  assert.equal(LINKS.get("#PYLQ0289").discord_id, OTHER, "their newer verification wins");

  LINKS.set("#PYLQ0289", { player_tag: "#PYLQ0289", discord_id: OTHER, source: "api_token", verified_at: "2026-12-01T00:00:00.000Z" });
  await me(await session("member"));
  assert.equal(LINKS.get("#PYLQ0289").discord_id, ME_ID, "Dusk's newer verification moves it");
  assert.deepEqual(await reminderLinks(OTHER), []);
});

test("switched off: Dusk is not used and copies aren't touched", async () => {
  const cookie = await session("member");
  process.env.DUSK_MEMBER_API_MODE = "off";
  const body = await me(cookie);
  assert.deepEqual(body.accounts, []);
  assert.equal(body.memberContext, null);
  assert.equal(LINKS.size, 0);
  assert.equal((await signUp(cookie, "#PYLQ0289")).status, 403);
});
