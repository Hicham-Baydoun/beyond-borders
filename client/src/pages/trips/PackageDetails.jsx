// /packages/:id: everything about a trip before booking it (FR-SRC-03).
// "Book now" goes to /book/:departureId; the booking page sends visitors to log in first.
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange, nightsBetween } from '../../lib/format.js';
import { Alert, Badge, Button, Spinner, Table, formatPrice } from '../../components/ui';

function Gallery({ photos, title }) {
  const [current, setCurrent] = useState(0);
  if (!photos.length) {
    return <div className="flex aspect-[16/9] items-center justify-center bg-primary-100 text-6xl text-primary-300" aria-hidden="true">✈</div>;
  }
  return (
    <div className="space-y-3">
      <img src={photos[current].url} alt={`${title}, photo ${current + 1} of ${photos.length}`} className="aspect-[16/9] w-full object-cover" />
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setCurrent(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === current}
              className={`h-16 w-24 shrink-0 overflow-hidden ring-2 ring-offset-2 ${i === current ? 'ring-accent-600' : 'ring-transparent'}`}
            >
              <img src={p.url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const PriceTag = ({ price, size = 'text-2xl' }) => (
  <span>
    {price.oldPrice && <span className="mr-2 text-sm text-primary-500 line-through">{formatPrice(price.oldPrice)}</span>}
    <span className={`font-sans font-semibold tabular-nums text-primary-900 ${size}`}>{formatPrice(price.pricePerPerson)}</span>
  </span>
);

export default function PackageDetails() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const travelers = params.get('travelers') ?? '1';
  const highlight = Number(params.get('departure'));
  const [state, setState] = useState({ loading: true, error: null, pkg: null });

  useEffect(() => {
    api(`/packages/${id}`)
      .then((r) => setState({ loading: false, error: null, pkg: r.package }))
      .catch((err) => setState({ loading: false, error: err.message, pkg: null }));
  }, [id]);

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label="Loading the trip" /></div>;
  if (state.error) {
    return (
      <Alert tone="danger" title="This trip is not available" action={<Button size="sm" variant="secondary" to="/search">Search trips</Button>}>
        {state.error}
      </Alert>
    );
  }

  const p = state.pkg;
  const services = p.includedServices.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const columns = [
    {
      key: 'dates',
      header: 'Dates',
      render: (d) => (
        <span className="block">
          <span className="block font-medium text-primary-900">{formatRange(d.departureDate, d.returnDate)}</span>
          <span className="block text-xs text-primary-500">{nightsBetween(d.departureDate, d.returnDate)} nights</span>
        </span>
      ),
    },
    { key: 'price', header: 'Per person', align: 'right', render: (d) => <PriceTag price={d} size="text-lg" /> },
    {
      key: 'placesLeft',
      header: 'Places left',
      align: 'right',
      render: (d) => (d.placesLeft === 0 ? <Badge tone="neutral">Full</Badge> : <Badge tone={d.placesLeft <= 5 ? 'warning' : 'neutral'}>{d.placesLeft}</Badge>),
    },
    {
      key: 'book',
      header: <span className="sr-only">Book</span>,
      align: 'right',
      render: (d) =>
        d.placesLeft > 0 ? (
          <Button size="sm" variant={d.id === highlight ? 'accent' : 'primary'} to={`/book/${d.id}?travelers=${travelers}`}>
            Book now
          </Button>
        ) : null,
    },
  ];

  return (
    <article className="space-y-10">
      <header>
        <p className="eyebrow text-accent-700">{p.destination.name}, {p.destination.country}</p>
        <h1 className="mt-2 text-4xl sm:text-5xl">{p.title}</h1>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-primary-600">
          <span>{p.durationDays} days</span>
          <span aria-hidden="true">·</span>
          <span>From <PriceTag price={p.fromPrice} size="text-lg" /> per person</span>
          <span aria-hidden="true">·</span>
          <span>{p.reviewCount ? `${p.averageRating} ★ from ${p.reviewCount} reviews` : 'No reviews yet'}</span>
        </p>
      </header>

      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <Gallery photos={p.photos} title={p.title} />
        <div className="space-y-6">
          <section>
            <h2 className="text-2xl">About this trip</h2>
            <p className="mt-2 whitespace-pre-line text-primary-700">{p.description}</p>
          </section>
          <section>
            <h2 className="text-2xl">Included</h2>
            <ul className="mt-2 space-y-1 text-primary-700">
              {services.map((s) => (
                <li key={s} className="flex gap-2"><span aria-hidden="true" className="text-accent-700">✓</span>{s}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <section aria-labelledby="dates-title">
        <h2 id="dates-title" className="text-3xl">Dates and prices</h2>
        <div className="mt-4">
          <Table columns={columns} rows={p.departures} caption="Upcoming departures" empty="No upcoming departures for this trip right now. Check back soon." />
        </div>
      </section>
    </article>
  );
}
