// Errors that map to HTTP status codes (SRS Section 5.5).
// Every message must say what went wrong and what to do next (Section 6.6).
class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const badRequest = (msg, details) => new AppError(400, msg, details);
const unauthorized = (msg = 'Please log in to continue.', details) => new AppError(401, msg, details);
const forbidden = (msg = 'Your account does not have permission for this action. Ask an administrator if you need access.', details) =>
  new AppError(403, msg, details);
const notFound = (msg = 'We could not find what you asked for. Check the link or go back and try again.') =>
  new AppError(404, msg);
const conflict = (msg, details) => new AppError(409, msg, details);
const gone = (msg, details) => new AppError(410, msg, details);
const locked = (msg, details) => new AppError(423, msg, details);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict, gone, locked };
