// First-party, cookie-free analytics. A visitor is a hash of IP + user agent + a salt that changes every day,
// so we can count unique visitors per day without storing IPs or tracking anyone across days.
const crypto = require("crypto");
const { q } = require("./db");

let salt = { day: "", value: "" };
function daySalt() {
  const day = new Date().toISOString().slice(0, 10);
  if (salt.day !== day) salt = { day, value: crypto.randomBytes(16).toString("hex") };
  return salt.value;
}
function visitorId(req) {
  const ip = req.ip || req.socket?.remoteAddress || "";
  const ua = req.get ? req.get("user-agent") || "" : "";
  return crypto.createHash("sha256").update(daySalt() + ip + ua).digest("hex").slice(0, 20);
}
function device(req) {
  const ua = (req.get && req.get("user-agent")) || "";
  if (/bot|crawl|spider|preview|facebookexternalhit|slurp/i.test(ua)) return "bot";
  if (/iphone|android.+mobile|mobile/i.test(ua)) return "phone";
  if (/ipad|tablet|android/i.test(ua)) return "tablet";
  return "desktop";
}
// Where a visitor came from: ?s= / utm_source first, else the referring site.
function sourceOf(ref, utm) {
  const u = String(utm || "").toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 40);
  if (u) return u;
  try {
    const host = new URL(ref).hostname.replace(/^www\.|^m\.|^l\.|^lm\./, "");
    if (/audiotwinnie\.com$|railway\.app$/.test(host)) return "";
    if (/instagram/.test(host)) return "instagram";
    if (/tiktok/.test(host)) return "tiktok";
    if (/reddit/.test(host)) return "reddit";
    if (/(^|\.)t\.co$|twitter|x\.com/.test(host)) return "x";
    if (/facebook|fb\.com/.test(host)) return "facebook";
    if (/google\./.test(host)) return "google";
    if (/youtube|youtu\.be/.test(host)) return "youtube";
    if (/threads\.net/.test(host)) return "threads";
    return host.slice(0, 60);
  } catch { return ""; }
}

function track(kind, req, { userId = null, path = "", source = "" } = {}) {
  const d = req ? device(req) : "";
  if (d === "bot") return;
  q(`INSERT INTO events (kind, visitor, user_id, path, source, device) VALUES ($1,$2,$3,$4,$5,$6)`,
    [kind, req ? visitorId(req) : null, userId, String(path).slice(0, 100), source, d]).catch((e) => console.error("track", e.message));
}

const FUNNEL = [
  ["view", "Visits"],
  ["login_requested", "Sign-in emails sent"],
  ["signup", "New accounts"],
  ["login", "Sign-ins"],
  ["adult", "Passed 18+ check"],
  ["card", "Cards saved (first time)"],
  ["share", "Card shares"],
  ["thread", "Chats started"],
  ["message", "Messages sent"],
  ["song", "Songs swapped"],
  ["room", "Room messages"],
  ["circle", "Circle joins"],
  ["circle_msg", "Circle messages"],
  ["circle_song", "Circle playlist songs"],
  ["reveal", "Mutual reveals"],
];

async function report(days) {
  days = Math.min(Math.max(Number(days) || 7, 1), 90);
  const since = `now() - interval '${days} days'`;
  const totals = (await q(
    `SELECT kind, count(*)::int AS n, count(DISTINCT visitor)::int AS uniq,
            count(*) FILTER (WHERE at > now() - interval '24 hours')::int AS d1,
            count(DISTINCT visitor) FILTER (WHERE at > now() - interval '24 hours')::int AS uniq1
       FROM events WHERE at > ${since} GROUP BY kind`)).rows;
  const byDay = (await q(
    `SELECT to_char(date_trunc('day', at AT TIME ZONE 'America/Los_Angeles'), 'Mon DD') AS day,
            date_trunc('day', at AT TIME ZONE 'America/Los_Angeles') AS d,
            count(DISTINCT visitor) FILTER (WHERE kind='view')::int AS visitors,
            count(*) FILTER (WHERE kind='signup')::int AS signups,
            count(*) FILTER (WHERE kind='card')::int AS cards,
            count(*) FILTER (WHERE kind='thread')::int AS chats,
            count(*) FILTER (WHERE kind='message')::int AS messages,
            count(*) FILTER (WHERE kind='reveal')::int AS reveals
       FROM events WHERE at > ${since} GROUP BY 1,2 ORDER BY 2 DESC`)).rows;
  const byHour = (await q(
    `SELECT to_char(date_trunc('hour', at AT TIME ZONE 'America/Los_Angeles'), 'Mon DD HH24:00') AS hour,
            date_trunc('hour', at) AS h,
            count(DISTINCT visitor) FILTER (WHERE kind='view')::int AS visitors,
            count(*) FILTER (WHERE kind='signup')::int AS signups
       FROM events WHERE at > now() - interval '24 hours' GROUP BY 1,2 ORDER BY 2 DESC`)).rows;
  const sources = (await q(
    `WITH first AS (SELECT DISTINCT ON (visitor) visitor, NULLIF(source,'') AS source FROM events
                     WHERE kind='view' AND at > ${since} ORDER BY visitor, at)
     SELECT coalesce(source,'direct / unknown') AS source, count(*)::int AS visitors FROM first GROUP BY 1 ORDER BY 2 DESC LIMIT 15`)).rows;
  const devices = (await q(
    `SELECT device, count(DISTINCT visitor)::int AS visitors FROM events WHERE kind='view' AND at > ${since} GROUP BY 1 ORDER BY 2 DESC`)).rows;
  const all = (await q(`SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM profiles)::int AS cards,
      (SELECT count(*) FROM threads)::int AS chats, (SELECT count(*) FROM messages)::int AS messages,
      (SELECT count(*) FROM threads WHERE reveal_a AND reveal_b)::int AS reveals`)).rows[0];
  const t = Object.fromEntries(totals.map((r) => [r.kind, r]));
  const funnel = FUNNEL.map(([k, label]) => ({ kind: k, label, total: t[k]?.n || 0, last24: t[k]?.d1 || 0,
    uniqueVisitors: k === "view" ? t[k]?.uniq || 0 : undefined, uniqueVisitors24: k === "view" ? t[k]?.uniq1 || 0 : undefined }));
  return { days, funnel, byDay, byHour, sources, devices, allTime: all };
}

module.exports = { track, report, sourceOf };
