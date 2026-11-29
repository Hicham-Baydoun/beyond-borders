// M5 Payment: database access. This module's table is payment; rows are never deleted (Appendix B.2).
const prisma = require('../../lib/prisma');

// `db` is prisma or the transaction the booking lock runs in (M4 withLockedBooking).
const findByGatewayTxn = (gatewayTxnId, db = prisma) => db.payment.findUnique({ where: { gatewayTxnId } });
const create = (data, db = prisma) => db.payment.create({ data });

module.exports = { findByGatewayTxn, create };
