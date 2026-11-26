// M11 Administration and Audit: turns HTTP requests into service calls.
const service = require('./service');

// Express 4 does not forward rejected promises, so every handler goes through this.
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

// Who did it, for the audit events.
const actor = (req) => ({ kind: 'STAFF', id: req.session.user.id, name: req.session.user.name });

module.exports = {
  // ---------- Maintenance notices (NFR-AVA-01) ----------
  upcomingMaintenance: handle(async (_req, res) => {
    res.json({ notices: await service.upcomingMaintenance() });
  }),

  listMaintenance: handle(async (_req, res) => {
    res.json({ notices: await service.listMaintenance() });
  }),

  scheduleMaintenance: handle(async (req, res) => {
    const notice = await service.scheduleMaintenance(req.body, actor(req));
    res.status(201).json({ notice, message: 'Maintenance announced. Every page shows the notice from now on.' });
  }),

  cancelMaintenance: handle(async (req, res) => {
    res.json({ notice: await service.cancelMaintenance(req.params.id) });
  }),

  recordActualMaintenance: handle(async (req, res) => {
    res.json(await service.recordActualMaintenance(req.params.id, req.body));
  }),
};
