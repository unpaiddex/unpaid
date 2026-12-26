// Checks for the chains next to Solana. node tools/chains-test.mjs        (no internet needed)
//                                    node tools/chains-test.mjs live   (also asks the real chains, about 50 seconds)
import { DatabaseSync } from 'node:sqlite';
import * as F from '../server/chains/flap.mjs';
import { CHAINS } from '../server/chains/list.mjs';
import { asker, pack, unpack } from '../server/chains/ask.mjs';
import { create } from '../server/chains/engine.mjs';
import { KEY, merge } from '../server/chains/index.mjs';
import { isCoin, isEvm, plain } from '../server/address.mjs';
import { createUsd } from '../server/chains/usd.mjs';

let ok = 0,
  bad = 0;
const is = (w, v, more = '') => {
    v ? ok++ : bad++;
    if (!v) console.log('  WRONG', w, more);
  },
  near = (a, b, r = 1e-6) => Math.abs(a - b) <= Math.abs(b) * r;
const hx = (n) => BigInt(n).toString(16).padStart(64, '0'),
  e18 = (x) => BigInt(Math.round(x * 1e9)) * 10n ** 9n,
  A = (n, end = '') => '0x' + (n.toString(16) + end).padStart(40, '0'),
  wd = (a) => a.slice(2).padStart(64, '0'),
  str = (s) => {
    const b = Buffer.from(s);
    return hx(b.length) + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0');
  };
const P = CHAINS.bnb.portal,
  NOW = Math.floor(Date.now() / 1000),
  CUR = { r: 6.14, h: 107036752, k: 6797205657.28, full: 8e8 };
let li = 0;
const log = (address, sig, data, { block = 100, tx = '0xt1', t = NOW, topics = [] } = {}) => ({
  address,
  topics: [sig, ...topics],
  data: '0x' + data,
  blockNumber: '0x' + block.toString(16),
  logIndex: '0x' + (li++).toString(16),
  transactionHash: tx,
  blockTimestamp: '0x' + t.toString(16),
});
const born = (coin, by, name, symbol, uri, o) => {
  const parts = [name, symbol, uri].map(str);
  let at = 7 * 32;
  const off = parts.map((p) => {
    const x = hx(at);
    at += p.length / 2;
    return x;
  });
  return [
    log(P, F.T.create, hx(o?.t || NOW) + wd(by) + hx(1) + wd(coin) + off.join('') + parts.join(''), o),
    log(P, F.T.curve, wd(coin) + hx(e18(CUR.r)) + hx(e18(CUR.h)) + hx(e18(CUR.k)), o),
    log(P, F.T.full, wd(coin) + hx(e18(8e8)), o),
    log(P, F.T.quote, wd(coin) + hx(0), o),
    log(P, F.T.tax, wd(coin) + hx(300), o),
  ];
};
const trade = (kind, coin, user, tokens, quote, sold, o) =>
  log(
    P,
    F.T[kind],
    hx(o?.t || NOW) +
      wd(coin) +
      wd(user) +
      hx(e18(tokens)) +
      hx(e18(quote)) +
      hx(0) +
      hx(BigInt(Math.round(F.curve.price(CUR, sold) * 1e27)) / 10n ** 9n),
    o,
  );
const engine = async (cfg = {}) => {
  const metas = [];
  const e = await create({
    id: 'bnb',
    cfg: { ...CHAINS.bnb, ...cfg },
    db: new DatabaseSync(':memory:'),
    log: () => {},
    usd: { get: (k) => (k === 'BNB' ? 465 : null) },
    offline: true,
    meta: { ask: (c, p, f) => metas.push([c, f]), has: () => false, stats: () => ({}) },
  });
  e.metas = metas;
  e.go = (l) => e.test.inOrder(l.map(F.read).filter(Boolean));
  return e;
};

// ---- addresses
is(
  '0x addresses are coins',
  isCoin('0x4a11af5e32fe5b001eedb02c5bfd5cd96f217777') && isEvm('0x4a11af5e32fe5b001eedb02c5bfd5cd96f217777'),
);
is(
  'big letters become small',
  plain('0x4A11AF5e32fe5b001eedb02c5bfd5cd96f217777') === '0x4a11af5e32fe5b001eedb02c5bfd5cd96f217777',
);
is(
  'Solana addresses keep their letters',
  plain('JBfA7XS64uQ2dxY2MqMCCFSgsyoAnwBtPkFnSZ8Bpump') === 'JBfA7XS64uQ2dxY2MqMCCFSgsyoAnwBtPkFnSZ8Bpump',
);
for (const x of [
  '0x123',
  '0x' + 'g'.repeat(40),
  '0x' + 'a'.repeat(41),
  "0x4a11af5e32fe5b001eedb02c5bfd5cd96f21777'",
  '../../etc/passwd',
  '',
  null,
  undefined,
  {},
  5,
])
  is('not a coin: ' + x, !isCoin(plain(x)));
// ---- the curve, against numbers the contract gave for real coins
is('money at the bond is 16 BNB', near(F.curve.needs(CUR), 16, 0.001), F.curve.needs(CUR));
is('nothing in it at the start', Math.abs(F.curve.money(CUR, 0)) < 0.001);
is('coins sold follow from the price', near(F.curve.sold(CUR, F.curve.price(CUR, 5e8)), 5e8, 1e-6));
// ---- many questions in one
{
  const q = [
      [A(1), '0x06fdde03'],
      [A(2), '0x' + 'ab'.repeat(36)],
      [A(3), '0x'],
    ],
    p = pack(q);
  is('packed whole', p.startsWith('0x82ad56cb') && (p.length - 10) % 64 === 0);
  const ans = '0x' + hx(32) + hx(2) + hx(64) + hx(64 + 128) + hx(1) + hx(64) + hx(32) + hx(7) + hx(0) + hx(64) + hx(0);
  const u = unpack(ans);
  is('answers unpacked, refused is null', u.length === 2 && BigInt(u[0]) === 7n && u[1] === null, JSON.stringify(u));
  let threw = false;
  try {
    unpack('0x' + 'f'.repeat(128));
  } catch {
    threw = true;
  }
  is('nonsense is refused', threw);
}
// ---- a coin's life: made, bought, sold, bonded, traded in its pool
{
  const e = await engine(),
    c = A(0xabc, '7777'),
    dev = A(0xdef),
    u1 = '0x' + '11'.repeat(20),
    u2 = '0x' + '22'.repeat(20),
    pool = '0x' + 'ee'.repeat(20);
  e.test.setSince(NOW * 1000 - 1000);
  e.go([
    ...born(c, dev, 'Test <b>coin</b>\u202e', 'TEST', 'bafkreiekjkfqpbemt6ks6kb2bpzgeae22dbruvmxvterjgmzdcevxy6g34'),
    trade('buy', c, dev, 1e7, 0.1, 1e7),
  ]);
  let v = e.peek(c);
  is('new coin is there', v?.symbol === 'TEST' && v.chain === 'bnb');
  is('no signs that turn the writing', !/\u202e/.test(v.name));
  is('tax 3 %', v.tax.join() === '3,3', v.tax);
  is('creator holds 1 %', near(v.creatorHeldPct, 1), v.creatorHeldPct);
  is('value in dollars', near(v.mcap, F.curve.price(CUR, 1e7) * 1e9 * 465, 0.001), v.mcap);
  e.go([
    trade('buy', c, u1, 4e8, 5, 4.1e8, { tx: '0xt2', block: 101 }),
    trade('sell', c, dev, 5e6, 0.06, 4.05e8, { tx: '0xt3', block: 102 }),
  ]);
  v = e.peek(c);
  is('progress is money in the curve', near(v.progress, (F.curve.money(CUR, 4.05e8) / 16) * 100, 0.01), v.progress);
  is('creator sold half', near(v.creatorSold, 0.5), v.creatorSold);
  is('to go in dollars', near(v.toBondUsd, (16 - F.curve.money(CUR, 4.05e8)) * 465, 0.01), v.toBondUsd);
  is('trades newest first', (await e.trades(c)).map((t) => t.side).join() === 'sell,buy,buy');
  const opened = [];
  e.on('open', (x) => opened.push(x));
  const block = 103,
    tx = '0xt4';
  e.go([
    trade('buy', c, u2, 3.95e8, 9, 8e8, { tx, block }),
    log(P, F.T.dex, wd(c) + wd(pool) + hx(e18(2e8)) + hx(e18(16)), { tx, block }),
  ]);
  e.test.pools.get(pool).first = true;
  e.test.tick();
  v = e.peek(c);
  is(
    'bonded',
    v.dex && v.stage === 'pool' && v.progress === 100 && v.dexAt === NOW * 1000,
    JSON.stringify([v.dex, v.stage, v.dexAt]),
  );
  is('one bond told', opened.length === 1 && opened[0].mint === c, opened.length);
  is('counted', (await e.status()).bonded24h === 1);
  const sync = (a, b, o) => log(pool, F.T.sync, hx(e18(a)) + hx(e18(b)), o),
    swap = (i0, i1, o0, o1, to, o) =>
      log(pool, F.T.swap, [i0, i1, o0, o1].map((x) => hx(e18(x))).join(''), {
        ...o,
        topics: ['0x' + wd(A(7)), '0x' + wd(to)],
      }),
    move = (f, t, n, o) => log(c, F.T.move, hx(e18(n)), { ...o, topics: ['0x' + wd(f), '0x' + wd(t)] });
  let o = { tx: '0xt5', block: 104 };
  e.go([sync(1.9e8, 17, o), swap(0, 1, 1e7, 0, u1, o)]);
  v = e.peek(c);
  is('price from the pool', near(v.price, (17 / 1.9e8) * 465, 1e-5), v.price);
  let t = (await e.trades(c))[0];
  is('a buy in the pool', t.side === 'buy' && t.user === u1 && near(t.usd, 465, 0.001), JSON.stringify(t));
  o = { tx: '0xt6', block: 105 };
  e.go([move(u2, pool, 5e6, o), sync(1.95e8, 16.6, o), swap(5e6, 0, 0, 0.4, A(9), o)]);
  t = (await e.trades(c))[0];
  is(
    'a sale, seller from the coin itself',
    t.side === 'sell' && t.user === u2 && near(t.usd, 186, 0.001),
    JSON.stringify(t),
  );
  // pumped and dumped inside one transaction: no fake candle
  const hi = (await e.candles(c, '1m')).at(-1)[2];
  o = { tx: '0xt7', block: 106 };
  e.go([
    sync(1e6, 9000, o),
    swap(0, 8983, 1.94e8, 0, A(9), o),
    sync(1.95e8, 16.7, o),
    swap(1.94e8, 0, 0, 8983, A(9), o),
  ]);
  is(
    'no candle from inside one transaction',
    (await e.candles(c, '1m')).at(-1)[2] <= hi * 1.02,
    (await e.candles(c, '1m')).at(-1),
  );
  // the pool is emptied: the price must not run away
  const p0 = e.peek(c).price;
  o = { tx: '0xt8', block: 107 };
  e.go([sync(1, 0.01, o)]);
  is('an empty pool moves no price', e.peek(c).price === p0, e.peek(c).price);
  // read again after a stop: nothing counts twice
  const n = (await e.trades(c)).length;
  e.test.pools.get(pool).upTo = 107;
  o = { tx: '0xt6', block: 105 };
  e.go([sync(1.95e8, 16.6, o), swap(5e6, 0, 0, 0.4, A(9), o)]);
  is('nothing counts twice', (await e.trades(c)).length === n);
  e.test.coins.get(c).known = true;
  e.test.flush(true);
  const row = e.test.get(c);
  is('on the disk', !!row.id);
}
// ---- coins against something without a sure price, coins from before, strange data
{
  const e = await engine(),
    c = A(0xaaa, '7777'),
    l = born(c, A(1), 'X', 'X', 'x');
  l[3] = log(P, F.T.quote, wd(c) + wd('0x' + '9b'.repeat(20)));
  e.go([...l, trade('buy', c, A(2), 1e8, 1, 1e8)]);
  is('no price, no invented one', e.peek(c) === null && !(await e.board({ alone: true })).length);
  for (const x of [
    null,
    {},
    { topics: [] },
    { topics: [F.T.buy], data: '0x', address: P },
    { topics: [F.T.create], data: '0x' + 'f'.repeat(640), address: P, blockNumber: '0x1', logIndex: '0x0' },
    { ...born(c, A(1), 'X', 'X', 'x')[0], removed: true },
  ]) {
    let r;
    try {
      r = x && F.read(x);
    } catch (err) {
      r = err;
    }
    is('strange record ignored', !r || (r.kind === 'create' && typeof r.name === 'string'), String(r));
  }
  is(
    'only known places for text',
    F.place('https://ipfs.io/ipfs/bafkreieefzrbp2k3gietf67rpbin5fxaqehuvy4jx3g2ulb3n3ommobbsi') ===
      F.GATE + 'bafkreieefzrbp2k3gietf67rpbin5fxaqehuvy4jx3g2ulb3n3ommobbsi' &&
      F.place('http://10.0.0.1/x') === null &&
      F.place('javascript:alert(1)') === null &&
      F.place('file:///etc/passwd') === null,
  );
}
// ---- a quiet chain shows its coins only when somebody looks at that chain
{
  const e = await engine({ loose: true }),
    c = A(0xbbb, '7777');
  e.go([
    ...born(c, A(1), 'Quiet', 'QUIET', 'x', { t: NOW - 7200 }),
    trade('buy', c, A(2), 1e6, 0.01, 1e6, { t: NOW - 7200 }),
  ]);
  is('there when alone', (await e.board({ alone: true })).length === 1);
  is('not among all chains', (await e.board({})).length === 0);
  const q = await engine();
  q.go([
    ...born(c, A(1), 'Quiet', 'QUIET', 'x', { t: NOW - 7200 }),
    trade('buy', c, A(2), 1e6, 0.01, 1e6, { t: NOW - 7200 }),
  ]);
  is('a busy chain stays strict', (await q.board({ alone: true })).length === 0);
}
// ---- lists of several chains as one
{
  const k = (o, key) => Object.defineProperty(o, 'key', { value: key }),
    m = merge([[k({ a: 1 }, 90), k({ a: 2 }, 50)], [k({ a: 3 }, 70)], []], null, 2);
  is('sorted over chains', m.map((x) => x.a).join() === '1,3');
  is(
    'without a key by the number',
    merge([[{ progress: 10 }], [{ progress: 20 }]], KEY.climbing, 9)[0].progress === 20,
  );
}

if (process.argv[2] === 'live') {
  const usd = createUsd({ log: () => {} });
  await usd.start(['BNB', 'ETH', 'OKB', 'MON']);
  const all = usd.all();
  is('four prices, each from two places', Object.keys(all).length === 4, JSON.stringify(all));
  console.log('  prices', JSON.stringify(all));
  usd.stop();
  const base = process.argv[3] || 'https://unpaiddex.fun',
    get = async (p) => (await fetch(base + '/api' + p)).json();
  await Promise.all(
    Object.entries(CHAINS).map(async ([id, cfg]) => {
      // what our site says against the contract itself, asked at the same moment
      const a = asker(cfg.calls || cfg.rpc, () => {}),
        read = async (l) =>
          (l.length ? await a.many(l.map((c) => [cfg.portal, F.sel('getTokenV5(address)') + F.pad(c.mint)])) : []).map(
            F.state,
          ),
        list = async () => (await get(`/board?chain=${id}&limit=30`)).coins;
      const same = (c, s) =>
        s?.status === 1 &&
        (Math.abs((s.money / F.curve.needs(s)) * 100 - c.progress) < 0.2 ||
          near((s.money / F.curve.needs(s)) * 100, c.progress, 0.01)) &&
        (c.quote !== cfg.money || near(c.mcap, s.pq * 1e9 * all[cfg.money], 0.012));
      const l = await list(),
        first = await read(l),
        off = l.filter((c, i) => !same(c, first[i]));
      let wrong = off;
      if (off.length) {
        // a coin that is traded this very second: our number has to be one the contract had in the seconds before
        const had = [first.filter((_, i) => off.includes(l[i]))];
        for (let i = 0; i < 6; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          had.push(await read(off));
        }
        const now = await Promise.all(off.map((c) => get('/coin/' + c.mint).catch(() => null)));
        wrong = off.filter((_, i) => now[i] && now[i].stage === 'curve' && !had.some((h) => same(now[i], h[i])));
      }
      is(`${id}: same as the contract`, !wrong.length, wrong.map((c) => c.mint).join(' '));
      const st = (await get('/status')).chains[id];
      is(`${id}: live`, st?.live);
      console.log(
        `  ${id}: ${l.length} coins compared, ${off.length} moved in that second, ${wrong.length} wrong; ${st?.coins} coins, ${st?.dexes} dexes, bonded ${st?.bonded24h}`,
      );
    }),
  );
}
console.log(`chains: ${ok} right, ${bad} wrong`);
process.exit(bad ? 1 : 0);
