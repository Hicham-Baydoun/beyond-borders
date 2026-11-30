// Internal event bus between modules (SRS Section 5.4, Table 9).
// Side effects such as emails and audit entries listen here instead of being called directly.
const { EventEmitter } = require('events');

const bus = new EventEmitter();
bus.setMaxListeners(50);

// Event names used across modules. Add new ones here so they stay in one place.
const Events = Object.freeze({
  CUSTOMER_REGISTERED: 'customer.registered',
  CUSTOMER_CONFIRMED: 'customer.confirmed',
  LOGIN_SUCCEEDED: 'auth.login.succeeded',
  LOGIN_FAILED: 'auth.login.failed',
  ACCOUNT_LOCKED: 'auth.account.locked',
  LOGGED_OUT: 'auth.logout',
  PASSWORD_RESET_REQUESTED: 'auth.password.reset_requested',
  PASSWORD_CHANGED: 'auth.password.changed',
  STAFF_CREATED: 'staff.created',
  STAFF_UPDATED: 'staff.updated',
  STAFF_DEACTIVATED: 'staff.deactivated',
  STAFF_INVITED: 'staff.invited',
  STAFF_PASSWORD_SET: 'staff.password_set',
  BRANCH_CREATED: 'branch.created',
  BRANCH_UPDATED: 'branch.updated',
  BRANCH_DEACTIVATED: 'branch.deactivated',
  BRANCH_REACTIVATED: 'branch.reactivated',
  MAINTENANCE_SCHEDULED: 'maintenance.scheduled',
  CATALOG_CHANGED: 'catalog.changed',
  BOOKING_CREATED: 'booking.created',
  BOOKING_STATUS_CHANGED: 'booking.status_changed',
  BOOKING_CONFIRMED: 'booking.confirmed',
  BOOKING_CANCELLED: 'booking.cancelled',
  BOOKING_EXPIRED: 'booking.expired',
  BOOKING_COMPLETED: 'booking.completed',
  BOOKING_TRAVELERS_CHANGED: 'booking.travelers_changed',
  CUSTOMER_CREATED: 'customer.created',
  CUSTOMER_CHANGED: 'customer.changed',
  REFUND_STARTED: 'refund.started',
  PAYMENT_RECEIVED: 'payment.received',
  PAYMENT_LATE: 'payment.late',
  REFUND_COMPLETED: 'refund.completed',
  REFUND_FAILED: 'refund.failed',
  DOCUMENT_ATTACHED: 'document.attached',
  DEPARTURE_CANCELLED: 'departure.cancelled',
});

// Listener errors must never break the request that emitted the event.
function on(event, handler) {
  bus.on(event, async (payload) => {
    try {
      await handler(payload);
    } catch (err) {
      console.error(`Listener for ${event} failed:`, err);
    }
  });
}

function emit(event, payload) {
  bus.emit(event, payload);
}

module.exports = { Events, on, emit };
