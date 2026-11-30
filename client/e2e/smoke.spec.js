// Smoke suite (NFR-COM-01, KAN-77) and the 360 px rule (KAN-84):
// every page opens on every engine, and on a 360 px phone nothing scrolls sideways.
// When a module ships a page (search, package details, booking, My bookings), add it to PUBLIC_PAGES
// or STAFF_PAGES; the booking flow up to the payment redirect is added with M4/M5.
import { expect, test } from '@playwright/test';
import { E2E_ADMIN, E2E_AGENT, E2E_BRANCH, E2E_BRANCH_ADMIN, E2E_CUSTOMER, E2E_TRIP } from './accounts.js';

const PUBLIC_PAGES = [
  { path: '/', heading: null }, // the home page heading animates; checked separately below
  { path: '/login', heading: 'Welcome back' },
  { path: '/register', heading: /Create/i },
  { path: '/forgot-password', heading: 'Forgot your password?' },
  { path: '/reset-password', heading: 'Choose a new password' },
  { path: '/search', heading: 'Explore trips' },
  { path: '/credits', heading: /credits/i },
  { path: '/no-such-page', heading: 'This page went off the map' },
];

const STAFF_PAGES = [
  { path: '/admin', heading: /Good (morning|afternoon|evening)/ },
  { path: '/admin/branches', heading: 'Branches' },
  { path: '/admin/catalog', heading: 'Catalog' },
  { path: '/admin/staff', heading: 'Staff accounts' },
  { path: '/admin/maintenance', heading: 'Planned maintenance' },
  { path: '/agent/customers', heading: 'Customers' },
  { path: '/agent/bookings', heading: 'Bookings' },
  { path: '/agent/bookings/new', heading: 'New booking' },
  { path: '/agent/payments', heading: 'Refunds' },
];

// The page must not be wider than the window (staff tables scroll inside their own box instead).
async function expectNoSidewaysScroll(page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `page is ${scrollWidth}px wide in a ${innerWidth}px window`).toBeLessThanOrEqual(innerWidth);
}

async function logIn(page, account) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.locator('input[type="password"]').fill(account.password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

test.describe('public pages', () => {
  for (const { path, heading } of PUBLIC_PAGES) {
    test(`${path} opens without sideways scrolling`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      if (heading) await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expectNoSidewaysScroll(page);
      expect(errors, 'JavaScript errors on the page').toEqual([]);
    });
  }

  test('home page shows the brand and the way in', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('forgot password answers the same for any email (FR-ACC-05)', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill(`nobody-${Date.now()}@example.com`);
    await page.getByRole('button', { name: 'Send me a link' }).click();
    await expect(page.getByText('Check your inbox')).toBeVisible();
  });
});

test.describe('staff area', () => {
  test('super admin logs in, lands on the dashboard and every built page fits the screen', async ({ page }) => {
    test.slow(); // opens every staff page; on a busy CI machine Firefox needs more than 30 s
    await logIn(page, E2E_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    // Head office figures: company money and the branch table.
    await expect(page.getByRole('heading', { name: 'Head office overview' })).toBeVisible();
    await expect(page.getByText('Sales minus refunds')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Branches compared' })).toBeVisible();
    for (const { path, heading } of STAFF_PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
    // The staff table is there and holds the logged-in super admin.
    await page.goto('/admin/staff');
    await expect(page.getByRole('table', { name: 'Staff accounts' })).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(E2E_ADMIN.email) })).toBeVisible();
  });

  test('a branch administrator sees only their branch and cannot open Branches', async ({ page }) => {
    await logIn(page, E2E_BRANCH_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    // Their branch only: no company money, no branch table.
    await expect(page.getByRole('heading', { name: `${E2E_BRANCH.name} at a glance` })).toBeVisible();
    await expect(page.getByText('Sales minus refunds')).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Branches compared' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Branches' })).toHaveCount(0);
    await page.goto('/admin/staff');
    await expect(page.getByText(`The team at ${E2E_BRANCH.name}`)).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(E2E_AGENT.email) })).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(E2E_ADMIN.email) })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    await page.goto('/admin/branches');
    await expect(page.getByRole('heading', { level: 1, name: 'Branches' })).toHaveCount(0);
  });

  test('an agent cannot open administration pages (FR-ACC-04)', async ({ page }) => {
    await logIn(page, E2E_AGENT);
    await expect(page).toHaveURL(/\/agent$/);
    await page.goto('/admin/staff');
    await expect(page.getByRole('heading', { name: 'Staff accounts' })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });
});

test.describe('booking flow (FR-SRC-01, FR-SRC-03, FR-BKG-01)', () => {
  test('a visitor finds a trip, logs in to book it, enters a traveler and reaches the payment step', async ({ page }) => {
    await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
    await page.getByRole('link', { name: new RegExp(E2E_TRIP.title) }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: E2E_TRIP.title })).toBeVisible();
    await expectNoSidewaysScroll(page);

    await page.getByRole('link', { name: 'Book now' }).first().click();
    await expect(page.getByText('Please log in to book this trip.')).toBeVisible();
    await page.getByLabel('Email').fill(E2E_CUSTOMER.email);
    await page.locator('input[type="password"]').fill(E2E_CUSTOMER.password);
    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(page.getByRole('heading', { level: 1, name: `Book ${E2E_TRIP.title}` })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByLabel('Full name, as in the passport').fill('Smoke Traveler');
    await page.getByLabel('Date of birth').fill('1990-05-01');
    await page.getByLabel('Passport number').fill('SM1234567');
    await page.getByLabel('Passport expiry date').fill('2035-01-01');
    await page.getByRole('button', { name: 'Continue to payment' }).click();

    await expect(page).toHaveURL(/\/bookings\/[A-Z0-9]{6}$/);
    await expect(page.getByText('Places held for')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pay by card' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '**567' })).toBeVisible(); // the customer sees a masked passport
    await expectNoSidewaysScroll(page);
  });
});

test.describe('front desk (FR-BKG-07, FR-PAY-04, FR-BKG-05, FR-BKG-06)', () => {
  test('an agent books for a customer, records cash, and the customer sees it confirmed and can cancel it', async ({ page }) => {
    test.slow();
    await logIn(page, E2E_AGENT);
    await expect(page).toHaveURL(/\/agent$/);
    await page.goto('/agent/bookings/new');
    await page.getByLabel('Find the customer').fill(E2E_CUSTOMER.email);
    await page.getByRole('button', { name: new RegExp(E2E_CUSTOMER.name) }).click();
    await page.getByLabel('Destination').fill(E2E_TRIP.destination);
    await page.getByRole('button', { name: new RegExp(E2E_TRIP.title) }).first().click();
    await page.getByLabel('Full name, as in the passport').fill('Smoke Walk-in');
    await page.getByLabel('Date of birth').fill('1985-02-03');
    await page.getByLabel('Passport number').fill('WK7654321');
    await page.getByLabel('Passport expiry date').fill('2035-01-01');
    await page.getByRole('button', { name: 'Hold the places' }).click();

    await expect(page).toHaveURL(/\/agent\/bookings\/[A-Z0-9]{6}$/);
    const reference = page.url().slice(-6);
    await expect(page.getByRole('cell', { name: 'WK7654321' })).toBeVisible(); // staff see the full passport
    await expectNoSidewaysScroll(page);
    await page.getByLabel('Receipt number').fill('R-SMOKE-1');
    await page.getByRole('button', { name: /^Record .* and confirm$/ }).click();
    await expect(page.getByRole('cell', { name: 'R-SMOKE-1' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Record payment' })).toHaveCount(0); // confirmed: nothing left to pay

    // The customer finds it in My bookings, opens it and cancels: the refund is shown before confirming.
    await page.context().clearCookies();
    await logIn(page, E2E_CUSTOMER);
    await expect(page).toHaveURL(/\/my-bookings$/); // customers land on My bookings
    await expect(page.getByRole('heading', { level: 1, name: 'My bookings' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByRole('link', { name: new RegExp(`Booking ${reference}`) }).click();
    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByText(/^Refund: /)).toBeVisible();
    await page.getByLabel('Reason').fill('Smoke test cancellation');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByText('This booking is cancelled')).toBeVisible();
  });
});
