const crypto = require("node:crypto");
const { appendCookies, stateCookie } = require("../_lib/auth");

function redirect(res, location) {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  // Where to return after sign-in: CWL registration (default), the staff panel, the member's accounts, or the tracker.
  const wanted = new URL(req.url, "https://site.invalid").searchParams.get("next");
  const next = ["staff", "member", "tracker"].includes(wanted) ? wanted : "";
  const clientId = process.env.DISCORD_CLIENT_ID;
  const redirectUri = process.env.DISCORD_REDIRECT_URI;
  const secret = process.env.SESSION_SECRET;
  if (!clientId || !process.env.DISCORD_CLIENT_SECRET || !redirectUri || !secret || secret.length < 32) {
    return redirect(res, next === "staff" || next === "tracker" ? `/${next}?auth_error=discord_not_configured` : "/lazy-cwl?auth_error=discord_not_configured#register");
  }

  const state = crypto.randomBytes(32).toString("base64url");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "identify");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  appendCookies(res, [stateCookie(req, `${state}.${verifier}.${next}`)]);
  return redirect(res, url.toString());
};
