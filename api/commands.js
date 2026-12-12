// Dusk API for the site: the bot command list for /commands, and (with ?type=layouts) the
// Rising Dawn FWA bases for the "Copy base" buttons on /guide. Both live in one function to
// stay under Vercel's function limit.
//
// When DUSK_API_URL is set, this reads `${DUSK_API_URL}/commands` (sending DUSK_API_KEY as a
// Bearer token if set) so the list always matches the bot. Without it, it answers
// { source: "none" } and the page falls back to public/data/commands.json.
//
// Accepted shapes from the Dusk API:
//  1. Discord's own application command array (GET /applications/{id}/commands), optionally
//     with an extra `category` field on each command. Subcommands are listed separately.
//  2. { categories: [{ name, description?, commands: [{ name, description, options?, permission? }] }] }
//  3. A flat array of { name, description, category?, options?, permission? }.

const TYPE = { 3: "text", 4: "number", 5: "true/false", 6: "user", 7: "channel", 8: "role", 9: "user or role", 10: "number", 11: "file" };
const str = (v, max = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const title = (s) => str(s, 40).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function option(o) {
  return {
    name: str(o.name, 40),
    description: str(o.description, 200),
    required: !!o.required,
    type: typeof o.type === "number" ? TYPE[o.type] || "" : str(o.type, 20),
    choices: Array.isArray(o.choices) ? o.choices.slice(0, 25).map((c) => str(c.name ?? c, 60)) : undefined,
  };
}

function command(c, prefix, category) {
  return {
    name: str([prefix, c.name].filter(Boolean).join(" "), 80),
    description: str(c.description),
    options: (Array.isArray(c.options) ? c.options : []).filter((o) => o.type !== 1 && o.type !== 2).slice(0, 25).map(option),
    // "Unverified" means Dusk doesn't know who may use it: show no badge rather than a confusing one.
    permission: c.permission && !/^unverified$/i.test(c.permission) ? str(c.permission, 40) : c.default_member_permissions != null ? "Staff" : "",
    category,
  };
}

// Expands Discord subcommands (type 1) and subcommand groups (type 2) into their own entries.
function expand(c, category) {
  const subs = (c.options || []).filter((o) => o.type === 1 || o.type === 2);
  if (!subs.length) return [command(c, "", category)];
  const out = [];
  for (const s of subs) {
    if (s.type === 1) out.push(command({ ...s, default_member_permissions: c.default_member_permissions, permission: c.permission }, c.name, category));
    else for (const g of (s.options || []).filter((o) => o.type === 1)) out.push(command({ ...g, default_member_permissions: c.default_member_permissions, permission: c.permission }, `${c.name} ${s.name}`, category));
  }
  return out;
}

// Left off the public page on purpose: tickets are still in pilot, Dusk Admin is internal.
const HIDDEN = /^(ticket|dusk[ -_]?admin)$/i;

function normalize(data) {
  let list = [];
  if (data && Array.isArray(data.categories)) {
    for (const cat of data.categories.filter((c) => !HIDDEN.test(str(c.name)))) for (const c of cat.commands || []) list.push(...expand(c, title(cat.name) || "General"));
  } else {
    const arr = Array.isArray(data) ? data : Array.isArray(data?.commands) ? data.commands : [];
    for (const c of arr) {
      if (c.type && c.type !== 1) continue; // skip right-click (user/message) apps
      const subs = (c.options || []).some((o) => o.type === 1 || o.type === 2);
      list.push(...expand(c, title(c.category) || (subs ? title(c.name) : "General")));
    }
  }
  list = list.filter((c) => c.name && !HIDDEN.test(c.name.split(" ")[0])).slice(0, 500);
  const cats = new Map();
  for (const c of list) {
    if (!cats.has(c.category)) cats.set(c.category, []);
    const { category, ...rest } = c;
    cats.get(c.category).push(rest);
  }
  const descs = new Map((data?.categories || []).map((c) => [title(c.name), str(c.description, 200)]));
  return [...cats].map(([name, commands]) => ({ name, description: descs.get(name) || "", commands: commands.sort((a, b) => a.name.localeCompare(b.name)) }));
}

// Our plain-language list (also the page's fallback). Dusk decides which commands exist, their
// options and who may use them; this file gives the friendlier wording and our 15 groups.
const LOCAL = require("../public/data/commands.json");

function mergeLocal(categories, local = LOCAL) {
  const mine = new Map(), groupOf = new Map(), votes = new Map();
  for (const cat of local.categories || []) for (const c of cat.commands || []) {
    mine.set(c.name, c);
    groupOf.set(c.name, cat.name);
    const first = c.name.split(" ")[0], v = votes.get(first) || new Map();
    v.set(cat.name, (v.get(cat.name) || 0) + 1);
    votes.set(first, v);
  }
  // A new command joins the group most of its siblings (same first word) are in.
  const guess = (name) => {
    const v = votes.get(name.split(" ")[0]);
    return v && [...v].sort((a, b) => b[1] - a[1])[0][0];
  };
  const out = new Map((local.categories || []).map((c) => [c.name, { name: c.name, description: c.description || "", commands: [] }]));
  for (const cat of categories) for (const c of cat.commands) {
    const m = mine.get(c.name);
    const group = groupOf.get(c.name) || guess(c.name) || cat.name;
    if (!out.has(group)) out.set(group, { name: group, description: cat.description, commands: [] });
    const opt = new Map((m?.options || []).map((o) => [o.name, o]));
    out.get(group).commands.push({
      ...c,
      description: m?.description || c.description,
      options: c.options.map((o) => ({ ...o, description: opt.get(o.name)?.description || o.description })),
      permission: c.permission || m?.permission || "",
    });
  }
  return [...out.values()].filter((c) => c.commands.length).map((c) => ({ ...c, commands: c.commands.sort((a, b) => a.name.localeCompare(b.name)) }));
}

const duskGet = async (path) => {
  const r = await fetch(process.env.DUSK_API_URL.replace(/\/+$/, "") + path, {
    headers: { Accept: "application/json", ...(process.env.DUSK_API_KEY ? { Authorization: `Bearer ${process.env.DUSK_API_KEY}` } : {}) },
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(`Dusk API ${r.status}`);
  return r.json();
};

// Only the family's own bases, one per Town Hall, and only real Clash of Clans layout links.
function layouts(data) {
  const out = {};
  for (const l of Array.isArray(data?.layouts) ? data.layouts : []) {
    const th = Number(l.townhall);
    const link = String(l.link || "");
    if (String(l.type).toUpperCase() !== "RISINGDAWN" || !Number.isInteger(th) || th < 1 || th > 30) continue;
    if (!/^https:\/\/link\.clashofclans\.com\/[a-z]{2}\?action=OpenLayout&id=[\w%:-]{10,120}$/.test(link)) continue;
    out[th] = link;
  }
  return out;
}

async function layoutsHandler(res) {
  try {
    const bases = layouts(await duskGet("/fwa/layouts"));
    if (!Object.keys(bases).length) throw new Error("Dusk API returned no Rising Dawn layouts");
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=86400");
    return res.status(200).json({ source: "dusk", bases });
  } catch (e) {
    console.error("layouts:", e.message);
    res.setHeader("Cache-Control", "public, s-maxage=60");
    return res.status(200).json({ source: "none" });
  }
}

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  const base = process.env.DUSK_API_URL;
  if (base && req.query?.type === "layouts") return layoutsHandler(res);
  if (!base) {
    res.setHeader("Cache-Control", "public, s-maxage=300");
    return res.status(200).json({ source: "none" });
  }
  try {
    const data = await duskGet("/commands");
    const categories = mergeLocal(normalize(data));
    if (!categories.length) throw new Error("Dusk API returned no commands");
    // Cache at Vercel's edge for 10 min, and keep serving the last good copy for a day if Dusk is down.
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=86400");
    return res.status(200).json({ source: "dusk", updated: new Date().toISOString(), categories });
  } catch (e) {
    console.error("commands:", e.message);
    res.setHeader("Cache-Control", "public, s-maxage=60");
    return res.status(200).json({ source: "none", error: "Dusk is unreachable right now." });
  }
};

module.exports.normalize = normalize;
module.exports.layouts = layouts;
module.exports.mergeLocal = mergeLocal;
