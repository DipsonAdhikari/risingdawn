const { appendCookies, clearSessionCookie, readSession, renewSession } = require("../_lib/auth");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") {
    const user = readSession(req);
    renewSession(req, res, user); // every page asks this, so active members stay signed in
    return res.status(200).json({ user: user ? { id: user.id, username: user.displayName, handle: user.username } : null });
  }
  if (req.method === "POST") {
    appendCookies(res, [clearSessionCookie(req)]);
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: "GET or POST only" });
};
