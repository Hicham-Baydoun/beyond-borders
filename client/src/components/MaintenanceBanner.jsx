// Planned-maintenance notices on every page (NFR-AVA-01). Administrators announce them at
// /admin/maintenance; the banner shows any that start within a week and have not ended.
// VITE_MAINTENANCE_NOTICE (set at build time) still works for an emergency message when the API is down.
// A visitor can dismiss the banner for this visit.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { formatWindow } from '../lib/agencyTime.js';

const buildNotice = import.meta.env.VITE_MAINTENANCE_NOTICE;

export default function MaintenanceBanner() {
  const [notices, setNotices] = useState([]);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    api('/maintenance/upcoming')
      .then((r) => setNotices(r.notices))
      .catch(() => setNotices([])); // the footer status already reports an unreachable API
  }, []);

  const lines = [
    ...(buildNotice ? [buildNotice] : []),
    ...notices.map((n) => `${formatWindow(n.startsAt, n.endsAt)} (Beirut time): ${n.message}`),
  ];
  if (!open || lines.length === 0) return null;

  return (
    <div role="status" className="border-b border-warning-600/30 bg-warning-50 text-warning-700">
      <div className="container-page flex items-start gap-3 py-2 text-sm">
        <span aria-hidden="true" className="font-semibold">!</span>
        <div className="min-w-0 flex-1 space-y-0.5 break-words">
          <p className="font-semibold">Planned maintenance</p>
          {lines.map((l) => <p key={l}>{l}</p>)}
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-11 shrink-0 text-xs font-medium uppercase tracking-[0.18em] hover:underline"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
