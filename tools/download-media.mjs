#!/usr/bin/env node
// One-time download of the site's videos and images into assets/.
// Run once:  node tools/download-media.mjs
// This single run contacts huggingface.co (it will see your IP). After that the
// site runs fully from local files and makes no outside requests.
import { readFileSync, mkdirSync, existsSync, statSync, createWriteStream, renameSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const map = JSON.parse(readFileSync(resolve(root, 'media-map.json'), 'utf8'));
mkdirSync(resolve(root, 'assets/images'), { recursive: true });

const jobs = [
  ...Object.entries(map.videos).map(([name, v]) => ({ url: v.url, file: `assets/${name}`, size: v.size })),
  ...Object.entries(map.images).map(([name, url]) => ({ url, file: `assets/images/${name}` })),
];

for (const job of jobs) {
  const dest = resolve(root, job.file);
  if (existsSync(dest) && (!job.size || statSync(dest).size === job.size)) { console.log('have', job.file); continue; }
  process.stdout.write(`get  ${job.file} ... `);
  const res = await fetch(job.url);
  if (!res.ok) { console.log('FAILED', res.status); process.exitCode = 1; continue; }
  const tmp = dest + '.part';
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  renameSync(tmp, dest);
  console.log('ok');
}
console.log(process.exitCode ? '\nSome files failed. Re-run to retry.' : '\nDone. Start the site with: python3 -m http.server 8080');
