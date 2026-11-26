#!/usr/bin/env node
// NFR-SEC-01 (KAN-73): no page may load anything over plain http:// (that causes "Mixed Content").
// Scans the client source and HTML for http:// URLs. Allowed: localhost (development only)
// and XML namespaces such as http://www.w3.org/2000/svg, which are names, not downloads.
// Run: node scripts/check-mixed-content.js   (CI runs it on every pull request)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'client');
const SCAN = ['index.html', 'src', 'public'];
const EXTENSIONS = new Set(['.js', '.jsx', '.html', '.css', '.svg', '.json']);
const ALLOWED = [/^http:\/\/localhost\b/, /^http:\/\/127\.0\.0\.1\b/, /^http:\/\/www\.w3\.org\//];

function* files(target) {
  const full = path.join(ROOT, target);
  if (!fs.existsSync(full)) return;
  if (fs.statSync(full).isFile()) {
    yield full;
    return;
  }
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.join(target, entry.name);
    if (entry.isDirectory()) yield* files(rel);
    else if (EXTENSIONS.has(path.extname(entry.name))) yield path.join(ROOT, rel);
  }
}

const problems = [];
for (const target of SCAN) {
  for (const file of files(target)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const match of line.matchAll(/http:\/\/[^\s'"`)<>]+/g)) {
        if (!ALLOWED.some((re) => re.test(match[0]))) {
          problems.push(`${path.relative(path.join(ROOT, '..'), file)}:${i + 1}  ${match[0]}`);
        }
      }
    });
  }
}

if (problems.length) {
  console.error('Plain http:// URLs found. Use https:// or a relative URL (NFR-SEC-01):');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('No mixed content: every client URL is https://, relative or local.');
