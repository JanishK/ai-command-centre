# API reference (Phases 1 to 6)

Base path: `/api`. JSON in and out. Errors are `{ "error": { "code", "message", "details?" } }`.

**Auth model:** an httpOnly session cookie set by the server. Every `POST`/`PATCH`/`DELETE` must send the header `X-Requested-With: command-centre`, and if an `Origin` header is present it must equal `APP_ORIGIN`. Business-scoped routes return `404` for businesses you aren't a member of.

Roles, lowest to highest: `VIEWER` (read), `MEMBER` (tasks), `ADMIN` (edit business), `OWNER` (delete business).

## Auth

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `name, email, password` | Password policy enforced. Signs in. |
| POST | `/auth/login` | `email, password` | Returns `{ user }` or `{ mfaRequired: true, passkeyAvailable }` (pending session, 10 min). 401 generic on failure, 423 when locked. With MFA on, the failure counter is only reset after the second factor succeeds. |
| POST | `/auth/mfa/verify` | `code` or `recoveryCode` | Completes MFA sign-in; rotates the session. |
| POST | `/auth/logout` | | Revokes the session server-side. |
| GET | `/auth/me` | | `{ user }`, `{ user: null }` or `{ user: null, mfaRequired: true, passkeyAvailable }` |
| POST | `/auth/mfa/setup` | `password` | Returns `secret`, `otpauthUrl`, `qrDataUrl`. Secret stored encrypted. |
| POST | `/auth/mfa/enable` | `code` | Returns 10 recovery codes once. Signs out other sessions. |
| POST | `/auth/mfa/disable` | `password, code` | Also removes all passkeys. |
| POST | `/auth/mfa/recovery-codes` | `password, code` | Replaces all recovery codes. |
| POST | `/auth/password` | `currentPassword, newPassword` | Invalidates all other sessions. |

### Passkeys (WebAuthn, second factor)

Passkeys can be added once authenticator-app 2FA is on, and then complete sign-in instead of a 6-digit code. Challenges are random, stored on the server session, single use and expire after 5 minutes. The relying party ID is the hostname of `APP_ORIGIN` and the origin is checked exactly.

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/auth/passkeys` | | Your passkeys: label, created, last used. Never the key material. |
| POST | `/auth/passkeys/register/options` | `password` | Needs MFA on. Max 10 passkeys. |
| POST | `/auth/passkeys/register/verify` | `response, label?` | Browser registration response. Attestation "none". |
| DELETE | `/auth/passkeys/:id` | `password` | |
| POST | `/auth/mfa/passkey/options` | | Pending (password-only) session only. |
| POST | `/auth/mfa/passkey/verify` | `response` | Checks the credential belongs to the account, the signature, origin and counter; rotates the session. Failures count towards lockout. |

Rate limits (per IP): credential routes 20 / 15 min, MFA routes 10 / 5 min, API 300 / min, AI 30 / hour.

## Security & account

| Method | Path | Notes |
|---|---|---|
| GET | `/security/sessions` | Active sessions with `current` flag |
| DELETE | `/security/sessions/:id` | Sign out one device |
| POST | `/security/sessions/revoke-others` | Sign out all other devices |
| GET | `/security/login-history` | Last 50 sign-in events |
| GET | `/security/audit-log` | Your actions + actions in businesses you own/admin |
| GET | `/security/export` | JSON download of your personal data: profile, memberships, sessions, sign-ins, passkeys (labels only), notifications and preferences, your audit entries, assistant conversations (not those about businesses you've left), AI activity, tasks, approvals you decided, documents you uploaded (metadata) |
| POST | `/security/delete-account` | `password, code?, confirm: "DELETE"`. Deletes businesses where you're sole owner, including their encrypted files. |
| GET | `/security/notifications` | Last 50 |
| GET | `/security/notification-preferences` | Per type: `inApp`, `locked` (new sign-in alerts can't be turned off) |
| PUT | `/security/notification-preferences` | `preferences: [{ type, inApp }]` |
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

## Team (Phase 7)

The app doesn't send email, so an invitation is a one-time link the admin shares. The token (256 bits) is in the URL fragment, only its SHA-256 hash is stored, it expires after 7 days and can be locked to one email address. Nobody can grant a role above their own; only owners invite admins. Max 20 open invitations per business.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/businesses/:businessId/invitations` | ADMIN | Open invitations (no tokens) |
| POST | `/businesses/:businessId/invitations` | ADMIN | `role: ADMIN/MEMBER/VIEWER, email?`. Returns the link once |
| DELETE | `/businesses/:businessId/invitations/:id` | ADMIN | Revoke |
| POST | `/invitations/preview` | signed in | `token`. Business, role, inviter, `alreadyMember`, `emailMismatch`. 410 if invalid/expired/used |
| POST | `/invitations/accept` | signed in | `token`. Single use, atomic. Admins are notified |
| PATCH | `/businesses/:businessId/members/:membershipId` | OWNER | `role`. Not your own, not another owner |
| DELETE | `/businesses/:businessId/members/:membershipId` | VIEWER+ | Leave (not the only owner), or remove: admins remove members/viewers, owners remove anyone but owners. Access ends immediately |

## Shorts Factory (YouTube automation on the owner's computer)

The owner's computer always calls the server; the server never calls it. See `docs/SHORTS_FACTORY.md`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/businesses/:businessId/automation` | VIEWER | `{ link: null }` or the link (token hint, last sync, online, latest snapshot) and the last 20 actions |
| POST | `/businesses/:businessId/automation/link` | OWNER | Creates or replaces the sync token. Returns `{ token, apiUrl }` once; only a SHA-256 hash is stored |
| DELETE | `/businesses/:businessId/automation/link` | OWNER | Unlinks; the token stops working at once |
| POST | `/businesses/:businessId/automation/commands` | MEMBER (approve_video: ADMIN) | `{ action, targetId?, note? }`. The target must be in the latest snapshot. Duplicates of an open action are returned, not queued again |

### Sync (called by the Shorts Factory computer, not the web app)
`POST /api/automation/sync` with `Authorization: Bearer sfk_...`, body `{ snapshot?, results?: [{ id, ok, message? }] }`. Returns `{ commands: [{ id, action, params }], pollSeconds }`. No cookies, so it sits before the CSRF guard; 20 requests a minute, 256 KB body, strict schema.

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
| PATCH | `/approvals/:id` | MEMBER | Edit `to, cc, subject, body` (validated; headers sanitised). WhatsApp approvals accept `body` only |
| POST | `/approvals/:id/reject` | MEMBER | |
| POST | `/approvals/:id/send` | ADMIN | `{ confirm: true, acknowledgeNewRecipients? }`. For `SEND_WHATSAPP` approvals, 409 `window_closed` once 24 hours have passed since the customer's last message. 409 `new_recipients` if anyone isn't already in the thread, until acknowledged. Claimed atomically so it can't send twice; on failure it returns to pending with the reason. Requires the mailbox to have send permission |
| POST | `/approvals/:id/save-draft` | ADMIN | Saves to the mailbox's own Drafts folder instead of sending |

## AI assistant (Phase 3)

Conversations are private to the user who started them, and scoped to one business or to all of the user's businesses with AI access on. The model only reaches data through these server-side tools, each re-checking scope: `list_businesses`, `get_financial_summary`, `list_invoices`, `list_transactions`, `list_tasks`, `list_calendar_events`, `search_emails`, `read_email_thread`, `list_pending_approvals`, `create_task` (MEMBER), `draft_email_reply` (MEMBER, creates a pending approval), `search_whatsapp`, `read_whatsapp_conversation`, `draft_whatsapp_reply` (MEMBER, pending approval). Email content is fenced as untrusted. At most 8 model steps per message. Every run is logged in `AiActivityLog` with tool calls and data sources.

| Method | Path | Notes |
|---|---|---|
| GET | `/assistant/conversations` | Your conversations, newest first |
| POST | `/assistant/conversations` | `businessId?` (omit for all businesses) |
| GET | `/assistant/conversations/:id` | Messages with `activity` (what the assistant looked at or did) |
| POST | `/assistant/conversations/:id/messages` | `content` (1 to 4000 chars). Rate limited. 503 `ai_not_configured` without a key; 403 `ai_disabled` if no business in scope has AI access |
| DELETE | `/assistant/conversations/:id` | Deletes it (audited) |

## WhatsApp (Phase 4)

Uses Meta's official WhatsApp Cloud API only. Free-form replies are only possible within 24 hours of the customer's last message (Meta's rule); outside that, the send is refused with 409 `window_closed`. Every outbound message goes through a `SEND_WHATSAPP` approval and the same `/approvals/:id/send` endpoint as email (explicit `confirm: true`, ADMIN, atomic claim). The demo number never contacts Meta.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/whatsapp/numbers` | VIEWER | Connected numbers in your businesses, with unread counts |
| POST | `/businesses/:businessId/whatsapp/numbers` | ADMIN | `phoneNumberId`. Checked with Meta using the server's token before anything is saved. 409 `already_connected` if any business has it |
| DELETE | `/whatsapp/numbers/:id` | ADMIN | Disconnects: stops routing, deletes that number's conversations here and pending replies (audited) |
| GET | `/whatsapp/conversations?businessId=&numberId=&filter=all\|unread\|needs_reply\|urgent&q=` | VIEWER | Up to 100, newest first, each with `lastMessage` and `window { open, closesAt }` |
| GET | `/whatsapp/conversations/:id` | VIEWER | Messages (oldest first) and recent approvals with `effective`. Marks it read |
| PATCH | `/whatsapp/conversations/:id` | MEMBER | `needsReply?, isUrgent?, unread?` |
| POST | `/whatsapp/conversations/:id/analyse` | MEMBER | Claude summary, intent, urgency and action items. Rate limited |
| POST | `/whatsapp/conversations/:id/draft` | MEMBER | `instructions?`. Claude drafts a reply into a pending approval. Nothing is sent |
| POST | `/whatsapp/conversations/:id/reply` | MEMBER | `body`. Your own text, saved as a pending approval to review and send |
| POST | `/whatsapp/conversations/:id/tasks` | MEMBER | `title, dueAt?`. Task linked to the conversation |

### Webhook (called by Meta, not the web app)

| Method | Path | Notes |
|---|---|---|
| GET | `/whatsapp/webhook` | Verification handshake: echoes `hub.challenge` only when `hub.verify_token` equals `WHATSAPP_VERIFY_TOKEN` (constant-time compare), else 403 |
| POST | `/whatsapp/webhook` | Requires a valid `X-Hub-Signature-256` HMAC of the raw body with `WHATSAPP_APP_SECRET`, else 401 and nothing is stored. Routed by `phone_number_id` to a connected number; unknown numbers and events older than 7 days are ignored; Meta retries are de-duplicated by message ID. No session or CSRF header (Meta can't send them); rate limited to 600/min |

## Finances (Phase 5)

Records only: nothing here can pay, transfer or move money. Amounts are sent as decimal numbers (`"12.50"`) and stored as integer minor units (pence). Lists cover all your businesses unless `businessId` is given.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/finance/transactions?businessId=&type=INCOME\|EXPENSE&categoryId=<id>\|none&from=&to=&q=&flagged=1&source=&page=` | VIEWER | 50 per page, newest first, with `total` and per-currency `sums` |
| GET | `/finance/transactions/export?…same filters` | VIEWER | CSV download (formula-injection safe). Audited |
| POST | `/businesses/:businessId/transactions` | MEMBER | `type, amount, description, counterparty?, occurredAt, categoryId?, notes?`. Checked for unusual size |
| PATCH | `/businesses/:businessId/transactions/:id` | MEMBER | Any field; `flagged: false` clears a flag. Imported and demo rows keep their date, amount and direction (400 `imported_locked`) |
| DELETE | `/businesses/:businessId/transactions/:id` | MEMBER | Audited with the deleted values |
| POST | `/businesses/:businessId/transactions/categorise` | MEMBER | `assignments: [{ id, categoryId \| null }]` (up to 500) |
| POST | `/businesses/:businessId/transactions/suggest-categories` | MEMBER | Claude suggests categories from the business's own list for up to 60 uncategorised expenses. Changes nothing. Rate limited |
| GET/POST | `/businesses/:businessId/categories` | VIEWER / MEMBER | `name, taxDeductible`. Names unique per business (case-insensitive) |
| PATCH/DELETE | `/businesses/:businessId/categories/:id` | MEMBER | Deleting leaves its transactions uncategorised |
| POST | `/businesses/:businessId/imports/preview` | MEMBER | `fileName, csv, mapping?`. Parses the CSV (up to 2 MB, 5,000 rows), guesses the column mapping, and returns stats, the first 50 rows, unreadable rows and duplicates. Writes nothing |
| POST | `/businesses/:businessId/imports` | MEMBER | `fileName, csv, mapping, categoryId?`. Imports new rows only; each row is fingerprinted so re-importing the same statement adds nothing. Flags unusual payments |
| GET | `/businesses/:businessId/imports` | VIEWER | Import history |
| DELETE | `/businesses/:businessId/imports/:id` | ADMIN | Undo: deletes exactly the rows that import created |
| GET | `/finance/invoices?businessId=&direction=RECEIVABLE\|PAYABLE&status=open\|overdue\|paid\|draft\|void\|all&q=` | VIEWER | Unpaid invoices past their due date become `OVERDUE` (owners and admins are notified once) |
| POST | `/businesses/:businessId/invoices` | MEMBER | `direction, number, counterparty, amount, issuedAt, dueAt, status?, notes?`. 409 on a duplicate number |
| PATCH | `/businesses/:businessId/invoices/:id` | MEMBER | Edit fields or set `status` (`PAID` with `paidAt?` and `recordTransaction?`, `SENT`, `VOID`). Records only; nothing is paid |
| DELETE | `/businesses/:businessId/invoices/:id` | ADMIN | Audited |
| GET | `/finance/report?businessId=&from=&to=` | VIEWER | Per-currency totals, monthly income and spending, spending by category, top payees, uncategorised and flagged counts, outstanding invoices. Up to 3 years. Defaults to the last 6 months |

**Mapping** (for imports): `{ date, description, amount? | moneyOut? + moneyIn?, counterparty?, dateFormat: "DMY"|"MDY"|"YMD", invertAmount }`, column indexes from 0.

**Unusual payments:** an expense of at least £100 that is 3x or more the median of at least 3 earlier payments in the same category or to the same payee in the previous 180 days.

## Calendar (Phase 6)

Local events plus read-only mirrors of connected Google and Outlook calendars. Calendar access is a separate, explicit consent per mailbox (`calendar.events.readonly` / `Calendars.Read`); nothing is ever written to the provider's calendar.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/calendar/events?from=&to=&businessId=&important=1` | VIEWER | Events overlapping the range (up to 400 days), plus the connected calendars and their sync status |
| POST | `/businesses/:businessId/calendar/events` | MEMBER | `title, startsAt, endsAt, allDay?, isImportant?, location?, description?`. All-day events use UTC midnight and an exclusive end |
| PATCH | `/businesses/:businessId/calendar/events/:id` | MEMBER | Synced events accept only `isImportant` (400 `synced_event` otherwise) |
| DELETE | `/businesses/:businessId/calendar/events/:id` | MEMBER | Local events only |
| POST | `/email/accounts/:accountId/enable-calendar` | ADMIN | Returns the provider consent URL for read-only calendar access |
| POST | `/email/accounts/:accountId/calendar/sync` | MEMBER | Syncs now (30 days back, 120 days ahead). Also runs in the background |
| DELETE | `/email/accounts/:accountId/calendar` | ADMIN | Stops mirroring, deletes mirrored events and forgets the scope |

Important events notify owners and admins once, the day before.

## Documents (Phase 6)

Files are encrypted with AES-256-GCM (key derived from `ENCRYPTION_KEY`) and stored under random names in `STORAGE_DIR`, never in a public folder. The type is detected from the content; HTML, SVG, scripts, executables and macro-enabled Office files are refused. 10 MB per file, 1 GB per business.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/documents?businessId=&kind=&q=&trash=1` | VIEWER | Search covers title, file name, notes and the text of plain-text files |
| POST | `/businesses/:businessId/documents?fileName=&kind=&title=` | MEMBER | Body is the raw file (`application/octet-stream`). 415 for refused types. Returns `duplicateOf` if the same file already exists |
| GET | `/documents/:id` | VIEWER | Details and Claude's saved summary |
| GET | `/documents/:id/download?inline=1` | VIEWER | Attachment by default; `inline=1` only for PDFs and images. Sent with `nosniff`, a sandboxing CSP and `no-store`. Audited |
| PATCH | `/documents/:id` | MEMBER | `title, kind, notes` |
| DELETE | `/documents/:id` | MEMBER | Moves to trash |
| POST | `/documents/:id/restore` | MEMBER | |
| DELETE | `/documents/:id/permanent` | ADMIN | Only from the trash. Deletes the stored file. Audited |
| POST | `/documents/:id/analyse` | MEMBER | Claude summarises a PDF, image or text file (treated as untrusted, no tools): summary, parties, key dates, amounts, action items, risks, injection flag. Rate limited |
