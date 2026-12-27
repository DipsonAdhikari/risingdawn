// The Discord sign-in lasts 7 days, and a visit renews it once a day, so people who use the site
// stay signed in and people who don't are signed out after 7 days.
const { test } = require("node:test");
const assert = require("node:assert/strict");

process.env.SESSION_SECRET = process.env.SESSION_SECRET || "synthetic-session-secret-for-tests-only-0123456789";
const { createSessionCookie, readSession, renewSession } = require("../api/_lib/auth");

const DAY = 24 * 3600 * 1000;
const req = { headers: { host: "localhost" } };
const user = { id: "100000000000000001", username: "member", global_name: "Member" };
function fakeRes() {
  const h = {};
  return { getHeader: (k) => h[k], setHeader: (k, v) => { h[k] = v; }, cookies: () => [].concat(h["Set-Cookie"] || []) };
}
function at(ms, fn) { const real = Date.now; Date.now = () => ms; try { return fn(); } finally { Date.now = real; } }
const asReq = (setCookie) => ({ headers: { host: "localhost", cookie: setCookie.split(";")[0] } });

test("a visit on the same day doesn't rewrite the cookie", () => {
  const t0 = Date.parse("2027-01-01T00:00:00Z");
  const cookie = at(t0, () => createSessionCookie(req, user));
  const res = fakeRes();
  at(t0 + 3600 * 1000, () => renewSession(req, res, readSession(asReq(cookie))));
  assert.equal(res.cookies().length, 0);
});

test("a visit after a day renews it for another 7 days", () => {
  const t0 = Date.parse("2027-01-01T00:00:00Z");
  const cookie = at(t0, () => createSessionCookie(req, user));
  const res = fakeRes();
  at(t0 + 6 * DAY, () => renewSession(req, res, at(t0 + 6 * DAY, () => readSession(asReq(cookie)))));
  assert.equal(res.cookies().length, 1);
  const renewed = res.cookies()[0];
  assert.ok(at(t0 + 12 * DAY, () => readSession(asReq(renewed))), "still signed in 12 days after first login");
  assert.equal(at(t0 + 14 * DAY, () => readSession(asReq(renewed))), null, "but not 8 days after the last visit");
  assert.equal(at(t0 + 12 * DAY, () => readSession(asReq(renewed))).displayName, "Member");
});

test("nothing happens when signed out", () => {
  const res = fakeRes();
  renewSession(req, res, null);
  assert.equal(res.cookies().length, 0);
});
