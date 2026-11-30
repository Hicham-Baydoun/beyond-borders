// M7 Customers: business rules. Other modules call these functions, never the repository.
// FR-CUS-01 agents create and edit customer records, FR-CUS-02 search by name, email or phone.
// The customer table belongs to M1 (Accounts), so every read and write goes through accounts' service;
// M7 adds what the front desk needs on top (booking counts, the agent as the actor).
const accounts = require('../m01-accounts/service');
const bookings = require('../m04-booking/service');

async function withBookingCounts(customers) {
  const counts = await bookings.countByCustomer(customers.map((c) => c.id));
  return customers.map((c) => ({ ...c, bookings: counts.get(c.id) ?? 0 }));
}

const search = async (term) => withBookingCounts(await accounts.searchCustomers(term));

const create = (data, staff) => accounts.createCustomerByStaff(data, staff);

async function get(id) {
  const [customer] = await withBookingCounts([await accounts.getCustomer(id)]);
  return customer;
}

const update = (id, changes, staff) => accounts.updateCustomer(id, changes, staff);

module.exports = { search, create, get, update };
