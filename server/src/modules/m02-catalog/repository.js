// M2 Catalog: database access through Prisma. Only this module's tables
// (destination, photo, package, promotion, departure).
const prisma = require('../../lib/prisma');

const date = (s) => new Date(`${s}T00:00:00Z`); // 'YYYY-MM-DD' -> DATE column value

// ---------- Destinations and photos (FR-CAT-01) ----------

const photoFields = { id: true };
const listDestinations = (where = {}) =>
  prisma.destination.findMany({
    where,
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
    include: { photos: { select: photoFields, orderBy: { id: 'asc' } }, _count: { select: { packages: true } } },
  });
const findDestination = (id) =>
  prisma.destination.findUnique({ where: { id }, include: { photos: { select: photoFields, orderBy: { id: 'asc' } } } });
const createDestination = (data) => prisma.destination.create({ data, include: { photos: { select: photoFields } } });
const updateDestination = (id, data) =>
  prisma.destination.update({ where: { id }, data, include: { photos: { select: photoFields, orderBy: { id: 'asc' } } } });

const addPhoto = (destinationId, filePath) => prisma.photo.create({ data: { destinationId, filePath }, select: { id: true } });
const findPhoto = (id) => prisma.photo.findUnique({ where: { id } });
const deletePhoto = (id) => prisma.photo.delete({ where: { id } });

// ---------- Packages (FR-CAT-02) ----------

const packageInclude = {
  destination: { select: { id: true, name: true, country: true, status: true, photos: { select: photoFields, orderBy: { id: 'asc' } } } },
};
const listPackages = (where = {}) =>
  prisma.package.findMany({
    where,
    orderBy: [{ status: 'asc' }, { title: 'asc' }],
    include: { ...packageInclude, _count: { select: { departures: true } } },
  });
const findPackage = (id) =>
  prisma.package.findUnique({
    where: { id },
    include: {
      ...packageInclude,
      departures: { orderBy: { departureDate: 'asc' } },
      promotions: { orderBy: [{ startDate: 'asc' }, { id: 'asc' }] },
    },
  });
const createPackage = (data) => prisma.package.create({ data, include: packageInclude });
const updatePackage = (id, data) => prisma.package.update({ where: { id }, data, include: packageInclude });

// ---------- Departures (FR-CAT-03) ----------

// db: prisma, or a transaction that must not reach for a second connection (M4 booking lock).
const findDeparture = (id, db = prisma) => db.departure.findUnique({ where: { id }, include: { package: { include: packageInclude } } });
const createDeparture = (packageId, d) =>
  prisma.departure.create({
    data: { packageId, departureDate: date(d.departureDate), returnDate: date(d.returnDate), totalPlaces: d.totalPlaces },
  });
const updateDeparture = (id, d) =>
  prisma.departure.update({
    where: { id },
    data: {
      ...(d.departureDate && { departureDate: date(d.departureDate) }),
      ...(d.returnDate && { returnDate: date(d.returnDate) }),
      ...(d.totalPlaces !== undefined && { totalPlaces: d.totalPlaces }),
    },
  });

const findDeparturesByIds = (ids) =>
  prisma.departure.findMany({ where: { id: { in: ids } }, include: { package: { include: packageInclude } } });

// Figure 13: an OPEN departure becomes DEPARTED on its departure date (no new bookings or cancellations).
const markDeparted = async (today) =>
  (await prisma.departure.updateMany({ where: { status: 'OPEN', departureDate: { lte: date(today) } }, data: { status: 'DEPARTED' } })).count;

// For pricing many departures at once: each departure with its package price and promotions.
const departuresForPricing = (ids) =>
  prisma.departure.findMany({
    where: { id: { in: ids } },
    select: { id: true, departureDate: true, package: { select: { pricePerPerson: true, promotions: true } } },
  });

// ---------- Promotions (FR-CAT-04) ----------

const promotionData = (p) => ({ name: p.name, type: p.type, value: p.value, startDate: date(p.startDate), endDate: date(p.endDate) });
const findPromotion = (id) => prisma.promotion.findUnique({ where: { id } });
const createPromotion = (packageId, p) => prisma.promotion.create({ data: { packageId, ...promotionData(p) } });
const updatePromotion = (id, p) => prisma.promotion.update({ where: { id }, data: promotionData(p) });
const deletePromotion = (id) => prisma.promotion.delete({ where: { id } });

// Seasonal prices of a package that overlap [start, end], except `exceptId` (the one being edited).
const overlappingSeasonal = (packageId, start, end, exceptId) =>
  prisma.promotion.findFirst({
    where: {
      packageId,
      type: 'SEASONAL_PRICE',
      startDate: { lte: date(end) },
      endDate: { gte: date(start) },
      ...(exceptId && { id: { not: exceptId } }),
    },
  });

module.exports = {
  listDestinations,
  findDestination,
  createDestination,
  updateDestination,
  addPhoto,
  findPhoto,
  deletePhoto,
  listPackages,
  findPackage,
  createPackage,
  updatePackage,
  findDeparture,
  findDeparturesByIds,
  markDeparted,
  createDeparture,
  updateDeparture,
  departuresForPricing,
  findPromotion,
  createPromotion,
  updatePromotion,
  deletePromotion,
  overlappingSeasonal,
};
