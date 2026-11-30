// KAN-69: jobs run on demand (staging route), never overlap, and say which ticket brings a missing service.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const scheduler = require('..');

const app = createApp();
afterAll(() => prisma.$disconnect());

describe('M12 scheduler', () => {
  test('every planned job exists', () => {
    expect(scheduler.jobs.map((j) => j.name)).toEqual(['expire-holds', 'retry-emails', 'complete-bookings', 'send-reminders']);
  });

  test('a job whose service is not built yet is skipped and names its ticket', async () => {
    const res = await request(app).post('/api/v1/test/jobs/retry-emails/run').expect(200);
    expect(res.body).toMatchObject({ name: 'retry-emails', status: 'skipped' });
    expect(res.body.result.skipped).toMatch(/KAN-56/);
  });

  test('built jobs run and report what they changed (KAN-42, KAN-43)', async () => {
    const expire = await request(app).post('/api/v1/test/jobs/expire-holds/run').expect(200);
    expect(expire.body).toMatchObject({ status: 'done', result: { expired: expect.any(Number) } });
    const complete = await request(app).post('/api/v1/test/jobs/complete-bookings/run').expect(200);
    expect(complete.body).toMatchObject({ status: 'done', result: { completed: expect.any(Number), departed: expect.any(Number) } });
  });

  test('an unknown job is 404 and lists the real ones', async () => {
    const res = await request(app).post('/api/v1/test/jobs/make-coffee/run').expect(404);
    expect(res.body.error).toMatch(/expire-holds/);
  });

  test('a job never runs twice at the same time; a failure is reported, not thrown', async () => {
    let release;
    const slow = { name: 'slow', run: () => new Promise((r) => (release = r)) };
    const first = scheduler.runJob(slow);
    expect((await scheduler.runJob(slow)).status).toBe('busy');
    release({ rows: 3 });
    expect(await first).toMatchObject({ status: 'done', result: { rows: 3 } });

    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await scheduler.runJob({ name: 'broken', run: async () => { throw new Error('boom'); } });
    expect(failed).toMatchObject({ status: 'failed', error: 'boom' });
    spy.mockRestore();
  });
});
