// The switchboard: Solana's engine and one engine for each other chain, together they look like one. A 0x address is asked at the chain that
// knows the coin, everything else goes to Solana. status() stays Solana's (payments are in SOL) and carries the other chains next to it.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { createMeta } from '../engine/meta.mjs';
import { isEvm, plain } from '../address.mjs';
import { create as createChain } from './engine.mjs';
import { createUsd } from './usd.mjs';
import { place } from './flap.mjs';
import { CHAINS } from './list.mjs';

export const KEY = {
  climbing: (c) => c.progress ?? -1,
  open: (c) => c.dexAt || 0,
  new: (c) => c.born || 0,
  age: (c) => c.dexAt || c.born || 0,
};
/** Lists of several chains as one, by the same rule each of them was sorted with. */
export const merge = (lists, by, limit) => {
  const l = lists.flatMap((x) => x.map((c, i) => [c.key ?? by?.(c) ?? -i, c]));
  return l
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map((x) => x[1]);
};
export async function create({ ctx, sol, log, only = Object.keys(CHAINS) }) {
  const usd = createUsd({ log }),
    meta = createMeta({ dir: join(ctx.dataDir, 'img'), log, jobs: 5, place }),
    E = {},
    where = new Map();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms).unref()),
    prices = usd.start([...new Set(only.map((id) => CHAINS[id].money))]);
  await Promise.race([prices, wait(4000)]);
  for (const id of only)
    try {
      const db = new DatabaseSync(join(ctx.dataDir, `chain-${id}.db`));
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=4000; PRAGMA cache_size=-4000;');
      E[id] = await createChain({ id, cfg: CHAINS[id], db, log, meta, usd });
    } catch (e) {
      log('could not start', id, e.stack);
    }
  const all = Object.values(E);
  const of = (m) => {
    const k = where.get(m);
    if (k) return E[k];
    const e = all.find((e) => e.has(m));
    if (e) {
      if (where.size > 20000) where.clear();
      where.set(m, e.id);
    }
    return e || null;
  };
  /** A coin nobody has seen yet: every chain is asked. Should two know the address, the one with more money in it wins. */
  const coin = async (m0) => {
    const m = plain(m0);
    if (!isEvm(m)) return sol.coin(m);
    const e = of(m);
    if (e) return e.coin(m);
    const l = (await Promise.all(all.map((e) => e.coin(m).catch(() => null))))
      .filter(Boolean)
      .sort((a, b) => (b.liq || 0) - (a.liq || 0));
    if (l[0]) where.set(m, l[0].chain);
    return l[0] || null;
  };
  const to = (m, f, none) => {
    m = plain(m);
    if (!isEvm(m)) return f(sol, m);
    const e = of(m);
    return e ? f(e, m) : none;
  };
  let st = { at: 0, v: null };
  const chains = async () => {
    if (Date.now() - st.at < 1000) return st.v;
    const v = {};
    for (const e of all) {
      const s = await e.status();
      v[e.id] = {
        live: s.live,
        since: s.since,
        coins: s.coins,
        climbing: s.climbing,
        there: s.there,
        loose: s.loose,
        dexes: s.dexes,
        bonded24h: s.bonded24h,
        tradesPerSec: s.tradesPerSec,
      };
    }
    st = { at: Date.now(), v };
    return v;
  };
  return {
    ...sol,
    coin,
    chainIds: Object.keys(E),
    status: async (mint) => {
      const s = await sol.status(),
        m = plain(mint),
        e = isEvm(m) && of(m);
      if (!e) return { ...s, chains: await chains() };
      return { ...(await e.status()), solUsd: s.solUsd, chain: e.id };
    },
    board: async ({ chain, ...q } = {}) => {
      if (chain === 'sol') return sol.board({ ...q, chain });
      if (chain && chain !== 'all') return E[chain] ? E[chain].board({ ...q, alone: true }) : [];
      return merge(
        await Promise.all([sol.board({ ...q, chain: 'sol' }), ...all.map((e) => e.board(q))]),
        KEY[q.list || 'climbing'] || KEY[q.sort] || (q.list === 'hot' ? null : (c) => c[q.sort] ?? c.mcap ?? -1e99),
        q.limit || 60,
      );
    },
    search: async (q) => {
      const m = plain(q);
      if (isEvm(m)) {
        const c = await coin(m);
        return c ? [c] : [];
      }
      const l = await sol.search(q);
      if (l.some((c) => c.mint === q)) return l;
      return merge([l, ...(await Promise.all(all.map((e) => e.search(q).catch(() => []))))], null, 25);
    },
    candles: (m, ...a) => to(m, (e, m) => e.candles(m, ...a), []),
    trades: (m, ...a) => to(m, (e, m) => e.trades(m, ...a), []),
    holders: (m) => to(m, (e, m) => e.holders(m), null),
    xray: (m) => to(m, (e, m) => e.xray(m), null),
    gone: (m) => to(m, (e, m) => e.gone?.(m) ?? null, null),
    peek: (m) => to(m, (e, m) => e.peek?.(m), null),
    keep: (m) => to(m, (e, m) => e.keep?.(m)),
    supply: (m, n) => {
      if (!isEvm(plain(m))) sol.supply?.(m, n);
    },
    on: (k, f) => {
      const off = [sol, ...all].map((e) => e.on(k, f));
      return () => off.forEach((o) => o());
    },
    stop: async () => {
      usd.stop();
      await Promise.all([...all.map((e) => e.stop()), sol.stop?.()]);
      meta.stop();
    },
    stats: () => ({
      ...sol.stats?.(),
      usd: usd.all(),
      chainMeta: meta.stats(),
      chains: Object.fromEntries(all.map((e) => [e.id, e.stats()])),
    }),
    chainEngines: E,
  };
}
