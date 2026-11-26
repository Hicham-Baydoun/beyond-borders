// M11 Administration and Audit routes. Mounted under /api/v1.
// Resources: /admin (audit log and cancellation policy come with FR-ADM-01, -02 and -04), /maintenance
const express = require('express');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const schemas = require('./schemas');
const controller = require('./controller');

const router = express.Router();
const admin = requireRole(Roles.ADMINISTRATOR);
const idParam = validate({ params: schemas.idParam });

// NFR-AVA-01 planned maintenance. The upcoming list is public: the site banner shows it to everyone.
router.get('/maintenance/upcoming', publicRoute, controller.upcomingMaintenance);
router.get('/admin/maintenance', admin, controller.listMaintenance);
router.post('/admin/maintenance', admin, validate({ body: schemas.maintenanceCreate }), controller.scheduleMaintenance);
router.post('/admin/maintenance/:id/cancel', admin, idParam, controller.cancelMaintenance);
router.patch(
  '/admin/maintenance/:id/actual',
  admin,
  idParam,
  validate({ body: schemas.maintenanceActual }),
  controller.recordActualMaintenance,
);

module.exports = router;
