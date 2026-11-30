// Test data for catalog, search, booking and payment tests. Every row carries the test file's tag, so each
// file cleans up only its own data and files can share the bbtms_test database.
const request = require('supertest');
const bcrypt = require('bcryptjs');
const prisma = require('../src/lib/prisma');
const { protectPassport } = require('../src/lib/passport');

const PW = 'Travel#2027';
const day = (s) => new Date(`${s}T00:00:00Z`);

function fixtures(tag) {
  const domain = `@${tag}.test`;
  const label = `(${tag})`;
  let n = 0;
  const unique = (s) => `${s}${(n += 1)}${Math.random().toString(36).slice(2, 6)}`;

  // A destination, package and departures. Dates as 'YYYY-MM-DD'.
  async function trip({ price = 650, places = 20, departures = [['2027-06-12', '2027-06-16']], name = 'Istanbul', country = 'Turkey' } = {}) {
    const destination = await prisma.destination.create({ data: { name: `${name} ${label}`, country, description: 'Test' } });
    const pkg = await prisma.package.create({
      data: {
        destinationId: destination.id,
        title: `${name} City Break ${label}`,
        description: 'Test package',
        durationDays: 5,
        pricePerPerson: price,
        includedServices: 'Flights, hotel',
      },
    });
    const deps = [];
    for (const [dep, ret, total = places] of departures) {
      deps.push(await prisma.departure.create({ data: { packageId: pkg.id, departureDate: day(dep), returnDate: day(ret), totalPlaces: total } }));
    }
    return { destination, pkg, departures: deps, departure: deps[0] };
  }

  const customer = async (over = {}) =>
    prisma.customer.create({
      data: {
        fullName: 'Rana Test',
        email: `${unique('rana')}${domain}`,
        phone: '+961 70 123 456',
        phoneDigits: '96170123456',
        passwordHash: await bcrypt.hash(PW, 4),
        status: 'ACTIVE',
        ...over,
      },
    });

  const staff = async (role, over = {}) =>
    prisma.staffUser.create({
      data: { fullName: `Test ${role}`, email: `${unique(role.toLowerCase())}${domain}`, role, passwordHash: await bcrypt.hash(PW, 4), ...over },
    });

  async function loggedIn(app, account) {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').send({ email: account.email, password: PW }).expect(200);
    return agent;
  }

  // A booking written straight to the database (for places-left and payment tests).
  let refN = 0;
  async function booking({ departure, customerId, status = 'PENDING', travelers = 1, holdUntil = new Date(Date.now() + 15 * 60_000), total = 650, channel = 'ONLINE', createdByStaffId = null }) {
    refN += 1;
    const reference = `${tag.slice(0, 2).toUpperCase()}${String(refN).padStart(2, '0')}${Math.random().toString(36).slice(2, 4).toUpperCase()}`.slice(0, 6);
    return prisma.booking.create({
      data: {
        reference,
        customerId,
        departureId: departure.id,
        channel,
        createdByStaffId,
        status,
        pricePerPerson: total / travelers,
        totalPrice: total,
        holdUntil,
        travelers: {
          create: Array.from({ length: travelers }, (_, i) => ({
            fullName: `Traveler ${i + 1}`,
            dateOfBirth: day('1990-01-01'),
            ...protectPassport(`LR10${i}8123`),
            passportExpiry: day('2030-01-01'),
          })),
        },
      },
    });
  }

  async function cleanup() {
    const where = { customer: { email: { endsWith: domain } } };
    await prisma.authToken.deleteMany({ where: { OR: [{ customer: { email: { endsWith: domain } } }, { staff: { email: { endsWith: domain } } }] } });
    await prisma.payment.deleteMany({ where: { booking: where } });
    await prisma.booking.deleteMany({ where });
    const pkgs = { package: { title: { endsWith: label } } };
    await prisma.payment.deleteMany({ where: { booking: { departure: pkgs } } });
    await prisma.booking.deleteMany({ where: { departure: pkgs } });
    await prisma.departure.deleteMany({ where: pkgs });
    await prisma.promotion.deleteMany({ where: pkgs });
    await prisma.package.deleteMany({ where: { title: { endsWith: label } } });
    await prisma.photo.deleteMany({ where: { destination: { name: { endsWith: label } } } });
    await prisma.destination.deleteMany({ where: { name: { endsWith: label } } });
    await prisma.payment.deleteMany({ where: { booking: { createdByStaff: { email: { endsWith: domain } } } } });
    await prisma.booking.deleteMany({ where: { createdByStaff: { email: { endsWith: domain } } } });
    await prisma.customer.deleteMany({ where: { email: { endsWith: domain } } });
    await prisma.staffUser.deleteMany({ where: { email: { endsWith: domain } } });
  }

  return { trip, customer, staff, loggedIn, booking, cleanup, label, domain, PW };
}

module.exports = { fixtures };
