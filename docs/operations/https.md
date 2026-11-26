# HTTPS only (NFR-SEC-01, KAN-73)

All data between the browser and the server travels over HTTPS.

## What is in place

| Layer | What it does | Where |
| --- | --- | --- |
| Proxy (pilot server) | Port 80 answers `301` to `https://$host$request_uri`; port 443 has a Let's Encrypt certificate and HSTS | `deploy/nginx.conf` |
| Proxy (free host) | Render ends TLS and gives every service a certificate automatically | `render.yaml` |
| Express | A request that came through the proxy over plain HTTP (`X-Forwarded-Proto: http`) gets a `301` to HTTPS (production only) | `server/src/middleware/httpsOnly.js` |
| Express | Helmet sends `Strict-Transport-Security` and CSP `upgrade-insecure-requests` | `server/src/app.js` |
| Session cookie | `Secure` (production), `HttpOnly`, `SameSite=Lax` | `server/src/middleware/session.js` |
| Client | CI fails on any plain `http://` URL in the client (except localhost and XML namespaces) | `scripts/check-mixed-content.js` |
| Database | `sslmode=require` in the Neon connection string | `server/.env` (never committed) |

Automated tests: `server/tests/security.test.js` (redirect, HSTS, CSP) and `server/tests/sessionIdle.test.js`
(cookie flags).

## Setting up the pilot server

1. Point the domain's DNS `A` record at the server.
2. Install Nginx and certbot: `sudo apt install nginx certbot python3-certbot-nginx`.
3. Copy `deploy/nginx.conf`, replace `beyondborders.example`, enable it, then run
   `sudo certbot --nginx -d <domain>`. Certbot renews the certificate automatically (`systemctl list-timers`).
4. Start Node with PM2 on `127.0.0.1:4000` (see NFR-REL-01) with `NODE_ENV=production`.

## Acceptance checks (record the results in `docs/test-results/`)

**TC-SEC-01-01**

```bash
curl -I http://<domain>/                 # expect: HTTP/1.1 301, Location: https://<domain>/
curl -I http://<domain>/api/v1/health    # expect: 301 to https://<domain>/api/v1/health
curl -I https://<domain>/                # expect: 200 and strict-transport-security: max-age=31536000
```

- Chrome: the padlock shows a valid certificate (click it, then "Connection is secure").
- Log in, open DevTools > Application > Cookies: `bbtms.sid` has **Secure** and **HttpOnly** ticked.

**TC-SEC-01-02**

Open every customer, agent and admin page with DevTools > Console open: no "Mixed Content" warning.

## Status

Code and configuration are done. The pilot server itself is not set up yet, so the `curl` checks above are
still to be run once it exists. On the free Render host, HTTPS and the certificate already work today.
