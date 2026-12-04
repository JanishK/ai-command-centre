# Shorts Factory link

Shorts Factory (private repo `JanishK/shorts-factory`) makes YouTube Shorts on the owner's Mac. Linking it to a business shows its state on that business's page and lets the owner run its main tools from there.

## How it works

```
Mac (Shorts Factory)                          Command Centre (Render)
ops/command_centre.py  ── every minute ──▶   POST /api/automation/sync
  reads the local API                           stores the snapshot, notifies owners
  runs the actions it gets back  ◀──────────    returns queued actions
  reports results next round  ──────────▶       marks actions done / failed
```

- The Mac always makes the call, so nothing on it is exposed and it works behind any router.
- Clicks wait in a queue until the Mac collects them (normally within a minute). Unclaimed actions expire after 24 hours.
- The free Render server sleeps after 15 minutes idle; the first sync after that can take up to a minute while it wakes. The script waits up to 90 seconds and tries again a minute later if needed. Its minute-by-minute sync also keeps the server awake while the Mac is on.

## On the business page

- Status: Mac online or offline, last update, published count, videos waiting, views, subscribers gained, YouTube channel and uploads left today.
- Waiting for approval: approve (owner or admin; publishes at the next slot) or reject.
- Video ideas: make a video from an idea, or reject it.
- Recent runs: retry a failed or blocked run, cancel a running one.
- Find new topics, refresh YouTube stats.
- Views for the last 30 days, top videos, alerts from the Mac's watchdog, and the result of each action.
- Notifications: a new video waiting for approval, and each new alert.

## Setup

1. Make a business (for example the channel's name), open it, click **Connect Shorts Factory**.
2. Put the two lines it shows in `shorts-factory/.env`.
3. On the Mac, in the `shorts-factory` folder: `python3 ops/command_centre.py --install`.

**New token** replaces the token (the old one stops at once); **Unlink** removes the link. Shorts Factory itself keeps running either way.

## Actions

| Action | Who | What runs on the Mac |
|---|---|---|
| `approve_video` | owner, admin | `POST /api/videos/{id}/decision` approved |
| `reject_video` | member+ | same, rejected |
| `produce_idea` | member+ | approve the idea, then start a production run |
| `reject_idea` | member+ | `POST /api/ideas/{id}/decision` rejected |
| `retry_run` | member+ | retry the run's first failed or blocked stage |
| `cancel_run` | member+ | `POST /api/pipeline-runs/{id}/cancel` |
| `run_discovery` | member+ | start a discovery run |
| `refresh_stats` | member+ | start an analytics run |

Security notes are in `SECURITY.md` under "Shorts Factory link".
