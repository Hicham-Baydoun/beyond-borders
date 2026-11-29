// M12 runs the timed jobs of SRS Section 5.4. Each job is a thin call to the owning module's service;
// the scheduler holds no business rules.
//
// - A job does not start while its previous run is still going (in-memory flag; a Postgres advisory lock
//   would be needed with more than one server).
// - Every run logs its start, end, result and errors.
// - Testers run any job on demand: POST /api/v1/test/jobs/:name/run (staging only, see app.js).
//
// A job whose service function is not built yet logs which ticket brings it, instead of failing.
const cron = require('node-cron');
const env = require('../../config/env');

// call(): the service function, looked up when the job runs (modules load in any order).
const fromService = (modulePath, fn, ticket) => async () => {
  const service = require(modulePath);
  if (typeof service[fn] !== 'function') return { skipped: `${fn}() arrives with ${ticket}` };
  return service[fn]();
};

const jobs = [
  { name: 'expire-holds', schedule: '* * * * *', run: fromService('../m04-booking/service', 'expireHolds', 'FR-BKG-08 (KAN-42)') },
  { name: 'retry-emails', schedule: '*/10 * * * *', run: fromService('../m08-notification/service', 'sendDue', 'FR-NOT-01 (KAN-56)') },
  {
    name: 'complete-bookings',
    schedule: '5 0 * * *',
    runAtStartup: true,
    run: fromService('../m04-booking/service', 'completeFinishedTrips', 'FR-BKG-09 (KAN-43)'),
  },
  { name: 'send-reminders', schedule: '0 8 * * *', run: fromService('../m08-notification/service', 'sendDepartureReminders', 'FR-NOT-04 (KAN-59)') },
];

const running = new Set();

// Returns { name, status: 'done' | 'skipped' | 'busy' | 'failed', result?, error?, ms }.
async function runJob(job) {
  if (running.has(job.name)) return { name: job.name, status: 'busy', ms: 0 };
  running.add(job.name);
  const started = Date.now();
  if (env.NODE_ENV !== 'test') console.log(`[job] ${job.name} started`);
  try {
    const result = await job.run();
    const status = result?.skipped ? 'skipped' : 'done';
    const outcome = { name: job.name, status, result, ms: Date.now() - started };
    if (env.NODE_ENV !== 'test') console.log(`[job] ${job.name} ${status} in ${outcome.ms} ms`, result ?? '');
    return outcome;
  } catch (err) {
    console.error(`[job] ${job.name} failed:`, err);
    return { name: job.name, status: 'failed', error: err.message, ms: Date.now() - started };
  } finally {
    running.delete(job.name);
  }
}

// For the staging route and tests. Returns null for an unknown job name.
const runJobByName = (name) => {
  const job = jobs.find((j) => j.name === name);
  return job ? runJob(job) : null;
};

module.exports = {
  name: 'M12 Scheduler',
  jobs,
  runJob,
  runJobByName,
  register() {
    if (env.NODE_ENV === 'test') return;
    for (const job of jobs) {
      cron.schedule(job.schedule, () => runJob(job));
      if (job.runAtStartup) runJob(job);
    }
  },
};
