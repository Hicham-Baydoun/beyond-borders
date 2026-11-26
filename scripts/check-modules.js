#!/usr/bin/env node
// NFR-MNT-01 (KAN-80): fails when the server module structure drifts from SRS Table 7.
//   - exactly twelve module folders, m01 to m12, under server/src/modules
//   - each has routes.js (if it has an API), controller.js (if it has routes), service.js,
//     repository.js, README.md with a **Purpose:** line, and a __tests__ folder
// Run: node scripts/check-modules.js   (CI runs it on every pull request)
const fs = require('fs');
const path = require('path');

const MODULES_DIR = path.join(__dirname, '..', 'server', 'src', 'modules');

// M8 Notification and M12 Scheduler have no HTTP API (they react to events and timers), so no routes.
const NO_API = new Set(['m08-notification', 'm12-scheduler']);
const ALWAYS = ['index.js', 'service.js', 'repository.js', 'README.md', '__tests__'];
const WITH_API = ['routes.js', 'controller.js'];

const problems = [];
const folders = fs
  .readdirSync(MODULES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const expectedNumbers = Array.from({ length: 12 }, (_, i) => `m${String(i + 1).padStart(2, '0')}`);
const numbers = folders.map((f) => f.slice(0, 3));
for (const n of expectedNumbers) if (!numbers.includes(n)) problems.push(`missing module folder ${n}-...`);
for (const f of folders) {
  if (!/^m(0[1-9]|1[0-2])-[a-z]+(-[a-z]+)*$/.test(f)) problems.push(`unexpected folder "${f}" (use mNN-name, NN from 01 to 12)`);
}

for (const folder of folders) {
  const dir = path.join(MODULES_DIR, folder);
  const required = NO_API.has(folder) ? ALWAYS : [...ALWAYS, ...WITH_API];
  for (const file of required) {
    if (!fs.existsSync(path.join(dir, file))) problems.push(`${folder}: missing ${file}`);
  }
  const readme = path.join(dir, 'README.md');
  if (fs.existsSync(readme) && !/\*\*Purpose:\*\*\s*\S/.test(fs.readFileSync(readme, 'utf8'))) {
    problems.push(`${folder}: README.md needs a "**Purpose:** ..." line`);
  }
}

if (problems.length) {
  console.error('Module structure check failed (NFR-MNT-01, see docs/style-guide.md):');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Module structure OK: ${folders.length} modules, each with its required files.`);
