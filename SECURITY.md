# Security

This is a review of the AI Business Command Centre as built, written at the end of Phase 7 (4 December 2026). It describes what the app defends against, how, what evidence exists, and what is **not** done.

**The app is not production-secure.** It has been built carefully and tested by its developers, but it has not had an independent penetration test, and several controls that a live deployment needs (listed at the end) are missing. Don't put real customer data into it until those are closed.

## What we're protecting

- Account access for business owners and their team members.
- Each business's records: email, WhatsApp messages, transactions, invoices, documents, calendar, tasks.
- OAuth tokens for Gmail, Outlook, Google Calendar, Outlook Calendar and the WhatsApp Cloud API.
- The ability to send messages on the business's behalf.

## Threat model

| Attacker | What they want | Main defences |
|---|---|---|
| Someone with a stolen or guessed password | Sign in as the owner | argon2id hashes, 12+ character policy, lockout after 5 failures, TOTP 2FA prompted at sign-up, passkeys, recovery codes used once |
| A phishing site | Steal a password and a 6-digit code in real time | Passkeys are bound to the real origin, so they can't be replayed by a look-alike site. TOTP is still phishable; passkeys are the recommended second factor |
| Another signed-in user | Read or change a business they don't belong to | Membership check on every business route, queries scoped by `businessId`, 404 for foreign IDs, role ranks, tests for each module |
| A team member | Do more than their role allows | VIEWER < MEMBER < ADMIN < OWNER checked server-side; invitations can't grant more than the inviter has; only owners invite admins or change roles |
| A malicious website | Make the user's browser act for them (CSRF) | SameSite=Strict cookie, required custom header, Origin check, CORS locked to the app origin |
| A sender of a crafted email, WhatsApp message or document | Make Claude leak data or send something (prompt injection) | Untrusted content is fenced and labelled, AI calls on that content have no tools, outputs are schema-validated, a local detector flags injection attempts, nothing is sent without a person approving it |
| Someone spoofing Meta's webhook | Inject fake WhatsApp messages | HMAC-SHA256 signature verification with the app secret, replay window, de-duplication |
| Someone uploading a hostile file | Run script in the app, or plant malware | Type detected from content; HTML, SVG, scripts, executables and macro-enabled Office files are refused; files are encrypted at rest and downloaded as attachments with `nosniff` and a sandboxing CSP |
| Someone who gets a copy of the database | Read tokens, secrets and files | OAuth tokens and TOTP secrets are AES-256-GCM encrypted with a key held outside the database; session and invitation tokens are stored only as hashes; files are encrypted on disk with a separate derived key |

## Controls by area

**Authentication**
- Passwords: argon2id, 12+ characters, three character classes, timing-equalised response for unknown emails, generic error messages.
- Lockout: every 5th consecutive failure locks the account for a few minutes. With 2FA on, entering the correct password no longer resets the failure counter; only a completed second factor does. A pending sign-in can't keep guessing once the account is locked. (Both fixed in Phase 7; previously an attacker who knew the password could reset the counter by signing in again.)
- 2FA: TOTP (RFC 6238, ±1 step) with the secret encrypted at rest; 10 single-use recovery codes, hashed.
- Passkeys (WebAuthn): added after TOTP, then usable instead of a code. Random challenge stored on the server session, single use, 5-minute expiry. The origin and relying-party ID are checked exactly, the credential must belong to the account signing in, and the signature counter is stored.
- Sessions: random 256-bit token in an httpOnly, SameSite=Strict cookie (`__Host-` prefix in production), stored as a SHA-256 hash, rotated after 2FA, 30-minute idle and 12-hour absolute expiry, revoke one or all, password change signs out other devices.

**Shorts Factory link (automation on the owner's computer)**
- The computer always calls out; the server never connects to it, so nothing on the owner's computer is exposed.
- Per-business sync token (`sfk_` + 256 random bits), shown once, stored only as a SHA-256 hash, replaceable and revocable by the owner; tokens of archived businesses are refused.
- Bearer token only, no cookies, so the sync endpoint can't be driven by a browser (CSRF); its own rate limit (20/min) and body cap (256 KB).
- Everything the computer sends is untrusted: a strict schema caps every field and list and drops unknown fields, and the web app renders it as plain text.
- Only a fixed list of actions can be queued. Each one must name an item in the latest snapshot, approving publishing needs an owner or admin, viewers can't queue anything, and every action is audit-logged. Unclaimed actions expire after 24 hours, so nothing runs late.
- The computer-side script also only runs that fixed list, redacts home-folder paths before sending, never sends files, and refuses to send the token over plain HTTP.

**Bot protection**
- A hidden honeypot field on sign-up and sign-in that people never see; anything in it is rejected.
- Optional Cloudflare Turnstile check on sign-up and sign-in (`TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`), verified server-side with Cloudflare.
- New accounts limited to 5 per hour per IP, on top of the sign-in rate limits and account lockout.

**Authorisation and tenancy**
- `requireBusinessRole` resolves `:businessId` against the caller's memberships on every request; other records are loaded with their business and checked the same way. A business you're not in returns 404, so IDs can't be probed.
- Removing a member ends their access at once, because membership is checked per request, not cached in the session.
- Assistant conversations are private to their author, and are hidden again if the author leaves the business.

**Team invitations**
- 256-bit random token, only its hash is stored, shown once. It's in the URL fragment, so it isn't sent in request lines or written to server access logs, and the invite page removes it from the address bar.
- 7-day expiry, optional lock to one email address, revocable, max 20 open per business, accepted atomically so it works exactly once.

**AI (Claude)**
- The API key is server-side only. Every call is logged with the operation, model, token counts and the IDs of the records sent (not their content).
- Business data is only sent for businesses with AI access turned on.
- Email, WhatsApp, bank rows and documents are fenced as untrusted data; those calls get no tools. The assistant's tools are read-only and scoped per call, except creating a task and drafting a reply into the approval queue.
- Outputs are validated against schemas. The model can't add tools or permissions.
- Claude never sends, pays, deletes or shares anything. Every outbound message is a `PendingApproval` that a person confirms, with an extra confirmation for new recipients and an atomic claim to prevent double sends.

**Integrations**
- Official APIs only (Gmail API, Microsoft Graph, WhatsApp Cloud API). Read-only scopes first; sending is a separate, per-mailbox permission; calendar is a separate opt-in.
- OAuth with PKCE and a server-side, session-bound, single-use, 10-minute state.
- Tokens encrypted with AES-256-GCM, key-versioned, revoked at the provider and deleted on disconnect. Expired access raises a "reconnect" notification.

**Money**
- The app never initiates payments or moves money. Finance data comes from CSV import or manual entry; Open Banking isn't built.
- Amounts are stored as integer minor units. CSV exports escape formula injection.

**Files**
- AES-256-GCM per file with an HKDF-derived key and the storage key as associated data. Random storage names, outside any web root.
- 10 MB per file, 1 GB per business. Moved to trash before permanent deletion (ADMIN only). Files are deleted with their business and when a sole owner deletes their account.

**Privacy (UK GDPR)**
- Export of personal data: profile, memberships, sessions, sign-ins, passkey labels, notifications and preferences, audit entries, assistant conversations, AI activity, tasks, approvals decided and documents uploaded (metadata).
- Account deletion with password and 2FA, removing businesses you solely own and their stored files.
- Per-business AI opt-out. Per-type notification preferences, with new sign-in alerts always on.
- Append-only audit log for sign-ins, 2FA, passkeys, team changes, business changes, approvals, sends and downloads.

**Platform**
- Helmet headers with a `default-src 'none'` API CSP and `frame-ancestors 'none'`; HSTS in production. The web app has its own CSP: scripts and styles from its own origin only, with no `unsafe-inline` or `unsafe-eval` (the one inline theme script is allowed by its hash).
- Errors: unknown errors return a generic message with no stack trace; client errors from Express (missing file, body too large) keep their 4xx status.
- `Permissions-Policy` turns off camera, microphone, location, payment, USB and similar browser features; passkeys stay allowed on the app's own origin.
- Request size limits (100 KB JSON by default, 3 MB for CSV import, 10 MB for uploads). Rate limits per IP on sign-in, 2FA, the API and AI calls.
- Environment validated at boot; secrets are never sent to the browser; `.env` is git-ignored.
- `npm audit`: 0 known vulnerabilities (4 December 2026). GitHub Actions runs the audit, a secret scan, type checks, the full test suite and a build on every pull request and weekly; Dependabot opens weekly update pull requests.
- Database access: the browser never talks to the database. There's no public or "anon" database key; only the server holds the connection string. Postgres row-level security isn't enabled; tenant isolation is enforced in the API on every query and covered by tests (see "Not done").

## Test evidence

103 automated tests run against a real PostgreSQL test database (`cd server && npm test`). The security-relevant ones include:

- CSRF header and Origin checks, cookie flags, generic login errors, lockout, the full 2FA lifecycle, recovery codes used once, session revocation.
- Passkeys end to end with a software authenticator producing real ECDSA signatures: registration needs 2FA and the password, sign-in completes only from a pending session, and a replayed challenge, a wrong origin, another user's passkey and an expired challenge are all rejected.
- Second-factor lockout: re-entering the password doesn't reset failed code attempts, and a locked pending session gets 423.
- Cross-business isolation for businesses, tasks, email, approvals, the assistant, WhatsApp, finance, calendar and documents. Viewer and member permission limits.
- Invitations: only the hash is stored, single use, email lock, expiry, revocation, no role escalation, member removal ends access at once.
- OAuth state binding, PKCE, token encryption and refresh. WhatsApp signature checks and de-duplication. The 24-hour reply window.
- No message sent without confirmation; no double send.
- Prompt-injection flags on email, WhatsApp and documents; untrusted content fenced; assistant tool scoping and step limit.
- File type detection refusing SVG, HTML, executables and macros; encrypted storage on disk; safe download headers; files removed with their business and with a deleted account.
- Notification preferences respected, with sign-in alerts unmutable. The data export includes assistant chats and excludes secrets.
- No screen's API returns tokens, secrets or hashes; fields like ids, owners, roles and other businesses can't be set by sending extra data; honeypot and Turnstile bot checks; security headers.

An OWASP ZAP scan of the live site (4 December 2026) raised one medium alert, `style-src 'unsafe-inline'`, now removed, and three informational alerts that need no change (licence comments in the JavaScript bundle, a "modern web app" notice, and `no-store` on the HTML page).

Browser checks (Playwright, desktop and iPhone-sized) cover every page, including adding a passkey and signing in with it using Chrome's virtual authenticator, and inviting a team member through to joining. No console errors; no horizontal scrolling at 390 px.

## Not done (needed before real use)

1. **Independent penetration test** and a code review by someone who didn't build it.
2. **Hosting hardening:** a web application firewall and edge rate limiting. (HTTPS, HSTS and the web app CSP are in place on Render.)
3. **Key management:** move `ENCRYPTION_KEY` to a KMS or secrets manager with rotation. Today it's an environment variable.
4. **Postgres row-level security** as a second layer under the application's tenant checks.
5. **Backups** with a tested restore, and a retention policy actually enforced.
6. **Outbound email**, which unlocks email verification, password reset and emailed invitations. Until then there is no self-service password reset.
7. **TOTP replay protection:** a 6-digit code can be reused within its 30-second window. Passkeys don't have this problem.
8. **Antivirus scanning** of uploaded files.
9. **Monitoring and alerting:** centralised logs, alerts on lockouts, unusual sign-ins and AI blocks. Rate limits are in memory per process; a multi-instance deployment needs a shared store.
10. **Signed commits and branch protection** on GitHub (require CI to pass before merging).
11. **Not built:** IMAP mailboxes, Open Banking, push and email notifications.
12. **Legal:** DPIA, record of processing, and data processing agreements with Anthropic, Google, Microsoft and Meta.

## Reporting a problem

If you find a security issue, don't open a public issue. Contact the project owner directly.
