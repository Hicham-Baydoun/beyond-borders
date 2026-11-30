// /agent/bookings/:ref: one booking for staff. Full passport numbers (NFR-SEC-03), the customer, every payment and
// refund, and the front-desk actions: record a cash or transfer payment (FR-PAY-04, full amount only, FR-PAY-02),
// change travelers (FR-BKG-05), cancel with the refund shown first (FR-BKG-06), and pay back office refunds (FR-PAY-06).
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { officePaymentSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay, formatRange } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { fieldError, FormError, FormInput } from '../../components/ui/FormField.jsx';
import { Alert, BookingStatusBadge, Button, Input, Select, Spinner, Table, formatPrice, useToast } from '../../components/ui';
import { useBooking } from '../booking/BookingSummary.jsx';
import { CancelBookingDialog, EditTravelersDialog, PaymentsTable } from '../booking/BookingActions.jsx';
import { RefundCompleteDialog, localToday } from './Payments.jsx';

const travelerColumns = [
  { key: 'fullName', header: 'Traveler', render: (t) => <span className="font-medium text-primary-900">{t.fullName}</span> },
  { key: 'dateOfBirth', header: 'Date of birth', render: (t) => formatDay(t.dateOfBirth) },
  { key: 'passportNo', header: 'Passport', render: (t) => <span className="font-mono">{t.passportNo}</span> },
  { key: 'passportExpiry', header: 'Passport expiry', render: (t) => formatDay(t.passportExpiry) },
];

const when = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// FR-PAY-04. The amount is the booking total, read-only: deposits are not accepted (FR-PAY-02).
function RecordPayment({ booking, onDone }) {
  const form = useApiForm(officePaymentSchema, { reference: booking.reference, amount: booking.totalPrice, method: 'CASH', paidOn: localToday(), receiptNo: '' });
  const method = form.watch('method');
  const onSubmit = form.submit(async (values) => onDone(await api('/payments/office', { method: 'POST', body: values })));
  return (
    <section className="space-y-4 border border-accent-600/30 bg-accent-50/40 p-6" aria-labelledby="record-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="record-title" className="text-2xl">Record payment</h2>
        <p className="text-sm text-primary-600">Held until {when(booking.holdUntil)}. Unpaid by then, the places are released.</p>
      </div>
      <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-start">
        <div className="sm:col-span-2 lg:col-span-4"><FormError form={form} /></div>
        <Input label="Amount" value={formatPrice(booking.totalPrice)} readOnly hint="The full total. Deposits are not accepted." />
        <Select
          label="Method"
          required
          options={[{ value: 'CASH', label: 'Cash' }, { value: 'BANK_TRANSFER', label: 'Bank transfer' }]}
          error={fieldError(form, 'method')}
          {...form.register('method')}
        />
        <FormInput form={form} name="paidOn" label="Date received" type="date" max={localToday()} required />
        <FormInput form={form} name="receiptNo" label={method === 'BANK_TRANSFER' ? 'Transfer number' : 'Receipt number'} autoComplete="off" required />
        <div className="sm:col-span-2 lg:col-span-4">
          <Button type="submit" loading={form.formState.isSubmitting}>Record {formatPrice(booking.totalPrice)} and confirm</Button>
        </div>
      </form>
    </section>
  );
}

export default function StaffBooking() {
  const { ref } = useParams();
  const toast = useToast();
  const { loading, error, booking, reload } = useBooking(ref);
  const [dialog, setDialog] = useState(null); // 'cancel' | 'travelers' | { refund }

  if (loading) return <div className="flex justify-center py-16"><Spinner label="Loading the booking" /></div>;
  if (error) return <Alert tone="danger" title="We could not show this booking" action={<Button size="sm" variant="secondary" to="/agent/bookings">Back to bookings</Button>}>{error}</Alert>;

  const b = booking;
  const d = b.departure;
  const officeRefunds = b.payments.filter((p) => p.type === 'REFUND' && p.refundStatus === 'PENDING' && p.method !== 'CARD');
  const done = (title) => (r) => {
    setDialog(null);
    toast.success(title, r.message);
    reload();
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow text-accent-700">Booking {b.reference}</p>
          <h1 className="mt-2 text-4xl">{d.package.title}</h1>
          <p className="mt-2 text-primary-600">
            {d.package.destination.name}, {d.package.destination.country} · {formatRange(d.departureDate, d.returnDate)} · {b.channel === 'AGENT' ? `Booked by ${b.createdBy}` : 'Booked online'}
          </p>
        </div>
        <BookingStatusBadge status={b.status} />
      </header>

      <dl className="grid gap-4 border border-primary-900/10 bg-surface p-6 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Customer</dt>
          <dd className="mt-1"><Link className="font-medium underline-offset-2 hover:underline" to={`/agent/customers/${b.customer.id}`}>{b.customer.fullName}</Link></dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Contact</dt>
          <dd className="mt-1 break-all text-sm">{b.customer.phone}<br />{b.customer.email}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Total</dt>
          <dd className="mt-1 font-sans text-xl font-semibold tabular-nums">{formatPrice(b.totalPrice)}</dd>
          <dd className="text-xs text-primary-500">{b.travelers.length} × {formatPrice(b.pricePerPerson)}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">Paid</dt>
          <dd className="mt-1 font-sans text-xl font-semibold tabular-nums">{formatPrice(b.amountPaid)}</dd>
        </div>
      </dl>

      {b.status === 'CANCELLED' && <Alert tone="warning" title={`Cancelled${b.cancelReason ? `: ${b.cancelReason}` : ''}`}>Any refund is listed under Payments.</Alert>}
      {b.status === 'PENDING' && !b.holdActive && <Alert tone="warning" title="The hold has ended">The places were released. Create a new booking if the customer still wants to travel.</Alert>}

      {b.status === 'PENDING' && b.holdActive && <RecordPayment booking={b} onDone={done('Payment recorded')} />}

      {(b.canEditTravelers || b.canCancel) && (
        <div className="flex flex-wrap gap-3">
          {b.canEditTravelers && <Button variant="secondary" onClick={() => setDialog('travelers')}>Change traveler details</Button>}
          {b.canCancel && <Button variant="ghost" onClick={() => setDialog('cancel')}>Cancel booking</Button>}
        </div>
      )}

      <Table columns={travelerColumns} rows={b.travelers} caption="Travelers" />

      <section className="space-y-3" aria-labelledby="payments-title">
        <h2 id="payments-title" className="text-2xl">Payments</h2>
        {officeRefunds.map((p) => (
          <Alert key={p.id} tone="info" title={`${formatPrice(p.amount)} to pay back in ${p.method === 'CASH' ? 'cash' : 'a bank transfer'}`} action={<Button size="sm" onClick={() => setDialog({ refund: p })}>Record refund paid</Button>}>
            {p.reason}
          </Alert>
        ))}
        <PaymentsTable payments={b.payments} staff />
      </section>

      {dialog === 'cancel' && <CancelBookingDialog booking={b} onClose={() => setDialog(null)} onDone={done('Booking cancelled')} />}
      {dialog === 'travelers' && <EditTravelersDialog booking={b} staff onClose={() => setDialog(null)} onDone={done('Travelers saved')} />}
      {dialog?.refund && <RefundCompleteDialog refund={dialog.refund} reference={b.reference} onClose={() => setDialog(null)} onDone={done('Refund recorded')} />}
    </div>
  );
}
