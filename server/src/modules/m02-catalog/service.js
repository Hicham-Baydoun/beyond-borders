// M2 Catalog: business rules. Other modules call these functions, never the repository.
// FR-CAT-01 destinations and photos, FR-CAT-02 packages, FR-CAT-03 departures, FR-CAT-04 prices (BR-01).
const { agencyToday } = require('../../lib/agencyTime');
const storage = require('../../adapters/storage');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const { computePrice, day } = require('./pricing');
const repo = require('./repository');

// M4 owns bookings; it also needs priceFor() from here, so it is loaded on first use (no require cycle).
const bookings = () => require('../m04-booking/service');

const MSG = {
  destinationNotFound: 'We could not find this destination. Refresh the list and try again.',
  packageNotFound: 'We could not find this package. Refresh the list and try again.',
  departureNotFound: 'We could not find this departure. Refresh the page and try again.',
  promotionNotFound: 'We could not find this price or promotion. Refresh the page and try again.',
  photoNotFound: 'We could not find this photo. Refresh the page and try again.',
  inactiveDestination: 'Choose an active destination. Restore the destination first if it is archived.',
  archivedPackage: 'This package is archived. Restore it before adding departures or prices.',
  future: 'The departure date must be in the future.',
  overlap: 'This seasonal price overlaps another one for the same package. Change the dates so they do not overlap.',
  photoType: 'Upload JPG or PNG photos only.',
  noPhoto: 'Choose at least one photo to upload.',
};

const fieldError = (field, message) => badRequest('Some fields are not valid. Please correct them and try again.', { [field]: [message] });
const changed = (actor, entity, entityId, action, extra = {}) => emit(Events.CATALOG_CHANGED, { actor, entity, entityId, action, ...extra });

// ---------- Output shapes ----------

const photoDto = (p) => ({ id: p.id, url: `/api/v1/photos/${p.id}` });
const destinationDto = (d) => ({
  id: d.id,
  name: d.name,
  country: d.country,
  description: d.description,
  status: d.status,
  photos: (d.photos ?? []).map(photoDto),
  ...(d._count && { packageCount: d._count.packages }),
});
const packageDto = (p) => ({
  id: p.id,
  title: p.title,
  description: p.description,
  durationDays: p.durationDays,
  pricePerPerson: p.pricePerPerson.toFixed(2),
  currency: p.currency,
  includedServices: p.includedServices,
  status: p.status,
  destination: { id: p.destination.id, name: p.destination.name, country: p.destination.country, status: p.destination.status },
  photos: (p.destination.photos ?? []).map(photoDto),
  ...(p._count && { departureCount: p._count.departures }),
});
const departureDto = (d, placesLeft) => ({
  id: d.id,
  departureDate: day(d.departureDate),
  returnDate: day(d.returnDate),
  totalPlaces: d.totalPlaces,
  status: d.status,
  ...(placesLeft !== undefined && { placesLeft }),
});
const promotionDto = (p) => ({
  id: p.id,
  name: p.name,
  type: p.type,
  value: p.value.toFixed(2),
  startDate: day(p.startDate),
  endDate: day(p.endDate),
});

// ---------- Destinations (FR-CAT-01) ----------

async function listDestinations({ includeArchived = false } = {}) {
  return (await repo.listDestinations(includeArchived ? {} : { status: 'ACTIVE' })).map(destinationDto);
}

async function findDestinationOrFail(id) {
  const d = await repo.findDestination(id);
  if (!d) throw notFound(MSG.destinationNotFound);
  return d;
}

async function createDestination(data, actor) {
  const d = await repo.createDestination(data);
  changed(actor, 'destination', d.id, 'created');
  return destinationDto(d);
}

async function updateDestination(id, data, actor) {
  await findDestinationOrFail(id);
  const d = await repo.updateDestination(id, data);
  changed(actor, 'destination', id, 'updated', { fields: Object.keys(data) });
  return destinationDto(d);
}

// Never deleted: packages and bookings still refer to it. Archived destinations leave search (M3).
async function setDestinationStatus(id, status, actor) {
  await findDestinationOrFail(id);
  const d = await repo.updateDestination(id, { status });
  changed(actor, 'destination', id, status === 'ARCHIVED' ? 'archived' : 'restored');
  return destinationDto(d);
}

// JPG and PNG only, recognized from the file's first bytes, not its name.
function imageExtension(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length > 8 && png.every((b, i) => buffer[i] === b)) return '.png';
  return null;
}

// files: from multer (memory storage, 5 MB each at most). All files are checked before any is saved.
async function addPhotos(destinationId, files, actor) {
  await findDestinationOrFail(destinationId);
  // Multer always gives an array; anything else (a tampered request) is treated as "no photo".
  if (!Array.isArray(files) || files.length === 0) throw badRequest(MSG.noPhoto);
  const typed = files.map((f) => ({ f, ext: imageExtension(f.buffer) }));
  const wrong = typed.find((t) => !t.ext);
  if (wrong) throw badRequest(`${wrong.f.originalname}: ${MSG.photoType}`);
  for (const { f, ext } of typed) {
    const rel = await storage.save('photos', f.buffer, ext);
    await repo.addPhoto(destinationId, rel);
  }
  changed(actor, 'destination', destinationId, 'photos_added', { count: files.length });
  return destinationDto(await repo.findDestination(destinationId));
}

async function deletePhoto(destinationId, photoId, actor) {
  const photo = await repo.findPhoto(photoId);
  if (!photo || photo.destinationId !== destinationId) throw notFound(MSG.photoNotFound);
  await repo.deletePhoto(photoId);
  await storage.remove(photo.filePath).catch(() => {}); // the row is gone; a leftover file is harmless
  changed(actor, 'destination', destinationId, 'photo_deleted', { photoId });
  return destinationDto(await repo.findDestination(destinationId));
}

// For GET /photos/:id. Returns the absolute file path, or throws 404.
async function photoFile(id) {
  const photo = await repo.findPhoto(id);
  if (!photo) throw notFound(MSG.photoNotFound);
  return storage.resolve(photo.filePath);
}

// ---------- Packages (FR-CAT-02) ----------

async function listPackages({ status } = {}) {
  return (await repo.listPackages(status ? { status } : {})).map(packageDto);
}

async function findPackageOrFail(id) {
  const p = await repo.findPackage(id);
  if (!p) throw notFound(MSG.packageNotFound);
  return p;
}

async function assertActiveDestination(destinationId) {
  const d = await repo.findDestination(destinationId);
  if (!d || d.status !== 'ACTIVE') throw fieldError('destinationId', MSG.inactiveDestination);
}

// The admin's full view: departures with places left, and every price rule.
async function getPackageForAdmin(id) {
  const p = await findPackageOrFail(id);
  const left = await bookings().placesLeft(p.departures.map((d) => d.id));
  return {
    ...packageDto(p),
    departures: p.departures.map((d) => departureDto(d, left.get(d.id))),
    promotions: p.promotions.map(promotionDto),
  };
}

async function createPackage(data, actor) {
  await assertActiveDestination(data.destinationId);
  const p = await repo.createPackage(data);
  changed(actor, 'package', p.id, 'created', { pricePerPerson: data.pricePerPerson });
  return packageDto(p);
}

// A price change never touches existing bookings: they keep the price frozen at creation (BR-01).
async function updatePackage(id, data, actor) {
  const before = await findPackageOrFail(id);
  if (data.destinationId !== undefined && data.destinationId !== before.destinationId) await assertActiveDestination(data.destinationId);
  const p = await repo.updatePackage(id, data);
  const priceChange = data.pricePerPerson !== undefined && !before.pricePerPerson.equals(data.pricePerPerson);
  changed(actor, 'package', id, 'updated', {
    fields: Object.keys(data),
    ...(priceChange && { price: { from: before.pricePerPerson.toFixed(2), to: p.pricePerPerson.toFixed(2) } }),
  });
  return packageDto(p);
}

async function setPackageStatus(id, status, actor) {
  await findPackageOrFail(id);
  const p = await repo.updatePackage(id, { status });
  changed(actor, 'package', id, status === 'ARCHIVED' ? 'archived' : 'restored');
  return packageDto(p);
}

// ---------- Departures (FR-CAT-03) ----------

async function createDeparture(packageId, data, actor) {
  const p = await findPackageOrFail(packageId);
  if (p.status !== 'ACTIVE') throw conflict(MSG.archivedPackage);
  if (data.departureDate <= agencyToday()) throw fieldError('departureDate', MSG.future);
  const d = await repo.createDeparture(packageId, data);
  changed(actor, 'departure', d.id, 'created', { packageId });
  return departureDto(d, d.totalPlaces);
}

async function updateDeparture(id, data, actor) {
  const before = await repo.findDeparture(id);
  if (!before) throw notFound(MSG.departureNotFound);
  const departureDate = data.departureDate ?? day(before.departureDate);
  const returnDate = data.returnDate ?? day(before.returnDate);
  if (returnDate <= departureDate) throw fieldError('returnDate', 'The return date must be after the departure date.');
  if (data.departureDate && data.departureDate <= agencyToday()) throw fieldError('departureDate', MSG.future);
  // Places can't go below what is already held or confirmed (same count as FR-SRC-04).
  const left = (await bookings().placesLeft([id])).get(id);
  const taken = before.totalPlaces - left;
  if (data.totalPlaces !== undefined && data.totalPlaces < taken) {
    throw conflict(`${taken} places are already held or booked on this departure, so it needs at least ${taken} places.`, { taken });
  }
  const d = await repo.updateDeparture(id, data);
  changed(actor, 'departure', id, 'updated', { fields: Object.keys(data) });
  return departureDto(d, d.totalPlaces - taken);
}

// ---------- Prices and promotions (FR-CAT-04, BR-01) ----------

async function assertNoOverlap(packageId, p, exceptId) {
  if (p.type !== 'SEASONAL_PRICE') return;
  if (await repo.overlappingSeasonal(packageId, p.startDate, p.endDate, exceptId)) throw fieldError('startDate', MSG.overlap);
}

async function createPromotion(packageId, data, actor) {
  const p = await findPackageOrFail(packageId);
  if (p.status !== 'ACTIVE') throw conflict(MSG.archivedPackage);
  await assertNoOverlap(packageId, data);
  const promo = await repo.createPromotion(packageId, data);
  changed(actor, 'promotion', promo.id, 'created', { packageId, type: data.type, value: data.value });
  return promotionDto(promo);
}

async function updatePromotion(id, data, actor) {
  const before = await repo.findPromotion(id);
  if (!before) throw notFound(MSG.promotionNotFound);
  await assertNoOverlap(before.packageId, data, id);
  const promo = await repo.updatePromotion(id, data);
  changed(actor, 'promotion', id, 'updated', { packageId: before.packageId });
  return promotionDto(promo);
}

async function deletePromotion(id, actor) {
  const before = await repo.findPromotion(id);
  if (!before) throw notFound(MSG.promotionNotFound);
  await repo.deletePromotion(id);
  changed(actor, 'promotion', id, 'deleted', { packageId: before.packageId });
}

// Prices of many departures for one booking date, in one query: Map(departureId -> computePrice result).
// bookingDate defaults to today at the agency.
async function pricesFor(departureIds, bookingDate = agencyToday()) {
  if (!departureIds.length) return new Map();
  const rows = await repo.departuresForPricing(departureIds);
  return new Map(
    rows.map((d) => [
      d.id,
      computePrice({ basePrice: d.package.pricePerPerson, departureDate: d.departureDate, bookingDate, promotions: d.package.promotions }),
    ]),
  );
}

// BR-01 for one departure. Used by M4 when a booking is created (the price is then frozen on the booking).
async function priceFor(departureId, bookingDate = agencyToday()) {
  const price = (await pricesFor([departureId], bookingDate)).get(departureId);
  if (!price) throw notFound(MSG.departureNotFound);
  return price;
}

// ---------- For other modules (M3 package page, M4 booking) ----------

// A package as visitors may see it: null when it or its destination is archived (unless includeArchived, for staff).
async function getPublicPackage(id, { includeArchived = false } = {}) {
  const p = await repo.findPackage(id);
  if (!p || (!includeArchived && (p.status !== 'ACTIVE' || p.destination.status !== 'ACTIVE'))) return null;
  return { ...packageDto(p), departures: p.departures.map((d) => departureDto(d)) };
}

// A departure with its package and destination, for booking checks (M4). Null when it does not exist.
// db: the caller's transaction when called inside one (M4 re-checks the departure under its row lock).
async function getDeparture(id, db) {
  const d = await repo.findDeparture(id, db);
  if (!d) return null;
  return { ...departureDto(d), package: packageDto(d.package) };
}

// Map(id -> departure with package), for booking lists (one query for the whole page).
async function getDepartures(ids) {
  if (!ids.length) return new Map();
  return new Map((await repo.findDeparturesByIds(ids)).map((d) => [d.id, { ...departureDto(d), package: packageDto(d.package) }]));
}

// Run daily by M12 with the bookings' completion job (FR-BKG-09). Returns how many departures changed.
const markDeparted = (today = agencyToday()) => repo.markDeparted(today);

module.exports = {
  getDepartures,
  markDeparted,
  listDestinations,
  createDestination,
  updateDestination,
  setDestinationStatus,
  addPhotos,
  deletePhoto,
  photoFile,
  listPackages,
  getPackageForAdmin,
  createPackage,
  updatePackage,
  setPackageStatus,
  createDeparture,
  updateDeparture,
  createPromotion,
  updatePromotion,
  deletePromotion,
  priceFor,
  pricesFor,
  getPublicPackage,
  getDeparture,
  MSG,
};
