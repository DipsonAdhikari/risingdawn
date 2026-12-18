const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("Dusk supplied account, profile, role, trust, and freshness text is HTML escaped", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "lazy-cwl.html"), "utf8");
  const start = html.indexOf("function duskContextHtml(){");
  const end = html.indexOf("\nasync function loadMoreDusk", start);
  assert.ok(start >= 0 && end > start, "Dusk renderer is present");
  const renderer = html.slice(start, end);
  for (const expression of [
    "esc(r.name)", "esc(a.verifiedAt)", "esc(clan.name)", "esc(p.name || a.tag)",
    "esc(a.tag)", "esc(a.trustTier || \"unknown\")", "esc(a.verificationStatus || \"unknown\")",
    "esc(a.linkedAt)", "esc(freshnessText(p.townHallFreshness))", "esc(freshnessText(clan.freshness))",
    "esc(freshnessText(p.weightFreshness))", "esc(member.checkedAt)",
  ]) assert.ok(renderer.includes(expression), `expected escaped interpolation: ${expression}`);
  assert.match(html, /const esc = s => String\(s \?\? ""\)\.replace\(\/\[&<>"'\]\/g/);

  const context = {
    ME: { memberContext: { discord: { status: "member", roles: [{ name: "<svg onload=alert(1)>" }] }, links: {
      status: "available", profilesStatus: "available", nextCursor: null,
      accounts: [{ tag: "#<img src=x onerror=alert(1)>", trustTier: "<b>trusted</b>", verificationStatus: "<script>alert(1)</script>",
        ownershipVerified: false, profile: { name: "<img src=x onerror=alert(1)>", townHall: "<svg onload=alert(2)>",
          clan: { name: "<svg onload=alert(1)>", status: "known", freshness: { status: "<i>stale</i>" } },
          townHallFreshness: { status: "<b>fresh</b>" }, weightFreshness: { status: "<script>x</script>" } } }],
    } } },
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    fmt: Number,
    freshnessText: v => v?.status || "unknown",
  };
  const render = new vm.Script(`(function(){${renderer}; return duskContextHtml;})()`).runInNewContext(context);
  const rendered = render();
  assert.ok(rendered.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(rendered.includes("&lt;svg onload=alert(1)&gt;"));
  assert.ok(rendered.includes("TH&lt;svg onload=alert(2)&gt;"));
  assert.ok(rendered.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.equal(rendered.includes("<img src=x"), false);
  assert.equal(rendered.includes("<svg onload"), false);
  assert.equal(rendered.includes("TH<svg onload"), false);
  assert.equal(rendered.includes("<script>alert"), false);
});

test("a late Dusk page cannot mutate a signed-out or replacement session", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "lazy-cwl.html"), "utf8");
  const start = html.indexOf("async function loadMoreDusk(button){");
  const end = html.indexOf("\nfunction accountChips", start);
  assert.ok(start >= 0 && end > start, "pagination handler is present");
  const handler = html.slice(start, end);

  const pagedSession = { user: { id: "same-user" }, accounts: [], memberContext: {
    discord: { roles: [{ name: "Member" }] },
    links: { accounts: [{ tag: "#FIRST" }], nextCursor: "next.page", profilesStatus: "available" },
  } };
  let pagedRenders = 0;
  const pagedContext = {
    ME: pagedSession, ME_SESSION_VERSION: 9,
    api: async () => ({ memberContext: { status: "available", discord: { roles: [{ name: "Elder" }] },
      links: { status: "available", profilesStatus: "available", accounts: [{ tag: "#SECOND" }], nextCursor: null } } }),
    renderMe: () => { pagedRenders++; }, encodeURIComponent,
  };
  const loadPaged = new vm.Script(`(function(){${handler}; return loadMoreDusk;})()`).runInNewContext(pagedContext);
  await loadPaged({ disabled: false, textContent: "Load more" });
  assert.deepEqual(pagedSession.memberContext.links.accounts.map(a => a.tag), ["#FIRST", "#SECOND"]);
  assert.equal(pagedSession.memberContext.discord.roles[0].name, "Elder");
  assert.equal(pagedRenders, 1);

  for (const replacement of [
    { user: null, accounts: [] },
    { user: { id: "replacement-user" }, accounts: [], memberContext: { links: { accounts: [] } } },
  ]) {
    let resolvePage;
    let renders = 0;
    const original = {
      user: { id: "first-user" }, accounts: [],
      memberContext: { discord: { roles: [{ name: "Member" }] }, links: { accounts: [], nextCursor: "next.page" } },
    };
    const context = {
      ME: original,
      ME_SESSION_VERSION: 4,
      api: () => new Promise(resolve => { resolvePage = resolve; }),
      renderMe: () => { renders++; },
      encodeURIComponent,
    };
    const loadMore = new vm.Script(`(function(){${handler}; return loadMoreDusk;})()`).runInNewContext(context);
    const pending = loadMore({ disabled: false, textContent: "Load more" });
    context.ME_SESSION_VERSION++;
    context.ME = replacement;
    resolvePage({ memberContext: { status: "available", discord: { roles: [{ name: "Elder" }] }, links: { status: "available", profilesStatus: "available", accounts: [{ tag: "#SYNTH" }], nextCursor: null } } });
    await pending;
    assert.deepEqual(original.memberContext.links.accounts, []);
    assert.equal(original.memberContext.discord.roles[0].name, "Member");
    assert.equal(renders, 0);
    assert.equal(context.ME, replacement);
  }
});
