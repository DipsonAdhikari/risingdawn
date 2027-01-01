// ===== EDIT YOUR BRANDING HERE (both pages read this file) =====
window.BRAND = {
  name: "RISING DAWN",          // shown in the header
  tagline: "Lazy CWL",          // small text under the name on the CWL page
  homeTagline: "FWA Family",    // small text under the name on the home page
  heroKicker: "LAZY CWL",
  heroText: "Join a relaxed CWL clan for bonus medals. Pick a clan that fits your Town Hall while there's still room.",
  discord: "https://discord.gg/risingdawn",
  logo: "/logo.png",            // put a bigger/sharper logo at public/logo.png to improve quality

  // Colors (any CSS color). Accent comes from your logo's orange.
  accent: "#f08a24",            // buttons and highlights
  accent2: "#ffb25e",           // lighter glow / headings
  bg: "#0b0b0c",                // page background
  card: "#1d1d1f",              // card background
  line: "#353438"               // borders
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
    addAccountButton(nav, btn);
    addTopButton();
  });

  // Round "back to top" button on every public page. Shows after scrolling down two screens.
  function addTopButton() {
    if (!document.querySelector(".site-header")) return; // not on the staff panel
    var up = document.createElement("button");
    up.type = "button"; up.className = "to-top"; up.title = "Back to top";
    up.setAttribute("aria-label", "Back to top");
    up.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';
    up.addEventListener("click", function () {
      var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
      var home = document.querySelector(".site-header .brand");
      if (home) home.focus({ preventScroll: true }); // keyboard users continue from the top too
    });
    document.body.appendChild(up);
    function check() { up.classList.toggle("show", window.scrollY > window.innerHeight * 2); }
    window.addEventListener("scroll", check, { passive: true });
    check();
  }

  // "Log in" button in the header of every public page: log in as a member or as staff.
  // Once a member is signed in with Discord it shows their name instead.
  function addAccountButton(nav, menuBtn) {
    var cta = document.querySelector(".site-header .nav-cta");
    if (!cta) return; // the staff panel has its own header

    // Phones have no room for the Discord button as well, so it moves into the menu there.
    if (nav) {
      var d = document.createElement("a");
      d.className = "nav-sm"; d.href = b.discord; d.target = "_blank"; d.rel = "noopener"; d.textContent = "Join our Discord";
      nav.appendChild(d);
    }

    var box = document.createElement("div");
    box.className = "acct";
    box.innerHTML =
      '<button type="button" class="btn acct-btn" aria-expanded="false" aria-controls="acctPanel">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20.5c1.2-3.8 4.3-5.5 8-5.5s6.8 1.7 8 5.5"/></svg>' +
        '<span class="acct-name">Log in</span></button>' +
      '<div class="acct-panel" id="acctPanel" hidden></div>';
    cta.insertBefore(box, cta.querySelector(".menu-btn"));
    var btn = box.querySelector(".acct-btn"), label = box.querySelector(".acct-name"), panel = box.querySelector(".acct-panel");

    function toggle(open) {
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open && nav && menuBtn) { nav.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); }
    }
    btn.addEventListener("click", function () { toggle(panel.hidden); });
    document.addEventListener("click", function (e) { if (!box.contains(e.target)) toggle(false); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !panel.hidden) { toggle(false); btn.focus(); }
    });

    function option(href, title, text) {
      return '<a href="' + href + '"><b>' + title + '</b><span>' + text + '</span></a>';
    }
    function show(user) {
      label.textContent = user ? user.username : "Log in";
      box.classList.toggle("in", !!user);
      btn.title = user ? "Signed in as " + user.username : "";
      panel.innerHTML = user
        ? option("/lazy-cwl#status", "My accounts", "Your linked accounts and CWL status") +
          option("/tracker", "My Village and alerts", "Upgrade timers, war and upgrade alerts") +
          option("/staff", "Staff panel", "Needs staff access") +
          '<button type="button" class="acct-out">Log out</button>'
        : option("/api/auth/discord?next=member", "Log in as member", "Use Discord to see your accounts and sign up for CWL") +
          option("/staff", "Log in as staff", "Manage CWL players and rosters");
      var out = panel.querySelector(".acct-out");
      if (out) out.addEventListener("click", function () {
        out.disabled = true;
        fetch("/api/auth/session", { method: "POST" }).then(function (r) {
          if (!r.ok) throw new Error();
          try { localStorage.removeItem("my-village"); } catch (e) {}
          location.reload();
        }).catch(function () { out.disabled = false; out.textContent = "Couldn't log out, try again"; });
      });
      panel.querySelectorAll("a").forEach(function (a) { a.addEventListener("click", function () { toggle(false); }); });
    }

    // Pages call this after signing someone in or out without a reload.
    window.refreshAccount = function () {
      return fetch("/api/auth/session").then(function (r) { return r.ok ? r.json() : {}; })
        .then(function (d) { show(d.user); }).catch(function () {});
    };
    show(null);
    window.refreshAccount();
  }
})();
