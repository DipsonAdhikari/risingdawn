const crypto = require("node:crypto");

const SESSION_COOKIE = "cwl_discord";
const STATE_COOKIE = "cwl_discord_state";
const CALLBACK_PATH = "/api/auth/discord/callback";
const SESSION_SECONDS = 60 * 60 * 24 * 7;

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    try { out[key] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
  }
  return out;
}

function secureCookie(req) {
  return process.env.VERCEL === "1" || String(req.headers["x-forwarded-proto"] || "").split(",")[0] === "https";
}

function cookieHeader(req, name, value, { maxAge, path = "/" } = {}) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(maxAge == null ? [] : [`Max-Age=${maxAge}`]),
    ...(secureCookie(req) ? ["Secure"] : []),
  ].join("; ");
}

function appendCookies(res, values) {
  const current = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(Array.isArray(current) ? current : current ? [current] : []), ...values]);
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
  return secret;
}

function signedValue(payload) {
  const value = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", sessionSecret()).update(value).digest("base64url");
  return `${value}.${signature}`;
}

function createSessionCookie(req, user) {
  const value = signedValue({
    id: String(user.id),
    username: String(user.username || "Discord user").slice(0, 80),
    displayName: String(user.global_name || user.username || "Discord user").slice(0, 80),
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  });
  return cookieHeader(req, SESSION_COOKIE, value, { maxAge: SESSION_SECONDS });
}

function readSession(req) {
  const value = cookies(req)[SESSION_COOKIE];
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot < 1) return null;
  const encoded = value.slice(0, dot);
  const supplied = value.slice(dot + 1);
  let expected;
  try {
    expected = crypto.createHmac("sha256", sessionSecret()).update(encoded).digest("base64url");
  } catch {
    return null;
  }
  if (!constantTimeEqual(supplied, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload.id || !payload.username || !payload.displayName || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return { id: String(payload.id), username: String(payload.username), displayName: String(payload.displayName), exp: payload.exp };
  } catch {
    return null;
  }
}

// Keeps people who use the site signed in: once a day, a visit renews the Discord sign-in for
// another 7 days. Someone who doesn't visit for 7 days is signed out.
function renewSession(req, res, session) {
  if (!session || !session.exp || session.exp - Math.floor(Date.now() / 1000) > SESSION_SECONDS - 24 * 3600) return;
  appendCookies(res, [createSessionCookie(req, { id: session.id, username: session.username, global_name: session.displayName })]);
}

function clearSessionCookie(req) {
  return cookieHeader(req, SESSION_COOKIE, "", { maxAge: 0 });
}

function stateCookie(req, state, maxAge = 600) {
  return cookieHeader(req, STATE_COOKIE, state, { maxAge, path: CALLBACK_PATH });
}

function readState(req) {
  return cookies(req)[STATE_COOKIE] || "";
}

// ---------- Staff sessions ----------
// Signed with a key derived from SESSION_SECRET and ADMIN_PASSWORD, so changing the
// staff password logs every staff member out.
const STAFF_COOKIE = "cwl_staff";
const STAFF_PATH = "/api/staff";
const STAFF_SECONDS = 60 * 60 * 12;

function staffKey() {
  return crypto.createHash("sha256")
    .update(`${process.env.SESSION_SECRET || ""}|staff|${process.env.ADMIN_PASSWORD || ""}`)
    .digest();
}

function createStaffCookie(req, staff) {
  const value = Buffer.from(JSON.stringify({
    name: String(staff.name || "Staff").slice(0, 40),
    via: staff.via === "discord" ? "discord" : "password",
    exp: Math.floor(Date.now() / 1000) + STAFF_SECONDS,
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", staffKey()).update(value).digest("base64url");
  return cookieHeader(req, STAFF_COOKIE, `${value}.${sig}`, { maxAge: STAFF_SECONDS, path: STAFF_PATH });
}

function readStaffCookie(req) {
  const raw = cookies(req)[STAFF_COOKIE];
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot < 1) return null;
  const value = raw.slice(0, dot);
  const expected = crypto.createHmac("sha256", staffKey()).update(value).digest("base64url");
  if (!constantTimeEqual(raw.slice(dot + 1), expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!p.exp || p.exp <= Math.floor(Date.now() / 1000)) return null;
    return { name: String(p.name || "Staff"), via: p.via };
  } catch {
    return null;
  }
}

function clearStaffCookie(req) {
  return cookieHeader(req, STAFF_COOKIE, "", { maxAge: 0, path: STAFF_PATH });
}

// Discord user IDs allowed into the staff panel (env STAFF_DISCORD_IDS, comma separated).
function staffDiscordIds() {
  return String(process.env.STAFF_DISCORD_IDS || "").split(/[\s,]+/).filter((x) => /^\d{15,22}$/.test(x));
}

module.exports = {
  renewSession,
  createStaffCookie,
  readStaffCookie,
  clearStaffCookie,
  staffDiscordIds,
  CALLBACK_PATH,
  SESSION_COOKIE,
  appendCookies,
  clearSessionCookie,
  constantTimeEqual,
  createSessionCookie,
  readSession,
  readState,
  stateCookie,
};
