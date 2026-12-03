// Film and book "shelves": the titles someone loved this year, from Letterboxd or Goodreads.
// Used to find film twins and book twins. Titles come from a screenshot (OCR), a public feed, or typing.
const { norm } = require("./matching");

const KINDS = ["film", "book"];
const MAX_ITEMS = 40;

// Matching key for a title: lowercase, no accents, no year, no series "(…, #1)", no subtitle, no leading article.
// Subtitles are dropped for books only ("Dune: Part Two" is its own film).
function key(title, kind) {
  let s = String(title || "").replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
  if (kind === "book") s = s.split(/\s[:–—-]\s|:\s/)[0];
  s = norm(s).replace(/ (19|20)\d\d$/, "").trim();
  s = s.replace(/^(the|a|an) /, "");
  return s.length >= 2 ? s : "";
}

// "Title · by" (by = author for books, year for films). Accepts "Title - Author", "Title by Author", "Title (2023)".
function parseItem(raw, kind) {
  let s = String(raw || "").replace(/[★☆½]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  let by = "";
  const dot = s.split(/\s+[·•|]\s+/);
  if (dot.length > 1) { s = dot[0]; by = dot.slice(1).join(" "); }
  else if (kind === "book") {
    const m = s.match(/^(.+?)\s+(?:by|-|–|—)\s+(.+)$/i);
    if (m) { s = m[1]; by = m[2]; }
  }
  if (kind === "film") {
    const y = s.match(/^(.+?)\s*\(?(19\d\d|20[0-2]\d)\)?$/);
    if (y && y[1].length >= 1) { s = y[1]; by = by || y[2]; }
  }
  s = s.trim().slice(0, 100); by = by.trim().slice(0, 60);
  const k = key(s, kind);
  if (!k) return null;
  return { t: s, by, k };
}

function cleanItems(list, kind) {
  const out = [], seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const it = typeof raw === "object" && raw ? parseItem(raw.by ? `${raw.t} · ${raw.by}` : raw.t, kind) : parseItem(raw, kind);
    if (!it || seen.has(it.k)) continue;
    seen.add(it.k); out.push(it);
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

// ---------- screenshots ----------
// Words that show up on Letterboxd / Goodreads screens but are never titles.
const UI = /^(letterboxd|goodreads|year in (review|books)|my year in books|\d{4} year in (review|books)|films?|movies?|books?|pages?|diary|reviews?|lists?|likes?|watchlist|watched|rated|ratings?|favou?rite films?|recent activity|popular|activity|members?|followers?|following|network|profile|home|search|share|edit|more|see all|view all|want to read|currently reading|read|to-read|shelves|my books|stats|challenge|reading challenge|you read|you watched|total|average|shortest|longest|most popular|least popular|highest rated|lowest rated|first review|last review|hours?|minutes?|days?|ago|by|and|of|the|top|new|pro|patron|sign in|log in|create account|menu|settings|notifications|discover|browse|community|genres?|countries|languages|directors?|actors?|authors?)$/i;

function parseShot(text, kind) {
  const lines = String(text || "").split(/\n+/).map((l) => l.replace(/[|_~`"“”‘’®©»«<>{}]/g, "").replace(/\s+/g, " ").trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    if (!l) continue;
    // Goodreads list rows: "by Sally Rooney" belongs to the line above.
    const byLine = l.match(/^by\s+(.+)$/i);
    if (byLine) { if (out.length && !out[out.length - 1].by) out[out.length - 1].by = byLine[1].replace(/[^\p{L}\p{N} .,'-]/gu, "").trim().slice(0, 60); continue; }
    // Star ratings often come out of OCR as "% %k x2": cut the line at the first symbol-led token.
    l = l.replace(/\s+[%*#★☆½+=^~»•·][\s\S]*$/, "").replace(/[★☆½]+/g, " ").replace(/\b\d(\.\d\d?)?\s*(avg rating|stars?)\b.*$/i, "").replace(/\s+/g, " ").trim();
    const letters = (l.match(/\p{L}/gu) || []).length;
    if (letters < 2 || l.length > 70) continue;
    if (letters / l.length < 0.5) continue;                       // mostly numbers or symbols
    if (UI.test(l.replace(/[^\p{L}\p{N} -]/gu, "").trim())) continue;
    if (/\b(read|watched|pages|films|books|reviews|hours|minutes|rating|followers|following)\b.*\d|\d.*\b(read|watched|pages|films|books|reviews|hours|minutes|ratings?|followers|following)\b/i.test(l)) continue;
    if (/^(you|your|in \d{4}|this year|this month|joined|member since|shelved|date (read|added))\b/i.test(l)) continue;
    if (/https?:|www\.|\.com\b|@/.test(l)) continue;
    const words = l.split(" ");
    if (words.length === 1 && l.length < 3) continue;
    const it = parseItem(l, kind);
    if (it && !out.some((x) => x.k === it.k)) out.push(it);
    if (out.length >= 30) break;
  }
  return out.map(({ t, by }) => ({ t, by }));
}

// ---------- public feeds ----------
const unxml = (s) => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? unxml(m[1]) : ""; };

function parseLetterboxdRss(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const t = tag(m[1], "letterboxd:filmTitle"), rating = Number(tag(m[1], "letterboxd:memberRating"));
    if (rating && rating < 3) continue; // skip films they didn't like
    if (t) out.push({ t, by: tag(m[1], "letterboxd:filmYear") });
  }
  return out;
}
// Letterboxd username or profile link -> public diary feed URL.
function feedUrl(kind, input) {
  const s = String(input || "").trim();
  if (kind === "film") {
    const m = s.match(/letterboxd\.com\/([A-Za-z0-9_]{2,30})/) || s.match(/^@?([A-Za-z0-9_]{2,30})$/);
    if (!m || /^(film|films|list|lists|members|search|about|pro|settings)$/i.test(m[1])) return null;
    return { url: `https://letterboxd.com/${m[1]}/rss/`, parse: parseLetterboxdRss };
  }
  return null; // Goodreads retired its public shelf feeds; books come from screenshots or typing.
}

async function importFeed(kind, input) {
  const f = feedUrl(kind, input);
  if (!f) throw Object.assign(new Error(kind === "film" ? "Enter your Letterboxd username." : "Import isn't available for books. Use a screenshot or type them in."), { status: 400 });
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
  let r;
  try { r = await fetch(f.url, { signal: ctl.signal, redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (compatible; Audiotwinnie/1.0)", accept: "application/rss+xml, application/xml, text/xml" } }); }
  catch { throw Object.assign(new Error("Couldn't reach that site right now. Try a screenshot instead."), { status: 502 }); }
  finally { clearTimeout(timer); }
  if (r.status === 404) throw Object.assign(new Error(kind === "film" ? "No Letterboxd profile with that username." : "No Goodreads profile found. Check the link."), { status: 404 });
  if (!r.ok) throw Object.assign(new Error("That profile looks private, or the site said no. Try a screenshot instead."), { status: 502 });
  const xml = (await r.text()).slice(0, 2_000_000);
  return cleanItems(f.parse(xml), kind).map(({ t, by }) => ({ t, by }));
}

// ---------- matching ----------
// Shared titles, weighted so that rare titles count more than ones everybody has.
function score(mine, theirs, df) {
  const A = new Set(mine), shared = theirs.filter((k) => A.has(k));
  if (!shared.length) return null;
  const w = shared.reduce((s, k) => s + 1 / Math.sqrt(df.get(k) || 1), 0);
  const cos = shared.length / Math.sqrt(mine.length * theirs.length);
  return { shared, weight: w, pct: Math.min(99, Math.round(cos * 100)) };
}

module.exports = { KINDS, MAX_ITEMS, key, parseItem, cleanItems, parseShot, parseLetterboxdRss, feedUrl, importFeed, score };
