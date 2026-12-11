// Sends one alert to a member: browser notifications on every device they turned on,
// plus a Discord DM if they asked for it and the site has a bot token.
const webpush = require("web-push");
const { db } = require("./db");
const { enc } = require("./coc");

const pushReady = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
const dmReady = () => !!process.env.DISCORD_BOT_TOKEN;

// The server posts to the address a browser gives us, so only accept the real push services.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === "https:" && !u.port && !u.username && s.endpoint.length < 1000 && PUSH_HOSTS.some((h) => h.test(u.hostname))
      && /^[\w-]{80,100}=*$/.test(s.keys.p256dh) && /^[\w-]{16,32}=*$/.test(s.keys.auth);
  } catch {
    return false;
  }
}

async function sendPush(sub, message) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(message),
      {
        TTL: 6 * 3600, urgency: "high", timeout: 10000,
        vapidDetails: { subject: process.env.VAPID_SUBJECT || "https://risingdawn.vercel.app", publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY },
      }
    );
    return "ok";
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) { // the browser turned this subscription off
      await db(`push_subs?endpoint=eq.${enc(sub.endpoint)}`, { method: "DELETE" }).catch(() => {});
      return "gone";
    }
    console.error("push failed:", e.statusCode || e.message);
    return "retry";
  }
}

async function discord(path, body) {
  const r = await fetch("https://discord.com/api/v10" + path, {
    method: "POST",
    headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw Object.assign(new Error(`Discord ${r.status}`), { status: r.status });
  return r.json();
}

async function sendDm(discordId, message) {
  try {
    const channel = await discord("/users/@me/channels", { recipient_id: discordId });
    await discord(`/channels/${channel.id}/messages`, { content: `**${message.title}**\n${message.body}`.slice(0, 2000), allowed_mentions: { parse: [] } });
    return "ok";
  } catch (e) {
    // 400/403: no shared server or DMs are closed. Trying again won't help.
    if (e.status === 400 || e.status === 403) return "blocked";
    console.error("dm failed:", e.message);
    return "retry";
  }
}

// Optional: a Discord channel for staff alerts, through a webhook made in that channel's settings.
const staffWebhook = () => (/^https:\/\/(\w+\.)?discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(process.env.STAFF_WEBHOOK_URL || "") ? process.env.STAFF_WEBHOOK_URL : null);
async function sendToStaffChannel(message) {
  const url = staffWebhook();
  if (!url) return { sent: 0, retry: false };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: `**${message.title}**\n${message.body}`.slice(0, 2000), allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("staff channel failed:", r.status);
    return { sent: r.ok ? 1 : 0, retry: r.status === 429 || r.status >= 500 };
  } catch (e) {
    console.error("staff channel failed:", e.name); // not the message: it could contain the webhook's address
    return { sent: 0, retry: true };
  }
}

// subs: rows from push_subs. Returns { sent, retry, dm }.
async function deliver({ discordId, subs, dm }, message) {
  const results = await Promise.all([
    ...(pushReady() ? subs.map((s) => sendPush(s, message)) : []),
    ...(dm && dmReady() ? [sendDm(discordId, message)] : []),
  ]);
  const sent = results.filter((r) => r === "ok").length;
  return { sent, retry: !sent && results.includes("retry"), dm: dm && dmReady() ? results[results.length - 1] : null };
}

module.exports = { pushReady, dmReady, validSubscription, deliver, staffWebhook, sendToStaffChannel };
