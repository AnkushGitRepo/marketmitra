#!/usr/bin/env bash
# Creates (or updates) the Google Cloud Scheduler jobs that call the app's cron routes on time, because GitHub's scheduled
# workflows run only a few times a day (#569). RUN THIS YOURSELF: it asks for CRON_SECRET and never prints it.
#
#   GCP_PROJECT=<project-id> ./scripts/setup-cloud-scheduler.sh
#
# Two jobs. Cloud Scheduler's free tier is 3 jobs per billing account; further jobs are billed, so add none without checking.
# The secret is stored in each job's request header, readable by anyone who can view the project's Scheduler jobs.
set -euo pipefail

PROJECT="${GCP_PROJECT:?set GCP_PROJECT to the Google Cloud project id}"
REGION="${GCP_REGION:-us-east4}"
APP="${APP_URL:-https://marketmitra-v2.vercel.app}"

if [ -z "${CRON_SECRET:-}" ]; then
  read -r -s -p "CRON_SECRET (same value as on Vercel): " CRON_SECRET
  echo
fi
[ -n "$CRON_SECRET" ] || { echo "CRON_SECRET is empty" >&2; exit 1; }

gcloud services enable cloudscheduler.googleapis.com --project "$PROJECT"

job() { # name, cron schedule (UTC), route, deadline
  local action=create header=--headers
  if gcloud scheduler jobs describe "$1" --project "$PROJECT" --location "$REGION" >/dev/null 2>&1; then
    action=update
    header=--update-headers
  fi
  gcloud scheduler jobs "$action" http "$1" \
    --project "$PROJECT" --location "$REGION" \
    --schedule "$2" --time-zone "Etc/UTC" \
    --uri "${APP}$3" --http-method POST \
    "$header" "Authorization=Bearer ${CRON_SECRET}" \
    --attempt-deadline "$4" >/dev/null
  echo "ok    $1 ($2 UTC)"
}

job marketmitra-evaluate-alerts "*/10 3-10 * * 1-5" /api/cron/evaluate-alerts 90s
job marketmitra-ipo-briefs "30 3-15/2 * * *" /api/cron/ipo-briefs 320s
echo "Check with: gcloud scheduler jobs list --project $PROJECT --location $REGION"
