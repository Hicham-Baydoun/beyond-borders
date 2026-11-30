// /bookings/:ref: the customer's booking. While held: the 15-minute countdown and "Pay by card".
// Afterwards: payments and refunds, traveler changes until 7 days before departure (FR-BKG-05) and cancelling
// with the refund shown first (FR-BKG-06). The status only changes on the server (FR-PAY-03, FR-BKG-10).
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatDay, formatRange } from '../../lib/format.js';
import { Alert, BookingStatusBadge, Button, Spinner, Table, formatPrice, useToast } from '../../components/ui';
import { CancelBookingDialog, EditTravelersDialog, PaymentsTable } from './BookingActions.jsx';
import { PayButton, mmss, useCountdown } from './payment.jsx';

export function useBooking(reference) {
  const [state, setState] = useState({ loading: true, error: null, booking: null });
  const load = useCallback(
    () =>
      api(`/bookings/${reference}`)
        .then((r) => setState({ loading: false, error: null, booking: r.booking }))
        .catch((err) => setState({ loading: false, error: err.message, booking: null })),
    [reference],
  );
  useEffect(() => {
    load();
  }, [load]);
  return { ...state, reload: load };
}

const travelerColumns = [
  { key: 'fullName', header: 'Traveler', render: (t) => <span className="font-medium text-primary-900">{t.fullName}</span> },
  { key: 'dateOfBirth', header: 'Date of birth', render: (t) => formatDay(t.dateOfBirth) },
  { key: 'passportNo', header: 'Passport', render: (t) => <span className="font-mono">{t.passportNo}</span> },
  { key: 'passportExpiry', header: 'Passport expiry', render: (t) => formatDay(t.passportExpiry) },
];

function PaySection({ booking }) {
  const left = useCountdown(booking.holdSecondsLeft);
  if (booking.status !== 'PENDING') return null;
  if (left === 0) {
    return (
      <Alert tone="warning" title="The time to pay has ended" action={<Button size="sm" variant="secondary" to={`/packages/${booking.departure.package.id}`}>Book again</Button>}>
        Your places were released. You can book the same trip again if there is still room.
      </Alert>
    );
  }
  return (
    <section className="space-y-4 border border-accent-600/30 bg-accent-50/40 p-6" aria-labelledby="pay-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pay-title" className="text-2xl">Pay to confirm</h2>
        <p className="font-sans text-lg tabular-nums" role="timer" aria-live="off">
          Places held for <strong>{mmss(left)}</strong>
        </p>
      </div>
      <p className="text-sm text-primary-600">
        You pay {formatPrice(booking.totalPrice)} by card on our payment provider&apos;s secure page. Your booking is confirmed as soon as they tell us the payment went through.
      </p>
      <PayButton reference={booking.reference} />
    </section>
  );
}

export default function BookingSummary() {
  const { ref } = useParams();
  const { loading, error, booking, reload } = useBooking(ref);
  const toast = useToast();
  const [dialog, setDialog] = useState(null); // 'cancel' | 'travelers'

  if (loading) return <div className="flex justify-center py-16"><Spinner label="Loading your booking" /></div>;
  if (error) return <Alert tone="danger" title="We could not show this booking">{error}</Alert>;

  const d = booking.departure;
  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">Booking {booking.reference}</p>
          <h1 className="mt-2 text-4xl">{d.package.title}</h1>
          <p className="mt-2 text-primary-600">
            {d.package.destination.name}, {d.package.destination.country} · {formatRange(d.departureDate, d.returnDate)}
          </p>
        </div>
        <BookingStatusBadge status={booking.status} />
      </header>

      {booking.status === 'CONFIRMED' && (
        <Alert tone="success" title="Your booking is confirmed">
          Keep your reference <strong>{booking.reference}</strong>. Your invoice and itinerary will arrive by email.
        </Alert>
      )}

      {booking.status === 'CANCELLED' && (
        <Alert tone="warning" title="This booking is cancelled">
          {booking.cancelReason ? `Reason: ${booking.cancelReason}. ` : ''}Any refund appears below and is paid back the same way you paid.
        </Alert>
      )}

      <PaySection booking={booking} />

      {(booking.canEditTravelers || booking.canCancel) && (
        <div className="flex flex-wrap gap-3">
          {booking.canEditTravelers && <Button variant="secondary" onClick={() => setDialog('travelers')}>Change traveler details</Button>}
          {booking.canCancel && <Button variant="ghost" onClick={() => setDialog('cancel')}>Cancel booking</Button>}
        </div>
      )}
      {!booking.canEditTravelers && booking.status === 'CONFIRMED' && booking.daysBefore >= 0 && (
        <p className="text-sm text-primary-600">Traveler details can be changed until 7 days before departure. For a change now, please call the agency.</p>
      )}

      <section aria-labelledby="price-title" className="grid gap-6 sm:grid-cols-3">
        <h2 id="price-title" className="sr-only">Price</h2>
        <p className="border border-primary-900/10 bg-surface p-5">
          <span className="block text-sm text-primary-600">Per person</span>
          <span className="font-sans text-2xl font-semibold tabular-nums">{formatPrice(booking.pricePerPerson)}</span>
        </p>
        <p className="border border-primary-900/10 bg-surface p-5">
          <span className="block text-sm text-primary-600">Travelers</span>
          <span className="font-sans text-2xl font-semibold tabular-nums">{booking.travelers.length}</span>
        </p>
        <p className="border border-primary-900/10 bg-surface p-5">
          <span className="block text-sm text-primary-600">Total</span>
          <span className="font-sans text-2xl font-semibold tabular-nums">{formatPrice(booking.totalPrice)}</span>
        </p>
      </section>

      <Table columns={travelerColumns} rows={booking.travelers} caption="Travelers" />

      {booking.payments.length > 0 && (
        <section className="space-y-3" aria-labelledby="payments-title">
          <h2 id="payments-title" className="text-2xl">Payments</h2>
          <PaymentsTable payments={booking.payments} />
        </section>
      )}

      {dialog === 'cancel' && (
        <CancelBookingDialog
          booking={booking}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            setDialog(null);
            toast.success('Booking cancelled', r.message);
            reload();
          }}
        />
      )}
      {dialog === 'travelers' && (
        <EditTravelersDialog
          booking={booking}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            setDialog(null);
            toast.success('Travelers saved', r.message);
            reload();
          }}
        />
      )}
    </div>
  );
}
