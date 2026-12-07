// ===== EDIT YOUR BRANDING HERE (both pages read this file) =====
window.BRAND = {
  name: "RISING DAWN",          // shown in the header
  tagline: "Lazy CWL",          // small text under the name
  pageTitle: "Rising Dawn · Lazy CWL",
  heroKicker: "LAZY CWL",
  heroText: "Join a relaxed CWL clan for bonus medals. Register first so leaders can place you.",
  discord: "https://discord.gg/risingdwan",
  logo: "/logo.png",            // put a bigger/sharper logo at public/logo.png to improve quality

  // Colors (any CSS color). Accent comes from your logo's orange.
  accent: "#f08a24",            // buttons and highlights
  accent2: "#ffb25e",           // lighter glow / headings
  bg: "#0d0a07",                // page background
  card: "#17120d",              // card background
  line: "#2e2418"               // borders
};

(function () {
  var b = window.BRAND, s = document.documentElement.style;
  s.setProperty("--accent", b.accent);
  s.setProperty("--accent2", b.accent2);
  s.setProperty("--bg", b.bg);
  s.setProperty("--card", b.card);
  s.setProperty("--line", b.line);
  document.title = b.pageTitle;
})();
