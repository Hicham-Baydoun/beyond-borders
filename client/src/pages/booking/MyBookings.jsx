// /my-bookings: every booking of the logged-in customer, newest first, in every status (FR-BKG-05, FR-CUS-03).
// Each card opens the booking page, where the customer pays, changes travelers or cancels.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { Alert, BookingStatusBadge, Button, EmptyState, Spinner, formatPrice } from '../../components/ui';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];
const today = () => new Date().toISOString().slice(0, 10);
const matches = {
  all: () => true,
  upcoming: (b) => ['PENDING', 'CONFIRMED'].includes(b.status) && b.departure?.departureDate >= today(),
  past: (b) => b.status === 'COMPLETED' || (b.status === 'CONFIRMED' && b.departure?.departureDate < today()),
  cancelled: (b) => ['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(b.status),
};

function BookingCard({ b }) {
  const d = b.departure;
  return (
    <li>
      <Link
        to={`/bookings/${b.reference}`}
        className="flex flex-col gap-3 border border-primary-900/10 bg-surface p-5 transition hover:border-primary-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0">
          <p className="eyebrow text-accent-700">Booking {b.reference}</p>
          <p className="mt-1 truncate font-display text-xl text-primary-900">{d?.package.title ?? 'Trip'}</p>
          {d && (
            <p className="text-sm text-primary-600">
              {d.package.destination.name} · {formatRange(d.departureDate, d.returnDate)} · {b.travelers} {b.travelers === 1 ? 'traveler' : 'travelers'}
            </p>
          )}
        </div>
        <div className="flex items-center gap-4 sm:flex-col sm:items-end sm:gap-1">
          <BookingStatusBadge status={b.status} />
          <span className="font-sans text-lg font-semibold tabular-nums">{formatPrice(b.totalPrice)}</span>
        </div>
      </Link>
    </li>
  );
}

export default function MyBookings() {
  const [state, setState] = useState({ loading: true, error: null, bookings: [] });
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    api('/bookings')
      .then((r) => setState({ loading: false, error: null, bookings: r.bookings }))
      .catch((err) => setState({ loading: false, error: err.message, bookings: [] }));
  }, []);

  const shown = state.bookings.filter(matches[filter]);
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">Your trips</p>
        <h1 className="mt-2 text-4xl">My bookings</h1>
      </header>

      {state.loading && <div className="flex justify-center py-16"><Spinner label="Loading your bookings" /></div>}
      {state.error && <Alert tone="danger" title="We could not load your bookings">{state.error}</Alert>}

      {!state.loading && !state.error && state.bookings.length === 0 && (
        <EmptyState title="No bookings yet" action={<Button to="/search">Explore trips</Button>}>
          When you book a trip, it appears here with its status, payments and documents.
        </EmptyState>
      )}

      {state.bookings.length > 0 && (
        <>
          <div role="group" aria-label="Show bookings" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Button key={f.key} size="sm" variant={filter === f.key ? 'primary' : 'secondary'} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                {f.label}
              </Button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="text-primary-600">No bookings in this list.</p>
          ) : (
            <ul className="space-y-3">{shown.map((b) => <BookingCard key={b.reference} b={b} />)}</ul>
          )}
        </>
      )}
    </div>
  );
}
