// Reads a Wrapped "audio twin" screenshot and pulls out the twin's details.
// Uses tesseract.js with the bundled English model, so no outside service or API key.
const { createWorker } = require("tesseract.js");
const ENG = require("@tesseract.js-data/eng");
const { SIGNS, TIMES } = require("./matching");

let workerP = null, busy = Promise.resolve();
function worker() {
  if (!workerP) workerP = createWorker("eng", 1, { langPath: ENG.langPath, gzip: ENG.gzip, cacheMethod: "none" })
    .catch((e) => { workerP = null; throw e; });
  return workerP;
}

const clean = (s) => String(s || "").replace(/[|_~`"“”]/g, "").replace(/\s+/g, " ").trim();
const title = (s) => s.toLowerCase().replace(/(^|[\s,(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(usa|uk|uae|us)\b/gi, (m) => m.toUpperCase());

function timeOf(s) {
  const t = s.toLowerCase();
  if (/late\s*night|night\s*owl|after\s*midnight|\bnight\b/.test(t)) return "Late night";
  if (/early\s*morning/.test(t)) return "Early morning";
  if (/early\s*evening/.test(t)) return "Early evening";
  if (/evening/.test(t)) return "Evening";
  if (/afternoon/.test(t)) return "Afternoon";
  if (/morning/.test(t)) return "Morning";
  return "";
}

// Turn OCR text into { loc, age, sign, time }. Labels follow the Wrapped card:
// "located close to", "age", "star sign", "usually listens".
function parse(text) {
  const lines = String(text).split(/\n+/).map(clean).filter(Boolean);
  const low = lines.map((l) => l.toLowerCase());
  const after = (re) => {
    for (let i = 0; i < lines.length; i++) {
      const m = low[i].match(re);
      if (!m) continue;
      const rest = clean(lines[i].slice(m.index + m[0].length).replace(/^[:\-–\s]+/, ""));
      if (rest) return rest;
      if (lines[i + 1]) return lines[i + 1];
    }
    return "";
  };
  const out = { loc: "", age: null, sign: "", time: "", joined: "" };

  let loc = after(/located\s*(close\s*to|near)?|location|lives\s*(in|near)/);
  loc = loc.replace(/^(close\s*to|near)\s*:?\s*/i, "").replace(/[^\p{L}\p{N} ,.'()-]/gu, "").trim();
  if (loc && loc.length <= 60 && !/^(age|star|usually)/i.test(loc)) out.loc = title(loc);

  const ageTxt = after(/\bage\b/) || "";
  const am = ageTxt.match(/\b(1[89]|[2-9]\d)\b/);
  if (am) out.age = Number(am[1]);

  const all = low.join(" ");
  const signTxt = (after(/star\s*sign|zodiac|\bsign\b/) || "").toLowerCase();
  out.sign = SIGNS.find((s) => signTxt.includes(s.toLowerCase())) || SIGNS.find((s) => new RegExp("\\b" + s.toLowerCase() + "\\b").test(all)) || "";

  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const jt = (after(/\bjoined\b|member\s*since/) || "").toLowerCase();
  const jm = jt.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*,?\s*((?:19|20)\d\d)\b/);
  if (jm) { const y = Number(jm[2]); if (y >= 2006 && y <= 2030) out.joined = `${y}-${String(MONTHS.indexOf(jm[1]) + 1).padStart(2, "0")}`; }

  const timeTxt = after(/usually\s*listens|listens\s*(most)?|listening\s*time/);
  out.time = timeOf(timeTxt) || "";
  if (!TIMES.includes(out.time)) out.time = "";
  return out;
}

async function readCard(buf) {
  const w = await worker();
  // One image at a time per worker; queue the rest.
  const run = busy.then(() => w.recognize(buf));
  busy = run.catch(() => {});
  const { data } = await run;
  return { fields: parse(data.text), text: data.text };
}

// Plain text of any screenshot (used for Letterboxd / Goodreads shelves).
async function readText(buf) {
  const w = await worker();
  const run = busy.then(() => w.recognize(buf));
  busy = run.catch(() => {});
  return (await run).data.text;
}

module.exports = { readCard, readText, parse };
