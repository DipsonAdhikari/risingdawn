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
  // bg, card and line are the dark theme's; light mode uses its own from site.css.
  accent: "#f08a24",            // buttons and highlights
  accent2: "#ffb25e",           // lighter glow / headings
  bg: "#0d0a07",                // page background
  card: "#17120d",              // card background
  line: "#2e2418",              // borders
  lightBg: "#f6f0e7"            // page background in light mode (browser bar color)
};

(function () {
  var b = window.BRAND, root = document.documentElement, s = root.style;
  s.setProperty("--accent", b.accent);
  // Each page sets its own <title>.

  // Light or dark. Dark is the default; the choice is remembered in this browser.
  // This runs in <head>, before the page is drawn, so there's no flash of the other theme.
  var THEME_KEY = "rd-theme";
  function savedTheme() { try { return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"; } catch (e) { return "dark"; } }
  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    // The brand's own colors are the dark theme's, so they only apply there.
    ["accent2", "bg", "card", "line"].forEach(function (k) {
      if (theme === "dark") s.setProperty("--" + k, b[k]); else s.removeProperty("--" + k);
    });
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? b.lightBg : b.bg);
  }
  applyTheme(savedTheme());
  var SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
  var MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z"/></svg>';

  // The switch: an icon button in the header (or the staff panel's [data-theme-slot]),
  // and a "Light mode / Dark mode" item in the phone menu.
  function addThemeSwitch(nav) {
    var slot = document.querySelector(".site-header .nav-cta") || document.querySelector("[data-theme-slot]");
    var buttons = [];
    if (slot) {
      var icon = document.createElement("button");
      icon.type = "button"; icon.className = "btn theme-btn" + (slot.hasAttribute("data-theme-slot") ? " sm" : "");
      slot.insertBefore(icon, slot.querySelector(".acct, .menu-btn"));
      buttons.push(icon);
    }
    if (nav) {
      var item = document.createElement("button");
      item.type = "button"; item.className = "nav-sm theme-nav";
      nav.appendChild(item);
      buttons.push(item);
    }
    function draw() {
      var light = root.getAttribute("data-theme") === "light", label = light ? "Dark mode" : "Light mode";
      buttons.forEach(function (btn) {
        if (btn.classList.contains("theme-btn")) { btn.innerHTML = light ? MOON : SUN; btn.title = "Switch to " + label.toLowerCase(); btn.setAttribute("aria-label", btn.title); }
        else btn.textContent = label;
      });
    }
    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
        applyTheme(next);
        try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
        draw();
      });
    });
    draw();
  }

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
    addThemeSwitch(nav);
    applyTheme(root.getAttribute("data-theme")); // the browser-bar color, now that <meta> is surely there
  });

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
          option("/tracker", "Tracker and alerts", "Upgrade timers, war and upgrade alerts") +
          option("/staff", "Staff panel", "Needs staff access") +
          '<button type="button" class="acct-out">Log out</button>'
        : option("/api/auth/discord?next=member", "Log in as member", "Use Discord to see your accounts and sign up for CWL") +
          option("/staff", "Log in as staff", "Manage CWL players and rosters");
      var out = panel.querySelector(".acct-out");
      if (out) out.addEventListener("click", function () {
        out.disabled = true;
        fetch("/api/auth/session", { method: "POST" }).then(function (r) {
          if (!r.ok) throw new Error();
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
