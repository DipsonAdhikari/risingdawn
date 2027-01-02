// Special events on the home page (Clan Rush and others). The Clash API doesn't list these, so the
// dates are set by staff (staff panel, Events tab). Clan Games are not here: they always run
// from the 22nd to the 28th (see events.js). Events start and end at 08:00 UTC, like Clan Games.
const { readSetting } = require("./settings");

const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const REPEATS = [0, 1, 2, 3, 4, 6, 12]; // months between two runs, 0 = only once
const DEFAULT_EVENTS = [
  { id: "clan-rush", name: "Clan Rush", start: "2027-01-14", end: "2027-01-19", every: 4, giveaway: false, // staff turn the giveaway on in the Events tab once it is confirmed
    text: "Play Clan Rush together with us in one of our clans. News is on our Discord." },
];

// "2027-01-31" + 1 month = "2027-02-28": days that don't exist become the last day of the month.
function addMonths(date, months) {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return Date.UTC(y, m - 1 + months, Math.min(d, last), 8);
}

// The run that is on now or, if none is, the next one. null = over and it doesn't repeat.
function nextRun(event, now = Date.now()) {
  const length = Date.parse(event.end) - Date.parse(event.start);
  for (let months = 0; months <= 1200; months += event.every) {
    const start = addMonths(event.start, months), end = start + length;
    if (end > now) return { start, end };
    if (!event.every) return null;
  }
  return null;
}

async function savedEvents() {
  const saved = await readSetting("events");
  return Array.isArray(saved) ? saved : DEFAULT_EVENTS;
}

// What the home page gets: each event with its current or next dates, soonest first.
async function upcomingEvents(now = Date.now()) {
  return (await savedEvents())
    .map((e) => ({ e, run: nextRun(e, now) }))
    .filter((x) => x.run)
    .sort((a, b) => a.run.start - b.run.start)
    .map(({ e, run }) => ({ id: e.id, name: e.name, text: e.text, giveaway: !!e.giveaway, start: new Date(run.start).toISOString(), end: new Date(run.end).toISOString() }));
}

module.exports = { REPEATS, DEFAULT_EVENTS, DAY, nextRun, savedEvents, upcomingEvents };
