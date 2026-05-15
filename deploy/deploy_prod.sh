#!/usr/bin/env bash
set -euo pipefail

# deploy_prod.sh - safe deploy script for Dashboard (school-monitor)
# Usage: sudo bash deploy_prod.sh [--deploy-dir DIR] [--repo URL] [--no-backup] [--force]

DEPLOY_DIR="/opt/school-monitor"
BACKUP_DIR="/opt/school-monitor-backups"
LOCKFILE="/var/lock/school-monitor-deploy.lock"
LOGFILE="/var/log/school-monitor-deploy.log"
NO_BACKUP=0
FORCE=0
REPO_URL=""

print_usage() {
  cat <<EOF
Usage: sudo $0 [--deploy-dir DIR] [--repo URL] [--no-backup] [--force]

Options:
  --deploy-dir DIR   Deployment directory (default: /opt/school-monitor)
  --repo URL         Git repository URL (defaults to origin remote in deploy dir)
  --no-backup        Skip creating a tar backup
  --force            Proceed despite local uncommitted changes
EOF
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --deploy-dir) DEPLOY_DIR="$2"; shift 2;;
    --repo) REPO_URL="$2"; shift 2;;
    --no-backup) NO_BACKUP=1; shift;;
    --force) FORCE=1; shift;;
    -h|--help) print_usage;;
    *) echo "Unknown argument: $1"; print_usage;;
  esac
done

TIMESTAMP=$(date +%F-%H%M)

# Acquire lock
exec 200>"$LOCKFILE"
if ! flock -n 200; then
  echo "Another deploy is running (lock: $LOCKFILE). Exiting." | tee -a "$LOGFILE"
  exit 1
fi

echo "[$(date +'%F %T')] STARTING DEPLOY (dir=$DEPLOY_DIR)" | tee -a "$LOGFILE"

# Ensure deploy dir parent exists
mkdir -p "$(dirname "$DEPLOY_DIR")"

# Determine REPO_URL if not provided
if [ -z "$REPO_URL" ] && [ -d "$DEPLOY_DIR/.git" ]; then
  REPO_URL=$(git -C "$DEPLOY_DIR" remote get-url origin 2>/dev/null || true)
fi

if [ -z "$REPO_URL" ]; then
  echo "Repository URL not supplied and not detectable from $DEPLOY_DIR. Provide --repo <URL>." | tee -a "$LOGFILE"
  exit 1
fi

# Create backup
if [ "$NO_BACKUP" -eq 0 ]; then
  mkdir -p "$BACKUP_DIR"
  echo "Creating backup to $BACKUP_DIR/school-monitor-$TIMESTAMP-full.tar.gz" | tee -a "$LOGFILE"
  tar -C "$(dirname "$DEPLOY_DIR")" -czf "$BACKUP_DIR/school-monitor-$TIMESTAMP-full.tar.gz" "$(basename "$DEPLOY_DIR")"
  echo "Backup created." | tee -a "$LOGFILE"
else
  echo "Skipping backup ( --no-backup )." | tee -a "$LOGFILE"
fi

# Clone or update repo
if [ -d "$DEPLOY_DIR/.git" ]; then
  echo "Updating existing repo in $DEPLOY_DIR" | tee -a "$LOGFILE"
  cd "$DEPLOY_DIR"
  # check for uncommitted changes
  if [ -n "$(git status --porcelain)" ]; then
    if [ "$FORCE" -eq 1 ]; then
      echo "Uncommitted changes present but --force specified; proceeding." | tee -a "$LOGFILE"
    else
      echo "Uncommitted changes present in $DEPLOY_DIR. Resolve or run with --force to overwrite." | tee -a "$LOGFILE"
      exit 1
    fi
  fi
  git fetch --prune origin | tee -a "$LOGFILE"
  git checkout main || git switch main || true
  git reset --hard origin/main | tee -a "$LOGFILE"
else
  echo "Cloning $REPO_URL into $DEPLOY_DIR" | tee -a "$LOGFILE"
  mkdir -p "$DEPLOY_DIR"
  git clone "$REPO_URL" "$DEPLOY_DIR" | tee -a "$LOGFILE"
  cd "$DEPLOY_DIR"
  git checkout main || true
fi

# Ensure server/.env exists
if [ ! -f "$DEPLOY_DIR/server/.env" ]; then
  if [ -f "$DEPLOY_DIR/server/.env.example" ]; then
    cp "$DEPLOY_DIR/server/.env.example" "$DEPLOY_DIR/server/.env"
    echo "Created server/.env from example; edit it with production secrets now." | tee -a "$LOGFILE"
    echo "Aborting deployment to allow secrets edit." | tee -a "$LOGFILE"
    exit 1
  else
    echo "No server/.env and no server/.env.example found. Cannot continue." | tee -a "$LOGFILE"
    exit 1
  fi
fi

# Check Node/npm
if ! command -v node >/dev/null 2>&1; then
  echo "node not found in PATH. Install Node (v18+/v20 recommended) and retry." | tee -a "$LOGFILE"
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "npm not found in PATH. Install npm and retry." | tee -a "$LOGFILE"
  exit 1
fi

# Install server deps
echo "Installing server dependencies (production)..." | tee -a "$LOGFILE"
cd "$DEPLOY_DIR/server"
npm ci --only=production 2>&1 | tee -a "$LOGFILE"

# Build client
if [ -d "$DEPLOY_DIR/client" ]; then
  echo "Building client..." | tee -a "$LOGFILE"
  cd "$DEPLOY_DIR/client"
  npm ci 2>&1 | tee -a "$LOGFILE"
  npm run build 2>&1 | tee -a "$LOGFILE"
else
  echo "No client directory found, skipping client build." | tee -a "$LOGFILE"
fi

# Restart services
echo "Reloading systemd and restarting services..." | tee -a "$LOGFILE"
systemctl daemon-reload
systemctl restart school-monitor-api.service school-monitor-ui.service
systemctl status school-monitor-api.service --no-pager | tee -a "$LOGFILE"

# Health check
echo "Checking API health..." | tee -a "$LOGFILE"
if curl -fsS http://localhost:3001/api/health >/dev/null 2>&1; then
  echo "API health check OK" | tee -a "$LOGFILE"
else
  echo "API health check FAILED - check logs" | tee -a "$LOGFILE"
  exit 1
fi

echo "[$(date +'%F %T')] DEPLOY COMPLETE" | tee -a "$LOGFILE"

# release lock and exit
exit 0
