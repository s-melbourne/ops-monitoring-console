# Endpoint Monitoring Console (Zabbix Operations Console)

Endpoint Monitoring Console is a full-stack operations dashboard for IT teams to view live infrastructure health from Zabbix and external status pages in one place.

## Tech Stack

- **Frontend:** React 18, Axios, Tailwind CSS (`client`)
- **Backend:** Node.js (18+/20+), Express, Axios (`server`)
- **Data source:** Zabbix JSON-RPC API
- **Build & tooling:** npm, react-scripts

It combines:
- Device visibility (online, offline, unknown)
- Active incident tracking (severity-based)
- External service checks (for SaaS/platform dependencies)
- Fast drill-down views for incidents, entities, and services

## What This App Is

This app is an operational console for day-to-day monitoring.

- Backend (`server`): talks to the Zabbix JSON-RPC API and exposes simplified REST endpoints.
- Frontend (`client`): React single-page app that polls backend endpoints every 30 seconds and renders an operator-focused dashboard.

Use it when you want one screen that answers:
- What is down right now?
- Which incidents are most severe?
- Which device groups are unhealthy?
- Are external dependencies operational?

## Key Features

- **Dashboard KPIs**: active incidents, high severity incidents, offline entities, online/total entities, external services status.
- **Incidents view**: filter by status and severity, inspect incident details and timeline.
- **Entities view**: filter by type/state, inspect host details (IP, role, uptime, impact).
- **Services view**: monitor configured external service URLs with interpreted status (`up`, `partial`, `down`).
- **Jamf-aware handling**: Jamf device status and uptime fields are enriched from Zabbix item data when available.

## Current Categories

These are the current filter/grouping categories exposed in the UI.

- **Entity types**: `camera`, `jamf` (Jamf School), `switch`, `server`, `wireless`, `printer`, `firewall`, `other`
- **Entity states**: `online`, `offline`, `unknown`
- **Incident severities**: `info`, `warning`, `average`, `high`, `disaster`
- **Incident status filter**: `active` (plus `all` in filter view)
- **Top-level views**: `dashboard`, `incidents`, `entities`, `services`

## Architecture

- **Frontend**: React 18 + Axios + Tailwind CSS (`client`)
- **Backend**: Node.js + Express + Axios (`server`)
- **Data source**: Zabbix API (`host.get`, `problem.get`, `trigger.get`, `item.get`, `hostgroup.get`)

Runtime flow:
1. Frontend calls backend APIs.
2. Backend queries Zabbix and normalizes responses.
3. Backend probes external status pages and interprets content.
4. Frontend renders dashboard cards and detail drawers.

## API Endpoints (Backend)

- `GET /api/health` - health check
- `GET /api/summary` - host and problem summary counts
- `GET /api/hosts` - normalized hosts with interfaces/groups, plus Jamf/uptime enrichment
- `GET /api/alerts` - active problems mapped to related hosts
- `GET /api/groups` - host groups
- `GET /api/external-status` - external service checks from configured URLs

## Environment Variables

Create or update `server/.env` (copy the example and edit the secrets; do NOT commit `server/.env`):

```bash
cp server/.env.example server/.env
# Edit server/.env and set production secrets (do NOT commit)
```

Then create or update `server/.env`:

```env
ZABBIX_URL=http://your-zabbix-host/zabbix/api_jsonrpc.php
ZABBIX_USER=Admin
ZABBIX_PASS=your-password
PORT=3001

# Optional: one or many external services
EXTERNAL_STATUS_URL=https://status.example.com/
# or
EXTERNAL_STATUS_URLS=Compass=https://status.compass.education/,Microsoft 365|https://status.office.com/
```

Notes:
- `EXTERNAL_STATUS_URLS` supports comma-separated entries.
- Each entry can be plain URL, `Label=URL`, or `Label|URL`.
- Use `server/.env.example` as the non-secret template for new environments.

## Production Migration

For USB-to-server migration and repeatable production deployment, follow `PRODUCTION_MIGRATION.md`.

## Getting Started

From repo root:

```bash
npm run install:all
```

Start backend:

```bash
npm run dev:server
```

Start frontend (separate terminal):

```bash
npm run dev:client
```

Open:
- `http://localhost:3000` (client)
- Client proxies API requests to `http://localhost:3001`

Build frontend:

```bash
npm run build
```

## Project Structure

```text
.
|- client/   # React UI
|- server/   # Express API + Zabbix integration
|- scripts/  # helper artifacts
```

## Operational Notes

- Poll interval is currently 30 seconds in the client.
- Service status interpretation checks both HTTP codes and status-page content patterns.
- If Zabbix token expires, backend retries login once automatically.
