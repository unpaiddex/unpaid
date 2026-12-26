// What a coin's market looks like right now: on the curve, moving, or in its own pool.
import * as X from './pump.mjs';

export function createMarkets(rpc) {
  let set,
    setAt = 0,
    setting;
  const fixed = new Map(),
    now = new Map(),
    busy = new Map();
  /** pump.fun's own settings and fee table, read again every ten minutes. */
  const settings = async () => {
    if (set && Date.now() - setAt < 600e3) return set;
    return (setting ??= rpc
      .accounts([X.GLOBAL, X.CONFIG, X.CURVE_FEES, X.POOL_FEES], 'confirmed')
      .then(({ rows: [g, c, a, b] }) => {
        setAt = Date.now();
        return (set = {
          global: X.readGlobal(g),
          config: X.readConfig(c),
          curve: X.readTiers(a),
          pool: X.readTiers(b),
        });
      })
      .catch((e) => {
        if (set) return set;
        throw e;
      })
      .finally(() => {
        setting = null;
      }));
  };
  const fresh = async (mint) => {
    const st = await settings();
    let f = fixed.get(mint);
    if (!f) {
      const curve = X.curveOf(mint),
        pool = X.poolOf(mint),
        {
          rows: [m, c, p],
        } = await rpc.accounts([mint, curve, pool]);
      if (!m || ![X.TOKEN, X.T22].includes(m.owner) || m.data.length < 82) return { mint, stage: 'none' };
      const cv = X.readCurve(c),
        pl = X.readPool(p);
      if (!cv && !pl) return { mint, stage: 'none' };
      f = {
        mint,
        token: m.owner,
        decimals: m.data[44],
        curve,
        pool,
        bag: X.ata(mint, curve, m.owner),
        ...(pl && { baseVault: pl.baseVault, quoteVault: pl.quoteVault }),
      };
      if (cv && cv.quote !== X.WSOL) f.pair = cv.quote;
      if (fixed.size > 3000) fixed.delete(fixed.keys().next().value);
      fixed.set(mint, f);
    }
    if (f.pair) return { ...f, stage: 'pair' };
    if (f.baseVault) {
      const {
          slot,
          rows: [p, bv, qv, m],
        } = await rpc.accounts([f.pool, f.baseVault, f.quoteVault, mint]),
        pl = X.readPool(p);
      if (!pl) throw Error('pool not readable');
      const b = X.tokenAmount(bv),
        q = X.tokenAmount(qv) + pl.extra,
        supply = m.data.readBigUInt64LE(36),
        fees = X.feeAt(st.pool, b ? (q * (pl.mayhem ? 10n ** 15n : supply)) / b : 0n);
      if (st.config.ownFees && pl.own) fees.creator = Number(pl.own);
      if (pl.creator === X.SYS) fees.creator = 0;
      return {
        ...f,
        stage: 'pool',
        slot,
        q,
        b,
        realQ: q - pl.extra,
        supply,
        fees,
        creator: pl.creator,
        mayhem: pl.mayhem,
        cashback: pl.cashback,
      };
    }
    const {
        slot,
        rows: [c, bag, p],
      } = await rpc.accounts([f.curve, f.bag, f.pool]),
      cv = X.readCurve(c),
      pl = X.readPool(p);
    if (pl) {
      f.baseVault = pl.baseVault;
      f.quoteVault = pl.quoteVault;
      return fresh(mint);
    }
    if (!cv) return { ...f, stage: 'none' };
    // Coins that filled up before PumpSwap existed went to Raydium: an empty curve and no pool of pump.fun's own.
    if (cv.complete || !cv.b) return { ...f, stage: cv.b || cv.realQ ? 'moving' : 'else', slot };
    const fees = X.feeAt(st.curve, (cv.q * (cv.mayhem ? cv.supply : 10n ** 15n)) / cv.b);
    if (st.global.ownFees && cv.own) fees.creator = Number(cv.own);
    if (cv.creator === X.SYS) fees.creator = 0;
    fees.lp = 0;
    if (st.global.tax && BigInt(slot) <= cv.bornSlot) fees.pump += Number(st.global.tax);
    return {
      ...f,
      stage: 'curve',
      slot,
      q: cv.q,
      b: cv.b,
      left: cv.left,
      realQ: cv.realQ,
      bal: X.tokenAmount(bag) ?? 0n,
      move: st.global.move,
      supply: cv.supply,
      fees,
      creator: cv.creator,
      mayhem: cv.mayhem,
      cashback: cv.cashback,
    };
  };
  /** At most one question to Solana per coin and `maxAge`, no matter how many people look. */
  const get = (mint, maxAge = 1500) => {
    const have = now.get(mint);
    if (have && Date.now() - have.at < maxAge) return Promise.resolve(have);
    if (busy.has(mint)) return busy.get(mint);
    const p = fresh(mint)
      .then((m) => {
        const o = { ...m, at: Date.now() };
        if (now.size > 2000) now.delete(now.keys().next().value);
        now.set(mint, o);
        return o;
      })
      .finally(() => busy.delete(mint));
    busy.set(mint, p);
    return p;
  };
  return { get, settings };
}
/** The part the page needs, numbers as text. */
export const forPage = (m) => ({
  stage: m.stage,
  mint: m.mint,
  token: m.token,
  decimals: m.decimals,
  slot: m.slot,
  at: m.at,
  ...(m.q != null && {
    q: '' + m.q,
    b: '' + m.b,
    supply: '' + m.supply,
    fees: m.fees,
    mayhem: m.mayhem,
    realQ: '' + m.realQ,
  }),
  ...(m.stage === 'curve' && { left: '' + m.left, bal: '' + m.bal, move: '' + m.move }),
});
