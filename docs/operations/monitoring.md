# Availability: monitoring and planned maintenance (NFR-AVA-01, KAN-72)

**Target:** the system is up at least 99% of each month, not counting announced maintenance. In a 30-day
month that allows **432 minutes (7.2 hours)** of unannounced downtime.

## 1. Health checks

| URL | Checks | Used by |
| --- | --- | --- |
| `/api/v1/health/live` | the Node process answers (no database query) | Render's own health check |
| `/api/v1/health` | Node **and** the database (`SELECT 1`); `503` when the database is down | Uptime Kuma, the site footer |

## 2. Uptime Kuma (free, self-hosted)

Uptime Kuma checks the site every 60 seconds and keeps the monthly uptime report used for TC-AVA-01-01.

**Install** on the pilot server (or any always-on machine):

```bash
docker run -d --restart=always -p 3001:3001 -v uptime-kuma:/app/data --name uptime-kuma louislam/uptime-kuma:1
```

Open `http://<server>:3001` (keep it behind the firewall or a VPN), create the admin account, then add:

| Setting | Value |
| --- | --- |
| Monitor type | HTTP(s) - Keyword |
| URL | `https://<domain>/api/v1/health` |
| Keyword | `"database":"up"` |
| Heartbeat interval | 60 seconds |
| Retries before "down" | 2 |
| Notification | email to the administrator (Settings > Notifications) |

**Maintenance windows:** for every notice announced in the app, add the same window in Uptime Kuma
(Maintenance > Add). Downtime inside it is then left out of the uptime figure automatically.

**Monthly report (TC-AVA-01-01):** on the 1st of each month, open the monitor, choose the last 30 days and
save a screenshot plus the downtime list to `docs/test-results/availability-YYYY-MM.md`. Pass when
unannounced downtime is 432 minutes or less.

While the project still runs on the free Render host, a free hosted checker (for example UptimeRobot, 5-minute
interval) on the same URL is an acceptable stand-in. Remember that Render's free plan sleeps after 15 idle
minutes; the keep-awake workflow (`.github/workflows/keep-awake.yml`) prevents that.

## 3. Planned maintenance in the app

Administrators announce maintenance at **Administration > Maintenance** (`/admin/maintenance`):

- at least **24 hours** before it starts;
- start and end between **00:00 and 06:00 Beirut time** on the same night (`TIME_ZONE`, default `Asia/Beirut`);
- the notice appears in a banner on **every page** (public and staff) from the moment it is saved until it ends;
- a notice can be cancelled before it starts;
- afterwards, **log the actual times**; the page says whether they stayed inside the announced window. Time
  outside it counts as downtime.

API (administrator only, except the first): `GET /api/v1/maintenance/upcoming`, `GET/POST /api/v1/admin/maintenance`,
`POST /api/v1/admin/maintenance/:id/cancel`, `PATCH /api/v1/admin/maintenance/:id/actual`.
Tests: `server/src/modules/m11-admin/__tests__/maintenance.test.js` (TC-AVA-01-02).

## 4. Restarts

PM2 restarts Node automatically if it crashes (NFR-REL-01, KAN-78).

## Status

In-app notices, banner, rules and maintenance log: done and tested. Uptime Kuma: to install on the pilot
server once it exists; the 30-day report (TC-AVA-01-01) can only be produced after a month of monitoring.
