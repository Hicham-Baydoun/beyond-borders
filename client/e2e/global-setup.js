// Creates the accounts the smoke suite logs in with, in the TEST database only (see playwright.config.js).
// Idempotent: safe to run before every test run.
import { createRequire } from 'node:module';
import { E2E_ADMIN, E2E_AGENT, E2E_BRANCH, E2E_BRANCH_ADMIN, E2E_CUSTOMER, E2E_TRIP } from './accounts.js';

const require = createRequire(import.meta.url);

export default async function globalSetup() {
  const url = process.env.E2E_DATABASE_URL || 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';
  if (/neon\.tech/.test(url)) throw new Error('The smoke suite must not run against the shared Neon database.');

  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcryptjs');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const branch = await prisma.branch.upsert({ where: { name: E2E_BRANCH.name }, update: { active: true }, create: E2E_BRANCH });
    for (const account of [E2E_ADMIN, E2E_BRANCH_ADMIN, E2E_AGENT]) {
      const passwordHash = await bcrypt.hash(account.password, 4);
      const branchId = account.role === 'SUPER_ADMIN' ? null : branch.id;
      await prisma.staffUser.upsert({
        where: { email: account.email },
        update: { passwordHash, role: account.role, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null, branchId },
        create: { fullName: account.name, email: account.email, role: account.role, passwordHash, branchId },
      });
    }
    // The customer and a bookable trip. Old smoke bookings are removed so the trip never fills up.
    const customerHash = await bcrypt.hash(E2E_CUSTOMER.password, 4);
    const customer = await prisma.customer.upsert({
      where: { email: E2E_CUSTOMER.email },
      update: { passwordHash: customerHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null },
      create: { fullName: E2E_CUSTOMER.name, email: E2E_CUSTOMER.email, phone: '+961 70 000 000', phoneDigits: '96170000000', passwordHash: customerHash, status: 'ACTIVE' },
    });
    await prisma.payment.deleteMany({ where: { booking: { customerId: customer.id } } });
    await prisma.booking.deleteMany({ where: { customerId: customer.id } });
    const destination =
      (await prisma.destination.findFirst({ where: { name: E2E_TRIP.destination } })) ??
      (await prisma.destination.create({ data: { name: E2E_TRIP.destination, country: E2E_TRIP.country, description: 'Smoke test destination' } }));
    await prisma.destination.update({ where: { id: destination.id }, data: { status: 'ACTIVE' } });
    const pkg =
      (await prisma.package.findFirst({ where: { title: E2E_TRIP.title } })) ??
      (await prisma.package.create({
        data: { destinationId: destination.id, title: E2E_TRIP.title, description: 'Smoke test package', durationDays: 5, pricePerPerson: E2E_TRIP.price, includedServices: 'Flights, hotel' },
      }));
    await prisma.package.update({ where: { id: pkg.id }, data: { status: 'ACTIVE' } });
    const inDays = (n) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + n));
    const upcoming = await prisma.departure.findFirst({ where: { packageId: pkg.id, status: 'OPEN', departureDate: { gt: inDays(14) } } });
    if (!upcoming) await prisma.departure.create({ data: { packageId: pkg.id, departureDate: inDays(60), returnDate: inDays(65), totalPlaces: 40 } });
  } finally {
    await prisma.$disconnect();
  }
}
