// Makes an existing, active staff account a super admin (head office, every branch).
// The first super admin cannot be created in the app, because only a super admin may create one.
// Run once after the branches migration is deployed:
//
//   npm run make-super-admin -w server -- fadi.aoun@bbtravel.test
//
// It uses DATABASE_URL from server/.env, so check which database that is before you run it.
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });
const { PrismaClient } = require('@prisma/client');

async function main() {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  if (!email) {
    console.error('Give the email of the staff account, for example:\n  npm run make-super-admin -w server -- name@bbtravel.test');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const staff = await prisma.staffUser.findUnique({ where: { email } });
    if (!staff) throw new Error(`No staff account uses ${email}. Check the spelling; customers cannot be promoted.`);
    if (staff.status !== 'ACTIVE') throw new Error(`${email} is not active. Only an active account can become super admin.`);
    if (staff.role === 'SUPER_ADMIN') return console.log(`${staff.fullName} is already a super admin.`);
    // Super admins have no branch. Open sessions pick up the new role on their next request (sessionGuard).
    await prisma.staffUser.update({ where: { id: staff.id }, data: { role: 'SUPER_ADMIN', branchId: null } });
    const host = new URL(process.env.DATABASE_URL).hostname;
    console.log(`${staff.fullName} (${email}) is now a super admin on ${host}. The new menu appears on the next page load.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
