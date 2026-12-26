// npm test: runs the tests of every part. The ones without a network at the same time, then the ones that ask Solana, one after the other.
// --quick leaves the ones that ask Solana away (the deploy uses that).
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)),
  all = readdirSync(here).filter((f) => /-test\.mjs$/.test(f)),
  NET = ['trade-test.mjs', 'launch-test.mjs'],
  quick = process.argv.includes('--quick');
const once = (f) =>
  new Promise((r) => {
    let out = '';
    const t0 = Date.now(),
      p = spawn(process.execPath, ['--no-warnings', join(here, f)], { cwd: join(here, '..'), windowsHide: true }),
      t = setTimeout(() => {
        out += '\n(took longer than 4 minutes)';
        p.kill();
      }, 240e3);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      clearTimeout(t);
      r({ f, code, out, s: Math.round((Date.now() - t0) / 1000) });
    });
  });
const tell = (r) => {
  console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.f} (${r.s} s)`);
  if (r.code !== 0)
    console.log(
      r.out
        .split('\n')
        .filter((l) => /fail|bad|not ok|error|took longer/i.test(l))
        .slice(0, 25)
        .join('\n') || r.out.slice(-1500),
    );
  return r.code === 0;
};
let good = (await Promise.all(all.filter((f) => !NET.includes(f)).map(once))).map(tell).every(Boolean);
// Solana's public lines sometimes say no for a moment, so these get a second try
for (const f of quick ? [] : NET.filter((f) => existsSync(join(here, f)))) {
  let r = await once(f);
  if (r.code !== 0) {
    console.log(`     ${f} did not pass, trying once more`);
    await new Promise((r) => setTimeout(r, 15e3));
    r = await once(f);
  }
  good = tell(r) && good;
}
console.log(
  good
    ? quick
      ? '\nThe quick tests pass. Buying, selling and launching were NOT tested against Solana.'
      : '\nAll tests pass.'
    : '\nSOMETHING FAILS.',
);
process.exit(good ? 0 : 1);
