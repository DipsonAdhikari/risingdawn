// Shared by the home page, /clans and /fwa. Each part only runs on pages that have its elements.
// Static fallback, used until /api/family answers (or if it fails).
// Keep in sync with api/_lib/family.js.
const FAMILY_FALLBACK = [
  { name: "RISING DAWN", tag: "#2YUYLJCGV", slug: "rising-dawn", tier: "comp" },
  { name: "ZERO GRAVITY", tag: "#LQQ99UV8", slug: "zero-gravity", tier: "active" },
  { name: "DARK EMPIRE™!", tag: "#R80L8VYG", slug: "dark-empire", tier: "chill" },
  { name: "Steel Empire 2", tag: "#82YLR9Q2", slug: "steel-empire-2", tier: "chill" },
  { name: "Rocky Road", tag: "#2RYGLU2UY", slug: "rocky-road", tier: "comp" },
  { name: "\" ＡＫＡＴＳＵＫＩ \"", tag: "#2RVV0L0VP", slug: "akatsuki", tier: "active" },
  { name: "StrawHats", tag: "#C0CU2Q82", slug: "strawhats", tier: "active" },
  { name: "Eternal Blaze", tag: "#2QVGPQP0U", slug: "eternal-blaze", tier: "active" },
];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = n => Number(n).toLocaleString("en-US");
const bare = tag => tag.replace("#", "");
const gameLink = tag => "https://link.clashofclans.com/en?action=OpenClanProfile&tag=" + encodeURIComponent(bare(tag));
const pointsLink = tag => "https://points.fwafarm.com/clan?tag=" + encodeURIComponent(bare(tag));

// How each clan plays (its `tier`). Staff choose it in the staff panel, FWA clans tab.
const TIERS = [
  { id: "comp", icon: "🔥", name: "Competitive",
    text: "Our most active clans, for serious players. In a blacklisted war, everyone switches to their real war base and attacks to win." },
  { id: "active", icon: "⚔️", name: "Active",
    text: "Active clans with a lighter touch. Blacklisted wars are still played for the win with real war bases, just without the pressure." },
  { id: "chill", icon: "🌙", name: "Chill",
    text: "Laid-back FWA farming. Collect your loot, play at your own pace, no pressure at all." },
];
// A CWL clan that isn't ranked yet shows the league staff expect, until the game shows the real one.
const leagueText = c => c.label ? c.label : c.expected && (!c.league || c.league === "Unranked") ? `${c.expected} (expected)` : c.league;
const FOUNDER = "rising-dawn";

// The name opens the clan in the game.
const clanName = c => `<h3><a href="${gameLink(c.tag)}" target="_blank" rel="noopener" title="Open in Clash of Clans">${esc(c.name)}</a></h3>`;
function clanCard(c){
  const v = (x, suffix = "") => x === undefined || x === null ? "—" : esc(x) + suffix;
  const skel = c.live === undefined ? " skeleton" : "";
  const founder = c.slug === FOUNDER;
  return `<article class="clan rv in${founder ? " main" : ""}" id="${esc(c.slug)}">
    ${founder ? '<span class="flag">Founder</span>' : ""}
    <a class="badge-link" href="${gameLink(c.tag)}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><img class="badge-img" src="${esc(c.badge || `/img/badges/${c.slug}.png`)}" alt="" loading="lazy"
      onerror="this.onerror=()=>{this.onerror=null;this.src='/logo.png'};this.src='/img/badges/${esc(c.slug)}.png'"></a>
    ${clanName(c)}
    <button class="ctag" type="button" data-copy="${esc(c.tag)}" title="Copy clan tag">${esc(c.tag)} ⧉</button>
    ${c.live === false ? '<p class="offline">Live stats unavailable right now</p>' : `<div class="chips${skel}">
      <div class="chip"><b>${v(c.level)}</b><span>Clan level</span></div>
      <div class="chip"><b>${v(c.capitalHall)}</b><span>Capital Hall</span></div>
      <div class="chip"><b>${c.members === undefined ? "—" : esc(c.members) + "/50"}</b><span>Members</span></div>
      <div class="chip"><b>${c.warWins === undefined ? "—" : fmt(c.warWins)}</b><span>War wins</span></div>
    </div>`}
    <div class="league">${c.warLeague && c.warLeague !== "Unranked" ? "⚔ " + esc(c.warLeague) : ""}</div>
    <div class="acts">
      <a class="btn" href="${pointsLink(c.tag)}" target="_blank" rel="noopener" title="See the details on the FWA points site">${Number.isFinite(c.points) ? `FWA points: <b class="pts">${esc(c.points)}</b>` : "FWA points"}</a>
    </div>
  </article>`;
}

function renderClans(list){
  const used = new Set();
  let html = TIERS.map(t => {
    const clans = list.filter(c => c.tier === t.id);
    clans.forEach(c => used.add(c.slug));
    if(!clans.length) return "";
    return `<div class="tier t-${t.id}">
      <div class="tier-head"><h2><span aria-hidden="true">${t.icon}</span> ${esc(t.name)}</h2><p>${esc(t.text)}</p></div>
      <div class="clans">${clans.map(c => clanCard(c)).join("")}</div>
    </div>`;
  }).join("");
  // Any clan not placed in a tier yet still shows up.
  const rest = list.filter(c => !used.has(c.slug));
  if(rest.length) html += `<div class="tier"><div class="clans">${rest.map(c => clanCard(c)).join("")}</div></div>`;
  $("clanGrid").innerHTML = html;
}

// CWL clans on /clans, in the same kind of card. Staff choose lazy or non-lazy in the staff panel, Season tab.
const CWL_KINDS = [
  { lazy: false, icon: "🏆", name: "Non-lazy CWL", text: "Played to win. Everyone attacks for the most stars, and every win means one more bonus to give out." },
  { lazy: true, icon: "🌙", name: "Lazy CWL", text: "Relaxed CWL. Use your attacks, collect your league medals, no pressure." },
];
function cwlClanCard(c){
  const r = c.rules, chip = (v, name) => `<div class="chip"><b>${esc(v)}</b><span>${name}</span></div>`;
  const weight = r.minWeight && r.maxWeight ? `${kk(r.minWeight)}-${kk(r.maxWeight)}` : r.minWeight ? `${kk(r.minWeight)}+` : r.maxWeight ? `up to ${kk(r.maxWeight)}` : "Any";
  return `<article class="clan">
    <a class="badge-link" href="${gameLink(c.tag)}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><img class="badge-img" src="${esc(c.badge || "/img/icons/shield.png")}" alt="" loading="lazy"></a>
    ${clanName(c)}
    <button class="ctag" type="button" data-copy="${esc(c.tag)}" title="Copy clan tag">${esc(c.tag)} ⧉</button>
    <div class="chips">${chip(`${r.size}v${r.size}`, "War size")}${chip(r.minTh === r.maxTh ? `TH${r.minTh}` : r.minTh <= 1 ? `≤ TH${r.maxTh}` : `TH${r.minTh}-${r.maxTh}`, "Town Hall")}${chip(weight, "War weight")}${chip(`${c.assigned}/${c.slots}`, "Players")}</div>
    <div class="league">${c.expected || (c.league && c.league !== "Unranked") ? "⚔ " + esc(leagueText(c)) : ""}</div>
    <div class="acts"><a class="btn" href="/lazy-cwl#${c.inCwl ? "war" : "clan"}-${esc(bare(c.tag))}">${c.inCwl ? "War results" : "See members"}</a></div>
  </article>`;
}
function renderCwlClans(list){
  $("cwlGrid").innerHTML = CWL_KINDS.map(k => {
    const clans = list.filter(c => (c.rules.lazy !== false) === k.lazy);
    return clans.length ? `<div class="tier"><div class="tier-head"><h2><span aria-hidden="true">${k.icon}</span> ${k.name}</h2><p>${k.text}</p></div>
      <div class="clans">${clans.map(cwlClanCard).join("")}</div></div>` : "";
  }).join("");
  // The cards push the steps down, so go back to them if the link was for the steps.
  if(location.hash === "#cwl-how" && scrollY > 0) $("cwl-how").scrollIntoView();
}

// Home: one small tile per clan (badge, name, how it plays, members). Tap = its full card on /clans.
function renderTiles(list){
  const known = list.some(c => Number.isFinite(c.points)); // no points at all: no line for them
  $("clanTiles").innerHTML = list.map(c => {
    const t = TIERS.find(t => t.id === c.tier);
    return `<a class="tile${c.slug === FOUNDER ? " main" : ""}${t ? " t-" + t.id : ""}" href="/clans#${esc(c.slug)}">
      <img src="${esc(c.badge || `/img/badges/${c.slug}.png`)}" alt="" loading="lazy" onerror="this.onerror=()=>{this.onerror=null;this.src='/logo.png'};this.src='/img/badges/${esc(c.slug)}.png'">
      <b>${esc(c.name)}</b>
      <span class="tile-meta">${t ? `${t.icon} ${esc(t.name)}` : ""}${c.members !== undefined ? ` · ${esc(c.members)}/50` : ""}</span>
      ${known ? `<span class="tile-pts">${Number.isFinite(c.points) ? `<b>${esc(c.points)}</b> FWA points` : "&nbsp;"}</span>` : ""}
    </a>`;
  }).join("");
}

function showFamily(list){
  if($("clanGrid")) renderClans(list);
  if($("clanTiles")) renderTiles(list);
  const words = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve"];
  document.querySelectorAll("[data-clan-count]").forEach(el => { el.textContent = words[list.length] || list.length; });
  if($("sClans")) $("sClans").textContent = list.length;
  // Opened from a home tile: scroll to that clan once the cards exist.
  if($("clanGrid") && location.hash.length > 1 && !showFamily.scrolled){
    const el = document.getElementById(location.hash.slice(1));
    if(el){ showFamily.scrolled = true; el.scrollIntoView({block:"center"}); }
  }
}

let EVENTS = []; // special events with their dates, from /api/family
let WARS = {phase:"none", day:0}; // how far CWL is, from /api/cwl
if($("clanGrid") || $("clanTiles") || $("onGives")){
  showFamily(FAMILY_FALLBACK);
  fetch("/api/family")
    .then(r => r.ok ? r.json() : Promise.reject())
    .then(d => { if(!d || !Array.isArray(d.clans)) return;
      showFamily(d.clans);
      EVENTS = d.events || []; renderWhatsOn();
      if($("sDiscord") && d.discord){ $("sDiscord").textContent = fmt(d.discord.members); $("sOnline").textContent = fmt(d.discord.online); }
    })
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
// CWL has started once the spin time has passed and clans have matched, or staff confirmed the spin.
const cwlRunning = () => !!CWL && (CWL.state === "spun" || (WARS.day > 0 && Date.parse(CWL.spinAt) <= Date.now()));
const cwlOver = () => WARS.phase === "ended" && WARS.day >= (WARS.rounds || 7);
const cwlDay = () => WARS.phase === "war" ? `Day ${WARS.day} of ${WARS.rounds || 7}` : WARS.phase === "preparation" ? `Day ${WARS.day} starts soon` : WARS.phase === "ended" ? (cwlOver() ? "All wars finished" : `Day ${WARS.day} finished`) : "";
const cwlText = () => WARS.phase === "war" ? "Our clans are fighting right now. See every attack, day by day." : WARS.phase === "none" ? "All clans have spun. Check the rotations for your days off." : WARS.phase === "ended" ? "See how every clan and player did." : "The clans are matched and preparing. See who they face.";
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
  if(cwlRunning() && cwlOver()) return {title:`${m} Lazy CWL is finished`, sub:"", html:"", next:true, go:"See all results"};
  if(cwlRunning()) return {cls:"open", title:`${m} Lazy CWL is running`, sub:[cwlDay(), cwlText()].filter(Boolean).join(" · "), go:WARS.day ? "See attacks" : "Rotations"};
  if(s.state === "open") return {cls:"open", title:`${m} CWL sign-ups are open`, sub:`${left} spot${left === 1 ? "" : "s"} left`, html:`<b>${m} CWL sign-ups are open</b> · closes in ${until(s.closeAt)}`, go:"Sign up"};
  if(s.state === "full") return {title:`${m} CWL is full`, sub:"Every clan is full. Signed up? Join your CWL clan in time.", html:`<b>${m} CWL is full</b>${spinSoon ? ` · spin in ${until(s.spinAt)}` : ""}`, go:"Your accounts"};
  if(s.state === "closed") return {title:`${m} CWL sign-ups are closed`, sub:"Signed up? Join your CWL clan before the spin.", html:`<b>${m} CWL sign-ups are closed</b>${spinSoon ? ` · spin in ${until(s.spinAt)}` : ""}`, go:"Your accounts"};
  return null;
}

// Before the wars: who is placed and who joined. Once they start: the current war's score.
// The whole card opens that clan on the CWL page (its war results, or its members before the wars).
function ccCard(c){
  const open = c.membersInClan === undefined || (CWL && CWL.state === "open"), [n, of] = open ? [c.assigned || 0, c.slots] : [c.joined || 0, c.assigned], live = c.membersInClan !== undefined;
  const w = cwlRunning() && (WARS.clans || []).find(x => x.tag === c.tag), d = w && w.now, prep = d && d.state === "preparation";
  const lead = d && !prep ? Math.sign(d.us.stars - d.them.stars || d.us.pct - d.them.pct) : 0;
  const mark = !d ? "" : prep ? "next" : lead > 0 ? "up" : lead < 0 ? "down" : "tie";
  const label = !d ? (c.inCwl ? "In CWL" : "") : prep ? "Next war" : d.state === "warEnded" ? {up:"Won", down:"Lost", tie:"Draw"}[mark] : {up:"Winning", down:"Losing", tie:"Tied"}[mark];
  const share = d && d.us.stars + d.them.stars ? Math.round(d.us.stars / (d.us.stars + d.them.stars) * 100) : 50;
  const over = d && cwlOver(), fought = over ? w.wins + w.losses + (w.draws || 0) : 0;
  return `<article class="cc${live ? "" : " skeleton"}" data-league="${esc(String(c.league ? leagueText(c) : "").split(" ")[0].toLowerCase())}">
    ${label && !over ? `<span class="cc-badge${d ? " " + mark : " on"}">${label}</span>` : ""}
    ${c.badge ? `<img src="${esc(c.badge)}" alt="" loading="lazy">` : '<img src="/img/icons/shield.png" alt="" loading="lazy">'}
    <h3><a href="/lazy-cwl#${d ? "war" : "clan"}-${esc(bare(c.tag))}">${esc(c.name)}</a></h3>
    ${c.league ? `<span class="cc-league">${esc(leagueText(c))}</span>` : ""}
    ${c.rules ? `<span class="cc-rules">${esc(ruleText(c.rules))}${c.rules.lazy === false ? " · Non-lazy" : ""}</span>` : ""}
    <div class="cc-main">${over
      ? `<span class="cc-score"><b>${esc(w.wins)}</b> won – ${esc(w.losses)} lost</span>
      <span class="cc-vs"><b>${fmt(w.stars)}</b> stars in ${esc(fought)} wars</span>
      <div class="cc-track"><i style="width:${Math.round(w.wins / (fought || 1) * 100)}%"></i></div>`
      : d ? `<span class="cc-score">${prep ? `in ${until(d.start)}` : `<b>${esc(d.us.stars)}</b> – ${esc(d.them.stars)} ★`}</span>
      <span class="cc-vs">Day ${esc(d.day)} vs <b>${esc(d.them.name)}</b></span>
      <div class="cc-track">${prep ? "" : `<i style="width:${share}%"></i>`}</div>`
      : `<span class="cc-vs"><b>${esc(n)}</b> of ${esc(of || 0)} ${open ? "spots taken" : "players joined"}</span>
      <div class="cc-track"><i style="width:${Math.min(100, Math.round(n / (of || 1) * 100))}%"></i></div>`}
    </div>
    <span class="cc-avg">${c.avgWeight ? `Avg weight <b>${fmt(c.avgWeight)}</b>` : "&nbsp;"}</span>
  </article>`;
}

/* ---------- What's on: Clan Games (and its giveaway) and CWL, live or coming up ---------- */
// Clan Games: 22nd to 28th of every month, 08:00 UTC (same as api/_lib/events.js).
function gamesWindow(now = Date.now()){
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), next = now >= Date.UTC(y, m, 28, 8) ? 1 : 0;
  return {start:Date.UTC(y, m + next, 22, 8), end:Date.UTC(y, m + next, 28, 8)};
}
const dayMonth = ms => new Date(ms).toLocaleDateString([], {day:"numeric", month:"short"});
const PASSES = ["/img/icons/gold-pass.png", "/img/icons/event-pass.png"]; // giveaways: a Gold Pass or an Event Pass
function onCard({live, icon, tag, title, text, cd, href, go, external}){
  return `<article class="on-card${live ? " live" : ""}">
    <span class="on-icons">${[].concat(icon).map(i => `<img src="${i}" alt="" loading="lazy">`).join("")}</span>
    <div class="on-body">
      <span class="on-tag">${live ? '<span class="dot"></span>' : ""}${esc(tag)}</span>
      <b class="on-title">${esc(title)}</b>
      <p>${text}</p>
      <div class="on-foot">${cd || ""}<a class="go" href="${href}"${external ? ' data-discord target="_blank" rel="noopener"' : ""}>${esc(go)} →</a></div>
    </div>
  </article>`;
}
// A special event staff added (Clan Rush and others).
function eventCard(e, now, dates){
  const on = now >= e.from;
  return onCard({live:on, icon:e.giveaway ? PASSES : "/img/icons/event-pass.png", tag:on ? "Live now" : "Coming up", title:dates && !on ? `${e.name} · ${dayMonth(e.from)}–${dayMonth(Date.parse(e.end))}` : `${e.name}${e.giveaway ? " & giveaway" : ""}`, text:esc(e.text),
    cd:`<span class="on-cd">${on ? "Ends" : "Starts"} in ${until(on ? e.end : e.start)}</span>`, href:"#", go:on && e.giveaway ? "Enter on Discord" : "More on Discord", external:true});
}
// The 1st of next month: when the next CWL starts.
const cwlStart = now => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 8); };
const nextCwl = () => { const at = cwlStart(Date.now()); return `${new Date(at).toLocaleDateString([], {month:"long", timeZone:"UTC"})} CWL starts in ${until(new Date(at).toISOString())}. Sign-ups open about a week before.`; };
function renderWhatsOn(){
  if(!$("whatsOn") && !$("onCwl") && !$("onGives")) return;
  const onClans = !!$("onCwl");
  const now = Date.now(), g = gamesWindow(now), running = now >= g.start;
  const games = running
    ? onCard({live:true, icon:PASSES, tag:"Live now", title:"Clan Games & giveaway",
        text:"Score <b>4,000 points</b> in one of our clans for a chance to win a <b>Gold Pass or Event Pass</b>. Join our Discord to enter.",
        cd:`<span class="on-cd">Ends in ${until(new Date(g.end).toISOString())}</span>`, href:"#", go:"Enter on Discord", external:true})
    : onCard({icon:PASSES, tag:"Coming up", title:`Clan Games · ${dayMonth(g.start)}–${dayMonth(g.end)}`,
        text:"Every month: 4,000 points in one of our clans gives you a chance to win a <b>Gold Pass or Event Pass</b>.",
        cd:`<span class="on-cd">Starts in ${until(new Date(g.start).toISOString())}</span>`, href:"/giveaways#enter", go:"How to enter"});
  let cwlCard;
  const s = CWL;
  if(cwlRunning() && !cwlOver()) cwlCard = onCard({live:WARS.phase !== "ended", icon:"/img/icons/trophy.png", tag:cwlDay() || "Live now", title:`${monthName(s.id)} Lazy CWL is running`,
    text:cwlText(), href:WARS.day ? "/lazy-cwl#wars" : "/lazy-cwl#rotations", go:WARS.day ? "See attacks" : "Rotations"});
  else if(s && s.state === "open") cwlCard = onCard({live:true, icon:"/img/icons/trophy.png", tag:"Sign-ups open", title:`${monthName(s.id)} Lazy CWL`,
    text:`${s.clans.reduce((a, c) => a + Math.max(0, c.max - c.taken), 0)} spots left. Sign in with Discord and pick your clan.`,
    cd:`<span class="on-cd">Closes in ${until(s.closeAt)}</span>`, href:"/lazy-cwl#register", go:"Sign up"});
  else if(s && (s.state === "closed" || s.state === "full")) cwlCard = onCard({icon:"/img/icons/trophy.png", tag:s.state === "full" ? "Full" : "Sign-ups closed", title:`${monthName(s.id)} Lazy CWL`,
    text:"Signed up? Join your CWL clan before the spin.", cd:Date.parse(s.spinAt) > now ? `<span class="on-cd">Spin in ${until(s.spinAt)}</span>` : "", href:"/lazy-cwl#status", go:"Your accounts"});
  else {
    const first = cwlStart(now);
    cwlCard = onCard({icon:"/img/icons/trophy.png", tag:"Coming up", title:`Lazy CWL · ${new Date(first).toLocaleDateString([], {month:"long"})}`,
      text:"CWL starts on the 1st of every month. Sign-ups open about a week before.", cd:`<span class="on-cd">Starts in ${until(new Date(first).toISOString())}</span>`,
      href:onClans ? "/lazy-cwl" : "/clans#lazy-cwl", go:onClans ? "Lazy CWL page" : "How it works"});
  }
  // Home: only what is on now or starts within 3 days. Everything else is one "Next up" line.
  if($("whatsOn")){
    const soon = start => start - now < 3 * 864e5;
    const events = EVENTS.map(e => ({...e, from:Date.parse(e.start), to:Date.parse(e.end)})).filter(e => e.to > now);
    const cards = events.filter(e => soon(e.from)).map(e => ({at:e.from, html:eventCard(e, now)}));
    if(soon(g.start)) cards.push({at:g.start, html:games});
    const first = cwlStart(now);
    if(s && !cwlOver()) cards.push({at:0, html:cwlCard}); else if(soon(first)) cards.push({at:first, html:cwlCard});
    $("whatsOn").innerHTML = cards.sort((a, b) => a.at - b.at).map(c => c.html).join("");
    const later = [...events.map(e => ({at:e.from, text:`${e.name}${e.giveaway ? " & giveaway" : ""}`, to:e.to})), {at:g.start, text:"Clan Games & giveaway", to:g.end}, ...(s && !cwlOver() ? [] : [{at:first, text:"Lazy CWL"}])]
      .filter(x => x.at > now && !soon(x.at)).sort((a, b) => a.at - b.at)[0];
    $("onNext").hidden = !later;
    if(later) $("onNext").innerHTML = `Next up: <b>${esc(later.text)}</b> · ${dayMonth(later.at)}${later.to ? `–${dayMonth(later.to)}` : ""}`;
  }
  if($("onCwl")) $("onCwl").innerHTML = cwlCard;
  // Giveaways page: every giveaway that is on or coming up, the next one first.
  if($("onGives")) $("onGives").innerHTML = [{at:g.start, html:games}, ...EVENTS.filter(e => e.giveaway && Date.parse(e.end) > now).map(e => ({...e, from:Date.parse(e.start)})).map(e => ({at:e.from, html:eventCard(e, now, true)}))]
    .sort((a, b) => a.at - b.at).map(c => c.html).join("");
  window.BRAND && document.querySelectorAll(".on-card [data-discord]").forEach(a => { a.href = window.BRAND.discord; });
}

async function loadCwl(){
  let s;
  try{ s = await (await fetch("/api/register", {cache:"no-store"})).json(); }catch{ renderWhatsOn(); return; }
  CWL = s && s.state && s.state !== "none" ? s : null;
  if(CWL && Date.parse(CWL.closeAt) < Date.now()) WARS = await fetch("/api/cwl?summary=1").then(r => r.ok ? r.json() : Promise.reject()).catch(() => WARS);
  if(CWL && WARS.season && WARS.season !== CWL.id) WARS = {phase:"none", day:0};
  renderWhatsOn();
  // Between two seasons: no clans yet, only when the next one starts.
  const line = CWL ? cwlLine(CWL) : {title:"The next Lazy CWL is coming", next:true, go:"How it works", idle:true};
  if(!$("cwl")) return;
  $("cwl").hidden = !line;
  if(!line) return;
  if(line.idle){
    $("cwlState").className = "cwl-state"; $("cwlSum").hidden = true; $("cwlMore").parentElement.hidden = true;
    $("cwlState").innerHTML = `<div><h3>${esc(line.title)}</h3><p>${nextCwl()}</p></div><a class="btn primary" href="/clans#cwl-how">${esc(line.go)}</a>`;
    return;
  }
  const run = cwlRunning(), href = run ? (WARS.day ? "/lazy-cwl#wars" : "/lazy-cwl#rotations") : CWL.state === "open" ? "/lazy-cwl#register" : "/lazy-cwl#status";
  const dates = run ? [] : [["Sign-ups close", CWL.closeAt], ["Join clan by", CWL.joinBy], ["CWL spin", CWL.spinAt]];
  $("cwlState").className = "cwl-state" + (line.cls ? " " + line.cls : "");
  $("cwlState").innerHTML = `<div><h3>${esc(line.title)}</h3><p>${line.next ? nextCwl() : esc(line.sub)}</p></div>
    ${dates.length ? `<dl class="cwl-dates">${dates.map(([n, d]) => { const past = Date.parse(d) <= Date.now(); return `<div class="${past ? "past" : ""}"><dt>${n}</dt><dd>${past ? "Done" : until(d)}<small>${esc(shortDate(d))}</small></dd></div>`; }).join("")}</dl>` : ""}
    <a class="btn primary" href="${href}">${esc(line.go)}</a>`;
  if(WARS.day){ $("cwlMore").href = "/lazy-cwl#wars"; $("cwlMore").textContent = "See every war and attack →"; }
  const sum = list => { // "11 clans · 258 of 292 placed · 34 spots open"
    const placed = list.reduce((a, c) => a + (c.assigned || 0), 0), slots = list.reduce((a, c) => a + (c.slots || 0), 0);
    $("cwlSum").hidden = run; $("cwlSum").innerHTML = `<b>${list.length}</b> clans · <b>${fmt(placed)}</b> of ${fmt(slots)} players placed` + (slots <= placed ? " · all full" : CWL.state === "open" ? ` · <b class="go">${fmt(slots - placed)}</b> spots open` : "");
  };
  sum((CWL.clans || []).map(c => ({assigned:c.taken, slots:c.max})));
  // Clan cards: the season's clans right away, then the live numbers.
  if(!$("cwlClans").children.length) $("cwlClans").innerHTML = (CWL.clans || []).map(c => ccCard({name:c.name, tag:c.tag, slots:c.max, assigned:c.taken,
    rules:{size:c.size, minTh:c.minTh, maxTh:c.maxTh, minWeight:c.minWeight, maxWeight:c.maxWeight, lazy:c.lazy}})).join("");
  fetch("/api/clans").then(r => r.ok ? r.json() : Promise.reject()).then(d => { if(d && Array.isArray(d.clans)){ $("cwlClans").innerHTML = d.clans.map(ccCard).join(""); sum(d.clans); } }).catch(() => {});
}
if($("whatsOn") || $("cwl") || $("onCwl")){ renderWhatsOn(); loadCwl(); }
else if($("onGives")) renderWhatsOn();
if($("cwlGrid")) fetch("/api/clans").then(r => r.ok ? r.json() : Promise.reject()).then(d => renderCwlClans(d.clans)).catch(() => {});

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
