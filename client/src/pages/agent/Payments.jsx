// /agent/payments: the refunds the agency still has to pay back (FR-PAY-06). Cash and bank-transfer refunds are
// marked paid here by the agent who hands over the money; card refunds complete on their own when the payment
// provider confirms them. Office payments are recorded on each booking's page (FR-PAY-04).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { refundCompleteSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import { Alert, Badge, Button, Input, Modal, Table, formatPrice, useToast } from '../../components/ui';
import { methodLabel } from '../booking/BookingActions.jsx';

export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// The amount is the one the cancellation policy calculated; it is shown, not typed.
export function RefundCompleteDialog({ refund, reference, onClose, onDone }) {
  const form = useApiForm(refundCompleteSchema, { paidOn: localToday(), receiptNo: '' });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/payments/refunds/${refund.id}/complete`, { method: 'POST', body: { ...values, amount: refund.amount } });
    onDone(r);
  });
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={`Pay back ${formatPrice(refund.amount)}${reference ? ` for ${reference}` : ''}`} dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>Record this once the {refund.method === 'CASH' ? 'cash has been handed to the customer' : 'bank transfer has been sent'}. The booking becomes Refunded.</p>
        <FormError form={form} />
        <Input label="Amount" value={formatPrice(refund.amount)} readOnly hint="Set by the cancellation policy; it cannot be changed." />
        <FormInput form={form} name="paidOn" label="Date paid" type="date" max={localToday()} required />
        <FormInput form={form} name="receiptNo" label={refund.method === 'CASH' ? 'Receipt number' : 'Transfer number'} autoComplete="off" required />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy}>Record refund paid</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Payments() {
  const toast = useToast();
  const [tab, setTab] = useState('PENDING');
  const [state, setState] = useState({ loading: true, error: null, refunds: [] });
  const [paying, setPaying] = useState(null);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    api(`/payments/refunds?status=${tab}`)
      .then((r) => setState({ loading: false, error: null, refunds: r.refunds }))
      .catch((err) => setState({ loading: false, error: err.message, refunds: [] }));
  }, [tab]);
  useEffect(load, [load]);

  const columns = [
    { key: 'ref', header: 'Booking', render: (r) => (r.booking ? <Link className="font-mono font-semibold underline-offset-2 hover:underline" to={`/agent/bookings/${r.booking.reference}`}>{r.booking.reference}</Link> : '—') },
    { key: 'customer', header: 'Customer', render: (r) => r.booking?.customerName ?? '—' },
    { key: 'trip', header: 'Trip', render: (r) => <span className="block max-w-[14rem] truncate">{r.booking?.tripTitle ?? '—'}</span> },
    { key: 'method', header: 'Method', render: (r) => methodLabel(r.method) },
    { key: 'reason', header: 'Reason', render: (r) => <span className="block max-w-[14rem] truncate">{r.reason ?? '—'}</span> },
    { key: 'date', header: tab === 'PENDING' ? 'Cancelled on' : 'Paid on', render: (r) => formatDay(new Date(r.paidOn).toISOString().slice(0, 10)) },
    { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className="tabular-nums">{formatPrice(r.amount)}</span> },
    {
      key: 'action',
      header: <span className="sr-only">Action</span>,
      align: 'right',
      render: (r) =>
        r.refundStatus === 'COMPLETED' ? (
          <Badge tone="success" icon="✓">Paid back</Badge>
        ) : r.method === 'CARD' ? (
          <Badge tone="warning" icon="◷">With the payment provider</Badge>
        ) : (
          <Button size="sm" onClick={() => setPaying(r)}>Record paid</Button>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">Front desk</p>
        <h1 className="mt-2 text-4xl">Refunds</h1>
        <p className="mt-2 max-w-2xl text-primary-600">Office payments are recorded on each booking&apos;s page. Here are the refunds to pay back after cancellations.</p>
      </header>

      <div role="group" aria-label="Show refunds" className="flex gap-2">
        <Button size="sm" variant={tab === 'PENDING' ? 'primary' : 'secondary'} aria-pressed={tab === 'PENDING'} onClick={() => setTab('PENDING')}>To pay back</Button>
        <Button size="sm" variant={tab === 'COMPLETED' ? 'primary' : 'secondary'} aria-pressed={tab === 'COMPLETED'} onClick={() => setTab('COMPLETED')}>Paid back</Button>
      </div>

      {state.error ? (
        <Alert tone="danger" title="We could not load the refunds">{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.refunds} caption="Refunds" empty={state.loading ? 'Loading…' : tab === 'PENDING' ? 'Nothing to pay back.' : 'No refunds yet.'} />
      )}

      {paying && (
        <RefundCompleteDialog
          refund={paying}
          reference={paying.booking?.reference}
          onClose={() => setPaying(null)}
          onDone={(r) => {
            setPaying(null);
            toast.success('Refund recorded', r.message);
            load();
          }}
        />
      )}
    </div>
  );
}
