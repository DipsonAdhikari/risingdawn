// Talks to the Clash of Clans API through the RoyaleAPI proxy.
// Your key must whitelist the proxy IP (45.79.218.79). Key lives in env var COC_API_KEY.
const BASE = process.env.COC_BASE || "https://cocproxy.royaleapi.dev/v1";

function normTag(t) {
  t = String(t || "").trim().toUpperCase().replace(/O/g, "0");
  if (!t.startsWith("#")) t = "#" + t;
  return t;
}

function validTag(t) {
  return /^#[0289PYLQGRJCUV]{3,12}$/.test(t);
}

const enc = (t) => encodeURIComponent(t);

// Returns parsed JSON, or null on 404.
async function coc(path) {
  const r = await fetch(BASE + path, {
    headers: {
      Authorization: `Bearer ${process.env.COC_API_KEY}`,
      Accept: "application/json",
    },
  });
  if (r.status === 404) return null;
  if (!r.ok) {
    const body = await r.text();
    const e = new Error(`Clash API ${r.status}: ${body.slice(0, 200)}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}

module.exports = { coc, normTag, validTag, enc };
