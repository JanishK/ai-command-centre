# AI Business Command Centre

A secure, multi-business operating system with Claude as the owner's executive assistant.

**Status: all seven phases complete (foundation, email centre, AI assistant, WhatsApp, finances, calendar and documents, security hardening).** On top of the Phase 1 foundation (MFA, isolated business workspaces, dashboard, tasks, notifications, security settings, demo mode, Claude daily briefing), you can now connect Gmail and Outlook inboxes with read-only OAuth, read them in one unified inbox with search and filters, see phishing and prompt-injection warnings, have Claude summarise and triage threads, turn action items into tasks, and have Claude draft replies that wait for your approval. Nothing is ever sent without you confirming it; sending is a separate permission per mailbox. The AI Assistant page lets you chat with Claude about all your businesses: it looks up finances, invoices, transactions, tasks, calendar and email through read-only tools scoped to your own businesses, can add tasks, and can draft email replies into the approval queue. It can't send, pay, delete or share anything. The WhatsApp page receives customer messages through Meta's official Cloud API webhook (signature-checked), flags urgent and suspicious messages, has Claude summarise and suggest replies, and sends only replies you approve, within WhatsApp's 24-hour reply window. The Finances page imports CSV bank statements (with a preview, duplicate protection and undo), tracks invoices and bills with overdue reminders, flags unusual payments, lets Claude suggest expense categories for you to accept, and shows reports by month, category and payee. It never pays or moves money. The Calendar shows your own events and deadlines alongside read-only Google and Outlook calendars, with reminders for important dates. Documents are stored privately and encrypted, checked by content type on upload, and Claude can summarise PDFs, images and text files into key dates, amounts and to-dos you can add to the calendar or tasks. Phase 7 added passkeys (Face ID, Touch ID, Windows Hello) as a phishing-resistant second factor, team invitations by one-time link with role limits, per-type notification settings, a fuller personal data export, and a written security review. To put it online, see [docs/DEPLOY.md](docs/DEPLOY.md) (one Docker container, with a free Render + Neon setup). This is not production-secure: [SECURITY.md](SECURITY.md) lists what was tested and what must be done before real use.

- [Analysis, architecture, security, schema and integrations](docs/ANALYSIS.md)
- [API reference](docs/API.md)
- [Dropship store: products, margins, Shopify export and ad videos](docs/DROPSHIP.md)

## Run it locally

Requires Node.js 20+ and either Docker or a local PostgreSQL 16.

```bash
# 1. Install
npm install

# 2. Database (Docker). Or point DATABASE_URL at your own Postgres.
npm run db:up

# 3. Configure
cp .env.example server/.env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
#   paste the output into server/.env as ENCRYPTION_KEY=...

# 4. Create the tables
npm run db:migrate

# 5. Start API (port 4000) and web app (port 5173)
npm run dev
```

Open **http://localhost:5173** (use `localhost`, not `127.0.0.1`: the API only accepts requests from the configured `APP_ORIGIN`). Create an account; you'll be taken straight to two-factor setup. Then either add a real business or press **Explore with demo data**.

### Turn on Claude

Create an API key at [console.anthropic.com](https://console.anthropic.com/) and set `ANTHROPIC_API_KEY` in `server/.env`, then restart. This enables the daily briefing, email summaries and triage, and draft replies. The key is used only by the server. A Claude.ai chat subscription doesn't include API access for external apps.

### Connect Gmail or Outlook

1. Create an OAuth app with Google and/or Microsoft. The Integrations page in the app has the step-by-step guide for each.
2. Register the redirect URI `http://localhost:5173/oauth/callback/google` (or `/microsoft`).
3. Put the client ID and secret in `server/.env` and restart.
4. In the app, open **Integrations**, choose the business, press **Connect**. Access starts read-only. **Enable sending** asks the provider separately for compose/send permission for that one mailbox, and **Add calendar** separately asks for read-only calendar access (enable the Google Calendar API in your Google project first).

Disconnecting deletes the tokens and synced mail. Google access is also revoked at Google; Microsoft has no revoke API, so remove consent at myapps.microsoft.com if you want that too.

### Connect WhatsApp

1. In Meta for Developers, create a Business app with the WhatsApp product and add a phone number. The Integrations page has the step-by-step guide.
2. Put a permanent system-user token, the app secret and a verify token of your choice in `server/.env` (see `.env.example`) and restart.
3. Meta needs a public HTTPS URL for the webhook. For local testing use a tunnel (for example `cloudflared tunnel --url http://localhost:4000`) and register `https://<tunnel>/api/whatsapp/webhook` with your verify token, subscribed to `messages`.
4. In the app, open **Integrations**, choose the business and enter the Phone Number ID. The server checks it with Meta before saving.

The demo data includes a fictional WhatsApp number with four conversations. Replies from it are recorded but never delivered.

The demo data includes a fictional inbox (with a phishing email and a prompt-injection email) so you can try the email centre without connecting anything. Replies "sent" from it are recorded but never delivered.

## Tests

```bash
createdb command_centre_test   # once (or via psql: CREATE DATABASE command_centre_test OWNER cc;)
npm test
```

102 tests run against a real PostgreSQL test database. Phase 1: password policy, CSRF and origin checks, cookie flags, generic login errors, lockout, the full MFA lifecycle, session revocation, cross-business isolation, viewer permissions, audit logging, demo data accuracy and honest "not connected" reporting. Phase 2: OAuth state binding (wrong session, reuse, expiry, PKCE), token encryption and refresh, Gmail/Graph message parsing, MIME header-injection safety, phishing and injection heuristics, email tenant isolation, the approval workflow (no send without confirmation, extra confirmation for new recipients, role checks, no double send), and AI calls with a stubbed Claude client so they run without a key. Phase 3: assistant tenant isolation (the model can't reach other users' or out-of-scope businesses), AI opt-out, private conversations, untrusted-content fencing, role checks on actions, tool input validation, the step limit, and exact history replay. Phase 4: webhook signature and verify-token checks, de-duplication of Meta retries, routing by number, urgency and injection flags, the 24-hour window, sending once via a stubbed Graph API, tenant isolation, and the demo number never contacting Meta. Phase 5: CSV parsing of UK bank formats, import preview writes nothing, duplicate-safe re-import, undo, unusual-payment flags, locked imported amounts, invoice overdue and paid flows, reports from stored rows, CSV export formula escaping, finance tenant isolation and roles, and Claude's category suggestions limited to the business's own list. Phase 6: calendar ranges, reminders sent once, Google/Graph event parsing, read-only calendar mirroring and removal, encrypted storage on disk, content-based file type checks, safe download headers, trash before permanent delete, files removed with their business, document isolation and roles, and PDF summaries sent as untrusted document blocks. Phase 7: passkey registration and sign-in with real signatures from a software authenticator (replayed challenge, wrong origin, another user's passkey and expired challenge all rejected), second-factor lockout that re-entering the password can't reset, invitations (hash-only storage, single use, email lock, expiry, revocation, no role escalation), member removal ending access at once, notification preferences, and the data export and account deletion. Partial updates no longer reset fields to their defaults. The test setup refuses to wipe any database whose name doesn't end in `_test`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + web with hot reload |
| `npm run build` | Production builds of both |
| `npm run typecheck` | TypeScript checks for both |
| `npm test` | Server test suite |
| `npm run db:migrate` | Apply/create Prisma migrations |
| `npm run db:studio -w server` | Browse the database |

## Security notes for local use

- `server/.env` holds secrets and is git-ignored. In production use a secrets manager and serve over HTTPS (the cookie becomes `__Host-` + `Secure` automatically when `NODE_ENV=production`).
- Registration is open so you can create your account. Restrict it (invite-only) before exposing the app publicly.
- Demo data lives in businesses named "(Demo)" and is labelled everywhere. Remove it from Security & Settings.
