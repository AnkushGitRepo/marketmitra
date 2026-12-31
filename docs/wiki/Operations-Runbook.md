# Operations Runbook

How to keep a MarketMitra deployment healthy. Written for whoever operates it.

## Scheduled jobs

Most jobs run as **GitHub Actions** (times are UTC; GitHub only runs `schedule:` triggers from the default branch). Alert evaluation is the exception: Google Cloud Scheduler calls it every 10 minutes, because GitHub's cron ran far less often than asked (#569). Its jobs are created by `scripts/setup-cloud-scheduler.sh`, and Vercel's cron keeps one daily run at 04:05 UTC as a floor (#772). Each can also be started by hand from **Actions → the workflow → Run workflow**.

| Workflow | Schedule | What it does | Needs |
| --- | --- | --- | --- |
| `evaluate-alerts` | Cloud Scheduler: every 10 min, 03:00–10:59 UTC, Mon–Fri (plus a Vercel cron at 04:05 UTC daily) | Evaluates every active alert against live prices and delivers notifications. A failed delivery is kept and retried, up to five attempts (#772) | `CRON_SECRET` |
| `ipo-briefs` | Cloud Scheduler: 03:30 and every 2 hours to 15:30 UTC | Writes the AI brief for IPOs in the calendar (`/api/cron/ipo-briefs`) | `CRON_SECRET` |
| `index-corpus` | every 2 hours | Re-indexes news into the retrieval corpus (re-embeds only changed items) | `CRON_SECRET` |
| `refresh-ipos` | every 2 hours, 03:00–15:00 | Scrapes the IPO calendar, subscription and GMP into the data service | `IPO_INGEST_TOKEN` |
| `refresh-screener-quotes` | weekdays 11:00 | Daily Yahoo quotes → market cap, price, P/E, P/B, yield for **all** listed companies | `CRON_SECRET` (+ `SCREENER_INGEST_TOKEN` on the app) |
| `refresh-price-history` | daily 12:40 (18:10 IST) | Refreshes stored price history for stocks someone holds, up to 110 a run (`/api/cron/refresh-price-history`) | `CRON_SECRET` |
| `refresh-screener` | daily 20:30 | Incremental Screener.in scrape of the ~400 stalest companies | `SCREENER_INGEST_TOKEN` |
| `stock-analysts` | every 20 min | Gives holdings an analyst, builds dossiers, runs the evening check | `CRON_SECRET` |
| `analyst-dispatch` | daily 03:00 (08:30 IST) | Morning brief from the last day of analyst journals | `CRON_SECRET` |
| `CodeQL`, `Dependency review` | push / PR / weekly | Security scanning — see [Security](Security) | — |

On a local or self-hosted app the analyst sweep and the morning brief also run inside the process, for the user `local` only: once when the app starts (to catch up on time the machine was off), then every 20 minutes and hourly while it stays up. Price history of held stocks is refreshed at start and then once a day. Price alerts are checked every 10 minutes in NSE market hours by the same process. Set `LOCAL_AI_SCHEDULE=off` to disable that. Nothing runs while the machine is off. The hosted site still uses the workflows above. The other jobs in the table are not started by the app.

## First data load

On a fresh deployment the screener, news and IPO tables are empty. Load them in this order:

1. **Company list.** Filled automatically on the first search or screener request.
2. **Prices for the whole universe.** Run **`refresh-screener-quotes`** once. It takes about 15 seconds and fills market cap, price, P/E, P/B and yield for every listed company.
3. **Fundamentals.** Run **`refresh-screener`** with **`full`** ticked. It scrapes the entire universe at roughly 0.8 companies a second — about **55 minutes** — and the job has a 90-minute limit. Afterwards the daily incremental run keeps it fresh.
4. **News corpus.** Run **`index-corpus`** (and once with `?indexesOnly=1` to create the Atlas vector index).
5. **IPOs.** Run **`refresh-ipos`**.

Check progress at any time:

```bash
curl https://<data-service>/screener/stats
# { "universe": 2630, "with_quotes": 2630, "with_fundamentals": 2200, ... }
```

If a full run is cancelled partway, nothing is lost: ingestion is batched, and the next incremental run picks up the stalest companies first.

### On your own machine

The workflows in the list above write to the hosted database. A clone fills its own Postgres with the same jobs. Both services must be running, and `SCREENER_INGEST_TOKEN` must be the same throwaway value in `.env.local` and `services/fundamentals-api/.env`. Do not copy the production secret.

```bash
# Quotes, about a minute. Drop the header when CRON_SECRET is empty.
curl -X POST http://localhost:3000/api/cron/refresh-screener-quotes \
  -H "Authorization: Bearer $CRON_SECRET"

# Fundamentals, about 55 minutes. Run from services/fundamentals-api.
FUNDAMENTALS_API_URL=http://localhost:8420 \
SCREENER_INGEST_TOKEN=<the same throwaway value> \
.venv/bin/python scripts/refresh_screener_universe.py
```

**Clear all** lists every quoted company after the first command. The opening screen stays “market cap at least ₹5,000 Cr” until 300 companies have fundamentals, then it is ROE at least 15% and debt/equity at most 1. Check with `curl localhost:8420/screener/stats`. Later, repeat the quote command on weekdays and `scripts/refresh_screener_universe.py --stale-first --limit 400` about once a day.

## Health checks

- **`/status`** — public status page; **`/system`** — operator view with the event log. It is hidden (no sidebar entry) and returns 404 to everyone but admins (hosted: only users in `ADMIN_USER_IDS`; self-host: the local user). The landing page footer links to `/status` ("System status").
- **`scripts/smoke-test.sh`** — fast external check after a deploy.
- **`GET <data-service>/health`** — the data service is up.
- **Event log** — failed cron runs and chat-stream errors are recorded under their source (for example `cron:refresh-screener-quotes`, `api:ai/chat`).

## Routine tasks

| Task | How |
| --- | --- |
| Rotate a shared secret | Generate a new value (`openssl rand -hex 32`); update it on **every** component that uses it (the app in Vercel, the data service in Google Secret Manager, and the GitHub secret); redeploy both. A mismatch shows up as `401` from the ingest endpoints. |
| Run a migration | See [Deployment → Migrations](Deployment#migrations). Always before deploying code that needs it. |
| Re-run a failed job | Actions → the workflow → *Re-run*, or Run workflow. Jobs are safe to repeat. |
| Emails not arriving (e.g. new users get no welcome email) | Open **/system/emails** (admin): the red/amber panel says why. The usual fix: in Resend verify a domain you own, then set `ALERT_EMAIL_FROM` to an address on it (e.g. `MarketMitra <hello@yourdomain.com>`) and `EMAIL_CONTACT_LINE`, redeploy, and press **Send all to me** to confirm. Without a verified sender Resend only delivers to the Resend account owner. Failed sends appear in the System event log as `email:welcome`. |
| Turn on account switching / 2FA | Clerk dashboard: *Sessions* > **Multi-session handling** (add/switch accounts); *User & authentication > Multi-factor* > **Authenticator app** and **Backup codes** (two-factor). Settings > Account & security picks them up automatically. |
| Add an operator | Add their Clerk user id to `ADMIN_USER_IDS` and redeploy. |
| Refresh the company list | It reloads when the table is empty or lacks ISINs. |

## Failure modes

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Screener shows no sectors, or ROE/growth filters match nothing | Fundamentals haven't been scraped yet | Run `refresh-screener` (full for the first time). The coverage line on the page says how far along it is. |
| Screener prices are stale | `refresh-screener-quotes` failed or `SCREENER_INGEST_TOKEN` is missing on the app | Check the workflow run and the event log; the route returns 503 when the token isn't set. |
| `refresh-screener` fails immediately | A dependency is missing in the workflow, or the ingest token is wrong | Read the run log; the token is `SCREENER_INGEST_TOKEN` on the data service, the repo secret and the app. |
| `refresh-screener` is cancelled | Hit the 90-minute limit on a full run | Run the incremental job; it continues where it left off. |
| Alerts never fire | The scheduler isn't running or `CRON_SECRET` mismatches | Check `evaluate-alerts` runs and the secret on both sides. |
| Mitra says it "could not answer" | The user's AI key is invalid, out of quota, or rejected | Re-enter the key in Settings; see the event log entry `api:ai/chat`. |
| Search or IPO data is empty | The data service can't reach NSE or the scrape target (datacenter IPs are sometimes blocked) | The company list falls back to bundled copies; IPO and GMP show "unavailable" until the source responds. |
| New code errors right after a deploy | The migration wasn't applied first | Apply it now; deploy order is migrate → data service → app. |

## Known operational limits

- Free data sources are unofficial and can block or change without notice — see [Data Sources](Data-Sources).
- A hosted Clerk **development** instance is in use; moving to a production instance is an open item ([Roadmap](Roadmap)).
- Free-tier hosting means cold starts: the first request to the data service after idle can be slow, and on a Cloud Run image the embedding model is already baked in (elsewhere it downloads once per cold instance).

## Rotating the encryption key

`SETTINGS_ENC_KEY` protects users' AI keys and notification channels ([ADR 0118](https://github.com/AnkushGitRepo/marketmitra/blob/main/docs/decisions/0118-encryption-key-rotation.md)).

1. Generate a new key. Set it as `SETTINGS_ENC_KEY` and put the old one in `SETTINGS_ENC_KEY_PREVIOUS`, then redeploy. Everything keeps working.
2. With the same two variables, `MONGODB_URI` and `MONGODB_DB` (the deployment's database name) in your shell, run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/reencrypt-secrets.mjs` (dry run), then add `--apply`. Unreadable values usually mean a missing or mistyped previous key.
3. Only when a new dry run reports **0 to re-encrypt and 0 unreadable** for both collections (and the totals match what you expect), remove `SETTINGS_ENC_KEY_PREVIOUS` and redeploy.

A lost key cannot be recovered: users see **Re-enter key** and save theirs again. Rolling the app back to a build from before key ids makes values saved since then unreadable.
