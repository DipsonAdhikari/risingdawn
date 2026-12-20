// CWL sign-up rules: member types (clan member / visitor / guest) and their limits, where the war
// weight comes from, members cancelling their own sign-up (staff are told), and the "you're placed"
// and "join your clan" reminders. Uses the synthetic Dusk mock (see dusk-links.test.js): the mock
// member has the role "Member", #PYLQ0289 has Dusk weight 172,000 and #QGRJ0289 has none.
const { after, before, beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");

// ---- In-memory tables; every other request goes to the synthetic server. ----
const TABLES = { player_links: "player_tag", registrations: "player_tag", notify_queue: "id", staff_log: null };
const DATA = Object.fromEntries(Object.keys(TABLES).map((t) => [t, []]));
let SEASON_PATCH = {};
const dbPath = require.resolve("../api/_lib/db");
const real = require("../api/_lib/db");
function filters(query) {
  const p = new URLSearchParams(query);
  return (row) => [...p].every(([k, v]) => {
    if (["select", "order", "limit"].includes(k)) return true;
    if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
    if (v.startsWith("in.(")) return v.slice(4, -1).split(",").map((s) => s.replace(/^"|"$/g, "")).includes(String(row[k]));
    if (v === "not.is.null") return row[k] != null;
    if (v === "is.null") return row[k] == null;
    return true;
  });
}
require.cache[dbPath].exports = {
  ...real,
  db: async (path, opts = {}) => {
    const [table, q = ""] = path.split("?");
    if (table === "cwl_seasons") {
      const rows = await real.db(path, opts);
      return Array.isArray(rows) ? rows.map((s) => ({ ...s, ...SEASON_PATCH })) : rows;
    }
    if (!(table in TABLES)) return real.db(path, opts);
    const key = TABLES[table], list = DATA[table], method = opts.method || "GET";
    const match = list.filter(filters(decodeURIComponent(q)));
    if (method === "POST") {
      for (const row of [].concat(opts.body)) {
        const old = key && list.find((r) => r[key] === row[key]);
        if (old && /ignore-duplicates/.test(opts.prefer || "")) continue;
        if (old) Object.assign(old, row); else list.push({ ...row });
      }
      return null;
    }
    if (method === "PATCH") { match.forEach((r) => Object.assign(r, opts.body)); return null; }
    if (method === "DELETE") { DATA[table] = list.filter((r) => !match.includes(r)); return null; }
    return match.map((r) => ({ ...r }));
  },
};

const { createLocalVercelServer } = require("./support/local-vercel");
let tierOf, tierLimit, queueJoinReminders, staffRecipients; // loaded once the synthetic server has set the API addresses
const ME_ID = "100000000000000001", OTHER = "100000000000000777", CLAN = "#2C9Y229GC";
const originalEnv = { ...process.env };
let server, base;

before(async () => {
  server = createLocalVercelServer(); base = await server.start();
  ({ tierOf, tierLimit, queueJoinReminders, staffRecipients } = require("../api/_lib/cwl-people"));
});
beforeEach(() => {
  for (const t of Object.keys(DATA)) DATA[t] = [];
  SEASON_PATCH = {};
  process.env.DUSK_MEMBER_API_MODE = "mock";
  delete process.env.DUSK_MEMBER_API_MOCK_CASE;
  delete process.env.DUSK_MEMBER_ROLES;
});
after(async () => {
  for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
  Object.assign(process.env, originalEnv);
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
});

async function session(mode = "member") {
  const r = await fetch(`${base}/__local/state?mode=${mode}`, { redirect: "manual" });
  return r.headers.getSetCookie()[0].split(";")[0];
}
const signUp = (cookie, tag, weight = 0) => fetch(`${base}/api/register`, {
  method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ tag, clan: CLAN, weight }),
});
const cancel = (cookie, tag) => fetch(`${base}/api/register?tag=${encodeURIComponent(tag)}`, { method: "DELETE", headers: { Cookie: cookie } });
const sent = () => server.lastSignupPayload();

test("member types: family clan or Member role = member; in Discord = visitor; not in Discord = guest", () => {
  const ctx = (status, roles = []) => ({ discord: { status, roles } });
  assert.equal(tierOf({ clan: { tag: "#2YUYLJCGV" } }, null), "member", "in one of our 8 clans");
  assert.equal(tierOf({ clan: null }, ctx("member", [{ id: "1", name: "Member" }])), "member", "Member role");
  assert.equal(tierOf({ clan: null }, ctx("member", [{ id: "1", name: "Staff" }])), "visitor");
  assert.equal(tierOf({ clan: { tag: "#OTHER" } }, ctx("nonmember")), "guest");
  assert.equal(tierOf({ clan: null }, null), "visitor", "Dusk down: not treated as a stranger");
  assert.equal(tierOf({ clan: null }, ctx("unavailable")), "visitor");
  assert.equal(tierLimit({ visitor_limit: 5, guest_limit: null }, "visitor"), 5);
  assert.equal(tierLimit({ visitor_limit: 5, guest_limit: null }, "guest"), null, "empty = no limit");
  assert.equal(tierLimit({ visitor_limit: 0 }, "visitor"), 0, "0 keeps them out");
  assert.equal(tierLimit({ visitor_limit: 5 }, "member"), null, "members are never limited");
});

const weightedClan = (min, max = null) => ({ clans: [{ name: "Synthetic CWL", tag: CLAN, size: 15, max: 40, minTh: 1, maxTh: 30, minWeight: min, maxWeight: max }] });

test("weight: only Dusk's or staff's counts; a typed weight is ignored", async () => {
  const r = await signUp(await session(), "#PYLQ0289", 99999);
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(sent().p_player.weight, 172000);
  assert.equal(sent().p_player.weight_source, "dusk");
  assert.equal(sent().p_player.tier, "member");
  assert.equal(sent().p_tier_max, null);
  assert.equal((await signUp(await session(), "#QGRJ0289", 150000)).status, 200, "no weight: a clan without a limit is fine");
  assert.equal(sent().p_player.weight, 0, "the typed 150000 is not used");
  assert.equal(sent().p_player.weight_source, null);
});

test("weight-limited clans need a verified weight", async () => {
  SEASON_PATCH = weightedClan(170000);
  const cookie = await session();
  const before = server.signupCalls();
  const r = await signUp(cookie, "#QGRJ0289", 190000);
  assert.equal(r.status, 400);
  const body = await r.json();
  assert.equal(body.code, "weight_needed");
  assert.match(body.error, /ticket/);
  assert.equal(server.signupCalls(), before, "nothing saved");
  assert.equal((await signUp(cookie, "#PYLQ0289")).status, 200, "Dusk weight 172,000 fits 170k+");
  SEASON_PATCH = weightedClan(180000);
  assert.equal((await signUp(cookie, "#PYLQ0289")).status, 400, "and must still fit the limit");
});

test("a weight set by staff counts and is kept", async () => {
  SEASON_PATCH = weightedClan(150000);
  DATA.registrations.push({ player_tag: "#QGRJ0289", weight: 160000, weight_source: "staff", discord_id: ME_ID });
  assert.equal((await signUp(await session(), "#QGRJ0289")).status, 200);
  assert.equal(sent().p_player.weight, 160000);
  assert.equal(sent().p_player.weight_source, "staff");
});

test("visitors get the season's visitor limit", async () => {
  process.env.DUSK_MEMBER_ROLES = "Elder"; // the mock member has no Elder role, so counts as a visitor
  SEASON_PATCH = { visitor_limit: 3, guest_limit: 0 };
  assert.equal((await signUp(await session(), "#PYLQ0289")).status, 200);
  assert.equal(sent().p_player.tier, "visitor");
  assert.equal(sent().p_tier_max, 3);
});

test("a member cancels their own sign-up and staff are told", async () => {
  DATA.registrations.push({ player_tag: "#PYLQ0289", name: "Synthetic", town_hall: 17, assigned_clan: CLAN, discord_id: ME_ID });
  DATA.notify_queue.push({ id: "cwl_join|x", kind: "cwl_join", player_tag: "#PYLQ0289", discord_id: ME_ID, sent_at: null });
  const r = await cancel(await session(), "#PYLQ0289");
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(DATA.registrations.length, 0);
  assert.equal(DATA.notify_queue.some((q) => q.kind === "cwl_join"), false, "its reminders go too");
  const alert = DATA.notify_queue.find((q) => q.kind === "staff");
  assert.ok(alert && /cancelled/.test(alert.title) && alert.body.includes("0/"), JSON.stringify(DATA.notify_queue));
  assert.ok(DATA.staff_log.some((l) => l.action === "member_cancel"));
});

test("nobody can cancel someone else's sign-up, and nobody can after the spin", async () => {
  DATA.registrations.push({ player_tag: "#2PP", name: "Not mine", town_hall: 15, assigned_clan: CLAN, discord_id: OTHER });
  assert.equal((await cancel(await session(), "#2PP")).status, 403);
  assert.equal((await fetch(`${base}/api/register?tag=%232PP`, { method: "DELETE" })).status, 401);
  DATA.registrations.push({ player_tag: "#PYLQ0289", name: "Mine", town_hall: 17, assigned_clan: CLAN, discord_id: ME_ID });
  SEASON_PATCH = { spun_at: "2027-01-05T08:00:00.000Z" };
  assert.equal((await cancel(await session(), "#PYLQ0289")).status, 409);
  assert.equal(DATA.registrations.length, 2);
});

test("staff alerts reach everyone who logged in to the staff panel with Discord", async () => {
  DATA.staff_log.push({ action: "login", at: new Date().toISOString(), detail: { via: "discord_role", id: "100000000000000555" } });
  DATA.staff_log.push({ action: "login", at: new Date().toISOString(), detail: null }); // password login
  const ids = await staffRecipients();
  assert.ok(ids.includes("100000000000000555") && ids.includes(ME_ID), ids.join());
});

test("placing a player queues \"you're in\"; 24h before join-by queues the join reminder", async () => {
  DATA.registrations.push({ player_tag: "#PYLQ0289", name: "Synthetic", town_hall: 17, assigned_clan: null, discord_id: ME_ID });
  const login = await fetch(`${base}/api/staff`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "login", name: "Local staff", password: "synthetic-staff-password-only" }),
  });
  const staff = login.headers.getSetCookie().find((v) => v.startsWith("cwl_staff=")).split(";")[0];
  const r = await fetch(`${base}/api/staff`, {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: staff },
    body: JSON.stringify({ action: "assign", tags: ["#PYLQ0289"], clan: CLAN }),
  });
  assert.equal(r.status, 200, await r.clone().text());
  const placed = DATA.notify_queue.find((q) => q.kind === "cwl_placed");
  assert.ok(placed && placed.discord_id === ME_ID, JSON.stringify(DATA.notify_queue));

  const season = await require("../api/_lib/season").currentSeason();
  await queueJoinReminders(season, Date.parse(season.join_by) - 48 * 3600e3);
  assert.equal(DATA.notify_queue.some((q) => q.kind === "cwl_join"), false, "not yet");
  await queueJoinReminders(season, Date.parse(season.join_by) - 3600e3);
  assert.ok(DATA.notify_queue.some((q) => q.kind === "cwl_join" && q.player_tag === "#PYLQ0289"));
});
