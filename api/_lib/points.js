// FWA points of our clans, read from each clan's public page on points.fwafarm.com (they have no API).
// Asked at most once an hour for the whole site. If their site is down or changes, the last known
// numbers stay for a day; after that the clan card shows the plain "FWA points" link again.
const { readSetting, saveSetting } = require("./settings");

const HOUR = 3600e3, KEY = "fwa_points";
let memory = null; // { at, points: { "#TAG": { n, at } } }

const parsePoints = (html) => {
  const m = /Point Balance\s*(?:<\/b>)?\s*:\s*(-?\d{1,4})\b/i.exec(String(html || ""));
  return m ? Number(m[1]) : null;
};

async function readClan(tag) {
  try {
    const r = await fetch(`https://points.fwafarm.com/clan?tag=${encodeURIComponent(tag.replace("#", ""))}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; clan-website)" }, signal: AbortSignal.timeout(4000),
    });
    return r.ok ? parsePoints(await r.text()) : null;
  } catch {
    return null;
  }
}

// { "#TAG": 19 } for the clans whose points are known.
async function clanPoints(tags, now = Date.now()) {
  let saved = memory && now - memory.at < HOUR ? memory : (await readSetting(KEY)) || memory;
  const known = (saved && saved.points) || {};
  if (!saved || now - saved.at >= HOUR || tags.some((t) => !known[t] && !(saved.asked || []).includes(t))) {
    const points = { ...known };
    await Promise.all(tags.map(async (t) => { const n = await readClan(t); if (n !== null) points[t] = { n, at: now }; }));
    saved = { at: now, asked: tags, points };
    await saveSetting(KEY, saved).catch((e) => console.error("fwa points:", e.message));
  }
  memory = saved;
  return Object.fromEntries(tags.filter((t) => saved.points[t] && now - saved.points[t].at < 24 * HOUR).map((t) => [t, saved.points[t].n]));
}

module.exports = { clanPoints, parsePoints };
