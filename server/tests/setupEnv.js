// Safe defaults so tests run without a real .env file.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';
process.env.SESSION_SECRET ||= 'test-secret-test-secret-test-secret-1234';
process.env.ENCRYPTION_KEY ||= '0'.repeat(64);
process.env.ALLOW_CLOCK_CONTROL = 'true';
// Fixed fake Stripe keys: payment tests sign webhooks with the secret and mock the calls that need the network.
process.env.STRIPE_SECRET_KEY = 'sk_test_jest_not_real';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_jest_not_real';
