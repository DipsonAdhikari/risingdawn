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
        ownershipVerified: false, profile: { name: "<img src=x onerror=alert(1)>", townHall: 17,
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
  assert.ok(rendered.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.equal(rendered.includes("<img src=x"), false);
  assert.equal(rendered.includes("<svg onload"), false);
  assert.equal(rendered.includes("<script>alert"), false);
});
