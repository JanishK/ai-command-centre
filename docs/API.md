# API reference (Phase 1)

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
| GET | `/integrations` | Catalogue with `appConfigured` and real connections (none until OAuth flows ship) |
| GET | `/ai/status` | `{ configured, model }` |
| POST | `/ai/briefing` | `businessId?`. 503 `ai_not_configured` without a key. Sends aggregates only. |
| POST | `/demo` | Loads 3 labelled demo businesses |
| DELETE | `/demo` | Removes them |
| GET | `/health` | Liveness |
