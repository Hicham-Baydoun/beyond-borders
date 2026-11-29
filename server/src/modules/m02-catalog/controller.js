// M2 Catalog: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const service = require('./service');

const id = (req) => req.params.id;

module.exports = {
  // ---------- Destinations ----------
  publicDestinations: handle(async (_req, res) => {
    res.json({ destinations: await service.listDestinations() });
  }),
  adminDestinations: handle(async (_req, res) => {
    res.json({ destinations: await service.listDestinations({ includeArchived: true }) });
  }),
  createDestination: handle(async (req, res) => {
    res.status(201).json({ destination: await service.createDestination(req.body, actor(req)) });
  }),
  updateDestination: handle(async (req, res) => {
    res.json({ destination: await service.updateDestination(id(req), req.body, actor(req)) });
  }),
  archiveDestination: handle(async (req, res) => {
    res.json({ destination: await service.setDestinationStatus(id(req), 'ARCHIVED', actor(req)) });
  }),
  restoreDestination: handle(async (req, res) => {
    res.json({ destination: await service.setDestinationStatus(id(req), 'ACTIVE', actor(req)) });
  }),
  addPhotos: handle(async (req, res) => {
    res.status(201).json({ destination: await service.addPhotos(id(req), req.files, actor(req)) });
  }),
  deletePhoto: handle(async (req, res) => {
    res.json({ destination: await service.deletePhoto(id(req), req.params.photoId, actor(req)) });
  }),
  photo: handle(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=86400');
    res.sendFile(await service.photoFile(id(req)));
  }),

  // ---------- Packages ----------
  adminPackages: handle(async (req, res) => {
    res.json({ packages: await service.listPackages(req.query) });
  }),
  adminPackage: handle(async (req, res) => {
    res.json({ package: await service.getPackageForAdmin(id(req)) });
  }),
  createPackage: handle(async (req, res) => {
    res.status(201).json({ package: await service.createPackage(req.body, actor(req)) });
  }),
  updatePackage: handle(async (req, res) => {
    res.json({ package: await service.updatePackage(id(req), req.body, actor(req)) });
  }),
  archivePackage: handle(async (req, res) => {
    res.json({ package: await service.setPackageStatus(id(req), 'ARCHIVED', actor(req)) });
  }),
  restorePackage: handle(async (req, res) => {
    res.json({ package: await service.setPackageStatus(id(req), 'ACTIVE', actor(req)) });
  }),

  // ---------- Departures and prices ----------
  createDeparture: handle(async (req, res) => {
    res.status(201).json({ departure: await service.createDeparture(id(req), req.body, actor(req)) });
  }),
  updateDeparture: handle(async (req, res) => {
    res.json({ departure: await service.updateDeparture(id(req), req.body, actor(req)) });
  }),
  createPromotion: handle(async (req, res) => {
    res.status(201).json({ promotion: await service.createPromotion(id(req), req.body, actor(req)) });
  }),
  updatePromotion: handle(async (req, res) => {
    res.json({ promotion: await service.updatePromotion(id(req), req.body, actor(req)) });
  }),
  deletePromotion: handle(async (req, res) => {
    await service.deletePromotion(id(req), actor(req));
    res.status(204).end();
  }),
};
