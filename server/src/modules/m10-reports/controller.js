// M10 Reports: turns HTTP requests into service calls.
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  overview: handle(async (req, res) => {
    res.json(await service.overview(req.user, req.query));
  }),
};
