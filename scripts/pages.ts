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
// Extra pages: npm run pages -- run.json more-1.json more-2.json → docs/runs/*.json + docs/pages.json
const extra = process.argv.slice(3);
if (extra.length) {
  fs.mkdirSync(path.join(docs, 'runs'), { recursive: true });
  const pages = [{ label: JSON.parse(fs.readFileSync(path.resolve(runPath), 'utf8')).target, file: 'run.json' }];
  for (const f of extra) {
    const name = path.basename(f);
    fs.cpSync(path.resolve(f), path.join(docs, 'runs', name));
    pages.push({ label: JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')).target, file: `runs/${name}` });
  }
  fs.writeFileSync(path.join(docs, 'pages.json'), JSON.stringify(pages, null, 2) + '\n');
  console.log(`wrote docs/pages.json with ${pages.length} pages`);
}
