#!/bin/bash
# Update The Burrow on a Synology NAS (or any Docker host) straight from GitHub,
# then rebuild and restart it. Your data and your .env stay where they are.
#
#   bash /volume1/docker/the-burrow/tools/nas-update.sh            # main
#   bash /volume1/docker/the-burrow/tools/nas-update.sh feature/x  # a branch
#   bash /volume1/docker/the-burrow/tools/nas-update.sh pr/12      # a pull request, before merging it
#
# Made to run from DSM's Task Scheduler as root (Control Panel → Task Scheduler
# → Create → Scheduled Task → User-defined script); see the README's
# "Update from GitHub" section. Everything it does is written to update.log in
# the app folder, which File Station can open.
#
# Environment (all optional):
#   BURROW_BRANCH    what to install when no argument is given (default: main)
#   BURROW_REPO      owner/name on GitHub (default: drivingtheproject/the-burrow-custom)
#   BURROW_APP_DIR   the folder that holds docker-compose.yml (default: the folder above this script)
#   BURROW_PROJECT   the Compose project name (default: the app folder's name, as Container Manager uses)
#   GITHUB_TOKEN     only for a private repository
#   DOCKER           the docker command (default: /usr/local/bin/docker on DSM, else docker on PATH)
#   BURROW_PORT      the port to health-check after the restart (default: 7780)
#   BURROW_SOURCE_TARBALL  tests only: a local archive in place of GitHub's
#
# The whole script is one block, so bash reads all of it before it replaces the
# folder it lives in.
{
set -euo pipefail

TARGET="${1:-${BURROW_BRANCH:-main}}"
REPO="${BURROW_REPO:-drivingtheproject/the-burrow-custom}"
PORT="${BURROW_PORT:-7780}"
SELF="${BASH_SOURCE[0]:-}"

# The app folder: given, or the folder above tools/ when this file runs from there.
# Never guessed from wherever the shell happens to be (a piped run has no file).
if [ -n "${BURROW_APP_DIR:-}" ]; then
  APP_DIR="$BURROW_APP_DIR"
elif [ -n "$SELF" ] && [ -f "$SELF" ] && [ "$(basename "$(cd "$(dirname "$SELF")" && pwd)")" = tools ]; then
  APP_DIR="$(cd "$(dirname "$SELF")/.." && pwd)"
else
  echo "Set BURROW_APP_DIR to the folder that holds docker-compose.yml (for example /volume1/docker/the-burrow)." >&2
  exit 2
fi
case "$APP_DIR" in
  /|/volume[0-9]|/volume[0-9]/|/root|/root/|/home|/tmp|/usr*|/etc*|/var|/var/) echo "Refusing to use $APP_DIR as the app folder." >&2; exit 2 ;;
esac
# A folder with files in it but no docker-compose.yml is not a Burrow: refuse rather than replace it.
if [ -d "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null)" ] && [ ! -f "$APP_DIR/docker-compose.yml" ]; then
  echo "$APP_DIR has files but no docker-compose.yml, so it is not The Burrow's folder. Nothing was changed." >&2
  exit 2
fi
mkdir -p "$APP_DIR"
APP_DIR="$(cd "$APP_DIR" && pwd)"
PROJECT="${BURROW_PROJECT:-$(basename "$APP_DIR")}"
LOG="$APP_DIR/update.log"
PREVIOUS="$APP_DIR.previous"

if [ -n "${DOCKER:-}" ]; then :; elif [ -x /usr/local/bin/docker ]; then DOCKER=/usr/local/bin/docker; else DOCKER=docker; fi

say() { echo "$(date '+%Y-%m-%d %H:%M:%S')  $*" | tee -a "$LOG"; }
: > "$LOG"

# What to fetch: a branch, or a pull request's head (pr/12, pull/12, #12).
case "$TARGET" in
  pr/[0-9]*|pull/[0-9]*|\#[0-9]*) NUMBER="${TARGET##*[/#]}"; REF="pull/$NUMBER/head"; LABEL="pull request #$NUMBER" ;;
  *) REF="$TARGET"; LABEL="branch $TARGET" ;;
esac
if ! printf '%s' "$REF" | grep -Eq '^[A-Za-z0-9._/-]+$' || printf '%s' "$REF" | grep -q '\.\.'; then
  say "That is not a branch name: $TARGET"
  exit 2
fi
if ! printf '%s' "$REPO" | grep -Eq '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$'; then
  say "BURROW_REPO must be owner/name, not: $REPO"
  exit 2
fi

say "Updating The Burrow in $APP_DIR to $LABEL of $REPO"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
# Keep this updater, in case the version installed below is older than it.
if [ -n "$SELF" ] && [ -f "$SELF" ]; then cp "$SELF" "$WORK/nas-update.sh"; fi

# 1. Download. GitHub answers a tarball of any ref; a token is only needed for a private repository.
AUTH=()
[ -n "${GITHUB_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $GITHUB_TOKEN")
if [ -n "${BURROW_SOURCE_TARBALL:-}" ]; then
  cp "$BURROW_SOURCE_TARBALL" "$WORK/src.tar.gz" # tests: a local archive instead of GitHub
elif ! curl -fsSL --retry 3 --max-time 300 ${AUTH[@]+"${AUTH[@]}"} -o "$WORK/src.tar.gz" "https://api.github.com/repos/$REPO/tarball/$REF"; then
  say "Could not download $LABEL from GitHub. Is the name right, and can the NAS reach github.com?"
  exit 1
fi
# GitHub's tarball holds one folder, owner-repo-<commit>; its name says which commit this is.
mkdir -p "$WORK/raw"
tar -xzf "$WORK/src.tar.gz" -C "$WORK/raw"
TOP=""
for entry in "$WORK/raw"/*; do [ -d "$entry" ] && TOP="$entry"; done
if [ -z "$TOP" ]; then
  say "The download was not a source archive; nothing was changed."
  exit 1
fi
COMMIT="${TOP##*-}"
mv "$TOP" "$WORK/src"
for needed in docker-compose.yml Dockerfile package.json server client; do
  if [ ! -e "$WORK/src/$needed" ]; then
    say "The download does not look like The Burrow (no $needed); nothing was changed."
    exit 1
  fi
done
say "Downloaded commit $COMMIT"

# 2. Keep a copy of what is there now, so a failed build can be undone.
copy() { # copy FROM TO, keeping .env, var/ (a bind-mounted data folder) and the log
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete --exclude '/.env' --exclude '/var/' --exclude '/update.log' "$1/" "$2/"
  else
    find "$2" -mindepth 1 -maxdepth 1 ! -name .env ! -name var ! -name update.log -exec rm -rf {} +
    (cd "$1" && tar -cf - --exclude ./.env --exclude ./var --exclude ./update.log .) | (cd "$2" && tar -xf -)
  fi
}
HAD_APP=0
if [ -f "$APP_DIR/docker-compose.yml" ]; then
  HAD_APP=1
  mkdir -p "$PREVIOUS"
  copy "$APP_DIR" "$PREVIOUS"
fi

# 3. Put the new files in place. .env and your data are never touched.
copy "$WORK/src" "$APP_DIR"
if [ ! -f "$APP_DIR/tools/nas-update.sh" ] && [ -f "$WORK/nas-update.sh" ]; then
  mkdir -p "$APP_DIR/tools"
  cp "$WORK/nas-update.sh" "$APP_DIR/tools/nas-update.sh"
  say "That version has no updater of its own; kept this one in tools/"
fi
if [ ! -f "$APP_DIR/.env" ] && [ -f "$APP_DIR/.env.example" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  say "Made .env from .env.example (all comments: change nothing you do not need)"
fi
# The desk shows what is running (Setup); this file is built into the image.
printf '{"repo":"%s","ref":"%s","commit":"%s","updated_at":"%s"}\n' \
  "$REPO" "$REF" "$COMMIT" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" > "$APP_DIR/.deployed"

# 4. Build and restart. If the build fails, the files go back and the running version keeps running.
compose() {
  if "$DOCKER" compose version >/dev/null 2>&1; then "$DOCKER" compose "$@";
  elif command -v docker-compose >/dev/null 2>&1; then docker-compose "$@";
  elif [ -x /usr/local/bin/docker-compose ]; then /usr/local/bin/docker-compose "$@";
  else say "No docker compose found. Is Container Manager installed?"; return 127; fi
}
say "Building and restarting (the first build takes a few minutes)…"
if ! (cd "$APP_DIR" && compose -p "$PROJECT" up -d --build) >>"$LOG" 2>&1; then
  if [ "$HAD_APP" = 1 ]; then
    copy "$PREVIOUS" "$APP_DIR"
    say "The build FAILED. The files are back as they were and the running version was not replaced. See above."
  else
    say "The build FAILED. See above."
  fi
  exit 1
fi

# 5. Wait for it to answer.
for _ in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
    say "Done: The Burrow is running $LABEL at commit $COMMIT (http://<your-nas>:$PORT)"
    "$DOCKER" image prune -f >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 3
done
say "Started, but it did not answer on port $PORT within 3 minutes. Check the project's log in Container Manager."
exit 1
}
