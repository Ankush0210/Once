#!/usr/bin/env bash
# Deploys Once to a real Firebase project (card C14): build, then hosting, functions, Firestore rules and
# indexes, Storage rules and Remote Config. Written for later: the hackathon build runs local-first on the
# emulators, and nothing here runs automatically.
#
# Usage: scripts/deploy.sh <project-id> [--yes]
#
# Before the first deploy (S3): the Blaze plan with a $5 budget alert (Functions need it), AI Logic on the
# Gemini Developer API backend (free tier), App Check enforced, and once:
#   firebase functions:secrets:set GEMINI_API_KEY --project <project-id>   (a Gemini Developer API key)
#   ONCE_DEMO_KEY=<random> in apps/functions/.env.<project-id>  (demoControl reads it as a plain env var;
#   the file is git-ignored by the .env* rule)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROJECT="${1:-}"
YES="${2:-}"

die() { echo "deploy: $*" >&2; exit 1; }

[[ -n "$PROJECT" && "$PROJECT" != -* ]] || die "usage: scripts/deploy.sh <project-id> [--yes]"
[[ "$PROJECT" != demo-* ]] || die "\"$PROJECT\" is an emulator-only project id. Use the real project id."
[[ -z "$YES" || "$YES" == "--yes" ]] || die "unknown argument $YES"
command -v firebase >/dev/null 2>&1 || [[ -x node_modules/.bin/firebase ]] || die "firebase-tools is not installed"
FIREBASE="firebase"
command -v firebase >/dev/null 2>&1 || FIREBASE="$ROOT/node_modules/.bin/firebase"

# Vite bakes .env* files into production builds, so local-only switches must be off first.
# Values are never printed: only the variable names.
for f in .env .env.local .env.production .env.production.local; do
  [[ -f "$f" ]] || continue
  for flag in VITE_USE_EMULATORS VITE_ALLOW_LOCALHOST VITE_FAKE_AI; do
    if grep -Eq "^[[:space:]]*${flag}=[[:space:]]*[^[:space:]#]" "$f"; then
      die "$f sets $flag. Clear it (production builds must use the real services, block localhost and use real AI)."
    fi
  done
done
for flag in VITE_USE_EMULATORS VITE_ALLOW_LOCALHOST VITE_FAKE_AI; do
  [[ -z "${!flag:-}" ]] || die "$flag is set in the environment. Unset it before deploying."
done
if [[ -f .env.local ]] && ! grep -Eq "^[[:space:]]*VITE_FIREBASE_PROJECT_ID=[[:space:]]*${PROJECT}[[:space:]]*$" .env.local; then
  die ".env.local's VITE_FIREBASE_PROJECT_ID is not $PROJECT. The web build would talk to a different project."
fi

echo "deploy: target project $PROJECT"
echo "deploy: hosting (web + demo apps), functions, firestore rules + indexes, storage rules, remote config"
if [[ "$YES" != "--yes" ]]; then
  read -r -p "Type the project id to continue: " answer
  [[ "$answer" == "$PROJECT" ]] || die "cancelled"
fi

echo "deploy: checks (typecheck, lint, tests, secret and brand scans)"
pnpm verify

echo "deploy: build functions"
pnpm build:functions

# The App Check debug token is dev-only (store-client viteEnv): make sure the production web build has none.
echo "deploy: build web and scan it for test markers and the debug token"
pnpm build:web
pnpm exec tsx scripts/build-release.ts --check apps/web/dist
# Hosting's predeploy in firebase.json builds apps/web and apps/demo-apps and copies the demo into web/dist/demo.

echo "deploy: firebase deploy"
"$FIREBASE" deploy --project "$PROJECT" \
  --only hosting,functions,firestore:rules,firestore:indexes,storage,remoteconfig

echo "deploy: done. Next (manual): seed with eval reports only:"
echo "  ONCE_PROJECT_ID=$PROJECT ONCE_SEED_ID_TOKENS=<tokens> ONCE_APP_CHECK_TOKEN=<token> pnpm seed --prod"
