// Tests of the engine without a network: real logs recorded on 26 December 2026, sums done by hand, and three attacks.
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import bs58 from 'bs58';
import * as P from '../server/engine/pump.mjs';
import { create } from '../server/engine/index.mjs';
import { Table, bigger } from '../server/engine/table.mjs';
import { clean, grab, link, picture, places, publicIp, sortLinks } from '../server/engine/meta.mjs';
let ok = 0,
  bad = 0;
const is = (name, v, more = '') => {
    v ? ok++ : bad++;
    console.log((v ? '  ok   ' : '  BAD  ') + name + (v ? '' : ' ' + more));
  },
  near = (a, b, e = 1e-6) => Math.abs(a - b) <= Math.abs(b) * e;
const dir = mkdtempSync(join(tmpdir(), 'unpaid-')),
  db = new DatabaseSync(join(dir, 't.db')),
  settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url))),
  quiet = () => {};
const key = (n) => bs58.encode(Buffer.alloc(32, n)),
  rec = JSON.parse(gunzipSync(readFileSync(new URL('./fixture/engine-logs.json.gz', import.meta.url))));

console.log('Reading real logs');
{
  let tr = 0,
    cr = 0,
    broken = 0,
    chain = 0,
    same = 0;
  const last = new Map();
  for (const x of rec)
    for (const e of P.parseLogs(x.logs)) {
      if (e.kind === 'create') {
        cr++;
        if (!e.name || !(e.supply >= 1e15) || !/^https?:|^ipfs:/.test(e.uri)) broken++;
      }
      if (e.kind !== 'trade') continue;
      tr++;
      if (
        !(e.tokens >= 0) ||
        !(e.vQuote > 0) ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(e.user) ||
        Math.abs(e.t - rec[0].t) > 600
      )
        broken++;
      const k = e.mint || e.pool,
        p = last.get(k);
      if (p) {
        chain++;
        const was = e.where === 'pool' ? e.before[0] : e.vToken + (e.buy ? e.tokens : -e.tokens);
        if (Math.abs(was - p) < 2) same++;
      }
      last.set(k, e.vToken);
    }
  is(`${tr} trades and ${cr} new coins read, none broken`, tr > 200 && cr > 0 && !broken, `${tr} ${cr} ${broken}`);
  is(`reserves of one trade lead to the next (${same} of ${chain})`, same / chain > 0.9, `${same}/${chain}`);
}
console.log('Candles and windows');
{
  const t = new Table(50);
  t.add(1, 10, 5, 1, 0);
  t.add(1, 14, 5, 1, 0);
  t.add(1, 9, 5, 0, 1);
  t.add(3, 11, 1, 1, 0);
  t.add(2, 99, 9, 1, 0);
  is(
    'one candle: open 10, high 14, low 9, close 9, money 15',
    JSON.stringify(t.rows()[0]) === '[1,10,14,9,9,15,2,1]',
    JSON.stringify(t.rows()),
  );
  is('the next one opens where the last one closed', t.rows()[1][1] === 9 && t.rows()[1][3] === 9);
  is('a late trade for a minute that is gone changes nothing', t.n === 2);
  is('sum and look-back', t.sum(2, 5) === 1 && t.close(2) === 9 && t.close(0) === null);
  const b = bigger(
    [
      [0, 1, 3, 1, 2, 10],
      [1, 2, 9, 2, 5, 10],
      [5, 5, 5, 4, 4, 1],
    ],
    5,
  );
  is(
    'bigger candles',
    JSON.stringify(b.map((x) => x.slice(0, 6))) === '[[0,1,9,1,5,20],[5,5,5,4,4,1]]',
    JSON.stringify(b),
  );
  for (let i = 10; i < 500; i++) t.add(i, 1, 1, 1, 0);
  is('a coin never keeps more rows than allowed', t.n <= 50);
  const n = t.n;
  t.before([[0, 1, 1, 1, 1, 1, 0, 0]]);
  is('older rows go in front', t.n === n + 1 && t.a[0] === 0);
}

// ---- hand-made transactions with the real byte layout
const u64 = (n) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(Math.max(0, Math.round(n))));
    return b;
  },
  k32 = (k) => Buffer.from(bs58.decode(k)),
  str = (s) => {
    const b = Buffer.from(s),
      l = Buffer.alloc(4);
    l.writeUInt32LE(b.length);
    return Buffer.concat([l, b]);
  },
  hex = (h) => Buffer.from(h, 'hex'),
  one = Buffer.from([1]),
  nul = Buffer.from([0]);
const start = Math.floor(Date.now() / 1000) - 420;
const make = (mint, who, t, sym = 'TEST') =>
  Buffer.concat([
    hex('1b72a94ddeeb6376'),
    str('Test coin'),
    str(sym),
    str('https://example.com/a.json'),
    k32(mint),
    k32(P.curveOf(mint)),
    k32(who),
    k32(who),
    u64(t),
    u64(1073e12),
    u64(30e9),
    u64(793.1e12),
    u64(1e15),
    k32(P.TOKEN22),
    nul,
    nul,
    k32(P.NOKEY),
    u64(30e9),
  ]);
const trade = (mint, who, buy, sol, vs, vt, t) =>
  Buffer.concat([
    hex('bddb7fd34ee661ee'),
    k32(mint),
    u64(sol),
    u64(1e13),
    buy ? one : nul,
    k32(who),
    u64(t),
    u64(vs),
    u64(vt),
    u64(vs - 30e9),
    u64(vt - 279.9e12),
    k32(key(9)),
    u64(95),
    u64(1),
    k32(key(1)),
    u64(30),
    u64(1),
    nul,
    u64(0),
    u64(0),
    u64(0),
    u64(0),
    str('buy'),
    nul,
    u64(0),
    u64(0),
    u64(0),
    u64(0),
    Buffer.alloc(4),
    k32(P.NOKEY),
    u64(sol),
    u64(vs),
    u64(vs - 30e9),
  ]);
const run = (prog, ...d) => [
  `Program ${prog} invoke [1]`,
  ...d.map((b) => 'Program data: ' + b.toString('base64')),
  `Program ${prog} success`,
];
const eng = async () => {
  const e = await create({ settings, dataDir: dir, db, log: quiet, offline: true });
  e.test.sol.set(100);
  e.test.sol.get = () => 100;
  return e;
};
let e = await eng(),
  n = 0;
const tx = (...l) => e.test.onTx('sig' + n++, l.flat(), 1),
  M = key(21),
  dev = key(1),
  K = 30e9 * 1073e12;
{
  console.log('A coin from birth to the bond');
  let opened = 0,
    ticks = [];
  e.on('open', (c) => opened++);
  e.on('tick', (l) => ticks.push(...l));
  tx(run(P.PUMP, make(M, dev, start)));
  let c = await e.coin(M);
  is('born: market value 28 SOL = $2.8K at $100', near(c.mcap, (30 / 1073e6) * 1e9 * 100, 1e-3), c.mcap);
  is(
    'progress 0, the whole way still missing (85 SOL = $8.5K)',
    c.progress === 0 && near(c.toBondUsd, 8500.5, 1e-3),
    c.toBondUsd,
  );
  tx(run(P.PUMP, trade(M, key(30), true, 10e9, 40e9, K / 40e9, start + 60)));
  c = await e.coin(M);
  const p = (40e9 / (K / 40e9)) * 1e-9 * 100 * 1e6;
  is('after a buy the price is the one of the curve', near(c.price, p), c.price + ' ' + p);
  is(
    'progress is what the curve really sold',
    near(c.progress, (1 - (K / 40e9 - 279.9e12) / 793.1e12) * 100, 1e-2),
    c.progress,
  );
  tx(run(P.PUMP, trade(M, dev, false, 5e9, 35e9, K / 35e9, start + 120)));
  c = await e.coin(M);
  is('the creator sold: seen', c.creatorSold > 0);
  is(
    'money of the last hour: 15 SOL = $1500, 2 traders',
    (await e.candles(M, '1m')).reduce((a, r) => a + r[5], 0) === 1500,
  );
  is('trades newest first', (await e.trades(M, 5)).map((t) => t.side).join() === 'sell,buy');
  console.log('Attacks');
  const before = await e.coin(M);
  tx([
    `Program ${key(66)} invoke [1]`,
    'Program data: ' + trade(M, key(5), true, 1e12, 9e14, 1e12, start + 130).toString('base64'),
    `Program ${key(66)} success`,
  ]);
  is(
    'another program prints a fake trade: nothing happens',
    (await e.coin(M)).price === before.price && (await e.trades(M)).length === 2,
  );
  tx([
    `Program ${key(66)} invoke [1]`,
    `Program ${P.PUMP} invoke [2]`,
    `Program ${P.PUMP} success`,
    'Program data: ' + trade(M, key(5), true, 1e12, 9e14, 1e12, start + 130).toString('base64'),
    `Program ${key(66)} success`,
  ]);
  is('also when it calls pump first', (await e.trades(M)).length === 2);
  tx([
    `Program ${key(66)} invoke [1]`,
    `Program log: Program ${P.PUMP} invoke [1]`,
    'Program data: ' + trade(M, key(5), true, 1e12, 9e14, 1e12, start + 130).toString('base64'),
  ]);
  is("also when it writes pump's name into a message", (await e.trades(M)).length === 2);
  tx([
    `Program ${P.PUMP} invoke [1]`,
    'Log truncated',
    'Program data: ' + trade(M, key(5), true, 1e12, 9e14, 1e12, start + 130).toString('base64'),
  ]);
  is('nothing is read after logs were cut off', (await e.trades(M)).length === 2);
  tx(
    run(
      P.PUMP,
      trade(M, key(6), true, 500e9, 535e9, K / 535e9, start + 200),
      trade(M, key(6), false, 500e9, 35e9, K / 35e9, start + 200),
    ),
  );
  const cs = await e.candles(M, '1m'),
    hi = Math.max(...cs.map((r) => r[2]));
  is('pump and dump inside one transaction leaves no fake candle', near(hi, p), hi + ' ' + p);
  const pool = P.poolOf(M),
    fakePool = key(77);
  e.test.setPool(fakePool, false);
  const swap = (pl, base, quote, amt, t) =>
    Buffer.concat([
      hex('3e2f370aa503dc2a'),
      u64(t),
      u64(1),
      u64(0),
      u64(0),
      u64(0),
      u64(base),
      u64(quote),
      u64(amt),
      u64(0),
      u64(0),
      u64(0),
      u64(0),
      u64(amt),
      u64(amt),
      k32(pl),
      k32(key(31)),
      k32(key(1)),
      k32(key(1)),
      k32(key(1)),
      k32(key(1)),
      k32(dev),
      u64(0),
      u64(0),
      u64(0),
      u64(0),
      u64(0),
      u64(0),
      Buffer.alloc(16),
      nul,
      u64(1e15),
    ]);
  tx(run(P.AMM, swap(fakePool, 1e6, 1e15, 1, start + 210)));
  is('a pool somebody else made for the coin does not count', near((await e.coin(M)).price, before.price));
  is(
    'a coin with a broken event does not stop the engine',
    (() => {
      try {
        tx(run(P.PUMP, Buffer.from('bddb7fd34ee661ee0102', 'hex'), Buffer.alloc(500, 7)));
        return true;
      } catch {
        return false;
      }
    })(),
  );
  console.log('The bond');
  tx(
    run(
      P.PUMP,
      Buffer.concat([hex('5f72619cd42e9808'), k32(key(6)), k32(M), k32(P.curveOf(M)), u64(start + 300), k32(P.NOKEY)]),
    ),
  );
  c = await e.coin(M);
  is(
    'curve full, pool not there yet: 100 %, nothing missing, no dex yet',
    c.progress === 100 && c.toBondUsd === 0 && !c.dex && !opened,
  );
  const moved = Buffer.concat([
    hex('bde95db95c94ea94'),
    k32(key(6)),
    k32(M),
    u64(206.9e12),
    u64(85e9),
    u64(0),
    k32(P.curveOf(M)),
    u64(start + 310),
    k32(pool),
    k32(P.NOKEY),
  ]);
  tx(run(P.PUMP, moved));
  tx(run(P.PUMP, moved));
  c = await e.coin(M);
  is(
    'moved to its pool: the dex opens, once, with the time from the chain',
    c.dex && opened === 1 && c.dexAt === (start + 310) * 1000,
    `${opened} ${c.dexAt}`,
  );
  tx(run(P.AMM, swap(pool, 206.9e12, 85e9, 1e9, start + 400)));
  c = await e.coin(M);
  is(
    'price now comes from the pool',
    c.stage === 'pool' && near(c.price, (84e9 / 206.9e12) * 1e-9 * 100 * 1e6, 1e-5),
    c.price,
  );
  is('money in the pool: both sides', near(c.liq, 84 * 100 * 2, 1e-3), c.liq);
  const second = key(78),
    liar = key(79),
    sum = async () => (await e.candles(M, '1h')).reduce((a, r) => a + r[5], 0),
    tr = async () => (await e.trades(M, 100)).length;
  e.test.setPool(second, { m: M, q: P.WSOL, c: false });
  e.test.setPool(liar, { m: M, q: P.WSOL, c: false });
  let v = await sum(),
    k = await tr();
  tx(run(P.AMM, swap(liar, 1e12, 900e9, 50e9, start + 402)));
  is(
    'a rich second pool with a made-up price: no price, no volume, no trade',
    near((await e.coin(M)).price, c.price) && (await sum()) === v && (await tr()) === k,
  );
  tx(run(P.AMM, swap(second, 103.45e12, 42e9, 1e9, start + 403)));
  is(
    'an honest second pool: its trade and money count, the price stays with the main one',
    (await tr()) === k + 1 &&
      near(await sum(), v + 100, 1e-6) &&
      near((await e.coin(M)).price, c.price) &&
      (await e.coin(M)).liq > c.liq,
    `${await sum()} ${v} ${(await e.coin(M)).liq}`,
  );
  const back = key(80);
  e.test.setPool(back, { m: M, q: P.WSOL, c: false, r: true });
  v = await sum();
  tx(run(P.AMM, swap(back, 42e9, 103.45e12, 1e12, start + 403).fill(u64(2e9), 16, 24)));
  const lt = (await e.trades(M, 1))[0];
  is(
    'a pool built the other way round: selling SOL there is buying the coin',
    lt.side === 'buy' &&
      near(lt.quote, 2) &&
      near(lt.tokens, 1e6) &&
      near(await sum(), v + 200, 1e-6) &&
      near((await e.coin(M)).price, c.price),
    JSON.stringify(lt),
  );
  tx(run(P.AMM, swap(second, 413.8e12, 170e9, 1e9, start + 404)));
  const c2 = await e.coin(M);
  is(
    'when it holds more money than the first one, it leads',
    near(c2.price, (169e9 / 413.8e12) * 1e-9 * 100 * 1e6, 1e-5),
    c2.price,
  );
  tx(run(P.AMM, swap(pool, 206.9e12, 300e9, 86e9, start + 405)));
  c = await e.coin(M);
  tx(run(P.AMM, swap(pool, 206.9e12, 0.02e9, 0, start + 410)));
  is('an emptied pool does not make a price', near((await e.coin(M)).price, c.price));
  e.test.tick();
  is(
    'the page gets the change',
    ticks.some((x) => x.mint === M && x.dex),
  );
  is('search by ticker and by address', (await e.search('$test'))[0]?.mint === M && (await e.search(M))[0]?.mint === M);
  is(
    'creator: 1 coin, 1 bonded',
    c.creatorStats.coins === 1 && c.creatorStats.bonded === 1,
    JSON.stringify(c.creatorStats),
  );
  e.test.know(e.test.coins.get(M));
  console.log('Progress and value fit together, volume and traders too');
  {
    const X = key(41),
      Y = key(42),
      inClimb = async (m) =>
        (await e.board({ list: 'climbing', sort: 'progress', limit: 199 })).some((c) => c.mint === m);
    tx(run(P.PUMP, make(X, key(43), start + 300)));
    tx(run(P.PUMP, make(Y, key(43), start + 300)));
    tx(run(P.PUMP, trade(Y, key(44), true, 60e9, 90e9, K / 90e9, start + 380)));
    for (const m of [X, Y]) {
      const c = e.test.coins.get(m);
      c.meta = 2;
    }
    is(
      'a normal coin near the bond is climbing',
      (await inClimb(Y)) && (await e.coin(Y)).toBondUsd > 0,
      JSON.stringify([(await e.coin(Y)).progress, (await e.coin(Y)).toBondUsd]),
    );
    e.test.coins.get(X).mayhem = true;
    tx(run(P.PUMP, trade(X, key(44), false, 1e9, 35e9, 300e12, start + 381)));
    let x = await e.coin(X);
    is(
      '97 % sold but worth a third of what the curve says: not climbing, missing money unknown',
      x.progress > 97 && x.toBondUsd === null && !(await inClimb(X)),
      JSON.stringify([x.progress, x.toBondUsd, x.mcap]),
    );
    e.test.coins.get(X).full = true;
    x = await e.coin(X);
    is(
      'the same when its curve is sold out (SexyS)',
      x.progress === 100 && x.toBondUsd === null && !(await inClimb(X)),
    );
    tx(run(P.PUMP, trade(X, key(45), true, 1e9, 200e9, 1000e12, start + 382)));
    is('and when it is worth six times too much', !(await inClimb(X)));
    is(
      'the count of climbing coins is the same as the list',
      (await e.status()).climbing === (await e.board({ list: 'climbing', limit: 199 })).length,
    );
    const one = await e.coin(Y);
    is(
      'volume and traders come from the same trades',
      one.vol1h === 6000 && one.traders1h === 1 && one.buys1h === 1,
      JSON.stringify([one.vol1h, one.traders1h, one.buys1h]),
    );
    // the program is killed without a goodbye: a second one opens the same file
    const a = await e.coin(M),
      full = Math.round(
        (await e.candles(M, '1m'))
          .filter((r) => r[0] < Math.floor(Date.now() / 60e3) * 60)
          .reduce((v, r) => v + r[5], 0),
      );
    e.test.flush(false);
    const e2 = await eng(),
      b = await e2.coin(M);
    is(
      'killed hard: all traders and every whole minute of volume are still there, only the running minute is gone',
      a.traders1h > 1 && b.traders1h === a.traders1h && full > 0 && b.vol1h === full,
      JSON.stringify([a.traders1h, b.traders1h, a.vol1h, b.vol1h]),
    );
    await e2.stop();
    db.prepare('DELETE FROM eng_users').run();
    const e3 = await eng(),
      d = await e3.coin(M);
    is(
      'list of traders lost: unknown, not 0',
      d.vol1h > 0 && d.traders1h === null,
      JSON.stringify([d.vol1h, d.traders1h]),
    );
    await e3.stop();
    e.test.coins.get(M).savedTo = 0;
    e.test.flush(true);
  }
  console.log('Restart');
  const was = await e.coin(M),
    wasC = await e.candles(M, '5m');
  await e.stop();
  e = await eng();
  const now = await e.coin(M);
  is('dex, price and time of the bond are still there', now?.dex && now.dexAt === was.dexAt && now.price === was.price);
  is(
    'candles and trades too',
    JSON.stringify(await e.candles(M, '5m')) === JSON.stringify(wasC) && (await e.trades(M)).length > 2,
    JSON.stringify([await e.candles(M, '5m'), wasC]),
  );
  is('creator numbers too', now.creatorStats.bonded === 1 && now.creatorStats.coins === 1);
  await e.stop();
}
console.log('Things strangers write');
{
  is(
    'invisible and turning letters are gone',
    clean('A\u202EB\u200BC\u0000D\u{E0041}', 20) === 'ABC D',
    clean('A\u202EB\u200BC\u0000D\u{E0041}', 20),
  );
  is('long names are cut', [...clean('x'.repeat(5000), 20)].length === 20);
  is('not a text is nothing', clean({ a: 1 }, 5) === null && clean('  ', 5) === null);
  is(
    'only web links',
    link('javascript:alert(1)') === null &&
      link('data:text/html,x') === null &&
      link('https://a@b.com') === null &&
      link('example.com/x') === 'https://example.com/x',
  );
  const l = sortLinks({ twitter: 'https://twitter.com/abc', telegram: '@abcde', website: 'https://x.com.evil.io/' });
  is(
    'links land in the right place',
    l.x.includes('twitter.com') && l.tg === 'https://t.me/abcde' && l.web.includes('evil.io'),
  );
  is(
    'own network cannot be reached',
    [
      '127.0.0.1',
      '10.0.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      '::ffff:127.0.0.1',
      'fd00::1',
      '100.64.0.1',
    ].every((i) => !publicIp(i)) && publicIp('1.1.1.1'),
  );
  const no = (u) =>
    grab(u, { max: 1000, ms: 3000 }).then(
      () => false,
      () => true,
    );
  is(
    'not by number, by name, by port or without https',
    (
      await Promise.all(
        [
          'https://127.0.0.1/',
          'https://localhost/',
          'http://example.com/',
          'https://example.com:8080/',
          'https://[::1]/',
          'https://2130706433/',
          'file:///etc/passwd',
        ].map(no),
      )
    ).every(Boolean),
  );
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>1</script></svg>');
  is(
    'no svg pictures',
    await picture(svg).then(
      () => false,
      () => true,
    ),
  );
  is(
    'rubbish is no picture',
    await picture(Buffer.alloc(999, 1)).then(
      () => false,
      () => true,
    ),
  );
  is(
    'odd addresses give no place to look',
    places('javascript:1').length === 0 &&
      places('ipfs://bafkreid573pw2zzkyv6yujxwacqwad7owa4u33bafkreid573pw2zz')[0].startsWith('https://'),
  );
}
console.log('The stream');
{
  // two servers on this computer: the first one falls further and further behind, but never goes silent
  const { WebSocketServer } = await import('ws'),
    { createStream } = await import('../server/engine/stream.mjs'),
    t0 = Date.now(),
    slotNow = () => 1000 + Math.floor((Date.now() - t0) / 400);
  const serve = (slot) =>
    new Promise((done) => {
      const w = new WebSocketServer({ port: 0, host: '127.0.0.1' }, () => done(w));
      let n = 0;
      w.on('connection', (c) => {
        const t = setInterval(
          () =>
            c.send(
              JSON.stringify({
                method: 'logsNotification',
                params: {
                  result: {
                    context: { slot: slot() },
                    value: { signature: w.address().port + '-' + n++, err: null, logs: [] },
                  },
                },
              }),
            ),
          100,
        );
        c.on('close', () => clearInterval(t));
      });
    });
  const A = await serve(() => slotNow() - 150),
    B = await serve(slotNow),
    url = (w) => 'ws://127.0.0.1:' + w.address().port,
    got = [],
    said = [];
  let newest = 0,
    gap = 0;
  const st = createStream([url(A), url(B)], {
    onTx: (sg, l, slot) => {
      got.push([sg.startsWith(String(A.address().port)) ? 'A' : 'B', slot]);
      newest = Math.max(newest, slot);
    },
    late: () => (newest ? (slotNow() - newest) * 400 : 0),
    onGap: (ms) => {
      gap = ms;
    },
    log: (...x) => said.push(x.join(' ')),
  });
  const until = Date.now() + 14e3;
  while (!got.some((g) => g[0] === 'B') && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 1500));
  const i = got.findIndex((g) => g[0] === 'B');
  is(
    '60 s behind but not silent: the other server takes over',
    i > 0 && gap > 5e4 && said.some((x) => x.includes('too slow')),
    said.join(' | '),
  );
  is(
    'old and new trades are never mixed',
    i > 0 && got.slice(i).every((g) => g[0] === 'B'),
    got.slice(i, i + 6).join(' '),
  );
  st.stop();
  const one = [],
    st1 = createStream([url(B)], { onTx: (sg, l, slot) => one.push(slot), late: () => 0, log: () => {} });
  await new Promise((r) => setTimeout(r, 1500));
  is('one good source alone just runs', one.length > 5);
  st1.stop();
  for (const w of [A, B]) {
    for (const c of w.clients) c.terminate();
    w.close();
  }
}
db.close();
try {
  rmSync(dir, { recursive: true });
} catch {}
console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
