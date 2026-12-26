// The engine for one chain next to Solana. It gives the pages the same things as the one for Solana (server/engine), out of what Flap's
// contract and the pools of its coins write on that chain. Flap coins: 1 billion each, a curve, and at 800 million sold they bond into a pool.
import { Table, bigger, W } from '../engine/table.mjs';
import { createStore } from '../engine/store.mjs';
import { clean } from '../engine/meta.mjs';
import * as X from '../engine/first.mjs';
import { asker, hex } from './ask.mjs';
import * as F from './flap.mjs';

const MIN = 60e3,
  H = 3600e3,
  DAY = 864e5,
  RING = 30,
  RING_OPEN = 200;
const round = (v, d = 2) => (v == null || !isFinite(v) ? null : +v.toFixed(d)),
  sig = (v) => (v == null || !isFinite(v) ? null : +v.toPrecision(7)),
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a wallet as a number: enough to count different ones, and small
const wallet = (w) => parseInt(w.slice(2, 14), 16);

export async function create({ id, cfg, db, log: say, meta, usd, offline = false }) {
  const log = (...a) => say(id + ':', ...a),
    store = createStore(db, log),
    S = store.S,
    ask = asker(cfg.rpc, log),
    calls = cfg.calls ? asker(cfg.calls, log) : ask,
    deep = cfg.deep ? asker(cfg.deep, log, { ms: 25e3 }) : ask,
    openAsk = cfg.open ? asker(cfg.open, log) : null,
    Z = F.ZERO;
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
  let caught = false,
    shift = 0,
    last = +(store.kv('block') || 0),
    heardAt = 0,
    lastTrade = 0,
    nTrades = 0,
    whole = +(store.kv('whole') || 0),
    stop = false;
  const now = () => Date.now() + shift,
    count10 = [];
  let since = +(store.kv('since') || 0),
    bonds = db
      .prepare('SELECT dex_at t FROM eng_coins WHERE dex=1 AND dex_at>=?')
      .all(Date.now() - DAY)
      .map((r) => r.t)
      .filter((t) => t >= since);
  const quotes = new Map(),
    changed = new Set(),
    dirty = new Set(),
    creatorAdd = new Map(),
    notOurs = new Map();

  // ---- one coin. Coins and money are counted whole here (not in smallest units), a price is dollars for one coin.
  const fresh = (mint) => ({
    mint,
    name: null,
    symbol: null,
    uri: null,
    born: null,
    creator: null,
    launcher: null,
    tx0: null,
    quote: null,
    stage: 'curve',
    dex: false,
    dexAt: null,
    r: null,
    h: null,
    k: null,
    full: null,
    sold0: null,
    tax: null,
    price: null,
    pq: null,
    rQuote: 0,
    seen: now(),
    fromBirth: false,
    last: 0,
    mins: new Table(1500),
    secs: new Table(400),
    users: new Map(),
    ring: [],
    got: 0,
    sold: 0,
    held: null,
    main: null,
    upTo: 0,
    img: null,
    banner: null,
    desc: null,
    links: { x: null, tg: null, web: null },
    meta: 0,
    metaAt: 0,
    known: false,
    asked: 0,
    watch: 0,
    id: null,
    savedTo: 0,
    whoFrom: 0,
  });
  const KEEP = [
    'name',
    'symbol',
    'uri',
    'born',
    'creator',
    'launcher',
    'tx0',
    'quote',
    'stage',
    'r',
    'h',
    'k',
    'full',
    'sold0',
    'tax',
    'price',
    'pq',
    'rQuote',
    'seen',
    'fromBirth',
    'last',
    'got',
    'sold',
    'held',
    'main',
    'upTo',
    'img',
    'banner',
    'desc',
    'links',
    'meta',
    'metaAt',
    'known',
    'whoFrom',
  ];
  const wake = (row) => {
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
    if (f && (c.x = X.load(f.j)) && c.x.at < whole) X.stop(c.x);
    if (c.seen < whole && c.last < whole - 2 * MIN) c.hole = whole;
    coins.set(c.mint, c);
    if (c.main && !pools.has(c.main)) pools.set(c.main, { mint: c.mint, upTo: c.upTo });
    return c;
  };
  const get = (mint) => coins.get(mint) || ((r) => (r ? wake(r) : null))(S.get.get(mint));

  // Dollars for one unit of what the coin is traded against. Unknown stays unknown, then the coin has no price and stands in no list.
  const quoteUsd = (q) =>
    q === Z || q === cfg.wrapped
      ? usd.get(cfg.money)
      : q && cfg.usd[q]
        ? 1
        : ((x) => (x && now() - x.at < 5 * MIN ? x.usd : null))(quotes.get(q));
  const lookQuotes = async () => {
    // coins traded against another coin: its price out of its own pool, when $50,000 or more lie in it
    if (!cfg.factory) return;
    const want = new Set();
    for (const c of coins.values())
      if (
        c.quote &&
        (quoteUsd(c.quote) == null) | quotes.has(c.quote) &&
        c.quote !== Z &&
        !cfg.usd[c.quote] &&
        now() - c.last < 30 * MIN
      )
        want.add(c.quote);
    const native = usd.get(cfg.money),
      sides = [[cfg.wrapped, native], ...Object.keys(cfg.usd).map((a) => [a, 1])];
    for (const q of [...want].slice(0, 25)) {
      const o = quotes.get(q) || {};
      if (o.no > Date.now()) continue;
      quotes.set(q, o);
      if (!o.pool) {
        const [dec, ...ps] = await calls.many([
          [q, F.sel('decimals()')],
          ...sides.map(([a]) => [cfg.factory, F.sel('getPair(address,address)') + F.pad(q) + F.pad(a)]),
        ]);
        let best = null;
        if (F.small(dec) === 18)
          for (let i = 0; i < ps.length; i++) {
            const p = F.one(ps[i]);
            if (!p || p === Z) continue;
            const [r] = await calls.many([[p, F.sel('getReserves()')]]),
              v = F.pair(r);
            if (!v) continue;
            const [a, b] = q < sides[i][0] ? v : [v[1], v[0]],
              money = (b / 1e18) * (sides[i][1] || 0);
            if (money >= 5e4 && money > (best?.money || 0))
              best = { pool: p, first: q < sides[i][0], side: i, money, usd: money / (a / 1e18) };
          }
        if (!best) {
          o.no = Date.now() + 30 * MIN;
          continue;
        }
        Object.assign(o, best, { at: now() });
        continue;
      }
      const [r] = await calls.many([[o.pool, F.sel('getReserves()')]]),
        v = F.pair(r);
      if (v) {
        const [a, b] = o.first ? v : [v[1], v[0]],
          money = (b / 1e18) * (sides[o.side][1] || 0);
        if (money >= 4e4) {
          o.usd = money / (a / 1e18);
          o.at = now();
        } else delete o.pool;
      }
    }
  };
  // How far a coin is: the money in its curve against the money it needs. The same number Flap shows.
  const progress = (c) =>
    c.dex ? 100 : c.k && c.pq ? Math.min(100, Math.max(0, (c.rQuote / F.curve.needs(c)) * 100)) : null;
  const missing = (c) => {
    if (c.dex) return 0;
    const u = quoteUsd(c.quote);
    return u && c.k && c.pq ? Math.max(0, F.curve.needs(c) - c.rQuote) * u : null;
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
    const uri = F.place(c.uri);
    if (!uri) {
      c.meta = 2;
      return;
    }
    c.meta = 1;
    c.metaAt = Date.now();
    meta.ask({ mint: c.mint, uri }, p, (r) => {
      c.tries = (c.tries || 0) + 1;
      if (!r.ok && !r.img) return;
      c.desc = r.desc ?? c.desc;
      if (r.links) c.links = r.links;
      if (r.img) c.img = r.img;
      if (r.banner) c.banner = r.banner;
      c.meta = r.img || c.tries > 4 ? 2 : 1;
      changed.add(c);
      dirty.add(c);
    });
  };
  const fine = (c) => c.symbol && c.price,
    tell = (c) => {
      if (c.tell && fine(c)) {
        c.tell = false;
        if (now() - c.dexAt < 5 * MIN) emit('open', view(c));
      }
    };
  const bond = (c, t, pool, block) => {
    if (pool && pool !== c.main) {
      c.main = pool;
      pools.set(pool, { mint: c.mint, upTo: block - 1 });
    }
    c.stage = 'pool';
    if (c.dex) {
      if (t && !c.dexAt) c.dexAt = t;
      return;
    }
    c.dex = true;
    if (t) {
      c.dexAt = t;
      if (t >= since) bonds.push(t);
      if (c.creator) bump(c.creator, 0, 1);
      c.tell = true;
    }
    wantMeta(c, 90);
    save([c]);
    changed.add(c);
  };

  // ---- what happened, one transaction after the other
  const book = (c, e, buy, user, tokens, quoteAmt, touched) => {
    const t = e.t * 1000,
      u = quoteUsd(c.quote),
      money = u ? quoteAmt * u : null,
      price = u ? c.pq * u : null;
    c.last = Math.max(c.last, t);
    lastTrade = Math.max(lastTrade, t);
    if (caught) nTrades++;
    if (user === c.creator || user === c.launcher) buy ? (c.got += tokens) : (c.sold += tokens);
    X.note(c.x, user, buy, e.t, e.block, tokens, money);
    const tr = {
      sig: e.tx,
      t,
      side: buy ? 'buy' : 'sell',
      user,
      usd: round(money, money < 1 ? 4 : 2),
      quote: quoteAmt,
      tokens,
      price: sig(price),
      mcap: price ? round(price * F.ALL, 0) : null,
    };
    c.ring.unshift(tr);
    const max = Date.now() - c.watch < 10 * MIN ? RING_OPEN : RING;
    if (c.ring.length > max * 1.3) c.ring.length = max;
    const x = touched.get(c) || { t, usd: 0, b: 0, s: 0, who: [] };
    x.usd += money || 0;
    x.who.push(wallet(user));
    buy ? x.b++ : x.s++;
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
    if (c.stage === 'pool' && c.rQuote * u < 25) return; // next to no money in it: such a pool can show any price
    const price = c.pq * u;
    if (!(price > 0) || !isFinite(price)) return;
    const prev = c.price;
    c.price = price;
    if (!x) return;
    c.mins.add(Math.floor(x.t / MIN), price, x.usd, x.b, x.s, prev);
    c.secs.add(Math.floor(x.t / 1000), price, x.usd, x.b, x.s, prev);
    for (const w of x.who) {
      const o = c.users.get(w);
      if (o ? o < x.t : c.users.size < 20000) c.users.set(w, x.t);
    }
    if (worth(c)) dirty.add(c);
  };
  const worth = (c) => c.dex || cfg.loose || progress(c) >= 20 || pinned.has(c.mint);
  const tx = (l) => {
    // all records of one transaction, in their order
    const touched = new Map(),
      sums = new Set();
    for (const e of l) if (e.kind === 'create') make(e);
    for (const e of l) {
      if (e.kind === 'create' || e.kind === 'move') continue;
      if (e.kind === 'sync' || e.kind === 'swap') {
        const p = pools.get(e.at);
        if (!p || e.block <= p.upTo) continue;
        const c = get(p.mint);
        if (!c || c.stage !== 'pool') continue;
        const first = c.mint < (c.quote === Z ? cfg.wrapped || p.other || '' : c.quote),
          is0 = p.first ?? first;
        if (p.first == null && c.quote === Z && !cfg.wrapped && !p.other) continue;
        if (e.kind === 'sync') {
          const [a, b] = is0 ? [e.a, e.b] : [e.b, e.a];
          if (a > 0 && b > 0) {
            c.rQuote = b;
            c.pq = b / a;
            sums.add(c);
          }
          continue;
        }
        const inC = is0 ? e.in0 : e.in1,
          outC = is0 ? e.out0 : e.out1,
          inQ = is0 ? e.in1 : e.in0,
          outQ = is0 ? e.out1 : e.out0,
          buy = outC > inC,
          n = Math.abs(outC - inC),
          q = Math.abs(inQ - outQ);
        if (!(n > 0) || !c.pq) continue;
        // who sold stands only in the coin's own record: the wallet that sent the coins into the pool
        const m = buy ? null : l.filter((x) => x.kind === 'move' && x.at === c.mint && x.to === e.at).at(-1);
        book(c, e, buy, buy ? e.to : m?.from || e.by, n, q, touched);
        continue;
      }
      let c = get(e.coin);
      if (e.kind === 'buy' || e.kind === 'sell') {
        if (!c) {
          if (coins.size >= cfg.coins + 300) continue;
          c = fresh(e.coin);
          c.seen = whole || e.t * 1000;
          coins.set(e.coin, c);
        }
        if (c.stage === 'pool') continue;
        if (!(e.pq > 0)) continue;
        c.pq = e.pq;
        if (c.k) c.rQuote = Math.max(0, Math.sqrt(c.k * e.pq) - c.r);
        if (c.fromBirth && !c.launcher && e.tx === c.tx0) c.launcher = e.user;
        book(c, e, e.kind === 'buy', e.user, e.tokens, e.quoteAmt, touched);
        continue;
      }
      if (e.kind === 'dex') {
        if (!c) {
          c = fresh(e.coin);
          coins.set(e.coin, c);
        }
        if (e.t) bond(c, e.t * 1000, e.pool, e.block);
        c.rQuote = e.quoteAmt;
        if (e.tokens > 0) {
          c.pq = e.quoteAmt / e.tokens;
          sums.add(c);
        }
        continue;
      }
      if (!c) continue;
      if (e.kind === 'curve') {
        c.r = e.r;
        c.h = e.h;
        c.k = e.k;
      } else if (e.kind === 'full') c.full = e.full;
      else if (e.kind === 'quote') c.quote = e.quote;
      else if (e.kind === 'tax2' || !c.tax2) {
        c.tax = e.tax;
        if (e.kind === 'tax2') c.tax2 = true;
      }
      if (c.fromBirth && c.k && c.full && c.quote) {
        c.known = true;
        if (!c.pq) {
          c.pq = F.curve.price(c, 0);
          sums.add(c);
        } else c.rQuote = Math.max(0, Math.sqrt(c.k * c.pq) - c.r);
      }
    }
    // a price only moves with the state at the end of a transaction, so a pump and dump inside of one leaves no fake candle
    for (const c of sums) if (!touched.has(c)) settle(c);
    for (const [c, x] of touched) settle(c, x);
  };
  const make = (e) => {
    if (get(e.coin)) return;
    const c = fresh(e.coin),
      t = e.t * 1000;
    Object.assign(c, {
      name: clean(e.name, 64) || '?',
      symbol: clean(e.symbol, 20) || '?',
      uri: e.uri,
      born: t,
      creator: e.by === cfg.vault ? null : e.by,
      tx0: e.tx,
      seen: t,
      fromBirth: true,
      last: t,
      x: X.begin(e.block),
    });
    coins.set(e.coin, c);
    changed.add(c);
    if (c.creator) bump(c.creator, 1, 0);
  };

  // ---- reading the chain
  const logs = async (a, f, from, to) => {
    let l;
    try {
      l = await a.call('eth_getLogs', [{ ...f, fromBlock: hex(from), toBlock: hex(to) }]);
    } catch (e) {
      if (to > from && /max results|too many results|response size|more than \d+ results/i.test(e.message)) {
        const m = Math.floor((from + to) / 2);
        return [...(await logs(a, f, from, m)), ...(await logs(a, f, m + 1, to))];
      }
      throw e;
    }
    if (!Array.isArray(l)) throw new Error('no list');
    return l.map(F.read).filter(Boolean);
  };
  const inOrder = (l) => {
    l.sort((a, b) => a.block - b.block || a.i - b.i);
    let part = [],
      t = 0;
    for (const e of l) {
      if (part.length && part[0].tx !== e.tx) {
        tx(part);
        part = [];
      }
      part.push(e);
      if (e.t > t) t = e.t;
    }
    if (part.length) tx(part);
  };
  // which side of the pool is the coin? Its address decides; on chains where we don't name the wrapped money, the pool itself is asked once.
  const sides = async (list) => {
    const l = list.filter((a) => pools.get(a) && pools.get(a).first == null);
    if (!l.length) return;
    const r = await calls.many(l.map((a) => [a, F.sel('token0()')]));
    l.forEach((a, i) => {
      const p = pools.get(a),
        t = F.one(r[i]);
      if (p && t) p.first = t === p.mint;
    });
  };
  const poolLogs = async (list, from, to) => {
    const out = await logs(ask, { address: list, topics: [F.POOL] }, from, to),
      sold = [...new Set(out.filter((e) => e.kind === 'swap').map((e) => e.at))];
    if (sold.length)
      out.push(
        ...(await logs(
          ask,
          { address: sold.map((p) => pools.get(p).mint), topics: [F.T.move, null, sold.map((p) => '0x' + F.pad(p))] },
          from,
          to,
        )),
      );
    return out;
  };
  // Every pool remembers how far it was read. Pools with trades (or with somebody on the page) are asked every few seconds, sleeping ones once a minute.
  const poolRound = async (to) => {
    const t = now(),
      at = Date.now(),
      seenNow = (p) => at - (coins.get(p.mint)?.watch || 0) < 3 * MIN,
      list = [...pools]
        .filter(([, p]) => p.upTo < to && (seenNow(p) || at - (p.asked || 0) > (isHot(p, t) ? 8e3 : MIN)))
        .sort((a, b) => seenNow(b[1]) - seenNow(a[1]) || (a[1].asked || 0) - (b[1].asked || 0))
        .slice(0, cfg.perRound || 40)
        .sort((a, b) => a[1].upTo - b[1].upTo)
        .map((x) => x[0]);
    await sides(list);
    for (let i = 0; i < list.length && !stop; i += 10) {
      const l = list.slice(i, i + 10).filter((a) => pools.has(a)),
        low = Math.min(...l.map((a) => pools.get(a).upTo)) + 1,
        from = Math.max(low, to - cfg.back);
      if (from > low)
        for (const a of l) {
          const p = pools.get(a),
            c = coins.get(p.mint);
          if (c && p.upTo < from - 1) {
            c.hole = t - (to - from) * cfg.block * 1000;
            X.stop(c.x);
          }
        }
      for (let a = from; a <= to; a += cfg.poolSpan) {
        const end = Math.min(to, a + cfg.poolSpan - 1),
          got = await poolLogs(l, a, end);
        for (const e of got) if (e.t == null) e.t = await timeOf(e.block);
        inOrder(got);
        for (const k of l) {
          const p = pools.get(k);
          if (p && p.upTo < end) p.upTo = end;
        }
      }
      for (const k of l) {
        const p = pools.get(k);
        if (!p) continue;
        p.asked = Date.now();
        if (p.start) {
          const c = get(p.mint);
          if (c) {
            c.seen = p.start;
            changed.add(c);
          }
          delete p.start;
        }
      }
    }
  };
  const isHot = (p, t) => {
    const c = coins.get(p.mint);
    return !!c && (Date.now() - c.watch < 10 * MIN || t - c.last < 30 * MIN || (c.dexAt && t - c.dexAt < 6 * H));
  };
  const piece = async (from, to, a = ask) => {
    const x = await logs(a, { address: cfg.portal, topics: [F.PORTAL] }, from, to);
    for (const e of x)
      if (e.kind === 'dex') e.t = x.find((o) => o.block === e.block && o.t)?.t || (await timeOf(e.block));
    inOrder(x);
    return x.length;
  };
  const times = new Map(),
    timeOf = async (b) => {
      let v = times.get(b);
      if (!v) {
        v = parseInt((await ask.call('eth_getBlockByNumber', [hex(b), false])).timestamp, 16);
        times.set(b, v);
        if (times.size > 500) times.clear();
      }
      return v;
    };
  let running = false,
    lateSince = 0,
    shiftAt = 0;
  const round1 = async () => {
    if (running || stop) return;
    running = true;
    try {
      const head = parseInt(await ask.call('eth_blockNumber'), 16) - cfg.lag;
      if (!(head > 0)) throw new Error('no block number');
      if (Date.now() - shiftAt > 5 * MIN) {
        const t = parseInt((await ask.call('eth_getBlockByNumber', [hex(head), false])).timestamp, 16) * 1000;
        if (Math.abs(t - Date.now()) < H) shift = t + cfg.lag * cfg.block * 1000 - Date.now();
        shiftAt = Date.now();
      }
      if (!last || head - last > cfg.back) {
        last = head - cfg.back;
        const t = await timeOf(last)
          .then((t) => t * 1000)
          .catch(() => now() - cfg.back * cfg.block * 1000);
        store.kv('whole', (whole = t));
        if (!since) store.kv('since', (since = t));
        for (const c of coins.values()) {
          c.hole = t;
          X.stop(c.x);
        }
      }
      const far = head - last > cfg.span * 6 && (cfg.deep || cfg.deepSpan),
        span = far ? cfg.deepSpan : cfg.span;
      let bad = 0;
      while (last < head && !stop) {
        const to = Math.min(head, last + span);
        try {
          await piece(last + 1, to, far ? deep : ask);
        } catch (e) {
          if (++bad > (far ? 7 : 3)) {
            if (!far) throw e;
            log('could not read back', e.message);
            last = head - cfg.span;
            const t = now() - cfg.span * cfg.block * 1000;
            store.kv('whole', (whole = t));
            store.kv('since', (since = t));
            for (const c of coins.values()) {
              c.hole = t;
              X.stop(c.x);
            }
            break;
          }
          await wait((far ? 4000 : 1500) * bad);
          continue;
        }
        bad = 0;
        last = to;
        if (head - last > span) await wait(far ? cfg.deepPause || 400 : cfg.pause || 120);
      }
      if (!caught && !stop) {
        caught = true;
        count10.length = 0;
        log('has read everything up to now,', coins.size, 'coins');
      }
      heardAt = Date.now();
      if (lateSince) {
        log('reading again after', Math.round((Date.now() - lateSince) / 1000), 's');
        lateSince = 0;
      }
    } catch (e) {
      if (!lateSince) {
        lateSince = Date.now();
        log('late:', e.message);
      }
    } finally {
      running = false;
    }
  };

  // ---- coins that bonded before we started: their pools are found by who trades right now, then the coin and Flap both have to name each other
  const seenPools = new Set();
  let sampled = 0;
  const findOld = async () => {
    if (!openAsk || !last) return;
    const l = await openAsk.call('eth_getLogs', [
      { topics: [F.T.swap], fromBlock: hex(last - 38), toBlock: hex(last) },
    ]);
    sampled++;
    const fresh1 = [...new Set(l.map((x) => x.address.toLowerCase()))].filter(
      (a) => !seenPools.has(a) && !pools.has(a),
    );
    if (!fresh1.length) return;
    if (seenPools.size > 60000) seenPools.clear();
    const r = await calls.many(
      fresh1.flatMap((a) => [
        [a, F.sel('token0()')],
        [a, F.sel('token1()')],
      ]),
    );
    fresh1.forEach((a) => seenPools.add(a));
    for (let i = 0; i < fresh1.length; i++) {
      const m = [F.one(r[i * 2]), F.one(r[i * 2 + 1])].find((x) => x && /(7777|8888)$/.test(x));
      if (!m || get(m)?.main) continue;
      const c = await learnOne(m).catch(() => null);
      if (c?.dex && c.main === fresh1[i]) coins.set(m, c);
    }
  };
  // Everything about one coin from the contracts themselves. null = Flap does not know it.
  const CALLS = (m) => [
    [cfg.portal, F.sel('getTokenV5(address)') + F.pad(m)],
    [m, F.sel('name()')],
    [m, F.sel('symbol()')],
    [m, F.sel('metaURI()')],
    [m, F.sel('mainPool()')],
    [m, F.sel('buyTaxRate()')],
    [m, F.sel('sellTaxRate()')],
    [m, F.sel('taxRate()')],
  ];
  const fillIn = (c, r) => {
    const s = F.state(r[0]);
    if (!s || (s.status !== 1 && s.status !== 4)) return false;
    c.name = c.name || clean(F.str(r[1]), 64) || '?';
    c.symbol = c.symbol || clean(F.str(r[2]), 20) || '?';
    c.uri = c.uri || F.str(r[3]) || null;
    Object.assign(c, { r: s.r, h: s.h, k: s.k, full: s.full, quote: s.quote });
    if (!c.tax) {
      const [b, sl, one] = [5, 6, 7].map((i) => F.small(r[i]));
      c.tax = sl > 0 || b > 0 ? [b || 0, sl || 0] : one > 0 ? [one, one] : [0, 0];
    }
    if (s.status === 1) {
      if (!c.last || !c.pq) {
        c.pq = s.pq;
      }
      c.rQuote = Math.max(0, Math.sqrt(c.k * c.pq) - c.r);
    }
    c.known = true;
    return s;
  };
  const learnOne = async (m) => {
    const r = await calls.many([CALLS(m)].flat()),
      c = get(m) || fresh(m),
      s = fillIn(c, r);
    if (!s) return null;
    if (s.status === 4) {
      let p = F.one(r[4]);
      if ((!p || p === Z) && cfg.factory)
        p = F.one(
          (
            await calls.many([
              [
                cfg.factory,
                F.sel('getPair(address,address)') + F.pad(m) + F.pad(s.quote === Z ? cfg.wrapped : s.quote),
              ],
            ])
          )[0],
        );
      c.dex = true;
      c.stage = 'pool';
      if (p && p !== Z) await joinPool(c, p);
    }
    const u = quoteUsd(c.quote);
    if (u && c.pq && (c.stage === 'curve' || c.rQuote * u >= 25)) c.price = c.pq * u;
    coins.set(m, c);
    changed.add(c);
    dirty.add(c);
    return c;
  };
  const joinPool = async (c, p) => {
    c.main = p;
    const [t0, res] = await calls.many([
        [p, F.sel('token0()')],
        [p, F.sel('getReserves()')],
      ]),
      v = F.pair(res),
      a = F.one(t0);
    if (!v || !a) return;
    const first = a === c.mint,
      [x, y] = first ? v : [v[1], v[0]];
    if (x > 0 && y > 0 && !c.pq) {
      c.rQuote = y / 1e18;
      c.pq = y / x;
    }
    if (!pools.has(p)) {
      pools.set(p, {
        mint: c.mint,
        upTo: Math.max(0, last - cfg.past),
        first,
        start: now() - cfg.past * cfg.block * 1000,
      });
      if (!c.last) c.last = now() - 29 * MIN;
    } // its last hour is read in the next round
  };
  let learning = false;
  const learn = async () => {
    if (learning || !last) return;
    learning = true;
    try {
      const l = [...coins.values()]
        .filter((c) => !c.known && Date.now() - c.asked > MIN)
        .sort((a, b) => b.watch - a.watch || b.last - a.last)
        .slice(0, 10);
      if (l.length) {
        for (const c of l) c.asked = Date.now();
        const r = await calls.many(l.flatMap((c) => CALLS(c.mint))),
          n = CALLS(Z).length;
        for (let i = 0; i < l.length; i++) {
          const c = l[i],
            s = fillIn(c, r.slice(i * n, i * n + n));
          if (!s) {
            coins.delete(c.mint);
            continue;
          }
          if (s.status === 4 && !c.main) {
            const p = F.one(r[i * n + 4]);
            c.dex = true;
            c.stage = 'pool';
            if (p && p !== Z) await joinPool(c, p);
          }
          settle(c);
        }
      }
      // made through Flap's helper contract: then the person behind it is the wallet that sent the transaction
      const w = [...coins.values()].find(
        (c) => !c.creator && c.tx0 && !c.whoAsked && (c.dex || c.watch || progress(c) >= 20 || cfg.loose),
      );
      if (w) {
        w.whoAsked = true;
        const t = await calls.call('eth_getTransactionByHash', [w.tx0]).catch(() => null);
        if (t?.from) {
          w.creator = t.from.toLowerCase();
          bump(w.creator, 1, w.dex ? 1 : 0);
          for (const x of w.ring)
            if (x.user === w.creator && !w.launcher) x.side === 'buy' ? (w.got += x.tokens) : (w.sold += x.tokens);
          changed.add(w);
          dirty.add(w);
        }
      }
    } catch (e) {
      log('asking contracts:', e.message);
    } finally {
      learning = false;
    }
  };
  // Once a minute the contract itself is asked about the coins that stand in the lists. If a public server left something out, the truth wins.
  const seen = { asked: 0, off: 0 },
    check = async () => {
      if (!caught || offline) return;
      const t = now(),
        l = [...coins.values()]
          .filter((c) => c.known && !c.dex && c.pq && t - c.last > 15e3 && (cfg.loose || progress(c) >= 15))
          .sort((a, b) => !!b.odd - !!a.odd || (a.checked || 0) - (b.checked || 0) || progress(b) - progress(a))
          .slice(0, 40),
        had = l.map((c) => c.last);
      if (!l.length) return;
      const r = await calls.many(l.map((c) => [cfg.portal, F.sel('getTokenV5(address)') + F.pad(c.mint)]));
      l.forEach((c, i) => {
        c.checked = Date.now();
        const s = F.state(r[i]);
        if (!s || c.last !== had[i] || c.dex) {
          c.odd = 0;
          return;
        }
        seen.asked++;
        const other = s.status === 4 || (s.status === 1 && s.pq > 0 && Math.abs(s.pq / c.pq - 1) > 0.005);
        if (!other) {
          c.odd = 0;
          return;
        }
        if (c.odd !== c.last) {
          c.odd = c.last;
          return;
        }
        seen.off++;
        c.odd = 0;
        if (s.status === 4) {
          c.known = false;
          c.asked = 0;
          return;
        }
        c.pq = s.pq;
        c.rQuote = Math.max(0, Math.sqrt(c.k * c.pq) - c.r);
        settle(c);
      }); // the first time it may only be a trade we get in a second
    };
  const open = async (mint) => {
    let c = get(mint);
    if (c?.known && c.price) {
      c.watch = Date.now();
      more(c);
      return c;
    }
    if (offline) return c;
    const no = notOurs.get(mint);
    if (no > Date.now()) return null;
    try {
      c = await learnOne(mint);
    } catch {
      return c || null;
    }
    if (!c) {
      notOurs.set(mint, Date.now() + 2 * MIN);
      if (notOurs.size > 5000) notOurs.clear();
      return null;
    }
    c.watch = Date.now();
    more(c);
    return c;
  };
  const more = (c) => {
    if (offline) return;
    wantMeta(c, 100);
    if (!c.creator || (c.moreAt && Date.now() - c.moreAt < 2 * MIN)) return;
    c.moreAt = Date.now();
    calls
      .many([[c.mint, F.sel('balanceOf(address)') + F.pad(c.creator)]])
      .then(([r]) => {
        const v = F.val(r);
        if (v != null) {
          c.held = v;
          c.heldAt = c.got - c.sold;
          changed.add(c);
        }
      })
      .catch(() => {});
  };
  // coins sent to an address nobody has the key of
  const goneMap = new Map(),
    gone = async (mint) => {
      const h = goneMap.get(mint);
      if (h && Date.now() - h.at < 3 * MIN) return h.v;
      if (!(await open(mint))) return null;
      const r = await calls.many([
          [mint, F.sel('balanceOf(address)') + F.pad(F.DEAD)],
          [mint, F.sel('totalSupply()')],
          [mint, F.sel('balanceOf(address)') + F.pad(Z)],
        ]),
        sup = F.val(r[1]);
      if (sup == null) throw new Error('no answer');
      const n = (F.val(r[0]) || 0) + (F.val(r[2]) || 0) + Math.max(0, F.ALL - sup),
        v = n >= 1 ? { coins: Math.floor(n), pct: +((n / F.ALL) * 100).toPrecision(4) } : null;
      goneMap.set(mint, { at: Date.now(), v });
      if (goneMap.size > 500) goneMap.delete(goneMap.keys().next().value);
      return v;
    };

  // ---- x-ray: the first buyers of a coin that was made before this was built. We know the transaction that made it, so its first records can be read again.
  const readStart = async (c) => {
    if (!c.tx0) return 'unseen';
    const a = cfg.deep ? deep : ask,
      r = await calls.call('eth_getTransactionReceipt', [c.tx0]),
      b0 = parseInt(r?.blockNumber, 16);
    if (!(b0 > 0)) throw new Error('its first transaction is not there');
    const x = X.begin(b0),
      head = last;
    let from = b0,
      n = 0;
    while (from <= head && x.w.length < X.MAX) {
      if (n++ === 25) {
        x.end = true;
        break;
      }
      const to = Math.min(head, from + cfg.span),
        l = (await logs(a, { address: cfg.portal, topics: [F.PORTAL] }, from, to)).filter((e) => e.coin === c.mint);
      l.sort((a, b) => a.block - b.block || a.i - b.i);
      if (n === 1 && !l.some((e) => e.kind === 'create')) throw new Error('its start is not there');
      for (const e of l)
        if (e.kind === 'buy' || e.kind === 'sell') X.note(x, e.user, e.kind === 'buy', e.t, e.block, e.tokens, null);
      from = to + 1;
      if (from <= head) await wait(cfg.pause || 120);
    }
    x.read = true;
    x.end ||= x.w.length < X.MAX && c.dex;
    return x;
  };
  const hold = async (c, w) =>
    (await calls.many(w.map((a) => [c.mint, F.sel('balanceOf(address)') + F.pad(a)]))).map((r) => {
      const v = F.val(r);
      if (v == null) throw new Error('no balance');
      return v;
    });

  // ---- what goes out (the same sums as for Solana)
  const covered = (c, ms, t) =>
    (c.fromBirth && (!c.hole || c.hole < t - ms)) || Math.max(c.seen, c.hole || 0) <= t - ms;
  const change = (c, ms, t) => {
    if (!c.price) return null;
    const m0 = Math.floor((t - ms) / MIN),
      i0 = c.mins.at(m0);
    let p = i0 < 0 || (!covered(c, ms, t) && c.mins.a[i0 * W] < m0 - 20) ? null : c.mins.a[i0 * W + 4];
    if (p == null && c.mins.n && ((c.fromBirth && c.born > t - ms) || covered(c, ms, t))) p = c.mins.a[1];
    return p ? round((c.price / p - 1) * 100, 1) : null;
  };
  const vol = (c, ms, t) => (covered(c, ms, t) ? round(c.mins.sum(Math.floor((t - ms) / MIN) + 1, 5), 0) : null);
  const traders = (c, ms, t) => {
      const from = (Math.floor((t - ms) / MIN) + 1) * MIN;
      let n = 0;
      for (const v of c.users.values()) if (v >= from) n++;
      return n;
    },
    whoKnown = (c, ms, t) => covered(c, ms, t) && !(c.whoFrom > t - ms);
  const spark = (c, t) => {
    if (!c.mins.n) return [];
    const o = [];
    for (let i = 39; i >= 0; i--) {
      const p = c.mins.close(Math.floor((t - i * 1.5 * MIN) / MIN));
      if (p != null) o.push(round(p * F.ALL, 0));
    }
    return o;
  };
  const mcapOf = (c) => (c.price ? c.price * F.ALL : null),
    unit = (q) => (q === Z || q === cfg.wrapped ? cfg.money : cfg.usd[q] || coins.get(q)?.symbol || 'another coin');
  const view = (c, small) => {
    const t = now(),
      u = quoteUsd(c.quote),
      h1 = Math.floor((t - H) / MIN) + 1,
      seen1h = covered(c, H, t),
      held = c.held != null ? c.held + (c.got - c.sold) - (c.heldAt || 0) : c.got - c.sold;
    const o = {
      mint: c.mint,
      chain: id,
      name: c.name,
      symbol: c.symbol,
      img: c.img,
      mcap: round(mcapOf(c), 0),
      price: sig(c.price),
      supply: F.ALL,
      liq: u && c.price ? round(c.rQuote * u * (c.stage === 'pool' ? 2 : 1), 0) : null,
      stage: c.stage,
      dex: c.dex,
      progress: round(progress(c), 1),
      toBondUsd: round(missing(c), 0),
      dexAt: c.dexAt,
      born: c.born,
      creator: c.creator,
      tax: c.tax ? c.tax.map((x) => x / 100) : null,
      creatorHeldPct: c.creator && (c.held != null || c.fromBirth) ? round((Math.max(0, held) / F.ALL) * 100, 2) : null,
      creatorSold: c.creator && (c.fromBirth || c.sold) ? round((c.sold / F.ALL) * 100, 2) : null,
      quote: unit(c.quote),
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
  const paper = (c, t) => {
    const m = mcapOf(c);
    if (!m || m < 1e6) return false;
    const ms = Math.min(H, Math.max(5 * MIN, t - Math.max(c.seen, c.hole || 0))),
      v = c.mins.sum(Math.floor((t - ms) / MIN), 5) * (H / ms),
      l = 2 * c.rQuote * (quoteUsd(c.quote) || 0);
    return v < m * 3e-4 || (l < m * 0.01 && v < m * 0.01);
  };
  const inUsd = (c) => c.rQuote * (quoteUsd(c.quote) || 0),
    climbs = (c, t, all) =>
      !c.dex &&
      fine(c) &&
      progress(c) != null &&
      (all && cfg.loose ? t - c.last < DAY : t - c.last < 5 * MIN && inUsd(c) >= 100);
  const heat = (c, t) => {
    if (inUsd(c) < 1500 || paper(c, t)) return 0;
    const t5 = traders(c, 5 * MIN, t);
    if (t5 < 5) return 0;
    const m = Math.floor(t / MIN),
      v5 = c.mins.sum(m - 4, 5),
      b = c.mins.sum(m - 4, 6),
      s = c.mins.sum(m - 4, 7),
      t1 = traders(c, H, t);
    return (t5 + t1 / 8) * Math.log10(1 + v5) * (0.5 + b / (b + s + 1));
  };
  const cache = new Map(),
    keyed = (k, v) => Object.defineProperty(v, 'key', { value: k, enumerable: false });
  // alone = somebody looks at this chain only: on a quiet chain it then shows everything from the last day
  const board = async ({ list = 'climbing', sort = 'mcap', limit = 60, alone = false } = {}) => {
    const k = [list, sort, limit, alone].join(),
      h = cache.get(k);
    if (h && Date.now() - h.at < 1000) return h.v;
    const t = now();
    let l = [];
    if (list === 'climbing') {
      for (const c of coins.values()) if (climbs(c, t, alone)) l.push([progress(c), c]);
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
        if (c.dex && fine(c) && t - c.last < (cfg.loose ? DAY : H) && inUsd(c) > 500 && !paper(c, t))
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
  const xray = X.createXray({
    open,
    fill: offline ? null : readStart,
    hold: offline
      ? async () => {
          throw new Error('offline');
        }
      : hold,
    supply: () => F.ALL,
    log,
  });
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
  const search = async (q) => {
    const s = q.replace(/^\$/, '').toLowerCase(),
      l = [],
      had = new Set();
    if (!s) return [];
    const rank = (c) => {
        const y = (c.symbol || '').toLowerCase(),
          n = (c.name || '').toLowerCase();
        return y === s ? 4 : y.startsWith(s) ? 3 : n.startsWith(s) ? 2 : y.includes(s) || n.includes(s) ? 1 : 0;
      },
      put = (c) => {
        const r = rank(c);
        if (r) {
          l.push([r + (c.dex ? 0.5 : 0) + Math.log10(1 + (mcapOf(c) || 0)) / 10, c]);
          had.add(c.mint);
        }
      };
    for (const c of coins.values()) put(c);
    const like = '%' + s.replace(/[\\%_]/g, '\\$&') + '%';
    for (const r of S.find.all(like, like))
      if (!had.has(r.mint)) {
        const c = get(r.mint);
        if (c) put(c);
      }
    return l
      .sort((a, b) => b[0] - a[0])
      .slice(0, 25)
      .map((x) => keyed(x[0], view(x[1])));
  };

  // ---- disk
  const pinned = new Set(),
    save = (list) =>
      store.all(() => {
        for (const c of list) {
          const o = {};
          for (const k of KEEP) o[k] = c[k];
          if (c.main) o.upTo = pools.get(c.main)?.upTo || c.upTo;
          c.id = S.put.get(
            c.mint,
            +c.dex,
            c.dexAt,
            c.symbol,
            c.name,
            Math.round(c.last || now()),
            JSON.stringify(o),
          ).id;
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
  const flush = (all) => {
    const l = [...dirty].filter((c) => c.known && worth(c));
    dirty.clear();
    save(l);
    writeCandles(l, all);
    store.all(() => {
      for (const [w, [a, b]] of creatorAdd) S.cr.run(w, a, b, Math.round(now()));
      creatorAdd.clear();
      if (last) S.kv.run('block', String(last));
    });
  };
  const saveTrades = (l) =>
    store.all(() => {
      for (const c of l) if (c.id && c.ring.length) S.tr.run(c.id, JSON.stringify(c.ring.slice(0, RING)));
    });
  const forget = () => {
    const t = now(),
      out = [];
    for (const c of coins.values()) {
      if (Date.now() - c.watch < 10 * MIN) continue;
      const q = t - c.last;
      if (
        c.dex
          ? q > (cfg.loose ? 3 * DAY : 45 * MIN) && !(c.dexAt && t - c.dexAt < DAY)
          : q > (cfg.loose ? DAY : (progress(c) > 20 ? 3 : 1) * 20 * MIN)
      )
        out.push(c);
      else for (const [u, v] of c.users) if (v < t - H) c.users.delete(u);
      if (q > 10 * MIN) c.secs.trim(t / 1000 - 900);
    }
    if (coins.size - out.length > cfg.coins) {
      const had = new Set(out);
      out.push(
        ...[...coins.values()]
          .filter((c) => !had.has(c) && Date.now() - c.watch > 10 * MIN)
          .sort((a, b) => progress(a) - progress(b) || a.last - b.last)
          .slice(0, coins.size - out.length - cfg.coins),
      );
    }
    const keep = out.filter((c) => c.known && worth(c));
    save(keep);
    writeCandles(keep, true);
    saveTrades(keep);
    for (const c of out) {
      coins.delete(c.mint);
      dirty.delete(c);
      changed.delete(c);
    }
    bonds = bonds.filter((b) => b > t - DAY);
    if (pools.size > 1500)
      for (const [k, p] of pools)
        if (!coins.has(p.mint)) {
          pools.delete(k);
          if (pools.size < 1200) break;
        }
  };

  // ---- rounds
  const timers = [],
    every = (ms, f) =>
      timers.push(
        setInterval(() => {
          try {
            f()?.catch?.((e) => log('round', e.message));
          } catch (e) {
            log('round', e.stack);
          }
        }, ms),
      ),
    sent = new Map();
  const tick = () => {
    count10.push([Date.now(), nTrades]);
    while (count10.length > 31) count10.shift();
    if (!changed.size) return;
    const t = now(),
      l = [];
    for (const c of changed) {
      if (!fine(c)) continue;
      if (c.tell) tell(c);
      const p = progress(c);
      if (c.dex || p >= 25 || cfg.loose) wantMeta(c, c.dex ? 50 : p / 2);
      else if (t - c.born > 9e4 && p < 5) continue;
      l.push([Date.now() - (sent.get(c.mint) || 0), c]);
    }
    changed.clear();
    if (!subs.tick.size || !l.length) return;
    l.sort((a, b) => b[0] - a[0]);
    for (const x of l.slice(80)) changed.add(x[1]);
    emit(
      'tick',
      l.slice(0, 80).map((x) => {
        sent.set(x[1].mint, Date.now());
        return view(x[1], true);
      }),
    );
    if (sent.size > 10000) sent.clear();
  };
  if (!offline) {
    for (const r of db
      .prepare(
        "SELECT mint, json_extract(j,'$.main') p, json_extract(j,'$.upTo') u FROM eng_coins WHERE dex=1 AND at>=? ORDER BY at DESC LIMIT 600",
      )
      .all(Date.now() - 14 * DAY))
      if (r.p) pools.set(r.p, { mint: r.mint, upTo: r.u || 0 });
    for (const r of S.recent.all(Date.now() - (cfg.loose ? DAY : 90 * MIN), cfg.coins)) if (!coins.has(r.mint)) wake(r);
    for (const r of S.opened.all(60)) if (!coins.has(r.mint)) wake(r);
    // pools have a round of their own, so that new coins and trades never wait for them
    const swim = async () => {
      if (caught)
        try {
          await poolRound(last);
        } catch (e) {
          if (!wet) log('pools:', e.message);
          wet = true;
        }
      if (!stop) setTimeout(swim, 2000).unref();
    };
    let wet = false;
    setTimeout(swim, 3000).unref();
    const go = async () => {
      const t = Date.now();
      await round1();
      if (!stop) timers.push(setTimeout(go, Math.max(300, cfg.every - (Date.now() - t))).unref());
      if (timers.length > 60) timers.splice(20, 20);
    };
    go();
    every(1000, tick);
    every(1500, learn);
    every(15e3, () => flush(false));
    every(45e3, forget);
    every(MIN, lookQuotes);
    every(20e3, check);
    setTimeout(() => lookQuotes().catch(() => {}), 6e3).unref();
    every(10 * MIN, () => saveTrades([...coins.values()].filter((c) => c.id && now() - c.last < 11 * MIN)));
    every(H, () => store.tidy(now()));
    if (openAsk) {
      const f = async () => {
        try {
          await findOld();
        } catch (e) {
          if (!/usage limit|429/.test(e.message)) log('looking for older coins:', e.message);
        }
        if (!stop) setTimeout(f, sampled < 20 ? 12e3 : 90e3).unref();
      };
      setTimeout(f, 15e3).unref();
    }
  }
  return {
    id,
    cfg,
    board,
    candles,
    search,
    gone,
    xray,
    peek: (mint) => {
      const c = get(mint);
      return fine(c || {}) ? view(c) : null;
    },
    has: (mint) => coins.has(mint) || !!S.get.get(mint),
    keep: (mint) => {
      pinned.add(mint);
      const c = coins.get(mint);
      if (c) dirty.add(c);
    },
    supply: () => {},
    holders: async () => null,
    status: async () => {
      const t = now(),
        a = count10[0],
        b = count10.at(-1);
      let cl = 0,
        there = 0;
      for (const c of coins.values()) {
        if (climbs(c, t)) cl++;
        if (climbs(c, t, true)) there++;
      }
      const quiet = heardAt ? Date.now() - heardAt : null,
        price = usd.get(cfg.money);
      return {
        now: Math.round(t),
        live: quiet != null && quiet < cfg.every * 3 + 15e3 && !!price,
        lagMs: quiet,
        since,
        coins: coins.size,
        climbing: cl,
        there,
        loose: !!cfg.loose,
        dexes: S.dexes.get().n,
        bonded24h: bonds.length,
        tradesPerSec: a && b && b[0] > a[0] ? round(((b[1] - a[1]) / (b[0] - a[0])) * 1000, 1) : 0,
      };
    },
    coin: async (mint) => {
      const c = await open(mint);
      if (!c || !c.symbol) return null;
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
      stop = true;
      timers.forEach((t) => {
        clearInterval(t);
        clearTimeout(t);
      });
      for (let i = 0; i < 30 && running; i++) await wait(100);
      for (const c of coins.values()) if (c.dex) dirty.add(c);
      const l = [...dirty];
      flush(true);
      saveTrades(l);
    },
    stats: () => ({
      block: last,
      coins: coins.size,
      pools: pools.size,
      hot: [...pools.values()].filter((p) => isHot(p, now())).length,
      ...ask.stats(),
      check: seen,
      quotes: Object.fromEntries(
        [...quotes].filter((q) => q[1].usd).map(([k, v]) => [k.slice(0, 8), +v.usd.toPrecision(4)]),
      ),
      sampled,
      seenPools: seenPools.size,
    }),
    test: {
      inOrder,
      coins,
      pools,
      view,
      tick,
      flush,
      get,
      setLast: (n) => {
        last = n;
      },
      setSince: (n) => {
        since = n;
      },
      learnOne,
    },
  };
}
