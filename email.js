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

module.exports = { sendLoginEmail, emailConfigured };
