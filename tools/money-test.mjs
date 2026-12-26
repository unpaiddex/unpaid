// Tries to cheat the payment check with made-up answers from Solana. Two small fake sources stand in for the real ones. No real network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bs58 from 'bs58';
import web3 from '@solana/web3.js';
import { create } from '../server/money/index.mjs';
import { fail } from '../server/http.mjs';
import { cleanText, judge, SYS } from '../server/money/pay.mjs';
const HOUR = 3600e3,
  addr = () => web3.Keypair.generate().publicKey.toBase58(),
  COIN = addr(),
  BUYER = addr(),
  OTHER = addr();
let n = 0;
const sigOf = () => bs58.encode(Buffer.from(String(++n).padStart(64, '7')));

/** A made-up finalized transaction. `moves`: [from, to, lamports, ...references]. */
function tx({ time, moves = [], inner = [], err = null, version = 0, credit, slot = 100, loaded = [] }) {
  const all = [...new Set([...moves, ...inner].flatMap((m) => [m[0], m[1], ...m.slice(3)]).concat(SYS))],
    keys = all.filter((k) => !loaded.includes(k)),
    order = [...keys, ...loaded],
    at = (k) => order.indexOf(k);
  const data = (v) => {
    const b = Buffer.alloc(12);
    b.writeUInt32LE(2);
    b.writeBigUInt64LE(BigInt(v), 4);
    return bs58.encode(b);
  };
  const ix = (m) => ({
      programIdIndex: at(SYS),
      accounts: [at(m[0]), at(m[1]), ...m.slice(3).map(at)],
      data: data(m[2]),
      stackHeight: 1,
    }),
    pre = order.map(() => 10e9),
    post = [...pre];
  for (const m of [...moves, ...inner]) {
    post[at(m[0])] -= m[2];
    post[at(m[1])] += m[2];
  }
  if (credit != null) post[at(credit)] = pre[at(credit)];
  return {
    slot,
    blockTime: Math.floor(time / 1000),
    version,
    transaction: {
      signatures: ['x'],
      message: { accountKeys: keys, header: {}, instructions: moves.map(ix), recentBlockhash: SYS },
    },
    meta: {
      err,
      fee: 5000,
      preBalances: pre,
      postBalances: post,
      innerInstructions: inner.length ? [{ index: 0, instructions: inner.map(ix) }] : [],
      loadedAddresses: { writable: loaded, readonly: [] },
    },
  };
}
async function fake() {
  const s = { sigs: new Map(), txs: new Map(), down: false, sent: 0 };
  s.server = createServer((q, r) => {
    let b = '';
    q.on('data', (d) => (b += d));
    q.on('end', () => {
      const { method, params } = JSON.parse(b);
      if (s.down) {
        r.writeHead(503);
        return r.end('no');
      }
      const result =
        method === 'getSignaturesForAddress'
          ? (s.sigs.get(params[0]) || []).map((signature) => ({ signature }))
          : method === 'getTransaction'
            ? (s.txs.get(params[0]) ?? null)
            : method === 'getBalance'
              ? { value: 0 }
              : null;
      r.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
  });
  await new Promise((ok) => s.server.listen(0, '127.0.0.1', ok));
  s.url = 'http://127.0.0.1:' + s.server.address().port;
  s.put = (ref, sig, t) => {
    s.sigs.set(ref, [...(s.sigs.get(ref) || []), sig]);
    s.txs.set(sig, t);
  };
  return s;
}
async function shop(t, { ads = {}, dexPaid = { on: false }, rpc } = {}) {
  const A = await fake(),
    B = await fake(),
    dir = mkdtempSync(join(tmpdir(), 'unpaid-money-')),
    db = new DatabaseSync(join(dir, 'x.db')),
    w = {
      A,
      B,
      dir,
      now: Math.floor(Date.UTC(2027, 0, 1) / HOUR) * HOUR + 60_000,
      hidden: false,
      live: true,
      usd: 100,
      broken: false,
      coin: null,
      logs: [],
    };
  const ctx = (w.ctx = {
      settings: {
        rpc: rpc || [A.url, B.url],
        ads: { on: true, practice: true, ...ads },
        dexPaid,
        burn: { on: false },
        coin: null,
      },
      dataDir: dir,
      db,
      log: (...a) => w.logs.push(a.join(' ')),
      engine: {
        coin: async (mint) => {
          if (w.broken) throw new Error('down');
          return mint === COIN
            ? { mint, symbol: 'FROG', name: 'Frog', img: null, dex: true, ...w.coin, hidden: w.hidden }
            : null;
        },
        status: async () => ({ live: w.live, solUsd: w.usd }),
      },
      http: { fail },
      mods: {},
      now: () => w.now,
    }),
    m = await create(ctx),
    more = [];
  w.remake = async () => {
    const x = await create(ctx);
    more.push(x);
    return x;
  };
  t.after(() => {
    m.stop();
    more.forEach((x) => x.stop());
    db.close();
    A.server.close();
    B.server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  w.m = m;
  w.call = (method, path, { params = {}, query = {}, body = {}, ip = '9.9.9.9', local = false } = {}) =>
    m.routes
      .find((r) => r.method === method && r.path === path)
      .handler(
        {
          socket: { remoteAddress: '127.0.0.1' },
          headers: local ? { host: 'localhost:4945' } : { host: 'unpaiddex.fun', 'x-forwarded-for': ip },
        },
        {},
        { params, query, body, ip },
      );
  w.first = async (place) =>
    (await w.call('GET', '/api/ads')).hours[place || 'board'].find((h) => h.is === 'free').start;
  w.order = async (more = {}, o = {}) =>
    w.call('POST', '/api/ads/order', {
      ...o,
      body: {
        mint: COIN,
        place: 'board',
        start: await w.first(more.place),
        length: 1,
        text: 'The frog that never sleeps',
        ...more,
      },
    });
  w.state = (id) => w.call('GET', '/api/ads/order/:id', { params: { id } });
  w.both = (ref, sig, t) => {
    A.put(ref, sig, t);
    B.put(ref, sig, t);
  };
  w.check = async () => {
    w.now += 25 * 60;
    await m.check();
    await new Promise((r) => setTimeout(r, 5));
    w.now += 16_000;
    await m.check();
  };
  w.me = (await w.call('GET', '/api/money')).wallet;
  return w;
}
const good = (w, o, more = {}) => tx({ time: w.now + 20_000, moves: [[BUYER, w.me, o.sol * 1e9, o.ref]], ...more });

test('a right payment opens the ad, on version 0, 1 and old transactions', async (t) => {
  for (const version of [0, 1, 'legacy']) {
    const w = await shop(t),
      o = await w.order();
    assert.equal(o.state, 'waiting');
    assert.equal(o.sol, 0.05);
    w.both(o.ref, sigOf(), good(w, o, { version }));
    await w.check();
    const s = await w.state(o.id);
    assert.equal(s.state, 'paid');
    assert.equal((await w.call('GET', '/api/ads/now', { query: { place: 'board' } })).ad, null);
    w.now = o.start + 1000;
    const ad = (await w.call('GET', '/api/ads/now', { query: { place: 'board' } })).ad;
    assert.equal(ad.symbol, 'FROG');
    assert.equal((await w.call('GET', '/api/ads/now', { query: { place: 'dex' } })).ad, null);
    w.hidden = true;
    w.now += 5000;
    assert.equal(
      (await w.call('GET', '/api/ads/now', { query: { place: 'board' } })).ad,
      null,
      'a hidden coin has no ad',
    );
  }
});
test('wrong payments never open it', async (t) => {
  const cases = {
    'too little': (w, o) => tx({ time: w.now, moves: [[BUYER, w.me, o.sol * 1e9 - 1, o.ref]] }),
    'to somebody else': (w, o) =>
      tx({
        time: w.now,
        moves: [
          [BUYER, OTHER, o.sol * 1e9, o.ref],
          [BUYER, OTHER, 1, w.me],
        ],
      }),
    'failed on Solana': (w, o) => good(w, o, { err: { InstructionError: [0, 'x'] } }),
    'only inside another program': (w, o) =>
      tx({ time: w.now, moves: [[BUYER, OTHER, 1, o.ref]], inner: [[BUYER, w.me, o.sol * 1e9, o.ref]] }),
    'the reference stands in another transfer': (w, o) =>
      tx({
        time: w.now,
        moves: [
          [BUYER, w.me, o.sol * 1e9],
          [BUYER, OTHER, 1, o.ref],
        ],
      }),
    'the money did not stay': (w, o) => good(w, o, { credit: w.me }),
    'from ourselves to ourselves': (w, o) => tx({ time: w.now, moves: [[w.me, w.me, o.sol * 1e9, o.ref]] }),
    'before the order was made': (w, o) => tx({ time: w.now - 600_000, moves: [[BUYER, w.me, o.sol * 1e9, o.ref]] }),
    'without a time': (w, o) => ({ ...good(w, o), blockTime: null }),
    'without its result': (w, o) => {
      const x = good(w, o);
      delete x.meta.err;
      return x;
    },
  };
  for (const [name, f] of Object.entries(cases))
    await t.test(name, async (t) => {
      const w = await shop(t),
        o = await w.order();
      w.both(o.ref, sigOf(), f(w, o));
      await w.check();
      assert.equal((await w.state(o.id)).state, 'waiting');
      const odd = w.m.owner.list().odd;
      assert.equal(
        odd.length,
        /too little|before|only inside|another transfer/.test(name) ? 1 : 0,
        'money that came is listed for the owner',
      );
    });
});
test('address tables do not confuse it', () => {
  const o = { ref: OTHER, lamports: 5, made: 0, until: 1e13 },
    me = addr();
  assert.equal(judge(tx({ time: 1e12, moves: [[BUYER, me, 5, OTHER]], loaded: [me, OTHER] }), o, me).ok, true);
});
test('one signature pays one order only', async (t) => {
  const w = await shop(t),
    a = await w.order(),
    b = await w.order({ start: a.start + HOUR }),
    sig = sigOf(),
    both = tx({ time: w.now + 9000, moves: [[BUYER, w.me, 0.05e9, a.ref, b.ref]] });
  w.both(a.ref, sig, both);
  w.both(b.ref, sig, both);
  await w.check();
  const s = [(await w.state(a.id)).state, (await w.state(b.id)).state].sort();
  assert.deepEqual(s, ['paid', 'waiting']);
});
test('paid twice: the ad runs, the second payment goes to the owner list and is kept out of the burn', async (t) => {
  const w = await shop(t),
    o = await w.order();
  w.both(o.ref, sigOf(), good(w, o));
  await w.check();
  w.both(o.ref, sigOf(), good(w, o));
  w.now += 20_000;
  await w.check();
  assert.equal((await w.state(o.id)).state, 'paid');
  const l = w.m.owner.list();
  assert.deepEqual(
    l.odd.map((x) => [x.why, x.sol]),
    [['double', 0.05]],
  );
  assert.equal((await w.call('GET', '/api/money')).waiting.untilAdsRan, 0.1);
  await w.m.owner.settle(l.odd[0].sig, 'keep');
  assert.equal(w.m.owner.list().odd.length, 0);
  assert.equal((await w.call('GET', '/api/money')).waiting.untilAdsRan, 0.05);
  w.now = o.start + HOUR + 1;
  const m = await w.call('GET', '/api/money');
  assert.equal(m.waiting.untilAdsRan, 0);
  assert.deepEqual([m.ads.sold, m.ads.sol], [1, 0.05]);
});
test('late: still runs if its hour is free, else the owner decides', async (t) => {
  const w = await shop(t),
    start = (await w.first()) + 2 * HOUR,
    o = await w.order({ start });
  w.now += 30 * 60_000;
  await w.m.check();
  assert.equal((await w.state(o.id)).state, 'expired');
  w.both(o.ref, sigOf(), tx({ time: w.now, moves: [[BUYER, w.me, 0.05e9, o.ref]] }));
  w.now += 21 * 60_000;
  await w.m.check();
  assert.equal((await w.state(o.id)).state, 'paid', 'the hour was still free');
  const p = await w.order({ start: start + HOUR }, { ip: '1.1.1.1' });
  w.now += 30 * 60_000;
  await w.m.check();
  const q = await w.order({ start: start + HOUR }, { ip: '2.2.2.2' });
  assert.equal(q.state, 'waiting');
  w.both(p.ref, sigOf(), tx({ time: w.now, moves: [[BUYER, w.me, 0.05e9, p.ref]] }));
  w.now += 21 * 60_000 - 60_000;
  await w.m.check();
  w.now += 61_000;
  await w.m.check();
  assert.notEqual((await w.state(p.id)).state, 'paid');
  assert.equal(w.m.owner.list().odd[0].why, 'late');
  assert.equal((await w.state(p.id)).problem[0].why, 'late');
});
test('an hour is sold once, and nobody can hold them all', async (t) => {
  const w = await shop(t),
    start = await w.first(),
    o = await w.order({ start });
  await assert.rejects(w.order({ start }, { ip: '3.3.3.3' }), { status: 409 });
  await assert.rejects(w.order({ start: start - HOUR, length: 3 }, { ip: '3.3.3.3' }), /cannot be booked|just took/);
  await w.order({ start: start + 5 * HOUR });
  await assert.rejects(w.order({ start: start + 9 * HOUR }), { status: 429 });
  await assert.rejects(w.order({ start: start + 9 * HOUR, length: 12 }, { ip: '4.4.4.4' }), { status: 429 });
  await w.order({ start, place: 'dex' }, { ip: '5.5.5.5' });
  assert.equal((await w.call('GET', '/api/ads')).hours.board[0].is, 'held');
  for (let i = 0; i < 2; i++) {
    w.now += 24 * 60_000;
    await w.m.check();
  }
  assert.equal((await w.state(o.id)).state, 'expired');
  await w.order({}, { ip: '2001:db8:1:2:3::1' });
  await w.order({}, { ip: '2001:db8:1:2:4::1' });
  await assert.rejects(w.order({}, { ip: '2001:db8:1:2:5::1' }), { status: 429 });
});
test('one source lies, is behind or is down: nothing opens until both say the same', async (t) => {
  const w = await shop(t),
    o = await w.order(),
    sig = sigOf(),
    x = good(w, o);
  w.A.put(o.ref, sig, x);
  await w.check();
  assert.equal((await w.state(o.id)).state, 'waiting', 'only one knows it');
  w.B.put(o.ref, sig, { ...x, meta: { ...x.meta, err: 'no' } });
  w.now += 16_000;
  await w.check();
  assert.equal((await w.state(o.id)).state, 'waiting', 'they disagree');
  assert.equal(w.m.owner.list().odd.length, 0);
  w.B.txs.set(sig, x);
  w.B.down = true;
  w.now += 16_000;
  await w.check();
  assert.equal((await w.state(o.id)).state, 'waiting', 'one is down');
  w.B.down = false;
  w.now += 16_000;
  await w.check();
  assert.equal((await w.state(o.id)).state, 'paid');
});
test('closed is closed, practice is only for this computer', async (t) => {
  const w = await shop(t, { ads: { on: false } });
  assert.equal(w.me, null, 'no wallet is made while everything is off');
  const a = await w.call('GET', '/api/ads');
  assert.deepEqual([a.open, a.practice, a.hours], [false, false, null]);
  await assert.rejects(w.call('POST', '/api/ads/order', { body: { mint: COIN } }), { status: 403 });
  const L = { local: true },
    h = (await w.call('GET', '/api/ads', L)).hours.board[0].start,
    o = await w.call('POST', '/api/ads/order', {
      ...L,
      body: { mint: COIN, place: 'board', start: h, length: 3, text: 'Practice frog' },
    });
  assert.equal(o.practice, true);
  assert.equal(o.to, undefined);
  await assert.rejects(async () => w.call('POST', '/api/ads/order/:id/play', { params: { id: o.id } }), {
    status: 404,
  });
  await w.call('POST', '/api/ads/order/:id/play', { ...L, params: { id: o.id } });
  w.now = h + 1;
  assert.equal((await w.call('GET', '/api/ads/now', { ...L, query: { place: 'board' } })).ad.practice, true);
  assert.equal((await w.call('GET', '/api/ads/now', { query: { place: 'board' } })).ad, null);
  const m = await w.call('GET', '/api/money');
  assert.deepEqual([m.ads.sold, m.ads.sol, m.burned.times, m.burned.coins, m.wallet], [0, 0, 0, 0, null]);
});
test('one source alone never opens the shop', async (t) => {
  const w = await shop(t, { rpc: ['http://127.0.0.1:1/a', 'http://127.0.0.1:1/b'] });
  assert.equal((await w.call('GET', '/api/ads')).open, false);
});
test('the wallet key is never written into the log or an answer', async (t) => {
  const w = await shop(t),
    key = JSON.parse(readFileSync(join(w.dir, 'keys', 'money.json'), 'utf8')),
    all = w.logs.join() + JSON.stringify(await w.call('GET', '/api/money')) + JSON.stringify(w.m.owner.list());
  assert.equal(key.length, 64);
  assert.ok(!all.includes(bs58.encode(Uint8Array.from(key))) && !all.includes(key.slice(0, 6).join(',')));
});
test('the text of an ad', () => {
  for (const s of [
    'The frog that never sleeps',
    '猫は神',
    "Bond at 9. Let's go",
    '100x or nothing',
    'Unsafe at any speed',
  ])
    assert.equal(cleanText(s).text, s);
  for (const s of [
    '',
    'ab',
    'x'.repeat(61),
    'see frog.fun',
    'pump dot fun',
    'https://a',
    'www a',
    'VERIFIED coin',
    's a f e',
    'S4FE',
    'Οfficial',
    'Скам',
    '<b>hi</b>',
    'hi 😀',
    'a\u202Eb cd',
    'GrMzYCk6VnxyyaUst8DX62UMCvjTVDjf6nxXBdb8pump',
    'free airdrop',
    'claim now',
    null,
    {},
  ])
    assert.ok(cleanText(s).error, JSON.stringify(s));
  assert.equal(cleanText('  two   spaces\n here ').text, 'two spaces here');
  assert.equal(cleanText('ｆｕｌｌ width').text, 'full width');
});

// ---- "dex paid": $10 opens a coin's dex before the bond ----
const CURVE = {
  mint: COIN,
  symbol: 'FROG',
  name: 'Frog',
  img: null,
  dex: false,
  dexAt: null,
  progress: 40,
  stage: 'curve',
};
async function dexShop(t, o = {}) {
  const w = await shop(t, { ads: { on: false }, ...o, dexPaid: { on: true, practice: true, usd: 10, ...o.dexPaid } });
  w.coin = { ...CURVE };
  w.pushed = [];
  w.ctx.push = async (m) => {
    w.pushed.push(m);
  };
  w.buy = (ip = '9.9.9.9', mint = COIN, more = {}) =>
    w.call('POST', '/api/paid/order', { ip, body: { mint }, ...more });
  w.see = (id) => w.call('GET', '/api/paid/order/:id', { params: { id } });
  w.list = async () => {
    w.now += 6000;
    return w.call('GET', '/api/paid');
  };
  w.on = () => {
    const c = { ...w.coin };
    w.m.decorate(c);
    return c;
  };
  return w;
}
const ten = (w, o, more = {}, at = 5000) =>
  tx({ time: w.now + at, moves: [[more.who || BUYER, w.me, Math.round(o.sol * 1e9), o.ref]], ...more });
test('dex paid: $10 in SOL opens it, everybody hears it, and it counts for good', async (t) => {
  const w = await dexShop(t);
  assert.deepEqual([w.on().dexPaid, w.on().dexPaidAt], [false, null]);
  const l = await w.list();
  assert.deepEqual([l.on, l.practice, l.usd, l.sol, l.coins.length], [true, false, 10, 0.1, 0]);
  const o = await w.buy();
  assert.deepEqual([o.state, o.sol, o.usd, o.product], ['waiting', 0.1, 10, 'dex']);
  assert.match(o.payUrl, /^solana:.*amount=0\.1&/);
  const at = w.now + 5000;
  w.both(o.ref, sigOf(), ten(w, o));
  await w.check();
  assert.equal((await w.see(o.id)).state, 'paid');
  assert.equal(w.on().dexPaid, true);
  assert.equal(w.on().dexPaidAt, Math.floor(at / 1000) * 1000);
  assert.deepEqual(w.pushed, [COIN]);
  assert.equal((await w.list()).coins[0].mint, COIN);
  const m = await w.call('GET', '/api/money');
  assert.deepEqual([m.dexPaid.opened, m.dexPaid.sol, m.ads.sold, m.ads.sol], [1, 0.1, 0, 0], 'it is no ad');
  assert.equal(w.m.owner.list().ads.length, 0);
  Object.assign(w.coin, { dex: true, dexAt: w.now + 60_000, stage: 'pool', progress: 100 });
  assert.equal(w.on().dexPaid, true, 'also after the bond');
  w.hidden = true;
  assert.equal((await w.list()).coins.length, 0, 'a hidden coin is not shown');
  w.hidden = false;
  const again = await w.remake();
  const c = { ...CURVE };
  again.decorate(c);
  assert.equal(c.dexPaid, true, 'also after a restart');
});
test('dex paid: plain refusals', async (t) => {
  const w = await dexShop(t),
    no = async (status, text) =>
      assert.rejects(w.buy(), (e) => e.status === status && text.test(e.message), String(text));
  w.coin.dex = true;
  await no(409, /bonded.*free/);
  w.coin.dex = false;
  w.coin.progress = 100;
  await no(409, /by itself.*free/);
  w.coin.progress = 40;
  w.hidden = true;
  await no(400, /cannot be opened/);
  w.hidden = false;
  await assert.rejects(w.buy('1.1.1.1', OTHER), { status: 404 });
  await assert.rejects(w.buy('1.1.1.1', 'nonsense!'), { status: 400 });
  w.live = false;
  await no(503, /late/);
  w.live = true;
  for (const bad of [0, null, NaN, 0.5, 1e9]) {
    w.usd = bad;
    await no(503, /price is late/);
  }
  w.usd = 100;
  w.broken = true;
  await no(503, /late/);
  w.broken = false;
  await w.buy();
  await w.buy();
  await no(429, /two open orders/);
  assert.equal(w.pushed.length, 0);
  const c = await dexShop(t, { dexPaid: { on: false } });
  assert.equal(c.me, null);
  assert.equal((await c.list()).on, false);
  await assert.rejects(c.buy(), { status: 403 });
});
test('dex paid: the SOL price jumps after the order, the amount stays; the new amount does not fit the old order', async (t) => {
  const w = await dexShop(t),
    a = await w.buy('1.1.1.1'),
    b = await w.buy('2.2.2.2');
  w.usd = 300;
  assert.equal((await w.list()).sol, 0.0334);
  assert.equal((await w.see(a.id)).sol, 0.1);
  const c = await w.buy('3.3.3.3');
  assert.equal(c.sol, 0.0334);
  w.both(b.ref, sigOf(), ten(w, { sol: 0.0334, ref: b.ref }));
  await w.check();
  const s = await w.see(b.id);
  assert.deepEqual([s.state, s.problem[0].why], ['waiting', 'little']);
  assert.equal(w.on().dexPaid, false);
  w.both(a.ref, sigOf(), ten(w, a));
  await w.check();
  assert.equal((await w.see(a.id)).state, 'paid');
  assert.equal((await w.see(c.id)).state, 'taken');
});
test('dex paid: two people pay for the same coin, the first counts and the second goes to the owner', async (t) => {
  const w = await dexShop(t),
    a = await w.buy('1.1.1.1'),
    b = await w.buy('2.2.2.2');
  w.both(a.ref, sigOf(), ten(w, a));
  await w.check();
  assert.equal((await w.see(b.id)).state, 'taken');
  assert.equal((await w.see(b.id)).payUrl, undefined, 'nobody is asked to pay for nothing');
  await assert.rejects(
    w.call('POST', '/api/paid/order/:id/tx', { params: { id: b.id }, body: { payer: BUYER } }),
    (e) => e.status === 409 && /open already/.test(e.message),
  );
  await assert.rejects(w.call('POST', '/api/paid/order/:id/send', { params: { id: b.id }, body: { tx: 'AAAA' } }), {
    status: 409,
  });
  await assert.rejects(w.buy('4.4.4.4'), { status: 409 });
  w.both(b.ref, sigOf(), ten(w, b, { who: OTHER }));
  w.now += 20_000;
  await w.check();
  const s = await w.see(b.id),
    l = w.m.owner.list().odd;
  assert.deepEqual([s.state, s.problem[0].why], ['taken', 'taken']);
  assert.deepEqual([l.length, l[0].product, l[0].payer, l[0].state], [1, 'dex', OTHER, 'open']);
  assert.equal((await w.call('GET', '/api/money')).dexPaid.opened, 1);
  w.both(a.ref, sigOf(), ten(w, a));
  w.now += 20_000;
  await w.check();
  assert.deepEqual(
    w.m.owner
      .list()
      .odd.map((x) => x.why)
      .sort(),
    ['double', 'taken'],
  );
});
test('dex paid: around the bond, to the second', async (t) => {
  for (const [name, bond, want] of [
    ['a second before the bond', 6000, 'paid'],
    ['in the same second', 5000, 'bonded'],
    ['a second after', 4000, 'bonded'],
    ['bonded, nobody knows when', null, 'bonded'],
  ])
    await t.test(name, async (t) => {
      const w = await dexShop(t),
        o = await w.buy(),
        t0 = w.now;
      w.both(o.ref, sigOf(), ten(w, o));
      Object.assign(w.coin, {
        dex: true,
        dexAt: bond === null ? null : Math.floor((t0 + 5000) / 1000) * 1000 + bond - 5000 + 400,
      });
      assert.equal((await w.see(o.id)).state, 'bonded');
      await w.check();
      const s = await w.see(o.id);
      assert.equal(w.on().dexPaid, want === 'paid');
      assert.deepEqual(
        s.problem.map((p) => p.why),
        want === 'paid' ? [] : ['bonded'],
      );
      assert.equal(s.state, want);
      assert.equal(w.m.owner.list().odd.length, want === 'paid' ? 0 : 1);
    });
  const w = await dexShop(t),
    o = await w.buy();
  w.both(o.ref, sigOf(), ten(w, o));
  w.live = false;
  await w.check();
  assert.equal((await w.see(o.id)).state, 'waiting', 'late data decides nothing');
  w.live = true;
  w.broken = true;
  w.now += 20_000;
  await w.check();
  w.broken = false;
  w.now += 20_000;
  await w.check();
  assert.equal((await w.see(o.id)).state, 'paid');
});
test('dex paid: hidden meanwhile, a little late, days late, wrong payments', async (t) => {
  const w = await dexShop(t),
    a = await w.buy();
  w.hidden = true;
  w.both(a.ref, sigOf(), ten(w, a));
  await w.check();
  w.hidden = false;
  assert.equal(w.on().dexPaid, false);
  assert.equal(w.m.owner.list().odd[0].why, 'hidden');
  const b = await w.buy('2.2.2.2');
  w.now += 40 * 60_000;
  await w.m.check();
  assert.equal((await w.see(b.id)).state, 'expired');
  const d = await w.buy('3.3.3.3');
  w.now += 3 * HOUR;
  w.both(d.ref, sigOf(), tx({ time: w.now, moves: [[BUYER, w.me, 0.1e9, d.ref]] }));
  await w.m.check();
  assert.equal((await w.see(d.id)).problem[0].why, 'late');
  assert.equal(w.on().dexPaid, false);
  w.both(b.ref, sigOf(), tx({ time: b.until + 60_000, moves: [[BUYER, w.me, 0.1e9, b.ref]] }));
  w.now += 21 * 60_000;
  await w.m.check();
  assert.equal((await w.see(b.id)).state, 'paid', 'a minute late is fine');
  for (const f of [
    (w, o) => tx({ time: w.now, moves: [[BUYER, OTHER, 0.1e9, o.ref]] }),
    (w, o) => ten(w, o, { err: 'no' }),
    (w, o) => tx({ time: w.now, moves: [[BUYER, OTHER, 1, o.ref]], inner: [[BUYER, w.me, 0.1e9, o.ref]] }),
    (w, o) => ten(w, { ...o, sol: 0.0999 }),
  ]) {
    const w = await dexShop(t),
      o = await w.buy();
    w.both(o.ref, sigOf(), f(w, o));
    await w.check();
    assert.equal(w.on().dexPaid, false);
    assert.equal(w.pushed.length, 0);
  }
  const x = await dexShop(t),
    y = await x.buy();
  x.A.put(y.ref, sigOf(), ten(x, y));
  await x.check();
  assert.equal(x.on().dexPaid, false, 'one source alone is not believed');
});
test('dex paid: practice only on this computer, and marked', async (t) => {
  const w = await dexShop(t, { dexPaid: { on: false } }),
    L = { local: true },
    l = await w.call('GET', '/api/paid', L);
  assert.deepEqual([l.on, l.practice, l.sol], [false, true, 0.1]);
  const o = await w.buy('9.9.9.9', COIN, L);
  assert.equal(o.practice, true);
  assert.equal(o.to, undefined);
  await assert.rejects(async () => w.call('POST', '/api/paid/order/:id/play', { params: { id: o.id } }), {
    status: 404,
  });
  assert.equal((await w.call('POST', '/api/paid/order/:id/play', { ...L, params: { id: o.id } })).state, 'paid');
  assert.deepEqual([w.on().dexPaid, w.on().dexPaidPractice], [true, true]);
  assert.equal((await w.list()).coins.length, 0, 'visitors from outside do not get it');
  w.now += 6000;
  assert.equal((await w.call('GET', '/api/paid', L)).coins[0].dexPaidPractice, true);
  const m = await w.call('GET', '/api/money');
  assert.deepEqual([m.dexPaid.opened, m.dexPaid.sol, m.wallet], [0, 0, null]);
  process.env.NODE_ENV = 'production';
  try {
    const again = await w.remake(),
      c = { ...CURVE };
    again.decorate(c);
    assert.equal(c.dexPaid, false, 'play money never counts on the real server');
  } finally {
    delete process.env.NODE_ENV;
  }
});
