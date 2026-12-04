# Deploying the Command Centre

The app ships as one Docker container: the Express API also serves the built React web app, so the browser sees a single HTTPS origin and the session cookie stays first-party. It needs three things around it:

1. **PostgreSQL 16** (managed, with automatic backups).
2. **A persistent disk** mounted at `/data` for encrypted documents.
3. **HTTPS in front of it.** The container listens on plain HTTP port 4000; the host terminates TLS. The app refuses to start in production unless `APP_ORIGIN` starts with `https://`.

Database migrations run automatically every time the container starts (`prisma migrate deploy`).

## Recommended: Render

[`render.yaml`](../render.yaml) sets everything up in one go: the web service, a private Postgres database in the EU and a 5 GB disk.

1. Create an account at render.com and connect your GitHub, giving it access to `ai-command-centre`.
2. In the dashboard choose **New > Blueprint**, pick the repository and the `main` branch.
3. Fill in the values it asks for:
   - `APP_ORIGIN`: the address people will use, for example `https://app.yourdomain.co.uk`. To start with you can use the `https://command-centre-xxxx.onrender.com` address Render shows you and change it later.
   - `ENCRYPTION_KEY`: run `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and paste the result. **Store a copy in a password manager.** If it's lost, saved 2FA secrets, email tokens and documents can't be decrypted.
   - The others (Anthropic, Google, Microsoft, WhatsApp) can stay empty until you're ready. The app shows what isn't connected.
4. Deploy. When the service is live, open the address and create the first account. Turn on two-factor straight away.
5. Custom domain: in the service's **Settings > Custom Domains**, add your domain, create the DNS record it shows at your domain registrar, and wait for the certificate. Then set `APP_ORIGIN` to that domain and redeploy.

Cost: a paid web instance (needed for the disk) plus the smallest paid Postgres plan. Check Render's pricing page for current amounts.

## After the address is fixed

Each provider needs the live address registered:

| Service | Where | Value |
|---|---|---|
| Google (Gmail, Calendar) | Google Cloud Console > Credentials > OAuth client | Redirect URI `https://YOUR-DOMAIN/oauth/callback/google` |
| Microsoft (Outlook) | Entra admin centre > App registrations > Authentication | Redirect URI `https://YOUR-DOMAIN/oauth/callback/microsoft` |
| WhatsApp | Meta app > WhatsApp > Configuration | Webhook `https://YOUR-DOMAIN/api/whatsapp/webhook`, verify token = `WHATSAPP_VERIFY_TOKEN` |

Passkeys are tied to the domain in `APP_ORIGIN`. If you change domain later, people need to add their passkeys again (their authenticator-app 2FA keeps working).

## Other hosts

Any host that runs a Dockerfile with HTTPS, a persistent volume and Postgres works (Railway, Fly.io, a VPS with Caddy). Set:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `APP_ORIGIN` | `https://your-domain` |
| `ENCRYPTION_KEY` | 32 random bytes, base64 |
| `STORAGE_DIR` | `/data/storage` (default in the image), on a persistent volume |
| `NODE_ENV`, `HOST`, `PORT`, `WEB_DIST` | already set in the image |

Run a single instance: rate limits and the background email and calendar sync run in-process. Make sure exactly one proxy sits in front of the app (the app trusts one hop for the client IP).

## Before real customer data

Hosting covers HTTPS, backups and an EU database, but it doesn't make the app production-secure on its own. Go through the open items in [SECURITY.md](../SECURITY.md) first, especially moving `ENCRYPTION_KEY` into a secrets manager, testing a backup restore, and an independent penetration test.
