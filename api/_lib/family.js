// The Rising Dawn FWA family clans. Staff change the list in the staff panel (FWA clans tab), which
// saves it in the site_settings table. This list is used until they do, or if the database is down.
// Keep in sync with FAMILY_FALLBACK in public/home.js (used if the API is down).
// `slug` is the clan's address on /clans, and matches public/img/badges/<slug>.png for these clans.
// `tier`: comp, active or chill (see TIERS in public/home.js), or "" for none.
const { readSetting } = require("./settings");

const DEFAULT_FAMILY = [
  { name: "RISING DAWN", tag: "#2YUYLJCGV", slug: "rising-dawn", tier: "comp" },
  { name: "ZERO GRAVITY", tag: "#LQQ99UV8", slug: "zero-gravity", tier: "active" },
  { name: "DARK EMPIRE™!", tag: "#R80L8VYG", slug: "dark-empire", tier: "chill" },
  { name: "Steel Empire 2", tag: "#82YLR9Q2", slug: "steel-empire-2", tier: "chill" },
  { name: "Rocky Road", tag: "#2RYGLU2UY", slug: "rocky-road", tier: "comp" },
  { name: "\" ＡＫＡＴＳＵＫＩ \"", tag: "#2RVV0L0VP", slug: "akatsuki", tier: "active" },
  { name: "StrawHats", tag: "#C0CU2Q82", slug: "strawhats", tier: "active" },
  { name: "Eternal Blaze", tag: "#2QVGPQP0U", slug: "eternal-blaze", tier: "active" },
];
const FAMILY_TIERS = ["comp", "active", "chill", ""];

async function familyClans() {
  const saved = await readSetting("family");
  return Array.isArray(saved) && saved.length ? saved : DEFAULT_FAMILY;
}
const familyTags = async () => new Set((await familyClans()).map((c) => c.tag));

module.exports = { DEFAULT_FAMILY, FAMILY_TIERS, familyClans, familyTags };
