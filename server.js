// Audiotwinie: find your Spotify Wrapped audio twin, then actually talk to them.
// One always-on Node process: Express for the API and static files, ws for live chat.
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const cookie = require("cookie");
const { WebSocketServer } = require("ws");
const { q, migrate, pool } = require("./db");
const { limit } = require("./ratelimit");
const { sendLoginEmail, sendShareNudge, emailConfigured } = require("./email");
const M = require("./matching");
const A = require("./analytics");

const PORT = Number(process.env.PORT || 3000);
const PROD = process.env.NODE_ENV === "production";
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const SESSION_DAYS = 30;
const COOKIE = "at_sid";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const token = () => crypto.randomBytes(32).toString("base64url");

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function str(v, max, { required = false, name = "field" } = {}) {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  if (required && !s) throw bad(`${name} is required`);
  if (s.length > max) throw bad(`${name} is too long`);
  return s;
}
function clientIp(req) { return req.ip || req.socket.remoteAddress || "unknown"; }
function rl(key, max, windowMs, msg = "Slow down a little and try again soon.") {
  if (!limit(key, max, windowMs)) throw new HttpError(429, msg);
}

// ---------- app ----------
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
const wsOrigin = APP_URL.replace(/^http/, "ws");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'"],
        "style-src": ["'self'", "https://fonts.googleapis.com"],
        "style-src-attr": ["'unsafe-inline'"],
        "font-src": ["'self'", "https://fonts.gstatic.com"],
        "img-src": ["'self'", "data:", "blob:"],
        "connect-src": ["'self'", wsOrigin],
        "frame-ancestors": ["'none'"],
        "form-action": ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);
app.use(express.json({ limit: "16kb" }));

// Broad per-IP limit across the API.
app.use("/api", (req, res, next) => {
  if (!limit(`ip:${clientIp(req)}`, 240, 60_000)) return res.status(429).json({ error: "Too many requests. Wait a minute." });
  next();
});
// CSRF: state-changing API calls must carry a custom header, which a cross-site form or image can't send.
app.use("/api", (req, res, next) => {
  if (req.method !== "GET" && req.get("x-audiotwinie") !== "1") return res.status(403).json({ error: "Bad request origin" });
  next();
});

// ---------- sessions ----------
async function userFromSid(sid) {
  if (!sid) return null;
  const { rows } = await q(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id_hash = $1 AND s.expires_at > now() AND NOT u.banned`,
    [sha(sid)]
  );
  return rows[0] || null;
}
app.use(wrap(async (req, res, next) => {
  const sid = cookie.parse(req.headers.cookie || "")[COOKIE];
  req.user = await userFromSid(sid);
  req.sid = sid;
  next();
}));
function needUser(req) {
  if (!req.user) throw new HttpError(401, "Sign in first.");
  return req.user;
}
function needAdult(req) {
  const u = needUser(req);
  if (!u.adult_confirmed_at) throw new HttpError(403, "Confirm you're 18 or older first.");
  return u;
}
const isAdmin = (u) => !!u && ADMIN_EMAILS.includes(u.email);

function setSessionCookie(res, sid) {
  res.setHeader("Set-Cookie", cookie.serialize(COOKIE, sid, {
    httpOnly: true, secure: PROD, sameSite: "lax", path: "/", maxAge: SESSION_DAYS * 86400,
  }));
}

// ---------- auth ----------
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

app.post("/api/auth/start", wrap(async (req, res) => {
  const email = str(req.body.email, 254, { required: true, name: "Email" }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw bad("That email doesn't look right.");
  rl(`login-ip:${clientIp(req)}`, 30, 3600_000, "Too many sign-in emails from here. Try again in an hour.");
  rl(`login-email:${email}`, 4, 3600_000, "We've sent a few links already. Check your inbox and spam folder.");
  const t = token();
  await q(`INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ($1, $2, now() + interval '20 minutes')`, [sha(t), email]);
  const link = `${APP_URL}/?login=${encodeURIComponent(t)}`;
  A.track("login_requested", req);
  if (emailConfigured()) {
    await sendLoginEmail(email, link);
    return res.json({ sent: true });
  }
  if (PROD) throw new HttpError(503, "Sign-in email isn't set up yet.");
  console.log(`[dev] login link for ${email}: ${link}`);
  res.json({ sent: true, devLink: link });
}));

// The link opens the page, and the page POSTs the token. Email scanners that prefetch links don't burn it.
app.post("/api/auth/verify", wrap(async (req, res) => {
  const t = str(req.body.token, 100, { required: true, name: "Token" });
  rl(`verify-ip:${clientIp(req)}`, 30, 3600_000);
  const { rows } = await q(
    `UPDATE login_tokens SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING email`,
    [sha(t)]
  );
  if (!rows[0]) throw bad("That sign-in link has expired or was already used. Request a new one.");
  const email = rows[0].email;
  const u = (await q(
    `INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING *, (xmax = 0) AS inserted`,
    [email]
  )).rows[0];
  if (u.banned) throw new HttpError(403, "This account has been suspended.");
  A.track(u.inserted ? "signup" : "login", req, { userId: u.id });
  const sid = token();
  await q(`INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)`, [sha(sid), u.id, String(SESSION_DAYS)]);
  q(`DELETE FROM login_tokens WHERE expires_at < now() - interval '1 day'`).catch(() => {});
  setSessionCookie(res, sid);
  res.json({ ok: true });
}));

app.post("/api/auth/logout", wrap(async (req, res) => {
  if (req.sid) await q(`DELETE FROM sessions WHERE id_hash = $1`, [sha(req.sid)]);
  res.setHeader("Set-Cookie", cookie.serialize(COOKIE, "", { path: "/", maxAge: 0 }));
  res.json({ ok: true });
}));

// ---------- analytics beacon ----------
app.post("/api/track", (req, res) => {
  if (!limit(`track:${clientIp(req)}`, 30, 60_000)) return res.status(204).end();
  const b = req.body || {};
  if (b.kind === "share") { if (req.user) A.track("share", req, { userId: req.user.id, path: String(b.path || "") }); }
  else A.track("view", req, { userId: req.user ? req.user.id : null, path: String(b.path || "/"), source: A.sourceOf(String(b.ref || ""), b.s) });
  res.status(204).end();
});

// ---------- me / profile ----------
function profileOut(p, { own = false } = {}) {
  if (!p) return null;
  const out = {
    id: Number(p.user_id),
    handle: p.handle,
    music: !!p.self_loc,
    self: p.self_loc ? { loc: p.self_loc, age: p.self_age, sign: p.self_sign, time: p.self_time, joined: p.self_joined || null } : null,
    genre: p.genre,
    anthem: p.anthem,
    artists: p.artists,
  };
  if (own) {
    out.twin = !p.twin_loc ? null : { loc: p.twin_loc, age: p.twin_age, sign: p.twin_sign, time: p.twin_time, joined: p.twin_joined || null };
    out.contact = p.contact;
  }
  return out;
}
async function getProfile(uid) {
  return (await q(`SELECT * FROM profiles WHERE user_id = $1`, [uid])).rows[0] || null;
}

app.get("/api/me", wrap(async (req, res) => {
  if (!req.user) return res.json({ user: null, emailReady: emailConfigured() || !PROD });
  const p = await getProfile(req.user.id);
  res.json({
    user: { id: Number(req.user.id), email: req.user.email, adult: !!req.user.adult_confirmed_at, admin: isAdmin(req.user) },
    profile: profileOut(p, { own: true }),
  });
}));

app.post("/api/me/adult", wrap(async (req, res) => {
  const u = needUser(req);
  if (req.body.confirm !== true) throw bad("Please confirm you're 18 or older.");
  const r = await q(`UPDATE users SET adult_confirmed_at = now() WHERE id = $1 AND adult_confirmed_at IS NULL`, [u.id]);
  if (r.rowCount) A.track("adult", req, { userId: u.id });
  res.json({ ok: true });
}));

app.delete("/api/me", wrap(async (req, res) => {
  const u = needUser(req);
  const { rows } = await q(`SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS other FROM threads WHERE user_a = $1 OR user_b = $1`, [u.id]);
  await q(`DELETE FROM users WHERE id = $1`, [u.id]); // cascades profile, sessions, threads, messages, blocks
  res.setHeader("Set-Cookie", cookie.serialize(COOKIE, "", { path: "/", maxAge: 0 }));
  dropUser(u.id);
  sendTo(rows.map((r) => r.other), { type: "refresh" });
  res.json({ ok: true });
}));

function details(v, name) {
  v = v || {};
  const loc = str(v.loc, 60, { required: true, name: `${name} city` });
  const age = Number(v.age);
  if (!Number.isInteger(age) || age < 18 || age > 99) throw bad(`${name} age must be 18 to 99.`);
  const sign = str(v.sign, 20, { required: true, name: `${name} star sign` });
  if (!M.SIGNS.includes(sign)) throw bad(`Pick a star sign for ${name.toLowerCase()}.`);
  const time = str(v.time, 20, { required: true, name: `${name} listening time` });
  if (!M.TIMES.includes(time)) throw bad(`Pick a listening time for ${name.toLowerCase()}.`);
  let joined = v.joined ? String(v.joined) : null;
  if (joined && !(/^(20[0-3]\d)-(0[1-9]|1[0-2])$/.test(joined) && Number(joined.slice(0, 4)) >= 2006)) joined = null;
  return { loc, age, sign, time, joined };
}

// Public social proof: real count of people with a card.
let lookingCache = { n: 0, at: 0 };
app.get("/api/public/count", wrap(async (req, res) => {
  if (Date.now() - lookingCache.at > 60_000) {
    const { rows } = await q(`SELECT count(*)::int AS n FROM profiles p JOIN users u ON u.id = p.user_id WHERE NOT u.banned`);
    // Visits = unique visitors per day, summed (visitor ids reset daily, so this is visits, not people).
    const v = await q(`SELECT count(DISTINCT (visitor, date_trunc('day', at)))::int AS n FROM events WHERE kind = 'view'`);
    lookingCache = { n: rows[0].n, visits: v.rows[0].n, at: Date.now() };
  }
  res.set("Cache-Control", "public, max-age=60").json({ looking: lookingCache.n, visits: lookingCache.visits || 0 });
}));

// Screenshot of the Wrapped audio twin card -> twin details. Nothing is stored.
app.post("/api/ocr", express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: "3mb" }), wrap(async (req, res) => {
  const u = req.user || null;
  if (!limit(u ? `ocr:${u.id}` : `ocrip:${clientIp(req)}`, 12, 60 * 60_000)) throw new HttpError(429, "Too many uploads. Type the details in instead.");
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw new HttpError(400, "Upload a PNG or JPEG screenshot.");
  const { readCard } = require("./ocr");
  let r;
  try { r = await Promise.race([readCard(req.body), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 25000))]); }
  catch (e) { console.error("ocr", e.message); throw new HttpError(502, "Couldn't read that image. Type the details in instead."); }
  const f = r.fields, found = ["loc", "age", "sign", "time"].filter((k) => f[k]).length;
  A.track("ocr", req, { userId: u ? u.id : null, path: String(found) });
  res.json({ fields: f, found });
}));
app.put("/api/profile", wrap(async (req, res) => {
  const u = needAdult(req);
  rl(`profile:${u.id}`, 30, 3600_000);
  const b = req.body || {};
  const handle = str(b.handle, 32, { required: true, name: "Nickname" });
  const isFirstCard = !(await getProfile(u.id));
  const self = details(b.self, "Your");
  const twin = details(b.twin, "Twin");
  const genre = str(b.genre, 40, { name: "Genre" });
  const anthem = str(b.anthem, 80, { name: "Song of the year" });
  const contact = str(b.contact, 120, { name: "Contact" });
  const rawArtists = Array.isArray(b.artists) ? b.artists : String(b.artists || "").split(",");
  const artists = [];
  const seen = new Set();
  for (const a of rawArtists) {
    const s = str(a, 60, { name: "Artist" });
    const n = M.norm(s);
    if (!s || !n || seen.has(n)) continue;
    seen.add(n); artists.push(s);
    if (artists.length >= 10) break;
  }
  await q(
    `INSERT INTO profiles (user_id, handle, self_loc, self_age, self_sign, self_time, twin_loc, twin_age, twin_sign, twin_time,
        genre, anthem, artists, artists_norm, contact, self_joined, twin_joined, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, now())
     ON CONFLICT (user_id) DO UPDATE SET handle=$2, self_loc=$3, self_age=$4, self_sign=$5, self_time=$6,
        twin_loc=$7, twin_age=$8, twin_sign=$9, twin_time=$10, genre=$11, anthem=$12, artists=$13, artists_norm=$14,
        contact=$15, self_joined=$16, twin_joined=$17, updated_at=now()`,
    [u.id, handle, self.loc, self.age, self.sign, self.time, twin.loc, twin.age, twin.sign, twin.time,
      genre, anthem, artists, [...seen], contact, self.joined, twin.joined]
  );
  if (isFirstCard) A.track("card", req, { userId: u.id });
  res.json({ profile: profileOut(await getProfile(u.id), { own: true }) });
}));

// Nickname + private contact only, for people who start with films or books instead of Spotify Wrapped.
app.put("/api/profile/basic", wrap(async (req, res) => {
  const u = needAdult(req);
  rl(`profile:${u.id}`, 30, 3600_000);
  const handle = str(req.body.handle, 32, { required: true, name: "Nickname" });
  const contact = str(req.body.contact, 120, { name: "Contact" });
  const isFirst = !(await getProfile(u.id));
  await q(
    `INSERT INTO profiles (user_id, handle, contact, updated_at) VALUES ($1,$2,$3, now())
     ON CONFLICT (user_id) DO UPDATE SET handle=$2, contact=$3, updated_at=now()`,
    [u.id, handle, contact]
  );
  if (isFirst) A.track("card_basic", req, { userId: u.id });
  res.json({ profile: profileOut(await getProfile(u.id), { own: true }) });
}));

// ---------- matches ----------
const NOT_BLOCKED = `
  NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker = $1 AND b.blocked = p.user_id) OR (b.blocker = p.user_id AND b.blocked = $1))
  AND NOT EXISTS (SELECT 1 FROM users bu WHERE bu.id = p.user_id AND bu.banned)`;

app.get("/api/matches", wrap(async (req, res) => {
  const u = needAdult(req);
  const me = await getProfile(u.id);
  if (!me) return res.json({ twins: [], near: [] });
  if (!me.self_loc) return res.json({ twins: [], near: [] }); // films/books only, no Wrapped card yet
  rl(`matches:${u.id}`, 60, 60_000);

  // Twin candidates: at least two of age / sign / time line up in either direction; location is scored after.
  const twinRows = (await q(
    `SELECT p.* FROM profiles p
      WHERE p.user_id <> $1 AND ${NOT_BLOCKED}
        AND (
          ((p.self_age = $2)::int + (p.self_sign = $3)::int + (p.self_time = $4)::int >= 2)
          OR ((p.twin_age = $5)::int + (p.twin_sign = $6)::int + (p.twin_time = $7)::int >= 2)
        )
        AND (p.self_age = $2 OR p.twin_age = $5 OR (p.self_sign = $3 AND p.self_time = $4) OR (p.twin_sign = $6 AND p.twin_time = $7))
      ORDER BY p.updated_at DESC
      LIMIT 500`,
    [u.id, me.twin_age, me.twin_sign, me.twin_time, me.self_age, me.self_sign, me.self_time]
  )).rows;

  const nearRows = me.artists_norm.length
    ? (await q(
        `SELECT p.*, (SELECT count(*) FROM unnest(p.artists_norm) a WHERE a = ANY($2)) AS shared_n
           FROM profiles p
          WHERE p.user_id <> $1 AND p.artists_norm && $2 AND ${NOT_BLOCKED}
          ORDER BY shared_n DESC, p.updated_at DESC
          LIMIT 60`,
        [u.id, me.artists_norm]
      )).rows
    : [];

  const { twins, near } = M.rank(me, twinRows, nearRows);
  const out = (it) => ({
    profile: profileOut(it.p),
    fitsMyTwin: it.ab.hits, theyFitMe: it.ba.hits,
    abScore: it.ab.score, baScore: it.ba.score, mutual: it.mutual,
    taste: Math.round(it.t.score * 100), shared: it.t.shared, sameGenre: it.t.genre,
  });
  res.json({ twins: twins.map(out), near: near.map(out) });
}));

// ---------- threads ----------
async function blockedBetween(a, b) {
  const { rows } = await q(`SELECT 1 FROM blocks WHERE (blocker=$1 AND blocked=$2) OR (blocker=$2 AND blocked=$1) LIMIT 1`, [a, b]);
  return rows.length > 0;
}
const THREAD_SQL = 
    `SELECT t.*, pa.handle AS handle_a, pb.handle AS handle_b, pa.contact AS contact_a, pb.contact AS contact_b,
            pa.self_loc AS loc_a, pa.self_age AS age_a, pa.self_sign AS sign_a, pa.self_time AS time_a,
            pb.self_loc AS loc_b, pb.self_age AS age_b, pb.self_sign AS sign_b, pb.self_time AS time_b
       FROM threads t
       LEFT JOIN profiles pa ON pa.user_id = t.user_a
       LEFT JOIN profiles pb ON pb.user_id = t.user_b
      WHERE (t.user_a = $1 OR t.user_b = $1)
        AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE (bl.blocker = t.user_a AND bl.blocked = t.user_b) OR (bl.blocker = t.user_b AND bl.blocked = t.user_a))`;
async function loadThread(id, uid) {
  const { rows } = await q(`${THREAD_SQL} AND t.id = $2`, [uid, id]);
  return rows[0] || null;
}
function threadOut(t, uid) {
  uid = String(uid);
  const iA = String(t.user_a) === uid;
  const me = iA ? "a" : "b", them = iA ? "b" : "a";
  const both = t.reveal_a && t.reveal_b;
  return {
    id: Number(t.id),
    other: {
      id: Number(t[`user_${them}`]),
      handle: t[`handle_${them}`] || "Someone who left",
      self: t[`loc_${them}`] ? { loc: t[`loc_${them}`], age: t[`age_${them}`], sign: t[`sign_${them}`], time: t[`time_${them}`] } : null,
    },
    iRevealed: t[`reveal_${me}`],
    theyRevealed: t[`reveal_${them}`],
    theirContact: both ? t[`contact_${them}`] || "" : null,
    myContact: both ? t[`contact_${me}`] || "" : null,
    unread: t.last_from != null && String(t.last_from) !== uid && Number(t.last_msg_id) > Number(t[`read_${me}`]),
    preview: t.preview,
    lastFromMe: String(t.last_from) === uid,
    lastAt: t.last_at,
    startedByMe: String(t.started_by) === uid,
  };
}

app.get("/api/threads", wrap(async (req, res) => {
  const u = needAdult(req);
  const { rows } = await q(`${THREAD_SQL} ORDER BY t.last_at DESC LIMIT 200`, [u.id]);
  res.json({ threads: rows.map((t) => threadOut(t, u.id)) });
}));

app.post("/api/threads", wrap(async (req, res) => {
  const u = needAdult(req);
  const other = Number(req.body.userId);
  if (!Number.isSafeInteger(other) || other === Number(u.id)) throw bad("Pick someone to message.");
  if (!(await getProfile(u.id))) throw bad("Save your card first.");
  const op = await getProfile(other);
  if (!op || (await blockedBetween(u.id, other))) throw new HttpError(404, "That person isn't available.");
  const [a, b] = [Number(u.id), other].sort((x, y) => x - y);
  const existing = (await q(`SELECT id FROM threads WHERE user_a=$1 AND user_b=$2`, [a, b])).rows[0];
  if (existing) return res.json({ thread: threadOut(await loadThread(existing.id, u.id), u.id) });
  rl(`newthread:${u.id}`, 25, 86400_000, "You've started a lot of chats today. Try again tomorrow.");
  rl(`newthread-burst:${u.id}`, 6, 600_000, "Easy there. Wait a few minutes before starting more chats.");
  const { rows } = await q(
    `INSERT INTO threads (user_a, user_b, started_by) VALUES ($1,$2,$3)
     ON CONFLICT (user_a, user_b) DO UPDATE SET user_a = EXCLUDED.user_a RETURNING id`,
    [a, b, u.id]
  );
  const t = await loadThread(rows[0].id, u.id);
  A.track("thread", req, { userId: u.id });
  pushThread(t);
  res.json({ thread: threadOut(t, u.id) });
}));

async function threadForUser(req) {
  const u = needAdult(req);
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) throw new HttpError(404, "Chat not found.");
  const t = await loadThread(id, u.id);
  if (!t) throw new HttpError(404, "Chat not found.");
  return { u, t };
}
const msgOut = (m) => ({
  id: Number(m.id), from: Number(m.from_id), kind: m.kind, text: m.body,
  title: m.song_title, artist: m.song_artist, url: m.song_url, at: m.created_at,
});

app.get("/api/threads/:id/messages", wrap(async (req, res) => {
  const { t } = await threadForUser(req);
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const { rows } = await q(
    `SELECT * FROM messages WHERE thread_id = $1 AND id < $2 ORDER BY id DESC LIMIT 100`, [t.id, before]
  );
  res.json({ messages: rows.reverse().map(msgOut) });
}));

const MUSIC_HOSTS = ["open.spotify.com", "spotify.link", "music.apple.com", "music.youtube.com", "www.youtube.com", "youtube.com", "youtu.be", "soundcloud.com", "on.soundcloud.com", "tidal.com", "listen.tidal.com", "deezer.page.link", "www.deezer.com"];
function musicUrl(raw) {
  const s = str(raw, 300, { name: "Link" });
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { throw bad("That link doesn't look right."); }
  if (u.protocol !== "https:" || !MUSIC_HOSTS.includes(u.hostname)) throw bad("Links must be from Spotify, Apple Music, YouTube, SoundCloud, Tidal or Deezer.");
  return u.toString();
}

app.post("/api/threads/:id/messages", wrap(async (req, res) => {
  const { u, t } = await threadForUser(req);
  rl(`msg:${u.id}`, 20, 60_000, "You're sending messages very fast. Wait a moment.");
  rl(`msg-day:${u.id}`, 1500, 86400_000, "Daily message limit reached. Try again tomorrow.");
  // Until the other person replies, the starter can send at most 3 messages (no spamming strangers).
  if (String(t.started_by) === String(u.id)) {
    const { rows } = await q(`SELECT count(*)::int AS n, count(*) FILTER (WHERE from_id <> $2)::int AS theirs FROM messages WHERE thread_id = $1`, [t.id, u.id]);
    if (rows[0].theirs === 0 && rows[0].n >= 3) throw new HttpError(429, "Wait for a reply before sending more.");
  }
  const kind = req.body.kind === "song" ? "song" : "text";
  let m;
  if (kind === "text") {
    const body = str(req.body.text, 1000, { required: true, name: "Message" });
    m = (await q(`INSERT INTO messages (thread_id, from_id, kind, body) VALUES ($1,$2,'text',$3) RETURNING *`, [t.id, u.id, body])).rows[0];
  } else {
    const title = str(req.body.title, 100, { required: true, name: "Song title" });
    const artist = str(req.body.artist, 80, { name: "Artist" });
    const url = musicUrl(req.body.url);
    m = (await q(`INSERT INTO messages (thread_id, from_id, kind, song_title, song_artist, song_url) VALUES ($1,$2,'song',$3,$4,$5) RETURNING *`, [t.id, u.id, title, artist, url])).rows[0];
  }
  const preview = kind === "song" ? `🎵 ${m.song_title}` : m.body.slice(0, 80);
  const side = String(t.user_a) === String(u.id) ? "a" : "b";
  await q(`UPDATE threads SET last_msg_id=$2, last_from=$3, preview=$4, last_at=now(), read_${side}=$2 WHERE id=$1`, [t.id, m.id, u.id, preview]);
  const out = msgOut(m);
  A.track(kind === "song" ? "song" : "message", req, { userId: u.id });
  sendTo([t.user_a, t.user_b], { type: "message", threadId: Number(t.id), message: out });
  pushThread(await loadThread(t.id, u.id));
  res.json({ message: out });
}));

app.post("/api/threads/:id/read", wrap(async (req, res) => {
  const { u, t } = await threadForUser(req);
  const side = String(t.user_a) === String(u.id) ? "a" : "b";
  await q(`UPDATE threads SET read_${side} = GREATEST(read_${side}, last_msg_id) WHERE id = $1`, [t.id]);
  res.json({ ok: true });
}));

app.post("/api/threads/:id/reveal", wrap(async (req, res) => {
  const { u, t } = await threadForUser(req);
  const me = await getProfile(u.id);
  if (!me || !me.contact) throw bad("Add a private contact on your card first, so there's something to share.");
  const side = String(t.user_a) === String(u.id) ? "a" : "b";
  const on = req.body.reveal !== false;
  await q(`UPDATE threads SET reveal_${side} = $2 WHERE id = $1 AND NOT (reveal_a AND reveal_b)`, [t.id, on]);
  const t2 = await loadThread(t.id, u.id);
  if (t2.reveal_a && t2.reveal_b && !(t.reveal_a && t.reveal_b)) A.track("reveal", req, { userId: u.id });
  pushThread(t2);
  res.json({ thread: threadOut(t2, u.id) });
}));

// ---------- safety ----------
app.post("/api/block", wrap(async (req, res) => {
  const u = needUser(req);
  const other = Number(req.body.userId);
  if (!Number.isSafeInteger(other) || other === Number(u.id)) throw bad("Pick someone to block.");
  await q(`INSERT INTO blocks (blocker, blocked) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM users WHERE id=$2) ON CONFLICT DO NOTHING`, [u.id, other]);
  sendTo([u.id, other], { type: "refresh" });
  res.json({ ok: true });
}));

const REASONS = ["spam", "harassment", "underage", "impersonation", "inappropriate", "other"];
app.post("/api/report", wrap(async (req, res) => {
  const u = needUser(req);
  rl(`report:${u.id}`, 20, 86400_000);
  const other = Number(req.body.userId);
  if (!Number.isSafeInteger(other) || other === Number(u.id)) throw bad("Pick someone to report.");
  const reason = REASONS.includes(req.body.reason) ? req.body.reason : "other";
  const det = str(req.body.details, 1000, { name: "Details" });
  const threadId = Number(req.body.threadId) || null;
  await q(`INSERT INTO reports (reporter, reported, thread_id, reason, details) VALUES ($1,$2,$3,$4,$5)`, [u.id, other, threadId, reason, det]);
  await q(`INSERT INTO blocks (blocker, blocked) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM users WHERE id=$2) ON CONFLICT DO NOTHING`, [u.id, other]);
  sendTo([u.id, other], { type: "refresh" });
  res.json({ ok: true });
}));

// ---------- group rooms (one per top artist) ----------
// You can join the room for any artist on your card. Nicknames only, blocks apply both ways.
const MUSIC_LINK = /^https?:\/\/(open\.spotify\.com|spotify\.link|music\.apple\.com|(www\.|music\.)?youtube\.com|youtu\.be|soundcloud\.com)\//i;
async function myRooms(u) {
  const p = await getProfile(u.id);
  if (!p) throw new HttpError(400, "Save your card first.");
  const rooms = []; const seen = new Set();
  (p.artists || []).forEach((name) => { const key = M.norm(name); if (key && !seen.has(key)) { seen.add(key); rooms.push({ key, name }); } });
  return { p, rooms };
}
async function roomFor(req) {
  const u = needAdult(req);
  const { rooms } = await myRooms(u);
  const room = rooms.find((r) => r.key === String(req.params.key || ""));
  if (!room) throw new HttpError(403, "Add this artist to your card to join the room.");
  return { u, room };
}
const BLOCK_SQL = (a, b) => `NOT EXISTS (SELECT 1 FROM blocks bl WHERE (bl.blocker = ${a} AND bl.blocked = ${b}) OR (bl.blocker = ${b} AND bl.blocked = ${a}))`;
function roomMsgOut(r) { return { id: Number(r.id), from: Number(r.from_id), handle: r.handle || "someone", text: r.body, at: r.created_at }; }

app.get("/api/rooms", wrap(async (req, res) => {
  const u = needAdult(req);
  const { rooms } = await myRooms(u);
  if (!rooms.length) return res.json({ rooms: [] });
  const keys = rooms.map((r) => r.key);
  const members = await q(`SELECT k AS key, count(*)::int AS n FROM unnest($1::text[]) k JOIN profiles p ON p.artists_norm @> ARRAY[k]
    JOIN users us ON us.id = p.user_id AND NOT us.banned GROUP BY k`, [keys]);
  const last = await q(`SELECT DISTINCT ON (m.room) m.room, m.id, m.from_id, m.body, m.created_at, pr.handle,
      (SELECT count(*) FROM room_messages x WHERE x.room = m.room AND x.created_at > now() - interval '24 hours')::int AS today
    FROM room_messages m LEFT JOIN profiles pr ON pr.user_id = m.from_id
    WHERE m.room = ANY($1) AND ${BLOCK_SQL("$2::bigint", "m.from_id")}
    ORDER BY m.room, m.id DESC`, [keys, u.id]);
  const M1 = Object.fromEntries(members.rows.map((r) => [r.key, r.n])), L = Object.fromEntries(last.rows.map((r) => [r.room, r]));
  res.json({ rooms: rooms.map((r) => ({ ...r, members: M1[r.key] || 1, today: L[r.key]?.today || 0, last: L[r.key] ? roomMsgOut(L[r.key]) : null }))
    .sort((a, b) => (b.last ? new Date(b.last.at) : 0) - (a.last ? new Date(a.last.at) : 0) || b.members - a.members) });
}));
app.get("/api/rooms/:key/messages", wrap(async (req, res) => {
  const { u, room } = await roomFor(req);
  const { rows } = await q(`SELECT m.*, pr.handle FROM room_messages m LEFT JOIN profiles pr ON pr.user_id = m.from_id
    JOIN users us ON us.id = m.from_id AND NOT us.banned
    WHERE m.room = $1 AND ${BLOCK_SQL("$2::bigint", "m.from_id")} ORDER BY m.id DESC LIMIT 80`, [room.key, u.id]);
  res.json({ room, messages: rows.reverse().map(roomMsgOut) });
}));
app.post("/api/rooms/:key/messages", wrap(async (req, res) => {
  const { u, room } = await roomFor(req);
  rl(`room:${u.id}`, 12, 60_000, "You're sending messages fast. Wait a few seconds.");
  rl(`roomday:${u.id}`, 300, 86400_000, "That's a lot of room messages today. Try again tomorrow.");
  const body = str(req.body.text, 500, { required: true, name: "Message" });
  const links = body.match(/https?:\/\/\S+/gi) || [];
  if (links.some((l) => !MUSIC_LINK.test(l))) throw bad("Only music links (Spotify, Apple Music, YouTube, SoundCloud) are allowed in rooms.");
  const { rows } = await q(`INSERT INTO room_messages (room, from_id, body) VALUES ($1,$2,$3) RETURNING *`, [room.key, u.id, body]);
  const p = await getProfile(u.id);
  const msg = roomMsgOut({ ...rows[0], handle: p && p.handle });
  A.track("room", req, { userId: u.id });
  const online = [...sockets.keys()];
  if (online.length) {
    const who = await q(`SELECT p.user_id FROM profiles p WHERE p.artists_norm @> ARRAY[$1] AND p.user_id = ANY($2::bigint[])
      AND ${BLOCK_SQL("p.user_id", "$3::bigint")}`, [room.key, online, u.id]);
    sendTo(who.rows.map((r) => r.user_id), { type: "room", room: room.key, message: msg });
  }
  res.json({ message: msg });
}));

// ---------- taste circles ----------
// Small groups (up to 8) of people with overlapping top artists/genre. One active circle per person.
const CIRCLE_MAX = 8;
async function activeCircleId(uid) {
  const { rows } = await q(`SELECT circle_id FROM circle_members WHERE user_id = $1 AND left_at IS NULL ORDER BY joined_at DESC LIMIT 1`, [uid]);
  return rows[0] ? Number(rows[0].circle_id) : null;
}
async function circleOut(cid, uid) {
  const { rows } = await q(`SELECT cm.user_id, cm.revealed, p.handle, p.artists, p.artists_norm, p.genre, p.contact
    FROM circle_members cm JOIN profiles p ON p.user_id = cm.user_id JOIN users us ON us.id = cm.user_id AND NOT us.banned
    WHERE cm.circle_id = $1 AND cm.left_at IS NULL ORDER BY cm.joined_at`, [cid]);
  const blocked = new Set((await q(`SELECT blocked AS x FROM blocks WHERE blocker = $1 UNION SELECT blocker FROM blocks WHERE blocked = $1`, [uid])).rows.map((r) => String(r.x)));
  const me = rows.find((r) => String(r.user_id) === String(uid));
  const counts = {}, names = {};
  for (const r of rows) (r.artists || []).forEach((a) => { const k = M.norm(a); counts[k] = (counts[k] || 0) + 1; names[k] = names[k] || a; });
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).filter(([, n]) => n > 1 || rows.length === 1).slice(0, 3).map(([k]) => names[k]);
  const mine = new Set((me && me.artists_norm) || []);
  return {
    id: cid, max: CIRCLE_MAX, top,
    iRevealed: !!(me && me.revealed),
    members: rows.map((r) => ({
      id: Number(r.user_id), handle: r.handle, me: String(r.user_id) === String(uid), blocked: blocked.has(String(r.user_id)),
      shared: (r.artists || []).filter((a) => mine.has(M.norm(a))).slice(0, 4),
      revealed: r.revealed, contact: r.revealed && me && me.revealed && String(r.user_id) !== String(uid) ? r.contact || "" : undefined,
    })),
  };
}
function circleMembersOnline(cid) { return q(`SELECT user_id FROM circle_members WHERE circle_id = $1 AND left_at IS NULL`, [cid]).then((r) => r.rows.map((x) => x.user_id)); }
function circleMsgOut(r) { return { id: Number(r.id), from: Number(r.from_id), handle: r.handle || "someone", kind: r.kind, text: r.body, title: r.song_title, artist: r.song_artist, url: r.song_url, at: r.created_at }; }

app.get("/api/circle", wrap(async (req, res) => {
  const u = needAdult(req);
  const cid = await activeCircleId(u.id);
  res.json({ circle: cid ? await circleOut(cid, u.id) : null });
}));
app.post("/api/circle/join", wrap(async (req, res) => {
  const u = needAdult(req);
  const me = await getProfile(u.id);
  if (!me) throw bad("Save your card first.");
  if (await activeCircleId(u.id)) throw bad("You're already in a circle. Leave it first to join another.");
  rl(`circlejoin:${u.id}`, 6, 86400_000, "You've switched circles a lot today. Try again tomorrow.");
  const invite = Number(req.body && req.body.invite) || null;
  // Candidate open circles: not full, no blocks either way, not one I left.
  const { rows } = await q(`
    SELECT c.id, count(DISTINCT cm.user_id)::int AS n,
      array_agg(DISTINCT a) FILTER (WHERE a IS NOT NULL) AS artists,
      array_agg(DISTINCT lower(p.genre)) FILTER (WHERE p.genre <> '') AS genres
    FROM circles c
    JOIN circle_members cm ON cm.circle_id = c.id AND cm.left_at IS NULL
    JOIN users us ON us.id = cm.user_id AND NOT us.banned
    JOIN profiles p ON p.user_id = cm.user_id
    LEFT JOIN LATERAL unnest(p.artists_norm) a ON true
    WHERE NOT EXISTS (SELECT 1 FROM circle_members x WHERE x.circle_id = c.id AND x.user_id = $1)
      AND NOT EXISTS (SELECT 1 FROM circle_members x JOIN blocks b ON (b.blocker = $1 AND b.blocked = x.user_id) OR (b.blocked = $1 AND b.blocker = x.user_id)
                      WHERE x.circle_id = c.id AND x.left_at IS NULL)
      ${invite ? "AND c.id = $2" : ""}
    GROUP BY c.id HAVING count(DISTINCT cm.user_id) < ${CIRCLE_MAX}`, invite ? [u.id, invite] : [u.id]);
  const mine = new Set(me.artists_norm || []), g = (me.genre || "").toLowerCase();
  let best = null, bestScore = 0;
  for (const c of rows) {
    const shared = (c.artists || []).filter((a) => mine.has(a)).length;
    const score = invite ? 1 : shared * 10 + ((g && (c.genres || []).includes(g)) ? 4 : 0) + c.n;
    if ((invite || shared > 0 || (g && (c.genres || []).includes(g))) && score > bestScore) { best = c; bestScore = score; }
  }
  if (invite && !best) throw bad("That circle is full or no longer open. We'll find you another one.");
  let cid = best ? Number(best.id) : Number((await q(`INSERT INTO circles DEFAULT VALUES RETURNING id`)).rows[0].id);
  await q(`INSERT INTO circle_members (circle_id, user_id) VALUES ($1,$2) ON CONFLICT (circle_id, user_id) DO UPDATE SET left_at = NULL, joined_at = now()`, [cid, u.id]);
  A.track("circle", req, { userId: u.id, path: best ? "joined" : "started" });
  sendTo(await circleMembersOnline(cid), { type: "circle" });
  res.json({ circle: await circleOut(cid, u.id) });
}));
async function myCircle(req) {
  const u = needAdult(req);
  const cid = await activeCircleId(u.id);
  if (!cid) throw new HttpError(404, "You're not in a circle.");
  return { u, cid };
}
app.post("/api/circle/leave", wrap(async (req, res) => {
  const { u, cid } = await myCircle(req);
  await q(`UPDATE circle_members SET left_at = now(), revealed = false WHERE circle_id = $1 AND user_id = $2`, [cid, u.id]);
  sendTo(await circleMembersOnline(cid), { type: "circle" });
  res.json({ ok: true });
}));
app.post("/api/circle/reveal", wrap(async (req, res) => {
  const { u, cid } = await myCircle(req);
  const on = !!req.body.reveal;
  if (on) { const p = await getProfile(u.id); if (!p || !p.contact) throw bad("Add a private contact on your card first."); }
  await q(`UPDATE circle_members SET revealed = $3 WHERE circle_id = $1 AND user_id = $2`, [cid, u.id, on]);
  sendTo(await circleMembersOnline(cid), { type: "circle" });
  res.json({ circle: await circleOut(cid, u.id) });
}));
app.get("/api/circle/messages", wrap(async (req, res) => {
  const { u, cid } = await myCircle(req);
  const { rows } = await q(`SELECT m.*, p.handle FROM circle_messages m LEFT JOIN profiles p ON p.user_id = m.from_id
    JOIN users us ON us.id = m.from_id AND NOT us.banned
    WHERE m.circle_id = $1 AND ${BLOCK_SQL("$2::bigint", "m.from_id")} ORDER BY m.id DESC LIMIT 150`, [cid, u.id]);
  res.json({ messages: rows.reverse().map(circleMsgOut) });
}));
app.post("/api/circle/messages", wrap(async (req, res) => {
  const { u, cid } = await myCircle(req);
  rl(`circlemsg:${u.id}`, 15, 60_000, "You're sending messages fast. Wait a few seconds.");
  rl(`circlemsgday:${u.id}`, 600, 86400_000, "Daily message limit reached. Try again tomorrow.");
  const kind = req.body.kind === "song" ? "song" : "text";
  let vals;
  if (kind === "song") {
    const title = str(req.body.title, 100, { required: true, name: "Song title" });
    vals = [cid, u.id, "song", "", title, str(req.body.artist, 80, { name: "Artist" }), musicUrl(req.body.url) || null];
  } else {
    const body = str(req.body.text, 1000, { required: true, name: "Message" });
    if ((body.match(/https?:\/\/\S+/gi) || []).some((l) => !MUSIC_LINK.test(l))) throw bad("Only music links are allowed in circles. Use “Add a song” for tracks.");
    vals = [cid, u.id, "text", body, null, null, null];
  }
  const { rows } = await q(`INSERT INTO circle_messages (circle_id, from_id, kind, body, song_title, song_artist, song_url) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, vals);
  const p = await getProfile(u.id);
  const msg = circleMsgOut({ ...rows[0], handle: p && p.handle });
  A.track(kind === "song" ? "circle_song" : "circle_msg", req, { userId: u.id });
  const members = await circleMembersOnline(cid);
  const ok = (await q(`SELECT x AS id FROM unnest($1::bigint[]) x WHERE ${BLOCK_SQL("x", "$2::bigint")}`, [members, u.id])).rows.map((r) => r.id);
  sendTo(ok, { type: "circlemsg", circle: cid, message: msg });
  res.json({ message: msg });
}));

// ---------- film and book shelves (Letterboxd / Goodreads) ----------
const SH = require("./shelves");
function shelfKind(req) {
  const k = req.params.kind;
  if (!SH.KINDS.includes(k)) throw new HttpError(404, "Not found");
  return k;
}
const shelfOut = (r) => r ? { items: r.items, source: r.source, updatedAt: r.updated_at } : null;

app.get("/api/shelves", wrap(async (req, res) => {
  const u = needAdult(req);
  const { rows } = await q(`SELECT * FROM shelves WHERE user_id = $1`, [u.id]);
  const out = {}; for (const k of SH.KINDS) out[k] = shelfOut(rows.find((r) => r.kind === k));
  res.json(out);
}));

app.put("/api/shelves/:kind", wrap(async (req, res) => {
  const u = needAdult(req);
  const kind = shelfKind(req);
  rl(`shelf:${u.id}`, 40, 3600_000);
  if (!(await getProfile(u.id))) throw bad("Save your card first so people have a nickname to say hi to.");
  const raw = Array.isArray(req.body.items) ? req.body.items.slice(0, 200) : [];
  const items = SH.cleanItems(raw.map((x) => typeof x === "string" ? x.slice(0, 200) : x && { t: String(x.t || "").slice(0, 120), by: String(x.by || "").slice(0, 60) }), kind);
  const source = ["screenshot", "import", "typed"].includes(req.body.source) ? req.body.source : "typed";
  if (!items.length) {
    await q(`DELETE FROM shelves WHERE user_id = $1 AND kind = $2`, [u.id, kind]);
    return res.json({ shelf: null });
  }
  const isNew = !(await q(`SELECT 1 FROM shelves WHERE user_id = $1 AND kind = $2`, [u.id, kind])).rows.length;
  const { rows } = await q(
    `INSERT INTO shelves (user_id, kind, items, items_norm, source, updated_at) VALUES ($1,$2,$3,$4,$5, now())
     ON CONFLICT (user_id, kind) DO UPDATE SET items=$3, items_norm=$4, source=$5, updated_at=now() RETURNING *`,
    [u.id, kind, JSON.stringify(items.map(({ t, by }) => ({ t, by }))), items.map((x) => x.k), source]
  );
  if (isNew) A.track("shelf_" + kind, req, { userId: u.id, path: source });
  res.json({ shelf: shelfOut(rows[0]) });
}));

// Screenshot of a Letterboxd / Goodreads screen -> candidate titles for the person to check. Nothing is stored.
app.post("/api/shelves/:kind/ocr", express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: "3mb" }), wrap(async (req, res) => {
  const u = needAdult(req);
  const kind = shelfKind(req);
  if (!limit(`shelfocr:${u.id}`, 20, 60 * 60_000)) throw new HttpError(429, "Too many uploads. Type the titles in instead.");
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw bad("Upload a PNG or JPEG screenshot.");
  const { readText } = require("./ocr");
  let text;
  try { text = await Promise.race([readText(req.body), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 25000))]); }
  catch (e) { console.error("shelf ocr", e.message); throw new HttpError(502, "Couldn't read that image. Type the titles in instead."); }
  const items = SH.parseShot(text, kind);
  A.track("shelf_ocr", req, { userId: u.id, path: `${kind}:${items.length}` });
  res.json({ items });
}));

// Public Letterboxd diary feed or Goodreads "read" shelf feed -> titles for the person to check.
app.post("/api/shelves/:kind/import", wrap(async (req, res) => {
  const u = needAdult(req);
  const kind = shelfKind(req);
  rl(`shelfimport:${u.id}`, 10, 3600_000, "Too many imports. Try again in an hour.");
  const who = str(req.body.from, 200, { required: true, name: kind === "film" ? "Letterboxd username" : "Goodreads link" });
  let items;
  try { items = await SH.importFeed(kind, who); }
  catch (e) { throw new HttpError(e.status || 502, e.message); }
  A.track("shelf_import", req, { userId: u.id, path: `${kind}:${items.length}` });
  if (!items.length) throw bad(kind === "film" ? "That profile has no diary entries yet. Try a screenshot of your favorites." : "That shelf is empty or private. Try a screenshot instead.");
  res.json({ items });
}));

// Film twins / book twins: people who loved the same titles, rare titles counting most.
app.get("/api/shelves/:kind/matches", wrap(async (req, res) => {
  const u = needAdult(req);
  const kind = shelfKind(req);
  rl(`shelfmatch:${u.id}`, 60, 60_000);
  const mine = (await q(`SELECT * FROM shelves WHERE user_id = $1 AND kind = $2`, [u.id, kind])).rows[0];
  if (!mine) return res.json({ matches: [], total: 0 });
  const total = (await q(`SELECT count(*)::int AS n FROM shelves WHERE kind = $1`, [kind])).rows[0].n;
  const { rows } = await q(
    `SELECT s.items, s.items_norm, p.*
       FROM shelves s JOIN profiles p ON p.user_id = s.user_id
      WHERE s.kind = $2 AND s.user_id <> $1 AND s.items_norm && $3 AND ${NOT_BLOCKED}
      ORDER BY (SELECT count(*) FROM unnest(s.items_norm) x WHERE x = ANY($3)) DESC, s.updated_at DESC
      LIMIT 200`,
    [u.id, kind, mine.items_norm]
  );
  const df = new Map((await q(
    `SELECT x, count(*)::int AS n FROM shelves s, unnest(s.items_norm) x WHERE s.kind = $1 AND x = ANY($2) GROUP BY x`,
    [kind, mine.items_norm]
  )).rows.map((r) => [r.x, r.n]));
  const list = [];
  for (const r of rows) {
    const sc = SH.score(mine.items_norm, r.items_norm, df);
    if (!sc) continue;
    const keys = new Set(sc.shared);
    const shared = r.items.filter((it, i) => keys.has(r.items_norm[i])).map((it) => it.t);
    list.push({ profile: profileOut(r), shared, sharedCount: sc.shared.length, theirCount: r.items_norm.length, taste: sc.pct, w: sc.weight });
  }
  list.sort((a, b) => (b.w - a.w) || (b.taste - a.taste));
  res.json({ matches: list.slice(0, 40).map(({ w, ...x }) => x), total });
}));

// ---------- admin ----------
function needAdmin(req) {
  const u = needUser(req);
  if (!isAdmin(u)) throw new HttpError(404, "Not found");
  return u;
}
// One-off "share your card" email to card owners who haven't been emailed yet.
const NUDGE_SQL = `FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.share_nudged_at IS NULL AND p.self_loc IS NOT NULL AND NOT u.banned`;
let nudgeRunning = false;
app.get("/api/admin/share-nudge", wrap(async (req, res) => {
  needAdmin(req);
  const { rows } = await q(`SELECT count(*)::int AS n ${NUDGE_SQL}`);
  res.json({ pending: rows[0].n, running: nudgeRunning, emailReady: emailConfigured() });
}));
app.post("/api/admin/share-nudge/test", wrap(async (req, res) => {
  needAdmin(req);
  if (!emailConfigured()) throw new HttpError(400, "Email isn't set up.");
  const to = String(req.body?.to || "").trim().toLowerCase();
  const as = String(req.body?.as || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new HttpError(400, "Enter a valid email to send the test to.");
  let handle = null;
  if (as) {
    const { rows } = await q(`SELECT p.handle FROM users u JOIN profiles p ON p.user_id = u.id WHERE lower(u.email) = $1`, [as]);
    if (!rows.length) throw new HttpError(404, "No card found for that user's email.");
    handle = rows[0].handle;
  }
  try { await sendShareNudge(to, handle, `${APP_URL}/?share=1&s=email-share`); }
  catch (e) { console.error("test nudge", e.message); throw new HttpError(502, "Couldn't send the test email."); }
  res.json({ ok: true, handle });
}));
app.post("/api/admin/share-nudge", wrap(async (req, res) => {
  needAdmin(req);
  if (!emailConfigured()) throw new HttpError(400, "Email isn't set up.");
  if (nudgeRunning) throw new HttpError(409, "Already sending.");
  const { rows } = await q(`SELECT p.user_id, u.email, p.handle ${NUDGE_SQL} ORDER BY p.user_id`);
  nudgeRunning = true;
  res.json({ queued: rows.length });
  const link = `${APP_URL}/?share=1&s=email-share`;
  let sent = 0, failed = 0;
  for (const r of rows) {
    try {
      const claim = await q(`UPDATE profiles SET share_nudged_at = now() WHERE user_id = $1 AND share_nudged_at IS NULL RETURNING 1`, [r.user_id]);
      if (!claim.rowCount) continue;
      await sendShareNudge(r.email, r.handle, link); sent++;
    } catch (e) { failed++; console.error("share nudge", e.message); await q(`UPDATE profiles SET share_nudged_at = NULL WHERE user_id = $1`, [r.user_id]).catch(() => {}); }
    await new Promise((ok) => setTimeout(ok, 600));
  }
  nudgeRunning = false;
  console.log(`share nudge done: ${sent} sent, ${failed} failed`);
}));
app.get("/api/admin/reports", wrap(async (req, res) => {
  needAdmin(req);
  const { rows } = await q(
    `SELECT r.*, ru.email AS reported_email, ru.banned AS reported_banned, p.handle AS reported_handle,
            (SELECT count(*) FROM reports r2 WHERE r2.reported = r.reported)::int AS times_reported
       FROM reports r LEFT JOIN users ru ON ru.id = r.reported LEFT JOIN profiles p ON p.user_id = r.reported
      WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 200`
  );
  const stats = (await q(`SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM profiles)::int AS cards,
      (SELECT count(*) FROM threads)::int AS chats, (SELECT count(*) FROM messages)::int AS messages,
      (SELECT count(*) FROM threads WHERE reveal_a AND reveal_b)::int AS reveals`)).rows[0];
  res.json({ reports: rows, stats });
}));
app.get("/api/admin/users", wrap(async (req, res) => {
  needAdmin(req);
  const { rows } = await q(
    `SELECT u.id, u.email, u.created_at, u.adult_confirmed_at IS NOT NULL AS adult, u.banned,
            p.handle, p.self_loc, p.self_age, p.self_sign, p.self_time, p.twin_loc, p.twin_age, p.twin_sign, p.twin_time,
            p.artists, p.genre, p.updated_at AS card_updated,
            (SELECT count(*) FROM threads t WHERE t.user_a = u.id OR t.user_b = u.id)::int AS chats,
            (SELECT count(*) FROM messages m WHERE m.from_id = u.id)::int AS messages_sent,
            (SELECT max(at) FROM events e WHERE e.user_id = u.id) AS last_active
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id
      ORDER BY u.created_at DESC LIMIT 5000`);
  res.json({ users: rows });
}));
app.get("/api/admin/analytics", wrap(async (req, res) => {
  needAdmin(req);
  res.json(await A.report(req.query.days));
}));
app.post("/api/admin/reports/:id", wrap(async (req, res) => {
  needAdmin(req);
  const action = req.body.action;
  const r = (await q(`SELECT * FROM reports WHERE id = $1`, [Number(req.params.id)])).rows[0];
  if (!r) throw new HttpError(404, "Report not found");
  if (action === "ban" && r.reported) {
    await q(`UPDATE users SET banned = TRUE WHERE id = $1`, [r.reported]);
    await q(`DELETE FROM sessions WHERE user_id = $1`, [r.reported]);
    await q(`UPDATE reports SET status = 'actioned' WHERE reported = $1 AND status = 'open'`, [r.reported]);
    dropUser(r.reported);
  } else {
    await q(`UPDATE reports SET status = 'dismissed' WHERE id = $1`, [r.id]);
  }
  res.json({ ok: true });
}));

app.get("/healthz", wrap(async (req, res) => {
  await q("SELECT 1");
  res.json({ ok: true });
}));

// ---------- static ----------
const fs = require("fs");
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || "";
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const privacyHtml = fs.readFileSync(path.join(__dirname, "public", "privacy.html"), "utf8").replace("{{CONTACT}}",
  CONTACT_EMAIL ? `email <a href="mailto:${escapeHtml(CONTACT_EMAIL)}">${escapeHtml(CONTACT_EMAIL)}</a>.` : "use the Report button, or delete your account from Your card.");
app.get(["/privacy", "/privacy.html", "/terms"], (req, res) => res.type("html").send(privacyHtml));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"], maxAge: 0, setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") }));
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.get("*", (req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(__dirname, "public", "index.html")));

app.use((err, req, res, _next) => {
  if (err instanceof HttpError || err.public) return res.status(err.status || 400).json({ error: err.message });
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "That's too long." });
  if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "Bad request" });
  console.error(err);
  res.status(500).json({ error: "Something went wrong on our side. Try again." });
});

// ---------- websockets ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const sockets = new Map(); // userId -> Set<ws>

server.on("upgrade", async (req, socket, head) => {
  try {
    if (!req.url.startsWith("/ws")) throw new Error("path");
    const origin = req.headers.origin;
    if (PROD && origin && origin !== APP_URL) throw new Error("origin");
    const u = await userFromSid(cookie.parse(req.headers.cookie || "")[COOKIE]);
    if (!u || !u.adult_confirmed_at) throw new Error("auth");
    wss.handleUpgrade(req, socket, head, (ws) => {
      const id = String(u.id);
      ws.userId = id;
      ws.isAlive = true;
      if (!sockets.has(id)) sockets.set(id, new Set());
      sockets.get(id).add(ws);
      ws.on("pong", () => { ws.isAlive = true; });
      ws.on("message", () => {}); // client only listens; actions go over HTTP
      ws.on("close", () => {
        const s = sockets.get(id);
        if (s) { s.delete(ws); if (!s.size) sockets.delete(id); }
      });
    });
  } catch {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
  }
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000).unref();

function sendTo(userIds, payload) {
  const data = JSON.stringify(payload);
  for (const uid of userIds) {
    const set = sockets.get(String(uid));
    if (set) for (const ws of set) if (ws.readyState === 1) ws.send(data);
  }
}
function pushThread(t) {
  if (!t) return;
  for (const uid of [t.user_a, t.user_b]) sendTo([uid], { type: "thread", thread: threadOut(t, uid) });
}
function dropUser(uid) {
  const set = sockets.get(String(uid));
  if (set) for (const ws of set) ws.close(4001, "banned");
}

// ---------- boot ----------
migrate()
  .then(() => server.listen(PORT, () => console.log(`Audiotwinie listening on ${PORT} (${APP_URL})`)))
  .catch((e) => { console.error("Migration failed", e); process.exit(1); });

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    server.close();
    for (const ws of wss.clients) ws.close(1012, "restarting");
    pool.end().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
