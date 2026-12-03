// Magic-link email via Resend (https://resend.com). Set RESEND_API_KEY and EMAIL_FROM.
const KEY = process.env.RESEND_API_KEY;
const FROM = process.env.EMAIL_FROM || "Audiotwinie <login@example.com>";

const emailConfigured = () => !!KEY;

async function sendLoginEmail(to, link) {
  const text = `Tap to sign in to Audiotwinie:\n\n${link}\n\nThe link works once and expires in 20 minutes. If you didn't ask for it, ignore this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
  <h2 style="margin:0 0 12px">Sign in to Audiotwinie</h2>
  <p>Tap the button to sign in. It works once and expires in 20 minutes.</p>
  <p><a href="${link}" style="display:inline-block;background:#0F7B5F;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none;font-weight:600">Sign in</a></p>
  <p style="color:#5D6661;font-size:13px">If you didn't ask for this, ignore this email.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], subject: "Your Audiotwinie sign-in link", text, html }),
  });
  if (!r.ok) {
    console.error("Resend error", r.status, await r.text().catch(() => ""));
    const e = new Error("Couldn't send the email. Try again in a minute.");
    e.status = 502;
    e.public = true;
    throw e;
  }
}

async function sendShareNudge(to, handle, link) {
  const hi = handle ? `Hey ${handle},` : "Hey,";
  const text = `${hi}\n\nYour twin card is live on Audiotwinie, but your audio twin can only find you if they see it.\n\nWe just added a one-tap share: it makes a story-sized image of your twin card ("Looking for my audio twin") that you can post to Instagram, TikTok, X or Reddit.\n\nShare your card: ${link}\n\nEvery person who joins is another chance at a match. Good luck finding them!\n\nAudiotwinie\n\nYou're getting this one-off email because you made a card on audiotwinnie.com.`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111">
  <p>${hi}</p>
  <p>Your twin card is live on Audiotwinie, but <b>your audio twin can only find you if they see it.</b></p>
  <p>We just added a one-tap share: it makes a story-sized image of your twin card that you can post to Instagram, TikTok, X or Reddit.</p>
  <p><a href="${link}" style="display:inline-block;background:#C4F25B;color:#0E0E10;padding:12px 22px;border-radius:99px;text-decoration:none;font-weight:700">Share my card</a></p>
  <p>Every person who joins is another chance at a match. Good luck finding them!</p>
  <p style="color:#666;font-size:12px">You're getting this one-off email because you made a card on audiotwinnie.com.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], subject: "Help your audio twin find you", text, html }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text().catch(() => "")}`);
}

module.exports = { sendLoginEmail, sendShareNudge, emailConfigured };
