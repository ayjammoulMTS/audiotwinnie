"use strict";
const SIGNS = ["Aries","Taurus","Gemini","Cancer","Leo","Virgo","Libra","Scorpio","Sagittarius","Capricorn","Aquarius","Pisces"];
const TIMES = ["Early morning","Morning","Afternoon","Early evening","Evening","Late night"];
const S = { user: null, profile: null, tab: "card", matches: null, threads: [], openTid: null, msgs: [], mode: "text", ws: null, reports: null, mobileOpen: false, mkind: "music", shelves: null, shelfMatches: {}, shelfDraft: {}, shelfEdit: {}, err: {}, msgsLoading: false };

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "text") e.textContent = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c instanceof Node ? c : document.createTextNode(String(c))); }
  return e;
}
const $ = (id) => document.getElementById(id);
const val = (id) => { const e = $(id); return e ? e.value.trim() : ""; };
function toast(t) { const e = h("div", { class: "toast", role: "status", text: t }); document.body.append(e); setTimeout(() => e.remove(), 2600); }
function notice(t) { const n = $("notice"); n.textContent = t || ""; n.hidden = !t; }
// ---------- skeletons, errors, remembered sign-in ----------
const signedFlag = (on) => { try { on ? localStorage.setItem("at_signed", "1") : localStorage.removeItem("at_signed"); } catch {} document.documentElement.classList.toggle("signed", !!on); };
const skl = (w, cls = "") => h("i", { class: "sk " + cls, style: "width:" + w });
function skCard() {
  return h("div", { class: "mcard skcard", "aria-hidden": "true" },
    h("div", { class: "mhead" }, h("i", { class: "sk sk-av" }), h("div", { class: "skcol" }, skl("70%", "sk-xs"), skl("45%"))),
    h("div", { class: "chips" }, skl("58px", "sk-chip"), skl("46px", "sk-chip"), skl("64px", "sk-chip")),
    skl("85%", "sk-xs"), skl("100%", "sk-bar"), skl("100%", "sk-btn"));
}
const skCards = (n = 4) => h("div", { class: "cards", role: "status", "aria-label": "Loading" }, Array.from({ length: n }, skCard));
const skHead = () => h("div", { class: "sec-h", "aria-hidden": "true" }, skl("180px", "sk-h"), skl("240px", "sk-xs"));
const skBar = () => h("div", { class: "sharebar skbar", "aria-hidden": "true" }, h("div", { class: "skcol" }, skl("160px"), skl("260px", "sk-xs")), skl("120px", "sk-btn"));
const skMatches = () => h("div", null, skBar(), skHead(), skCards(4));
function skMsgs() {
  return h("div", { class: "msgs skmsgs", role: "status", "aria-label": "Loading messages" },
    ["62%", "44%", "55%", "38%", "50%"].map((w, i) => h("i", { class: "sk sk-msg" + (i % 2 ? " mine" : ""), style: "width:" + w })));
}
function skList(n = 4) {
  return h("div", { class: "tlist", "aria-hidden": "true" }, Array.from({ length: n }, () => h("div", { class: "titem" }, h("i", { class: "sk sk-av sm" }), h("div", { class: "skcol" }, skl("50%"), skl("80%", "sk-xs")))));
}
const skInbox = () => h("div", { class: "inbox", role: "status", "aria-label": "Loading" }, skList(), h("div", { class: "thread" }, h("div", { class: "thead" }, h("div", { class: "who" }, h("i", { class: "sk sk-av sm" }), skl("120px"))), skMsgs(), h("div")));
const skShell = () => h("div", { class: "skshell" }, h("nav", { class: "tabs", "aria-hidden": "true" }, ["74px", "96px", "80px", "70px"].map((w) => skl(w, "sk-tab"))),
  /^#\/(inbox|groups)/.test(location.hash) ? skInbox() : /^#\/card/.test(location.hash) ? h("div", { class: "panel", "aria-hidden": "true" }, skl("50%", "sk-h"), skl("100%", "sk-btn"), skl("100%", "sk-btn"), skl("100%", "sk-btn")) : skMatches());
function errBox(msg, retry) {
  return h("div", { class: "empty errbox", role: "alert" }, h("b", { class: "eb-t", text: "ugh, that didn't load 😵‍💫" }), h("p", { class: "muted", text: !msg || /fetch|network|load failed/i.test(msg) ? "check ur connection and try again" : msg }),
    h("button", { class: "btn ghost small", onclick: retry }, "try again"));
}
async function api(method, url, body) {
  const r = await fetch(url, {
    method, credentials: "same-origin",
    headers: { "content-type": "application/json", "x-audiotwinie": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(data.error || "Something went wrong. Try again."); e.status = r.status; throw e; }
  return data;
}
const AV_COLORS = ["#FF8FC7", "#FFC22E", "#8FB8FF", "#7FDDB0", "#FFA07A", "#C9B6FF", "#FFE27A"];
function avatar(name, small) {
  const n = String(name || "?");
  let x = 0; for (const c of n) x = (x * 31 + c.codePointAt(0)) >>> 0;
  return h("span", { class: "av" + (small ? " sm" : ""), style: "background:" + AV_COLORS[x % AV_COLORS.length], "aria-hidden": "true", text: [...n.replace(/[^\p{L}\p{N}]/gu, "")][0] || "♪" });
}
async function share() {
  const data = { title: "Audiotwinie", text: "Found your Wrapped audio twin? Meet them here:", url: location.origin };
  try { if (navigator.share) await navigator.share(data); else { await navigator.clipboard.writeText(location.origin); toast("Link copied"); } } catch {}
}

const SHARE_URL = (ch) => location.origin + "/?s=card-" + (ch || "link");
function shareCaption(ch, noUrl) {
  const t = (S.profile && S.profile.twin) || {};
  const bits = [t.age ? t.age + " y/o" : "", t.sign || "", t.loc ? "in " + t.loc : ""].filter(Boolean).join(" ");
  const when = t.time ? ", listens most in the " + t.time.toLowerCase().replace("late night", "late night hours") : "";
  return (bits ? "Wrapped says my audio twin is a " + bits + when + ". Is it you? " : "Looking for my Wrapped audio twin. Is it you? ") + (noUrl ? "" : "Find yours: " + SHARE_URL(ch));
}
function wrapLines(ctx, text, maxW) {
  const out = []; let line = "";
  for (const w of String(text).split(/\s+/)) { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line); return out;
}
function rr(ctx, x, y, w, hh, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, hh, r) : ctx.rect(x, y, w, hh); }
async function makeStory() {
  const p = S.profile || {}, t = p.twin || {};
  try { await Promise.all([document.fonts.load("800 80px Figtree"), document.fonts.load("600 40px Figtree"), document.fonts.load("400 150px 'Instrument Serif'"), document.fonts.load("italic 400 150px 'Instrument Serif'")]); } catch {}
  const W = 1080, H = 1920, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d"), F = (w, s) => w + " " + s + "px Figtree, system-ui, sans-serif", SERIF = (s, it) => (it ? "italic " : "") + "400 " + s + "px 'Instrument Serif', Georgia, serif";
  const INK = "#1E1410", RED = "#FF4F2E", BLUE = "#2F4BFF", YEL = "#FFC22E";
  x.fillStyle = "#FFF1E2"; x.fillRect(0, 0, W, H);
  // logo
  x.fillStyle = RED; x.beginPath(); x.arc(110, 150, 34, 0, 7); x.fill();
  x.fillStyle = BLUE; x.beginPath(); x.arc(150, 150, 34, 0, 7); x.fill();
  x.fillStyle = INK; x.font = F(800, 52); x.textBaseline = "middle"; x.fillText("audiotwinie", 206, 152);
  // headline
  x.textBaseline = "alphabetic"; let y = 400;
  x.font = SERIF(150); x.fillText("looking for", 80, y); y += 150;
  x.font = SERIF(150, true); x.fillStyle = RED; x.fillText("my", 80, y); const mw = x.measureText("my ").width;
  x.font = SERIF(150); x.fillStyle = INK; x.fillText("audio twin", 80 + mw, y);
  // twin card
  y += 90; const cardY = y, cardH = 520;
  rr(x, 80, cardY + 12, W - 160, cardH, 44); x.fillStyle = INK; x.fill();
  rr(x, 80, cardY, W - 160, cardH, 44); x.fillStyle = YEL; x.fill(); x.lineWidth = 5; x.strokeStyle = INK; x.stroke();
  x.fillStyle = INK; x.font = F(800, 36); x.fillText("wrapped says my twin is", 140, cardY + 100);
  const rows = [["city", t.loc], ["age", t.age ? t.age + " y/o" : ""], ["star sign", t.sign], ["listens most", t.time]].filter((r) => r[1]);
  let ry = cardY + 190;
  for (const [k, v] of rows) { x.globalAlpha = .65; x.font = F(700, 36); x.fillText(k, 140, ry); x.globalAlpha = 1; x.font = F(800, 52); x.textAlign = "right"; x.fillText(String(v).slice(0, 26), W - 140, ry); x.textAlign = "left"; ry += 96; }
  // me
  y = cardY + cardH + 100;
  x.fillStyle = INK; x.globalAlpha = .65; x.font = F(700, 40); x.fillText("me: " + (p.handle || ""), 80, y); x.globalAlpha = 1; y += 70;
  const arts = (p.artists || []).slice(0, 5).join(" · ");
  if (arts) { x.font = F(800, 48); for (const l of wrapLines(x, arts, W - 160).slice(0, 2)) { x.fillText(l, 80, y); y += 64; } }
  // CTA
  const ctaY = H - 260; rr(x, 80, ctaY + 10, W - 160, 170, 40); x.fillStyle = INK; x.fill();
  rr(x, 80, ctaY, W - 160, 170, 40); x.fillStyle = RED; x.fill(); x.lineWidth = 5; x.strokeStyle = INK; x.stroke();
  x.fillStyle = "#fff"; x.textAlign = "center"; x.font = F(800, 60); x.fillText("audiotwinnie.com", W / 2, ctaY + 106);
  x.fillStyle = INK; x.font = F(800, 44); x.fillText("is it u? say hi anon 👋", W / 2, ctaY - 50); x.textAlign = "left";
  return new Promise((res) => c.toBlob((b) => res(b), "image/png"));
}
function trackShare(how) { fetch("/api/track", { method: "POST", keepalive: true, credentials: "same-origin", headers: { "content-type": "application/json", "x-audiotwinie": "1" }, body: JSON.stringify({ kind: "share", path: how }) }).catch(() => {}); }
async function openShareCard(first) {
  if (!S.profile) return;
  const d = $("dlg"), img = h("img", { class: "storyprev", alt: "Your shareable twin card" });
  let blob = null, file = null;
  const shareBtn = h("button", { class: "btn", type: "button", disabled: true }, "Post to Instagram or TikTok");
  const saveBtn = h("button", { class: "btn ghost", type: "button", disabled: true }, "Save image");
  const copyBtn = h("button", { class: "btn ghost", type: "button" }, "Copy caption");
  const openWin = (u, how) => { window.open(u, "_blank", "noopener"); trackShare(how); };
  const xBtn = h("button", { class: "btn ghost", type: "button", onclick: () => openWin("https://x.com/intent/post?text=" + encodeURIComponent(shareCaption("x", true)) + "&url=" + encodeURIComponent(SHARE_URL("x")), "x") }, "Post on X");
  const rBtn = h("button", { class: "btn ghost", type: "button", onclick: () => openWin("https://www.reddit.com/submit?url=" + encodeURIComponent(SHARE_URL("reddit")) + "&title=" + encodeURIComponent(shareCaption("reddit", true).trim()), "reddit") }, "Post on Reddit");
  d.replaceChildren(h("form", { method: "dialog", class: "sharebox" },
    h("h2", { style: "margin:0" }, first ? "Your card is live. Now post it." : "Share your twin card"),
    h("p", { class: "muted", style: "margin:0" }, "Your twin only finds you if they see this. Post it to your story or TikTok and tag a few friends who got their Wrapped."),
    img,
    h("div", { class: "sharebtns" }, shareBtn, xBtn, rBtn, saveBtn, copyBtn),
    h("p", { class: "muted", style: "margin:0;font-size:12.5px;text-align:center" }, "On Instagram or TikTok, add the image to your story and put a link sticker for audiotwinnie.com."),
    h("button", { class: "linkbtn", value: "close", style: "justify-self:center" }, first ? "Maybe later" : "Close")));
  copyBtn.onclick = async () => { try { await navigator.clipboard.writeText(shareCaption("ig")); toast("Caption copied"); trackShare("copy"); } catch { toast(shareCaption("ig")); } };
  saveBtn.onclick = () => { if (!blob) return; const a = h("a", { href: URL.createObjectURL(blob), download: "my-audio-twin.png" }); document.body.append(a); a.click(); a.remove(); trackShare("save"); toast("Image saved. Add it to your story!"); };
  shareBtn.onclick = async () => {
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.clipboard.writeText(shareCaption("ig")); } catch {} await navigator.share({ files: [file], text: shareCaption("ig") }); trackShare("image"); }
      else if (navigator.share) { await navigator.share({ title: "Audiotwinie", text: shareCaption("ig", true), url: SHARE_URL("ig") }); trackShare("link"); }
      else { saveBtn.onclick(); try { await navigator.clipboard.writeText(shareCaption("ig")); toast("Image saved and caption copied"); } catch {} }
    } catch {}
  };
  d.onclose = () => { if (img.src) URL.revokeObjectURL(img.src); };
  d.showModal();
  blob = await makeStory();
  if (blob) { file = new File([blob], "my-audio-twin.png", { type: "image/png" }); img.src = URL.createObjectURL(blob); shareBtn.disabled = saveBtn.disabled = false; }
}

// ---------- boot ----------
function trackView() {
  const params = new URLSearchParams(location.search);
  const src = params.get("s") || params.get("utm_source") || params.get("ref") || "";
  fetch("/api/track", { method: "POST", keepalive: true, credentials: "same-origin",
    headers: { "content-type": "application/json", "x-audiotwinie": "1" },
    body: JSON.stringify({ path: location.pathname, ref: document.referrer, s: src }) }).catch(() => {});
}
async function boot() {
  if (document.documentElement.classList.contains("signed")) { $("hero").hidden = true; $("root").replaceChildren(skShell()); }
  const params = new URLSearchParams(location.search);
  if (!params.get("login")) trackView();
  const login = params.get("login");
  if (params.get("circle")) { try { localStorage.setItem("at_circle", params.get("circle")); } catch {} history.replaceState(null, "", "/"); }
  if (params.get("share")) { try { localStorage.setItem("at_share", "1"); } catch {} history.replaceState(null, "", "/"); }
  if (login) {
    history.replaceState(null, "", "/");
    try { await api("POST", "/api/auth/verify", { token: login }); toast("You're signed in"); }
    catch (e) { notice(e.message); }
  }
  await loadMe();
}
async function loadMe() {
  try {
    const d = await api("GET", "/api/me");
    S.user = d.user; S.profile = d.profile; S.emailReady = d.emailReady;
  } catch (e) {
    if (document.documentElement.classList.contains("signed")) { $("root").replaceChildren(errBox("", () => { $("root").replaceChildren(skShell()); loadMe(); })); return; }
    notice("Couldn't reach the server. Check your connection and reload.");
  }
  renderAcct();
  signedFlag(!!S.user);
  if (!S.user) return renderSignIn();
  if (!S.user.adult) return renderAdult();
  $("hero").hidden = true;
  connectWs();
  await loadThreads();
  let start = null; try { start = localStorage.getItem("at_start"); } catch {}
  if (start === "film" || start === "book" || start === "music") { S.start = start; if (S.profile) { if (start !== "music") S.mkind = start; S.start = null; try { localStorage.removeItem("at_start"); } catch {} } }
  S.tab = S.profile ? "matches" : "card";
  const rt = start && !S.profile ? null : readRoute();
  if (rt) { S.tab = rt.tab; if (rt.kind) S.mkind = rt.kind; }
  if (S.profile) loadMatches();
  if (S.profile && !S.profile.music && S.mkind === "music") {
    try { S.shelves = await api("GET", "/api/shelves"); } catch {}
    S.mkind = S.shelves && !S.shelves.film && S.shelves.book ? "book" : "film";
  }
  if (S.profile && S.mkind !== "music") loadShelf(S.mkind);
  if (rt) applyRouteLoads(rt);
  render();
  let wantShare = false; try { wantShare = localStorage.getItem("at_share") === "1"; } catch {}
  let inv = null; try { inv = localStorage.getItem("at_circle"); } catch {}
  if (inv && S.profile) { try { localStorage.removeItem("at_circle"); } catch {} joinCircle(Number(inv)).then(() => { S.openRoom = "__circle"; S.roomMobile = true; setTab("rooms"); }); }
  if (wantShare && S.profile) { try { localStorage.removeItem("at_share"); } catch {} openShareCard(false); }
}

function renderAcct() {
  const a = $("acct");
  if (!S.user) return a.replaceChildren();
  a.replaceChildren(
    h("span", { class: "email", text: S.user.email }),
    h("button", { onclick: share }, "Share"),
    h("button", { onclick: async () => { await api("POST", "/api/auth/logout").catch(() => {}); signedFlag(false); location.href = "/"; } }, "Sign out"));
}

// ---------- sign in / 18+ ----------
// ---------- landing: pick music / films / books, then sign in ----------
const PICK = {
  music: { title: "Find your music twin", icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>', label: "Music", sub: "Your Spotify Wrapped audio twin" },
  film: { title: "Find your film twin", icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>', label: "Films", sub: "From Letterboxd, or type them in" },
  book: { title: "Find your book twin", icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5V5a2 2 0 0 1 2-2h14v15H6.5A2.5 2.5 0 0 0 4 20.5 2.5 2.5 0 0 0 6.5 23H20"/></svg>', label: "Books", sub: "From Goodreads, or type them in" },
};
function pickIcon(k) { const i = h("span", { class: "pi pi-" + k }); i.innerHTML = PICK[k].icon; return i; }
function pickTiles(onPick) {
  return h("div", { class: "picks" }, ["music", "film", "book"].map((k) =>
    h("button", { type: "button", class: "pick", onclick: () => onPick(k) }, pickIcon(k),
      h("span", { class: "pt" }, h("b", { text: PICK[k].label }), h("span", { text: PICK[k].sub })),
      h("span", { class: "pa", "aria-hidden": "true", text: "→" }))));
}
function renderSignIn() {
  $("root").replaceChildren();
  document.querySelectorAll("#hero [data-start]").forEach((b) => b.onclick = () => openStart(b.dataset.start));
}
function openStart(kind) {
  try { localStorage.setItem("at_start", kind); } catch {}
  const d = $("dlg");
  const emailForm = h("form", { class: "startform", onsubmit: async (ev) => {
    ev.preventDefault();
    const btn = emailForm.querySelector("button[type=submit]"); btn.disabled = true; err.textContent = "";
    try {
      const r = await api("POST", "/api/auth/start", { email: val("email") });
      body.replaceChildren(
        h("h2", null, "check ur email 💌"),
        h("p", { class: "muted" }, "We sent a sign-in link to ", h("b", { text: val("email") || "your inbox" }), ". It works once and expires in 20 minutes. Check spam if it isn't there in a minute."),
        r.devLink ? h("p", { class: "small" }, "Dev mode: ", h("a", { href: r.devLink }, "open sign-in link")) : null);
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  } },
    h("label", { for: "email" }, "Your email", h("input", { id: "email", type: "email", required: true, autocomplete: "email", placeholder: "you@example.com", maxlength: 254 })),
    h("button", { class: "btn", type: "submit" }, "Email me a sign-in link"),
    h("p", { class: "small muted", style: "margin:0" }, "No password. We'll send you a one-tap link. By continuing you confirm you're 18+ and agree to the ", h("a", { href: "/privacy" }, "privacy policy and rules"), "."));
  const err = h("p", { class: "err", role: "alert" });
  const intro = kind === "music"
    ? h("div", { class: "startstep" },
        h("label", { class: "upload", for: "heroShot2" },
          h("input", { id: "heroShot2", type: "file", accept: "image/*", onchange: heroShot }),
          h("b", null, "Upload your Wrapped twin screenshot"),
          h("span", { class: "muted", text: "Optional. We fill in your twin's details for you. The image isn't saved." })),
        h("div", { id: "shotprev", class: "shotprev", hidden: true }))
    : h("p", { class: "muted", style: "margin:0" }, kind === "film"
        ? "After you sign in, add the films you loved: a Letterboxd screenshot, your Letterboxd username, or just type them."
        : "After you sign in, add the books you loved: a Goodreads screenshot, or just type them.");
  const body = h("div", { class: "startbody" }, h("div", { class: "starthead" }, pickIcon(kind), h("h2", { id: "signinh", text: PICK[kind].title })), intro, emailForm, err);
  d.replaceChildren(h("button", { class: "dclose", type: "button", "aria-label": "Close", onclick: () => d.close() }, "×"), body);
  d.classList.add("startdlg");
  d.onclose = () => d.classList.remove("startdlg");
  d.showModal();
  if (kind !== "music") setTimeout(() => $("email") && $("email").focus(), 50);
}
function renderAdult() {
  $("hero").hidden = true;
  const f = h("form", { onsubmit: async (ev) => {
    ev.preventDefault();
    try { await api("POST", "/api/me/adult", { confirm: $("adult").checked }); await loadMe(); }
    catch (e) { notice(e.message); }
  } },
  h("div", { class: "panel" },
    h("h2", null, "one quick check"),
    h("p", { class: "muted", style: "margin:0" }, "Spotify only shows Audio Twins to people 18 and over, and this is a place to meet strangers, so Audiotwinie is 18+ too."),
    h("label", { class: "check" }, h("input", { type: "checkbox", id: "adult", required: true }),
      h("span", null, "I'm 18 or older, and I agree to the ", h("a", { href: "/privacy", target: "_blank" }, "privacy policy and rules"), ".")),
    h("div", { class: "row" }, h("button", { class: "btn", type: "submit" }, "Continue"))));
  $("root").replaceChildren(f);
}

// ---------- routes: the address bar remembers the tab, twin kind and open chat, so a refresh lands in the same place ----------
const TAB_PATH = { card: "card", matches: "matches", rooms: "groups", inbox: "inbox", admin: "stats" };
function routeOf() {
  let r = "#/" + (TAB_PATH[S.tab] || "matches");
  if (S.tab === "matches" && S.profile) r += "/" + S.mkind;
  if (S.tab === "inbox" && S.openTid && (S.mobileOpen || matchMedia("(min-width:721px)").matches)) r += "/" + S.openTid;
  if (S.tab === "rooms" && S.openRoom && (S.roomMobile || matchMedia("(min-width:721px)").matches)) r += "/" + (S.openRoom === "__circle" ? "circle" : "room/" + encodeURIComponent(S.openRoom));
  return r;
}
function readRoute() {
  const p = location.hash.replace(/^#\/?/, "").split("/");
  const tab = Object.keys(TAB_PATH).find((k) => TAB_PATH[k] === p[0]);
  if (!tab || (tab === "admin" && !(S.user && S.user.admin))) return null;
  const rt = { tab };
  if (tab === "matches" && ["music", "film", "book"].includes(p[1])) rt.kind = p[1];
  if (tab === "inbox" && /^\d+$/.test(p[1] || "")) rt.tid = Number(p[1]);
  if (tab === "rooms" && p[1] === "circle") rt.room = "__circle";
  if (tab === "rooms" && p[1] === "room" && p[2]) { try { rt.room = decodeURIComponent(p.slice(2).join("/")); } catch {} }
  return rt;
}
function applyRouteLoads(rt) {
  if (rt.tab === "rooms") { loadRooms(); loadCircle(); if (rt.room) openRoom(rt.room); }
  if (rt.tab === "admin") loadAdmin();
  if (rt.tab === "inbox" && rt.tid && S.threads.some((t) => t.id === rt.tid)) openThread(rt.tid);
  if (rt.tab === "matches" && rt.kind && rt.kind !== "music") loadShelf(rt.kind);
}
let lastTabRoute = null;
function saveRoute() {
  if (!S.user || !S.user.adult) return;
  const r = routeOf();
  if (location.hash === r) return;
  const tab = r.split("/")[1];
  if (lastTabRoute && tab !== lastTabRoute) history.pushState(null, "", r); else history.replaceState(null, "", r);
  lastTabRoute = tab;
}
addEventListener("popstate", () => {
  if (!S.user || !S.user.adult) return;
  const rt = readRoute(); if (!rt) return;
  lastTabRoute = TAB_PATH[rt.tab];
  S.tab = rt.tab; if (rt.kind) S.mkind = rt.kind;
  if (rt.tab === "inbox" && !rt.tid) S.mobileOpen = false;
  if (rt.tab === "rooms" && !rt.room) S.roomMobile = false;
  if (rt.tab === "matches") loadMatches();
  applyRouteLoads(rt); render();
});

// ---------- app shell ----------
function setTab(t) {
  S.tab = t;
  if (t === "matches") { loadMatches(); if (S.mkind !== "music") loadShelf(S.mkind); }
  if (t === "admin") loadAdmin();
  if (t === "rooms") { loadRooms(); loadCircle(); }
  render();
}
function render() {
  const root = $("root");
  const keep = {};
  root.querySelectorAll("input[id],select[id],textarea[id]").forEach((e) => (keep[e.id] = e.value));
  const fid = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
  const scroller = root.querySelector(".msgs");
  const atBottom = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60;
  const nMatches = S.matches ? S.matches.twins.length + S.matches.near.length : 0;
  const unread = S.threads.filter((t) => t.unread).length;
  const tab = (id, label, n) => h("button", { class: "tab", role: "tab", "aria-selected": String(S.tab === id), onclick: () => setTab(id) }, label, n ? h("span", { class: "n", text: n }) : null);
  const nav = h("nav", { class: "tabs", role: "tablist" },
    tab("card", "ur card"), tab("matches", "Matches", nMatches), tab("rooms", "Groups", (S.roomUnread ? S.roomUnread.size : 0) + (S.circleUnread ? 1 : 0)), tab("inbox", "Inbox", unread),
    S.user.admin ? tab("admin", "Stats") : null);
  let view;
  if (S.tab === "card") view = renderCard();
  else if (S.tab === "matches") view = renderMatches();
  else if (S.tab === "admin") view = renderAdmin();
  else if (S.tab === "rooms") view = renderRooms();
  else view = renderInbox();
  root.replaceChildren(nav, view);
  for (const [id, x] of Object.entries(keep)) { const e = $(id); if (e && root.contains(e) && e.type !== "checkbox") e.value = x; }
  if (fid) { const e = $(fid); if (e) e.focus(); }
  const m = root.querySelector(".msgs");
  if (m && atBottom) m.scrollTop = m.scrollHeight;
  saveRoute();
}

// ---------- card ----------
function selectEl(id, opts, v) { return h("select", { id, required: true }, h("option", { value: "" }, "Choose"), opts.map((o) => h("option", { value: o, selected: o === v }, o))); }
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function joinedLabel(j) { if (!j) return ""; const [y, m] = j.split("-"); return "Joined " + MONTHS[Number(m) - 1] + " " + y; }
function joinedFields(prefix, j, label) {
  const [y, m] = (j || "").split("-"), years = []; for (let i = new Date().getFullYear(); i >= 2006; i--) years.push(String(i));
  return h("div", { class: "joined" }, h("span", { class: "lbl", text: label }),
    h("div", { class: "grid2" },
      h("select", { id: prefix + "_jm", "aria-label": "Month" }, h("option", { value: "" }, "Month"), MONTHS.map((x, i) => h("option", { value: String(i + 1).padStart(2, "0"), selected: m === String(i + 1).padStart(2, "0") }, x))),
      h("select", { id: prefix + "_jy", "aria-label": "Year" }, h("option", { value: "" }, "Year"), years.map((x) => h("option", { value: x, selected: x === y }, x)))));
}
function detailFields(prefix, d) {
  d = d || {};
  return h("div", { class: "grid4" },
    h("label", { for: prefix + "_loc" }, "City or place", h("input", { id: prefix + "_loc", required: true, placeholder: "e.g. Berlin", value: d.loc || "", maxlength: 60 })),
    h("label", { for: prefix + "_age" }, "Age", h("input", { id: prefix + "_age", type: "number", inputmode: "numeric", min: 18, max: 99, required: true, value: d.age || "" })),
    h("label", { for: prefix + "_sign" }, "Star sign", selectEl(prefix + "_sign", SIGNS, d.sign)),
    h("label", { for: prefix + "_time" }, "Listens most", selectEl(prefix + "_time", TIMES, d.time)));
}
function startBack() {
  return h("button", { type: "button", class: "linkbtn back", onclick: () => { S.start = null; try { localStorage.removeItem("at_start"); } catch {} render(); } }, "← Choose something else");
}
function startChooser() {
  const b = (k, label) => h("button", { type: "button", "aria-pressed": String((S.start || "music") === k), onclick: () => { S.start = k; render(); } }, label);
  return h("div", { class: "startpick" }, h("span", { class: "muted", text: "Start with" }),
    h("div", { class: "mode kinds", role: "group", "aria-label": "Start with" }, b("music", "♫ Spotify Wrapped"), b("film", "🎬 Films"), b("book", "📚 Books")));
}
function renderBasic(kind) {
  const K = SHELF[kind];
  return h("form", { id: "basicform", onsubmit: async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      const d = await api("PUT", "/api/profile/basic", { handle: val("handle"), contact: val("contact") });
      S.profile = d.profile; S.mkind = kind; S.start = null; try { localStorage.removeItem("at_start"); } catch {}
      notice(""); setTab("matches"); loadShelf(kind);
    } catch (e) { notice(e.message); btn.disabled = false; }
  } },
    h("fieldset", null, h("legend", null, "Find your " + K.twin.toLowerCase()),
      h("p", { class: "hint" }, `Pick a nickname, then add the ${K.many} you loved. You can add your Spotify Wrapped card any time to find your music twin too.`),
      h("label", { for: "handle" }, "Nickname (shown to others)", h("input", { id: "handle", required: true, maxlength: 32, placeholder: kind === "film" ? "e.g. aftersun-fan" : "e.g. pagebound" })),
      h("label", { for: "contact" }, "Private contact (only shown after you both reveal)", h("input", { id: "contact", maxlength: 120, placeholder: "e.g. @yourhandle on Instagram" }))),
    h("div", { class: "row" }, h("button", { class: "btn", type: "submit" }, `Next: add your ${K.many}`)));
}
function renderCard() {
  if (!S.profile && !S.start && !pendingTwin()) return h("div", { class: "startpage" },
    h("h2", null, "what do u wanna match on?"),
    h("p", { class: "muted" }, "Start with one. You can add the others any time."),
    pickTiles((k) => { S.start = k; try { localStorage.setItem("at_start", k); } catch {} render(); }));
  if (!S.profile && (S.start === "film" || S.start === "book")) return h("div", null, startBack(), renderBasic(S.start));
  const p = S.profile || {};
  const f = h("form", { id: "cardform", onsubmit: saveCard },
    S.profile ? null : startBack(),
    h("fieldset", null, h("legend", null, "Your twin's card"),
      h("label", { class: "upload", for: "shot" },
        h("input", { id: "shot", type: "file", accept: "image/*", onchange: readShot }),
        h("b", null, "Upload your audio twin screenshot"),
        h("span", { id: "shotmsg", class: "muted", text: "We'll fill in your twin's details for you. The image isn't saved." })),
      h("p", { class: "hint" }, "No screenshot? Type in what your Wrapped Audio Twin card says."),
      detailFields("tw", p.twin || pendingTwin()),
      joinedFields("tw", (p.twin || pendingTwin() || {}).joined, "Joined Spotify (optional)")),
    h("fieldset", null, h("legend", null, "You"),
      h("p", { class: "hint" }, "Your own details, so your twin can recognise you. Use the city your twin's slide would show for you."),
      detailFields("me", p.self),
      joinedFields("me", (p.self || {}).joined, "When you joined Spotify (optional)"),
      h("div", { class: "grid2" },
        h("label", { for: "handle" }, "Nickname (shown to others)", h("input", { id: "handle", required: true, maxlength: 32, placeholder: "e.g. latenight-leo", value: p.handle || "" })),
        h("label", { for: "genre" }, "Top genre", h("input", { id: "genre", maxlength: 40, placeholder: "e.g. Desi Pop", value: p.genre || "" })))),
    h("fieldset", null, h("legend", null, "Your taste"),
      h("p", { class: "hint" }, "Your top artists from Wrapped. We use these to find near twins and to show what you share."),
      h("label", { for: "artists" }, "Top artists, comma separated (up to 10)", h("input", { id: "artists", maxlength: 600, placeholder: "e.g. SZA, Fred again.., Bad Bunny", value: (p.artists || []).join(", ") })),
      h("label", { for: "anthem" }, "Your song of the year (optional)", h("input", { id: "anthem", maxlength: 80, placeholder: "Title · Artist", value: p.anthem || "" }))),
    h("fieldset", null, h("legend", null, "Private contact"),
      h("p", { class: "hint" }, "Only shown to someone after you both choose to reveal. Nobody else can see it."),
      h("label", { for: "contact" }, "Instagram, Spotify username, email, anything", h("input", { id: "contact", maxlength: 120, placeholder: "e.g. @yourhandle on Instagram", value: p.contact || "" }))),
    h("div", { class: "row" },
      h("button", { class: "btn", type: "submit" }, S.profile ? "Save changes" : "Save my card and find matches"),
      S.profile ? h("span", { class: "muted", text: "Your card is live." }) : null),
    h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { type: "button", class: "linkbtn", onclick: deleteAccount }, "Delete my account and data")));
  return f;
}
// Shrink + boost contrast in the browser so the upload is small and easy to read.
async function prepShot(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / bmp.width), w = Math.round(bmp.width * scale), hh = Math.round(bmp.height * scale);
  const c = document.createElement("canvas"); c.width = w; c.height = hh;
  const x = c.getContext("2d"); x.drawImage(bmp, 0, 0, w, hh);
  const img = x.getImageData(0, 0, w, hh), d = img.data;
  let sum = 0; for (let i = 0; i < d.length; i += 4) { const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = g; sum += g; }
  const avg = sum / (d.length / 4), inv = avg < 128;
  for (let i = 0; i < d.length; i += 4) { let g = d[i]; if (inv) g = 255 - g; g = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128)); d[i] = d[i + 1] = d[i + 2] = g; }
  x.putImageData(img, 0, 0);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}
async function ocrFile(f) {
  const blob = await prepShot(f);
  const r = await fetch("/api/ocr", { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png", "x-audiotwinie": "1" }, body: blob });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Couldn't read that image.");
  return d;
}
function pendingTwin() { try { return JSON.parse(localStorage.getItem("at_pending") || "null"); } catch { return null; } }
async function heroShot(ev) {
  const f = ev.target.files && ev.target.files[0]; if (!f) return;
  const box = $("shotprev"); box.hidden = false;
  box.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Reading your screenshot…"));
  try {
    const d = await ocrFile(f), t = d.fields || {};
    if (!d.found) throw new Error("Couldn't find the details in that image.");
    try { localStorage.setItem("at_pending", JSON.stringify(t)); } catch {}
    box.replaceChildren(
      h("span", { class: "badge", text: "Your twin" }),
      h("div", { class: "chips" }, [t.loc, t.age ? t.age + " y/o" : "", t.sign, t.time, joinedLabel(t.joined)].filter(Boolean).map((x) => h("span", { class: "chip hit", text: x }))),
      h("p", { style: "margin:0" }, h("b", null, "Got it. "), "Enter your email to save it and see who matches. You can fix anything after."));
    setTimeout(() => $("email") && $("email").focus(), 450);
  } catch (e) {
    box.replaceChildren(h("p", { style: "margin:0" }, e.message + " No problem: sign in and type the details in."));
  }
  ev.target.value = "";
}
async function loadCount() {
  try {
    const d = await fetch("/api/public/count").then((r) => r.json());
    const el = $("looking");
    const bits = [];
    if (d.looking >= 10) bits.push(d.looking.toLocaleString() + " people are looking for their twin");
    if (d.visits >= 100) bits.push(d.visits.toLocaleString() + " visits so far");
    if (el && bits.length) { el.textContent = bits.join(" · "); el.hidden = false; }
  } catch {}
}
async function readShot(ev) {
  const f = ev.target.files && ev.target.files[0]; if (!f) return;
  const msg = $("shotmsg"); msg.textContent = "Reading your screenshot…"; msg.className = "muted";
  try {
    const d = await ocrFile(f);
    const t = d.fields || {};
    if (t.loc) $("tw_loc").value = t.loc;
    if (t.age) $("tw_age").value = t.age;
    if (t.sign) $("tw_sign").value = t.sign;
    if (t.time) $("tw_time").value = t.time;
    if (t.joined) { const [jy, jm] = t.joined.split("-"); $("tw_jy").value = jy; $("tw_jm").value = jm; }
    msg.textContent = d.found >= 4 ? "Filled in all 4 details. Check they look right." : d.found ? `Filled in ${d.found} of 4. Add the rest below.` : "Couldn't find the details in that image. Type them in below.";
    msg.className = d.found ? "ok" : "muted";
  } catch (e) { msg.textContent = e.message + " Type them in below instead."; }
  ev.target.value = "";
}
async function saveCard(ev) {
  ev.preventDefault();
  const btn = ev.target.querySelector("button[type=submit]"); btn.disabled = true;
  const det = (pf) => ({ loc: val(pf + "_loc"), age: Number(val(pf + "_age")), sign: val(pf + "_sign"), time: val(pf + "_time"), joined: val(pf + "_jy") && val(pf + "_jm") ? val(pf + "_jy") + "-" + val(pf + "_jm") : null });
  try {
    const d = await api("PUT", "/api/profile", {
      handle: val("handle"), self: det("me"), twin: det("tw"), genre: val("genre"), anthem: val("anthem"),
      artists: val("artists").split(",").map((s) => s.trim()).filter(Boolean), contact: val("contact"),
    });
    const first = !S.profile || !S.profile.music; S.profile = d.profile; S.rooms = null; S.openRoom = null; try { localStorage.removeItem("at_pending"); } catch {} notice(""); toast("Card saved"); setTab("matches"); if (first) openShareCard(true);
  } catch (e) { notice(e.message); btn.disabled = false; }
}
async function deleteAccount() {
  const d = $("dlg");
  d.replaceChildren(h("form", { method: "dialog" },
    h("h2", null, "Delete your account?"),
    h("p", null, "This removes your card, chats and messages for good. People you chatted with will lose the conversation too."),
    h("div", { class: "row" },
      h("button", { class: "btn danger", value: "yes" }, "Delete everything"),
      h("button", { class: "btn ghost", value: "no" }, "Keep my account"))));
  d.onclose = async () => {
    if (d.returnValue !== "yes") return;
    try { await api("DELETE", "/api/me"); location.href = "/"; } catch (e) { notice(e.message); }
  };
  d.showModal();
}

// ---------- matches ----------
let matchTimer = null;
async function loadMatches() {
  if (!S.profile) return;
  try { S.matches = await api("GET", "/api/matches"); S.err.matches = null; if (S.tab === "matches" || S.tab === "inbox") render(); }
  catch (e) { if (e.status !== 429 && !S.matches) { S.err.matches = e.message; if (S.tab === "matches") render(); } }
  clearTimeout(matchTimer);
  matchTimer = setTimeout(() => { if (S.tab === "matches" && !document.hidden) loadMatches(); }, 45000);
}
function chipsFor(d, hits) {
  if (!d) return null;
  return h("div", { class: "chips" }, ["loc", "age", "sign", "time", "joined"].map((k) => d[k] ? h("span", { class: "chip" + (hits && hits[k] ? " hit" : ""), text: k === "age" ? d[k] + " y/o" : k === "joined" ? joinedLabel(d[k]) : d[k] }) : null));
}
function threadWith(uid) { return S.threads.find((t) => t.other.id === uid); }
function matchCard(it, isTwin) {
  const p = it.profile;
  const label = it.mutual ? "Mutual twin match" : it.abScore === 4 ? "Fits your twin card" : it.baScore === 4 ? "You fit their twin card" : "Close twin match";
  return h("article", { class: "mcard" + (isTwin ? " twin" : "") },
    h("div", { class: "mhead" }, avatar(p.handle),
      h("div", { style: "min-width:0" }, isTwin ? h("span", { class: "badge", text: label }) : h("span", { class: "badge green", text: "Near twin" }), h("h3", { text: p.handle }))),
    chipsFor(p.self, isTwin ? it.fitsMyTwin : null),
    it.shared.length ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "You both love ", h("b", { text: it.shared.slice(0, 4).join(", ") })) : null,
    h("div", { style: "display:grid;gap:4px" },
      h("div", { class: "row", style: "justify-content:space-between;font-size:12.5px" }, h("span", { class: "muted", text: "Taste overlap" }), h("span", { style: "font-family:var(--f-mono)", text: it.taste + "%" })),
      h("div", { class: "meter" }, h("i", { style: "width:" + Math.max(it.taste, 3) + "%" }))),
    p.anthem ? h("p", { class: "muted", style: "margin:0;font-size:13px", text: "Song of the year: " + p.anthem }) : null,
    h("button", { class: "btn small", onclick: () => startThread(p.id) }, threadWith(p.id) ? "open chat" : "say hi anon 👋"));
}
const SHELF = {
  film: { one: "film", many: "films", site: "Letterboxd", twin: "Film twin", verb: "watched", eg: "Past Lives · 2023\nAnora\nDune: Part Two",
    shotHelp: "A screenshot of your Letterboxd Year in Review, favorite films, diary, or any list of films you loved.",
    importLabel: "Letterboxd username", importPh: "e.g. davidehrlich", importHelp: "Pulls your latest diary entries. Your profile must be public." },
  book: { one: "book", many: "books", site: "Goodreads", twin: "Book twin", verb: "read", eg: "Intermezzo · Sally Rooney\nJames · Percival Everett",
    shotHelp: "A screenshot of your Goodreads Year in Books, your Read shelf, or any list of books you loved." },
};
function kindSwitch() {
  const b = (k, label) => h("button", { type: "button", "aria-pressed": String(S.mkind === k), onclick: () => { S.mkind = k; if (k !== "music") loadShelf(k); render(); } }, label);
  return h("div", { class: "mode kinds", role: "group", "aria-label": "Kind of twin" }, b("music", "♫ Music twin"), b("film", "🎬 Film twin"), b("book", "📚 Book twin"));
}
function renderMatches() {
  if (S.profile && S.mkind !== "music") return h("div", null, kindSwitch(), renderShelfTab(S.mkind));
  const music = renderMusicMatches();
  return S.profile ? h("div", null, kindSwitch(), music) : music;
}

// ---------- film / book twins ----------
async function loadShelf(kind) {
  try {
    if (!S.shelves) S.shelves = await api("GET", "/api/shelves");
    if (S.shelves[kind]) S.shelfMatches[kind] = await api("GET", `/api/shelves/${kind}/matches`);
    S.err.shelf = null; if (S.tab === "matches") render();
  } catch (e) { if (e.status !== 429) { S.err.shelf = e.message; if (S.tab === "matches") render(); } }
}
const itemLine = (it) => it.by ? it.t + " · " + it.by : it.t;
function shelfLines(kind) { return ($("shelftext-" + kind) ? $("shelftext-" + kind).value : S.shelfDraft[kind] || "").split("\n").map((x) => x.trim()).filter(Boolean); }
function addToDraft(kind, items) {
  const have = shelfLines(kind), low = new Set(have.map((x) => x.toLowerCase().split(" · ")[0]));
  let n = 0;
  for (const it of items) { if (low.has(it.t.toLowerCase())) continue; low.add(it.t.toLowerCase()); have.push(itemLine(it)); n++; }
  S.shelfDraft[kind] = have.join("\n");
  if ($("shelftext-" + kind)) $("shelftext-" + kind).value = S.shelfDraft[kind];
  return n;
}
async function shelfShot(kind, ev) {
  const files = [...(ev.target.files || [])].slice(0, 6); if (!files.length) return;
  const msg = $("shelfmsg"); msg.className = "muted";
  let added = 0;
  for (let i = 0; i < files.length; i++) {
    msg.textContent = files.length > 1 ? `Reading screenshot ${i + 1} of ${files.length}…` : "Reading your screenshot…";
    try {
      const blob = await prepShot(files[i]);
      const r = await fetch(`/api/shelves/${kind}/ocr`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png", "x-audiotwinie": "1" }, body: blob });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't read that image.");
      added += addToDraft(kind, d.items || []);
    } catch (e) { msg.textContent = e.message; }
  }
  msg.textContent = added ? `Added ${added} ${added === 1 ? SHELF[kind].one : SHELF[kind].many}. Delete any line that isn't a title, then save.` : `Couldn't find ${SHELF[kind].one} titles in that image. Type them in below.`;
  msg.className = added ? "ok" : "muted";
  ev.target.value = "";
}
async function shelfImport(kind, btn) {
  const from = val("shelffrom-" + kind), msg = $("shelfmsg"); if (!from) return $("shelffrom-" + kind).focus();
  btn.disabled = true; msg.className = "muted"; msg.textContent = "Importing from " + SHELF[kind].site + "…";
  try {
    const d = await api("POST", `/api/shelves/${kind}/import`, { from });
    const n = addToDraft(kind, d.items || []); S.shelfSource = "import";
    msg.textContent = `Added ${n} ${n === 1 ? SHELF[kind].one : SHELF[kind].many}. Keep the ones you loved, then save.`; msg.className = "ok";
  } catch (e) { msg.textContent = e.message; }
  btn.disabled = false;
}
async function saveShelf(kind, ev) {
  ev.preventDefault();
  const btn = ev.target.querySelector("button[type=submit]"); btn.disabled = true;
  try {
    const items = shelfLines(kind).map((l) => { const [t, ...rest] = l.split(" · "); return { t, by: rest.join(" · ") }; });
    const d = await api("PUT", `/api/shelves/${kind}`, { items, source: S.shelfSource || "typed" });
    S.shelves[kind] = d.shelf; S.shelfEdit[kind] = false; S.shelfDraft[kind] = null; S.shelfMatches[kind] = null; S.shelfSource = null;
    toast(d.shelf ? "Saved. Looking for your " + SHELF[kind].twin.toLowerCase() + "…" : "Removed");
    notice(""); render(); loadShelf(kind);
  } catch (e) { notice(e.message); btn.disabled = false; }
}
function renderShelfEditor(kind) {
  const K = SHELF[kind], cur = S.shelves && S.shelves[kind];
  if (S.shelfDraft[kind] == null) S.shelfDraft[kind] = cur ? cur.items.map(itemLine).join("\n") : "";
  return h("form", { id: "shelfform", onsubmit: (ev) => saveShelf(kind, ev) },
    h("fieldset", null, h("legend", null, cur ? "Your " + K.many : "Find your " + K.twin.toLowerCase()),
      h("p", { class: "hint" }, `Add the ${K.many} you loved this year. We match you with people who ${K.verb} the same ones, and rare picks count most. Your list is only used for matching; people see the titles you share.`),
      h("label", { class: "upload", for: "shelfshot" },
        h("input", { id: "shelfshot", type: "file", accept: "image/*", multiple: true, onchange: (ev) => shelfShot(kind, ev) }),
        h("b", null, "Upload " + K.site + " screenshots"),
        h("span", { class: "muted", text: K.shotHelp + " Images aren't saved." })),
      K.importLabel ? h("div", { class: "importrow" },
        h("label", { for: "shelffrom-" + kind }, "Or import from " + K.site, h("input", { id: "shelffrom-" + kind, maxlength: 200, placeholder: K.importPh, autocomplete: "off" })),
        h("button", { type: "button", class: "btn ghost small", onclick: (ev) => shelfImport(kind, ev.currentTarget) }, "Import")) : null,
      K.importHelp ? h("p", { class: "hint", style: "margin-top:-4px", text: K.importHelp }) : null,
      h("p", { id: "shelfmsg", class: "muted", role: "status" }),
      h("label", { for: "shelftext-" + kind }, `Your ${K.many}, one per line (up to 40)`,
        h("textarea", { id: "shelftext-" + kind, rows: 9, maxlength: 6000, placeholder: K.eg, oninput: (ev) => { S.shelfDraft[kind] = ev.target.value; } }, S.shelfDraft[kind]))),
    h("div", { class: "row" },
      h("button", { class: "btn", type: "submit" }, cur ? "Save changes" : "Save and find my " + K.twin.toLowerCase()),
      cur ? h("button", { type: "button", class: "linkbtn", onclick: () => { S.shelfEdit[kind] = false; S.shelfDraft[kind] = null; render(); } }, "Cancel") : null));
}
function shelfCard(kind, it) {
  const p = it.profile, K = SHELF[kind], more = it.sharedCount - Math.min(it.shared.length, 5);
  return h("article", { class: "mcard" },
    h("div", { class: "mhead" }, avatar(p.handle),
      h("div", { style: "min-width:0" }, h("span", { class: "badge green", text: K.twin }), h("h3", { text: p.handle }))),
    h("p", { style: "margin:0;font-size:13.5px" }, h("span", { class: "muted", text: `You both ${K.verb} ` }), h("b", { text: it.shared.slice(0, 5).join(", ") }), more > 0 ? h("span", { class: "muted", text: ` and ${more} more` }) : null),
    h("div", { style: "display:grid;gap:4px" },
      h("div", { class: "row", style: "justify-content:space-between;font-size:12.5px" }, h("span", { class: "muted", text: `${it.sharedCount} shared of their ${it.theirCount}` }), h("span", { style: "font-family:var(--f-mono)", text: it.taste + "%" })),
      h("div", { class: "meter" }, h("i", { style: "width:" + Math.max(it.taste, 3) + "%" }))),
    p.self && p.self.loc ? h("p", { class: "muted", style: "margin:0;font-size:12.5px", text: "Close to " + p.self.loc }) : null,
    h("button", { class: "btn small", onclick: () => startThread(p.id) }, threadWith(p.id) ? "open chat" : "say hi anon 👋"));
}
function renderShelfTab(kind) {
  const K = SHELF[kind];
  if (!S.shelves) return S.err.shelf ? errBox(S.err.shelf, () => { S.err.shelf = null; render(); loadShelf(kind); }) : skMatches();
  const cur = S.shelves[kind];
  if (!cur || S.shelfEdit[kind]) return renderShelfEditor(kind);
  const m = S.shelfMatches[kind];
  return h("div", null,
    h("div", { class: "sharebar" }, h("div", null, h("b", null, `Your ${K.many}: ${cur.items.length}`), h("span", { class: "muted", text: cur.items.slice(0, 6).map((x) => x.t).join(", ") + (cur.items.length > 6 ? "…" : "") })),
      h("button", { class: "btn ghost small", onclick: () => { S.shelfEdit[kind] = true; render(); } }, "Edit")),
    h("div", { class: "sec-h" }, h("h2", null, K.twin + "s"), h("span", { class: "muted", text: `People who ${K.verb} the same ${K.many}. Rare picks in common rank highest.` })),
    !m ? (S.err.shelf ? errBox(S.err.shelf, () => { S.err.shelf = null; render(); loadShelf(kind); }) : skCards(4))
      : m.matches.length ? h("div", { class: "cards" }, m.matches.map((it) => shelfCard(kind, it)))
      : h("div", { class: "empty" }, h("p", { style: "margin-top:0" }, `Nobody shares your ${K.many} yet${m.total > 1 ? ` (${m.total} people have added theirs so far)` : ""}. Adding more titles widens the net, and new people are checked against you as they join.`), h("button", { class: "btn ghost small", onclick: share }, "Share Audiotwinie")));
}

function renderMusicMatches() {
  if (S.profile && !S.profile.music) return h("div", { class: "empty" }, h("p", { style: "margin-top:0" }, "Add your Spotify Wrapped card to find your music twin and people who share your top artists."), h("button", { class: "btn", onclick: () => setTab("card") }, "Add my Wrapped card"));
  if (!S.profile) return h("div", { class: "empty" }, h("p", null, "Save your card first, then your matches show up here."), h("button", { class: "btn", onclick: () => setTab("card") }, "Fill in my card"));
  if (!S.matches) return S.err.matches ? errBox(S.err.matches, () => { S.err.matches = null; render(); loadMatches(); }) : skMatches();
  const m = S.matches;
  return h("div", null,
    h("div", { class: "sharebar" }, h("div", null, h("b", null, "help ur twin find u"), h("span", { class: "muted", text: "Post your twin card to your story. More people joining means better odds." })), h("button", { class: "btn small", onclick: () => openShareCard(false) }, "Share my card")),
    h("div", { class: "sec-h" }, h("h2", null, "ur twins"), h("span", { class: "muted", text: "People whose details fit your twin's card, or whose twin card fits you." })),
    m.twins.length ? h("div", { class: "cards" }, m.twins.map((it) => matchCard(it, true)))
      : h("div", { class: "empty" }, h("p", { style: "margin-top:0" }, "No twin yet. Every new card is checked against yours, so check back. The more people join, the better your odds."), h("button", { class: "btn ghost small", onclick: share }, "Share Audiotwinie")),
    h("div", { class: "sec-h" }, h("h2", null, "almost twins"), h("span", { class: "muted", text: "closest taste by shared top artists + genre" })),
    m.near.length ? h("div", { class: "cards" }, m.near.map((it) => matchCard(it, false)))
      : h("div", { class: "empty", text: "Nobody shares your top artists yet. Adding more artists to your card widens the net." }));
}

// ---------- threads ----------
async function loadThreads() {
  try { S.threads = (await api("GET", "/api/threads")).threads; } catch {}
}
async function startThread(uid) {
  try {
    const { thread } = await api("POST", "/api/threads", { userId: uid });
    upsertThread(thread);
    S.tab = "inbox"; S.mobileOpen = true;
    await openThread(thread.id);
  } catch (e) { notice(e.message); }
}
function upsertThread(t) {
  const i = S.threads.findIndex((x) => x.id === t.id);
  if (i >= 0) S.threads[i] = t; else S.threads.push(t);
  S.threads.sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
}
async function openThread(id) {
  S.openTid = id; S.msgs = []; S.mode = "text"; S.mobileOpen = true; S.msgsLoading = true;
  render();
  try {
    S.msgs = (await api("GET", `/api/threads/${id}/messages`)).messages; S.msgsLoading = false;
    const t = S.threads.find((x) => x.id === id);
    if (t && t.unread) { t.unread = false; api("POST", `/api/threads/${id}/read`).catch(() => {}); }
    render();
    const m = document.querySelector(".msgs"); if (m) m.scrollTop = m.scrollHeight;
  } catch (e) { S.msgsLoading = false; notice(e.message); render(); }
}
function renderInbox() {
  if (!S.threads.length) return h("div", { class: "empty" }, h("p", null, "No chats yet. Find someone in Matches and say hi. They only see your nickname until you both reveal."), h("button", { class: "btn ghost", onclick: () => setTab("matches") }, "See my matches"));
  if (!S.openTid || !S.threads.find((t) => t.id === S.openTid)) { S.openTid = null; if (matchMedia("(min-width:721px)").matches) setTimeout(() => openThread(S.threads[0].id)); }
  const cur = S.threads.find((t) => t.id === S.openTid);
  const list = h("div", { class: "tlist" }, S.threads.map((t) =>
    h("button", { class: "titem", "aria-current": String(t.id === S.openTid), onclick: () => openThread(t.id) },
      avatar(t.other.handle, true),
      h("span", { class: "tx" },
        h("span", null, h("b", { text: t.other.handle }), t.unread ? h("span", { class: "dot", "aria-label": "unread" }) : null),
        h("span", { class: "p", text: t.preview ? (t.lastFromMe ? "You: " : "") + t.preview : "No messages yet" })))));
  return h("div", { class: "inbox" + (cur && S.mobileOpen ? " open" : "") }, list, cur ? renderThread(cur) : h("div", { class: "thread" }));
}
function revealBox(t) {
  const oh = t.other.handle;
  const hasContact = !!(S.profile && S.profile.contact);
  const offer = (on) => api("POST", `/api/threads/${t.id}/reveal`, { reveal: on }).then((d) => { upsertThread(d.thread); render(); }).catch((e) => notice(e.message));
  const needContact = hasContact ? null : h("span", { class: "muted small" }, "Add a private contact on ", h("button", { class: "linkbtn", onclick: () => setTab("card") }, "your card"), " first.");
  if (t.theirContact !== null && t.theirContact !== undefined)
    return h("div", { class: "reveal" }, h("b", null, "You both said yes. 🎉"), h("div", null, oh + "'s contact: ", h("span", { class: "contact", text: t.theirContact || "(they left it blank)" })));
  if (t.iRevealed)
    return h("div", { class: "reveal" }, h("span", null, "You offered to swap contacts. Yours stays hidden until " + oh + " says yes too."), h("div", null, h("button", { class: "linkbtn", onclick: () => offer(false) }, "Take it back")));
  if (t.theyRevealed)
    return h("div", { class: "reveal" }, h("span", null, oh + " wants to swap contacts. Say yes and you'll both see each other's."),
      h("div", { class: "row" }, h("button", { class: "btn small", disabled: !hasContact, onclick: () => offer(true) }, "Yes, swap contacts"), needContact));
  return h("div", { class: "reveal" }, h("span", null, "Swap contacts when it feels right. Nothing is shared until you both agree."),
    h("div", { class: "row" }, h("button", { class: "btn small ghost", disabled: !hasContact, onclick: () => offer(true) }, "Offer to swap contacts"), needContact));
}
function safetyMenu(t) {
  return h("div", { class: "row small" },
    h("button", { class: "linkbtn", onclick: () => blockUser(t) }, "Block"),
    h("button", { class: "linkbtn", onclick: () => reportUser(t) }, "Report"));
}
function renderThread(t) {
  const oh = t.other.handle;
  const msgs = S.msgsLoading && !S.msgs.length ? skMsgs() : h("div", { class: "msgs", "aria-live": "polite" }, S.msgs.length ? S.msgs.map((m) => {
    const mine = m.from === S.user.id;
    if (m.kind === "song") {
      const inner = [h("span", { class: "art", text: "♫" }),
        h("span", { class: "meta" }, h("b", { text: m.title }), h("span", { text: (m.artist ? m.artist + " · " : "") + (mine ? "you sent" : oh + " sent") })),
        m.url ? h("span", { class: "play", "aria-hidden": "true", text: "▶" }) : null];
      return m.url ? h("a", { class: "track" + (mine ? " mine" : ""), href: m.url, target: "_blank", rel: "noopener noreferrer nofollow", "aria-label": "Listen to " + m.title }, inner)
        : h("div", { class: "track" + (mine ? " mine" : "") }, inner);
    }
    return h("div", { class: "msg" + (mine ? " mine" : "") }, h("span", { text: m.text }), h("div", { class: "t", text: mine ? "You" : oh }));
  }) : h("p", { class: "muted", style: "margin:auto;text-align:center" }, t.startedByMe ? "Say hi. " + oh + " only sees your nickname." : oh + " opened a chat with you."));
  const compose = h("form", { class: "compose", onsubmit: sendMsg },
    h("div", { class: "mode" },
      h("button", { type: "button", "aria-pressed": String(S.mode === "text"), onclick: () => { S.mode = "text"; render(); } }, "Message"),
      h("button", { type: "button", "aria-pressed": String(S.mode === "song"), onclick: () => { S.mode = "song"; render(); } }, "♫ Send a song")),
    S.mode === "text"
      ? h("div", { class: "row" }, h("input", { id: "msgtext", maxlength: 1000, placeholder: "Write a message", autocomplete: "off", "aria-label": "Message" }), h("button", { class: "btn small", type: "submit" }, "Send"))
      : h("div", { class: "row" },
          h("input", { id: "songtitle", maxlength: 100, placeholder: "Song title", "aria-label": "Song title", required: true }),
          h("input", { id: "songartist", maxlength: 80, placeholder: "Artist", "aria-label": "Artist" }),
          h("input", { id: "songurl", maxlength: 300, type: "url", placeholder: "Spotify link (optional)", "aria-label": "Spotify link" }),
          h("button", { class: "btn small", type: "submit" }, "Send song")));
  return h("div", { class: "thread" },
    h("div", { class: "thead" },
      h("div", { class: "trow" },
        h("div", { class: "who" }, h("button", { class: "linkbtn back", "aria-label": "Back to chats", onclick: () => { S.mobileOpen = false; render(); } }, "‹"), avatar(oh, true), h("h3", { text: oh })),
        safetyMenu(t)),
      chipsFor(t.other.self), revealBox(t)),
    msgs, compose);
}
let sending = false;
async function sendMsg(ev) {
  ev.preventDefault();
  if (sending || !S.openTid) return;
  let body;
  if (S.mode === "text") { const t = val("msgtext"); if (!t) return; body = { kind: "text", text: t }; }
  else { const title = val("songtitle"); if (!title) return; body = { kind: "song", title, artist: val("songartist"), url: val("songurl") }; }
  sending = true;
  try {
    const { message } = await api("POST", `/api/threads/${S.openTid}/messages`, body);
    addMsg(S.openTid, message);
    ["msgtext", "songtitle", "songartist", "songurl"].forEach((id) => { const e = $(id); if (e) e.value = ""; });
    S.mode = "text"; notice(""); render();
    const i = $("msgtext"); if (i) i.focus();
  } catch (e) { notice(e.message); }
  finally { sending = false; }
}
function addMsg(tid, m) {
  if (tid !== S.openTid || S.msgs.some((x) => x.id === m.id)) return;
  S.msgs.push(m);
}
function blockUser(t) {
  const d = $("dlg");
  d.replaceChildren(h("form", { method: "dialog" },
    h("h2", null, "Block " + t.other.handle + "?"),
    h("p", null, "You won't see each other in matches, and this chat disappears for both of you."),
    h("div", { class: "row" }, h("button", { class: "btn danger", value: "yes" }, "Block"), h("button", { class: "btn ghost", value: "no" }, "Cancel"))));
  d.onclose = async () => {
    if (d.returnValue !== "yes") return;
    try { await api("POST", "/api/block", { userId: t.other.id }); toast("Blocked"); await afterBlock(); } catch (e) { notice(e.message); }
  };
  d.showModal();
}
function reportUser(t, extra) {
  const d = $("dlg");
  d.replaceChildren(h("form", { method: "dialog" },
    h("h2", null, "Report " + t.other.handle),
    h("p", { class: "muted", style: "margin:0" }, "We'll review it. Reporting also blocks them."),
    h("label", { for: "rreason" }, "What's wrong?", h("select", { id: "rreason" },
      [["spam", "Spam or scam"], ["harassment", "Harassment or hate"], ["inappropriate", "Sexual or inappropriate"], ["underage", "Seems under 18"], ["impersonation", "Pretending to be someone"], ["other", "Something else"]]
        .map(([v, l]) => h("option", { value: v }, l)))),
    h("label", { for: "rdetails" }, "Details (optional)", h("textarea", { id: "rdetails", rows: 3, maxlength: 1000 })),
    h("div", { class: "row" }, h("button", { class: "btn danger", value: "yes" }, "Report and block"), h("button", { class: "btn ghost", value: "no" }, "Cancel"))));
  d.onclose = async () => {
    if (d.returnValue !== "yes") return;
    try { await api("POST", "/api/report", { userId: t.other.id, threadId: t.id, reason: $("rreason").value, details: (extra ? extra + "\n" : "") + $("rdetails").value }); toast("Reported. Thanks for keeping it friendly."); await afterBlock(); }
    catch (e) { notice(e.message); }
  };
  d.showModal();
}
async function afterBlock() {
  S.openTid = null; S.msgs = []; S.mobileOpen = false;
  if (S.openRoom === "__circle") { loadCircle(); loadCircleMsgs(); } else if (S.openRoom) openRoom(S.openRoom, true);
  await loadThreads(); loadMatches(); render();
}

// ---------- live updates ----------
let wsDelay = 1000;
function connectWs() {
  if (S.ws) return;
  const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
  S.ws = ws;
  ws.onopen = () => { if (wsDelay > 1000) { loadThreads().then(render); if (S.openTid) openThread(S.openTid); } wsDelay = 1000; };
  ws.onmessage = (ev) => {
    let d; try { d = JSON.parse(ev.data); } catch { return; }
    if (d.type === "message") {
      addMsg(d.threadId, d.message);
      if (d.threadId === S.openTid && S.tab === "inbox" && !document.hidden && d.message.from !== S.user.id) api("POST", `/api/threads/${d.threadId}/read`).catch(() => {});
      render();
    } else if (d.type === "thread") {
      if (d.thread.id === S.openTid && S.tab === "inbox" && !document.hidden) d.thread.unread = false;
      upsertThread(d.thread); render();
      if (d.thread.unread && document.hidden) document.title = "(new) Audiotwinie";
    } else if (d.type === "circle") {
      loadCircle();
    } else if (d.type === "circlemsg") {
      if (S.openRoom === "__circle" && S.tab === "rooms") { if (!(S.circleMsgs || []).find((m) => m.id === d.message.id)) (S.circleMsgs = S.circleMsgs || []).push(d.message); }
      else if (d.message.from !== S.user.id) S.circleUnread = true;
      render();
    } else if (d.type === "room") {
      if (d.room === S.openRoom && S.tab === "rooms") { if (!S.roomMsgs.find((m) => m.id === d.message.id)) S.roomMsgs.push(d.message); }
      else if (d.message.from !== S.user.id) { S.roomUnread = S.roomUnread || new Set(); S.roomUnread.add(d.room); }
      const r = (S.rooms || []).find((x) => x.key === d.room); if (r) { r.last = d.message; r.today = (r.today || 0) + 1; }
      render();
    } else if (d.type === "refresh") {
      if (S.openRoom === "__circle") { loadCircle(); loadCircleMsgs(); } else if (S.openRoom) openRoom(S.openRoom, true);
      loadThreads().then(() => { if (!S.threads.find((t) => t.id === S.openTid)) { S.openTid = null; S.msgs = []; } render(); });
      loadMatches();
    }
  };
  ws.onclose = (ev) => {
    S.ws = null;
    if (ev.code === 4001) { location.href = "/"; return; }
    setTimeout(connectWs, wsDelay);
    wsDelay = Math.min(wsDelay * 2, 30000);
  };
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    document.title = "Audiotwinie · meet your Wrapped audio twin";
    const t = S.threads.find((x) => x.id === S.openTid);
    if (t && t.unread && S.tab === "inbox") { t.unread = false; api("POST", `/api/threads/${t.id}/read`).catch(() => {}); render(); }
  }
});

// ---------- rooms ----------
async function loadRooms() {
  if (!S.profile) return;
  try { S.rooms = (await api("GET", "/api/rooms")).rooms; S.err.rooms = null; if (S.tab === "rooms") render(); } catch (e) { if (!S.rooms) { S.err.rooms = e.message; if (S.tab === "rooms") render(); } }
}
async function openRoom(key, quiet) {
  if (key === "__circle") { S.openRoom = key; S.roomMobile = true; S.circleUnread = false; render(); loadCircle(); loadCircleMsgs(); return; }
  if (!quiet) { S.openRoom = key; S.roomMsgs = []; S.roomMobile = true; S.roomLoading = true; if (S.roomUnread) S.roomUnread.delete(key); render(); }
  try { const d = await api("GET", `/api/rooms/${encodeURIComponent(key)}/messages`); if (S.openRoom === key) { S.roomMsgs = d.messages; S.roomLoading = false; render(); } }
  catch (e) { S.roomLoading = false; notice(e.message); render(); }
}
async function sendRoomMsg(ev) {
  ev.preventDefault();
  const text = val("roomtext"); if (!text) return;
  const key = S.openRoom;
  try { const d = await api("POST", `/api/rooms/${encodeURIComponent(key)}/messages`, { text }); $("roomtext").value = "";
    if (S.openRoom === key && !S.roomMsgs.find((m) => m.id === d.message.id)) S.roomMsgs.push(d.message);
    const r = (S.rooms || []).find((x) => x.key === key); if (r) r.last = d.message; render(); }
  catch (e) { notice(e.message); }
}
function personMenu(m, room) {
  const d = $("dlg"), t = { id: null, other: { id: m.from, handle: m.handle } };
  d.replaceChildren(h("form", { method: "dialog" },
    h("div", { class: "row" }, avatar(m.handle), h("h2", { style: "margin:0", text: m.handle })),
    h("p", { class: "muted", style: "margin:0" }, "Also a " + room.name + " fan. Start a private, anonymous chat, or keep the room friendly."),
    h("button", { class: "btn", value: "hi" }, "Say hi privately"),
    h("div", { class: "row" }, h("button", { class: "btn ghost small", value: "block" }, "Block"), h("button", { class: "btn ghost small", value: "report" }, "Report"), h("button", { class: "linkbtn", value: "" }, "Cancel"))));
  d.onclose = () => {
    const v = d.returnValue; d.onclose = null;
    if (v === "hi") startThread(m.from);
    else if (v === "block") setTimeout(() => blockUser(t));
    else if (v === "report") setTimeout(() => reportUser(t, `[room: ${room.name}] "${m.text}"`));
  };
  d.returnValue = ""; d.showModal();
}
function renderRooms() {
  if (!S.profile) return h("div", { class: "empty" }, h("p", null, "Save your card first, then join rooms for your top artists."), h("button", { class: "btn", onclick: () => setTab("card") }, "Fill in my card"));
  if (!S.rooms) return S.err.rooms ? errBox(S.err.rooms, () => { S.err.rooms = null; render(); loadRooms(); }) : skInbox();
  if (!S.rooms.length) return h("div", { class: "empty" }, h("p", null, "Rooms are group chats for fans of the same artist. Add your top artists to your card to join."), h("button", { class: "btn", onclick: () => setTab("card") }, "Add my top artists"));
  if (S.openRoom !== "__circle" && (!S.openRoom || !S.rooms.find((r) => r.key === S.openRoom))) { S.openRoom = null; if (matchMedia("(min-width:721px)").matches) setTimeout(() => openRoom("__circle")); }
  const cur = S.rooms.find((r) => r.key === S.openRoom);
  const list = h("div", { class: "tlist" },
    h("p", { class: "muted small", style: "margin:4px 4px 6px" }, "Your circle"),
    h("button", { class: "titem circle-item", "aria-current": String(S.openRoom === "__circle"), onclick: () => openRoom("__circle") },
      h("span", { class: "av sm circ", "aria-hidden": "true" }),
      h("span", { class: "tx" },
        h("span", null, h("b", { text: "Taste circle" }), S.circleUnread ? h("span", { class: "dot", "aria-label": "new messages" }) : null),
        h("span", { class: "p", text: S.circle ? S.circle.members.length + " of " + S.circle.max + " · " + (S.circle.top.join(", ") || "just started") : "A small group of near twins. Tap to join." }))),
    h("p", { class: "muted small", style: "margin:14px 4px 6px" }, "Artist rooms · open to every fan"),
    S.rooms.map((r) => h("button", { class: "titem", "aria-current": String(r.key === S.openRoom), onclick: () => openRoom(r.key) },
      h("span", { class: "av sm room", "aria-hidden": "true", text: "♫" }),
      h("span", { class: "tx" },
        h("span", null, h("b", { text: r.name }), S.roomUnread && S.roomUnread.has(r.key) ? h("span", { class: "dot", "aria-label": "new messages" }) : null),
        h("span", { class: "p", text: r.members + (r.members === 1 ? " fan" : " fans") + (r.last ? " · " + r.last.handle + ": " + r.last.text : " · no messages yet") })))));
  let view = h("div", { class: "thread" });
  if (S.openRoom === "__circle") view = renderCircle();
  else if (cur) {
    const msgs = S.roomLoading && !(S.roomMsgs || []).length ? skMsgs() : h("div", { class: "msgs", "aria-live": "polite" }, S.roomMsgs && S.roomMsgs.length ? S.roomMsgs.map((m) => {
      const mine = m.from === S.user.id;
      return mine ? h("div", { class: "msg mine" }, h("span", { text: m.text }), h("div", { class: "t", text: "You" }))
        : h("div", { class: "msg" }, h("button", { class: "linkbtn who-btn", onclick: () => personMenu(m, cur) }, m.handle), h("span", { text: m.text }));
    }) : h("p", { class: "muted", style: "margin:auto;text-align:center" }, "Be the first to say hi to fellow " + cur.name + " fans 👋"));
    view = h("div", { class: "thread room" },
      h("div", { class: "thead" }, h("div", { class: "trow" },
        h("div", { class: "who" }, h("button", { class: "linkbtn back", "aria-label": "Back to rooms", onclick: () => { S.roomMobile = false; render(); } }, "‹"),
          h("span", { class: "av sm room", "aria-hidden": "true", text: "♫" }), h("div", null, h("h3", { text: cur.name }), h("span", { class: "muted small", text: cur.members + (cur.members === 1 ? " fan" : " fans") + " · tap a name to say hi privately" }))))),
      msgs,
      h("form", { class: "compose", onsubmit: sendRoomMsg },
        h("div", { class: "row" }, h("input", { id: "roomtext", maxlength: 500, placeholder: "Message the " + cur.name + " room", autocomplete: "off", "aria-label": "Message" }), h("button", { class: "btn small", type: "submit" }, "Send"))));
  }
  return h("div", { class: "inbox" + ((cur || S.openRoom === "__circle") && S.roomMobile ? " open" : "") }, list, view);
}

// ---------- taste circles ----------
async function loadCircle() {
  if (!S.profile) return;
  try { S.circle = (await api("GET", "/api/circle")).circle; S.circleLoaded = true; if (S.tab === "rooms") render(); } catch (e) { if (e.status !== 429) notice(e.message); }
}
async function loadCircleMsgs() {
  if (!S.circle) { S.circleMsgs = []; return; }
  try { S.circleMsgs = (await api("GET", "/api/circle/messages")).messages; if (S.tab === "rooms") render(); } catch (e) { if (e.status !== 404) notice(e.message); }
}
async function joinCircle(invite) {
  try { S.circle = (await api("POST", "/api/circle/join", invite ? { invite } : {})).circle; S.circleMsgs = []; render(); loadCircleMsgs(); }
  catch (e) { notice(e.message); if (invite) return joinCircle(); }
}
async function sendCircleMsg(ev) {
  ev.preventDefault();
  let body;
  if (S.circleMode === "song") { const title = val("ctitle"); if (!title) return; body = { kind: "song", title, artist: val("cartist"), url: val("curl") }; }
  else { const text = val("ctext"); if (!text) return; body = { kind: "text", text }; }
  try {
    const { message } = await api("POST", "/api/circle/messages", body);
    if (!(S.circleMsgs || []).find((m) => m.id === message.id)) (S.circleMsgs = S.circleMsgs || []).push(message);
    ["ctext", "ctitle", "cartist", "curl"].forEach((id) => { const e = $(id); if (e) e.value = ""; });
    S.circleMode = "text"; notice(""); render();
  } catch (e) { notice(e.message); }
}
function circleMember(m) {
  if (m.me) return;
  const d = $("dlg"), t = { id: null, other: { id: m.id, handle: m.handle } };
  d.replaceChildren(h("form", { method: "dialog" },
    h("div", { class: "row" }, avatar(m.handle), h("h2", { style: "margin:0", text: m.handle })),
    m.shared && m.shared.length ? h("p", { class: "muted", style: "margin:0" }, "You both love ", h("b", { text: m.shared.join(", ") })) : null,
    h("button", { class: "btn", value: "hi" }, "Say hi privately"),
    h("div", { class: "row" }, h("button", { class: "btn ghost small", value: "block" }, "Block"), h("button", { class: "btn ghost small", value: "report" }, "Report"), h("button", { class: "linkbtn", value: "" }, "Cancel"))));
  d.onclose = () => {
    const v = d.returnValue; d.onclose = null;
    if (v === "hi") startThread(m.id);
    else if (v === "block") setTimeout(() => blockUser(t));
    else if (v === "report") setTimeout(() => reportUser(t, "[taste circle " + S.circle.id + "]"));
  };
  d.returnValue = ""; d.showModal();
}
function leaveCircle() {
  const d = $("dlg");
  d.replaceChildren(h("form", { method: "dialog" }, h("h2", null, "Leave this circle?"),
    h("p", null, "You'll stop seeing its chat and playlist. You can join a new circle afterwards."),
    h("div", { class: "row" }, h("button", { class: "btn danger", value: "yes" }, "Leave"), h("button", { class: "btn ghost", value: "no" }, "Stay"))));
  d.onclose = async () => { if (d.returnValue !== "yes") return; try { await api("POST", "/api/circle/leave"); S.circle = null; S.circleMsgs = []; render(); } catch (e) { notice(e.message); } };
  d.showModal();
}
async function inviteCircle() {
  const url = location.origin + "/?circle=" + S.circle.id + "&s=circle";
  const text = "Join my taste circle on Audiotwinie: a small group chat + shared playlist for people with the same music taste.";
  try { if (navigator.share) await navigator.share({ title: "Audiotwinie", text, url }); else { await navigator.clipboard.writeText(url); toast("Invite link copied"); } } catch {}
}
function renderCircle() {
  const back = h("button", { class: "linkbtn back", "aria-label": "Back to groups", onclick: () => { S.roomMobile = false; render(); } }, "‹");
  if (!S.circleLoaded) return h("div", { class: "thread", role: "status", "aria-label": "Loading" }, h("div", { class: "thead" }, h("div", { class: "who" }, h("i", { class: "sk sk-av sm" }), skl("140px"))), skMsgs(), h("div"));
  const c = S.circle;
  if (!c) return h("div", { class: "thread room" },
    h("div", { class: "thead" }, h("div", { class: "who" }, back, h("h3", null, "Taste circles"))),
    h("div", { class: "circle-intro" },
      h("span", { class: "circ big", "aria-hidden": "true" }),
      h("h2", null, "ur own little group of near twins"),
      h("p", { class: "muted" }, "We put you in a small circle (up to 8 people) who share your top artists. You get a group chat and a shared playlist. Nicknames only, and you can leave any time."),
      h("button", { class: "btn", onclick: () => joinCircle() }, "Find my circle")));
  const songs = (S.circleMsgs || []).filter((m) => m.kind === "song");
  const tabs = h("div", { class: "mode" },
    h("button", { type: "button", "aria-pressed": String(S.circleView !== "playlist"), onclick: () => { S.circleView = "chat"; render(); } }, "Chat"),
    h("button", { type: "button", "aria-pressed": String(S.circleView === "playlist"), onclick: () => { S.circleView = "playlist"; render(); } }, "Playlist (" + songs.length + ")"));
  const members = h("div", { class: "cmembers" }, c.members.map((m) =>
    h("button", { class: "cmember" + (m.me ? " me" : ""), disabled: m.me, onclick: () => circleMember(m), title: m.me ? "You" : "Say hi, block or report" },
      avatar(m.handle, true), h("span", { text: m.me ? "You" : m.handle }), m.revealed ? h("i", { class: "rv", title: "Shared contact", text: "•" }) : null)),
    c.members.length < c.max ? h("button", { class: "cmember add", onclick: inviteCircle }, h("span", { text: "+ Invite" })) : null);
  const revealed = c.members.filter((m) => !m.me && m.contact !== undefined);
  const hasContact = !!(S.profile && S.profile.contact);
  const reveal = h("div", { class: "reveal" },
    c.iRevealed
      ? h("span", null, "Your contact is shared with this circle. ", h("button", { class: "linkbtn", onclick: () => api("POST", "/api/circle/reveal", { reveal: false }).then((d) => { S.circle = d.circle; render(); }) }, "Stop sharing"))
      : h("span", null, "Contacts stay hidden. Share yours and you'll see everyone else who shared theirs. ",
          h("button", { class: "linkbtn", disabled: !hasContact, onclick: () => api("POST", "/api/circle/reveal", { reveal: true }).then((d) => { S.circle = d.circle; render(); }).catch((e) => notice(e.message)) }, hasContact ? "Share my contact" : "Add a contact on your card first")),
    revealed.length ? h("div", null, revealed.map((m) => h("div", null, m.handle + ": ", h("span", { class: "contact", text: m.contact || "(left blank)" })))) : null);
  const msgView = S.circleView === "playlist"
    ? h("div", { class: "msgs" }, songs.length ? songs.slice().reverse().map((m) => {
        const inner = [h("span", { class: "art", text: "♫" }), h("span", { class: "meta" }, h("b", { text: m.title }), h("span", { text: (m.artist ? m.artist + " · " : "") + "added by " + (m.from === S.user.id ? "you" : m.handle) })), m.url ? h("span", { class: "play", "aria-hidden": "true", text: "▶" }) : null];
        return m.url ? h("a", { class: "track", href: m.url, target: "_blank", rel: "noopener noreferrer nofollow" }, inner) : h("div", { class: "track" }, inner);
      }) : h("p", { class: "muted", style: "margin:auto;text-align:center" }, "No songs yet. Add the first one to your circle's playlist."))
    : h("div", { class: "msgs", "aria-live": "polite" }, (S.circleMsgs || []).length ? S.circleMsgs.map((m) => {
        const mine = m.from === S.user.id;
        const who = mine ? null : h("button", { class: "linkbtn who-btn", onclick: () => { const mm = c.members.find((x) => x.id === m.from); if (mm) circleMember(mm); } }, m.handle);
        if (m.kind === "song") {
          const inner = [h("span", { class: "art", text: "♫" }), h("span", { class: "meta" }, h("b", { text: m.title }), h("span", { text: (m.artist ? m.artist + " · " : "") + (mine ? "you added" : m.handle + " added") }))];
          return m.url ? h("a", { class: "track" + (mine ? " mine" : ""), href: m.url, target: "_blank", rel: "noopener noreferrer nofollow" }, inner) : h("div", { class: "track" + (mine ? " mine" : "") }, inner);
        }
        return mine ? h("div", { class: "msg mine" }, h("span", { text: m.text }), h("div", { class: "t", text: "You" })) : h("div", { class: "msg" }, who, h("span", { text: m.text }));
      }) : h("p", { class: "muted", style: "margin:auto;text-align:center" }, c.members.length > 1 ? "Say hi to your circle 👋" : "You started this circle. New people with your taste get added as they join. Invite friends to fill it faster."));
  const compose = h("form", { class: "compose", onsubmit: sendCircleMsg },
    h("div", { class: "mode" },
      h("button", { type: "button", "aria-pressed": String(S.circleMode !== "song"), onclick: () => { S.circleMode = "text"; render(); } }, "Message"),
      h("button", { type: "button", "aria-pressed": String(S.circleMode === "song"), onclick: () => { S.circleMode = "song"; render(); } }, "♫ Add a song")),
    S.circleMode === "song"
      ? h("div", { class: "row" }, h("input", { id: "ctitle", maxlength: 100, placeholder: "Song title", required: true, "aria-label": "Song title" }), h("input", { id: "cartist", maxlength: 80, placeholder: "Artist", "aria-label": "Artist" }), h("input", { id: "curl", maxlength: 300, type: "url", placeholder: "Link (optional)", "aria-label": "Link" }), h("button", { class: "btn small", type: "submit" }, "Add"))
      : h("div", { class: "row" }, h("input", { id: "ctext", maxlength: 1000, placeholder: "Message your circle", autocomplete: "off", "aria-label": "Message" }), h("button", { class: "btn small", type: "submit" }, "Send")));
  return h("div", { class: "thread room" },
    h("div", { class: "thead" },
      h("div", { class: "trow" },
        h("div", { class: "who" }, back, h("span", { class: "av sm circ", "aria-hidden": "true" }),
          h("div", null, h("h3", null, "Your taste circle"), h("span", { class: "muted small", text: c.members.length + " of " + c.max + (c.top.length ? " · " + c.top.join(", ") : "") }))),
        h("div", { class: "row small" }, h("button", { class: "linkbtn", onclick: inviteCircle }, "Invite"), h("button", { class: "linkbtn", onclick: leaveCircle }, "Leave"))),
      members, reveal, tabs),
    msgView, compose);
}

// ---------- admin ----------
let adminTimer = null;
async function loadAdmin() {
  try {
    const [reports, stats, users, nudge] = await Promise.all([api("GET", "/api/admin/reports"), api("GET", "/api/admin/analytics?days=" + (S.statDays || 7)), api("GET", "/api/admin/users"), api("GET", "/api/admin/share-nudge").catch(() => null)]);
    S.reports = reports; S.stats = stats; S.users = users.users; S.nudge = nudge; if (S.tab === "admin") render();
  } catch (e) { notice(e.message); }
  clearTimeout(adminTimer);
  adminTimer = setTimeout(() => { if (S.tab === "admin" && !document.hidden) loadAdmin(); }, 30000);
}
function statsView() {
  const st = S.stats; if (!st) return null;
  const tile = (label, big, small) => h("div", { class: "stat" }, h("span", { class: "muted small", text: label }), h("b", { text: String(big) }), small ? h("span", { class: "muted small", text: small }) : null);
  const f = Object.fromEntries(st.funnel.map((x) => [x.kind, x]));
  const dayBtn = (d, l) => h("button", { class: "tab", "aria-selected": String((S.statDays || 7) === d), onclick: () => { S.statDays = d; loadAdmin(); } }, l);
  const table = (cols, rows) => rows.length ? h("div", { class: "tablewrap" }, h("table", null, h("tr", null, cols.map(([, l]) => h("th", { text: l }))), rows.map((r) => h("tr", null, cols.map(([k]) => h("td", { text: r[k] })))))) : h("p", { class: "muted small", text: "No data yet." });
  return h("div", { class: "stats" },
    h("div", { class: "sec-h" }, h("h2", null, "Analytics"), h("div", { class: "row daybtns" }, dayBtn(1, "24h"), dayBtn(7, "7 days"), dayBtn(30, "30 days"))),
    h("p", { class: "muted small", style: "margin:-6px 0 12px" }, "Live, refreshes every 30 seconds. Times are Pacific. Big number is the selected period."),
    h("div", { class: "tiles" },
      tile("Unique visitors", f.view.uniqueVisitors, f.view.uniqueVisitors24 + " in 24h"),
      tile("New accounts", f.signup.total, f.signup.last24 + " in 24h"),
      tile("Cards saved", f.card.total, f.card.last24 + " in 24h"),
      tile("Chats started", f.thread.total, f.thread.last24 + " in 24h"),
      tile("Messages", f.message.total + f.song.total, f.song.total + " were songs"),
      tile("Mutual reveals", f.reveal.total, f.reveal.last24 + " in 24h")),
    h("h3", { class: "sub" }, "Funnel"),
    table([["label", "Step"], ["total", "Period"], ["last24", "Last 24h"]], st.funnel.map((x) => ({ ...x, total: x.kind === "view" ? `${x.total} (${x.uniqueVisitors} unique)` : x.total }))),
    h("h3", { class: "sub" }, "Where visitors come from"),
    h("p", { class: "muted small", style: "margin:0 0 8px" }, "Add ?s=tiktok (or instagram, reddit…) to links you post to track each channel."),
    table([["source", "Source"], ["visitors", "Visitors"]], st.sources),
    h("h3", { class: "sub" }, "By day"),
    table([["day", "Day"], ["visitors", "Visitors"], ["signups", "Sign-ups"], ["cards", "Cards"], ["chats", "Chats"], ["messages", "Msgs"], ["reveals", "Reveals"]], st.byDay),
    h("h3", { class: "sub" }, "Last 24 hours by hour"),
    table([["hour", "Hour"], ["visitors", "Visitors"], ["signups", "Sign-ups"]], st.byHour),
    h("h3", { class: "sub" }, "Devices"),
    table([["device", "Device"], ["visitors", "Visitors"]], st.devices),
    h("p", { class: "muted small" }, `All time: ${st.allTime.users} accounts · ${st.allTime.cards} cards · ${st.allTime.chats} chats · ${st.allTime.messages} messages · ${st.allTime.reveals} mutual reveals`),
    usersView(),
    h("h2", { style: "margin:28px 0 12px" }, "Reports"));
}
const fmtTime = (t) => t ? new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
function userRows() {
  const qy = (S.userQuery || "").toLowerCase();
  return (S.users || []).map((u) => ({
    email: u.email, joined: fmtTime(u.created_at), nickname: u.handle || "", 
    card: u.handle && !u.self_loc ? "(films/books only)" : u.handle ? `${u.self_loc}, ${u.self_age}, ${u.self_sign}, ${u.self_time}` : "(no card yet)",
    twin: u.handle && u.twin_loc ? `${u.twin_loc}, ${u.twin_age}, ${u.twin_sign}, ${u.twin_time}` : "",
    artists: (u.artists || []).join(", "), chats: u.chats, sent: u.messages_sent,
    status: u.banned ? "banned" : !u.adult ? "not past 18+" : u.handle ? "active" : "no card",
    last: fmtTime(u.last_active),
  })).filter((r) => !qy || JSON.stringify(r).toLowerCase().includes(qy));
}
function downloadUsersCsv() {
  const rows = userRows();
  const cols = ["email", "joined", "nickname", "card", "twin", "artists", "chats", "sent", "status", "last"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "audiotwinie-users-" + new Date().toISOString().slice(0, 10) + ".csv";
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function usersView() {
  if (!S.users) return null;
  const rows = userRows();
  const cols = [["email", "Email"], ["joined", "Joined"], ["status", "Status"], ["nickname", "Nickname"], ["card", "Their card"], ["twin", "Twin they're looking for"], ["artists", "Top artists"], ["chats", "Chats"], ["sent", "Msgs sent"], ["last", "Last active"]];
  return h("div", null,
    h("div", { class: "sec-h", style: "margin-top:28px" }, h("h2", null, `Users (${S.users.length})`),
      h("div", { class: "row" },
        h("input", { id: "userq", placeholder: "Search", style: "width:180px;padding:7px 12px;border-radius:99px", value: S.userQuery || "", oninput: (e) => { S.userQuery = e.target.value; render(); } }),
        h("button", { class: "btn small", onclick: downloadUsersCsv }, "Download CSV"))),
    rows.length ? h("div", { class: "tablewrap", style: "max-height:520px;overflow:auto" }, h("table", null,
      h("tr", null, cols.map(([, l]) => h("th", { text: l }))),
      rows.slice(0, 500).map((r) => h("tr", null, cols.map(([k]) => h("td", { text: r[k] })))))) : h("p", { class: "muted small", text: "No users match." }));
}

function nudgeView() {
  const n = S.nudge; if (!n) return null;
  const send = () => {
    const d = $("dlg");
    d.replaceChildren(h("form", { method: "dialog" },
      h("h2", null, `Email ${n.pending} card owners?`),
      h("p", null, "Subject: “Help your audio twin find you”. It asks them to share their twin card and links to the new share button. Each person gets it once."),
      h("div", { class: "row" }, h("button", { class: "btn", value: "yes" }, `Send to ${n.pending}`), h("button", { class: "btn ghost", value: "no" }, "Cancel"))));
    d.onclose = async () => { if (d.returnValue !== "yes") return; try { const r = await api("POST", "/api/admin/share-nudge", { confirm: true }); toast(`Sending to ${r.queued} people`); setTimeout(loadAdmin, 4000); } catch (e) { notice(e.message); } };
    d.showModal();
  };
  return h("div", { class: "sharebar", style: "margin-bottom:20px" },
    h("div", null, h("b", null, "Share-your-card email"),
      h("span", { class: "muted", text: n.running ? "Sending now…" : n.pending ? `${n.pending} card owners haven't had it yet.` : "Everyone with a card has had it." })),
    h("div", { class: "row", style: "flex-wrap:wrap;gap:8px" },
      h("input", { id: "ntestto", type: "email", placeholder: "Send a test to…", style: "max-width:220px" }),
      h("input", { id: "ntestas", type: "email", placeholder: "As user (email, optional)", style: "max-width:220px" }),
      h("button", { class: "btn small ghost", onclick: async () => { try { const r = await api("POST", "/api/admin/share-nudge/test", { to: val("ntestto"), as: val("ntestas") }); toast("Test sent" + (r.handle ? " as " + r.handle : "")); } catch (e) { notice(e.message); } } }, "Send test"),
      n.pending && !n.running && n.emailReady ? h("button", { class: "btn small", onclick: send }, `Email ${n.pending} people`) : null));
}
function renderAdmin() {
  if (!S.reports) return h("div", null, skHead(), skCards(4));
  const st = S.reports.stats;
  const act = (id, action) => api("POST", `/api/admin/reports/${id}`, { action }).then(loadAdmin).catch((e) => notice(e.message));
  return h("div", null,
    nudgeView(),
    statsView(),
    S.reports.reports.length ? h("table", null,
      h("tr", null, ["When", "Reported", "Reason", "Details", ""].map((x) => h("th", { text: x }))),
      S.reports.reports.map((r) => h("tr", null,
        h("td", { text: new Date(r.created_at).toLocaleString() }),
        h("td", null, h("b", { text: r.reported_handle || "(no card)" }), h("div", { class: "muted", text: r.reported_email || "" }), h("div", { class: "muted", text: `reported ${r.times_reported}×` + (r.reported_banned ? " · banned" : "") })),
        h("td", { text: r.reason }), h("td", { text: r.details }),
        h("td", null, h("div", { class: "row" }, h("button", { class: "btn small danger", onclick: () => act(r.id, "ban") }, "Ban"), h("button", { class: "btn small ghost", onclick: () => act(r.id, "dismiss") }, "Dismiss"))))))
      : h("div", { class: "empty", text: "No open reports." }));
}

boot();


// ---------- landing: globe with hellos from around the world ----------
(function paperLanding() {
  const hero = document.getElementById("hero"), cv = document.getElementById("globe");
  if (!hero || !cv) return;
  const syncBody = () => document.body.classList.toggle("paper", !hero.hidden);
  syncBody(); new MutationObserver(syncBody).observe(hero, { attributes: true, attributeFilter: ["hidden"] });

  const T = [["lisbon", "seoul", "both sobbed at aftersun"], ["lagos", "toronto", "have sza at #1, no skips"], ["são paulo", "berlin", "stayed up til 4am for intermezzo"],
    ["mumbai", "cdmx", "ran bad bunny into the ground"], ["tokyo", "paris", "both think perfect days is a 10/10"], ["beirut", "sydney", "read james in one sitting"],
    ["manila", "nyc", "share a whole letterboxd top 4"], ["nairobi", "london", "had the same song on 400+ plays"]];
  const tk = document.getElementById("ticker");
  if (tk) { const row = () => T.map(([a, b, w]) => h("span", null, h("em", { text: a }), " and ", h("em", { text: b }), " " + w)); tk.replaceChildren(...row(), ...row()); }

  const D = window.LAND_DOTS || [], rad = Math.PI / 180;
  const CITY = { Lisbon: [-9.1, 38.7], Seoul: [127, 37.6], Lagos: [3.4, 6.5], Toronto: [-79.4, 43.7], "São Paulo": [-46.6, -23.6], Berlin: [13.4, 52.5],
    Mumbai: [72.9, 19.1], "Mexico City": [-99.1, 19.4], Tokyo: [139.7, 35.7], Paris: [2.35, 48.9], Sydney: [151.2, -33.9], Beirut: [35.5, 33.9],
    Nairobi: [36.8, -1.3], Manila: [121, 14.6], Cairo: [31.2, 30], "New York": [-74, 40.7], London: [-0.1, 51.5], Jakarta: [106.8, -6.2], Bogotá: [-74.1, 4.7], Istanbul: [29, 41] };
  Object.assign(CITY, { Seattle: [-122.3, 47.6], Dublin: [-6.3, 53.3], Stockholm: [18.1, 59.3], Accra: [-0.2, 5.6], Johannesburg: [28, -26.2], Lima: [-77, -12], "Buenos Aires": [-58.4, -34.6],
    Dubai: [55.3, 25.2], Delhi: [77.2, 28.6], Bangkok: [100.5, 13.8], Singapore: [103.8, 1.35], Melbourne: [145, -37.8], Auckland: [174.8, -36.8], "Los Angeles": [-118.2, 34], Chicago: [-87.6, 41.9], Madrid: [-3.7, 40.4], Warsaw: [21, 52.2], Casablanca: [-7.6, 33.6] });
  const MSG = [["Lisbon", "Seoul", "wait aftersun is ur #1 too??", "film twin", "#FF8FC7"],
    ["Lagos", "Toronto", "sza at #1 no skips 😭", "music twin", "#FFC22E"],
    ["São Paulo", "Berlin", "ok what are we reading next", "book twin", "#1FA971"],
    ["Mexico City", "Mumbai", "swap songs? i have a banger", "music twin", "#2F4BFF"],
    ["Tokyo", "Paris", "perfect days literally fixed me", "film twin", "#FF4F2E"],
    ["Beirut", "Sydney", "james was SO good omg", "book twin", "#FF8FC7"],
    ["New York", "London", "ur top 5 is my top 5 ??", "music twin", "#FFC22E"],
    ["Nairobi", "Istanbul", "same fav film is crazy", "film twin", "#2F4BFF"],
    ["Bogotá", "Cairo", "u would love this album fr", "music twin", "#1FA971"],
    ["Manila", "Jakarta", "hiii we had the same year", "film twin", "#FF4F2E"],
    ["Seattle", "Stockholm", "who else listens at 3am 👀", "music twin", "#2F4BFF"],
    ["Dublin", "Buenos Aires", "ok ur letterboxd is elite", "film twin", "#FFC22E"],
    ["Accra", "Madrid", "this is so random but hi", "music twin", "#FF8FC7"],
    ["Delhi", "Chicago", "fourth wing hater too?? bestie", "book twin", "#1FA971"],
    ["Bangkok", "Los Angeles", "u get it. u actually get it", "music twin", "#FF4F2E"],
    ["Johannesburg", "Warsaw", "swap insta? no pressure", "film twin", "#2F4BFF"],
    ["Singapore", "Lima", "pls send ur top 4", "film twin", "#FFC22E"],
    ["Melbourne", "Dubai", "we're the same person lol", "book twin", "#FF8FC7"],
    ["Casablanca", "Auckland", "this song is ur fault btw", "music twin", "#1FA971"],
    ["Los Angeles", "Seoul", "frank ocean or nothing", "music twin", "#FF4F2E"]];
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ctx = cv.getContext("2d"), box = document.getElementById("bubbles");
  let W = 0, R = 0, rot = 20, tilt = 16 * rad;
  function size() { const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1); W = r.width; cv.width = W * dpr; cv.height = W * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); R = W * 0.44; }
  function proj(lon, lat) {
    const l = (lon + rot) * rad, p = lat * rad, cl = Math.cos(p);
    const x = cl * Math.sin(l), y = Math.cos(tilt) * Math.sin(p) - Math.sin(tilt) * cl * Math.cos(l), z = Math.sin(tilt) * Math.sin(p) + Math.cos(tilt) * cl * Math.cos(l);
    return [W / 2 + R * x, W / 2 - R * y, z];
  }
  function vec(lon, lat) { const a = lon * rad, b = lat * rad; return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)]; }
  function arcPts(A, B) { // great circle with a little lift
    const a = vec(...A), b = vec(...B), dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])), w = Math.acos(dot), out = [];
    for (let i = 0; i <= 40; i++) { const t = i / 40, s1 = Math.sin((1 - t) * w) / Math.sin(w), s2 = Math.sin(t * w) / Math.sin(w);
      const v = [s1 * a[0] + s2 * b[0], s1 * a[1] + s2 * b[1], s1 * a[2] + s2 * b[2]];
      out.push([Math.atan2(v[1], v[0]) / rad, Math.asin(v[2]) / rad, 1 + 0.16 * Math.sin(Math.PI * t)]); }
    return out;
  }
  const live = []; let mi = 0, lastSpawn = -1e9;
  function spawn(now) {
    for (let tries = 0; tries < MSG.length; tries++) {
      const m = MSG[mi++ % MSG.length], A = CITY[m[0]], B = CITY[m[1]];
      const [px, py, pz] = proj(...A);
      if (pz < 0.45 || py < W * 0.22 || px > W * 0.62 || live.some((x) => { const [qx, qy] = proj(...x.A); return x.m[0] === m[0] || (Math.abs(qx - px) < W * 0.34 && Math.abs(qy - py) < W * 0.13); })) continue;
      const el = h("div", { class: "pp-bub", style: "--c:" + m[4] + ";--r:" + (Math.random() * 6 - 3).toFixed(1) + "deg" }, h("small", { text: m[0].toLowerCase() + " → " + m[1].toLowerCase() + " · " + m[3] }), m[2]);
      if (/^#(2F4BFF|1FA971|FF4F2E)$/.test(m[4])) el.classList.add("dark");
      box.append(el); requestAnimationFrame(() => el.classList.add("on"));
      live.push({ m, A, B, el, pts: arcPts(A, B), born: now }); lastSpawn = now; return;
    }
  }
  function frame(now) {
    if (hero.hidden) return requestAnimationFrame(frame);
    if (!W) size();
    ctx.clearRect(0, 0, W, W);
    ctx.beginPath(); ctx.arc(W / 2, W / 2, R, 0, 7); ctx.fillStyle = "#FCE3C6"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#1E1410"; ctx.stroke();
    for (let i = 0; i < D.length; i += 2) { const [x, y, z] = proj(D[i], D[i + 1]); if (z <= 0) continue;
      ctx.globalAlpha = 0.25 + 0.7 * z; ctx.fillStyle = "#1E1410"; ctx.beginPath(); ctx.arc(x, y, 1.1 + 0.9 * z, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
    if (now - lastSpawn > 850 && live.length < 5) spawn(now);
    for (let k = live.length - 1; k >= 0; k--) {
      const L = live[k], age = now - L.born, prog = Math.min(1, age / 900), fade = age > 3600 ? Math.max(0, 1 - (age - 3600) / 500) : 1;
      const n = Math.round(prog * (L.pts.length - 1));
      ctx.strokeStyle = L.m[4]; ctx.lineWidth = 2.2; ctx.globalAlpha = fade; ctx.beginPath(); let pen = false;
      for (let i = 0; i <= n; i++) { const [lo, la, lift] = L.pts[i], [x, y, z] = proj(lo, la); const X = W / 2 + (x - W / 2) * lift, Y = W / 2 + (y - W / 2) * lift;
        if (z > -0.05) { pen ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); pen = true; } else pen = false; }
      ctx.stroke();
      for (const C of [L.A, L.B]) { const [x, y, z] = proj(...C); if (z > 0 && (C === L.A || prog === 1)) { ctx.fillStyle = L.m[4]; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#1E1410"; ctx.stroke(); } }
      ctx.globalAlpha = 1;
      const [ax, ay, az] = proj(...L.A);
      L.el.style.left = (ax / W * 100) + "%"; L.el.style.top = (ay / W * 100) + "%";
      L.el.classList.toggle("flip", ax / W > 0.5);
      if (fade < 1 || az < 0.1) L.el.classList.remove("on");
      if (fade === 0 || az < 0) { L.el.remove(); live.splice(k, 1); }
    }
    if (!still) rot += 0.22;
    requestAnimationFrame(frame);
  }
  addEventListener("resize", () => { W = 0; });
  requestAnimationFrame(frame);
})();

// ---------- custom dropdowns: native <select> stays (forms, values, a11y), a styled button + list sits on top ----------
(function niceSelects() {
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  Object.defineProperty(HTMLSelectElement.prototype, "value", { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); if (this._sync) this._sync(); } });
  let open = null;
  const close = () => { if (!open) return; open.list.remove(); open.btn.setAttribute("aria-expanded", "false"); open = null; };
  document.addEventListener("pointerdown", (e) => { if (open && !open.wrap.contains(e.target)) close(); });
  function enhance(sel) {
    if (sel._sync || sel.multiple) return;
    const wrap = document.createElement("div"); wrap.className = "nsel";
    const btn = document.createElement("button"); btn.type = "button"; btn.className = "nsel-btn"; btn.setAttribute("aria-haspopup", "listbox"); btn.setAttribute("aria-expanded", "false");
    const lab = document.createElement("span"); btn.append(lab);
    const lbl = sel.getAttribute("aria-label") || (sel.closest("label") && sel.closest("label").firstChild && sel.closest("label").firstChild.textContent) || "";
    if (lbl) btn.setAttribute("aria-label", lbl.trim());
    sel.parentNode.insertBefore(wrap, sel); wrap.append(sel, btn);
    sel.classList.add("nsel-native"); sel.tabIndex = -1; sel.setAttribute("aria-hidden", "true");
    sel._sync = () => { const o = sel.options[sel.selectedIndex]; lab.textContent = o ? o.textContent : ""; btn.classList.toggle("ph", !sel.value); };
    sel.addEventListener("change", sel._sync); sel._sync();
    const pick = (i) => { sel.selectedIndex = i; sel._sync(); sel.dispatchEvent(new Event("input", { bubbles: true })); sel.dispatchEvent(new Event("change", { bubbles: true })); close(); btn.focus(); };
    function show() {
      close();
      const list = document.createElement("ul"); list.className = "nsel-list"; list.setAttribute("role", "listbox");
      [...sel.options].forEach((o, i) => {
        if (i === 0 && !o.value && sel.required) return; // "Choose" placeholder
        const li = document.createElement("li"); li.setAttribute("role", "option"); li.textContent = o.textContent; li.dataset.i = i;
        if (i === sel.selectedIndex) { li.setAttribute("aria-selected", "true"); li.classList.add("act"); }
        li.addEventListener("click", () => pick(i)); list.append(li);
      });
      wrap.append(list); btn.setAttribute("aria-expanded", "true"); open = { wrap, list, btn };
      const r = wrap.getBoundingClientRect(); list.classList.toggle("up", r.bottom + 260 > innerHeight && r.top > 280);
      const a = list.querySelector(".act") || list.firstChild; if (a) { a.classList.add("act"); a.scrollIntoView({ block: "nearest" }); }
    }
    btn.addEventListener("click", () => (open && open.wrap === wrap ? close() : show()));
    btn.addEventListener("keydown", (e) => {
      const list = open && open.wrap === wrap ? open.list : null;
      if (!list) { if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); } return; }
      const items = [...list.children], cur = items.findIndex((x) => x.classList.contains("act"));
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = Math.max(0, Math.min(items.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1))); items.forEach((x) => x.classList.remove("act")); items[n].classList.add("act"); items[n].scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (items[cur]) pick(Number(items[cur].dataset.i)); }
      else if (e.key === "Tab") close();
      else if (e.key.length === 1) { const k = e.key.toLowerCase(), n = items.findIndex((x, j) => j > cur && x.textContent.toLowerCase().startsWith(k)); const m = n >= 0 ? n : items.findIndex((x) => x.textContent.toLowerCase().startsWith(k)); if (m >= 0) { items.forEach((x) => x.classList.remove("act")); items[m].classList.add("act"); items[m].scrollIntoView({ block: "nearest" }); } }
    });
  }
  const scan = (root) => root.querySelectorAll && root.querySelectorAll("select").forEach(enhance);
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.tagName === "SELECT") enhance(n); else scan(n); } }).observe(document.documentElement, { childList: true, subtree: true });
  scan(document);
})();
