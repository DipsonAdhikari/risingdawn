// FWA points of our clans, read from each clan's public page on points.fwafarm.com (they have no API).
// A clan's points change once per war, about every 2 days. So after a change that clan is left alone for
// 46 hours, then asked every 2 hours until its points change again. If nothing could be read, the next try
// is after 10 minutes, or 6 hours if the site refuses us (HTTP 403). Old numbers stay for 3 days; after that the card shows the plain "FWA points" link.
const { readSetting, saveSetting } = require("./settings");
const { pool } = require("./wars");

const HOUR = 3600e3, REST = 46 * HOUR, EVERY = 2 * HOUR, RETRY = HOUR / 6, REFUSED = 6 * HOUR, KEEP = 72 * HOUR, KEY = "fwa_points";
// { at, problem, points: { "#TAG": { n, at, changed } } }  at: last read, changed: when we saw n change (null = not yet)
// problem: why nothing could be read, e.g. "HTTP 403"
let memory = null;

const parsePoints = (html) => {
  const m = /Point Balance\s*(?:<\/b>)?\s*:\s*(-?\d{1,4})\b/i.exec(String(html || ""));
  return m ? Number(m[1]) : null;
};

// The points, or the reason they couldn't be read as text.
async function readClan(tag) {
  try {
    const r = await fetch(`https://points.fwafarm.com/clan?tag=${encodeURIComponent(tag.replace("#", ""))}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; clan-website)" }, signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return `HTTP ${r.status}`;
    return parsePoints(await r.text()) ?? "no points on the page";
  } catch (e) {
    return e.name === "TimeoutError" ? "too slow" : "no connection";
  }
}

const isDue = (p, now) => !p || (now - p.at >= EVERY && !(p.changed && now - p.changed < REST));

// { "#TAG": 19 } for the clans whose points are known.
async function clanPoints(tags, now = Date.now()) {
  const dueIn = (s) => tags.filter((t) => isDue(s?.points?.[t], now));
  const resting = (s) => !!s && now - s.at < (s.problem === "HTTP 403" ? REFUSED : RETRY); // just tried
  let saved = memory;
  if (!saved || (dueIn(saved).length && !resting(saved))) saved = (await readSetting(KEY)) || saved;
  const due = dueIn(saved);
  if (due.length && !resting(saved)) {
    const points = { ...(saved && saved.points) }; let read = 0, problem = null;
    await pool(due, 4, async (t) => {
      const n = await readClan(t), old = points[t];
      if (typeof n !== "number") { problem = n; return; }
      read++;
      points[t] = { n, at: now, changed: old && old.n !== n ? now : old?.changed ?? null };
    });
    if (problem) console.error(`fwa points: ${read} of ${due.length} read, ${problem}`);
    saved = { at: now, points, problem: read ? null : problem };
    await saveSetting(KEY, saved).catch((e) => console.error("fwa points:", e.message));
  }
  memory = saved;
  return Object.fromEntries(tags.filter((t) => saved?.points[t] && now - saved.points[t].at < KEEP).map((t) => [t, saved.points[t].n]));
}
const pointsProblem = () => (memory && memory.problem) || null;

module.exports = { pointsProblem, clanPoints, parsePoints };
