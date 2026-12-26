// Is the website you see made of the files in this repository? Downloads every page, script, style, font and picture and compares it byte by byte.
// node tools/verify-site.mjs [https://unpaiddex.fun]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = (process.argv[2] || 'https://unpaiddex.fun').replace(/\/$/, '');
const site = join(dirname(fileURLToPath(import.meta.url)), '../site');
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
// Three things are filled in by the server while it sends a page: our coin's address in the top bar, a coin's title, and the lines
// that let a phone put the site on its home screen (`head` in server/push/index.mjs). Nothing else.
const push = readFileSync(join(site, '../server/push/index.mjs'), 'utf8');
const home = /head:\s*'([^']+)'/.exec(push)?.[1] || '';
const plain = (html) => html.replace(home, '').replace(/<header id="top"[^>]*>/, '<header id="top">');
const SKIP = { 'coin.html': 'filled in per coin', 'embed.html': 'filled in per coin' };

const files = walk(site).map((f) => relative(site, f).replaceAll('\\', '/'));
let same = 0;
const other = [],
  skipped = [];
const check = async (f) => {
  if (SKIP[f]) return skipped.push(`${f} (${SKIP[f]})`);
  const page = f.endsWith('.html');
  const url = base + (f === 'index.html' ? '/' : '/' + (page ? f.slice(0, -5) : f));
  const r = await fetch(url);
  if (!r.ok) return other.push(`${f}: the site answers ${r.status}`);
  const theirs = Buffer.from(await r.arrayBuffer()),
    ours = readFileSync(join(site, f));
  const [a, b] = page ? [plain(theirs.toString()), plain(ours.toString())] : [theirs, ours];
  hash(a) === hash(b) ? same++ : other.push(`${f}: site ${hash(a)}, repository ${hash(b)}`);
};
for (let i = 0; i < files.length; i += 6) await Promise.all(files.slice(i, i + 6).map(check));

console.log(`${same} files on ${base} are exactly the ones in this repository.`);
if (skipped.length) console.log('Not compared: ' + skipped.join(', '));
if (other.length)
  console.log(
    `${other.length} are different:\n  ` + other.join('\n  ') + '\n(The site may be one update ahead or behind.)',
  );
process.exitCode = other.length ? 1 : 0;
