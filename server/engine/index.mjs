// The engine: every number on the site is made here, out of what pump.fun and PumpSwap write on Solana.
import { join } from 'node:path';
import * as P from './pump.mjs';
import { createRpc } from './rpc.mjs';
import { createStream } from './stream.mjs';
import { createSol, SOL_POOLS } from './sol.mjs';
import { createStore } from './store.mjs';
import { createMeta, clean } from './meta.mjs';
import { Table, bigger, W } from './table.mjs';
import * as X from './first.mjs';

const MIN = 60e3,
  H = 3600e3,
  R0 = 793.1e12,
  GAP = 279.9e12; // a normal curve starts with 793.1M coins to sell
const LIMIT = {
  coins: 2500,
  quietCurve: 20 * MIN,
  quietDex: 45 * MIN,
  users: 50000,
  ring: 30,
  ringOpen: 200,
  poolMap: 60000,
};
const round = (v, d = 2) => (v == null || !isFinite(v) ? null : +v.toFixed(d)),
  sig = (v) => (v == null || !isFinite(v) ? null : +v.toPrecision(7));

// offline = for tests: no network, transactions are handed in by hand
export async function create({ settings, dataDir, db, log, offline = false }) {
  const store = createStore(db, log),
    rpc = createRpc(settings.rpc, log),
    sol = createSol(rpc, log),
    S = store.S;
  const meta = createMeta({ dir: join(dataDir, 'img'), log });
  const now = () => rpc.now();
  const coins = new Map(),
    pools = new Map(),
    subs = { tick: new Set(), trade: new Set(), open: new Set() },
    emit = (k, v) => {
      for (const f of subs[k])
        try {
          f(v);
        } catch (e) {
          log('listener', e.message);
        }
    };
  if (store.kv('pools') !== '3') {
    db.exec('DELETE FROM eng_pools');
    store.kv('pools', 3);
  }
  // pool -> false (not a pump coin) or { m: coin, q: what it is traded against, c: true for the one pump.fun itself opened, r: true when it is built the other way round (SOL first, coin second) }
  for (const r of db.prepare('SELECT pool,mint FROM eng_pools').all()) {
    const [m, q, k, b] = r.mint.split('|');
    if (!m) pools.set(r.pool, false);
    else if (q) pools.set(r.pool, { m, q, c: k === '1', r: b === '1' });
  }
  const notPump = new Set();
  const unknownPools = new Set(),
    newPools = [],
    creatorAdd = new Map(),
    dirty = new Set();
  let lastEvent = 0,
    lastArrive = 0,
    delay = 0,
    count10 = [],
    nTrades = 0,
    bonds = db
      .prepare("SELECT dex_at t FROM eng_coins WHERE dex=1 AND dex_at>=? AND json_extract(j,'$.price') IS NOT NULL")
      .all(now() - 864e5)
      .map((r) => r.t);
  const since = +(store.kv('since') || (store.kv('since', Date.now()) && store.kv('since'))),
    alive = +(store.kv('alive') || 0);
  bonds = bonds.filter((b) => b >= since); // bonds from before we started are known for single coins only, they do not count
  // From when on we have seen everything without a hole. A stop of up to two minutes does not count.
  let whole = +(store.kv('whole') || 0);
  if (!whole || Date.now() - alive > 2 * MIN) store.kv('whole', (whole = Date.now()));
  {
    const p = S.gsol.get(Date.now() / 1000 + 600);
    if (p && Date.now() / 1000 - p.t < 600) sol.set(p.usd);
  }

  // ---- one coin
  const bornWith = (e) => e.supply / 1e6 + (e.mayhem ? 1e9 : 0); // pump.fun's bot gets a second billion at the launch
  const fresh = (mint) => ({
    mint,
    name: null,
    symbol: null,
    uri: null,
    born: null,
    creator: null,
    launcher: null,
    supply: null,
    quote: P.WSOL,
    stage: 'curve',
    full: false,
    dex: false,
    dexAt: null,
    r0: null,
    price: null,
    pq: null,
    vQuote: 0,
    vToken: 0,
    rQuote: 0,
    rToken: null,
    seen: now(),
    fromBirth: false,
    last: 0,
    mins: new Table(1500),
    secs: new Table(500),
    users: new Map(),
    ring: [],
    got: 0,
    sold: 0,
    held: null,
    main: null,
    img: null,
    banner: null,
    desc: null,
    links: { x: null, tg: null, web: null },
    meta: 0,
    metaAt: 0,
    pl: {},
    known: false,
    asked: 0,
    watch: 0,
    id: null,
    savedTo: 0,
    k0: null,
    whoFrom: 0,
  });
  const KEEP = [
    'name',
    'symbol',
    'uri',
    'born',
    'creator',
    'launcher',
    'supply',
    'quote',
    'stage',
    'full',
    'dex',
    'dexAt',
    'mayhem',
    'r0',
    'price',
    'pq',
    'main',
    'vQuote',
    'vToken',
    'rQuote',
    'rToken',
    'seen',
    'fromBirth',
    'last',
    'got',
    'sold',
    'held',
    'img',
    'banner',
    'desc',
    'links',
    'meta',
    'metaAt',
    'pl',
    'known',
    'k0',
    'whoFrom',
  ];
  // A place where we may have missed trades (the line broke, blocks are missing): lists of first buyers that are not full yet are closed there.
  let gapAt = Date.now(),
    gaps = 0,
    block = 0;
  const gap = () => {
    gapAt = Date.now();
    gaps++;
    for (const c of coins.values()) X.stop(c.x);
  };
  const wake = (row) => {
    // back from the disk
    const c = fresh(row.mint);
    Object.assign(c, JSON.parse(row.j));
    c.id = row.id;
    c.dex = !!row.dex;
    c.dexAt = row.dex_at;
    if (c.img && !meta.has(c.mint)) {
      c.img = null;
      c.meta = 0;
    }
    for (const r of S.g1.all(row.id, now() / 1000 - 86400, 1e12))
      c.mins.row([r.t / 60, r.o, r.h, r.l, r.c, r.v ?? NaN, r.b, r.s]);
    c.savedTo = c.mins.n ? c.mins.a[(c.mins.n - 1) * W] : 0;
    const t = S.gtr.get(row.id);
    if (t)
      try {
        c.ring = JSON.parse(t.j);
      } catch {}
    // who traded in the last hour is saved together with the candles; without that list the number is unknown (null) for an hour, not 0
    const u = S.gus.get(row.id);
    if (u) {
      const b = Buffer.from(u.b);
      for (let i = 0; i + 12 <= b.length; i += 12) {
        const at = b.readUInt32LE(i + 8) * 1000;
        if (now() - at < H) c.users.set(b.readDoubleLE(i), at);
      }
    } else if (c.mins.sum(Math.floor((now() - H) / MIN), 6) + c.mins.sum(Math.floor((now() - H) / MIN), 7) > 0)
      c.whoFrom = now();
    const f = S.gfi.get(row.id);
    if (f && (c.x = X.load(f.j)) && c.x.at < gapAt) X.stop(c.x); // buyers may have come while we were not looking
    if (c.seen < whole && c.last < whole - 2 * MIN) c.hole = whole;
    coins.set(c.mint, c);
    return c;
  };
  // A wallet as a number of 52 bits: enough to count different ones, and small.
  const wallet = (w) => {
    let a = 0x811c9dc5,
      b = 0x9e3779b9;
    for (let i = 0; i < w.length; i++) {
      const x = w.charCodeAt(i);
      a = Math.imul(a ^ x, 0x01000193);
      b = (Math.imul(b ^ x, 0x85ebca6b) + i) | 0;
    }
    return (a >>> 0) * 1048576 + (b >>> 12);
  };
  const seenWho = (c, who, t) => {
    const o = c.users.get(who);
    if (o ? o < t : c.users.size < LIMIT.users) c.users.set(who, t);
  };
  const get = (mint) => coins.get(mint) || ((r) => (r ? wake(r) : null))(S.get.get(mint));

  // Price of one unit of what the coin is traded against, in dollars per smallest unit. Unknown stays unknown.
  const quoteUsd = (q, solNow = sol.get()) => {
    if (q === P.WSOL) return solNow ? solNow / 1e9 : null;
    if (q === P.USDC || q === P.USDT) return 1e-6;
    const c = coins.get(q);
    return c &&
      c.quote === P.WSOL &&
      c.dex &&
      c.price &&
      c.rQuote * (quoteUsd(P.WSOL, solNow) || 0) > 20000 &&
      now() - c.last < 10 * MIN
      ? c.price / 1e6
      : null;
  };
  const progress = (c) => {
    if (c.dex || c.full) return 100;
    if (c.rToken == null) return null;
    const r0 = (!c.mayhem && c.r0) || (Math.abs(c.vToken - c.rToken - GAP) < 1e9 ? R0 : null);
    return r0 ? Math.min(100, Math.max(0, (1 - c.rToken / r0) * 100)) : null;
  };
  // Progress and value have to fit together. On a normal curve coins x money always stays the same number, so at a given progress a coin
  // has exactly one value. pump.fun's own mayhem bot breaks that: it can empty a curve that then looks nearly full (SexyS, 26 December
  // 2026: sold out at $566 instead of $24K). Worth less than half or more than double of what its curve says: not on its way to the bond.
  const fits = (c) => {
    const k = c.k0 || (c.quote === P.WSOL ? 30e9 * (R0 + GAP) : null);
    if (!k) return !c.mayhem;
    const x = (c.vQuote * c.vToken) / k;
    return x > 0.5 && x < 2;
  };
  // Money still missing: what the curve itself asks for all the coins it has left (without pump.fun's fee).
  const missing = (c) => {
    if (c.dex) return 0;
    if (!fits(c)) return null;
    if (c.full) return 0;
    const u = quoteUsd(c.quote);
    return u && c.rToken != null && c.vToken > c.rToken ? ((c.vQuote * c.rToken) / (c.vToken - c.rToken)) * u : null;
  };

  const bond = (c, t, sure) => {
    if (c.dex) {
      if (sure && !c.dexAt) c.dexAt = t;
      return;
    }
    c.dex = true;
    c.full = true;
    c.stage = 'pool';
    if (sure) {
      c.dexAt = t;
      if (quoteUsd(c.quote)) bonds.push(t);
      if (c.creator) bump(c.creator, 0, 1);
    }
    wantMeta(c, 90);
    save([c]);
    changed.add(c);
    if (sure) {
      c.tell = true;
      tell(c);
    }
  };
  // A coin can bond in the seconds in which our server restarts ($unpaid did, 26 December 2026). We then see its pool, but not when it
  // opened. The pool's own LP token is made in the same transaction, so its oldest transaction says when. Only for coins born in the last 24 hours.
  let looking = false;
  const lostBond = async () => {
    if (looking) return;
    const t = now();
    let best = null;
    for (const c of coins.values())
      if (c.dex && !c.dexAt && c.price && c.born && t - c.born < 864e5 && !(c.bondAsk > t - 10 * MIN))
        if (!best || c.last > best.last) best = c;
    if (!best) return;
    looking = true;
    best.bondAsk = t;
    try {
      const l = await rpc.call(
          'getSignaturesForAddress',
          [P.lpOf(P.poolOf(best.mint, best.quote)), { limit: 1000, commitment: 'confirmed' }],
          { lo: true, until: 10e3 },
        ),
        at = l?.length && l.length < 1000 ? l.filter((s) => !s.err && s.blockTime).at(-1)?.blockTime * 1000 : NaN;
      if (at >= best.born && at <= now() + 5e3 && !best.dexAt) {
        best.dexAt = at;
        if (at >= since && quoteUsd(best.quote)) {
          bonds.push(at);
          if (best.creator) bump(best.creator, 0, 1);
        }
        best.tell = true;
        save([best]);
        changed.add(best);
        tell(best);
      }
    } catch {
      /* again in ten minutes */
    } finally {
      looking = false;
    }
  };
  // Tell the pages about a new dex once we know its name and its price. Coins traded against something we cannot price are not
  // announced and not counted: people make such copies in rows.
  const tell = (c) => {
    if (c.tell && fine(c)) {
      c.tell = false;
      if (now() - c.dexAt < 5 * MIN) emit('open', view(c));
    }
  };
  const bump = (who, a, b) => {
    const x = creatorAdd.get(who) || [0, 0];
    x[0] += a;
    x[1] += b;
    creatorAdd.set(who, x);
  };
  const wantMeta = (c, p) => {
    if (c.meta === 2 || !c.uri || (c.meta === 1 && Date.now() - c.metaAt < 9e4 * Math.min(40, 2 ** (c.tries || 0))))
      return;
    c.meta = 1;
    c.metaAt = Date.now();
    meta.ask(c, p, (r) => {
      if (!r.ok && !r.img) {
        c.tries = (c.tries || 0) + 1;
        c.why = r.why;
        return;
      }
      c.desc = r.desc ?? c.desc;
      if (r.links) c.links = r.links;
      if (r.img) c.img = r.img;
      if (r.banner) c.banner = r.banner;
      c.tries = (c.tries || 0) + 1;
      c.meta = r.img || c.tries > 4 ? 2 : 1;
      changed.add(c);
      dirty.add(c);
    });
  };

  // ---- trades
  // The messages of this transaction were cut off (about 15 a minute): for the list of first buyers the whole transaction is asked for, so nobody
  // is left out who bought at the end of it. When it can not be had, the lists it touched are thrown away and read from the chain when somebody asks.
  let cuts = 0,
    cutLost = 0;
  const addCut = (ev, tx, slot, came) => {
    const had = ev.filter((e) => e.kind === 'trade').map((e) => `${e.mint} ${e.user} ${e.buy} ${e.tokens}`);
    for (const e of P.parseCalls(tx)) {
      if (e.kind !== 'trade' || e.user === P.BOT) continue;
      const k = had.indexOf(`${e.mint} ${e.user} ${e.buy} ${e.tokens}`);
      if (k >= 0) {
        had.splice(k, 1);
        continue;
      }
      const c = coins.get(e.mint);
      if (!c?.x) continue;
      const u = quoteUsd(e.quote || c.quote);
      X.note(
        c.x,
        e.user,
        e.buy,
        e.t,
        slot,
        e.tokens / 1e6,
        u ? e.quoteAmt * u : null,
        !(c.x.end && !(c.x.endAt > came)),
      );
    }
  };
  const mend = async (sg, slot, ev) => {
    const came = Date.now();
    cuts++;
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 1500 + i * 3000));
      const tx = await rpc
        .call(
          'getTransaction',
          [sg, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
          { until: 15e3 },
        )
        .catch(() => null);
      if (tx?.meta) return addCut(ev, tx, slot, came);
    }
    cutLost++;
    for (const m of new Set(ev.map((e) => e.mint))) {
      const c = m && coins.get(m),
        x = c?.x;
      if (x && !x.read && (x.w.length < X.MAX || slot - x.s <= x.n[(x.w.length - 1) * X.N + 1])) c.x = null;
    }
  };
  const changed = new Set();
  const onTx = (sg, logs, slot) => {
    const ev = P.parseLogs(logs);
    lastArrive = Date.now();
    block = slot;
    if (ev.cut && !offline && (!ev.length || logs.some((l) => l.startsWith(`Program ${P.PUMP} invoke`))))
      mend(sg, slot, ev);
    if (!ev.length) return;
    const touched = new Map();
    let i = 0;
    for (const e of ev) {
      if (e.t) {
        if (e.t * 1000 > lastEvent) {
          lastEvent = e.t * 1000;
        }
      }
      if (e.kind === 'create') {
        create1(e);
        continue;
      }
      if (e.kind === 'full') {
        const c = coins.get(e.mint);
        if (c) {
          c.full = true;
          c.rToken = 0;
          changed.add(c);
        }
        continue;
      }
      if (e.kind === 'moved') {
        let c = get(e.mint);
        if (!c) {
          c = fresh(e.mint);
          coins.set(e.mint, c);
        }
        setPool(e.pool, { m: e.mint, q: e.quote, c: true });
        c.quote = e.quote;
        bond(c, e.t * 1000, true);
        continue;
      }
      if (e.kind === 'pool') {
        if (!pools.has(e.pool)) unknownPools.add(e.pool);
        continue;
      }
      let mint = e.mint;
      if (e.where === 'pool') {
        const p = pools.get(e.pool);
        if (p === false) continue;
        if (!p) {
          unknownPools.add(e.pool);
          continue;
        }
        if (notPump.has(p.m)) {
          setPool(e.pool, false);
          continue;
        }
        if (p.r) turn(e);
        mint = p.m;
        e.quote = p.q;
        e.own = p.c;
      }
      let c = get(mint);
      if (!c) {
        if (coins.size >= LIMIT.coins + 500) continue;
        c = fresh(mint);
        coins.set(mint, c);
      }
      apply(c, e, sg, i++, touched);
    }
    // Price and candles only move with the state at the END of a transaction: a pump and dump inside one of them leaves no fake candle.
    for (const [c, x] of touched) settle(c, x);
  };
  // buying SOL with coins is selling coins
  const turn = (e) => {
    const { tokens, quoteAmt, vToken, vQuote, rQuote } = e;
    Object.assign(e, {
      buy: !e.buy,
      tokens: quoteAmt,
      quoteAmt: tokens,
      vToken: vQuote,
      vQuote: vToken,
      rToken: rQuote,
      rQuote: vToken,
      supply: null,
      creator: null,
    });
  };
  const setPool = (pool, x) => {
    pools.set(pool, x);
    newPools.push([pool, x ? `${x.m}|${x.q}|${+x.c}|${+!!x.r}` : '']);
    unknownPools.delete(pool);
    if (pools.size > LIMIT.poolMap)
      for (const [k, v] of pools) {
        if (!v) pools.delete(k);
        if (pools.size < LIMIT.poolMap * 0.8) break;
      }
  };
  const create1 = (e) => {
    if (coins.has(e.mint)) return;
    const c = fresh(e.mint);
    Object.assign(c, {
      name: clean(e.name, 64),
      symbol: clean(e.symbol, 20),
      uri: e.uri,
      born: e.t * 1000,
      creator: e.creator,
      launcher: e.user,
      supply: e.supply,
      quote: e.quote,
      r0: e.rToken,
      vQuote: e.vQuote,
      vToken: e.vToken,
      rToken: e.rToken,
      mayhem: !!e.mayhem,
      k0: e.vQuote * e.vToken || null,
      seen: e.t * 1000,
      fromBirth: true,
      known: true,
      last: e.t * 1000,
    });
    const u = quoteUsd(c.quote);
    if (u && c.vToken) {
      c.pq = c.vQuote / c.vToken;
      c.price = c.pq * u * 1e6;
    }
    c.x = X.begin(block, bornWith(e));
    coins.set(e.mint, c);
    changed.add(c);
    bump(e.creator, 1, 0);
  };
  // A coin can have several pools on PumpSwap, and anybody can open one with any price. The price comes from the pool with the most
  // real money in it. Another pool than pump.fun's own only takes over when its price is close (20 %) or pump.fun's own is empty;
  // a side pool counts for volume when it holds $500 or more and its price is within 10 %. Gives back: does this trade move the price?
  const inPool = (c, e) => {
    const u = quoteUsd(e.quote),
      p = (c.pl[e.pool] ||= {}),
      usd = e.rQuote * (u || 0),
      price = u ? (e.vQuote / e.vToken) * u * 1e6 : null;
    Object.assign(p, { own: !!e.own, usd: Math.round(usd), t: e.t });
    const old = c.pl[c.main];
    if (!old || c.main === e.pool) {
      if (
        e.own ||
        (c.dex &&
          (c.main === e.pool || !Object.values(c.pl).some((x) => x.own)) &&
          (!c.price || (price && Math.abs(price / c.price - 1) < 0.2)))
      ) {
        c.main = e.pool;
        return 'main';
      }
      if (!old) return null;
    }
    if (!price || !c.price) return e.own ? ((c.main = e.pool), 'main') : null;
    const off = Math.abs(price / c.price - 1);
    if (usd > old.usd * 1.2 && (off < 0.2 || (old.own && old.usd < 500) || (e.own && !old.own))) {
      c.main = e.pool;
      return 'main';
    }
    if (Object.keys(c.pl).length > 12)
      for (const [k, x] of Object.entries(c.pl)) if (k !== c.main && !x.own && x.usd < 500) delete c.pl[k];
    return usd >= 500 && off < 0.1 ? 'side' : null;
  };
  const apply = (c, e, sg, i, touched) => {
    const t = e.t * 1000,
      role = e.where === 'pool' ? inPool(c, e) : 'main';
    if (!role) return;
    nTrades++;
    if (role === 'side') return book(c, e, sg, touched, t);
    c.vQuote = e.vQuote;
    c.vToken = e.vToken;
    c.rQuote = e.rQuote;
    c.rToken = e.where === 'pool' ? 0 : e.rToken;
    c.quote = e.quote || c.quote;
    if (e.supply) c.supply = e.supply;
    if (!c.creator && e.creator && e.creator !== P.NOKEY) c.creator = e.creator;
    c.stage = e.where === 'pool' ? 'pool' : 'curve';
    if (e.mayhem) c.mayhem = true;
    if (e.where === 'wait') c.full = true;
    if (e.own && !c.dex) bond(c, t, false);
    c.pq = e.vQuote / e.vToken;
    book(c, e, sg, touched, t);
  };
  // the trade itself: list, traders, volume, what the creator does
  const book = (c, e, sg, touched, t) => {
    const u = quoteUsd(e.quote || c.quote),
      usd = u ? e.quoteAmt * u : null,
      pq = e.vQuote / e.vToken;
    c.last = Math.max(c.last, t);
    if (e.user !== P.BOT) X.note(c.x, e.user, e.buy, e.t, block, e.tokens / 1e6, usd);
    if (e.user === c.creator || e.user === c.launcher) {
      if (e.buy) {
        c.got += e.tokens;
        if (c.held != null) c.held += e.tokens;
      } else {
        c.sold += e.tokens;
        if (c.held != null) c.held = Math.max(0, c.held - e.tokens);
      }
    }
    const price = u ? pq * u * 1e6 : null,
      tr = {
        sig: sg,
        t,
        side: e.buy ? 'buy' : 'sell',
        user: e.user,
        usd: round(usd, usd < 1 ? 4 : 2),
        quote: e.quoteAmt / ((e.quote || c.quote) === P.WSOL ? 1e9 : 1e6),
        tokens: e.tokens / 1e6,
        price: sig(price),
        mcap: price && c.supply ? round((price * c.supply) / 1e6, 0) : null,
      };
    c.ring.unshift(tr);
    const max = Date.now() - c.watch < 10 * MIN ? LIMIT.ringOpen : LIMIT.ring;
    if (c.ring.length > max * 1.3) c.ring.length = max;
    const x = touched.get(c) || { t, usd: 0, b: 0, s: 0, who: [] };
    x.usd += usd || 0;
    x.who.push(wallet(e.user));
    e.buy ? x.b++ : x.s++;
    touched.set(c, x);
    if (subs.trade.size) emit('trade', { mint: c.mint, trade: tr });
  };
  const settle = (c, x) => {
    changed.add(c);
    const u = quoteUsd(c.quote);
    if (!u) {
      c.price = null;
      return;
    }
    // Guard: a pool with next to no money in it can show any price. Under $25 of real money it does not move ours.
    if (c.stage === 'pool' && c.rQuote * u < 25) return;
    const price = c.pq * u * 1e6;
    if (!(price > 0) || !isFinite(price)) return;
    const prev = c.price;
    c.price = price;
    c.mins.add(Math.floor(x.t / MIN), price, x.usd, x.b, x.s, prev);
    c.secs.add(Math.floor(x.t / 1000), price, x.usd, x.b, x.s, prev);
    for (const w of x.who) seenWho(c, w, x.t);
    if (c.dex || progress(c) >= 20) dirty.add(c);
  };

  // ---- what goes out
  const covered = (c, ms, t) =>
    (c.fromBirth && (!c.hole || c.hole < t - ms)) || Math.max(c.seen, c.hole || 0) <= t - ms;
  const change = (c, ms, t) => {
    if (!c.price) return null;
    const m0 = Math.floor((t - ms) / MIN),
      i0 = c.mins.at(m0);
    let p = i0 < 0 || (!covered(c, ms, t) && c.mins.a[i0 * W] < m0 - 20) ? null : c.mins.a[i0 * W + 4];
    if (p == null) {
      if (c.fromBirth && c.born > t - ms) p = c.mins.n ? c.mins.a[1] : null;
      else if (covered(c, ms, t) && c.mins.n) p = c.mins.a[1];
    }
    return p ? round((c.price / p - 1) * 100, 1) : null;
  };
  const vol = (c, ms, t) => (covered(c, ms, t) ? round(c.mins.sum(Math.floor((t - ms) / MIN) + 1, 5), 0) : null);
  // the same whole minutes as the volume, and only trades that are in it
  const traders = (c, ms, t) => {
    const from = (Math.floor((t - ms) / MIN) + 1) * MIN;
    let n = 0;
    for (const v of c.users.values()) if (v >= from) n++;
    return n;
  };
  const whoKnown = (c, ms, t) => covered(c, ms, t) && !(c.whoFrom > t - ms);
  const mcapOf = (c) => (c.price && c.supply ? (c.price * c.supply) / 1e6 : null);
  const spark = (c, t) => {
    const f = c.supply / 1e6;
    if (!c.mins.n || !f) return [];
    const o = [];
    for (let i = 39; i >= 0; i--) {
      const p = c.mins.close(Math.floor((t - i * 1.5 * MIN) / MIN));
      if (p != null) o.push(round(p * f, 0));
    }
    return o;
  };
  const side = (c) => {
    let s = 0;
    if (c.stage === 'pool')
      for (const [k, x] of Object.entries(c.pl))
        if (k !== c.main && x.usd >= 500 && now() / 1000 - x.t < 86400) s += x.usd;
    return s;
  };
  const view = (c, small) => {
    const t = now(),
      u = quoteUsd(c.quote),
      p = progress(c),
      h1 = Math.floor((t - H) / MIN) + 1,
      seen1h = covered(c, H, t);
    const o = {
      mint: c.mint,
      name: c.name,
      symbol: c.symbol,
      img: c.img,
      mcap: round(mcapOf(c), 0),
      price: sig(c.price),
      supply: c.supply ? c.supply / 1e6 : null,
      // money in it: both sides of the pool, as other screeners count; on the curve only the real money that was paid in
      liq: u && c.price ? round((c.rQuote * u + side(c)) * (c.stage === 'pool' ? 2 : 1), 0) : null,
      stage: c.stage,
      dex: c.dex,
      progress: round(p, 1),
      toBondUsd: round(missing(c), 0),
      dexAt: c.dexAt,
      born: c.born,
      creator: c.creator,
      creatorHeldPct:
        c.supply && (c.held != null || c.fromBirth)
          ? round((Math.max(0, c.held ?? c.got - c.sold) / c.supply) * 100, 2)
          : null,
      creatorSold: c.supply && (c.fromBirth || c.sold) ? round((c.sold / c.supply) * 100, 2) : null,
      quote:
        c.quote === P.WSOL
          ? 'SOL'
          : c.quote === P.USDC
            ? 'USDC'
            : c.quote === P.USDT
              ? 'USDT'
              : coins.get(c.quote)?.symbol || c.quote,
      ch5m: change(c, 5 * MIN, t),
      ch1h: change(c, H, t),
      ch6h: change(c, 6 * H, t),
      ch24h: change(c, 24 * H, t),
      vol5m: vol(c, 5 * MIN, t),
      vol1h: vol(c, H, t),
      vol24h: vol(c, 24 * H, t),
      buys1h: seen1h ? c.mins.sum(h1, 6) : null,
      sells1h: seen1h ? c.mins.sum(h1, 7) : null,
      traders1h: whoKnown(c, H, t) ? traders(c, H, t) : null,
      links: c.links,
      infoBy: 'launch',
      paper: paper(c, t),
      seen: Math.round(Math.max(c.seen, c.hole || 0)),
    };
    if (!small) o.spark = spark(c, t);
    return o;
  };
  // A market value that is only on paper: price x supply says millions, but hardly any money changes hands (tokens thrown at
  // thousands of wallets and traded for cents). A coin above $1M needs at least 0.03 % of its value traded in an hour to be listed,
  // and with less than 1 % of its value as money in its pools it needs 1 % traded (some of them trade with themselves).
  const paper = (c, t) => {
    const m = mcapOf(c);
    if (!m || m < 1e6) return false;
    const ms = Math.min(H, Math.max(5 * MIN, t - Math.max(c.seen, c.hole || 0)));
    const v = c.mins.sum(Math.floor((t - ms) / MIN), 5) * (H / ms),
      l = 2 * (c.rQuote * (quoteUsd(c.quote) || 0) + side(c));
    return v < m * 3e-4 || (l < m * 0.01 && v < m * 0.01);
  };
  // In mayhem mode pump.fun's own bot can drain a curve: it then looks nearly full with a few dollars in it. The numbers are true,
  // but it is not climbing anywhere, so a coin needs $100 of real money in its curve to stand in that list.
  const hollow = (c) => !(c.rQuote * (quoteUsd(c.quote) || 0) >= 100);
  const fine = (c) => c.symbol && c.price && c.supply;
  const climbs = (c, t) => !c.dex && t - c.last < 5 * MIN && fine(c) && !hollow(c) && fits(c);
  const cache = new Map();
  // what a list was sorted by travels along unseen, so that lists of several chains can be put together
  const keyed = (k, v) => Object.defineProperty(v, 'key', { value: k, enumerable: false });
  const board = async ({ list = 'climbing', sort = 'mcap', limit = 60 } = {}) => {
    const k = list + sort + limit,
      h = cache.get(k);
    if (h && Date.now() - h.at < 1000) return h.v;
    const t = now();
    let l = [];
    if (list === 'climbing') {
      for (const c of coins.values()) if (climbs(c, t)) l.push([progress(c) ?? -1, c]);
    } else if (list === 'open') {
      for (const c of coins.values()) if (c.dex && c.dexAt && fine(c)) l.push([c.dexAt, c]);
    } else if (list === 'new') {
      for (const c of coins.values()) if (c.fromBirth && !c.dex && fine(c)) l.push([c.born, c]);
    } else if (list === 'hot') {
      for (const c of coins.values()) if (fine(c) && t - c.last < 5 * MIN) l.push([heat(c, t), c]);
      l = l.filter((x) => x[0] > 0);
    } else {
      const f =
        {
          vol5m: (c) => vol(c, 5 * MIN, t),
          vol1h: (c) => vol(c, H, t),
          vol24h: (c) => vol(c, 24 * H, t),
          ch5m: (c) => change(c, 5 * MIN, t),
          ch1h: (c) => change(c, H, t),
          ch24h: (c) => change(c, 24 * H, t),
          traders1h: (c) => (whoKnown(c, H, t) ? traders(c, H, t) : null),
          age: (c) => c.dexAt || c.born,
        }[sort] || mcapOf;
      for (const c of coins.values())
        if (c.dex && fine(c) && t - c.last < H && c.rQuote * (quoteUsd(c.quote) || 0) > 500 && !paper(c, t))
          l.push([f(c) ?? -1e99, c]);
    }
    const v = l
      .sort((a, b) => b[0] - a[0])
      .slice(0, limit)
      .map((x) => keyed(x[0], view(x[1])));
    cache.set(k, { at: Date.now(), v });
    if (cache.size > 60) cache.clear();
    return v;
  };
  // Honest ranking: how many DIFFERENT wallets trade it and how much money comes in. Money alone does not help
  // (it counts only as a logarithm), a few wallets trading with themselves neither, and nobody can pay for a place.
  const heat = (c, t) => {
    const u = quoteUsd(c.quote);
    if (!u || c.rQuote * u < 1500 || paper(c, t)) return 0;
    const t5 = traders(c, 5 * MIN, t);
    if (t5 < 5) return 0;
    const m = Math.floor(t / MIN),
      v5 = c.mins.sum(m - 4, 5),
      b = c.mins.sum(m - 4, 6),
      s = c.mins.sum(m - 4, 7),
      t1 = traders(c, H, t);
    return (t5 + t1 / 8) * Math.log10(1 + v5) * (0.5 + b / (b + s + 1));
  };

  // ---- questions to the chain: whose pool is this, what is this coin called, how many are there
  let asking = false;
  const learn = async () => {
    if (asking || offline) return;
    asking = true;
    try {
      if (unknownPools.size) {
        const l = [...unknownPools].slice(0, 200),
          acc = await rpc.accounts(l, { lo: true });
        acc.forEach((b, i) => {
          const p = b?.owner === P.AMM ? P.readPool(b) : null;
          let ok = false;
          if (!p) {
            unknownPools.delete(l[i]);
            if (b) setPool(l[i], false);
            return;
          }
          const back = p.mint === P.WSOL || p.mint === P.USDC;
          if (back) [p.mint, p.quote] = [p.quote, p.mint];
          if (p.mint === P.WSOL || p.mint === P.USDC || p.mint === P.USDT || notPump.has(p.mint)) {
            setPool(l[i], false);
            return;
          }
          // is it the one pump.fun itself opened for the coin when it bonded? Only that one makes a dex.
          try {
            ok = !back && p.index === 0 && P.authOf(p.mint).toBase58() === p.maker;
          } catch {}
          setPool(l[i], { m: p.mint, q: p.quote, c: ok, r: back });
          let c = get(p.mint);
          if (!c) {
            c = fresh(p.mint);
            c.last = ok ? 0 : now();
            coins.set(p.mint, c);
          }
          if (ok) {
            if (!c.main) c.quote = p.quote;
            bond(c, null, false);
          }
        });
      }
      const need = [...coins.values()]
        .filter((c) => !c.known && Date.now() - c.asked > 60e3 && (c.last || c.watch))
        .sort((a, b) => b.watch - a.watch || b.dex - a.dex || b.last - a.last)
        .slice(0, 66);
      if (need.length) await know(need, { lo: true });
    } catch (e) {
      if (!/429/.test(e.message)) log('asking the chain:', e.message);
    }
    asking = false;
  };
  const know = async (list, o) => {
    for (const c of list) c.asked = Date.now();
    const keys = list.flatMap((c) => [c.mint, P.curveOf(c.mint), P.metaOf(c.mint)]),
      acc = await rpc.accounts(keys, o);
    list.forEach((c, i) => {
      const [mb, cb, xb] = acc.slice(i * 3, i * 3 + 3),
        m = mb && (mb.owner === P.TOKEN || mb.owner === P.TOKEN22) ? P.readMint(mb) : null,
        cu = cb?.owner === P.PUMP ? P.readCurve(cb) : null;
      if (!m || !cu) {
        c.not = true;
        coins.delete(c.mint);
        if (mb) {
          notPump.add(c.mint);
          if (notPump.size > 50000) notPump.clear();
        }
        return;
      }
      const x = m.name ? m : P.readMeta(xb) || {};
      c.name = clean(x.name, 64) || c.name || '?';
      c.symbol = clean(x.symbol, 20) || c.symbol || '?';
      c.uri = x.uri || c.uri;
      c.supply = m.supply;
      c.creator = cu.creator;
      c.known = true;
      c.mayhem = cu.mayhem;
      // how many coins the curve had to sell at the start. In mayhem mode pump.fun's own bot sells extra coins and changes the
      // curve while it runs, so the start cannot be worked out from today's numbers; those coins start like all normal ones.
      if (cu.mayhem) c.mayhem = true;
      if (cu.vQuote0 && Math.abs(cu.vToken - cu.rToken - GAP) < 1e9) c.k0 = cu.vQuote0 * (R0 + GAP);
      if (cu.vQuote0 && cu.vToken && !cu.mayhem && !c.fromBirth) {
        const v0 = (cu.vToken * cu.vQuote) / cu.vQuote0,
          x = v0 - (cu.vToken - cu.rToken);
        c.r0 = Math.abs(x - R0) < R0 * 0.001 ? R0 : x;
      }
      // full and emptied = it has already moved to its pool
      if (cu.full && !cu.vToken && !c.dex) {
        bond(c, null, false);
        if (!c.main) c.price = null;
      }
      if (!c.last && !cu.full) {
        Object.assign(c, {
          vToken: cu.vToken,
          vQuote: cu.vQuote,
          rToken: cu.rToken,
          rQuote: cu.rQuote,
          quote: cu.quote,
          stage: 'curve',
        });
        c.pq = cu.vQuote / cu.vToken;
        const u = quoteUsd(c.quote);
        c.price = u ? c.pq * u * 1e6 : null;
      }
      if (cu.full) {
        c.full = true;
        if (!c.dex) c.rToken = 0;
        if (!c.last) c.quote = cu.quote;
      }
      if (cu.slot && !c.born) c.slot = cu.slot;
      changed.add(c);
      dirty.add(c);
    });
  };
  // Somebody opens a coin: fill in what is missing, most important first.
  const open = async (mint) => {
    let c = get(mint);
    if (c?.known && c.price) {
      c.watch = Date.now();
      more(c);
      return c;
    }
    if (offline) return c;
    const tmp = c || fresh(mint);
    tmp.watch = Date.now();
    if (!tmp.known) {
      try {
        await know([tmp]);
      } catch {
        return c || null;
      }
      if (tmp.not) return null;
    }
    if (!coins.has(mint)) coins.set(mint, tmp);
    c = coins.get(mint);
    if (c.full && !c.price) await poolPrice(c);
    more(c);
    return c;
  };
  const poolPrice = async (c) => {
    const mint = c.mint;
    try {
      const quote = c.quote,
        addr = P.poolOf(mint, quote),
        [pb] = await rpc.accounts([addr]),
        p = pb?.owner === P.AMM ? P.readPool(pb) : null;
      if (p) {
        setPool(addr, { m: mint, q: quote, c: true });
        c.main = addr;
        c.pl[addr] = { own: true, usd: 0, t: now() / 1000 };
        const [b, q] = (await rpc.accounts([p.baseVault, p.quoteVault])).map(P.readAmount);
        c.dex = true;
        c.stage = 'pool';
        c.rToken = 0;
        c.rQuote = q;
        c.vToken = b;
        c.vQuote = q + p.virt;
        if (b && q) {
          c.pq = c.vQuote / b;
          const u = quoteUsd(quote);
          if (u) c.pl[addr].usd = Math.round(q * u);
          if (u && q * u >= 25) c.price = c.pq * u * 1e6;
        }
      }
    } catch (e) {
      log('pool of', mint, e.message);
    }
  };
  const more = (c) => {
    if (offline) return;
    wantMeta(c, 100);
    if (c.moreAt && Date.now() - c.moreAt < 5 * MIN) return;
    c.moreAt = Date.now();
    if (!c.past && !c.fromBirth) {
      c.past = true;
      history(c);
    }
    (async () => {
      if (c.slot && !c.born) {
        const t = await rpc.call('getBlockTime', [c.slot]).catch(() => null);
        if (t) c.born = t * 1000;
      }
      if (c.creator && c.creator !== P.NOKEY) {
        const r = await rpc
          .call(
            'getTokenAccountsByOwner',
            [c.creator, { mint: c.mint }, { encoding: 'base64', commitment: 'confirmed' }],
            { lo: true, until: 30e3 },
          )
          .catch(() => null);
        if (r) c.held = r.value.reduce((a, x) => a + (P.readAmount(Buffer.from(x.account.data[0], 'base64')) || 0), 0);
      }
      changed.add(c);
    })().catch((e) => log('more', e.message));
  };
  // The past of a coin somebody opens and we did not watch: its last 30 trades in full, and about 80 single moments spread over the last
  // day, so the chart is not empty. Those moments are real prices, but the money traded in between is not known (null in the candles).
  let histories = 0;
  const waiting = [];
  const history = async (c) => {
    if (histories >= 3) {
      if (waiting.length < 20) waiting.push(c);
      else c.past = false;
      return;
    }
    histories++;
    try {
      const addr = c.stage === 'pool' ? c.main || P.poolOf(c.mint, c.quote) : P.curveOf(c.mint),
        firstLive = c.ring.at(-1)?.sig,
        t0 = now(),
        all = [];
      let before = firstLive;
      for (let i = 0; i < 4; i++) {
        const l = await rpc
          .call(
            'getSignaturesForAddress',
            [addr, { limit: 1000, commitment: 'confirmed', ...(before && { before }) }],
            { until: 15e3 },
          )
          .catch(() => []);
        all.push(...l);
        if (l.length < 1000 || !l.at(-1).blockTime || t0 - l.at(-1).blockTime * 1000 > 24 * H) break;
        before = l.at(-1).signature;
      }
      const good = all.filter((s) => !s.err && s.blockTime);
      if (!good.length) return;
      const fullOnes = good.slice(0, 30),
        rest = good.slice(30).filter((s) => t0 - s.blockTime * 1000 < 24 * H),
        some = [];
      if (rest.length) {
        const from = rest[0].blockTime,
          step = Math.max(60, (from - rest.at(-1).blockTime) / 80);
        let next = from;
        for (const s of rest)
          if (s.blockTime <= next) {
            some.push(s);
            next = s.blockTime - step;
          }
      }
      const got = new Map();
      let i = 0;
      const jobs = [...fullOnes, ...some]; // four at a time
      await Promise.all(
        [1, 2, 3, 4].map(async () => {
          while (i < jobs.length && Date.now() - c.watch < 5 * MIN) {
            const s = jobs[i++],
              tx = await rpc
                .call(
                  'getTransaction',
                  [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
                  { lo: true, until: 20e3 },
                )
                .catch(() => null);
            if (!tx) continue;
            const ev = P.parseLogs(tx.meta?.logMessages).filter(
              (e) => e.kind === 'trade' && (e.where === 'pool' ? e.pool === addr : e.mint === c.mint),
            );
            if (ev.length) got.set(s.signature, ev);
          }
        }),
      );
      const mins = new Table(1500),
        secs = new Table(900),
        ring = [],
        full = new Set(fullOnes.map((s) => s.signature)),
        whole = fullOnes.every((s) => got.has(s.signature));
      for (const s of jobs.slice().reverse())
        for (const e of got.get(s.signature) || []) {
          const t = e.t * 1000,
            row = S.gsol.get(e.t),
            near = row && e.t - row.t < 900 ? row.usd : t0 - t < 24 * H ? sol.get() : null,
            u = quoteUsd(c.quote, near),
            price = u ? (e.vQuote / e.vToken) * u * 1e6 : null,
            usd = u ? e.quoteAmt * u : null,
            all = full.has(s.signature);
          if (price) {
            const n = all ? usd : NaN;
            mins.add(Math.floor(t / MIN), price, n, +e.buy, +!e.buy);
            if (all) secs.add(Math.floor(t / 1000), price, n, +e.buy, +!e.buy);
          }
          if (all) {
            ring.unshift({
              sig: s.signature,
              t,
              side: e.buy ? 'buy' : 'sell',
              user: e.user,
              usd: round(usd, 2),
              quote: e.quoteAmt / (c.quote === P.WSOL ? 1e9 : 1e6),
              tokens: e.tokens / 1e6,
              price: sig(price),
              mcap: price && c.supply ? round((price * c.supply) / 1e6, 0) : null,
            });
            if (price && t0 - t < H) seenWho(c, wallet(e.user), t);
          }
        }
      c.mins.before(mins.rows());
      c.secs.before(secs.rows());
      const have = new Set(c.ring.map((x) => x.sig));
      c.ring.push(...ring.filter((x) => !have.has(x.sig)));
      if (ring.length && whole && ring.at(-1).price && addr === c.main) c.seen = Math.min(c.seen, ring.at(-1).t);
      if (!c.last && ring[0]) c.last = ring[0].t;
      c.savedTo = 0;
      changed.add(c);
      dirty.add(c);
      if (c.price) c.fresh = true;
    } catch (e) {
      c.past = false;
      log('history', e.message);
    } finally {
      histories--;
      const n = waiting.pop();
      if (n) history(n);
    }
  };

  // ---- holders: all token accounts of the coin, counted; only when somebody looks, kept for a minute (longer for big coins)
  const holdersCache = new Map();
  const holders = async (mint) => {
    const h = holdersCache.get(mint);
    if (h && Date.now() - h.at < h.keep) return h.p;
    if (holdersCache.size > 300) holdersCache.delete(holdersCache.keys().next().value);
    const e = { at: Date.now(), keep: 60e3 };
    e.p = (async () => {
      const c = await open(mint);
      if (!c) return null;
      const own = new Map();
      let count = null;
      const pool = c.dex ? P.poolOf(mint, c.quote) : null,
        curve = P.curveOf(mint);
      const put = (o, a) => a > 0 && own.set(o, (own.get(o) || 0) + a);
      try {
        const [mb] = await rpc.accounts([mint]);
        let low = 0,
          list = [],
          n = 0;
        const cut = () => {
          list.sort((a, b) => b[1] - a[1]);
          list.length = Math.min(list.length, 60);
          low = list.length === 60 ? list[59][1] : 0;
        };
        await rpc.scan(
          'getProgramAccounts',
          [
            mb.owner,
            {
              encoding: 'base64',
              commitment: 'confirmed',
              dataSlice: { offset: 32, length: 40 },
              filters: [...(mb.owner === P.TOKEN ? [{ dataSize: 165 }] : []), { memcmp: { offset: 0, bytes: mint } }],
            },
          ],
          (d) => {
            if (d.length !== 40) return;
            const a = Number(d.readBigUInt64LE(32));
            if (!a) return;
            n++;
            if (a > low) {
              list.push([d.toString('hex', 0, 32), a]);
              if (list.length > 400) cut();
            }
          },
        );
        if (!n) throw new Error('empty');
        cut();
        for (const [h, a] of list) put(P.b58(Buffer.from(h, 'hex')), a);
        count = n;
        if (n > 5000) e.keep = n > 50000 ? 30 * MIN : 5 * MIN; // accounts with coins in them
      } catch (er) {
        const r = await rpc.call('getTokenLargestAccounts', [mint, { commitment: 'confirmed' }], { until: 6e3 }),
          acc = await rpc.accounts(r.value.map((v) => v.address));
        r.value.forEach((v, i) => acc[i] && put(P.b58(acc[i].subarray(32, 64)), +v.amount));
      }
      if (own.has(pool)) count -= count ? 1 : 0;
      if (own.has(curve) && count) count--; // pool and curve are not holders
      return {
        at: Date.now(),
        count,
        top: [...own]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 21)
          .map(([owner, a]) => ({
            owner,
            amount: a / 1e6,
            pct: c.supply ? round((a / c.supply) * 100, 2) : null,
            tag: owner === pool || owner === curve ? 'pool' : owner === c.creator ? 'creator' : null,
          })),
      };
    })().catch((er) => {
      holdersCache.delete(mint);
      log('holders', er.message);
      return null;
    });
    holdersCache.set(mint, e);
    return e.p;
  };

  // ---- x-ray: the first buyers. Live they are written down in book(). For a coin that was made before we looked, the start is read from
  // Solana: every transaction of its curve back to the one that made it, then the first ones in full. Whole or not at all.
  const readStart = async (c, from) => {
    const addr = P.curveOf(c.mint);
    let { all = [], before, i = 0 } = from || {};
    for (; ; i++) {
      if (i === 120) return 'many';
      if (i === 6 && !from) return { more: () => readStart(c, { all, before, i }) };
      const l = await rpc.call(
        'getSignaturesForAddress',
        [addr, { limit: 1000, commitment: 'confirmed', ...(before && { before }) }],
        { lo: !!from, until: 20e3, ...(c.readTry && { only: 'mainnet-beta' }) },
      );
      all = [...all.slice(-1000), ...l]; // only the oldest ones are needed
      if (l.length < 1000) break;
      before = l.at(-1).signature;
    }
    const jobs = all.filter((s) => !s.err).reverse(),
      x = X.begin(0);
    let made = false,
      full = false,
      n = 0;
    for (let i = 0; i < jobs.length && !full; i += 8) {
      if (i >= 400 || (!made && i >= 24)) break;
      const part = jobs.slice(i, i + 8),
        txs = await Promise.all(
          part.map((s) =>
            rpc.call(
              'getTransaction',
              [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
              { lo: !!from, until: 25e3 },
            ),
          ),
        );
      if (txs.some((t) => !t)) throw new Error('a transaction is missing');
      for (let j = 0; j < part.length && !full; j++)
        for (const e of P.parseTx(txs[j])) {
          if (e.kind === 'create' && e.mint === c.mint) {
            made = true;
            x.s = part[j].slot;
            x.all = bornWith(e);
            if (!c.born) c.born = e.t * 1000;
            c.launcher ||= e.user;
          }
          if (!made || e.kind !== 'trade' || e.where === 'pool' || e.mint !== c.mint || e.user === P.BOT) continue;
          const r = S.gsol.get(e.t),
            sun = r && e.t - r.t < 900 ? r.usd : null,
            u = quoteUsd(e.quote, sun);
          X.note(
            x,
            e.user,
            e.buy,
            e.t,
            part[j].slot,
            e.tokens / 1e6,
            sun || e.quote !== P.WSOL ? (u ? e.quoteAmt * u : null) : null,
          );
          n++;
          full = x.w.length === X.MAX;
        }
    }
    if (!made) {
      if (!c.readTry) {
        c.readTry = true;
        const again = () => readStart(c, { i: 0 });
        return from ? again() : { more: again };
      }
      throw new Error('the start is not there');
    } // a server that forgot old transactions
    x.read = true;
    x.end = x.w.length < X.MAX && (c.dex || jobs.length > 400);
    return x;
  };
  const programs = new Map(),
    hold = async (c, w) => {
      let p = programs.get(c.mint);
      if (!p) {
        const [mb] = await rpc.accounts([c.mint]);
        p = mb?.owner;
        if (p !== P.TOKEN && p !== P.TOKEN22) throw new Error('no coin there');
        if (programs.size > 2000) programs.clear();
        programs.set(c.mint, p);
      }
      const [mb, ...l] = await rpc.accounts([c.mint, ...w.map((a) => P.ataOf(c.mint, a, p))], { until: 8e3 }),
        out = l.map((b) => (b && b.owner === p ? (P.readAmount(b) || 0) / 1e6 : 0));
      out.supply = mb ? P.readMint(mb).supply / 1e6 : 0;
      return out; // how many coins there are right now, after burning
    };
  const xray = X.createXray({
    open,
    fill: offline ? null : readStart,
    hold: offline
      ? async () => {
          throw new Error('offline');
        }
      : hold,
    supply: (c) => (c.supply ? c.supply / 1e6 : null),
    log,
  });

  // ---- candles
  const candles = async (mint, tf = '1m', to, limit = 500) => {
    const c = get(mint);
    if (!c) return [];
    const end = to || 1e12,
      out = (r) => r.slice(-limit).map((x) => [x[0], sig(x[1]), sig(x[2]), sig(x[3]), sig(x[4]), round(x[5], 2)]);
    if (tf === '1s' || tf === '15s') return out(bigger(c.secs.rows(-Infinity, end), tf === '1s' ? 1 : 15));
    const step = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 }[tf];
    if (!step) return [];
    const mem = c.mins.rows(-Infinity, end / 60).map((r) => [r[0] * 60, ...r.slice(1)]),
      cut = mem.length ? mem[0][0] : 1e12,
      arr = (r) => [r.t, r.o, r.h, r.l, r.c, r.v ?? NaN];
    let old = [];
    if (c.id) {
      const from = Math.min(end, now() / 1000) - step * limit * 1.2;
      old = S.g1.all(c.id, from, Math.min(end, cut)).map(arr);
      const first = old.length ? old[0][0] : Math.min(end, cut);
      if (step >= 900) old = [...S.g15.all(c.id, from, Math.floor(first / 900) * 900).map(arr), ...old];
    }
    return out(bigger([...old, ...mem], step));
  };

  // ---- search
  const search = async (q) => {
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
      const c = await open(q);
      return c ? [view(c)] : [];
    }
    const s = q.replace(/^\$/, '').toLowerCase(),
      l = [],
      had = new Set();
    if (!s) return [];
    const rank = (c) => {
      const y = (c.symbol || '').toLowerCase(),
        n = (c.name || '').toLowerCase();
      return y === s ? 4 : y.startsWith(s) ? 3 : n.startsWith(s) ? 2 : y.includes(s) || n.includes(s) ? 1 : 0;
    };
    for (const c of coins.values()) {
      const r = rank(c);
      if (r) {
        l.push([r + (c.dex ? 0.5 : 0) + Math.log10(1 + (mcapOf(c) || 0)) / 10, c]);
        had.add(c.mint);
      }
    }
    const like = '%' + s.replace(/[\\%_]/g, '\\$&') + '%';
    for (const r of S.find.all(like, like))
      if (!had.has(r.mint)) {
        const c = get(r.mint);
        if (c) l.push([rank(c) + Math.log10(1 + (mcapOf(c) || 0)) / 10, c]);
      }
    return l
      .sort((a, b) => b[0] - a[0])
      .slice(0, 25)
      .map((x) => keyed(x[0], view(x[1])));
  };

  // ---- disk
  const save = (list) =>
    store.all(() => {
      for (const c of list) {
        const o = {};
        for (const k of KEEP) o[k] = c[k];
        c.id = S.put.get(c.mint, +c.dex, c.dexAt, c.symbol, c.name, Math.round(c.last || now()), JSON.stringify(o)).id;
        if (c.x?.dirty) S.fi.run(c.id, X.save(c.x));
      }
    });
  const writeCandles = (list, all) =>
    store.all(() => {
      const nowM = Math.floor(now() / MIN);
      for (const c of list) {
        if (!c.id) continue;
        const rows = c.mins.rows(c.savedTo, all ? Infinity : nowM);
        if (!rows.length) continue;
        const b = Buffer.alloc(c.users.size * 12);
        let n = 0;
        for (const [w, t] of c.users)
          if (t > now() - H) {
            b.writeDoubleLE(w, n);
            b.writeUInt32LE(Math.floor(t / 1000), n + 8);
            n += 12;
          }
        S.us.run(c.id, b.subarray(0, n));
        for (const r of rows) S.c1.run(c.id, r[0] * 60, r[1], r[2], r[3], r[4], r[5], r[6], r[7]);
        const f = Math.floor(rows[0][0] / 15) * 15;
        for (const r of bigger(c.mins.rows(f, Infinity), 15))
          if (r[0] !== f || c.mins.a[0] <= f || c.fromBirth)
            S.c15.run(c.id, r[0] * 60, r[1], r[2], r[3], r[4], r[5], r[6], r[7]);
        c.savedTo = rows.at(-1)[0];
      }
    });
  // Coins made on our own page are kept on the disk however small they are.
  const pinned = new Set();
  const flush = (all) => {
    const list = [...dirty].filter((c) => c.known && (c.dex || progress(c) >= 20 || pinned.has(c.mint)));
    dirty.clear();
    save(list);
    writeCandles(list, all);
    store.all(() => {
      for (const [p, m] of newPools.splice(0)) S.pool.run(p, m);
      for (const [w, [a, b]] of creatorAdd) S.cr.run(w, a, b, Math.round(now()));
      creatorAdd.clear();
      if (sol.get()) S.sol.run(Math.floor(now() / MIN) * 60, sol.get());
      if (Date.now() - lastArrive < 6e4) S.kv.run('alive', String(Date.now()));
    });
  };
  const saveTrades = (list) =>
    store.all(() => {
      for (const c of list) if (c.id && c.ring.length) S.tr.run(c.id, JSON.stringify(c.ring.slice(0, LIMIT.ring)));
    });
  // Forget quiet coins, oldest first when there are too many. Coins with a dex are on the disk and come back when needed.
  const forget = () => {
    const t = now(),
      gone = [];
    for (const c of coins.values()) {
      const q = t - c.last;
      if (Date.now() - c.watch < 10 * MIN) continue;
      if (
        c.dex
          ? q > LIMIT.quietDex && !(c.dexAt && t - c.dexAt < 6 * H)
          : q > (progress(c) > 20 ? 3 : 1) * LIMIT.quietCurve
      )
        gone.push(c);
      else {
        for (const [u, v] of c.users) if (v < t - H) c.users.delete(u);
        if (!c.dex && q > 5 * MIN) c.secs.trim(t / 1000 - 600);
      }
    }
    if (coins.size - gone.length > LIMIT.coins)
      gone.push(
        ...[...coins.values()]
          .filter((c) => !gone.includes(c) && Date.now() - c.watch > 10 * MIN)
          .sort((a, b) => progress(a) - progress(b) || a.last - b.last)
          .slice(0, coins.size - gone.length - LIMIT.coins),
      );
    const keep = gone.filter((c) => c.known && (c.dex || progress(c) >= 20 || pinned.has(c.mint)));
    save(keep);
    writeCandles(keep, true);
    saveTrades(keep);
    for (const c of gone) {
      coins.delete(c.mint);
      dirty.delete(c);
      changed.delete(c);
    }
    bonds = bonds.filter((b) => b > t - 864e5);
  };

  // ---- rounds
  let ticks = 0;
  const timers = [],
    every = (ms, f) =>
      timers.push(
        setInterval(() => {
          try {
            const r = f();
            r?.catch?.((e) => log('round', e.message));
          } catch (e) {
            log('round', e.stack);
          }
        }, ms),
      );
  const sent = new Map();
  const tick = () => {
    count10.push([Date.now(), nTrades]);
    while (count10.length > 11) count10.shift();
    if (!changed.size) return;
    const t = now(),
      l = [];
    for (const c of changed) {
      if (!c.symbol || !c.price) continue;
      if (c.tell) tell(c);
      const p = progress(c);
      if (c.dex || p >= 30) wantMeta(c, c.dex ? 50 : p / 2);
      else if (t - c.born > 9e4 && p < 5) continue;
      l.push([Date.now() - (sent.get(c.mint) || 0), c]);
    }
    changed.clear();
    if (!subs.tick.size || !l.length) return;
    l.sort((a, b) => b[0] - a[0]);
    const rest = l.slice(120);
    for (const x of rest) changed.add(x[1]);
    const out = l.slice(0, 120).map((x) => {
      sent.set(x[1].mint, Date.now());
      return view(x[1], true);
    });
    if (sent.size > 20000) sent.clear();
    emit('tick', out);
  };
  let stream,
    top = 0;
  if (!offline) {
    await sol.start();
    for (const r of S.recent.all(now() - 90 * MIN, 3000)) if (!coins.has(r.mint)) wake(r);
    for (const r of S.opened.all(150)) if (!coins.has(r.mint)) wake(r);
    stream = createStream(settings.ws, {
      accounts: SOL_POOLS,
      onAccount: sol.put,
      late: () => (lastEvent ? now() - lastEvent : 0),
      onGap: (ms) => {
        gap();
        if (ms > 2 * MIN) for (const c of coins.values()) c.hole = now();
      },
      onTx: (s, l, sl) => {
        if (top && sl > top + 5) gap();
        if (sl > top) top = sl;
        try {
          onTx(s, l, sl);
        } catch (e) {
          log('trade', e.stack);
        }
      },
      log,
    });
    every(1000, tick);
    every(60e3, () => {
      const x = {
        ...stream.stats(),
        gaps,
        cuts,
        cutLost,
        ...meta.stats(),
        rpc: rpc.stats(),
        mem: Math.round(process.memoryUsage().rss / 1e6),
        heap: Math.round(process.memoryUsage().heapUsed / 1e6),
        db: Math.round(store.size()),
        coins: coins.size,
      };
      log('stats', JSON.stringify(x));
    });
    every(700, learn);
    every(15e3, () => flush(false));
    every(30e3, forget);
    every(10 * MIN, () => saveTrades([...coins.values()].filter((c) => c.id && now() - c.last < 11 * MIN)));
    every(H, () => store.tidy(now()));
    setTimeout(() => store.tidy(now()), 60e3).unref();
    // a hole in the data (stream gone for more than two minutes) is remembered, sums over it are not shown as whole
    every(3000, lostBond);
    every(5000, () => {
      if (lastArrive && Date.now() - lastArrive > 2 * MIN) for (const c of coins.values()) c.hole = now();
    });
  }
  return {
    // what we know already, without asking Solana
    peek: (mint) => {
      const c = get(mint);
      return c && c.symbol && c.price ? view(c) : null;
    },
    keep: (mint) => {
      pinned.add(mint);
      const c = coins.get(mint);
      if (c) dirty.add(c);
    },
    // the real number of coins, after a burn
    supply: (mint, n) => {
      const c = coins.get(mint);
      if (c && n > 0 && Math.round(n * 1e6) !== c.supply) {
        c.supply = Math.round(n * 1e6);
        changed.add(c);
        dirty.add(c);
      }
    },
    status: async () => {
      const t = now(),
        a = count10[0],
        b = count10.at(-1);
      let cl = 0;
      for (const c of coins.values()) if (climbs(c, t)) cl++;
      const quiet = lastArrive ? Date.now() - lastArrive : null;
      return {
        now: Math.round(t),
        live: !!lastEvent && quiet < 10e3 && t - lastEvent < 25e3 && !!sol.get(),
        lagMs: lastEvent ? Math.round(Math.max(quiet, Math.min(t - lastEvent, 864e5))) : null,
        solUsd: round(sol.get()),
        since,
        coins: coins.size,
        climbing: cl,
        dexes: S.dexes.get().n,
        bonded24h: bonds.length,
        tradesPerSec: a && b && b[0] > a[0] ? round(((b[1] - a[1]) / (b[0] - a[0])) * 1000, 0) : 0,
      };
    },
    board,
    candles,
    holders,
    search,
    xray,
    coin: async (mint) => {
      const c = await open(mint);
      if (!c) return null;
      const r = c.creator && S.gcr.get(c.creator),
        x = creatorAdd.get(c.creator) || [0, 0];
      return {
        ...view(c),
        desc: c.desc,
        banner: c.banner,
        creatorStats: { coins: (r?.coins || 0) + x[0], bonded: (r?.bonded || 0) + x[1], since },
      };
    },
    trades: async (mint, limit = 60) => {
      const c = get(mint);
      if (!c) return [];
      c.watch = Date.now();
      return c.ring.slice(0, limit);
    },
    on: (k, f) => {
      subs[k]?.add(f);
      return () => subs[k]?.delete(f);
    },
    stop: async () => {
      timers.forEach(clearInterval);
      stream?.stop();
      sol.stop();
      meta.stop();
      for (const c of coins.values()) if (c.dex) dirty.add(c);
      const l = [...dirty];
      flush(true);
      saveTrades(l);
    },
    stats: () => ({
      ...stream?.stats(),
      rpc: rpc.stats(),
      meta: meta.stats(),
      mem: Math.round(process.memoryUsage().rss / 1e6),
      dbMb: Math.round(store.size()),
      pools: pools.size,
      unknownPools: unknownPools.size,
      gaps,
      sol: sol.each(),
    }),
    test: {
      onTx,
      addCut,
      coins,
      pools,
      setPool,
      tick,
      flush,
      saveTrades,
      view,
      sol,
      gap,
      know: (c) => {
        c.known = true;
      },
    },
  };
}
