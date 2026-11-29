// Test-only staff accounts for the smoke suite, created by global-setup.js in the test database.
// E2E_ADMIN is a super admin (every branch); the branch administrator and the agent work in E2E_BRANCH.
export const E2E_BRANCH = { name: 'Smoke branch', city: 'Beirut' };
export const E2E_ADMIN = { name: 'Smoke Admin', email: 'smoke.admin@e2e.test', password: 'Smoke#2027', role: 'SUPER_ADMIN' };
export const E2E_BRANCH_ADMIN = { name: 'Smoke Branch Admin', email: 'smoke.branchadmin@e2e.test', password: 'Smoke#2027', role: 'ADMINISTRATOR' };
export const E2E_CUSTOMER = { name: 'Smoke Customer', email: 'smoke.customer@e2e.test', password: 'Smoke#2027' };
// A trip that always has a departure about two months ahead, for the booking flow.
export const E2E_TRIP = { destination: 'Smoke Island', country: 'Testland', title: 'Smoke Island Escape', price: 480 };
export const E2E_AGENT = { name: 'Smoke Agent', email: 'smoke.agent@e2e.test', password: 'Smoke#2027', role: 'AGENT' };
