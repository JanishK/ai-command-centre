# Deploying the Command Centre

The app ships as one Docker container: the Express API also serves the built React web app, so the browser sees a single HTTPS origin and the session cookie stays first-party. It needs three things around it:

1. **PostgreSQL 16** (managed, with automatic backups).
2. **Somewhere for encrypted documents:** a persistent disk mounted at `/data`, or the database itself (`STORAGE_DRIVER=database`) on hosts without a disk.
3. **HTTPS in front of it.** The container listens on plain HTTP port 4000; the host terminates TLS. The app refuses to start in production unless `APP_ORIGIN` starts with `https://`.

Database migrations run automatically every time the container starts (`prisma migrate deploy`).

## Free setup: Render + Neon

This costs nothing and needs no card. It's fine for trying the app and for demos. It isn't suitable for a real business's data (see the limits below).

**1. Database (Neon, free)**
1. Sign up at neon.com and create a project. Pick a European region and Postgres 16 or later.
2. On the project dashboard, open **Connect** and copy the connection string. Use the direct one, not the "pooled" one: migrations need a direct connection. It looks like `postgresql://user:password@ep-xxxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`.

**2. App (Render, free)**
1. Sign up at render.com with your GitHub account and give it access to `ai-command-centre`.
2. Choose **New > Blueprint**, pick the repository and the `main` branch. It reads [`render.yaml`](../render.yaml).
3. Fill in:
   - `DATABASE_URL`: the Neon connection string.
   - `ENCRYPTION_KEY`: run `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` on your own computer and paste the result. **Save a copy in a password manager**: without it, saved 2FA secrets, email tokens and documents can't be decrypted.
   - `APP_ORIGIN`: put `https://command-centre.onrender.com` for now. After the first deploy, copy the real address Render shows at the top of the service page (for example `https://command-centre-ab12.onrender.com`), set `APP_ORIGIN` to exactly that, and redeploy.
   - Leave the Anthropic, Google, Microsoft and WhatsApp values empty until you're ready.
   - Optional bot check: in the Cloudflare dashboard, open **Turnstile**, add a widget for your Render address, and paste its site key and secret key into `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Sign-up and sign-in then show a small "verify you're human" box. It's free.
4. Open the address, create your account and turn on two-factor straight away.

**What "free" means here**

| Limit | Effect |
|---|---|
| The app sleeps after 15 minutes without visitors | The next visit takes about a minute to load. Background email and calendar syncing and event reminders only run while it's awake. |
| 750 free instance hours a month on Render | Enough for one app running all month. |
| Neon: 1 GB database, 100 compute hours a month, sleeps after 5 minutes | Everything, including documents, shares that 1 GB, so documents are capped at 200 MB per business. If the compute hours run out, the database pauses until next month; no data is deleted. |
| Neon: 6 hours of restore history | There are no real backups. Export anything important. |
| No persistent disk on free Render services | Documents are stored encrypted inside the database instead (`STORAGE_DRIVER=database`). |

Don't use Render's own free Postgres: it's deleted 30 days after creation. Neon's free database doesn't expire.

## Paid setup (when it's for real)

When you outgrow the free plan, keep Neon or move to Render Postgres, switch the web service to a paid instance in the Render dashboard, add a disk mounted at `/data`, and set `STORAGE_DRIVER=disk` (new uploads go to the disk; earlier ones stay readable only while the driver is `database`, so decide before storing many documents). A paid instance doesn't sleep, so syncing and reminders run all the time.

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
| `STORAGE_DRIVER` | `disk` (default) or `database` when there's no persistent volume |
| `DOCUMENT_QUOTA_MB` | Per-business document allowance (default 1024) |
| `NODE_ENV`, `HOST`, `PORT`, `WEB_DIST` | already set in the image |

Run a single instance: rate limits and the background email and calendar sync run in-process. Make sure exactly one proxy sits in front of the app (the app trusts one hop for the client IP).

## Before real customer data

Hosting covers HTTPS, backups and an EU database, but it doesn't make the app production-secure on its own. Go through the open items in [SECURITY.md](../SECURITY.md) first, especially moving `ENCRYPTION_KEY` into a secrets manager, testing a backup restore, and an independent penetration test.
