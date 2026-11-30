// /agent/customers/:id: one customer's details (editable, FR-CUS-01) and every booking they have, newest first.
// "New booking" starts an agent booking with this customer already chosen (FR-BKG-07).
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Spinner, useToast } from '../../components/ui';
import { CustomerDialog } from './Customers.jsx';
import { StaffBookingsTable } from './Bookings.jsx';

export default function CustomerRecord() {
  const { id } = useParams();
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, customer: null, bookings: [] });
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    Promise.all([api(`/customers/${id}`), api(`/bookings?customerId=${id}`)])
      .then(([c, b]) => setState({ loading: false, error: null, customer: c.customer, bookings: b.bookings }))
      .catch((err) => setState({ loading: false, error: err.message, customer: null, bookings: [] }));
  }, [id]);
  useEffect(load, [load]);

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label="Loading the customer" /></div>;
  if (state.error) {
    return <Alert tone="danger" title="We could not show this customer" action={<Button size="sm" variant="secondary" to="/agent/customers">Back to customers</Button>}>{state.error}</Alert>;
  }

  const c = state.customer;
  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">Customer</p>
          <h1 className="mt-2 text-4xl">{c.fullName}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setEditing(true)}>Edit details</Button>
          {c.status !== 'DEACTIVATED' && <Button to={`/agent/bookings/new?customer=${c.id}`}>New booking</Button>}
        </div>
      </header>

      <dl className="grid gap-4 border border-primary-900/10 bg-surface p-6 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Email</dt>
          <dd className="mt-1 break-all">{c.email}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Phone</dt>
          <dd className="mt-1 tabular-nums">{c.phone}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Online account</dt>
          <dd className="mt-1">{c.hasPassword ? <Badge tone="success" icon="✓">Can log in</Badge> : <Badge tone="neutral" icon="–">No password yet</Badge>}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Added</dt>
          <dd className="mt-1">{new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}{c.createdBy ? ` by ${c.createdBy}` : ' online'}</dd>
        </div>
      </dl>

      <section className="space-y-3" aria-labelledby="history-title">
        <h2 id="history-title" className="text-2xl">Booking history</h2>
        <StaffBookingsTable bookings={state.bookings} showCustomer={false} empty="No bookings yet." />
      </section>

      {editing && (
        <CustomerDialog
          customer={c}
          onClose={() => setEditing(false)}
          onSaved={(r) => {
            setEditing(false);
            toast.success('Saved', r.message);
            load();
          }}
        />
      )}
    </div>
  );
}
