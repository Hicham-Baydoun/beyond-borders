// /agent/bookings/new: an agent books for a walk-in or phone customer (FR-BKG-07), in three steps on one page:
// choose the customer, choose the trip date, enter the travelers. Same checks as online (passports, places,
// price rule); the places are held for 24 hours until the payment is recorded (BR-02).
// ?customer=<id> arrives from the customer's record with the customer already chosen.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { Alert, Button, Input, Spinner, formatPrice, useToast } from '../../components/ui';
import { BookingForm } from '../booking/Book.jsx';
import { CustomerDialog, useCustomerSearch } from './Customers.jsx';

function Step({ number, title, done, children, onChange }) {
  return (
    <section className="space-y-4 border border-primary-900/10 bg-surface p-6" aria-labelledby={`step-${number}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`step-${number}`} className="text-2xl">
          <span className="mr-2 text-accent-700">{number}.</span>
          {title}
        </h2>
        {done && onChange && <Button size="sm" variant="ghost" onClick={onChange}>Change</Button>}
      </div>
      {children}
    </section>
  );
}

function ChooseCustomer({ onChoose }) {
  const [term, setTerm] = useState('');
  const [adding, setAdding] = useState(false);
  const { loading, customers } = useCustomerSearch(term);
  return (
    <div className="space-y-3">
      <Input label="Find the customer" type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, email or phone" />
      {loading ? (
        <Spinner label="Searching" />
      ) : (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10">
          {customers.slice(0, 8).map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onChoose(c)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-left hover:bg-primary-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-900/30">
                <span className="font-medium">{c.fullName}</span>
                <span className="text-sm text-primary-600">{c.phone} · {c.email}</span>
              </button>
            </li>
          ))}
          {customers.length === 0 && <li className="px-4 py-3 text-sm text-primary-600">No customer found.</li>}
        </ul>
      )}
      <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>New customer</Button>
      {adding && <CustomerDialog prefill={{ fullName: term }} onClose={() => setAdding(false)} onSaved={(r) => onChoose(r.customer)} />}
    </div>
  );
}

function ChooseDeparture({ onChoose }) {
  const [term, setTerm] = useState('');
  const [state, setState] = useState({ loading: true, error: null, results: [] });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api(`/search?${new URLSearchParams(term.trim() ? { destination: term.trim() } : {})}`)
        .then((r) => live && setState({ loading: false, error: null, results: r.results }))
        .catch((err) => live && setState({ loading: false, error: err.message, results: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term]);
  return (
    <div className="space-y-3">
      <Input label="Destination" type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="For example Istanbul" />
      {state.error && <Alert tone="danger" title={state.error} />}
      {state.loading ? (
        <Spinner label="Loading trips" />
      ) : (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10">
          {state.results.slice(0, 12).map((r) => (
            <li key={r.departureId}>
              <button type="button" onClick={() => onChoose(r.departureId)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-left hover:bg-primary-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-900/30">
                <span>
                  <span className="font-medium">{r.title}</span>
                  <span className="block text-sm text-primary-600">{formatRange(r.departureDate, r.returnDate)} · {r.placesLeft} {r.placesLeft === 1 ? 'place' : 'places'} left</span>
                </span>
                <span className="font-sans font-semibold tabular-nums">{formatPrice(r.pricePerPerson)}</span>
              </button>
            </li>
          ))}
          {state.results.length === 0 && <li className="px-4 py-3 text-sm text-primary-600">No trips match. Try another destination.</li>}
        </ul>
      )}
    </div>
  );
}

export default function NewBooking() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [customer, setCustomer] = useState(null);
  const [departure, setDeparture] = useState(null);
  const [problem, setProblem] = useState(null);

  // From a customer's record: start with that customer.
  const preset = params.get('customer');
  useEffect(() => {
    if (!preset) return;
    api(`/customers/${preset}`)
      .then((r) => setCustomer(r.customer))
      .catch((err) => setProblem(err.message));
  }, [preset]);

  const chooseDeparture = (id) =>
    api(`/departures/${id}`)
      .then((r) => setDeparture(r.departure))
      .catch((err) => setProblem(err.message));

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">Front desk</p>
        <h1 className="mt-2 text-4xl">New booking</h1>
      </header>
      {problem && <Alert tone="danger" title={problem} />}

      <Step number={1} title={customer ? customer.fullName : 'Customer'} done={Boolean(customer)} onChange={() => setCustomer(null)}>
        {customer ? <p className="text-sm text-primary-600">{customer.phone} · {customer.email}</p> : <ChooseCustomer onChoose={setCustomer} />}
      </Step>

      {customer && (
        <Step number={2} title={departure ? departure.package.title : 'Trip and date'} done={Boolean(departure)} onChange={() => setDeparture(null)}>
          {departure ? (
            <p className="text-sm text-primary-600">{formatRange(departure.departureDate, departure.returnDate)} · {formatPrice(departure.pricePerPerson)} per person · {departure.placesLeft} places left</p>
          ) : (
            <ChooseDeparture onChoose={chooseDeparture} />
          )}
        </Step>
      )}

      {customer && departure && (
        <Step number={3} title="Travelers">
          <BookingForm
            key={`${customer.id}-${departure.id}`}
            departure={departure}
            initialCount={1}
            customerId={customer.id}
            holdNote="The places are held for 24 hours. Record the payment on the next page to confirm the booking."
            onBooked={(r) => {
              toast.success(`Booking ${r.booking.reference} held`, r.message);
              navigate(`/agent/bookings/${r.booking.reference}`);
            }}
          />
        </Step>
      )}
    </div>
  );
}
