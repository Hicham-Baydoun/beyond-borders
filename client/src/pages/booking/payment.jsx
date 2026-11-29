// Pieces shared by the booking summary and the payment result pages.
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Button } from '../../components/ui';

// Seconds left on the hold, counting down from what the server said (holdSecondsLeft).
export function useCountdown(startSeconds) {
  const [left, setLeft] = useState(startSeconds);
  useEffect(() => {
    setLeft(startSeconds);
    if (!startSeconds) return undefined;
    const started = Date.now();
    const timer = setInterval(() => {
      const next = Math.max(0, startSeconds - Math.floor((Date.now() - started) / 1000));
      setLeft(next);
      if (next === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [startSeconds]);
  return left;
}

export const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// The local clock time the hold ends, for "You can try again until 10:15".
export const holdEndsAt = (secondsLeft) =>
  new Date(Date.now() + secondsLeft * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// "Pay by card": asks the server for a Stripe Checkout page and goes there. Card numbers are typed on Stripe's
// page only; BBTMS never sees them (FR-PAY-01).
export function PayButton({ reference, label = 'Pay by card', disabled }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api('/payments/checkout', { method: 'POST', body: { reference } });
      window.location.assign(url);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      {error && <Alert tone="danger" title="We could not start the payment">{error}</Alert>}
      <Button variant="accent" className="w-full" loading={busy} disabled={disabled} onClick={pay}>
        {label}
      </Button>
    </div>
  );
}
