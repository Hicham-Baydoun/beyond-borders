// /search: visitors search trips by destination, dates, budget and group size (FR-SRC-01).
// The URL holds the filters, so a search can be shared, bookmarked and reached from the home page's form.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { Alert, Badge, Button, EmptyState, Input, Select, Spinner, formatPrice } from '../../components/ui';

const FILTERS = ['destination', 'from', 'to', 'maxPrice', 'travelers'];
const travelerOptions = Array.from({ length: 9 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ${i ? 'travelers' : 'traveler'}` }));

// The home page sends one "date"; here it is the earliest departure date.
function filtersFrom(params) {
  const f = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? '']));
  if (!f.from && params.get('date')) f.from = params.get('date');
  if (!f.travelers) f.travelers = '1';
  return f;
}

function ResultCard({ r, travelers }) {
  return (
    <Link
      to={`/packages/${r.packageId}?departure=${r.departureId}&travelers=${travelers}`}
      className="group flex flex-col overflow-hidden border border-primary-900/10 bg-surface transition-colors hover:border-accent-600/50"
    >
      <div className="aspect-[16/9] bg-primary-100">
        {r.photoUrl ? (
          <img src={r.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-4xl text-primary-300" aria-hidden="true">✈</div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-5">
        <p className="eyebrow text-accent-700">{r.destination}, {r.country}</p>
        <h2 className="font-display text-2xl text-primary-900">{r.title}</h2>
        <p className="text-sm text-primary-600">
          {formatRange(r.departureDate, r.returnDate)} · {r.durationDays} days
        </p>
        <div className="mt-auto flex items-end justify-between gap-3 pt-3">
          <p>
            {r.oldPrice && <span className="mr-2 text-sm text-primary-500 line-through">{formatPrice(r.oldPrice)}</span>}
            <span className="font-sans text-2xl font-semibold tabular-nums text-primary-900">{formatPrice(r.pricePerPerson)}</span>
            <span className="ml-1 text-xs text-primary-500">per person</span>
          </p>
          <Badge tone={r.placesLeft <= 5 ? 'warning' : 'neutral'}>
            {r.placesLeft} {r.placesLeft === 1 ? 'place' : 'places'} left
          </Badge>
        </div>
      </div>
    </Link>
  );
}

export default function Search() {
  const [params, setParams] = useSearchParams();
  const applied = filtersFrom(params);
  const [form, setForm] = useState(applied);
  const [state, setState] = useState({ loading: true, error: null, results: [] });
  const query = new URLSearchParams(Object.entries(applied).filter(([, v]) => v)).toString();

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(`/search?${query}`)
      .then((r) => live && setState({ loading: false, error: null, results: r.results }))
      .catch((err) => live && setState({ loading: false, error: err.message, results: [] }));
    return () => {
      live = false;
    };
  }, [query]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    setParams(Object.fromEntries(Object.entries(form).filter(([, v]) => v)));
  };

  return (
    <div className="space-y-10">
      <header>
        <p className="eyebrow text-accent-700">Departures board</p>
        <h1 className="mt-2 text-4xl sm:text-5xl">Explore trips</h1>
        <p className="mt-3 max-w-xl text-primary-600">Every date that still has room for your group, with today&apos;s price per person.</p>
      </header>

      <form onSubmit={submit} role="search" aria-label="Search trips" className="grid gap-4 border border-primary-900/10 bg-surface p-5 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
        <Input className="lg:col-span-2" label="Where to?" placeholder="City or country" value={form.destination} onChange={set('destination')} />
        <Input label="Leaving from" type="date" value={form.from} onChange={set('from')} />
        <Input label="Leaving by" type="date" value={form.to} onChange={set('to')} />
        <Input label="Budget per person (USD)" type="number" min="1" inputMode="numeric" value={form.maxPrice} onChange={set('maxPrice')} />
        <Select label="Travelers" options={travelerOptions} value={form.travelers} onChange={set('travelers')} />
        <div className="sm:col-span-2 lg:col-span-6 lg:flex lg:justify-end">
          <Button type="submit" className="w-full lg:w-auto">Search</Button>
        </div>
      </form>

      {state.loading ? (
        <div className="flex justify-center py-12"><Spinner label="Looking for trips" /></div>
      ) : state.error ? (
        <Alert tone="danger" title="We could not search right now">{state.error}</Alert>
      ) : state.results.length === 0 ? (
        <EmptyState title="No trips match">Try changing the dates or the budget.</EmptyState>
      ) : (
        <section aria-label="Results">
          <p className="mb-4 text-sm text-primary-600">
            {state.results.length} {state.results.length === 1 ? 'departure' : 'departures'}
          </p>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {state.results.map((r) => <ResultCard key={r.departureId} r={r} travelers={applied.travelers} />)}
          </div>
        </section>
      )}
    </div>
  );
}
