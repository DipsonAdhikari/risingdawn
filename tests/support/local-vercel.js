// Local-only Vercel-style static/API server with synthetic Supabase and Clash responses.
// Binds loopback, has no production credentials, and never proxies external traffic.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const CLAN = { name: "Synthetic CWL", tag: "#2C9Y229GC", size: 15, max: 40, minTh: 1, maxTh: 30, minWeight: null, maxWeight: null };
const SEASON = {
  id: "2027-01", signups_close_at: "2027-01-03T08:00:00.000Z", join_by: "2027-01-04T08:00:00.000Z",
  spin_at: "2027-01-05T08:00:00.000Z", clans: [CLAN], published_at: "2026-12-17T08:00:00.000Z",
  closed_at: null, spun_at: null, message: null, updated_at: "2026-12-17T08:00:00.000Z",
};

function json(res, status, value, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(JSON.stringify(value));
}

function mime(file) {
  return ({ ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" })[path.extname(file).toLowerCase()] || "application/octet-stream";
}

function createLocalVercelServer() {
  let sessions;
  let cachedHandlers;
  let signupCalls = 0;
  let lastSignupPayload = null;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    req.query = Object.fromEntries(url.searchParams.entries());

    if (url.pathname === "/__local/state" && req.method === "GET") {
      const mode = url.searchParams.get("mode") || "member";
      if (!["member", "paged", "guest", "unavailable"].includes(mode)) return json(res, 400, { error: "Unknown synthetic state." });
      process.env.DUSK_MEMBER_API_MODE = "mock";
      process.env.DUSK_MEMBER_API_MOCK_CASE = mode;
      res.setHeader("Set-Cookie", sessions.createSessionCookie(req, { id: "100000000000000001", username: "SyntheticMember", global_name: "Synthetic Member" }));
      res.writeHead(302, { Location: "/lazy-cwl#status", "Cache-Control": "no-store" });
      return res.end();
    }
    if (url.pathname === "/__local/signout" && req.method === "GET") {
      res.setHeader("Set-Cookie", sessions.clearSessionCookie(req));
      res.writeHead(302, { Location: "/lazy-cwl#register", "Cache-Control": "no-store" });
      return res.end();
    }

    if (url.pathname.startsWith("/supabase/rest/v1/")) {
      const resource = url.pathname.slice("/supabase/rest/v1/".length);
      if ((resource === "rpc/cwl_signup" || resource === "rpc/cwl_signup2") && req.method === "POST") {
        try { lastSignupPayload = JSON.parse(await readBody(req)); } catch { lastSignupPayload = null; }
        signupCalls += 1;
        return json(res, 200, "ok");
      }
      if (resource === "staff_log" && req.method === "POST") return json(res, 201, []);
      if (resource === "cwl_seasons") return json(res, 200, [SEASON]);
      if (resource === "cwl_rotations") return json(res, 200, []);
      return json(res, 200, []);
    }

    if (url.pathname.startsWith("/coc/v1/")) {
      const tail = decodeURIComponent(url.pathname.slice("/coc/v1/".length));
      const verify = tail.match(/^players\/(#[A-Z0289PYLQGRJCUV]+)\/verifytoken$/i);
      if (verify && req.method === "POST") {
        let body = {}; try { body = JSON.parse(await readBody(req)); } catch {}
        return json(res, 200, { status: body.token === "SYNTHETIC-TOKEN" ? "ok" : "invalid" });
      }
      const player = tail.match(/^players\/(#[A-Z0289PYLQGRJCUV]+)$/i);
      if (player) return json(res, 200, { tag: player[1], name: "Synthetic Guest", townHallLevel: 17, clan: null });
      const clan = tail.match(/^clans\/(#[A-Z0289PYLQGRJCUV]+)$/i);
      if (clan) return json(res, 200, { tag: clan[1], name: "Synthetic CWL", clanLevel: 10, members: 0, warWins: 12, capitalLeague: { name: "Synthetic League" }, badgeUrls: {} });
      return json(res, 404, { reason: "not found" });
    }

    if (url.pathname.startsWith("/api/")) {
      const relative = url.pathname.slice(5).replace(/\/$/, "");
      const modulePath = path.resolve(ROOT, "api", `${relative}.js`);
      if (!modulePath.startsWith(path.resolve(ROOT, "api") + path.sep) || !fs.existsSync(modulePath)) return json(res, 404, { error: "API route not found." });
      if (!cachedHandlers) cachedHandlers = new Map();
      let handler = cachedHandlers.get(modulePath);
      if (!handler) { handler = require(modulePath); cachedHandlers.set(modulePath, handler); }
      const raw = await readBody(req);
      if (raw) { try { req.body = JSON.parse(raw); } catch { req.body = {}; } }
      res.status = (status) => { res.statusCode = status; return res; };
      res.json = (value) => { if (!res.headersSent) res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(value)); return res; };
      try { await handler(req, res); } catch (error) { console.error("local handler:", relative, error?.message); if (!res.writableEnded) json(res, 500, { error: "Local handler failed." }); }
      return;
    }

    let relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (!relative || relative === "lazy-cwl") relative = "lazy-cwl.html";
    else if (relative === "staff") relative = "staff.html";
    else if (relative === "cwl") relative = "lazy-cwl.html";
    const file = path.resolve(ROOT, "public", relative);
    const publicRoot = path.resolve(ROOT, "public") + path.sep;
    if (!file.startsWith(publicRoot) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: "Not found." });
    res.writeHead(200, { "Content-Type": mime(file), "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  server.signupCalls = () => signupCalls;
  server.lastSignupPayload = () => lastSignupPayload;
  server.start = async () => {
    process.env.NODE_ENV = "development";
    process.env.VERCEL_ENV = "development";
    delete process.env.VERCEL;
    process.env.DUSK_MEMBER_API_MODE = "mock";
    process.env.DUSK_MEMBER_API_MOCK_CASE = "member";
    process.env.SESSION_SECRET = "synthetic-session-secret-for-local-tests-only-000000";
    process.env.ADMIN_PASSWORD = "synthetic-staff-password-only";
    process.env.STAFF_DISCORD_IDS = "100000000000000001";
    process.env.SUPABASE_SERVICE_KEY = "synthetic-supabase-key-only";
    process.env.COC_API_KEY = "synthetic-coc-key-only";
    const { createSessionCookie, clearSessionCookie } = require("../../api/_lib/auth");
    sessions = { createSessionCookie, clearSessionCookie };
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    process.env.SUPABASE_URL = `http://127.0.0.1:${port}/supabase`;
    process.env.COC_BASE = `http://127.0.0.1:${port}/coc/v1`;
    return `http://127.0.0.1:${port}`;
  };
  return server;
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; if (body.length > 1_000_000) req.destroy(); });
    req.on("end", () => resolve(body));
  });
}

module.exports = { createLocalVercelServer };
