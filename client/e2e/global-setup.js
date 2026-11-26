// Creates the accounts the smoke suite logs in with, in the TEST database only (see playwright.config.js).
// Idempotent: safe to run before every test run.
import { createRequire } from 'node:module';
import { E2E_ADMIN, E2E_AGENT } from './accounts.js';

const require = createRequire(import.meta.url);

export default async function globalSetup() {
  const url = process.env.E2E_DATABASE_URL || 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';
  if (/neon\.tech/.test(url)) throw new Error('The smoke suite must not run against the shared Neon database.');

  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcryptjs');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const account of [E2E_ADMIN, E2E_AGENT]) {
      const passwordHash = await bcrypt.hash(account.password, 4);
      await prisma.staffUser.upsert({
        where: { email: account.email },
        update: { passwordHash, role: account.role, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null },
        create: { fullName: account.name, email: account.email, role: account.role, passwordHash },
      });
    }
  } finally {
    await prisma.$disconnect();
  }
}
