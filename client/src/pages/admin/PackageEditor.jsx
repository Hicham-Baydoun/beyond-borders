// /admin/catalog/packages/:id: one package's details, departures (FR-CAT-03) and prices (FR-CAT-04, BR-01).
// A price change never touches bookings already made: they keep the price frozen when they were created.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PROMOTION_TYPES, departureSchema, departureUpdateSchema, packageUpdateSchema, promotionSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay, formatRange } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, ConfirmDialog, Modal, Select, Spinner, Table, formatPrice, useToast } from '../../components/ui';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { DialogButtons, FormTextarea, StatusBadge } from './Catalog.jsx';

const TYPE_LABEL = { SEASONAL_PRICE: 'Seasonal price', DISCOUNT: 'Discount' };

function DetailsForm({ pkg, onSaved }) {
  const form = useApiForm(packageUpdateSchema, {
    title: pkg.title,
    description: pkg.description,
    durationDays: String(pkg.durationDays),
    pricePerPerson: pkg.pricePerPerson,
    includedServices: pkg.includedServices,
  });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/packages/${pkg.id}`, { method: 'PATCH', body: values });
    onSaved(r.package);
  });
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError form={form} />
      <FormInput form={form} name="title" label="Title" required />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormInput form={form} name="durationDays" label="Duration (days)" type="number" min="1" required />
        <FormInput form={form} name="pricePerPerson" label="Normal price per person (USD)" inputMode="decimal" hint="Bookings already made keep their price." required />
      </div>
      <FormTextarea form={form} name="description" label="Description" required />
      <FormTextarea form={form} name="includedServices" label="Included services" rows={3} required />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>Save details</Button>
      </div>
    </form>
  );
}

function DepartureDialog({ pkgId, departure, onClose, onSaved }) {
  const editing = Boolean(departure);
  const form = useApiForm(editing ? departureUpdateSchema : departureSchema, {
    departureDate: departure?.departureDate ?? '',
    returnDate: departure?.returnDate ?? '',
    totalPlaces: departure ? String(departure.totalPlaces) : '',
  });
  const onSubmit = form.submit(async (values) => {
    const r = editing
      ? await api(`/departures/${departure.id}`, { method: 'PATCH', body: values })
      : await api(`/packages/${pkgId}/departures`, { method: 'POST', body: values });
    onSaved(r.departure);
  });
  return (
    <Modal open onClose={onClose} title={editing ? 'Edit departure' : 'Add a departure'} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <FormError form={form} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormInput form={form} name="departureDate" label="Departure date" type="date" required />
          <FormInput form={form} name="returnDate" label="Return date" type="date" required />
        </div>
        <FormInput
          form={form}
          name="totalPlaces"
          label="Total places"
          type="number"
          min="1"
          hint={editing ? `${departure.totalPlaces - departure.placesLeft} already held or booked.` : undefined}
          required
        />
        <DialogButtons form={form} onCancel={onClose} label={editing ? 'Save changes' : 'Add departure'} />
      </form>
    </Modal>
  );
}

function PromotionDialog({ pkgId, onClose, onSaved }) {
  const form = useApiForm(promotionSchema, { name: '', type: 'DISCOUNT', value: '', startDate: '', endDate: '' });
  const type = form.watch('type');
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/packages/${pkgId}/promotions`, { method: 'POST', body: values });
    onSaved(r.promotion);
  });
  return (
    <Modal open onClose={onClose} title="Add a price rule" dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p className="text-sm text-primary-600">
          A <strong>seasonal price</strong> replaces the normal price for departures inside its dates. A <strong>discount</strong> takes a percentage off for bookings made inside its dates; only the largest active discount applies.
        </p>
        <FormError form={form} />
        <FormInput form={form} name="name" label="Name" placeholder="Summer season, Early Bird" required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Type" required options={PROMOTION_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))} error={fieldError(form, 'type')} {...form.register('type')} />
          <FormInput form={form} name="value" label={type === 'DISCOUNT' ? 'Discount (%)' : 'Price per person (USD)'} inputMode="decimal" required />
          <FormInput form={form} name="startDate" label={type === 'DISCOUNT' ? 'Bookings from' : 'Departures from'} type="date" required />
          <FormInput form={form} name="endDate" label={type === 'DISCOUNT' ? 'Bookings until' : 'Departures until'} type="date" required />
        </div>
        <DialogButtons form={form} onCancel={onClose} label="Add rule" />
      </form>
    </Modal>
  );
}

export default function PackageEditor() {
  const { id } = useParams();
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, pkg: null });
  const [dialog, setDialog] = useState(null); // { kind: 'departure' | 'promotion', item }
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(() => {
    api(`/admin/packages/${id}`)
      .then((r) => setState({ loading: false, error: null, pkg: r.package }))
      .catch((err) => setState({ loading: false, error: err.message, pkg: null }));
  }, [id]);
  useEffect(load, [load]);

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label="Loading the package" /></div>;
  if (state.error) return <Alert tone="danger" title="We could not load this package">{state.error}</Alert>;
  const pkg = state.pkg;

  const deletePromotion = async () => {
    try {
      await api(`/promotions/${deleting.id}`, { method: 'DELETE' });
      toast.success('Price rule deleted', 'Bookings already made keep their price.');
      setDeleting(null);
      load();
    } catch (err) {
      toast.error('Not deleted', err.message);
    }
  };

  const departureColumns = [
    { key: 'dates', header: 'Dates', render: (d) => <span className="font-medium text-primary-900">{formatRange(d.departureDate, d.returnDate)}</span> },
    { key: 'totalPlaces', header: 'Places', align: 'right', render: (d) => d.totalPlaces },
    { key: 'placesLeft', header: 'Left', align: 'right', render: (d) => (d.placesLeft === 0 ? <Badge tone="neutral">Full</Badge> : d.placesLeft) },
    { key: 'status', header: 'Status', render: (d) => <Badge tone={d.status === 'OPEN' ? 'success' : 'neutral'}>{d.status === 'OPEN' ? 'Open' : d.status.toLowerCase()}</Badge> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (d) => (d.status === 'OPEN' ? <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'departure', item: d })}>Edit</Button> : null),
    },
  ];

  const promotionColumns = [
    { key: 'name', header: 'Rule', render: (p) => <span className="font-medium text-primary-900">{p.name}</span> },
    { key: 'type', header: 'Type', render: (p) => TYPE_LABEL[p.type] },
    { key: 'value', header: 'Value', align: 'right', render: (p) => (p.type === 'DISCOUNT' ? `${Number(p.value)}% off` : formatPrice(p.value)) },
    { key: 'dates', header: 'Dates', render: (p) => `${formatDay(p.startDate)} to ${formatDay(p.endDate)}` },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => <Button size="sm" variant="danger" onClick={() => setDeleting(p)}>Delete</Button>,
    },
  ];

  const archived = pkg.status !== 'ACTIVE';
  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <Link to="/admin/catalog" className="text-sm font-semibold text-primary-700 hover:text-primary-900">← Catalog</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-4xl">{pkg.title}</h1>
          <StatusBadge status={pkg.status} />
        </div>
        <p className="text-primary-600">
          {pkg.destination.name}, {pkg.destination.country} ·{' '}
          <Link to={`/packages/${pkg.id}`} className="font-semibold underline-offset-4 hover:underline">See the public page</Link>
        </p>
        {archived && <Alert tone="info" title="This package is archived">Restore it on the Catalog page to add departures or prices.</Alert>}
      </header>

      <section aria-labelledby="departures-title" className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <h2 id="departures-title" className="text-2xl">Departures</h2>
          <Button size="sm" onClick={() => setDialog({ kind: 'departure', item: null })} disabled={archived}>Add departure</Button>
        </div>
        <Table columns={departureColumns} rows={pkg.departures} caption="Departures" empty="No departures yet. Add the first date." />
      </section>

      <section aria-labelledby="prices-title" className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <h2 id="prices-title" className="text-2xl">Seasonal prices and discounts</h2>
          <Button size="sm" onClick={() => setDialog({ kind: 'promotion' })} disabled={archived}>Add price rule</Button>
        </div>
        <Table columns={promotionColumns} rows={pkg.promotions} caption="Price rules" empty={`No price rules. Every departure costs ${formatPrice(pkg.pricePerPerson)} per person.`} />
      </section>

      <section aria-labelledby="details-title" className="space-y-4">
        <h2 id="details-title" className="text-2xl">Details</h2>
        <div className="border border-primary-900/10 bg-surface p-6">
          <DetailsForm
            key={pkg.pricePerPerson + pkg.title}
            pkg={pkg}
            onSaved={() => {
              toast.success('Details saved');
              load();
            }}
          />
        </div>
      </section>

      {dialog?.kind === 'departure' && (
        <DepartureDialog
          pkgId={pkg.id}
          departure={dialog.item}
          onClose={() => setDialog(null)}
          onSaved={() => {
            toast.success(dialog.item ? 'Departure saved' : 'Departure added');
            setDialog(null);
            load();
          }}
        />
      )}
      {dialog?.kind === 'promotion' && (
        <PromotionDialog
          pkgId={pkg.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            toast.success('Price rule added');
            setDialog(null);
            load();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        onCancel={() => setDeleting(null)}
        onConfirm={deletePromotion}
        danger
        title={`Delete ${deleting?.name ?? ''}?`}
        confirmLabel="Delete"
      >
        New bookings will no longer get this price. Bookings already made keep the price they were given.
      </ConfirmDialog>
    </div>
  );
}
