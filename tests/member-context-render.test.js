const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("account cards and Dusk roles are HTML escaped and show only name, tag, TH, clan and weight", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "lazy-cwl.html"), "utf8");
  const grab = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return html.slice(a, b); };
  const source = grab("const weightOf = a =>", "\nfunction accountChips") + "\n" + grab("function playerCard(", "\n}\n") + "\n}";
  const context = {
    ME: { roles: ["<svg onload=alert(1)>", "Staff"] },
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    fmt: n => Number(n).toLocaleString("en-US"),
  };
  const { rolesHtml, playerCard, weightOf } = new vm.Script(`(function(){${source}; return { rolesHtml, playerCard, weightOf };})()`).runInNewContext(context);

  const roles = rolesHtml();
  assert.ok(roles.includes("&lt;svg onload=alert(1)&gt;") && roles.includes(">Staff<"));
  assert.equal(roles.includes("<svg onload"), false);
  context.ME = { roles: [] };
  assert.equal(rolesHtml(), "", "no roles, no row");

  const card = playerCard({ name: "<img src=x onerror=alert(1)>", tag: "#<b>X</b>", th: 19, clanName: "<script>c</script>", weight: weightOf({ duskWeight: 184000 }), chips: "" });
  assert.ok(card.includes("&lt;img src=x onerror=alert(1)&gt;") && card.includes("&lt;script&gt;c&lt;/script&gt;") && card.includes("#&lt;b&gt;X&lt;/b&gt;"));
  assert.ok(card.includes("War weight 184,000"));
  assert.equal(/<img src=x|<script>c/.test(card), false);
  assert.equal(/Trust|freshness|UNVERIFIED/i.test(card), false, "no technical Dusk details");
  assert.equal(playerCard({ name: "A", tag: "#A", th: 12, chips: "" }).includes("War weight"), false, "no weight, no line");
  assert.equal(weightOf({ weight: 150000, duskWeight: 184000 }), 150000, "the registered weight comes first");
  assert.ok(playerCard({ name: "A", tag: "#A", th: 12, verified: true, chips: "" }).includes("vcheck"), "verified: ✓");
  assert.equal(playerCard({ name: "A", tag: "#A", th: 12, chips: "" }).includes("vcheck"), false, "not verified: no ✓");
});

test("loadMe discards deferred responses after logout and overlapping refreshes", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "lazy-cwl.html"), "utf8");
  const start = html.indexOf("async function loadMe(){");
  const end = html.indexOf("\nfunction setMsg", start);
  assert.ok(start >= 0 && end > start, "loadMe handler is present");
  const source = html.slice(start, end);
  const createLoadMe = context => new vm.Script(`(function(){${source}; return loadMe;})()`).runInNewContext(context);
  const signOutStart = html.indexOf("async function signOut(){");
  const signOutEnd = html.indexOf("\n/* ================= MODAL", signOutStart);
  assert.ok(signOutStart >= 0 && signOutEnd > signOutStart, "signOut handler is present");
  const signOutSource = html.slice(signOutStart, signOutEnd);

  let resolveLogout;
  let meRenders = 0, rotationRenders = 0;
  const logoutContext = {
    ME: { user: { id: "member" }, accounts: [], memberContext: { status: "available" } },
    ME_SESSION_VERSION: 0,
    api: () => new Promise(resolve => { resolveLogout = resolve; }),
    renderMe: () => { meRenders++; }, renderRotations: () => { rotationRenders++; },
    fetch: async () => {}, showView: () => {}, setMsg: () => {}, window: {},
  };
  const logoutLoadMe = createLoadMe(logoutContext);
  const pendingLogout = logoutLoadMe();
  const signOut = new vm.Script(`(function(){${signOutSource}; return signOut;})()`).runInNewContext(logoutContext);
  const pendingSignOut = signOut();
  resolveLogout({ user: { id: "member" }, accounts: [], memberContext: { status: "available" } });
  await Promise.all([pendingSignOut, pendingLogout]);
  assert.equal(logoutContext.ME.user, null);
  assert.equal(logoutContext.ME.accounts.length, 0);
  assert.equal(meRenders, 1, "only signOut renders the cleared session");
  assert.equal(rotationRenders, 0);

  const requests = [];
  meRenders = 0; rotationRenders = 0;
  const refreshContext = {
    ME: { user: { id: "old" }, accounts: [] }, ME_SESSION_VERSION: 0,
    api: () => new Promise(resolve => requests.push(resolve)),
    renderMe: () => { meRenders++; }, renderRotations: () => { rotationRenders++; },
  };
  const refreshLoadMe = createLoadMe(refreshContext);
  const older = refreshLoadMe();
  const newer = refreshLoadMe();
  const newestResponse = { user: { id: "newest" }, accounts: [], memberContext: { status: "available" } };
  requests[1](newestResponse);
  await newer;
  requests[0]({ user: { id: "older" }, accounts: [], memberContext: { status: "available" } });
  await older;
  assert.equal(refreshContext.ME, newestResponse);
  assert.equal(meRenders, 1);
  assert.equal(rotationRenders, 1);
});

test("a failed account refresh doesn't look like a sign-out", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "lazy-cwl.html"), "utf8");
  const start = html.indexOf("async function loadMe(){"), end = html.indexOf("\nfunction setMsg", start);
  const source = html.slice(start, end);
  let renders = 0, saves = 0;
  const context = {
    ME: { user: { id: "member", username: "Member" }, accounts: [{ tag: "#A" }] }, ME_SESSION_VERSION: 0,
    api: async () => { throw new Error("Something went wrong. Please try again."); },
    renderMe: () => { renders++; }, renderRotations: () => {}, saveMe: () => { saves++; },
  };
  const loadMe = new vm.Script(`(function(){${source}; return loadMe;})()`).runInNewContext(context);
  await loadMe();
  assert.equal(context.ME.user.id, "member", "still signed in");
  assert.equal(context.ME.accounts.length, 1, "accounts kept");
  assert.equal(saves, 0, "the remembered list isn't wiped");
  assert.equal(renders, 1);

  context.api = async () => ({ user: null, accounts: [] }); // the server really says signed out
  await loadMe();
  assert.equal(context.ME.user, null);
});
