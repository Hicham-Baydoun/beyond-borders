// M10 Reports: turns HTTP requests into service calls.
const service = require('./service');

const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

module.exports = {
  overview: handle(async (req, res) => {
    res.json(await service.overview(req.user, req.query));
  }),
};
