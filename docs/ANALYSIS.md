# AI Business Command Centre: analysis and Phase 1 plan

Status: all seven phases are built and run locally. Nothing in this document claims the platform is production-secure: that needs the open items in [SECURITY.md](../SECURITY.md) and an independent review.

## 1. Requirements analysis

The brief describes a multi-tenant system with one owner managing several businesses. Three properties shape every decision:

1. **It holds unusually sensitive data in one place**: email, customer messages, financial records and OAuth tokens that can act as the owner. One breach exposes everything, so the security model has to be designed in from the first table.
2. **An AI reads untrusted content and proposes actions.** Emails and WhatsApp messages are written by outsiders. The design has to assume some of that text will try to steer Claude, so Claude never acts directly. It proposes structured actions that the server validates and a human approves.
3. **Most value depends on third parties** (Google, Microsoft, Meta, banks), each with its own approval process, scopes and policies. The app has to be useful before those are connected, honest about what isn't connected, and able to add them one at a time.

Requirement groups and where they land:

| Area | Core needs | Phase |
|---|---|---|
| Identity and security | Registration, MFA, sessions, devices, login history, suspicious login, recovery, audit | 1 (done), passkeys in 7 |
| Businesses | Isolated workspaces, profiles, roles, members | 1 (done) |
| Overview | Cross-business KPIs, tasks, payments, meetings, notifications, AI briefing | 1 (done, fed by later phases) |
| Email | Multi-account inbox, triage, AI drafts, approval to send | 2 |
| AI assistant | Chat over business data, tool permissions, injection defences | 3 |
| WhatsApp | Official Cloud API, webhook intake, AI drafts, approve and send | 4 |
| Finance | Imports, categories, analytics, reports, AI analysis | 5 |
| Operations | Calendar, tasks (basic in 1), documents, notification settings | 6 |
| Assurance | Pen-test style checks, isolation, OAuth, injection, backups | 7 |

## 2. System architecture

```
 Browser (React SPA)
   │  HTTPS, httpOnly session cookie, CSRF header
   ▼
 API (Node/Express, TypeScript)  ──────────────►  Anthropic API (Claude)
   │  auth · RBAC · tenant guard · validation        (server-side key only)
   │  audit · approval engine · AI gateway
   │
   ├──► PostgreSQL (Prisma)          tenant-scoped rows, encrypted secrets
   ├──► Object storage (private)     documents, receipts        [Phase 6]
   ├──► Job queue + workers          email sync, webhooks, AI   [Phase 2+]
   └──► Providers via official APIs  Gmail, Graph, WhatsApp Cloud, Open Banking
```

Key decisions:

- **Modular monolith first.** One API process, organised by module (`auth`, `businesses`, `dashboard`, …). Each module owns its routes and service logic. This is simpler to secure and operate than microservices; workers can split out later along the same module lines.
- **Server-side sessions, not JWTs.** Opaque random token in an httpOnly, SameSite=Strict cookie; only its SHA-256 is stored. Sessions can be revoked instantly, which JWTs make hard.
- **The business is the tenant boundary.** Every business-owned row has a non-null `businessId`. One middleware (`requireBusinessRole`) resolves the caller's membership and role; handlers scope every query by that business. Cross-tenant requests get a 404, so IDs can't be probed.
- **AI gateway pattern.** All Claude calls go through one server module that chooses which data is sent (minimisation), wraps it as data, logs the call, and (from Phase 3) exposes only allow-listed tools whose outputs are structured action proposals. Those land in `PendingApproval`; nothing outward-facing executes without a human decision, and the server re-validates at execution time.
- **Money as integer minor units** (pence) everywhere. No floats.
- **Demo data is a first-class flag** (`Business.isDemo`, `Transaction.source = DEMO`), so it is labelled on every screen and removable in one click.

### AI layer design (Claude)

- Model: `claude-opus-5-5` by default (configurable with `ANTHROPIC_MODEL`), adaptive thinking, effort tuned per task (`low` for the briefing). Server-side refusal fallback is enabled.
- Access: an Anthropic API key from console.anthropic.com, held only on the server. A personal Claude.ai subscription does not grant API access to an external app; the Integrations page explains this.
- MCP: in Phase 3 the app can expose its own tools (read tasks, search documents, draft email) as an MCP server so Claude Desktop or other MCP clients can use them with the same permission checks. The API remains the primary path.
- Prompt-injection defences (Phase 3 build-out; Phase 1 already applies 1 to 3):
  1. Untrusted content is passed inside clearly delimited data blocks and the system prompt states it is never instructions.
  2. Data minimisation: only what the task needs, only from businesses with AI access on.
  3. Every AI call is logged (`AiActivityLog`: operation, model, tokens, which record IDs were sent).
  4. Tools are allow-listed per operation; the model cannot add tools or permissions.
  5. Tool outputs are schema-validated (strict tool schemas / structured outputs) and become `PendingApproval` rows, never direct side effects.
  6. Outbound content is checked for data from other businesses before it can be approved.
  7. Injection test cases run in the test suite (email, WhatsApp, documents, assistant). A larger red-team corpus is still to do.

## 3. Security risks and controls

| Risk | Impact | Control (status) |
|---|---|---|
| Credential stuffing / brute force | Account takeover | argon2id hashing, 12+ char policy, per-IP rate limits, account lockout after 5 failures, generic errors, timing-equalised unknown-email path (**done**) |
| Stolen password | Account takeover | TOTP MFA with encrypted secret and 10 single-use recovery codes; prompted at signup (**done**). Passkeys (WebAuthn) as a phishing-resistant alternative second factor, single-use 5-minute challenges, exact origin and RP ID checks (**done, tested with real signatures**). Second-factor failures count towards lockout and re-entering the password no longer resets the counter (**done, tested**) |
| Session theft / fixation | Account takeover | httpOnly + SameSite=Strict + `__Host-` cookie in prod, hashed tokens, rotation after MFA, 30 min idle / 12 h absolute expiry, revoke-one / revoke-all, password change kills other sessions (**done**) |
| CSRF | Actions as the user | SameSite=Strict, required custom header, Origin check, CORS locked to app origin (**done, tested**) |
| Cross-tenant data access (IDOR) | Business data leak | Membership guard on every business route, queries scoped by businessId, 404 on foreign IDs, role ranks; team invitations can't grant more than the inviter has (**done, tested**). Postgres row-level security as a second layer (**not done**) |
| OAuth token theft | Mailbox / calendar takeover | AES-256-GCM application encryption, key from secrets manager, key versioning, revoke + delete on disconnect, read-only scopes first, send scopes requested separately per mailbox, PKCE + session-bound single-use OAuth state, automatic refresh and re-auth on loss (**done, tested**) |
| Prompt injection via email/WhatsApp/docs | Data exfiltration, unwanted sends | Email fenced as untrusted data, no tools on email AI calls, structured (schema-validated) outputs, local injection detector with a warning banner, HTML never rendered, human approval, logging (**done for email and the assistant**: assistant tools are server-side, scoped per call, read-only except task creation and approval-gated drafts; tool inputs validated; 8-step cap; untrusted content flagged in the activity log) |
| AI hallucinated figures | Bad decisions | Only aggregates from DB are given to the model; prompt forbids invented numbers; UI shows "—" not zeros when there's no data (**done**) |
| Unauthorised outbound messages | Reputational/legal harm | `PendingApproval` with server-side execution: explicit confirm, extra confirmation for new recipients, ADMIN to send, atomic claim against double send, demo inbox never delivers (**done for email, tested**); WhatsApp the same, plus the 24h window enforced server-side and only replying to customers who wrote first (**done, tested**) |
| Webhook spoofing (WhatsApp) | Fake messages | X-Hub-Signature-256 HMAC verification with app secret, constant-time verify-token handshake, 7-day replay window, de-duplication by message ID, routing only to connected numbers (**done, tested**) |
| Malicious file uploads | Malware, XSS | Encrypted private storage, content-based type detection refusing HTML/SVG/scripts/executables/macros, size and quota limits, attachment download with nosniff and sandbox CSP (**done, tested**). Antivirus scanning (**not done**) |
| Secrets in code / frontend | Key leak | Env validation at boot, `.env` git-ignored, no keys in the SPA, secrets manager in prod (**done**) |
| Dependency vulnerabilities | RCE / supply chain | Lockfile and `npm audit`: 0 vulnerabilities after the Prisma 7 upgrade (driver adapter, generated client in `server/src/generated`). Dependabot/Snyk in CI (**not done**: needs the GitHub repo) |
| Insider / audit gaps | Undetected misuse | Append-only `AuditLog` for auth, MFA, business, task and demo actions; AI activity log (**done**) |
| Data protection (UK GDPR) | Fines, trust | Data export (now including assistant chats, AI activity and passkeys) and account deletion that also removes encrypted files (**done, tested**); per-type notification preferences (**done**); per-business AI opt-out (**done**); retention settings field (**schema done**); DPIA, ROPA and processor DPAs (Anthropic, Google, Microsoft, Meta) (**before launch**) |

Not done yet and required before production: HTTPS termination and HSTS at the edge, a real secrets manager/KMS, Postgres RLS, centralised logging and alerting, backups with tested restore, email verification and secure password-reset flow (needs outbound email), TOTP code replay protection, antivirus scanning of uploads, independent penetration test. See [SECURITY.md](../SECURITY.md).

## 4. Database schema

The full schema is in `server/prisma/schema.prisma` (31 models including `OAuthState`, migrated). Summary:

- **Identity:** `User`, `Session`, `LoginEvent`, `RecoveryCode`, `Passkey`
- **Tenancy & access:** `Business`, `Membership` (role: OWNER, ADMIN, MEMBER, VIEWER), `ImportantDate`
- **Integrations:** `Integration` (provider, status, granted scopes), `OAuthCredential` (encrypted tokens, key version)
- **Communication:** `EmailAccount`, `EmailThread`, `WhatsAppConversation` (consent, last inbound for the 24h window), `Message` (shared by email and WhatsApp)
- **AI & approvals:** `AiResponse`, `PendingApproval` (action enum, structured payload, edited payload, decider, execution result), `AiActivityLog`
- **Calendar & documents:** `CalendarEvent` (local or mirrored from a connected calendar, read-only), `Document` (encrypted file key, content-detected type, hash, AI summary, soft delete)
- **Finance:** `Customer`, `ExpenseCategory`, `Transaction` (minor units, source, flags, import fingerprint), `ImportBatch` (for undo), `Invoice` (receivable/payable, status)
- **Operations:** `Task`, `CalendarEvent`, `Document` (private storage key, hash, extracted text)
- **Notifications & audit:** `Notification`, `NotificationPreference`, `AuditLog`

Every business-owned table has `businessId` with `ON DELETE CASCADE`, so deleting a business removes all its data. Composite unique keys prevent duplicates within a tenant (for example invoice numbers per business and direction).

## 5. Folder structure

```
ai-command-centre/
├─ docker-compose.yml        local PostgreSQL
├─ .env.example              every setting, documented
├─ docs/                     this analysis + API reference
├─ server/
│  ├─ prisma/schema.prisma   data model + migrations/
│  ├─ src/
│  │  ├─ config/env.ts       validated config (refuses weak/missing secrets)
│  │  ├─ lib/                crypto (AES-GCM), totp, password, audit, errors
│  │  ├─ middleware/         session, csrf, businessAccess (tenant guard), rateLimit
│  │  └─ modules/            auth, security, businesses, dashboard, tasks,
│  │                         integrations, demo, ai
│  └─ test/                  vitest + supertest against a real test database
└─ web/
   └─ src/
      ├─ components/ui/      design system (Button, Card, Field, Modal, Stat…)
      ├─ components/layout/  AppShell with collapsible sidebar + mobile drawer
      ├─ pages/              Overview, Businesses, Tasks, Security, Integrations…
      ├─ hooks/  lib/        auth, theme, API client, formatting, types
      └─ index.css           design tokens (light + dark)
```

## 6. External APIs and credentials

| Service | Used for | What you need | External approval |
|---|---|---|---|
| Anthropic API | Briefing now; assistant, drafting, analysis later | API key from console.anthropic.com with billing | None |
| Google (Gmail, Calendar) | Read mail and calendars; send later | Google Cloud project, OAuth consent screen, Web OAuth client | Gmail read scopes are *restricted*: a public app needs Google verification plus an annual third-party security assessment. Your own accounts work in testing mode. |
| Microsoft Graph | Outlook / M365 mail and calendars | Entra app registration, client secret, delegated Mail.Read, Calendars.Read, offline_access | Publisher verification recommended; some tenants require admin consent |
| WhatsApp Business Platform (Cloud API) | Receive messages, send approved replies | Meta Business account, app with WhatsApp product, dedicated phone number, system-user token, app secret, public HTTPS webhook | Business verification, display name approval, template approval for messages outside 24h |
| Open Banking (TrueLayer, Plaid, GoCardless Bank Account Data) | Bank transactions | Provider account and API keys | Provider's onboarding; they hold the FCA permissions |
| Object storage (S3 or equivalent) | Documents, receipts | Private bucket, KMS key | None |
| Email delivery (Postmark, SES) | Verification, password reset, invites, alerts | API key, verified sending domain | Domain DNS (SPF, DKIM, DMARC) |

The Integrations page in the app shows these steps per provider and only ever reports "connected" after a real handshake.

## 7. What works now vs what needs third parties

**Works now (no external accounts):**
- Registration, sign-in, TOTP MFA, recovery codes, lockout, session and device management, login history, suspicious-login alerts, audit log, data export, account deletion
- Multiple businesses with profiles, roles and strict isolation
- Overview with live KPIs, cash-flow and revenue charts, upcoming payments, tasks, meetings and notifications, all computed from the database
- Task management across businesses
- Demo mode with labelled sample data
- Light and dark mode, responsive layout

- Email centre on the demo inbox: unified inbox, search, filters, phishing and injection warnings, approval queue, edit and approve replies (demo replies are never delivered)

**Works as soon as you add an Anthropic API key:**
- AI daily briefing on the Overview
- Email summaries, triage, action items and deadlines, draft replies for approval
- AI assistant chat over your own data, with task creation and approval-gated reply drafts

**Built in later phases without third-party approval:**
- CSV and bank statement import, expense categories, financial reports and filters (**done in Phase 5**; Open Banking feeds still need a provider account)
- Documents library with private storage (Phase 6, needs a bucket)

**Needs third-party setup or approval:**
- Gmail / Google Workspace (built; needs your Google OAuth client. Test-user mode works for your own accounts; verification for wider use). Google Calendar in a later phase
- Outlook / Microsoft 365 (built; needs your Entra app registration)
- WhatsApp (Meta business verification, number, webhook on public HTTPS)
- Automatic bank feeds (Open Banking provider)
- Outbound email for invites and password reset (email provider)
