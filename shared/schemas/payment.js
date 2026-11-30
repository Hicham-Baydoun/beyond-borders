// Payment schemas (M5), used by the server routes and the agent's payment forms.
// The amount must equal what is due (FR-PAY-02, no deposits): the server compares it with the booking.
const { z } = require('zod');
const { isoDateSchema, moneySchema } = require('./catalog');

const OFFICE_METHODS = ['CASH', 'BANK_TRANSFER'];
const RECEIPT_REQUIRED = { CASH: 'Receipt number is required.', BANK_TRANSFER: 'Transfer number is required.' };

const receiptNo = z.string().trim().max(60, 'Keep the number under 60 characters.').optional();

// FR-PAY-04: an agent records a cash or bank-transfer payment.
const officePayment = z
  .object({
    reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits.'),
    amount: moneySchema('Enter the amount received.'),
    method: z.enum(OFFICE_METHODS, { errorMap: () => ({ message: 'Choose Cash or Bank transfer.' }) }),
    paidOn: isoDateSchema('Enter the date the money was received.'),
    receiptNo,
  })
  .superRefine((v, ctx) => {
    if (!v.receiptNo) ctx.addIssue({ code: 'custom', path: ['receiptNo'], message: RECEIPT_REQUIRED[v.method] ?? RECEIPT_REQUIRED.CASH });
  });

// FR-PAY-06: an agent confirms a cash or transfer refund was paid. The amount is the one the policy calculated;
// the form shows it read-only and the server refuses any other value.
const refundComplete = z.object({
  paidOn: isoDateSchema('Enter the date the refund was paid.'),
  receiptNo: z.string({ required_error: 'Receipt number is required.' }).trim().min(1, 'Receipt number is required.').max(60),
  amount: moneySchema('Enter the refund amount.').optional(),
});

module.exports = {
  officePaymentSchema: officePayment,
  refundCompleteSchema: refundComplete,
  OFFICE_METHODS,
};
