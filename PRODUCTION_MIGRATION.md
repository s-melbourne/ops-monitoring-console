# Production Migration Runbook (USB Workspace -> Live Zabbix Server)

This runbook migrates the existing Endpoint Monitoring Console app to production without redesigning or changing data models.

## 1) Source Control Preparation (local workstation)

```bash
git init
git add .gitignore server/.env.example README.md server client deploy package.json package-lock.json
git status
```

Important:
- Do **not** add `server/.env`.
- Do **not** add `client/build` or any `node_modules` directories.
- If credentials were ever exposed, rotate them before production cutover.

Create initial commit:

```bash
git commit -m "chore: prepare production-safe source baseline"
```

Create remote and push:

```bash
git remote add origin <YOUR_GIT_REMOTE_URL>
git branch -M main
git push -u origin main
```

## 2) Clone and Build on the Zabbix Server

```bash
sudo mkdir -p /opt/endpoint-monitoring-console-prod
sudo chown -R $USER:$USER /opt/endpoint-monitoring-console-prod
cd /opt/endpoint-monitoring-console-prod
git clone <YOUR_GIT_REMOTE_URL> .

npm ci
cd server && npm ci && cd ..
cd client && npm ci && npm run build && cd ..
```

## 3) Production Environment Configuration (server)

Create the production environment file from template:

```bash
cp /opt/endpoint-monitoring-console-prod/server/.env.example /opt/endpoint-monitoring-console-prod/server/.env
nano /opt/endpoint-monitoring-console-prod/server/.env
```

Set at minimum:

```env
ZABBIX_URL=http://<zabbix-host>/zabbix/api_jsonrpc.php
ZABBIX_USER=<zabbix-api-user>
ZABBIX_PASS=<zabbix-api-password>
PORT=3001
```

Optional:

```env
EXTERNAL_STATUS_URLS=Compass=https://status.compass.education/,Microsoft 365|https://status.office.com/
```

## 4) Persistent Runtime (systemd)

Install runtime package for static UI hosting:

```bash
sudo npm install -g serve
```

Install service units:

```bash
sudo cp /opt/endpoint-monitoring-console-prod/deploy/systemd/school-monitor-api.service /etc/systemd/system/
sudo cp /opt/endpoint-monitoring-console-prod/deploy/systemd/school-monitor-ui.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now school-monitor-api
sudo systemctl enable --now school-monitor-ui
```

Check service health:

```bash
sudo systemctl status school-monitor-api --no-pager
sudo systemctl status school-monitor-ui --no-pager
```

Check logs:

```bash
sudo journalctl -u school-monitor-api -n 200 --no-pager
sudo journalctl -u school-monitor-ui -n 200 --no-pager
```

## 5) Validation Checklist (production)

API checks:

```bash
curl -sS http://localhost:3001/api/health
curl -sS http://localhost:3001/api/summary | head
curl -sS http://localhost:3001/api/hosts | head
curl -sS http://localhost:3001/api/external-status | head
```

UI checks:
- Open `http://<server-ip>:3000`.
- Dashboard loads with incidents/host totals.
- Entities and Services populate.
- Jamf records include `jamf.device.groups` and `jamf.device.online` fields in entities data.
- No development overlays or debug pages visible.

## 6) Ongoing Development Without Breaking Production

Use branch-based flow:

```bash
git checkout -b feature/<change>
# make changes, test
git push origin feature/<change>
```

Deploy only from reviewed commits:

```bash
cd /opt/endpoint-monitoring-console-prod
git fetch --all
git checkout main
git pull
cd client && npm ci && npm run build && cd ..
cd server && npm ci && cd ..
sudo systemctl restart school-monitor-api school-monitor-ui
```
