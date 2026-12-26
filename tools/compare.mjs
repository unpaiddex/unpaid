// Compares our numbers with two public sources (Jupiter, GeckoTerminal), for checking only. The site never uses them.
// node tools/compare.mjs [http://127.0.0.1:4941]   writes docs/COMPARE.md, takes about a minute
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const from = process.argv[2] || 'http://127.0.0.1:4941',
  root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (u, tries = 2) => {
  for (;;) {
    try {
      const r = await fetch(u, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12e3) });
      if (r.ok) return await r.json();
      if (r.status === 429) await wait(8000);
    } catch {}
    if (--tries <= 0) return null;
    await wait(1200);
  }
};
const ours = (p) => get(from + '/api' + p, 1);
const st = await ours('/status');
if (!st) {
  console.log('Our server does not answer at', from);
  process.exit(1);
}

// Ten coins of different kind. The old ones are looked up by their well-known ticker, the biggest one of that name wins.
const pick = new Map(),
  take = (kind, list, n) => {
    for (const c of list || []) {
      if (n <= 0) break;
      if (!pick.has(c.mint) && c.mcap && c.price) {
        pick.set(c.mint, kind);
        n--;
      }
    }
  };
const board = (list, sort) => ours(`/board?list=${list}&sort=${sort}&limit=40`).then((r) => r?.coins || []);
const [top, open, climb, hot, fresh] = await Promise.all([
  board('top', 'vol1h'),
  board('open', 'age'),
  board('climbing', 'mcap'),
  board('hot', 'vol1h'),
  board('new', 'age'),
]);
for (const m of ['9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', '2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump']) {
  const c = await ours('/coin/' + m);
  if (c?.price) pick.set(c.mint, 'old and big');
  else console.log('no price from us for the old coin', m.slice(0, 6));
}
take('much traded', top, 2);
take('busy', hot, 2);
take('just bonded', open, 2);
take(
  'climbing',
  climb.filter((c) => c.progress > 30),
  2,
);
take(
  'just launched',
  fresh.filter((c) => c.vol5m > 200),
  1,
);
take('small', [...climb].reverse(), 1);
const mints = [...pick.keys()].slice(0, 11);
console.log(mints.length, 'coins');

const diff = (a, b) => (a == null || b == null || !b ? null : (a / b - 1) * 100);
const rows = [];
for (const m of mints) {
  // all three at the same moment, prices move by the second
  const [c, j, g] = await Promise.all([
    ours('/coin/' + m),
    get('https://lite-api.jup.ag/tokens/v2/search?query=' + m),
    get(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${m}/pools?page=1`, 1),
  ]);
  const k = (j || []).find((x) => x.id === m),
    pools = (g?.data || []).filter((x) => x.relationships?.base_token?.data?.id === 'solana_' + m),
    mine = pools.filter((x) => /^pump/.test(x.relationships?.dex?.data?.id || '')),
    a = (mine.sort((x, y) => (+y.attributes.reserve_in_usd || 0) - (+x.attributes.reserve_in_usd || 0))[0] || pools[0])
      ?.attributes,
    gv = (k) => (mine.length ? mine.reduce((t, x) => t + (+x.attributes.volume_usd?.[k] || 0), 0) : null),
    sum = (h) => (h && (h.buyVolume != null || h.sellVolume != null) ? (h.buyVolume || 0) + (h.sellVolume || 0) : null);
  if (c)
    rows.push({
      kind: pick.get(m),
      sym:
        String(c.symbol)
          .replace(/[^\w$ .-]/g, '')
          .slice(0, 14) || '?',
      m,
      seenH: (Date.now() - Math.max(c.seen || 0, st.since || 0)) / 36e5,
      price: c.price,
      mcap: c.mcap,
      vol: c.vol1h,
      v5: c.vol5m,
      jp: k?.usdPrice,
      jm: k?.fdv,
      jv: sum(k?.stats1h),
      j5: sum(k?.stats5m),
      g5: gv('m5'),
      g1: gv('h1'),
      gp: a ? +a.base_token_price_usd || null : null,
      gm: a ? +a.fdv_usd || null : null,
      stage: c.stage,
    });
  process.stdout.write('.');
  await wait(2300);
}
const usd = (v) =>
    v == null
      ? '–'
      : v >= 1e6
        ? `$${(v / 1e6).toFixed(2)}M`
        : v >= 1e3
          ? `$${(v / 1e3).toFixed(1)}K`
          : `$${v.toFixed(0)}`,
  p = (v) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(1)} %`),
  pr = (v) => (v == null ? '–' : '$' + (+v.toPrecision(4)).toString().replace(/e-(\d+)/, 'e-$1'));
const med = (a) => {
  a = a
    .filter((x) => x != null)
    .map(Math.abs)
    .sort((x, y) => x - y);
  return a.length ? a[a.length >> 1] : null;
};
const hours = (Date.now() - st.since) / 36e5,
  full = (r) => r.seenH >= 1.02;
const lines = [
  `# Our numbers next to others`,
  '',
  `Made on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC with \`tools/compare.mjs\`. We had been watching for ${hours.toFixed(1)} hours. Others: Jupiter token search and GeckoTerminal, read once per coin at the same moment. The site itself never uses them.`,
  '',
  '| Coin | Kind | Our price | Jupiter | Gecko | Our market value | Jupiter | Gecko | Our volume 5 min | Gecko, same markets | Jupiter, all markets | Our volume 1 h | Gecko, same markets | Jupiter, all markets |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.sym} \`${r.m.slice(0, 6)}\` | ${r.kind} | ${pr(r.price)} | ${p(diff(r.price, r.jp))} | ${p(diff(r.price, r.gp))} | ${usd(r.mcap)} | ${p(diff(r.mcap, r.jm))} | ${p(diff(r.mcap, r.gm))} | ${usd(r.v5)} | ${r.seenH > 0.1 ? usd(r.g5) : 'too new'} | ${r.seenH > 0.1 ? usd(r.j5) : 'too new'} | ${usd(r.vol)} | ${full(r) ? usd(r.g1) : 'too new'} | ${full(r) ? usd(r.jv) : 'too new'} |`,
  ),
  '',
  `Middle difference, without plus or minus: price ${p(med(rows.map((r) => diff(r.price, r.jp))))?.replace('+', '')} to Jupiter and ${p(med(rows.map((r) => diff(r.price, r.gp)))).replace('+', '')} to GeckoTerminal; market value ${p(med(rows.map((r) => diff(r.mcap, r.jm)))).replace('+', '')} to Jupiter; volume of 5 minutes ${p(med(rows.filter((r) => r.seenH > 0.1 && r.g5 > 100).map((r) => diff(r.v5, r.g5)))).replace('+', '')} and of an hour ${p(med(rows.filter((r) => full(r) && r.g1 > 100).map((r) => diff(r.vol, r.g1)))).replace('+', '')} to GeckoTerminal, counting only pump.fun and PumpSwap (${rows.filter(full).length} coins watched for a full hour). At price and market value the columns of the others show how far WE are from them.`,
  '',
  '## Why they differ',
  '',
  '- **Time.** A busy small coin moves several percent within seconds. Jupiter and GeckoTerminal keep their answer for some seconds up to a minute.',
  '- **Volume.** We count pump.fun and PumpSwap only. Others add Raydium, Meteora, Orca and more, so for coins that trade there our volume is too low; the Gecko column counts the same markets as we do. After a restart of our program the minutes in between are missing. A coin we have watched for less than an hour has only part of its hour.',
  '- **Market value.** Ours is price times all coins there are now. Compared with the number the others give for all coins (FDV).',
  '- **Price of a big old coin** comes from its PumpSwap pool. If most of its trading is elsewhere, our price can lag a little.',
  '',
];
writeFileSync(join(root, 'docs/COMPARE.md'), lines.join('\n'));
console.log('\n' + lines.slice(4).join('\n'));
