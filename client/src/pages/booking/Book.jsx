// /book/:departureId: a logged-in customer enters each traveler and holds the places (FR-BKG-01).
// Visitors go to login first and come back to the same departure. The server checks everything again:
// places left (with a row lock), passports valid until the return date, the price (BR-01).
import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MAX_TRAVELERS, agentBookingCreateSchema, bookingCreateSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatRange } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button, Select, Spinner, formatPrice } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';

const blankTraveler = { fullName: '', dateOfBirth: '', passportNo: '', passportExpiry: '' };
const countOptions = Array.from({ length: MAX_TRAVELERS }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

export function TravelerFields({ form, index, passportHint }) {
  const name = (field) => `travelers.${index}.${field}`;
  return (
    <fieldset className="border border-primary-900/10 bg-surface p-5">
      <legend className="px-2 font-display text-xl text-primary-900">Traveler {index + 1}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormInput form={form} name={name('fullName')} label="Full name, as in the passport" autoComplete={index === 0 ? 'name' : 'off'} required />
        <FormInput form={form} name={name('dateOfBirth')} label="Date of birth" type="date" required />
        <FormInput form={form} name={name('passportNo')} label="Passport number" autoComplete="off" hint={passportHint} required />
        <FormInput form={form} name={name('passportExpiry')} label="Passport expiry date" type="date" hint="Must be valid until you come back." required />
      </div>
    </fieldset>
  );
}

// Also used by the agent's New booking page (FR-BKG-07): with customerId the booking is made for that customer,
// and onBooked receives the API answer instead of going to the customer's booking page.
export function BookingForm({ departure, initialCount, customerId, onBooked, holdNote }) {
  const navigate = useNavigate();
  const count = Math.min(Math.max(initialCount, 1), Math.min(MAX_TRAVELERS, departure.placesLeft));
  const travelersInit = Array.from({ length: count }, () => ({ ...blankTraveler }));
  const form = useApiForm(
    customerId ? agentBookingCreateSchema : bookingCreateSchema,
    customerId ? { customerId, departureId: departure.id, travelers: travelersInit } : { departureId: departure.id, travelers: travelersInit },
  );
  const [travelerCount, setTravelerCount] = useState(count);
  const maxCount = Math.min(MAX_TRAVELERS, departure.placesLeft);
  const fields = Array.from({ length: travelerCount }, (_, i) => i);

  // Keeps what was typed for the travelers that stay; adds blank ones or drops the last ones.
  const setCount = (e) => {
    const n = Number(e.target.value);
    const current = form.getValues('travelers');
    form.setValue('travelers', n > current.length ? [...current, ...Array.from({ length: n - current.length }, () => ({ ...blankTraveler }))] : current.slice(0, n));
    setTravelerCount(n);
  };

  const onSubmit = form.submit(async (values) => {
    const r = await api('/bookings', { method: 'POST', body: values });
    if (onBooked) return onBooked(r);
    navigate(`/bookings/${r.booking.reference}`, { replace: true });
  });

  const total = (Number(departure.pricePerPerson) * fields.length).toFixed(2);

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-10 lg:grid-cols-[2fr_1fr] lg:items-start">
      <div className="space-y-6">
        <FormError form={form} />
        <Select
          label="Number of travelers"
          className="max-w-[12rem]"
          value={String(fields.length)}
          onChange={setCount}
          options={countOptions.slice(0, maxCount)}
          hint={`${departure.placesLeft} ${departure.placesLeft === 1 ? 'place' : 'places'} left on this date`}
        />
        {fields.map((i) => <TravelerFields key={i} form={form} index={i} />)}
      </div>

      <aside className="space-y-4 border border-primary-900/10 bg-surface p-6 lg:sticky lg:top-6" aria-label="Price summary">
        <h2 className="text-2xl">Summary</h2>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-primary-600">Price per person</dt>
            <dd className="tabular-nums">
              {departure.oldPrice && <span className="mr-2 text-primary-500 line-through">{formatPrice(departure.oldPrice)}</span>}
              {formatPrice(departure.pricePerPerson)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-primary-600">Travelers</dt>
            <dd className="tabular-nums">× {fields.length}</dd>
          </div>
          <div className="flex justify-between gap-4 border-t border-primary-900/10 pt-3 text-base">
            <dt className="font-semibold">Total</dt>
            <dd className="font-sans text-2xl font-semibold tabular-nums">{formatPrice(total)}</dd>
          </div>
        </dl>
        <p className="text-xs text-primary-500">{holdNote ?? 'Your places are held for 15 minutes once you continue. You pay the full amount by card on the next step.'}</p>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>{customerId ? 'Hold the places' : 'Continue to payment'}</Button>
      </aside>
    </form>
  );
}

export default function Book() {
  const { departureId } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const [state, setState] = useState({ loading: true, error: null, departure: null });

  useEffect(() => {
    api(`/departures/${departureId}`)
      .then((r) => setState({ loading: false, error: null, departure: r.departure }))
      .catch((err) => setState({ loading: false, error: err.message, departure: null }));
  }, [departureId]);

  if (authLoading) return <div className="flex justify-center py-16"><Spinner label="Checking your account" /></div>;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?reason=book&next=${next}`} replace />;
  }
  if (user.role !== 'CUSTOMER') {
    return (
      <Alert tone="info" title="Online booking is for customer accounts">
        Staff book for customers from the staff area (New booking). Log out and use a customer account to try the online flow.
      </Alert>
    );
  }
  if (state.loading) return <div className="flex justify-center py-16"><Spinner label="Loading the departure" /></div>;
  if (state.error) {
    return (
      <Alert tone="danger" title="This date can't be booked" action={<Button size="sm" variant="secondary" to="/search">Search trips</Button>}>
        {state.error}
      </Alert>
    );
  }

  const d = state.departure;
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{d.package.destination.name}, {d.package.destination.country}</p>
        <h1 className="mt-2 text-4xl">Book {d.package.title}</h1>
        <p className="mt-2 text-primary-600">{formatRange(d.departureDate, d.returnDate)}</p>
      </header>
      {d.placesLeft === 0 ? (
        <Alert tone="warning" title="This date is full" action={<Button size="sm" variant="secondary" to={`/packages/${d.package.id}`}>Other dates</Button>}>
          Choose another date for this trip.
        </Alert>
      ) : (
        <BookingForm departure={d} initialCount={Number(params.get('travelers')) || 1} />
      )}
    </div>
  );
}
