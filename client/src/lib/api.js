// Thin wrapper around fetch for the REST API (/api/v1, JSON, session cookie).
// Errors arrive as ApiError { status, message, details }; forms map them with useApiForm (KAN-83).
export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// A 401 outside /auth means the user must log in (again), then come back to this page.
// details.code says why, so the login page can explain it:
//   SESSION_EXPIRED: 30 minutes without activity (NFR-SEC-04)
//   SESSION_ENDED:   the account was deactivated or its password was reset (FR-ACC-05, FR-ACC-06)
const REASON = { SESSION_EXPIRED: 'expired=1&', SESSION_ENDED: 'ended=1&' };
function sessionEnded(code) {
  if (window.location.pathname === '/login') return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?${REASON[code] ?? ''}next=${next}`);
}

// body: a plain object (sent as JSON) or a FormData (file uploads; the browser sets the multipart header).
export async function api(path, { method = 'GET', body } = {}) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  let res;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'include',
      headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: body && !isForm ? JSON.stringify(body) : body,
    });
  } catch {
    throw new ApiError(0, 'We could not reach Beyond Borders. Check your internet connection and try again.');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) sessionEnded(data?.details?.code);
    throw new ApiError(res.status, data?.error ?? 'Request failed.', data?.details);
  }
  return data;
}
