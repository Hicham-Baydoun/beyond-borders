// M3 Search: turns HTTP requests into service calls.
const { isStaffRole } = require('@bb/shared');
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  search: handle(async (req, res) => {
    res.json({ results: await service.search(req.query) });
  }),

  packageDetails: handle(async (req, res) => {
    res.json({ package: await service.packageDetails(req.params.id, { seeStaffView: isStaffRole(req.user?.role) }) });
  }),
};
