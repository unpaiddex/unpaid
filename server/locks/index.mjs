// What is burned and what is locked of a coin, read from Solana: GET /api/coin/<mint>/locks
// Locks: Streamflow and Jupiter Lock, the two big ones. The places of the numbers inside their accounts were checked on 26 December 2026
// against the coins that really lie in the accounts (our own locks at Streamflow, the JUP locks at Jupiter Lock).
// Only a fact, never a judgement: a lock says nothing about whether a coin is good.
import { createHash } from 'node:crypto';
import bs58 from 'bs58';
import { isCoin, isEvm, plain } from '../address.mjs';

const FRESH = 3 * 60e3,
  OLD = 24 * 3600e3,
  KEEP = 600;
const STREAM = 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m',
  JUP = 'LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn',
  MADE = 1_000_000_000; // every normal pump.fun coin starts with this many
const JUP_HEAD = createHash('sha256').update('account:VestingEscrow').digest().subarray(0, 8);
const key = (d, i) => bs58.encode(d.subarray(i, i + 32)),
  num = (d, i) => Number(d.readBigUInt64LE(i));

// How much of a lock is still closed at a time (seconds): nothing opens before `cliff`, then a first part, then one part every `period`.
export const closed = (l, t) =>
  t < l.cliff
    ? l.total
    : Math.max(0, l.total - l.first - (l.period > 0 ? Math.floor((t - l.cliff) / l.period) : 0) * l.each);
export const readStream = (d) => {
  if (!d || d.length < 465) return null;
  const l = {
    by: key(d, 49),
    to: key(d, 113),
    mint: key(d, 177),
    taken: num(d, 17),
    stopped: num(d, 25),
    total: num(d, 417),
    period: num(d, 425),
    each: num(d, 433),
    cliff: Math.max(num(d, 441), num(d, 409)),
    first: num(d, 449),
    end: num(d, 33),
    early: !!(d[457] || d[458]),
    at: 'Streamflow',
  };
  return l.total > 0 && l.end > 1.5e9 && l.end < 1e11 ? l : null;
};
export const readJup = (d) => {
  if (!d || d.length < 208 || d.compare(JUP_HEAD, 0, 8, 0, 8)) return null;
  const n = num(d, 176),
    l = {
      to: key(d, 8),
      mint: key(d, 40),
      by: key(d, 72),
      early: d[138] !== 0,
      cliff: num(d, 144),
      period: num(d, 152),
      first: num(d, 160),
      each: num(d, 168),
      taken: num(d, 184),
      stopped: num(d, 200),
      at: 'Jupiter Lock',
    };
  l.total = l.first + l.each * n;
  l.end = l.cliff + l.period * n;
  return l.total > 0 && l.cliff > 1.5e9 && l.end < 1e11 ? l : null;
};
// All locks of one coin, put together in a few numbers.
export const sum = (locks, t, { supply, creator, decimals = 6 }) => {
  const unit = 10 ** decimals,
    live = locks
      .filter((l) => l && !l.stopped)
      .map((l) => ({ ...l, left: closed(l, t) }))
      .filter((l) => l.left > 0),
    add = (f) => live.filter(f).reduce((a, l) => a + l.left, 0) / unit;
  const now = add(() => true),
    pct = (n) => (supply ? +((n / supply) * 100).toPrecision(4) : null);
  if (!live.length || !(now > 0) || (supply && now > supply * 1.001)) return null;
  const next = (l) =>
      l.cliff > t ? l.cliff : Math.min(l.end, l.cliff + (Math.floor((t - l.cliff) / l.period) + 1) * l.period),
    mine = add((l) => l.by === creator || l.to === creator);
  return {
    coins: Math.floor(now),
    pct: pct(now),
    byCreator: Math.floor(mine),
    creatorPct: pct(mine),
    count: live.length,
    next: Math.min(...live.map(next)) * 1000,
    until: Math.max(...live.map((l) => l.end)) * 1000,
    early: Math.floor(add((l) => l.early)),
    where: [...new Set(live.map((l) => l.at))],
    by: Object.entries(live.reduce((o, l) => ((o[l.by] = (o[l.by] || 0) + l.left / unit), o), {}))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
      .map(([w, n]) => [w, Math.floor(n)]),
  };
};

export async function create(ctx) {
  const { db, log, engine, http, settings } = ctx,
    { fail } = http,
    now = ctx.now || Date.now,
    urls = settings.rpc || [];
  db.exec('CREATE TABLE IF NOT EXISTS lk_coins(mint TEXT PRIMARY KEY, at INTEGER NOT NULL, j TEXT NOT NULL)');
  const Q = {
    get: db.prepare('SELECT at, j FROM lk_coins WHERE mint=?'),
    put: db.prepare(
      'INSERT INTO lk_coins(mint, at, j) VALUES(?,?,?) ON CONFLICT(mint) DO UPDATE SET at=excluded.at, j=excluded.j',
    ),
    trim: db.prepare('DELETE FROM lk_coins WHERE at<?'),
  };
  const known = new Map(),
    busy = new Map();
  let line = Promise.resolve(),
    waiting = 0,
    shut = 0;
  const ask =
    ctx.askLocks ||
    (async (method, params) => {
      // PublicNode does not answer the big question without a token, Solana's own server does; asked again when it says "too much"
      const list = method === 'getProgramAccounts' ? urls.filter((u) => !/publicnode/.test(u)) : urls;
      let err;
      for (let i = 0; i < 4 && list.length; i++)
        try {
          if (i) await new Promise((r) => setTimeout(r, 900 * i));
          const r = await fetch(list[i % list.length], {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            signal: AbortSignal.timeout(12e3),
          });
          if (+r.headers.get('content-length') > 4e6) {
            await r.body?.cancel();
            err = new Error('too many locks');
            break;
          }
          const text = await r.text();
          if (text.length > 4e6) {
            err = new Error('too many locks');
            break;
          }
          const o = JSON.parse(text);
          if (o.error) throw new Error(o.error.message || 'rpc');
          return o.result;
        } catch (e) {
          err = e;
        }
      throw err || new Error('nobody to ask');
    });
  const find = (program, offset, mint, length, read) =>
    ask('getProgramAccounts', [
      program,
      {
        encoding: 'base64',
        commitment: 'confirmed',
        dataSlice: { offset: 0, length },
        filters: [{ memcmp: { offset, bytes: mint } }],
      },
    ]).then((l) =>
      l
        .map((a) => {
          try {
            const x = read(Buffer.from(a.account.data[0], 'base64'));
            return x?.mint === mint ? x : null;
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    );
  const look = async (mint) => {
    // other chains: coins sent to an address without a key count as burned; who locked something there we do not know
    if (isEvm(mint)) return { burned: (await engine.gone?.(mint)) ?? null, locked: null, chain: true, at: now() };
    const c = await engine.coin(mint);
    if (!c) throw fail(404, 'We do not know this coin.');
    const s = (await ask('getTokenSupply', [mint, { commitment: 'confirmed' }])).value,
      supply = +s.uiAmountString,
      locks = [...(await find(STREAM, 177, mint, 465, readStream)), ...(await find(JUP, 40, mint, 208, readJup))];
    engine.supply?.(mint, supply);
    // Mayhem coins are made with twice as many coins, so for them (and anything else unusual) nothing is said about burning.
    const gone = MADE - supply,
      burned =
        s.decimals === 6 && supply > 0 && gone >= 1
          ? { coins: Math.floor(gone), pct: +((gone / MADE) * 100).toPrecision(4) }
          : null;
    return {
      burned,
      locked: sum(locks, now() / 1000, { supply, creator: c.creator, decimals: s.decimals }),
      at: now(),
    };
  };
  // One coin after the other, never two at once, and a break when the server says it is too much.
  const queue = (mint) => {
    if (busy.has(mint)) return busy.get(mint);
    if (waiting >= 25 || now() < shut) return Promise.reject(fail(503, 'Not here yet.'));
    waiting++;
    const p = line
      .then(() => look(mint))
      .then(
        (v) => {
          known.set(mint, v);
          if (known.size > KEEP) known.delete(known.keys().next().value);
          Q.put.run(mint, v.at, JSON.stringify(v));
          return v;
        },
        (e) => {
          if (!e.plain) {
            shut = now() + 20e3;
            log('locks', mint, e.message);
          }
          throw e;
        },
      )
      .finally(() => {
        waiting--;
        busy.delete(mint);
      });
    busy.set(mint, p);
    line = p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, ctx.locksPace ?? 400)));
    return p;
  };
  const get = async (mint) => {
    mint = plain(mint);
    if (!isCoin(mint)) throw fail(400, 'That is not a coin address.');
    let v = known.get(mint);
    if (!v) {
      const r = Q.get.get(mint);
      if (r) known.set(mint, (v = JSON.parse(r.j)));
    }
    if (v && now() - v.at < FRESH) return v;
    const fresh = queue(mint);
    if (v && now() - v.at < OLD) {
      fresh.catch(() => {});
      return v;
    } // the last answer at once, the new one the next time
    try {
      return await fresh;
    } catch (e) {
      if (e.plain) throw e;
      throw fail(503, 'Not here yet.');
    }
  };
  const tidy = setInterval(() => Q.trim.run(now() - 7 * OLD), 3600e3);
  tidy.unref?.();
  return {
    get,
    idle: () => !waiting && now() >= shut,
    learn: (mint, v) => {
      known.set(mint, v);
      if (known.size > KEEP) known.delete(known.keys().next().value);
      Q.put.run(mint, v.at, JSON.stringify(v));
    },
    routes: [
      {
        method: 'GET',
        path: '/api/coin/:mint/locks',
        handler: (q, s, { params }) => get(params.mint),
        limit: [90, 60],
      },
    ],
    stop: () => clearInterval(tidy),
  };
}
