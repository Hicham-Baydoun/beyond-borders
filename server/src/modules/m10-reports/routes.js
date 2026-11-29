// M10 Reports routes. Mounted under /api/v1.
// /reports/overview now (staff dashboard); sales, cancellations and profit reports come with KAN-62 to KAN-64 and KAN-99.
const express = require('express');
const { z } = require('zod');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();

const overviewQuery = z.object({
  period: z.enum(['month', 'lastMonth', 'year'], { errorMap: () => ({ message: 'Choose this month, last month or this year.' }) }).default('month'),
});

// Administrators and super admins; the service limits a branch administrator to their own branch.
router.get('/reports/overview', requireRole(Roles.ADMINISTRATOR), validate({ query: overviewQuery }), controller.overview);

module.exports = router;
