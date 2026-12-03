// Twin and near-twin scoring. Shared by the server; the browser just renders results.
const SIGNS = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"];
const TIMES = ["Early morning", "Morning", "Afternoon", "Early evening", "Evening", "Late night"];

const norm = (s) => (s || "").toString().normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

function locMatch(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return false;
  return a === b || (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b));
}
// How well someone's own details fit a twin card (0-4).
function fit(card, self) {
  const hits = {
    loc: locMatch(card.loc, self.loc),
    age: Number(card.age) === Number(self.age),
    sign: card.sign === self.sign,
    time: card.time === self.time,
  };
  const score = Object.values(hits).filter(Boolean).length;
  // "Joined Spotify" month is optional; it only counts when both sides gave it.
  if (card.joined && self.joined) hits.joined = card.joined === self.joined;
  return { hits, score };
}
function taste(a, b) {
  const B = new Set(b.artists_norm || []);
  const sharedN = (a.artists_norm || []).filter((x) => B.has(x));
  const union = new Set([...(a.artists_norm || []), ...B]).size || 1;
  const sameGenre = !!norm(a.genre) && norm(a.genre) === norm(b.genre);
  let s = sharedN.length / union;
  if (sameGenre) s = Math.min(1, s + 0.15);
  const shared = (b.artists || []).filter((x) => sharedN.includes(norm(x)));
  return { score: s, shared, genre: sameGenre };
}
const selfOf = (p) => ({ loc: p.self_loc, age: p.self_age, sign: p.self_sign, time: p.self_time, joined: p.self_joined });
const twinOf = (p) => ({ loc: p.twin_loc, age: p.twin_age, sign: p.twin_sign, time: p.twin_time, joined: p.twin_joined });

function rank(me, twinRows, nearRows) {
  const twins = [], near = [], used = new Set();
  for (const p of twinRows) {
    const ab = fit(twinOf(me), selfOf(p)), ba = fit(twinOf(p), selfOf(me));
    if (Math.max(ab.score, ba.score) < 3) continue;
    used.add(String(p.user_id));
    twins.push({ p, ab, ba, t: taste(me, p), mutual: ab.score === 4 && ba.score === 4 });
  }
  const jb = (t) => (t.ab.hits.joined === true) + (t.ba.hits.joined === true) - (t.ab.hits.joined === false) - (t.ba.hits.joined === false);
  twins.sort((x, y) => (y.mutual - x.mutual) || (jb(y) - jb(x)) || ((y.ab.score + y.ba.score) - (x.ab.score + x.ba.score)) || (y.t.score - x.t.score));
  for (const p of nearRows) {
    if (used.has(String(p.user_id))) continue;
    const t = taste(me, p);
    if (t.score > 0) near.push({ p, ab: fit(twinOf(me), selfOf(p)), ba: fit(twinOf(p), selfOf(me)), t, mutual: false });
  }
  near.sort((x, y) => y.t.score - x.t.score);
  return { twins: twins.slice(0, 50), near: near.slice(0, 24) };
}

module.exports = { SIGNS, TIMES, norm, fit, taste, rank };
