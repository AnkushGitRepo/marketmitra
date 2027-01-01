#!/usr/bin/env bash
# Deploys the data service to Google Cloud Run from source (Cloud Build builds the container; no local Docker needed).
# Needs the maintainer's go-ahead. Secrets are referenced by NAME from Secret Manager: no value is passed or printed here.
#
#   GCP_PROJECT=<project-id> ./deploy-cloud-run.sh            # region defaults to us-east4 (next to Neon and the Vercel app, iad1)
#
# Create the secrets first with ./upload-cloud-run-secrets.sh. Both scripts only call gcloud.
set -euo pipefail

PROJECT="${GCP_PROJECT:?set GCP_PROJECT to the Google Cloud project id}"
REGION="${GCP_REGION:-us-east4}"
SERVICE="${CLOUD_RUN_SERVICE:-marketmitra-fundamentals}"

cd "$(dirname "$0")"

# gcloud crashes on `run deploy` under macOS's own Python 3.9, so use the service's virtualenv when nothing else was chosen.
if [ -z "${CLOUDSDK_PYTHON:-}" ] && [ -x "$PWD/.venv/bin/python3.12" ]; then
  export CLOUDSDK_PYTHON="$PWD/.venv/bin/python3.12"
fi

# Least privilege (ADR 0060): the service runs as its OWN service account that can read only the secrets it needs (six, plus the optional news key). The project's default
# compute service account holds the broad Editor role and must never be the runtime identity of a public service. Idempotent.
RUNTIME_SA_NAME="${CLOUD_RUN_SA:-fundamentals-runtime}"
RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
SECRETS="fundamentals-database-url fundamentals-ipo-ingest-token fundamentals-screener-ingest-token fundamentals-mf-ingest-token fundamentals-kv-rest-api-url fundamentals-kv-rest-api-token"
SET_SECRETS="DATABASE_URL=fundamentals-database-url:latest,IPO_INGEST_TOKEN=fundamentals-ipo-ingest-token:latest,SCREENER_INGEST_TOKEN=fundamentals-screener-ingest-token:latest,MF_INGEST_TOKEN=fundamentals-mf-ingest-token:latest,KV_REST_API_URL=fundamentals-kv-rest-api-url:latest,KV_REST_API_TOKEN=fundamentals-kv-rest-api-token:latest"
# Optional (#565, ADR 0105): the operator's Gemini key for scoring new news headlines with Decision 2. Attached only if the secret exists, so a
# deploy without it is exactly as before. Create it with: gcloud secrets create fundamentals-news-decision-key --data-file=-
NEWS_KEY_SECRET="fundamentals-news-decision-key"
if gcloud secrets describe "$NEWS_KEY_SECRET" --project "$PROJECT" >/dev/null 2>&1; then
  SECRETS="$SECRETS $NEWS_KEY_SECRET"
  SET_SECRETS="$SET_SECRETS,NEWS_DECISION_API_KEY=${NEWS_KEY_SECRET}:latest"
  echo "news Decision key: attached (${NEWS_KEY_SECRET})"
else
  echo "news Decision key: not set, news keeps its VADER tone (${NEWS_KEY_SECRET} does not exist)"
fi
# Optional (#995): shared secret giving the MarketMitra web app its own higher rate-limit bucket.
APP_RL_SECRET="fundamentals-app-rate-limit-secret"
if gcloud secrets describe "$APP_RL_SECRET" --project "$PROJECT" >/dev/null 2>&1; then
  SECRETS="$SECRETS $APP_RL_SECRET"
  SET_SECRETS="$SET_SECRETS,APP_RATE_LIMIT_SECRET=${APP_RL_SECRET}:latest"
  echo "app rate-limit secret: attached (${APP_RL_SECRET})"
else
  echo "app rate-limit secret: not set, app shares the public per-IP limit (${APP_RL_SECRET} does not exist)"
fi
gcloud iam service-accounts describe "$RUNTIME_SA" --project "$PROJECT" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$RUNTIME_SA_NAME" --project "$PROJECT" --display-name "Fundamentals data service (runtime, least privilege)"
# The build runs as the project's default compute service account. It must NOT hold the broad Editor role; these two narrow roles are what a
# source deploy needs after the build steps (push the image, write the build log). Idempotent.
BUILD_SA="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
for role in roles/artifactregistry.writer roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:${BUILD_SA}" --role "$role" --condition=None >/dev/null
done

# ...and read the uploaded source from the build-source bucket (scoped to that one bucket, not the project). The bucket is created by the first
# source deploy, so on a brand-new project this is skipped until it exists (the default account still has Editor then).
SOURCE_BUCKET="gs://run-sources-${PROJECT}-${REGION}"
gcloud storage buckets add-iam-policy-binding "$SOURCE_BUCKET" --member "serviceAccount:${BUILD_SA}" --role roles/storage.objectViewer >/dev/null 2>&1 || true

# A service account created a moment ago is not visible to IAM everywhere yet ("does not exist"), so each grant retries for up to a minute.
for secret in $SECRETS; do
  attempt=0
  until gcloud secrets add-iam-policy-binding "$secret" --project "$PROJECT" --member "serviceAccount:${RUNTIME_SA}" \
      --role roles/secretmanager.secretAccessor --condition=None >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    [ "$attempt" -ge 12 ] && { echo "could not grant ${RUNTIME_SA} access to ${secret}" >&2; exit 1; }
    sleep 5
  done
done

# Public like the Vercel deployment (the app-level rate limit still applies); 1 CPU and 2 GiB for onnxruntime; scale to zero;
# at most 3 instances so a burst cannot open many database connections or run up cost.
gcloud run deploy "$SERVICE" \
  --project "$PROJECT" \
  --region "$REGION" \
  --source . \
  --allow-unauthenticated \
  --service-account "$RUNTIME_SA" \
  --cpu 1 \
  --memory 2Gi \
  --min-instances 0 \
  --max-instances 3 \
  --concurrency 20 \
  --timeout 120 \
  --cpu-boost \
  --set-env-vars "NSE_REQUESTS_PER_SECOND=3.0,TIER3_ENABLED=true,FINANCIALS_TIER1_ENABLED=true,LOG_LEVEL=INFO,RATE_LIMIT_PER_MINUTE=120,COST_CONTROLS_URL=${COST_CONTROLS_URL:-https://marketmitra-v2.vercel.app/api/cost-controls/operator-ai}" \
  --set-secrets "$SET_SECRETS"

gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)'
