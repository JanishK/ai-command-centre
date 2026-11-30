# AI Business Command Centre

A secure, multi-business operating system with Claude as the owner's executive assistant.

**Status: Phase 1 (foundation) complete.** Authentication with MFA, isolated business workspaces, the overview dashboard, tasks, notifications, security settings, integration setup guides, demo mode and the Claude daily briefing all work locally. Email, WhatsApp, finance import, calendar and documents arrive in later phases. This is not yet production-secure; see [docs/ANALYSIS.md](docs/ANALYSIS.md#3-security-risks-and-controls) for what remains.

- [Analysis, architecture, security, schema and integrations](docs/ANALYSIS.md)
- [API reference](docs/API.md)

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

### Turn on the AI briefing

Create an API key at [console.anthropic.com](https://console.anthropic.com/) and set `ANTHROPIC_API_KEY` in `server/.env`, then restart. The key is used only by the server. A Claude.ai chat subscription doesn't include API access for external apps.

## Tests

```bash
createdb command_centre_test   # once (or via psql: CREATE DATABASE command_centre_test OWNER cc;)
npm test
```

22 integration tests run against a real PostgreSQL test database: password policy, CSRF and origin checks, cookie flags, generic login errors, lockout, the full MFA lifecycle including single-use recovery codes, logout and session revocation, password-change session invalidation, cross-business isolation (read, edit, delete, tasks, dashboard), viewer permissions, delete confirmation, audit logging, demo data accuracy, and honest "not connected" reporting. The test setup refuses to wipe any database whose name doesn't end in `_test`.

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
