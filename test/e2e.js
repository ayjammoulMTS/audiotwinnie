// End-to-end smoke test against a running server: BASE=http://localhost:3000 node test/e2e.js
const WebSocket = require("ws");
const BASE = process.env.BASE || "http://localhost:3000";
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); };

function client() {
  let jar = "";
  const call = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", "x-audiotwinie": "1", cookie: jar }, body: body && JSON.stringify(body) });
    const sc = r.headers.get("set-cookie"); if (sc) jar = sc.split(";")[0];
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { call, get jar() { return jar; } };
}
async function signup(email) {
  const c = client();
  const s = await c.call("POST", "/api/auth/start", { email });
  const tok = new URL(s.body.devLink).searchParams.get("login");
  const v = await c.call("POST", "/api/auth/verify", { token: tok });
  assert(v.status === 200, `${email} verified`);
  const again = await c.call("POST", "/api/auth/verify", { token: tok });
  assert(again.status === 400, "token is single use");
  return c;
}
const card = (self, twin, artists, contact, handle) => ({ handle, self, twin, artists, genre: "Indie", contact });
const nextMsg = (ws, type) => new Promise((res) => { const f = (d) => { const m = JSON.parse(d); if (m.type === type) { ws.off("message", f); res(m); } }; ws.on("message", f); });

(async () => {
  const run = Date.now();
  const A = await signup(`a${run}@test.dev`), B = await signup(`b${run}@test.dev`), C = await signup(`c${run}@test.dev`);
  const A_self = { loc: "Berlin", age: 24, sign: "Leo", time: "Late night" };
  const B_self = { loc: "Lisbon, Portugal", age: 26, sign: "Pisces", time: "Late night" };
  let r = await A.call("PUT", "/api/profile", card(A_self, B_self, ["SZA", "Frank Ocean"], "@a_insta", "leo"));
  assert(r.status === 403, "profile blocked before 18+ confirm");
  for (const c of [A, B, C]) assert((await c.call("POST", "/api/me/adult", { confirm: true })).status === 200, "18+ confirmed");
  r = await A.call("PUT", "/api/profile", card(A_self, { ...B_self, loc: "Lisbon" }, ["SZA", "Frank Ocean", "Bad Bunny"], "@a_insta", "leo"));
  assert(r.status === 200, "A saved card");
  r = await A.call("PUT", "/api/profile", card({ ...A_self, age: 12 }, B_self, [], "", "x"));
  assert(r.status === 400, "under-18 age rejected");
  r = await B.call("PUT", "/api/profile", card(B_self, A_self, ["frank ocean", "Beyoncé"], "@b_insta", "pisces"));
  assert(r.status === 200, "B saved card");
  r = await C.call("PUT", "/api/profile", card({ loc: "Tokyo", age: 30, sign: "Aries", time: "Morning" }, { loc: "Paris", age: 31, sign: "Virgo", time: "Evening" }, ["SZA"], "", "aries"));
  assert(r.status === 200, "C saved card");

  r = await A.call("GET", "/api/matches");
  const tw = r.body.twins.find((x) => x.profile.handle === "pisces");
  assert(tw && tw.mutual, "A sees B as mutual twin");
  assert(!JSON.stringify(r.body).includes("insta"), "matches never leak contacts");
  assert(r.body.near.some((x) => x.profile.handle === "aries"), "A sees C as near twin");
  const bId = tw.profile.id;

  // film and book twins
  r = await A.call("PUT", "/api/shelves/film", { items: ["Past Lives · 2023", "Anora", "Aftersun (2022)", "Barbie"] });
  assert(r.status === 200 && r.body.shelf.items.length === 4, "A saved film shelf");
  r = await B.call("PUT", "/api/shelves/film", { items: ["past lives", "Aftersun", "Oppenheimer"] });
  assert(r.status === 200, "B saved film shelf");
  r = await C.call("PUT", "/api/shelves/film", { items: ["Barbie"] });
  r = await A.call("GET", "/api/shelves/film/matches");
  assert(r.body.matches[0].profile.handle === "pisces" && r.body.matches[0].sharedCount === 2, "A's top film twin is B with 2 shared films");
  assert(r.body.matches.some((x) => x.profile.handle === "aries"), "C shows up as a film twin too");
  assert(!JSON.stringify(r.body).includes("Oppenheimer") && !JSON.stringify(r.body).includes("insta"), "film matches show only shared titles, never contacts");
  r = await B.call("PUT", "/api/shelves/book", { items: ["Intermezzo by Sally Rooney"] });
  assert(r.status === 200 && r.body.shelf.items[0].by === "Sally Rooney", "book shelf parses author");
  r = await A.call("GET", "/api/shelves/book/matches");
  assert(r.body.matches.length === 0, "no book matches without a book shelf");
  r = await A.call("PUT", "/api/shelves/poems", { items: ["x"] });
  assert(r.status === 404, "unknown shelf kind rejected");
  r = await A.call("POST", "/api/shelves/film/import", { from: "not a valid user!!" });
  assert(r.status === 400, "bad Letterboxd username rejected");

  // films/books only (no Wrapped card)
  const E = await signup(`e${run}@test.dev`);
  await E.call("POST", "/api/me/adult", { confirm: true });
  r = await E.call("PUT", "/api/shelves/film", { items: ["Aftersun"] });
  assert(r.status === 400, "shelf needs a nickname first");
  r = await E.call("PUT", "/api/profile/basic", { handle: "filmonly", contact: "@e" });
  assert(r.status === 200 && r.body.profile.music === false, "films-only profile saved");
  r = await E.call("PUT", "/api/shelves/film", { items: ["Aftersun", "Past Lives"] });
  assert(r.status === 200, "films-only person saved films");
  r = await E.call("GET", "/api/shelves/film/matches");
  assert(r.body.matches.some((x) => x.profile.handle === "leo"), "films-only person finds film twins");
  r = await A.call("GET", "/api/shelves/film/matches");
  assert(r.body.matches.some((x) => x.profile.handle === "filmonly" && x.profile.self === null), "others see the films-only person");
  r = await E.call("GET", "/api/matches");
  assert(r.status === 200 && !r.body.twins.length, "music matches empty without a Wrapped card");
  r = await A.call("GET", "/api/matches");
  assert(r.status === 200 && !r.body.near.some((x) => x.profile.handle === "filmonly"), "films-only person not in music matches");
  r = await E.call("POST", "/api/threads", { userId: (await A.call("GET", "/api/me")).body.user.id });
  assert(r.status === 200, "films-only person can say hi");
  r = await E.call("PUT", "/api/profile", card({ loc: "Quito", age: 40, sign: "Virgo", time: "Morning" }, { loc: "Lima", age: 41, sign: "Libra", time: "Afternoon" }, ["SZA"], "@e", "filmonly"));
  assert(r.status === 200 && r.body.profile.music === true, "films-only person can add a Wrapped card later");

  // live chat
  const wsB = new WebSocket(BASE.replace("http", "ws") + "/ws", { headers: { cookie: B.jar } });
  await new Promise((res, rej) => { wsB.on("open", res); wsB.on("error", rej); });
  const noAuth = new WebSocket(BASE.replace("http", "ws") + "/ws");
  await new Promise((res) => { noAuth.on("error", res); noAuth.on("close", res); });
  assert(noAuth.readyState !== 1, "ws rejects anonymous");

  r = await A.call("POST", "/api/threads", { userId: bId });
  const tid = r.body.thread.id;
  assert(r.status === 200 && tid, "A opened thread");
  const got = nextMsg(wsB, "message");
  r = await A.call("POST", `/api/threads/${tid}/messages`, { kind: "text", text: "hi twin" });
  assert(r.status === 200, "A sent message");
  assert((await got).message.text === "hi twin", "B received message live over websocket");
  r = await A.call("POST", `/api/threads/${tid}/messages`, { kind: "song", title: "Pink + White", artist: "Frank Ocean", url: "https://evil.example/x" });
  assert(r.status === 400, "non-music link rejected");
  r = await A.call("POST", `/api/threads/${tid}/messages`, { kind: "song", title: "Pink + White", artist: "Frank Ocean", url: "https://open.spotify.com/track/3xKsf9qdS1CyvXSMEid6g8" });
  assert(r.status === 200, "song swap sent");
  await A.call("POST", `/api/threads/${tid}/messages`, { kind: "text", text: "3" });
  r = await A.call("POST", `/api/threads/${tid}/messages`, { kind: "text", text: "4" });
  assert(r.status === 429, "starter capped at 3 messages until reply");
  r = await B.call("GET", "/api/threads");
  assert(r.body.threads[0].unread && r.body.threads[0].other.handle === "leo", "B sees unread thread from leo");
  r = await C.call("GET", `/api/threads/${tid}/messages`);
  assert(r.status === 404, "outsider can't read thread");
  r = await B.call("POST", `/api/threads/${tid}/messages`, { kind: "text", text: "hey!" });
  assert(r.status === 200, "B replied");

  // reveal
  r = await A.call("POST", `/api/threads/${tid}/reveal`, {});
  assert(r.body.thread.iRevealed && r.body.thread.theirContact === null, "A offered; nothing revealed yet");
  r = await B.call("GET", "/api/threads");
  assert(r.body.threads[0].theyRevealed && r.body.threads[0].theirContact === null, "B sees offer, no contact yet");
  r = await B.call("POST", `/api/threads/${tid}/reveal`, {});
  assert(r.body.thread.theirContact === "@a_insta", "mutual reveal shows A's contact to B");
  r = await A.call("GET", "/api/threads");
  assert(r.body.threads[0].theirContact === "@b_insta", "A sees B's contact");

  // csrf
  const raw = await fetch(BASE + "/api/block", { method: "POST", headers: { "content-type": "application/json", cookie: A.jar }, body: JSON.stringify({ userId: bId }) });
  assert(raw.status === 403, "missing CSRF header rejected");

  // report + block
  const refresh = nextMsg(wsB, "refresh");
  r = await A.call("POST", "/api/report", { userId: bId, threadId: tid, reason: "spam", details: "test" });
  assert(r.status === 200, "A reported B");
  await refresh;
  assert((await B.call("GET", "/api/threads")).body.threads.length === 0, "blocked thread hidden from B");
  assert(!(await A.call("GET", "/api/matches")).body.twins.length, "blocked user gone from A's matches");
  assert(!(await A.call("GET", "/api/shelves/film/matches")).body.matches.some((x) => x.profile.handle === "pisces"), "blocked user gone from film twins");
  assert((await B.call("POST", "/api/threads", { userId: Number((await A.call("GET", "/api/me")).body.user.id) })).status === 404, "B can't re-open chat with A");

  // rate limit sign-in
  const D = client(); let last;
  for (let i = 0; i < 5; i++) last = await D.call("POST", "/api/auth/start", { email: `d${run}@test.dev` });
  assert(last.status === 429, "sign-in email rate limited");

  // delete
  r = await C.call("DELETE", "/api/me");
  assert(r.status === 200 && (await C.call("GET", "/api/me")).body.user === null, "C deleted account");
  assert(!(await A.call("GET", "/api/matches")).body.near.some((x) => x.profile.handle === "aries"), "deleted user gone from matches");
  assert(!(await A.call("GET", "/api/shelves/film/matches")).body.matches.some((x) => x.profile.handle === "aries"), "deleted user gone from film twins");
  const priv = await (await fetch(BASE + "/privacy")).text();
  assert(priv.includes("Privacy and rules"), "privacy page serves");
  wsB.close();
  console.log("ALL PASSED");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
