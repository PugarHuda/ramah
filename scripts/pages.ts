import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runPath = process.argv[2];
if (!runPath) {
  console.error('usage: npm run pages -- <run.json>');
  process.exit(2);
}
const docs = path.join(root, 'docs');
fs.mkdirSync(docs, { recursive: true });
fs.cpSync(path.join(root, 'web/index.html'), path.join(docs, 'index.html'));
fs.cpSync(path.resolve(runPath), path.join(docs, 'run.json'));
console.log(`wrote docs/index.html and docs/run.json from ${runPath}`);
