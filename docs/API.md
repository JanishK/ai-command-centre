# API reference (Phases 1 to 3)

Base path: `/api`. JSON in and out. Errors are `{ "error": { "code", "message", "details?" } }`.

**Auth model:** an httpOnly session cookie set by the server. Every `POST`/`PATCH`/`DELETE` must send the header `X-Requested-With: command-centre`, and if an `Origin` header is present it must equal `APP_ORIGIN`. Business-scoped routes return `404` for businesses you aren't a member of.

Roles, lowest to highest: `VIEWER` (read), `MEMBER` (tasks), `ADMIN` (edit business), `OWNER` (delete business).

## Auth

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `name, email, password` | Password policy enforced. Signs in. |
| POST | `/auth/login` | `email, password` | Returns `{ user }` or `{ mfaRequired: true }` (pending session, 10 min). 401 generic on failure, 423 when locked. |
| POST | `/auth/mfa/verify` | `code` or `recoveryCode` | Completes MFA sign-in; rotates the session. |
| POST | `/auth/logout` | | Revokes the session server-side. |
| GET | `/auth/me` | | `{ user }`, `{ user: null }` or `{ user: null, mfaRequired: true }` |
| POST | `/auth/mfa/setup` | `password` | Returns `secret`, `otpauthUrl`, `qrDataUrl`. Secret stored encrypted. |
| POST | `/auth/mfa/enable` | `code` | Returns 10 recovery codes once. Signs out other sessions. |
| POST | `/auth/mfa/disable` | `password, code` | |
| POST | `/auth/mfa/recovery-codes` | `password, code` | Replaces all recovery codes. |
| POST | `/auth/password` | `currentPassword, newPassword` | Invalidates all other sessions. |

Rate limits (per IP): credential routes 20 / 15 min, MFA routes 10 / 5 min, API 300 / min, AI 30 / hour.

## Security & account

| Method | Path | Notes |
|---|---|---|
| GET | `/security/sessions` | Active sessions with `current` flag |
| DELETE | `/security/sessions/:id` | Sign out one device |
| POST | `/security/sessions/revoke-others` | Sign out all other devices |
| GET | `/security/login-history` | Last 50 sign-in events |
| GET | `/security/audit-log` | Your actions + actions in businesses you own/admin |
| GET | `/security/export` | JSON download of your personal data |
| POST | `/security/delete-account` | `password, code?, confirm: "DELETE"`. Deletes businesses where you're sole owner. |
| GET | `/security/notifications` | Last 50 |
| POST | `/security/notifications/:id/read` | |
| POST | `/security/notifications/read-all` | |

## Businesses

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/businesses` | any | Your businesses with your role |
| POST | `/businesses` | n/a | Creator becomes OWNER |
| GET | `/businesses/:businessId` | VIEWER | Profile, members, stats |
| PATCH | `/businesses/:businessId` | ADMIN | Partial update, audited |
| DELETE | `/businesses/:businessId` | OWNER | Body `confirmName` must equal the name |

## Tasks

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/tasks?businessId=&status=open\|done\|all` | VIEWER | Across all your businesses or one |
| POST | `/businesses/:businessId/tasks` | MEMBER | `title, description?, priority?, status?, dueAt?` |
| PATCH | `/businesses/:businessId/tasks/:taskId` | MEMBER | Partial |
| DELETE | `/businesses/:businessId/tasks/:taskId` | MEMBER | |

## Dashboard, integrations, AI, demo

| Method | Path | Notes |
|---|---|---|
| GET | `/dashboard?businessId=` | Overview aggregates. Unconnected sources report `connected: false`. Money in minor units. |
| GET | `/integrations` | Catalogue with `appConfigured`, `connectFlowAvailable` and real connections |
| GET | `/ai/status` | `{ configured, model }` |
| POST | `/ai/briefing` | `businessId?`. 503 `ai_not_configured` without a key. Sends aggregates only. |
| POST | `/demo` | Loads 3 labelled demo businesses |
| DELETE | `/demo` | Removes them |
| GET | `/health` | Liveness |

## Email (Phase 2)

Email content is untrusted. It's shown as plain text (HTML is never rendered) and fenced as data when given to Claude. No AI call has tools, so an email can't trigger an action.

| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/businesses/:businessId/email/connect/:provider` | ADMIN | `provider` = `google` or `microsoft`. Returns `{ authUrl }` with read-only scopes, PKCE and a single-use state bound to your session. 409 `provider_not_configured` without app credentials |
| POST | `/email/oauth/:provider/complete` | ADMIN | `{ code, state }` from the web callback page `/oauth/callback/:provider`. Exchanges the code, encrypts tokens, creates the account and starts a sync |
| POST | `/email/accounts/:id/enable-send` | ADMIN | Returns `{ authUrl }` asking only for compose/send scopes for this mailbox |
| DELETE | `/email/accounts/:id` | ADMIN | Revokes at Google (Microsoft: `not_supported`), deletes tokens, account and synced mail |
| GET | `/email/accounts` | VIEWER | Accounts across your businesses, with unread inbox counts |
| POST | `/email/accounts/:id/sync` | MEMBER | Syncs the last 30 days now. Lost access marks the account `NEEDS_REAUTH` and notifies you |
| GET | `/email/threads` | VIEWER | `businessId?, accountId?, folder=inbox\|sent\|spam\|archived\|all, filter=all\|unread\|important\|needs_reply\|phishing, category?, q?` (searches subject, participants and body). Max 100 |
| GET | `/email/threads/:id` | VIEWER | Thread with messages and its approvals. Marks it read locally |
| PATCH | `/email/threads/:id` | MEMBER | `isUnread?, isImportant?, isArchived?` (local state only, nothing changes in the mailbox) |
| POST | `/email/threads/:id/analyse` | MEMBER | Claude summary, category, urgency, needs-reply, sender, phishing risk, action items, deadlines. Local heuristics can only raise risk |
| POST | `/email/threads/:id/draft` | MEMBER | `instructions?`. Claude drafts a reply, saved as a `SEND_EMAIL` approval. Nothing is sent |
| POST | `/email/threads/:id/tasks` | MEMBER | `title, dueAt?`. Task linked to the email |

## Approvals (Phase 2)

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/approvals?status=PENDING\|all&businessId=` | VIEWER | Each item has `effective` (the payload with your edits applied) and its thread |
| PATCH | `/approvals/:id` | MEMBER | Edit `to, cc, subject, body` (validated; headers sanitised) |
| POST | `/approvals/:id/reject` | MEMBER | |
| POST | `/approvals/:id/send` | ADMIN | `{ confirm: true, acknowledgeNewRecipients? }`. 409 `new_recipients` if anyone isn't already in the thread, until acknowledged. Claimed atomically so it can't send twice; on failure it returns to pending with the reason. Requires the mailbox to have send permission |
| POST | `/approvals/:id/save-draft` | ADMIN | Saves to the mailbox's own Drafts folder instead of sending |

## AI assistant (Phase 3)

Conversations are private to the user who started them, and scoped to one business or to all of the user's businesses with AI access on. The model only reaches data through these server-side tools, each re-checking scope: `list_businesses`, `get_financial_summary`, `list_invoices`, `list_transactions`, `list_tasks`, `list_calendar_events`, `search_emails`, `read_email_thread`, `list_pending_approvals`, `create_task` (MEMBER), `draft_email_reply` (MEMBER, creates a pending approval). Email content is fenced as untrusted. At most 8 model steps per message. Every run is logged in `AiActivityLog` with tool calls and data sources.

| Method | Path | Notes |
|---|---|---|
| GET | `/assistant/conversations` | Your conversations, newest first |
| POST | `/assistant/conversations` | `businessId?` (omit for all businesses) |
| GET | `/assistant/conversations/:id` | Messages with `activity` (what the assistant looked at or did) |
| POST | `/assistant/conversations/:id/messages` | `content` (1 to 4000 chars). Rate limited. 503 `ai_not_configured` without a key; 403 `ai_disabled` if no business in scope has AI access |
| DELETE | `/assistant/conversations/:id` | Deletes it (audited) |
