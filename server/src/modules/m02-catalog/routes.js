// M2 Catalog routes. Mounted under /api/v1.
// Visitors read active destinations and photos; everything else is for administrators (and super admins).
// The public package page and search live in M3.
const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const {
  destinationSchema,
  destinationUpdateSchema,
  packageSchema,
  packageUpdateSchema,
  departureSchema,
  departureUpdateSchema,
  promotionSchema,
} = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { badRequest } = require('../../lib/errors');
const controller = require('./controller');

const router = express.Router();
const admin = requireRole(Roles.ADMINISTRATOR);
const body = (schema) => validate({ body: schema });

// Photos: up to 10 files of at most 5 MB, kept in memory until their type is checked (FR-CAT-01).
const MAX_MB = 5;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 10 } }).array('photos', 10);
const photosUpload = (req, res, next) =>
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(badRequest(`Each photo can be at most ${MAX_MB} MB. Make it smaller and try again.`));
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('Upload at most 10 photos at a time.'));
    next(err);
  });
const photoParams = validate({ params: z.object({ id: z.coerce.number().int().positive(), photoId: z.coerce.number().int().positive() }) });

// Destinations and photos (FR-CAT-01)
router.get('/destinations', publicRoute, controller.publicDestinations);
router.get('/photos/:id', publicRoute, validate.id, controller.photo);
router.get('/admin/destinations', admin, controller.adminDestinations);
router.post('/destinations', admin, body(destinationSchema), controller.createDestination);
router.patch('/destinations/:id', admin, validate.id, body(destinationUpdateSchema), controller.updateDestination);
router.post('/destinations/:id/archive', admin, validate.id, controller.archiveDestination);
router.post('/destinations/:id/restore', admin, validate.id, controller.restoreDestination);
router.post('/destinations/:id/photos', admin, validate.id, photosUpload, controller.addPhotos);
router.delete('/destinations/:id/photos/:photoId', admin, photoParams, controller.deletePhoto);

// Packages (FR-CAT-02)
const packageQuery = validate({ query: z.object({ status: z.enum(['ACTIVE', 'ARCHIVED']).optional() }) });
router.get('/admin/packages', admin, packageQuery, controller.adminPackages);
router.get('/admin/packages/:id', admin, validate.id, controller.adminPackage);
router.post('/packages', admin, body(packageSchema), controller.createPackage);
router.patch('/packages/:id', admin, validate.id, body(packageUpdateSchema), controller.updatePackage);
router.post('/packages/:id/archive', admin, validate.id, controller.archivePackage);
router.post('/packages/:id/restore', admin, validate.id, controller.restorePackage);

// Departures (FR-CAT-03)
router.post('/packages/:id/departures', admin, validate.id, body(departureSchema), controller.createDeparture);
router.patch('/departures/:id', admin, validate.id, body(departureUpdateSchema), controller.updateDeparture);

// Seasonal prices and promotions (FR-CAT-04). PATCH replaces the whole rule, so it uses the same schema.
router.post('/packages/:id/promotions', admin, validate.id, body(promotionSchema), controller.createPromotion);
router.patch('/promotions/:id', admin, validate.id, body(promotionSchema), controller.updatePromotion);
router.delete('/promotions/:id', admin, validate.id, controller.deletePromotion);

module.exports = router;
