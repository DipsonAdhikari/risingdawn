// Dusk bot command list for the /commands page.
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
    permission: c.permission ? str(c.permission, 40) : c.default_member_permissions != null ? "Staff" : "",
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

function normalize(data) {
  let list = [];
  if (data && Array.isArray(data.categories)) {
    for (const cat of data.categories) for (const c of cat.commands || []) list.push(...expand(c, title(cat.name) || "General"));
  } else {
    const arr = Array.isArray(data) ? data : Array.isArray(data?.commands) ? data.commands : [];
    for (const c of arr) {
      if (c.type && c.type !== 1) continue; // skip right-click (user/message) apps
      const subs = (c.options || []).some((o) => o.type === 1 || o.type === 2);
      list.push(...expand(c, title(c.category) || (subs ? title(c.name) : "General")));
    }
  }
  list = list.filter((c) => c.name).slice(0, 500);
  const cats = new Map();
  for (const c of list) {
    if (!cats.has(c.category)) cats.set(c.category, []);
    const { category, ...rest } = c;
    cats.get(c.category).push(rest);
  }
  const descs = new Map((data?.categories || []).map((c) => [title(c.name), str(c.description, 200)]));
  return [...cats].map(([name, commands]) => ({ name, description: descs.get(name) || "", commands: commands.sort((a, b) => a.name.localeCompare(b.name)) }));
}

module.exports = async (req, res) => {
  const base = process.env.DUSK_API_URL;
  if (!base) {
    res.setHeader("Cache-Control", "public, s-maxage=300");
    return res.status(200).json({ source: "none" });
  }
  try {
    const r = await fetch(base.replace(/\/+$/, "") + "/commands", {
      headers: { Accept: "application/json", ...(process.env.DUSK_API_KEY ? { Authorization: `Bearer ${process.env.DUSK_API_KEY}` } : {}) },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error(`Dusk API ${r.status}`);
    const data = await r.json();
    const categories = normalize(data);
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
