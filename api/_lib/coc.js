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

// This in-game token is only forwarded for verification; callers must never persist it.
async function verifyPlayerToken(tag, token) {
  const r = await fetch(`${BASE}/players/${enc(tag)}/verifytoken`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.COC_API_KEY}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ token }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`Clash token verification failed (${r.status}).`);
    e.status = r.status;
    throw e;
  }
  return data;
}

module.exports = { coc, verifyPlayerToken, normTag, validTag, enc };
