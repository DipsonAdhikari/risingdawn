const {
  appendCookies,
  constantTimeEqual,
  createSessionCookie,
  readState,
  stateCookie,
} = require("../../_lib/auth");

function redirectTo(res, error, next) {
  res.statusCode = 302;
  const ownPage = next === "staff" || next === "tracker";
  const base = ownPage ? `/${next}` : "/lazy-cwl";
  const hash = ownPage ? "" : "#register";
  if (next === "member" && !error) res.setHeader("Location", "/lazy-cwl#status");
  else if (next === "tracker" && !error) res.setHeader("Location", "/tracker");
  else res.setHeader("Location", error ? `${base}?auth_error=${encodeURIComponent(error)}${hash}` : `${base}?discord=connected${hash}`);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  const query = new URL(req.url, "https://site.invalid").searchParams;
  const state = query.get("state") || "";
  const savedState = readState(req);
  // Saved as "<state>.<verifier>.<next>" (state and verifier are base64url, so they contain no dots).
  const [expectedState = "", verifier = "", savedNext = ""] = savedState.split(".");
  const next = ["staff", "member", "tracker"].includes(savedNext) ? savedNext : "";
  const redirect = (r, error) => redirectTo(r, error, next);
  appendCookies(res, [stateCookie(req, "", 0)]);
  if (!expectedState || !verifier || !constantTimeEqual(state, expectedState)) return redirect(res, "discord_state");
  if (query.get("iss") && query.get("iss") !== "https://discord.com") return redirect(res, "discord_issuer");
  if (query.has("error") || !query.get("code")) return redirect(res, "discord_cancelled");

  try {
    const clientId = process.env.DISCORD_CLIENT_ID;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET;
    const redirectUri = process.env.DISCORD_REDIRECT_URI;
    if (!clientId || !clientSecret || !redirectUri) return redirect(res, "discord_not_configured");

    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code: query.get("code"),
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form,
    });
    if (!tokenResponse.ok) return redirect(res, "discord_token_exchange");
    const tokenData = await tokenResponse.json();
    if (!tokenData.access_token || tokenData.token_type !== "Bearer") return redirect(res, "discord_token_exchange");

    const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" },
    });
    if (!userResponse.ok) return redirect(res, "discord_profile");
    const user = await userResponse.json();
    if (!/^\d{15,22}$/.test(String(user.id || "")) || !user.username) return redirect(res, "discord_profile");

    // Store only a signed, short-lived identity cookie. Discord access/refresh tokens are discarded.
    appendCookies(res, [createSessionCookie(req, user)]);
    return redirect(res, null);
  } catch {
    // Keep provider responses and authorization codes out of logs and redirects.
    return redirect(res, "discord_failed");
  }
};
