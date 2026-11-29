// Makes a staff account a super admin (head office, every branch). Creates the account if it does not exist.
// The first super admin cannot be made in the app, because only a super admin may create one.
// Run once after the branches migration is deployed:
//
//   npm run make-super-admin -w server -- you@example.com "Your Full Name"
//
// A new account has no password: open the login page, click "Forgot password?" and use the emailed link.
// It uses DATABASE_URL from server/.env, so check which database that is before you run it.
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });
const { PrismaClient } = require('@prisma/client');

async function main() {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  const fullName = (process.argv[3] ?? '').trim();
  if (!email) {
    console.error('Give the email (and the full name for a new account), for example:\n  npm run make-super-admin -w server -- you@example.com "Your Full Name"');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  const host = new URL(process.env.DATABASE_URL).hostname;
  try {
    const staff = await prisma.staffUser.findUnique({ where: { email } });
    if (!staff) {
      if (await prisma.customer.findUnique({ where: { email } })) {
        throw new Error(`${email} belongs to a customer account. Use another email for your staff account.`);
      }
      if (fullName.length < 2) throw new Error(`No staff account uses ${email}. Add your full name in quotes to create it.`);
      await prisma.staffUser.create({ data: { fullName, email, role: 'SUPER_ADMIN', status: 'ACTIVE' } });
      console.log(`Created super admin ${fullName} (${email}) on ${host}.`);
      console.log('Set your password: login page > "Forgot password?" > use the link in the email.');
      return;
    }
    if (staff.status !== 'ACTIVE') throw new Error(`${email} is not active. Only an active account can become super admin.`);
    if (staff.role === 'SUPER_ADMIN') return console.log(`${staff.fullName} is already a super admin.`);
    // Super admins have no branch. Open sessions pick up the new role on their next request (sessionGuard).
    await prisma.staffUser.update({ where: { id: staff.id }, data: { role: 'SUPER_ADMIN', branchId: null } });
    console.log(`${staff.fullName} (${email}) is now a super admin on ${host}. The new menu appears on the next page load.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
