// File storage adapter (photos now; travel documents later, FR-DOC-01). The only code that touches the disk,
// so moving to cloud storage later means changing this file only.
//
// Development and the pilot: files under server/storage/ (git-ignored). On a host with a temporary disk
// (Render free tier), uploads are lost on redeploy; use a persistent disk or cloud storage there.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..', 'storage');

// Saves the bytes under <folder>/<random name><ext> and returns the relative path to store in the database.
async function save(folder, buffer, ext) {
  const rel = path.posix.join(folder, `${crypto.randomUUID()}${ext}`);
  const full = path.join(ROOT, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buffer);
  return rel;
}

// Absolute path for sending the file. Refuses anything that would leave the storage folder.
function resolve(rel) {
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT + path.sep)) throw new Error('Path outside storage');
  return full;
}

async function remove(rel) {
  await fs.rm(resolve(rel), { force: true });
}

module.exports = { save, resolve, remove };
