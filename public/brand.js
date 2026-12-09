// ===== EDIT YOUR BRANDING HERE (both pages read this file) =====
window.BRAND = {
  name: "RISING DAWN",          // shown in the header
  tagline: "Lazy CWL",          // small text under the name on the CWL page
  homeTagline: "FWA Family",    // small text under the name on the home page
  heroKicker: "LAZY CWL",
  heroText: "Join a relaxed CWL clan for bonus medals. Register first so leaders can place you.",
  discord: "https://discord.gg/risingdawn",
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
  // Each page sets its own <title>.

  // Shared page wiring: Discord links, logos and the mobile menu.
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-discord]").forEach(function (a) { a.href = b.discord; });
    document.querySelectorAll("[data-logo]").forEach(function (img) { img.src = b.logo; });
    var btn = document.querySelector(".menu-btn"), nav = document.querySelector(".site-nav");
    if (btn && nav) {
      btn.addEventListener("click", function () {
        var open = nav.classList.toggle("open");
        btn.setAttribute("aria-expanded", open ? "true" : "false");
      });
      nav.addEventListener("click", function (e) {
        if (e.target.closest("a")) { nav.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); }
      });
    }
  });
})();
