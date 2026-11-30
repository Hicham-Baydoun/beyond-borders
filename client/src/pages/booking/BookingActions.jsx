// Pieces shared by the customer's booking page and the agent's booking page:
// the payments table, the cancel dialog (FR-BKG-06) and the traveler-change dialog (FR-BKG-05).
// The server checks every rule again; these only show what it will allow.
import { useEffect, useState } from 'react';
import { bookingCancelSchema, travelerChangeSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { fieldError, FormError } from '../../components/ui/FormField.jsx';
import { Alert, Badge, Button, Modal, Spinner, Table, Textarea, formatPrice } from '../../components/ui';
import { TravelerFields } from './Book.jsx';

const METHOD = { CARD: 'Card', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' };
export const methodLabel = (m) => METHOD[m] ?? m;

const dateTime = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// Payments and refunds of one booking, oldest first. Staff also see who recorded each one.
export function PaymentsTable({ payments, staff = false }) {
  const columns = [
    { key: 'type', header: 'What', render: (p) => (p.type === 'REFUND' ? 'Refund' : 'Payment') },
    { key: 'method', header: 'Method', render: (p) => methodLabel(p.method) },
    { key: 'paidOn', header: 'Date', render: (p) => dateTime(p.paidOn) },
    {
      key: 'ref',
      header: 'Transaction or receipt',
      render: (p) => <span className="font-mono text-xs">{p.transactionId ?? p.receiptNo ?? '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) =>
        p.type === 'REFUND' ? (
          <Badge tone={p.refundStatus === 'COMPLETED' ? 'success' : 'warning'} icon={p.refundStatus === 'COMPLETED' ? '✓' : '◷'}>
            {p.refundStatus === 'COMPLETED' ? 'Paid back' : 'Pending'}
          </Badge>
        ) : (
          <Badge tone="success" icon="✓">Received</Badge>
        ),
    },
    ...(staff ? [{ key: 'by', header: 'Recorded by', render: (p) => p.recordedBy ?? (p.method === 'CARD' ? 'Payment provider' : '—') }] : []),
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (p) => <span className="tabular-nums">{p.type === 'REFUND' ? '−' : ''}{formatPrice(p.amount)}</span>,
    },
  ];
  return <Table columns={columns} rows={payments} caption="Payments and refunds" empty="No payment yet." />;
}

// FR-BKG-06: the refund is shown before anything changes; only "Cancel booking" cancels.
export function CancelBookingDialog({ booking, onClose, onDone }) {
  const [quote, setQuote] = useState({ loading: true, error: null, value: null });
  const form = useApiForm(bookingCancelSchema, { reason: '' });

  useEffect(() => {
    api(`/bookings/${booking.reference}/refund-quote`)
      .then((r) => setQuote({ loading: false, error: null, value: r.quote }))
      .catch((err) => setQuote({ loading: false, error: err.message, value: null }));
  }, [booking.reference]);

  const onSubmit = form.submit(async ({ reason }) => {
    const r = await api(`/bookings/${booking.reference}/cancel`, { method: 'POST', body: { reason } });
    onDone(r);
  });

  const q = quote.value;
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={`Cancel booking ${booking.reference}?`} dismissible={!busy}>
      {quote.loading && <div className="flex justify-center py-6"><Spinner label="Working out the refund" /></div>}
      {quote.error && <Alert tone="danger" title={quote.error} />}
      {q && (
        <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
          {Number(q.refundAmount) > 0 ? (
            <Alert tone="info" title={`Refund: ${formatPrice(q.refundAmount)}`}>
              {q.percent}% of the {formatPrice(q.amountPaid)} paid, because departure is {q.daysBefore} days away. It is paid back the same way the booking was paid.
            </Alert>
          ) : (
            <Alert tone="warning" title="No refund">
              {Number(q.amountPaid) > 0
                ? `Departure is ${q.daysBefore} days away, so the cancellation policy gives no refund.`
                : 'Nothing has been paid on this booking, so there is nothing to refund.'}
            </Alert>
          )}
          <p>The places are released at once. This cannot be undone.</p>
          <FormError form={form} />
          <Textarea label="Reason" rows={2} required placeholder="For example: change of plans" error={fieldError(form, 'reason')} {...form.register('reason')} />
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={busy}>Keep the booking</Button>
            <Button type="submit" variant="danger" loading={busy}>Cancel booking</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// FR-BKG-05: same travelers, corrected details. Customers only ever see the last 3 passport characters, so they
// type the passport number again; staff start from the full number.
export function EditTravelersDialog({ booking, staff = false, onClose, onDone }) {
  const form = useApiForm(travelerChangeSchema, {
    travelers: booking.travelers.map((t) => ({
      id: t.id,
      fullName: t.fullName,
      dateOfBirth: t.dateOfBirth,
      passportNo: t.passportMasked ? '' : t.passportNo,
      passportExpiry: t.passportExpiry,
    })),
  });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/bookings/${booking.reference}/travelers`, { method: 'PATCH', body: values });
    onDone(r);
  });
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title="Change traveler details" dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>
          You can correct names, dates of birth and passports until 7 days before departure. The number of travelers stays the same{staff ? '' : '; to change it, cancel and book again'}.
        </p>
        <FormError form={form} />
        {booking.travelers.map((t, i) => (
          <TravelerFields key={t.id} form={form} index={i} passportHint={t.passportMasked ? `Type the full number again (it ends in ${t.passportNo.slice(-3)}).` : undefined} />
        ))}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy}>Save travelers</Button>
        </div>
      </form>
    </Modal>
  );
}
