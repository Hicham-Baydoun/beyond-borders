// NFR-SEC-01: all traffic uses HTTPS.
// TLS ends at the proxy in front of Node (Nginx on the pilot server, see deploy/nginx.conf; Render on the
// free host). The proxy tells us the original scheme in X-Forwarded-Proto. A request that arrived over
// plain HTTP gets a permanent redirect to the same address on HTTPS.
//
// Requests without the header (the proxy's own health checks on the private network) are left alone,
// so a health check is never redirected into a failure.
function httpsOnly({ enabled }) {
  return function httpsOnlyRedirect(req, res, next) {
    if (!enabled) return next();
    const proto = String(req.get('x-forwarded-proto') ?? '').split(',')[0].trim().toLowerCase();
    if (proto !== 'http') return next();
    const host = req.get('host');
    if (!host) return next();
    res.redirect(301, `https://${host}${req.originalUrl}`);
  };
}

module.exports = { httpsOnly };
