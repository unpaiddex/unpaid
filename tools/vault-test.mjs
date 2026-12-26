// Test of server/vault: the steps of a lock over time, what counts and what does not, the walk, the answer. No network. node tools/vault-test.mjs
import bs58 from 'bs58';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { boil, create, readMint, steps } from '../server/vault/index.mjs';
import { create as locks, readStream } from '../server/locks/index.mjs';
import { fail } from '../server/http.mjs';
const HEAD = {};
let ok = 0,
  bad = 0;
const is = (n, a, b) => {
    if (JSON.stringify(a) === JSON.stringify(b)) ok++;
    else {
      bad++;
      console.log('BAD', n, 'got', JSON.stringify(a), 'want', JSON.stringify(b));
    }
  },
  yes = (n, v, more) => {
    v ? ok++ : (bad++, console.log('BAD', n, more ?? ''));
  };
const K = (n) => bs58.encode(Buffer.alloc(32, n)),
  T = 1798281000,
  Y = 31536000,
  D = 86400,
  put = (d, i, v) => d.writeBigUInt64LE(BigInt(Math.round(v)), i);
const stream = (o) => {
  const d = Buffer.alloc(1104),
    v = {
      by: 1,
      to: 1,
      mint: 9,
      taken: 0,
      stopped: 0,
      total: 5e13,
      period: Y,
      each: 5e13,
      start: T,
      cliff: T + Y,
      first: 5e13,
      end: T + Y,
      c: 0,
      ...o,
    };
  for (const [k, i] of [
    ['by', 49],
    ['to', 113],
    ['mint', 177],
  ])
    Buffer.alloc(32, v[k]).copy(d, i);
  for (const [k, i] of [
    ['taken', 17],
    ['stopped', 25],
    ['end', 33],
    ['start', 409],
    ['total', 417],
    ['period', 425],
    ['each', 433],
    ['cliff', 441],
    ['first', 449],
  ])
    put(d, i, v[k]);
  d[457] = v.c;
  return d;
};
const mint = (supply, dec = 6, there = 1) => {
  const d = Buffer.alloc(82);
  put(d, 36, supply * 10 ** dec);
  d[44] = dec;
  d[45] = there;
  return d.toString('base64');
};
is('coin read', readMint(mint(950e6)), { supply: 950e6, decimals: 6 });
is('coin not made', readMint(mint(1, 6, 0)), null);
is('no account', readMint(undefined), null);
is('too short', readMint('AAAA'), null);
const S = (o) => readStream(stream(o)),
  o = { supply: 1e9, creator: K(1) };
// one lock that opens in one go
let b = boil([S()], T, o);
is('share', b.fixed.pct, 5);
is('coins', b.fixed.coins, 50e6);
is('all of the creator', b.fixed.own, 50e6);
is('opens', b.fixed.next, (T + Y) * 1000);
is('all at once', b.fixed.nextPct, 5);
is('not little by little', b.fixed.drip, false);
is('one step down', b.fixed.steps, [
  [T, 5, 5],
  [T + Y, 5, 5],
  [T + Y, 0, 0],
]);
is('nothing early', b.early, null);
// what can be cancelled never counts with the others
b = boil([S(), S({ c: 1, total: 3e14, first: 3e14, each: 3e14, end: T + 5 * Y, cliff: T + 5 * Y })], T, o);
is('fixed without the early one', b.fixed.pct, 5);
is('until without the early one', b.fixed.until, (T + Y) * 1000);
is('early apart', b.early.pct, 30);
is('early has its own end', b.early.until, (T + 5 * Y) * 1000);
b = boil([S({ c: 1 })], T, o);
is('only early: no fixed', b.fixed, null);
yes('only early: early', b.early.pct === 5);
is('stopped', boil([S({ stopped: T - 5 })], T, o), { fixed: null, early: null });
is('opened already', boil([S()], T + Y + 1, o), { fixed: null, early: null });
is('more than there are', boil([S({ total: 5e15, first: 5e15, each: 5e15 })], T, o), { fixed: null, early: null });
is('no supply', boil([S()], T, { supply: 0 }), { fixed: null, early: null });
is('no creator known', boil([S()], T, { supply: 1e9 }).fixed.own, 0);
b = boil([S(), S({ by: 5, to: 5 })], T, o);
is('half of the creator', [b.fixed.pct, b.fixed.ownPct, b.fixed.steps[0]], [10, 5, [T, 10, 5]]);
// opens a bit every day for a hundred days
const daily = { period: D, each: 1e12, first: 0, total: 1e14, cliff: T, end: T + 100 * D };
b = boil([S(daily)], T + 10 * D + 5, o);
is('90 of 100 left', b.fixed.pct, 9);
is('every day is little by little', b.fixed.drip, true);
is('begins tomorrow', b.fixed.first, (T + 11 * D) * 1000);
is('no big part', b.fixed.next, null);
yes(
  'goes down step by step',
  b.fixed.steps.every((p, i, l) => !i || (p[1] <= l[i - 1][1] && p[0] >= l[i - 1][0])),
  b.fixed.steps,
);
is('ends with nothing', b.fixed.steps.at(-1), [T + 100 * D, 0, 0]);
b = boil([S({ ...daily, period: 1, each: 1e14 / (100 * D), end: T + 100 * D })], T + 50 * D, o);
is('every second is little by little', b.fixed.drip, true);
is('until: a hundredth is left', Math.round((b.fixed.until / 1000 - T) / D), 100);
{
  const st = b.fixed.steps,
    mid = T + 75 * D,
    i = st.findIndex((p) => p[0] > mid),
    [p, q] = [st[i - 1], st[i]],
    v = p[1] + ((q[1] - p[1]) * (mid - p[0])) / (q[0] - p[0]);
  yes('three quarters of the way', Math.abs(v - 2.5) < 0.1, v);
}
b = boil([S(), S({ total: 1e11, first: 1e11, each: 1e11, cliff: T + 2852 * Y, end: T + 2852 * Y })], T, o);
is(
  'a forgotten bit does not count as until',
  [b.fixed.until, b.fixed.last, b.fixed.next, b.fixed.nextPct],
  [(T + Y) * 1000, (T + 2852 * Y) * 1000, (T + Y) * 1000, 5],
);
b = boil([S({ total: 1e13, first: 1e13, each: 1e13, cliff: T + 9 * D, end: T + 9 * D }), S()], T, o);
is(
  'two parts',
  [b.fixed.first, b.fixed.next, b.fixed.nextPct, b.fixed.until, b.fixed.drip],
  [(T + 9 * D) * 1000, (T + 9 * D) * 1000, 1, (T + Y) * 1000, false],
);
// the drawn steps are never far from the truth, for many strange locks together
{
  let r = 7;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  let worst = 0;
  const { closed } = await import('../server/locks/index.mjs');
  for (let k = 0; k < 60; k++) {
    const l = Array.from({ length: (1 + rnd() * 30) | 0 }, () => {
      const n = (1 + rnd() * 40) | 0,
        period = [1, 3600, D, 30 * D, 91 * D][(rnd() * 5) | 0],
        cliff = (T + (rnd() - 0.2) * 2 * Y) | 0,
        each = Math.floor(1e12 * rnd()) + 1;
      return S({ total: each * n, each, first: 0, period, start: cliff, cliff, end: cliff + n * period });
    }).filter((l) => l && closed(l, T) > 0);
    if (!l.length) continue;
    const st = steps(l, T, 1e15),
      all = st[0][1];
    yes('not too many steps', st.length <= 70, st.length);
    for (let j = 0; j < 40; j++) {
      const s = T + rnd() * (st.at(-1)[0] - T),
        i = st.findIndex((p) => p[0] > s),
        v =
          i < 1 ? 0 : st[i - 1][1] + ((st[i][1] - st[i - 1][1]) * (s - st[i - 1][0])) / (st[i][0] - st[i - 1][0] || 1);
      worst = Math.max(worst, Math.abs(v - (l.reduce((a, x) => a + closed(x, s), 0) / 1e15) * 100) / all);
    }
  }
  yes('steps fit the locks within a tenth', worst < 0.1, worst);
}
// ---- the walk
const COIN = (n, more) => ({
    mint: K(n),
    symbol: 'C' + n,
    name: 'Coin ' + n,
    creator: K(1),
    dex: true,
    mcap: n * 1000,
    links: {},
    img: null,
    ...more,
  }),
  db = new DatabaseSync(':memory:'),
  acc = (d) => ({ account: { data: [d.toString('base64')] } });
let clock = T * 1000,
  down = false,
  calls = [],
  coins = [
    COIN(9),
    COIN(8),
    COIN(7, { symbol: '<img src=x onerror=alert(1)>'.repeat(9), name: '\u202e"><script>' }),
    COIN(6),
    COIN(5, { mint: '0x' + '5'.repeat(40), chain: 'bnb' }),
  ],
  held = {
    [K(9)]: [stream()],
    [K(7)]: [stream({ mint: 7, total: 2e14, first: 2e14, each: 2e14 }), stream({ mint: 7, c: 1 })],
    [K(6)]: [stream({ mint: 6, total: 1e11, first: 1e11, each: 1e11 })],
    [K(4)]: [stream({ mint: 4, c: 1 })],
  },
  waiting = false,
  learned = [];
const ctx = {
  db,
  log() {},
  http: { fail, HEAD },
  settings: { rpc: [], coin: K(4) },
  now: () => clock,
  vaultPace: 0,
  vaultStart: 1e9,
  engine: {
    board: async (q) => (q.sort === 'mcap' ? coins : [...coins].reverse()),
    coin: async (m) => (m === K(4) ? COIN(4) : coins.find((c) => c.mint === m) || null),
  },
  mods: {
    locks: { idle: () => !waiting, learn: (m, v) => learned.push([m, v]) },
    launch: { made: () => [K(8)] },
    info: {
      decorate: (c) => {
        if (c.mint === K(8)) c.hidden = true;
      },
    },
  },
  askVault: async (m, p) => {
    calls.push([m, p]);
    if (down) throw new Error('429');
    if (m === 'getAccountInfo') return { value: { data: [mint(p[0] === K(8) ? 2e9 : 950e6)] } };
    return p[0].startsWith('strm')
      ? (held[p[1].filters[0].memcmp.bytes] || []).map(acc)
      : [{ account: { data: ['????'] } }];
  },
};
let V = await create(ctx),
  one = async (v) => JSON.parse(await v.get());
is('empty at the start', [(await one(V)).rows, (await one(V)).checked, (await one(V)).oldest], [[], 0, null]);
waiting = true;
await V.step();
is('a visitor waits: nobody asked', calls.length, 0);
waiting = false;
await V.step();
is('one coin a time', calls.length, 3);
is('our own does not wait', calls[0][1][0] === K(4) || calls[0][1][0] === K(8), true);
is('handed over to the coin page', learned.length, 1);
let a = await one(V);
is('one checked, four wanted besides other chains', [a.checked, a.of], [1, 5]);
for (let i = 0; i < 6; i++) await V.step();
is('nobody asked twice', calls.length, 15);
clock += 11e3;
a = await one(V);
is('all checked', [a.checked, a.of], [5, 5]);
is(
  'ranking by share',
  a.rows.map((r) => r.mint),
  [K(7), K(9)],
);
is(
  'shares of what there is now',
  a.rows.map((r) => r.fixed.pct),
  [21.05, 5.263],
);
is('early apart', a.early.map((r) => r.mint).sort(), [K(4), K(7)].sort());
is(
  'ranking never holds early ones',
  a.rows.every((r) => r.early === undefined),
  true,
);
is('small ones counted, not shown', a.some, 4);
is('burned', a.rows[0].burned.pct, 5);
yes('long names are cut', a.rows[0].symbol.length <= 40);
is('no letters that turn the text around', a.rows[0].name, '"><script>');
yes('no address of another chain asked', !calls.some((c) => JSON.stringify(c[1]).includes('0x5')));
{
  const l = learned.find((x) => x[0] === K(9))[1];
  is(
    'the coin page gets the usual shape',
    [l.locked.pct, l.locked.until, l.burned.coins],
    [5.263, (T + Y) * 1000, 50e6],
  );
}
// after a restart, and when a lock opens
V.stop();
let W = await create(ctx);
await W.choose();
is('after a restart from the disk', (await one(W)).rows.length, 2);
clock += Y * 1000 + 1;
is('opened since: gone', (await one(W)).rows.length, 0);
clock -= Y * 1000 + 1 - 40 * 60e3;
const n = calls.length;
await W.step();
is('those with locks are read again', calls.length, n + 3);
// Solana says no: slower and slower, the old answer stays, visitors are not shut out
down = true;
clock += 60 * 60e3;
for (let i = 0; i < 4; i++) await W.step();
yes('slows down', W.stats().wait >= 8 && W.stats().refused >= 2, W.stats());
is('old answers stay', (await one(W)).rows.length, 2);
down = false;
W.stop();
// too much for memory and disk?
{
  const many = Array.from({ length: 700 }, (_, i) => ({
    ...COIN(9),
    mint: bs58.encode(
      createHash('sha256')
        .update('m' + i)
        .digest(),
    ),
  }));
  const big = new DatabaseSync(':memory:'),
    X = await create({
      ...ctx,
      db: big,
      engine: { board: async () => many, coin: async () => null },
      mods: { locks: { idle: () => true } },
    });
  await X.choose();
  yes('at most 500 coins', X.stats().wanted <= 500, X.stats());
  X.stop();
}
{
  const X = await create({ ...ctx, db: new DatabaseSync(':memory:'), mods: {} });
  await X.step();
  is('without the lock part nothing is asked', X.stats().asked, 0);
  X.stop();
}
// a coin that is being locked right now is read again after five minutes, before those never seen
{
  const t0 = clock,
    seq = [];
  let more = false,
    list = coins;
  const X = await create({
    ...ctx,
    db: new DatabaseSync(':memory:'),
    engine: {
      board: async () => list,
      coin: async (m) => (m === K(4) ? COIN(4) : list.find((c) => c.mint === m) || null),
    },
    askVault: async (m, p) => {
      if (m === 'getAccountInfo') {
        seq.push(p[0]);
        return { value: { data: [mint(p[0] === K(8) ? 2e9 : 950e6)] } };
      }
      const l = p[0].startsWith('strm') ? held[p[1].filters[0].memcmp.bytes] || [] : [];
      return (more && l === held[K(9)] ? [...l, ...l] : l).map(acc);
    },
  });
  for (let i = 0; i < 5; i++) await X.step();
  is('everybody read once', new Set(seq).size, 5);
  more = true;
  clock += 31 * 60e3;
  for (let i = 0; i < 5; i++) await X.step();
  const n = seq.length;
  clock += 4 * 60e3;
  await X.step();
  is('not before five minutes', seq.slice(n), []);
  clock += 2 * 60e3;
  list = [COIN(3), ...coins];
  await X.step();
  await X.step();
  is('the one being locked first, then the new one', seq.slice(n), [K(9), K(3)]);
  X.stop();
  clock = t0;
}
// two servers to ask: the first is busy, then the small question goes to the second; lists only ever go to the second; both busy is a no
{
  const http = await import('node:http');
  let busy = false;
  const got = [],
    S = http.createServer((q, r) => {
      let b = '';
      q.on('data', (d) => (b += d)).on('end', () => {
        const o = JSON.parse(b),
          first = q.url === '/publicnode';
        got.push([first ? 1 : 2, o.method]);
        r.end(
          JSON.stringify(
            first || busy
              ? { error: { message: 'Rate limit exceeded' } }
              : {
                  result:
                    o.method === 'getAccountInfo'
                      ? { value: { data: [mint(950e6)] } }
                      : o.params[0].startsWith('strm')
                        ? (held[o.params[1].filters[0].memcmp.bytes] || []).map(acc)
                        : [],
                },
          ),
        );
      });
    });
  await new Promise((r) => S.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${S.address().port}`,
    { askVault, ...rest } = ctx,
    X = await create({
      ...rest,
      db: new DatabaseSync(':memory:'),
      settings: { ...ctx.settings, rpc: [u + '/publicnode', u + '/other'] },
    });
  await X.step();
  is('the second one helps out', got, [
    [1, 'getAccountInfo'],
    [2, 'getAccountInfo'],
    [2, 'getProgramAccounts'],
    [2, 'getProgramAccounts'],
  ]);
  is('and the coin is read', [X.stats().looks, X.stats().refused, X.stats().asked], [1, 0, 4]);
  busy = true;
  await X.step();
  is('both busy', [X.stats().looks, X.stats().refused], [1, 1]);
  X.stop();
  S.closeAllConnections();
  S.close();
}
// both parts together: the walk fills the coin page's memory, and stands back while a visitor waits
{
  let go,
    asked = 0;
  const d2 = new DatabaseSync(':memory:'),
    c2 = {
      ...ctx,
      db: d2,
      mods: {},
      locksPace: 0,
      engine: { ...ctx.engine, supply() {} },
      askLocks: () => {
        asked++;
        return new Promise((r) => {
          go = () => r({ value: { uiAmountString: '950000000', decimals: 6 } });
        });
      },
    };
  const L = await locks(c2);
  if (L.idle) {
    c2.mods = { locks: L };
    is('idle', L.idle(), true);
    const p = L.get(K(9));
    await new Promise((r) => setTimeout(r, 5));
    is('not idle while a visitor waits', L.idle(), false);
    p.catch(() => {});
    L.learn(K(8), { burned: null, locked: null, at: clock });
    is('learned', (await L.get(K(8))).at, clock);
    is('without asking', asked, 1);
    go();
  }
  L.stop();
}
console.log(`${ok} passed, ${bad} failed`);
process.exitCode = bad ? 1 : 0;
