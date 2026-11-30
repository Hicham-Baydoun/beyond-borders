// Unit tests for time rules: the staging clock, agency (Beirut) dates, maintenance night windows (KAN-72),
// report periods (head office dashboard) and the job runner (KAN-69). No database.
const clock = require('../../src/lib/clock');
const { localTime, agencyToday } = require('../../src/lib/agencyTime');
const { insideNightWindow } = require('../../src/modules/m11-admin/service');
const { periodRange } = require('../../src/modules/m10-reports/service');
const scheduler = require('../../src/modules/m12-scheduler');

afterEach(() => clock.reset());

describe('staging clock', () => {
  test('setNow moves the time and it keeps running; reset goes back to real time', () => {
    clock.setNow('2027-06-01T09:00:00Z');
    const moved = clock.now().getTime();
    expect(Math.abs(moved - Date.UTC(2027, 5, 1, 9)) < 1000).toBe(true);
    clock.reset();
    expect(Math.abs(clock.now().getTime() - Date.now()) < 1000).toBe(true);
  });

  test('accepts 2000-01-01 and the last instant of 2099; refuses before, from 2100, and junk', () => {
    expect(() => clock.setNow('2000-01-01T00:00:00Z')).not.toThrow();
    expect(() => clock.setNow('2099-12-31T23:59:59Z')).not.toThrow();
    for (const bad of ['1999-12-31T23:59:59Z', '2100-01-01T00:00:00Z', 'next week', '', undefined]) {
      expect(() => clock.setNow(bad)).toThrow(expect.objectContaining({ status: 400 }));
    }
  });

  test('a refused value leaves the clock where it was', () => {
    clock.setNow('2027-06-01T09:00:00Z');
    expect(() => clock.setNow('garbage')).toThrow();
    expect(clock.now().toISOString().slice(0, 13)).toBe('2027-06-01T09');
  });

  test('clock control is impossible when the setting is off (production)', () => {
    jest.isolateModules(() => {
      const before = process.env.ALLOW_CLOCK_CONTROL;
      process.env.ALLOW_CLOCK_CONTROL = 'false';
      try {
        const prodClock = require('../../src/lib/clock');
        expect(() => prodClock.setNow('2027-06-01T09:00:00Z')).toThrow('Clock control is disabled');
      } finally {
        process.env.ALLOW_CLOCK_CONTROL = before;
      }
    });
  });
});

describe('agency time (Asia/Beirut)', () => {
  test('winter is UTC+2, summer is UTC+3', () => {
    expect(localTime(new Date('2027-01-15T22:30:00Z'))).toEqual({ date: '2027-01-16', minutes: 30 });
    expect(localTime(new Date('2027-07-15T21:30:00Z'))).toEqual({ date: '2027-07-16', minutes: 30 });
  });

  test('just before and after local midnight on New Year', () => {
    expect(localTime(new Date('2027-12-31T21:59:00Z')).date).toBe('2027-12-31');
    expect(localTime(new Date('2027-12-31T22:00:00Z')).date).toBe('2028-01-01');
  });

  test('agencyToday follows the staging clock, not UTC', () => {
    clock.setNow('2027-06-11T21:30:00Z'); // 00:30 on Jun. 12 in Beirut
    expect(agencyToday()).toBe('2027-06-12');
  });

  test('an explicit time zone can be given', () => {
    expect(localTime(new Date('2027-06-11T21:30:00Z'), 'UTC')).toEqual({ date: '2027-06-11', minutes: 21 * 60 + 30 });
  });
});

describe('maintenance night window, 00:00 to 06:00 agency time (NFR-AVA-01, KAN-72)', () => {
  // Beirut in March before the change is UTC+2: 00:00 local = 22:00 UTC the day before.
  const local = (d, hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(Date.UTC(...d.split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x))), h - 2, m));
  };

  test('00:00 to 06:00 exactly is inside', () => {
    expect(insideNightWindow(local('2027-03-10', '00:00'), local('2027-03-10', '06:00'))).toBe(true);
  });

  test('ending at 06:01, starting at 23:59 the evening before, or starting at 06:00 is outside', () => {
    expect(insideNightWindow(local('2027-03-10', '05:00'), local('2027-03-10', '06:01'))).toBe(false);
    expect(insideNightWindow(local('2027-03-10', '23:59'), local('2027-03-11', '01:00'))).toBe(false);
    expect(insideNightWindow(local('2027-03-10', '06:00'), local('2027-03-10', '06:30'))).toBe(false);
  });

  test('two nights in one window is outside', () => {
    expect(insideNightWindow(local('2027-03-10', '01:00'), local('2027-03-11', '01:00'))).toBe(false);
  });

  test('in summer time (UTC+3) the window moves with the clock', () => {
    const start = new Date('2027-07-09T22:00:00Z'); // 01:00 local on Jul. 10
    const end = new Date('2027-07-10T02:00:00Z'); // 05:00 local
    expect(insideNightWindow(start, end)).toBe(true);
    expect(insideNightWindow(start, new Date('2027-07-10T03:30:00Z'))).toBe(false); // 06:30 local
  });
});

describe('report periods (agency dates)', () => {
  test('this month and this year run up to today', () => {
    expect(periodRange('month', '2027-06-12')).toEqual({ from: '2027-06-01', to: '2027-06-12' });
    expect(periodRange('year', '2027-06-12')).toEqual({ from: '2027-01-01', to: '2027-06-12' });
  });

  test('last month: full month, across January, February in leap and normal years, 30- and 31-day months', () => {
    expect(periodRange('lastMonth', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange('lastMonth', '2028-03-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange('lastMonth', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(periodRange('lastMonth', '2027-05-15')).toEqual({ from: '2027-04-01', to: '2027-04-30' });
    expect(periodRange('lastMonth', '2027-08-01')).toEqual({ from: '2027-07-01', to: '2027-07-31' });
  });

  test('first day of the month and of the year', () => {
    expect(periodRange('month', '2027-06-01')).toEqual({ from: '2027-06-01', to: '2027-06-01' });
    expect(periodRange('year', '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-01' });
  });

  test('an unknown period falls back to this month', () => {
    expect(periodRange('decade', '2027-06-12')).toEqual({ from: '2027-06-01', to: '2027-06-12' });
  });
});

describe('job runner (KAN-69)', () => {
  test('a job returning nothing is done; a skip is reported as skipped', async () => {
    expect(await scheduler.runJob({ name: 'u-empty', run: async () => undefined })).toMatchObject({ name: 'u-empty', status: 'done' });
    expect(await scheduler.runJob({ name: 'u-skip', run: async () => ({ skipped: 'later' }) })).toMatchObject({ status: 'skipped', result: { skipped: 'later' } });
  });

  test('a failing job is reported, and the next run is allowed (the busy flag is cleared)', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const job = { name: 'u-fail', run: jest.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce({ ok: 1 }) };
    expect(await scheduler.runJob(job)).toMatchObject({ status: 'failed', error: 'db down' });
    expect(await scheduler.runJob(job)).toMatchObject({ status: 'done', result: { ok: 1 } });
    console.error.mockRestore();
  });

  test('a second start while the first is running is "busy"; different jobs run side by side', async () => {
    let release;
    const slow = { name: 'u-slow', run: () => new Promise((r) => (release = r)) };
    const first = scheduler.runJob(slow);
    expect(await scheduler.runJob(slow)).toEqual({ name: 'u-slow', status: 'busy', ms: 0 });
    expect(await scheduler.runJob({ name: 'u-other', run: async () => 1 })).toMatchObject({ status: 'done' });
    release({ ok: true });
    expect(await first).toMatchObject({ status: 'done' });
  });

  test('every job has a valid cron schedule and a unique name; unknown names give null', () => {
    const cron = require('node-cron');
    const names = scheduler.jobs.map((j) => j.name);
    expect(new Set(names).size).toBe(names.length);
    for (const j of scheduler.jobs) expect(cron.validate(j.schedule)).toBe(true);
    expect(scheduler.runJobByName('no-such-job')).toBeNull();
  });
});
