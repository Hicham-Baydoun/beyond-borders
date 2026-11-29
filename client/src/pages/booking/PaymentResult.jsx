// /payment/success and /payment/cancelled: where Stripe sends the customer back (FR-PAY-03).
// The browser never confirms anything: the success page asks the server every 2 seconds until the signed
// webhook has confirmed the booking.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Button, Spinner } from '../../components/ui';
import { useBooking } from './BookingSummary.jsx';
import { PayButton, holdEndsAt } from './payment.jsx';

const POLL_MS = 2000;
const POLL_FOR_MS = 60_000;

function Waiting({ reference }) {
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState(null);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    const started = Date.now();
    let timer;
    const check = async () => {
      try {
        const { booking: b } = await api(`/bookings/${reference}`);
        setBooking(b);
        if (b.status !== 'PENDING') return;
      } catch (err) {
        setError(err.message);
        return;
      }
      if (Date.now() - started > POLL_FOR_MS) setGaveUp(true);
      else timer = setTimeout(check, POLL_MS);
    };
    check();
    return () => clearTimeout(timer);
  }, [reference]);

  if (error) return <Alert tone="danger" title="We could not check your booking">{error}</Alert>;
  if (booking?.status === 'CONFIRMED') {
    return (
      <Alert tone="success" title="Payment received. Your booking is confirmed." action={<Button size="sm" to={`/bookings/${reference}`}>See my booking</Button>}>
        Your reference is <strong>{reference}</strong>. Your invoice and itinerary will arrive by email.
      </Alert>
    );
  }
  if (booking && booking.status !== 'PENDING') {
    return (
      <Alert tone="warning" title="This booking could not be confirmed" action={<Button size="sm" variant="secondary" to={`/bookings/${reference}`}>See the booking</Button>}>
        If you were charged, the payment is refunded automatically. Contact us if you have questions.
      </Alert>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Spinner label="" />
        <p className="text-lg">We are waiting for confirmation from the payment provider.</p>
      </div>
      {gaveUp && (
        <Alert tone="info" title="This is taking longer than usual">
          You don&apos;t need to pay again. Check <Link className="font-semibold underline" to={`/bookings/${reference}`}>your booking</Link> in a few minutes.
        </Alert>
      )}
    </div>
  );
}

function Cancelled({ reference }) {
  const { loading, error, booking } = useBooking(reference);
  if (loading) return <Spinner label="Loading your booking" />;
  if (error) return <Alert tone="danger" title="We could not find this booking">{error}</Alert>;
  if (booking.status !== 'PENDING' || !booking.holdActive) {
    return (
      <Alert tone="warning" title="Your payment did not go through" action={<Button size="sm" variant="secondary" to={`/bookings/${reference}`}>See the booking</Button>}>
        The time to pay for this booking has ended. You can book the trip again.
      </Alert>
    );
  }
  return (
    <div className="max-w-md space-y-4">
      <Alert tone="warning" title="Your payment did not go through">
        You can try again until {holdEndsAt(booking.holdSecondsLeft)}.
      </Alert>
      <PayButton reference={reference} label="Pay again" />
    </div>
  );
}

export default function PaymentResult({ outcome }) {
  const [params] = useSearchParams();
  const reference = (params.get('ref') ?? '').toUpperCase();
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">Booking {reference}</p>
        <h1 className="mt-2 text-4xl">{outcome === 'success' ? 'Thank you' : 'Payment not completed'}</h1>
      </header>
      {!/^[A-Z0-9]{6}$/.test(reference) ? (
        <Alert tone="danger" title="This link is missing the booking reference">Open the booking from your account instead.</Alert>
      ) : outcome === 'success' ? (
        <Waiting reference={reference} />
      ) : (
        <Cancelled reference={reference} />
      )}
    </div>
  );
}
