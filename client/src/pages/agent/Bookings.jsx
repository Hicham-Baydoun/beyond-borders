// /agent/bookings: every booking, newest first. Search by booking reference or by the customer's name, email or
// phone, and filter by status. A row opens the booking, where the agent records payments, changes or cancels.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatDay } from '../../lib/format.js';
import { Alert, BookingStatusBadge, Button, Input, Select, Table, formatPrice } from '../../components/ui';

const STATUS_OPTIONS = [
  { value: '', label: 'Every status' },
  { value: 'PENDING', label: 'Held (waiting for payment)' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'REFUNDED', label: 'Refunded' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'COMPLETED', label: 'Completed' },
];

// Shared with the customer record page (which hides the customer column).
export function StaffBookingsTable({ bookings, showCustomer = true, empty = 'No bookings found.' }) {
  const columns = [
    { key: 'ref', header: 'Reference', render: (b) => <Link className="font-mono font-semibold text-primary-900 underline-offset-2 hover:underline" to={`/agent/bookings/${b.reference}`}>{b.reference}</Link> },
    ...(showCustomer ? [{ key: 'customer', header: 'Customer', render: (b) => b.customer?.fullName ?? '—' }] : []),
    { key: 'trip', header: 'Trip', render: (b) => <span className="block max-w-[16rem] truncate">{b.departure?.package.title ?? '—'}</span> },
    { key: 'date', header: 'Departs', render: (b) => (b.departure ? formatDay(b.departure.departureDate) : '—') },
    { key: 'travelers', header: 'Travelers', align: 'right', render: (b) => b.travelers },
    { key: 'channel', header: 'Booked', render: (b) => (b.channel === 'AGENT' ? `By ${b.createdBy ?? 'agent'}` : 'Online') },
    { key: 'status', header: 'Status', render: (b) => <BookingStatusBadge status={b.status} /> },
    { key: 'total', header: 'Total', align: 'right', render: (b) => <span className="tabular-nums">{formatPrice(b.totalPrice)}</span> },
  ];
  return <Table columns={columns} rows={bookings} rowKey="reference" caption="Bookings" empty={empty} />;
}

export default function Bookings() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [state, setState] = useState({ loading: true, error: null, bookings: [] });

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(status && { status }) });
    const t = setTimeout(() => {
      api(`/bookings?${params}`)
        .then((r) => live && setState({ loading: false, error: null, bookings: r.bookings }))
        .catch((err) => live && setState({ loading: false, error: err.message, bookings: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, status]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">Front desk</p>
          <h1 className="mt-2 text-4xl">Bookings</h1>
        </div>
        <Button to="/agent/bookings/new">New booking</Button>
      </header>

      <form role="search" onSubmit={(e) => e.preventDefault()} className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Input label="Search" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference, or customer name, email or phone" />
        <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUS_OPTIONS} />
      </form>

      {state.error ? (
        <Alert tone="danger" title="We could not load the bookings">{state.error}</Alert>
      ) : (
        <StaffBookingsTable bookings={state.bookings} empty={state.loading ? 'Loading…' : 'No bookings found.'} />
      )}
    </div>
  );
}
