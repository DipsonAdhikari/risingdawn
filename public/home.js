// Shared by the home page, /clans and /fwa. Each part only runs on pages that have its elements.
// Static fallback, used until /api/family answers (or if it fails).
// Keep in sync with api/_lib/family.js.
const FAMILY_FALLBACK = [
  { name: "RISING DAWN", tag: "#2YUYLJCGV", slug: "rising-dawn" },
  { name: "ZERO GRAVITY", tag: "#LQQ99UV8", slug: "zero-gravity" },
  { name: "DARK EMPIRE™!", tag: "#R80L8VYG", slug: "dark-empire" },
  { name: "Steel Empire 2", tag: "#82YLR9Q2", slug: "steel-empire-2" },
  { name: "Rocky Road", tag: "#2RYGLU2UY", slug: "rocky-road" },
  { name: "\" ＡＫＡＴＳＵＫＩ \"", tag: "#2RVV0L0VP", slug: "akatsuki" },
  { name: "StrawHats", tag: "#C0CU2Q82", slug: "strawhats" },
  { name: "Eternal Blaze", tag: "#2QVGPQP0U", slug: "eternal-blaze" },
];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = n => Number(n).toLocaleString("en-US");
const bare = tag => tag.replace("#", "");
const gameLink = tag => "https://link.clashofclans.com/en?action=OpenClanProfile&tag=" + encodeURIComponent(bare(tag));
const pointsLink = tag => "https://points.fwafarm.com/clan?tag=" + encodeURIComponent(bare(tag));

// How each clan plays. Keyed by slug (see api/_lib/family.js).
const TIERS = [
  { id: "comp", icon: "🔥", name: "Competitive", clans: ["rising-dawn", "rocky-road"],
    text: "Our most active clans, for serious players. In a blacklisted war, everyone switches to their real war base and attacks to win." },
  { id: "active", icon: "⚔️", name: "Active", clans: ["zero-gravity", "eternal-blaze", "akatsuki", "strawhats"],
    text: "Active clans with a lighter touch. Blacklisted wars are still played for the win with real war bases, just without the pressure." },
  { id: "chill", icon: "🌙", name: "Chill", clans: ["dark-empire", "steel-empire-2"],
    text: "Laid-back FWA farming. Collect your loot, play at your own pace, no pressure at all." },
];
const FOUNDER = "rising-dawn";

function clanCard(c, tier){
  const v = (x, suffix = "") => x === undefined || x === null ? "—" : esc(x) + suffix;
  const skel = c.live === undefined ? " skeleton" : "";
  const founder = c.slug === FOUNDER;
  return `<article class="clan rv in${founder ? " main" : ""}" id="${esc(c.slug)}">
    ${founder ? '<span class="flag">Founder clan</span>' : ""}
    ${tier ? `<span class="tpill">${tier.icon} ${esc(tier.name)}</span>` : ""}
    <img class="badge-img" src="${esc(c.badge || `/img/badges/${c.slug}.png`)}" alt="" loading="lazy"
      onerror="this.onerror=null;this.src='/img/badges/${esc(c.slug)}.png'">
    <h3>${esc(c.name)}</h3>
    <button class="ctag" type="button" data-copy="${esc(c.tag)}" title="Copy clan tag">${esc(c.tag)} ⧉</button>
    ${c.live === false ? '<p class="offline">Live stats unavailable right now</p>' : `<div class="chips${skel}">
      <div class="chip"><b>${v(c.level)}</b><span>Clan level</span></div>
      <div class="chip"><b>${v(c.capitalHall)}</b><span>Capital Hall</span></div>
      <div class="chip"><b>${c.members === undefined ? "—" : esc(c.members) + "/50"}</b><span>Members</span></div>
      <div class="chip"><b>${c.warWins === undefined ? "—" : fmt(c.warWins)}</b><span>War wins</span></div>
    </div>`}
    <div class="league">${c.warLeague && c.warLeague !== "Unranked" ? "⚔ " + esc(c.warLeague) : ""}</div>
    <div class="acts">
      <a class="btn primary" href="${gameLink(c.tag)}" target="_blank" rel="noopener">Open in game</a>
      <a class="btn" href="${pointsLink(c.tag)}" target="_blank" rel="noopener">FWA points</a>
    </div>
  </article>`;
}

function renderClans(list){
  const bySlug = new Map(list.map(c => [c.slug, c]));
  const used = new Set();
  let html = TIERS.map(t => {
    const clans = t.clans.map(s => bySlug.get(s)).filter(Boolean);
    clans.forEach(c => used.add(c.slug));
    if(!clans.length) return "";
    return `<div class="tier t-${t.id}">
      <div class="tier-head"><span class="ti" aria-hidden="true">${t.icon}</span><div><h3>${esc(t.name)}</h3><p>${esc(t.text)}</p></div></div>
      <div class="clans${clans.length <= 2 ? " cols-2" : ""}">${clans.map(c => clanCard(c, t)).join("")}</div>
    </div>`;
  }).join("");
  // Any clan not placed in a tier yet still shows up.
  const rest = list.filter(c => !used.has(c.slug));
  if(rest.length) html += `<div class="tier"><div class="clans">${rest.map(c => clanCard(c, null)).join("")}</div></div>`;
  $("clanGrid").innerHTML = html;
}

// Home: one small tile per clan (badge, name, how it plays, members). Tap = its full card on /clans.
function renderTiles(list){
  const tierOf = slug => TIERS.find(t => t.clans.includes(slug));
  $("clanTiles").innerHTML = list.map(c => {
    const t = tierOf(c.slug);
    return `<a class="tile${c.slug === FOUNDER ? " main" : ""}${t ? " t-" + t.id : ""}" href="/clans#${esc(c.slug)}">
      <img src="${esc(c.badge || `/img/badges/${c.slug}.png`)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='/img/badges/${esc(c.slug)}.png'">
      <b>${esc(c.name)}</b>
      <span class="tile-meta">${t ? `${t.icon} ${esc(t.name)}` : ""}${c.members !== undefined ? ` · ${esc(c.members)}/50` : ""}</span>
    </a>`;
  }).join("");
}

function showFamily(list){
  if($("clanGrid")) renderClans(list);
  if($("clanTiles")) renderTiles(list);
  const live = list.filter(c => c.live);
  if(live.length && $("sMembers")){
    $("sMembers").textContent = fmt(live.reduce((a, c) => a + (c.members || 0), 0));
    $("sWins").textContent = fmt(live.reduce((a, c) => a + (c.warWins || 0), 0));
  }
  // Opened from a home tile: scroll to that clan once the cards exist.
  if($("clanGrid") && location.hash.length > 1 && !showFamily.scrolled){
    const el = document.getElementById(location.hash.slice(1));
    if(el){ showFamily.scrolled = true; el.scrollIntoView({block:"center"}); }
  }
}

if($("clanGrid") || $("clanTiles")){
  showFamily(FAMILY_FALLBACK);
  fetch("/api/family")
    .then(r => r.ok ? r.json() : Promise.reject())
    .then(d => { if(d && Array.isArray(d.clans)) showFamily(d.clans); })
    .catch(() => showFamily(FAMILY_FALLBACK.map(c => ({...c, live: false}))));
}

/* ================= LIVE CWL ================= */
// The same data as the CWL page: /api/register (season, dates, spots) and /api/clans (live clan cards).
const monthName = id => new Date(id + "-15T12:00").toLocaleString("en-US", {month:"long"});
const shortDate = iso => new Date(iso).toLocaleString([], {weekday:"short", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"});
const kk = n => `${Math.round(n / 1000)}k`;
const ruleText = r => [`${r.size}v${r.size}`, r.minTh === r.maxTh ? `TH${r.minTh}` : r.minTh <= 1 ? `TH${r.maxTh} and below` : `TH${r.minTh}-${r.maxTh}`,
  r.minWeight && r.maxWeight ? `${kk(r.minWeight)}-${kk(r.maxWeight)}` : r.minWeight ? `${kk(r.minWeight)}+` : r.maxWeight ? `up to ${kk(r.maxWeight)}` : ""].filter(Boolean).join(" · ");
// "2d 4h 10m", or with seconds in the last day. Elements with data-until tick every second.
function countdown(iso){
  let s = Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s %= 86400; const h = Math.floor(s / 3600); s %= 3600; const m = Math.floor(s / 60); s %= 60;
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}
const until = iso => `<span class="cd" data-until="${esc(iso)}">${countdown(iso)}</span>`;
let CWL = null, reloadAt = 0;
setInterval(() => {
  document.querySelectorAll("[data-until]").forEach(el => { el.textContent = countdown(el.dataset.until); });
  // A deadline just passed: ask again (once) so the page moves to the next step.
  const next = CWL && [CWL.closeAt, CWL.joinBy, CWL.spinAt].map(Date.parse).find(t => t > reloadAt && t <= Date.now());
  if(next){ reloadAt = next; setTimeout(loadCwl, 3000); }
  // Clan Games just started or ended: show the new state.
  const games = Date.now() >= gamesWindow().start;
  if(games !== lastGames){ if(lastGames !== null) renderWhatsOn(); lastGames = games; }
}, 1000);
let lastGames = null;

function cwlLine(s){
  const m = monthName(s.id), left = (s.clans || []).reduce((a, c) => a + Math.max(0, c.max - c.taken), 0), spinSoon = Date.parse(s.spinAt) > Date.now();
  if(s.state === "open") return {cls:"open", title:`${m} CWL sign-ups are open`, sub:`${left} spot${left === 1 ? "" : "s"} left`, html:`<b>${m} CWL sign-ups are open</b> · closes in ${until(s.closeAt)}`, go:"Sign up"};
  if(s.state === "full") return {title:`${m} CWL is full`, sub:"Every clan is full. Signed up? Join your CWL clan in time.", html:`<b>${m} CWL is full</b>${spinSoon ? ` · spin in ${until(s.spinAt)}` : ""}`, go:"Your accounts"};
  if(s.state === "closed") return {title:`${m} CWL sign-ups are closed`, sub:"Signed up? Join your CWL clan before the spin.", html:`<b>${m} CWL sign-ups are closed</b>${spinSoon ? ` · spin in ${until(s.spinAt)}` : ""}`, go:"Your accounts"};
  if(s.state === "spun") return {title:`${m} CWL is on!`, sub:"All clans have spun. The rotations are on the CWL page.", html:`<b>${m} CWL is on!</b> · see the rotations`, go:"Rotations"};
  return null;
}

function ccCard(c){
  const slots = c.slots || 1, pct = n => Math.min(100, Math.round(n / slots * 100)), live = c.membersInClan !== undefined;
  return `<article class="cc${c.inCwl ? " on" : ""}${live ? "" : " skeleton"}">
    <div class="cc-top">
      ${c.badge ? `<img src="${esc(c.badge)}" alt="" loading="lazy">` : "<span></span>"}
      <div class="cc-id">
        <h3><a href="${gameLink(c.tag)}" target="_blank" rel="noopener">${esc(c.name)}</a></h3>
        <div class="cc-meta"><span class="cc-tag">${esc(c.tag)}</span></div>
        ${c.league || c.rules ? `<div class="cc-meta">${[c.league && `<span class="cc-league">${esc(c.league)}</span>`, c.rules && esc(ruleText(c.rules))].filter(Boolean).join(" · ")}</div>` : ""}
      </div>
      <span class="cc-badge${c.inCwl ? " on" : ""}">${c.inCwl ? "In CWL" : "Not in CWL"}</span>
    </div>
    <div class="cc-kpis">
      <div><span>In clan</span><b>${live ? esc(c.membersInClan) : "—"}<small>/50</small></b></div>
      <div><span>CWL lineup</span><b>${c.lineupSize == null ? "—" : esc(c.lineupSize)}</b></div>
      <div><span>Avg weight</span><b>${c.avgWeight ? fmt(c.avgWeight) : "—"}</b></div>
      <div><span>Not registered</span><b>${live ? esc(c.unregistered) : "—"}</b></div>
    </div>
    <div class="cc-lbl"><span>Placed <b>${esc(c.assigned || 0)}</b> / ${esc(c.slots || 0)}</span><span>Joined <b style="color:var(--green)">${esc(c.joined || 0)}</b></span></div>
    <div class="cc-track"><i class="a" style="width:${pct(c.assigned || 0)}%"></i><i class="j" style="width:${pct(c.joined || 0)}%"></i></div>
  </article>`;
}

/* ---------- What's on: Clan Games (and its giveaway) and CWL, live or coming up ---------- */
// Clan Games: 22nd to 28th of every month, 08:00 UTC (same as api/_lib/events.js).
function gamesWindow(now = Date.now()){
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), next = now >= Date.UTC(y, m, 28, 8) ? 1 : 0;
  return {start:Date.UTC(y, m + next, 22, 8), end:Date.UTC(y, m + next, 28, 8)};
}
const dayMonth = ms => new Date(ms).toLocaleDateString([], {day:"numeric", month:"short"});
function onCard({live, icon, tag, title, text, cd, href, go, external}){
  return `<article class="on-card${live ? " live" : ""}">
    <img src="${icon}" alt="" loading="lazy">
    <div class="on-body">
      <span class="on-tag">${live ? '<span class="dot"></span>' : ""}${esc(tag)}</span>
      <b class="on-title">${esc(title)}</b>
      <p>${text}</p>
      <div class="on-foot">${cd || ""}<a class="go" href="${href}"${external ? ' data-discord target="_blank" rel="noopener"' : ""}>${esc(go)} →</a></div>
    </div>
  </article>`;
}
function renderWhatsOn(){
  if(!$("whatsOn") && !$("onCwl") && !$("onGames")) return;
  const onClans = !!$("onCwl");
  const now = Date.now(), g = gamesWindow(now), running = now >= g.start;
  const games = running
    ? onCard({live:true, icon:"/img/icons/gold-pass.png", tag:"Live now", title:"Clan Games & giveaway",
        text:"Score <b>4,000 points</b> in one of our clans for a chance to win a <b>Gold Pass</b>. Join our Discord to enter.",
        cd:`<span class="on-cd">Ends in ${until(new Date(g.end).toISOString())}</span>`, href:"#", go:"Enter on Discord", external:true})
    : onCard({icon:"/img/icons/gold-pass.png", tag:"Coming up", title:`Clan Games · ${dayMonth(g.start)}–${dayMonth(g.end)}`,
        text:"Every month: 4,000 points in one of our clans gives you a chance to win a <b>Gold Pass</b>.",
        cd:`<span class="on-cd">Starts in ${until(new Date(g.start).toISOString())}</span>`, href:"/clans#enter", go:"How to enter"});
  let cwlCard;
  const s = CWL;
  if(s && s.state === "open") cwlCard = onCard({live:true, icon:"/img/icons/trophy.png", tag:"Sign-ups open", title:`${monthName(s.id)} Lazy CWL`,
    text:`${s.clans.reduce((a, c) => a + Math.max(0, c.max - c.taken), 0)} spots left. Sign in with Discord and pick your clan.`,
    cd:`<span class="on-cd">Closes in ${until(s.closeAt)}</span>`, href:"/lazy-cwl#register", go:"Sign up"});
  else if(s && (s.state === "closed" || s.state === "full")) cwlCard = onCard({icon:"/img/icons/trophy.png", tag:s.state === "full" ? "Full" : "Sign-ups closed", title:`${monthName(s.id)} Lazy CWL`,
    text:"Signed up? Join your CWL clan before the spin.", cd:Date.parse(s.spinAt) > now ? `<span class="on-cd">Spin in ${until(s.spinAt)}</span>` : "", href:"/lazy-cwl#status", go:"Your accounts"});
  else if(s && s.state === "spun") cwlCard = onCard({live:true, icon:"/img/icons/trophy.png", tag:"Live now", title:`${monthName(s.id)} Lazy CWL is on`,
    text:"All clans have spun. Check the rotations for your days off.", href:"/lazy-cwl#rotations", go:"Rotations"});
  else {
    const d = new Date(now), first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 8);
    cwlCard = onCard({icon:"/img/icons/trophy.png", tag:"Coming up", title:`Lazy CWL · ${new Date(first).toLocaleDateString([], {month:"long"})}`,
      text:"CWL starts on the 1st of every month. Sign-ups open about a week before.", cd:`<span class="on-cd">Starts in ${until(new Date(first).toISOString())}</span>`,
      href:onClans ? "/lazy-cwl" : "/clans#lazy-cwl", go:onClans ? "Lazy CWL page" : "How it works"});
  }
  if($("whatsOn")) $("whatsOn").innerHTML = games + cwlCard;
  if($("onCwl")) $("onCwl").innerHTML = cwlCard;
  if($("onGames")) $("onGames").innerHTML = games;
  window.BRAND && document.querySelectorAll(".on-card [data-discord]").forEach(a => { a.href = window.BRAND.discord; });
}

async function loadCwl(){
  let s;
  try{ s = await (await fetch("/api/register", {cache:"no-store"})).json(); }catch{ renderWhatsOn(); return; }
  CWL = s && s.state && s.state !== "none" ? s : null;
  renderWhatsOn();
  const line = CWL && cwlLine(CWL);
  if(!$("cwl")) return;
  $("cwl").hidden = !line;
  if(!line) return;
  const href = CWL.state === "open" ? "/lazy-cwl#register" : CWL.state === "spun" ? "/lazy-cwl#rotations" : "/lazy-cwl#status";
  const dates = CWL.state === "spun" ? [] : [["Sign-ups close", CWL.closeAt], ["Join clan by", CWL.joinBy], ["CWL spin", CWL.spinAt]];
  $("cwlState").className = "cwl-state" + (line.cls ? " " + line.cls : "");
  $("cwlState").innerHTML = `<div><h3>${esc(line.title)}</h3><p>${esc(line.sub)}</p></div>
    ${dates.length ? `<dl class="cwl-dates">${dates.map(([n, d]) => { const past = Date.parse(d) <= Date.now(); return `<div class="${past ? "past" : ""}"><dt>${n}</dt><dd>${past ? "Done" : until(d)}<small>${esc(shortDate(d))}</small></dd></div>`; }).join("")}</dl>` : ""}
    <a class="btn primary" href="${href}">${esc(line.go)}</a>`;
  // Clan cards: the season's clans right away, then the live numbers.
  if(!$("cwlClans").children.length) $("cwlClans").innerHTML = (CWL.clans || []).map(c => ccCard({name:c.name, tag:c.tag, slots:c.max, assigned:c.taken,
    rules:{size:c.size, minTh:c.minTh, maxTh:c.maxTh, minWeight:c.minWeight, maxWeight:c.maxWeight}})).join("");
  fetch("/api/clans").then(r => r.ok ? r.json() : Promise.reject()).then(d => { if(d && Array.isArray(d.clans)) $("cwlClans").innerHTML = d.clans.map(ccCard).join(""); }).catch(() => {});
}
if($("whatsOn") || $("cwl") || $("onCwl")){ renderWhatsOn(); loadCwl(); }

// Copy clan tag
let toastTimer;
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-copy]");
  if(!b) return;
  try{ await navigator.clipboard.writeText(b.dataset.copy); toast("Copied " + b.dataset.copy); }
  catch{ toast(b.dataset.copy); }
});
function toast(msg){
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
}

// Reveal on scroll
const io = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
  entries.forEach(en => { if(en.isIntersecting){ en.target.classList.add("in"); io.unobserve(en.target); } });
}, {rootMargin: "0px 0px -8% 0px"}) : null;
document.querySelectorAll(".rv").forEach(el => io ? io.observe(el) : el.classList.add("in"));

// Highlight the nav link for the section in view
const links = [...document.querySelectorAll('.site-nav a[href^="#"]')];
if("IntersectionObserver" in window){
  const spy = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if(en.isIntersecting) links.forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + en.target.id));
    });
  }, {rootMargin: "-45% 0px -50% 0px"});
  links.forEach(a => { const s = document.querySelector(a.getAttribute("href")); if(s) spy.observe(s); });
}
