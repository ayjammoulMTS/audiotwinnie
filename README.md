# Audiotwinie

Found your Spotify Wrapped audio twin? Say hi anonymously, swap songs, and reveal contacts only when you both say yes. Near twins (shared top artists) too.

One always-on Node server (Express + `ws` for live chat) on Postgres.

## Environment variables

| Name | Required | What |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string (Neon pooled string works) |
| `NODE_ENV` | prod | `production` |
| `APP_URL` | prod | Public URL, e.g. `https://audiotwinie.com` (used in sign-in links and the websocket origin check) |
| `RESEND_API_KEY` | prod | Resend API key for magic-link emails |
| `EMAIL_FROM` | prod | e.g. `Audiotwinie <login@audiotwinie.com>` (domain verified in Resend) |
| `ADMIN_EMAILS` | no | Comma-separated emails that see the Admin tab (reports, bans, stats) |
| `CONTACT_EMAIL` | no | Shown on the privacy page |

Without `RESEND_API_KEY` outside production, sign-in links are printed to the console and shown on screen.

## Run locally

```
npm install
DATABASE_URL=postgres://... npm start
npm test   # end-to-end test against http://localhost:3000 (fresh server)
```

The schema is created automatically at boot. Rate limits are in memory, so run one instance.
