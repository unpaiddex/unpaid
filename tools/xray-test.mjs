// Checks for the X-ray (who bought first, who is still in). node tools/xray-test.mjs             (no internet, made-up trades)
//                                                           node tools/xray-test.mjs live [url]  (real coins against the chains themselves, 1 to 2 minutes)
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bs58 from 'bs58';
import * as P from '../server/engine/pump.mjs';
import * as X from '../server/engine/first.mjs';
import * as F from '../server/chains/flap.mjs';
import { CHAINS } from '../server/chains/list.mjs';
import { asker } from '../server/chains/ask.mjs';
import { create as solana } from '../server/engine/index.mjs';
import { create as other } from '../server/chains/engine.mjs';
import { isIn, pack, part, sums, headline, after } from '../site/js/xray-pack.js';
import { xrayPicture } from '../server/card/index.mjs';
let ok = 0,
  bad = 0;
const is = (w, v, more = '') => {
    v ? ok++ : bad++;
    if (!v) console.log('  WRONG', w, more);
  },
  near = (a, b, r = 1e-6) => Math.abs(a - b) <= Math.abs(b) * r + 1e-9,
  live = process.argv[2] === 'live',
  wait = (ms) => new Promise((r) => setTimeout(r, ms));

if (!live) {
  // ---- the list itself
  {
    const x = X.begin(100);
    X.note(x, 'dev', true, 5, 100, 50, 1);
    X.note(x, 'a', true, 5, 100, 10, 2);
    X.note(x, 'c', true, 7, 104, 30, null);
    X.note(x, 'b', true, 6, 102, 20, 3);
    is('a buy that arrives late stands where its block says', x.w.join() === 'dev,a,b,c', x.w);
    X.note(x, 'a', true, 9, 110, 5, 1);
    X.note(x, 'a', false, 9, 111, 4, 1);
    X.note(x, 'z', false, 9, 111, 4, 1);
    let a = X.row(x, 1);
    is(
      'bought twice, sold once',
      a.got === 15 && a.usd === 3 && a.net === 11 && a.sold && a.block === 0,
      JSON.stringify(a),
    );
    X.note(x, 'a', true, 9, 112, 20, 9);
    a = X.row(x, 1);
    is('buying again after a sale is not more bought', a.got === 15 && a.usd === 3 && a.net === 31, JSON.stringify(a));
    is('who only sells is no buyer', !x.w.includes('z'));
    is('price not known stays unknown', X.row(x, 3).usd === null);
    X.note(x, 'c', true, 9, 112, 1, 5);
    is('half known is not known', X.row(x, 3).usd === null);
    for (let i = 0; i < 60; i++) X.note(x, 'w' + i, true, 10, 120 + i, 1, 1);
    is('never more than 30', x.w.length === 30 && x.n.length === 30 * X.N);
    X.note(x, 'late', true, 6, 103, 7, 1);
    is(
      'a late one from an early block pushes out the last',
      x.w[3] === 'late' && x.w.length === 30 && x.w.at(-1) === 'w24',
      x.w.join(),
    );
    const same = X.load(X.save(x));
    is('saved and back', JSON.stringify([same.w, same.n, same.s]) === JSON.stringify([x.w, x.n, x.s]));
    is('broken data gives nothing', X.load('{') === null && X.load('[1,["a"],[1,2]]') === null);
    const y = X.begin(1);
    X.note(y, 'a', true, 1, 1, 5, 1);
    X.stop(y);
    X.note(y, 'b', true, 2, 2, 5, 1);
    X.note(y, 'a', false, 2, 2, 2, 1);
    is('after a gap nobody new, but the known ones go on', y.w.length === 1 && X.row(y, 0).net === 3);
    X.stop(x);
    is('a full list has no gap', !x.end);
    is(
      'nothing bought: nothing written',
      !X.note(X.begin(1), 'a', true, 1, 1, 0, 1) && !X.note(null, 'a', true, 1, 1, 1, 1),
    );
  }
  // ---- Solana: made-up trades with the real byte layout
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
    nul = Buffer.from([0]),
    key = (n) => bs58.encode(Buffer.alloc(32, n)),
    T = Math.floor(Date.now() / 1000) - 300;
  const make = (mint, who, t) =>
    Buffer.concat([
      hex('1b72a94ddeeb6376'),
      str('Test coin'),
      str('RAY'),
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
  const trade = (mint, who, buy, coins, sol, t, vs = 40e9, vt = (30e9 * 1073e12) / 40e9) =>
    Buffer.concat([
      hex('bddb7fd34ee661ee'),
      k32(mint),
      u64(sol * 1e9),
      u64(coins * 1e6),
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
      u64(sol * 1e9),
      u64(vs),
      u64(vs - 30e9),
    ]);
  const run = (...d) => [
      `Program ${P.PUMP} invoke [1]`,
      ...d.map((b) => 'Program data: ' + b.toString('base64')),
      `Program ${P.PUMP} success`,
    ],
    dir = mkdtempSync(join(tmpdir(), 'xray-')),
    db = new DatabaseSync(join(dir, 't.db')),
    settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url)));
  const start = async () => {
    const e = await solana({ settings, dataDir: dir, db, log: () => {}, offline: true });
    e.test.sol.get = () => 100;
    return e;
  };
  let e = await start(),
    n = 0;
  const tx = (slot, ...d) => e.test.onTx('s' + n++, run(...d), slot),
    M = key(21),
    dev = key(1),
    A = key(31),
    B = key(32),
    Cc = key(33);
  is('a coin nobody knows', (await e.xray(key(99))) === null);
  tx(500, make(M, dev, T), trade(M, dev, true, 2e7, 0.6, T));
  tx(500, trade(M, A, true, 1e7, 0.3, T));
  tx(503, trade(M, B, true, 4e6, 0.15, T + 1));
  tx(510, trade(M, Cc, true, 1e6, 0.05, T + 4));
  let d = await e.xray(M);
  is(
    'four buyers in their order',
    d.state === 'ok' && d.list.map((x) => x.w).join() === [dev, A, B, Cc].join(),
    JSON.stringify(d),
  );
  is('the creator is named', d.list[0].who === 'creator' && !d.list[1].who);
  is('the launch block', d.list.map((x) => x.block).join() === '0,0,3,10');
  is('dollars paid', near(d.list[1].usd, 30) && near(d.list[1].pct, 1));
  is('more can come', d.open === true && !d.read);
  tx(520, trade(M, A, false, 4e6, 0.1, T + 9));
  tx(521, trade(M, B, false, 4e6, 0.1, T + 9));
  d = await e.xray(M);
  is('sold a part, sold all', near(d.list[1].now, 6e6) && d.list[2].now === 0, JSON.stringify(d.list));
  is('not from the chain: it says so', d.chain === false);
  let t = sums(d);
  is(
    'three of four still in',
    t.in === 3 && t.n === 4 && t.same === 2 && near(t.samePct, 3) && near(t.top, 3.5),
    JSON.stringify(t),
  );
  is('green share of a part sale', near(part(d.list[1]), 0.6) && part(d.list[2]) === 0);
  for (const c of e.test.coins.values()) c.known = true;
  e.keep(M);
  e.test.flush(true);
  e = await start();
  d = await e.xray(M);
  is(
    'back after a restart, the same people',
    d.state === 'ok' && d.list.length === 4 && near(d.list[1].now, 6e6),
    JSON.stringify(d).slice(0, 200),
  );
  is('after a restart nobody new is added', d.open === false);
  tx(600, trade(M, key(40), true, 1e6, 0.05, T + 60));
  tx(601, trade(M, A, false, 6e6, 0.2, T + 61));
  d = await e.xray(M);
  is('somebody new stays out, a sale still counts', d.list.length === 4 && d.list[1].now === 0);
  const M2 = key(22);
  tx(700, make(M2, dev, T + 70));
  for (let i = 0; i < 40; i++)
    tx(701 + i, trade(M2, bs58.encode(Buffer.alloc(32, 100 + i)), true, 1e6, 0.05, T + 71 + i));
  e.test.gap();
  d = await e.xray(M2);
  is(
    'thirty, then full; a gap later changes nothing',
    d.list.length === 30 && d.open === false && d.list.at(-1).block === 30,
  );
  for (const c of e.test.coins.values()) c.known = true;
  e.keep(M2);
  e.test.flush(true);
  e = await start();
  d = await e.xray(M2);
  is('a full list survives a restart', d.list.length === 30 && d.list[0].block === 1);
  {
    const Q = key(26);
    tx(790, make(Q, dev, T + 90), trade(Q, P.BOT, true, 5e6, 0.1, T + 90), trade(Q, A, true, 1e6, 0.1, T + 90));
    is("pump.fun's own bot is no buyer", (await e.xray(Q)).list.map((x) => x.w).join() === A);
  }
  {
    // half of the coins burned later: what was bought at the launch stays the same share
    const x = X.begin(5);
    X.note(x, 'a', true, 1, 5, 2e7, 1);
    const c = { mint: 'm', x: X.load(X.save(x)), dex: false, creator: null };
    const d = await X.createXray({
      open: async () => c,
      hold: async () => Object.assign([2e7], { supply: 5e8 }),
      supply: () => 1e9,
      log() {},
    })('m');
    is(
      'bought 2 %, holds 4 % after half was burned',
      near(d.list[0].pct, 2) && near(d.list[0].nowPct, 4) && near(d.topPct, 2) && near(d.samePct, 2) && d.made === 1e9,
      JSON.stringify(d),
    );
  }
  {
    // the same coins, sold and bought again and again: no share may pass 100 %
    const Q = key(27);
    tx(795, make(Q, dev, T + 95));
    for (let i = 0; i < 12; i++) {
      const w = key(50 + (i % 6));
      tx(796 + i * 2, trade(Q, w, true, 6e8, 20, T + 95 + i));
      tx(797 + i * 2, trade(Q, w, false, i === 11 ? 1e8 : 6e8, 20, T + 95 + i));
    }
    const q = await e.xray(Q),
      t = sums(q);
    is(
      'bought 7.2 billion of 1 billion coins: at most 60 % at one time',
      near(t.top, 60) && near(t.hold, 50) && q.list.length === 6,
      JSON.stringify(t),
    );
    is(
      'no share over 100 %',
      q.list.every((x) => x.pct <= 100 && x.nowPct <= 100) &&
        [t.top, t.hold, t.locked, t.samePct].every((v) => v <= 100),
    );
    is(
      'each one bought 60 %, not 120 %',
      q.list.every((x) => near(x.pct, 60)),
      JSON.stringify(q.list.map((x) => x.pct)),
    );
    const R = key(28);
    tx(850, make(R, dev, T + 96), trade(R, A, true, 1e8, 5, T + 96));
    tx(850, trade(R, B, true, 5e7, 5, T + 96));
    tx(860, trade(R, A, true, 2e8, 5, T + 99));
    const z = sums(await e.xray(R));
    is(
      'later buying does not count for the launch block',
      z.same === 2 && near(z.samePct, 15) && near(z.top, 35),
      JSON.stringify(z),
    );
    for (const c of e.test.coins.values()) c.known = true;
    e.keep(R);
    e.test.flush(true);
    e = await start();
    const y = sums(await e.xray(R));
    is('these sums survive a restart', near(y.samePct, 15) && near(y.top, 35), JSON.stringify(y));
  }
  {
    // three buyers in one transaction, and Solana cut its messages off after the second
    const Q = key(29),
      body = (u, n) => trade(Q, u, true, n, 0.1, T + 97),
      lines = (l) => [`Program ${P.PUMP} invoke [1]`, ...l.map((b) => 'Program data: ' + b.toString('base64'))],
      whole = {
        transaction: { message: { accountKeys: ['x', P.PUMP, 'fake'] } },
        meta: {
          logMessages: [...lines([body(A, 1e6), body(B, 2e6)]), 'Log truncated'],
          innerInstructions: [
            {
              index: 0,
              instructions: [body(A, 1e6), body(B, 2e6), body(key(61), 3e6)].map((b) => ({
                programIdIndex: 1,
                data: bs58.encode(Buffer.concat([hex('e445a52e51cb9a1d'), b])),
              })),
            },
            {
              index: 1,
              instructions: [
                { programIdIndex: 2, data: bs58.encode(Buffer.concat([hex('e445a52e51cb9a1d'), body(key(62), 3e6)])) },
              ],
            },
          ],
        },
      };
    is(
      'the whole transaction has all three, and only what pump.fun itself said',
      P.parseLogs(whole.meta.logMessages).length === 2 &&
        P.parseTx(whole)
          .map((x) => x.user)
          .join() === [A, B, key(61)].join(),
      JSON.stringify(P.parseTx(whole).map((x) => x.user)),
    );
    tx(870, make(Q, dev, T + 97), body(A, 1e6), body(B, 2e6));
    tx(872, body(key(63), 1e6));
    const now = Date.now();
    e.test.addCut(P.parseLogs(whole.meta.logMessages), whole, 870, now);
    let q = await e.xray(Q);
    is(
      'the one that was cut off is added in its place, nobody twice',
      q.list.map((x) => x.w).join() === [A, B, key(61), key(63)].join() &&
        near(q.samePct, 0.6) &&
        q.list[0].got === 1e6,
      JSON.stringify(q),
    );
    const cut = {
      ...whole,
      meta: {
        ...whole.meta,
        innerInstructions: [
          {
            index: 0,
            instructions: [
              { programIdIndex: 1, data: bs58.encode(Buffer.concat([hex('e445a52e51cb9a1d'), body(key(64), 3e6)])) },
            ],
          },
        ],
      },
    };
    e.test.gap();
    await wait(5);
    e.test.addCut([], cut, 880, Date.now());
    q = await e.xray(Q);
    is('after a gap nobody is added late', q.list.length === 4 && !q.open);
    e.test.addCut([], cut, 871, now - 1);
    q = await e.xray(Q);
    is(
      'but who bought before the gap is',
      q.list.length === 5 && q.list[3].w === key(64),
      JSON.stringify(q.list.map((x) => x.block)),
    );
  }
  const M3 = key(23);
  tx(800, make(M3, dev, T + 100));
  tx(801, trade(M3, A, true, 1e6, 0.05, T + 101));
  e.test.gap();
  tx(802, trade(M3, B, true, 1e6, 0.05, T + 102));
  d = await e.xray(M3);
  is('a gap in the line closes the list', d.list.length === 1 && d.open === false);
  const M4 = key(24);
  tx(900, trade(M4, A, true, 1e6, 0.05, T + 101));
  d = await e.xray(M4);
  is('not seen from its birth: said plainly', d.state === 'unseen', JSON.stringify(d));
  // ---- the other chains
  const hx = (n) => BigInt(n).toString(16).padStart(64, '0'),
    e18 = (x) => BigInt(Math.round(x * 1e9)) * 10n ** 9n,
    wd = (a) => a.slice(2).padStart(64, '0'),
    st = (s) => {
      const b = Buffer.from(s);
      return hx(b.length) + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0');
    },
    portal = CHAINS.bnb.portal,
    NOW = T,
    CUR = { r: 6.14, h: 107036752, k: 6797205657.28 };
  let li = 0;
  const rec = (sig, data, block, tx) => ({
      address: portal,
      topics: [sig],
      data: '0x' + data,
      blockNumber: '0x' + block.toString(16),
      logIndex: '0x' + (li++).toString(16),
      transactionHash: tx,
      blockTimestamp: '0x' + NOW.toString(16),
    }),
    born = (coin, by, block, tx) => {
      const parts = ['Ray', 'RAY', 'x'].map(st);
      let at = 224;
      const off = parts.map((p) => {
        const x = hx(at);
        at += p.length / 2;
        return x;
      });
      return [
        rec(F.T.create, hx(NOW) + wd(by) + hx(1) + wd(coin) + off.join('') + parts.join(''), block, tx),
        rec(F.T.curve, wd(coin) + hx(e18(CUR.r)) + hx(e18(CUR.h)) + hx(e18(CUR.k)), block, tx),
        rec(F.T.full, wd(coin) + hx(e18(8e8)), block, tx),
        rec(F.T.quote, wd(coin) + hx(0), block, tx),
      ];
    };
  const deal = (kind, coin, user, coins, money, block, tx) =>
      rec(
        F.T[kind],
        hx(NOW) +
          wd(coin) +
          wd(user) +
          hx(e18(coins)) +
          hx(e18(money)) +
          hx(0) +
          hx(BigInt(Math.round(F.curve.price(CUR, 1e8) * 1e27)) / 10n ** 9n),
        block,
        tx,
      ),
    adr = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20),
    db2 = new DatabaseSync(':memory:');
  const start2 = () =>
    other({
      id: 'bnb',
      cfg: { ...CHAINS.bnb, loose: true },
      db: db2,
      log: () => {},
      usd: { get: (k) => (k === 'BNB' ? 500 : null) },
      offline: true,
      meta: { ask: () => {}, has: () => false, stats: () => ({}) },
    });
  let o = await start2();
  const go = (l) => o.test.inOrder(l.map(F.read).filter(Boolean)),
    N = '0x' + 'a1'.repeat(18) + '7777';
  go([
    ...born(N, adr(1), 50, '0xa'),
    deal('buy', N, adr(1), 1e7, 0.1, 50, '0xa'),
    deal('buy', N, adr(2), 2e7, 0.2, 50, '0xb'),
    deal('buy', N, adr(3), 5e6, 0.05, 58, '0xc'),
    deal('sell', N, adr(2), 2e7, 0.2, 60, '0xd'),
  ]);
  d = await o.xray(N);
  is(
    'BNB: three buyers, one gone',
    d.list.length === 3 &&
      d.list[1].now === 0 &&
      d.list[2].block === 8 &&
      near(d.list[2].usd, 25) &&
      d.list[0].who === 'creator',
    JSON.stringify(d),
  );
  is('BNB: two of three still in', sums(d).in === 2);
  o.test.coins.get(N).known = true;
  o.test.flush(true);
  o = await start2();
  d = await o.xray(N);
  is(
    'BNB: back after a restart; it reads on from its last block, so the list stays open',
    d.list.length === 3 && d.open === true,
  );
  go([deal('buy', N, adr(4), 1e6, 0.01, 70, '0xe')]);
  is('BNB: the next one is added', (await o.xray(N)).list.length === 4);
  // ---- asking the chain what they hold, and reading the start of an old coin
  {
    const c = { mint: 'm', creator: 'dev', dex: true, x: null };
    let hold = [5, 0],
      fills = 0,
      breaks = false;
    const ask = X.createXray({
      open: async (m) => (m === 'm' ? c : null),
      supply: () => 1000,
      log: () => {},
      wait: 30,
      hold: async () => {
        if (breaks) throw new Error('no');
        return hold;
      },
      fill: async () => {
        fills++;
        await wait(60);
        const x = X.begin(7);
        X.note(x, 'dev', true, 1, 7, 100, null);
        X.note(x, 'a', true, 1, 8, 50, null);
        x.read = x.end = true;
        return x;
      },
    });
    is('being read', (await ask('m')).state === 'reading');
    await wait(80);
    let r = await ask('m');
    is(
      'read, with what they hold',
      r.state === 'ok' &&
        r.read &&
        r.list[0].now === 5 &&
        r.list[0].nowPct === 0.5 &&
        r.list[1].sold === null &&
        fills === 1,
      JSON.stringify(r),
    );
    await ask('m');
    is('read once only', fills === 1);
    breaks = true;
    is('the chain is silent for a moment: the last answer', (await ask('m')).chain === true);
    {
      // one huge coin takes long: the small ones asked for after it are done first, and the huge one still comes out right
      const mk = () => {
          const x = X.begin(1);
          X.note(x, 'a', true, 1, 1, 10, 1);
          x.read = x.end = true;
          return x;
        },
        l = Object.fromEntries(['big', 's1', 's2'].map((m) => [m, { mint: m, x: null }]));
      let free,
        order = [];
      const gate = new Promise((r) => {
        free = r;
      });
      const q = X.createXray({
        open: async (m) => l[m],
        supply: () => 1000,
        log: () => {},
        wait: 20,
        hold: async () => [10],
        fill: async (c) =>
          c.mint === 'big'
            ? {
                more: async () => {
                  await gate;
                  order.push('big');
                  return mk();
                },
              }
            : (order.push(c.mint), mk()),
      });
      const b1 = await q('big'),
        a1 = await q('s1'),
        a2 = await q('s2');
      is(
        'one huge coin does not hold up small ones',
        b1.state === 'reading' && a1.state === 'ok' && a2.state === 'ok' && order.join() === 's1,s2',
        [b1.state, a1.state, a2.state, order.join()].join(),
      );
      free();
      await wait(30);
      is(
        'and the huge one is finished too',
        (await q('big')).state === 'ok' && order.join() === 's1,s2,big',
        order.join(),
      );
    }
    const c2 = { mint: 'n', x: null },
      no = X.createXray({
        open: async () => c2,
        supply: () => 1,
        log: () => {},
        wait: 30,
        hold: async () => [],
        fill: async () => 'many',
      });
    is('too many trades: said, not guessed', (await no('n')).state === 'many');
    const err = X.createXray({
      open: async () => c2,
      supply: () => 1,
      log: () => {},
      wait: 30,
      hold: async () => [],
      fill: async () => {
        throw new Error('x');
      },
    });
    is('a failure is a failure', (await err('n')).state === 'failed');
  }
  {
    const mk = (n, read) => {
      const x = X.begin(1);
      for (let i = 0; i < n; i++) X.note(x, 'w' + i, true, 1, 1 + i, 10, 1);
      x.end = true;
      x.read = read;
      return x;
    };
    let give = 7,
      fills = 0;
    const c = { mint: 'q', creator: null, dex: false, x: mk(20, false) },
      ask = X.createXray({
        open: async () => c,
        supply: () => 1000,
        log: () => {},
        wait: 200,
        hold: async (q, w) => w.map(() => 1),
        fill: async () => {
          fills++;
          return mk(give, true);
        },
      });
    let r = await ask('q');
    is(
      'a shorter reading never replaces what we saw ourselves',
      r.list.length === 20 && !r.read,
      JSON.stringify([r.list.length, r.read]),
    );
    await ask('q');
    is('and it is not read again right away', fills === 1);
    c.x = mk(3, false);
    c.mint = 'q2';
    r = await ask('q2');
    is('a longer one does', r.list.length === 7 && r.read === true);
  }
  // ---- sums, words, places
  const l = Array.from({ length: 30 }, (_, i) => ({
    w: 'w' + i,
    got: 1e7 / (i + 1),
    pct: 6 / (i + 1),
    now: i % 3 ? 0 : 5e6 / (i + 1),
    nowPct: i % 3 ? 0 : 3 / (i + 1),
    block: i,
  }));
  for (const [name, q] of [
    ['30', l],
    ['1', l.slice(0, 1)],
    ['2 alike', [l[0], { ...l[0], w: 'x' }]],
    ['one giant', [{ ...l[0], pct: 80 }, ...l.slice(1)]],
    ['30 alike', l.map((x) => ({ ...x, pct: 2 }))],
    ['nothing in percent', l.map((x) => ({ ...x, pct: 0 }))],
  ]) {
    const p = pack(q);
    is(
      `every circle has its place (${name})`,
      p.length === q.length && p.every((c) => c && Math.hypot(c.x, c.y) + c.r <= 100 && c.x - c.r > -28),
    );
    is(
      `none lies on another (${name})`,
      p.every((a, i) => p.every((b, j) => i >= j || Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r)),
    );
  }
  is('same places every time', JSON.stringify(pack(l)) === JSON.stringify(pack(l)));
  is(
    'dust does not count as still in',
    !isIn({ got: 1000, now: 9 }) && isIn({ got: 1000, now: 10 }) && !isIn({ got: 1000, now: 0 }),
  );
  is(
    'locked away is still in',
    isIn({ got: 1000, now: 0, locked: 900 }) && near(part({ got: 1000, now: 50, locked: 850 }), 0.9),
  );
  is(
    'words',
    headline({ max: 30 }, { n: 30, in: 9 }).join(' ') === '9 of the first 30 buyers are still in.' &&
      headline({ max: 30, open: true }, { n: 4, in: 0 }).join(' ') === '0 of its 4 buyers so far are still in.' &&
      headline({ max: 30 }, { n: 1, in: 1 })[1] === 'The first buyer is still in.' &&
      headline({ max: 30 }, { n: 30, in: 1 })[1] === 'of the first 30 buyers is still in.',
  );
  is(
    'when they came',
    after({ block: 0, t: 5e3 }, 5e3) === 'launch block' &&
      after({ block: 2, t: 6e3 }, 5e3) === '1 s' &&
      after({ block: 9, t: 95e3 }, 5e3) === '1 min 30 s',
  );
  const png = await xrayPicture(
    { symbol: 'RAY<script>', chain: 'sol' },
    { list: l, max: 30, topPct: 62, samePct: 9 },
    null,
    Date.now(),
  );
  is('the picture is made', png.length > 2e4 && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630);
} else {
  const base = process.argv[3] || 'https://unpaiddex.fun',
    get = async (p) => {
      for (let i = 0; i < 20; i++) {
        const r = await fetch(base + '/api' + p);
        if (r.status === 429) {
          await wait(5e3);
          continue;
        }
        return r.ok ? r.json() : null;
      }
      return null;
    };
  const settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url))),
    { createRpc } = await import('../server/engine/rpc.mjs'),
    rpc = createRpc(settings.rpc, () => {}),
    plain = rpc.call;
  rpc.call = async (...a) => {
    for (let i = 0; ; i++)
      try {
        return await plain(...a);
      } catch (e) {
        if (i === 5) throw e;
        await wait(3000 * (i + 1));
      }
  }; // public servers say no now and then
  const ready = async (m) => {
    for (let i = 0; i < 40; i++) {
      const d = await get(`/coin/${m}/xray`);
      if (!d || !['reading', 'busy', 'failed'].includes(d.state)) return d;
      await wait(4000);
    }
    return null;
  };
  // What Solana says itself, read another way: not our reading of pump.fun's messages, but how many coins every wallet had before and after each transaction.
  const truth = async (mint, launch) => {
    const curve = P.curveOf(mint);
    let all = [],
      before;
    for (let i = 0; i < 150; i++) {
      const l = await rpc.call('getSignaturesForAddress', [
        curve,
        { limit: 1000, commitment: 'confirmed', ...(before && { before }) },
      ]);
      all.push(...l);
      if (l.length < 1000) break;
      before = l.at(-1).signature;
    }
    all = all.filter((s) => !s.err).reverse();
    if (all[0]?.slot !== launch) return null;
    const who = new Map(); // only when we have really read back to the launch
    for (let i = 0; i < all.length && i < 260; i += 6) {
      const txs = await Promise.all(
        all
          .slice(i, i + 6)
          .map((s) =>
            rpc.call(
              'getTransaction',
              [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
              { until: 30e3 },
            ),
          ),
      );
      for (const t of txs) {
        if (!t) return null;
        const sum = (l) => {
            const o = new Map();
            for (const b of l || [])
              if (b.mint === mint) o.set(b.owner, (o.get(b.owner) || 0) + Number(b.uiTokenAmount.amount) / 1e6);
            return o;
          },
          a = sum(t.meta.preTokenBalances),
          b = sum(t.meta.postTokenBalances);
        if (!((b.get(curve) || 0) < (a.get(curve) ?? 1e9))) continue;
        for (const [w, n] of b) {
          const more = n - (a.get(w) || 0);
          if (w !== curve && w !== P.BOT && more > 0 && !who.has(w))
            who.set(w, {
              block: t.slot - launch,
              n: more,
              signed: t.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey),
            });
        }
      }
      who.upTo = all[Math.min(i + 6, all.length) - 1].slot - launch;
      if (who.size > 45) break;
    } // some coins get thousands of robot trades in the first minute: we compare as far as we read
    return who;
  };
  const others = process.argv[4] === 'chains',
    named = (others ? [] : process.argv.slice(4)).map((mint) => ({ mint, symbol: mint.slice(0, 6), named: true })); // node tools/xray-test.mjs live <address> [coin ...]: exactly these Solana coins; live <address> chains: only the other chains
  const board = named.length
      ? named
      : [
          ...(await get('/board?list=new&limit=200&chain=sol')).coins,
          ...(await get('/board?list=climbing&limit=100&chain=sol')).coins,
        ],
    done = { live: 0, read: 0 },
    seen = new Set();
  const solana = async () => {
    for (const c of board) {
      // coins we saw from their birth, and coins whose start was read afterwards
      if (!c.named && done.live >= 3 && done.read >= 1) break;
      if (seen.has(c.mint)) continue;
      seen.add(c.mint);
      if (!c.named && ((c.born && done.live >= 3) || (!c.born && done.read >= 1))) continue;
      const d = await ready(c.mint);
      if (d?.state !== 'ok' || d.list.length < (c.named ? 1 : 12)) {
        if (c.named) console.log('  ', c.mint, d?.state);
        continue;
      }
      const kind = d.read ? 'read' : 'live';
      if (!c.named && done[kind] >= (kind === 'live' ? 3 : 1)) continue;
      const real = await truth(c.mint, d.block).catch(() => null);
      if (!real) {
        console.log('  not comparable just now', c.mint);
        continue;
      }
      done[kind]++;
      const last = d.list.at(-1).block;
      let mine = d.list.filter((x) => (x.block < last || d.list.length < 30) && x.block < real.upTo),
        want = [...real].filter(([, v]) => v.block < last);
      // Some buy and hand the coins to another wallet in the very same transaction. Who signed and paid is the buyer for us, and holds nothing afterwards: same transaction, same block, same coins.
      let handed = 0;
      for (const [w, v] of [...real]) {
        if (d.list.some((x) => x.w === w)) continue;
        const x = d.list.find(
          (x) => !real.has(x.w) && v.signed.includes(x.w) && x.block === v.block && x.got >= v.n * 0.999,
        );
        if (x) {
          handed++;
          real.set(x.w, v);
          real.delete(w);
        }
      }
      want = want.filter(([w]) => real.has(w));
      const missing = want.filter(([w]) => !d.list.some((x) => x.w === w)),
        wrong = mine.filter((x) => real.get(x.w)?.block !== x.block),
        amount = mine.filter((x) => real.has(x.w) && x.got < real.get(x.w).n * 0.999);
      is(
        `Solana ${c.symbol}: nobody left out`,
        !missing.length,
        missing.map((x) => x[0] + ' ' + x[1].block).join(' ') + ' ' + c.mint,
      );
      is(
        `Solana ${c.symbol}: right block for each`,
        !wrong.length,
        wrong.map((x) => `${x.w} ${x.block} ${real.get(x.w)?.block}`).join(', ') + ' ' + c.mint,
      );
      is(`Solana ${c.symbol}: right number of coins`, !amount.length, JSON.stringify(amount.slice(0, 2)));
      // our answer may be 15 seconds old and people trade meanwhile: only a wallet that differs three times is wrong
      const has = async (w) =>
        (
          await rpc.call('getTokenAccountsByOwner', [
            w,
            { mint: c.mint },
            { encoding: 'jsonParsed', commitment: 'confirmed' },
          ])
        ).value.reduce((a, b) => a + (b.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
      let look = d.list.slice(0, 10).map((x) => x.w);
      const n = look.length;
      for (let i = 0; i < 3 && look.length; i++) {
        if (i) await wait(16e3);
        const now = await get(`/coin/${c.mint}/xray`),
          v = await Promise.all(look.map(has));
        look = look.filter((w, k) => Math.abs(v[k] - (now.list.find((x) => x.w === w)?.now ?? 1e18)) > 1);
      }
      let busy = 0;
      if (look.length) {
        const [mb] = await rpc.accounts([c.mint]);
        for (const w of [...look]) {
          const l = await rpc.call('getSignaturesForAddress', [
            P.ataOf(c.mint, w, mb.owner),
            { limit: 5, commitment: 'confirmed' },
          ]);
          if (l.length && Date.now() / 1000 - l[0].blockTime < 60) {
            busy++;
            look.splice(look.indexOf(w), 1);
          }
        }
      } // a wallet that trades every few seconds never stands still for two readings
      const off = look.length;
      is(`Solana ${c.symbol}: what they hold`, !off, `${off} of ${n} differ ${c.mint}`);
      console.log(
        `  Solana ${kind} ${c.symbol}: ${d.list.length} buyers, ${missing.length} left out, ${wrong.length} in the wrong block, ${off} of ${n} balances differ${busy ? `, ${busy} traded all the time and could not be compared` : ''} (${mine.length} compared one by one${handed ? `, ${handed} handed the coins on in the same transaction` : ''})`,
      );
    }
    if (!named.length) {
      is('Solana: coins seen from birth compared', done.live > 0, JSON.stringify(done));
      is('Solana: coins read afterwards compared', done.read > 0, JSON.stringify(done));
    }
  };
  await Promise.all([
    others || solana(),
    ...(named.length ? [] : ['bnb', 'base', 'xlayer']).map(async (id) => {
      // the coin's own transfer records: every buyer gets coins out of Flap's contract
      const cfg = CHAINS[id],
        a = asker(cfg.rpc, () => {}),
        b = asker(cfg.calls || cfg.rpc, () => {});
      let n = 0;
      for (const c of [
        ...(await get(`/board?chain=${id}&list=climbing&limit=60`)).coins,
        ...(await get(`/board?chain=${id}&list=new&limit=100`)).coins,
      ]) {
        if (n >= 3) break;
        const d = await ready(c.mint);
        if (d?.state !== 'ok' || d.list.length < 3) continue;
        const last = d.list.at(-1).block,
          l = [];
        try {
          for (let f = d.block; f <= d.block + last && l.length < 400; f += cfg.span)
            l.push(
              ...(
                await a.call('eth_getLogs', [
                  {
                    address: cfg.portal,
                    topics: [F.PORTAL],
                    fromBlock: '0x' + f.toString(16),
                    toBlock: '0x' + Math.min(d.block + last, f + cfg.span - 1).toString(16),
                  },
                ])
              )
                .map(F.read)
                .filter((e) => e?.kind === 'buy' && e.coin === c.mint),
            );
        } catch {
          continue;
        }
        n++;
        const first = new Map();
        for (const e of l) if (!first.has(e.user)) first.set(e.user, e.block - d.block);
        const wrong = d.list.filter((x) => first.get(x.w) !== x.block),
          miss = [...first].filter(([w, k]) => k < last && !d.list.some((x) => x.w === w));
        is(
          `${id} ${c.symbol}: the same first buyers`,
          !wrong.length && !miss.length,
          `${c.mint} ${wrong.length} ${miss.length}`,
        );
        let look = d.list.map((x) => x.w);
        for (let i = 0; i < 3 && look.length; i++) {
          if (i) await wait(16e3);
          const now = await get(`/coin/${c.mint}/xray`),
            v = (await b.many(look.map((w) => [c.mint, F.sel('balanceOf(address)') + F.pad(w)]))).map((r) => F.val(r));
          look = look.filter((w, k) => Math.abs(v[k] - (now.list.find((x) => x.w === w)?.now ?? 1e18)) > 1);
        }
        const off = look.length;
        is(`${id} ${c.symbol}: what they hold`, !off, `${off}`);
        console.log(
          `  ${id} ${c.symbol}: ${d.list.length} buyers, ${wrong.length + miss.length} wrong, ${off} balances differ`,
        );
      }
      if (id === 'bnb') is('BNB: coins compared', n > 0);
      else if (!n) console.log(`  ${id}: no coin with three buyers to compare`);
    }),
  ]);
}
console.log(`x-ray: ${ok} right, ${bad} wrong`);
process.exit(bad ? 1 : 0);
