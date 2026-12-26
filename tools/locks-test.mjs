// Test of server/locks: reading, the clock of a lock, the sums, the queue. No network. node tools/locks-test.mjs
import bs58 from 'bs58';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { closed, create, readJup, readStream, sum } from '../server/locks/index.mjs';
import { fail } from '../server/http.mjs';
let ok = 0,
  bad = 0;
const is = (n, a, b) => {
  if (JSON.stringify(a) === JSON.stringify(b)) ok++;
  else {
    bad++;
    console.log('BAD', n, 'got', JSON.stringify(a), 'want', JSON.stringify(b));
  }
};
const K = (n) => bs58.encode(Buffer.alloc(32, n)),
  T = 1798281000,
  Y = 31104000,
  put = (d, i, v) => d.writeBigUInt64LE(BigInt(v), i);
const stream = (o) => {
  const d = Buffer.alloc(1104),
    v = {
      by: 1,
      to: 1,
      mint: 9,
      taken: 0,
      stopped: 0,
      total: 5e12,
      period: Y,
      each: 5e12,
      start: T,
      cliff: T + Y,
      first: 5e12,
      end: T + Y,
      c: 0,
      ...o,
    };
  Buffer.alloc(32, v.by).copy(d, 49);
  Buffer.alloc(32, v.to).copy(d, 113);
  Buffer.alloc(32, v.mint).copy(d, 177);
  put(d, 17, v.taken);
  put(d, 25, v.stopped);
  put(d, 33, v.end);
  put(d, 409, v.start);
  put(d, 417, v.total);
  put(d, 425, v.period);
  put(d, 433, v.each);
  put(d, 441, v.cliff);
  put(d, 449, v.first);
  d[457] = v.c;
  return d;
};
const jup = (o) => {
  const d = Buffer.alloc(296),
    v = { mode: 0, cliff: T + 1000, freq: 100, first: 1e6, each: 2e6, n: 10, taken: 0, stopped: 0, ...o };
  createHash('sha256').update('account:VestingEscrow').digest().copy(d, 0, 0, 8);
  Buffer.alloc(32, 2).copy(d, 8);
  Buffer.alloc(32, 9).copy(d, 40);
  Buffer.alloc(32, 3).copy(d, 72);
  d[138] = v.mode;
  put(d, 144, v.cliff);
  put(d, 152, v.freq);
  put(d, 160, v.first);
  put(d, 168, v.each);
  put(d, 176, v.n);
  put(d, 184, v.taken);
  put(d, 200, v.stopped);
  return d;
};
const S = readStream(stream());
is('stream mint', S.mint, K(9));
is('stream sender', S.by, K(1));
is('closed before', closed(S, T + 5), 5e12);
is('open after', closed(S, T + Y), 0);
is('not early', S.early, false);
is('early', readStream(stream({ c: 1 })).early, true);
is('too short', readStream(Buffer.alloc(100)), null);
is('empty', readStream(Buffer.alloc(1104)), null);
is('null', readStream(null), null);
const J = readJup(jup());
is('jup total', J.total, 21e6);
is('jup end', J.end, T + 2000);
is('jup before', closed(J, T), 21e6);
is('jup at cliff', closed(J, T + 1000), 20e6);
is('jup two steps', closed(J, T + 1250), 16e6);
is('jup all', closed(J, T + 2000), 0);
is('jup wrong account', readJup(Buffer.alloc(296)), null);
is('jup can be ended', readJup(jup({ mode: 1 })).early, true);
const o = { supply: 1e9, creator: K(1) },
  A = sum([S, readStream(stream({ by: 5, to: 5, total: 1e12, first: 1e12, each: 1e12 }))], T + 5, o);
is('sum coins', A.coins, 6e6);
is('sum pct', A.pct, 0.6);
is('sum creator', A.byCreator, 5e6);
is('sum until', A.until, (T + Y) * 1000);
is('sum count', A.count, 2);
is('sum early', A.early, 0);
is('stopped does not count', sum([readStream(stream({ stopped: T }))], T + 5, o), null);
is('opened does not count', sum([S], T + Y + 1, o), null);
is('none', sum([], T, o), null);
is('more than exist', sum([readStream(stream({ total: 9e18 / 1e3, first: 9e15, each: 9e15 }))], T + 5, o), null);
const B = sum([J], T + 1250, o);
is('next opening', B.next, (T + 1300) * 1000);
// the module: answers, keeps, never asks twice at once, says "not here yet" when Solana does not answer
let asked = 0,
  down = false,
  clock = T * 1000,
  supply = 953e6,
  told = null;
const db = new DatabaseSync(':memory:');
const mk = () =>
  create({
    db,
    log() {},
    http: { fail },
    settings: { rpc: [] },
    now: () => clock,
    locksPace: 0,
    engine: {
      coin: async (m) => (m === K(9) || m === K(8) ? { mint: m, creator: K(1) } : null),
      supply: (m, n) => (told = n),
    },
    askLocks: async (m, p) => {
      asked++;
      if (down) throw new Error('429');
      if (m === 'getTokenSupply') return { value: { uiAmountString: String(supply), decimals: 6 } };
      return p[0].startsWith('strm')
        ? [
            { account: { data: [stream().toString('base64')] } },
            { account: { data: [stream({ mint: 7 }).toString('base64')] } },
          ]
        : [{ account: { data: ['AAAA'] } }];
    },
  });
let M = await mk();
const [a, b] = await Promise.all([M.get(K(9)), M.get(K(9))]);
is('one question for two visitors', asked, 3);
is('burned', a.burned, { coins: 47e6, pct: 4.7 });
is('locked', a.locked.coins, 5e6);
is('same', a === b, true);
is('engine told', told, 953e6);
await M.get(K(9));
is('kept', asked, 3);
clock += 4 * 60e3;
supply = 950e6;
is('old answer at once', (await M.get(K(9))).burned.coins, 47e6);
await new Promise((r) => setTimeout(r, 30));
is('new one after', (await M.get(K(9))).burned.coins, 50e6);
M.stop();
down = true;
M = await mk();
is('after a restart from the disk', (await M.get(K(9))).burned.coins, 50e6);
is('Solana down', await M.get(K(8)).catch((e) => e.status), 503);
is('strange address', await M.get('x').catch((e) => e.status), 400);
M.stop();
down = false;
M = await mk();
is('no such coin', await M.get(K(6)).catch((e) => e.status), 404);
supply = 2e9;
is('twice as many coins: no word about burning', (await M.get(K(8))).burned, null);
M.stop();
console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
