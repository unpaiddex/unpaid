// Buys our own coin with the ad money (and the coin's creator fees, if they belong to this wallet) and burns it.
// Everything here is built around one question: can somebody trade around these purchases and take the money home?
import * as X from './pump.mjs';
const n = (d, at) => d.readBigUInt64LE(at),
  sub = (a, b) => (a > b ? a - b : 0n),
  least = (...a) => a.reduce((x, y) => (x < y ? x : y)),
  RENT = 329_600n;
export const KEEP = 50_000_000n; // 0.05 SOL always stays in the wallet for network fees
export const LEAST = 2_000_000n; // no purchase under 0.002 SOL
export const CLAIM = 10_000_000n; // creator fees are fetched from 0.01 SOL on
export const JUMP = 0.06; // no purchase while the price is more than 6 % over the middle of the last ten minutes

/** pump.fun's fees for a coin worth `cap` lamports, from its own table on Solana, in hundredths of a percent. */
export function feeNow(table, cap) {
  const d = table?.data;
  if (!d || d.length < 109 || !d.subarray(0, 8).equals(X.tag('account', 'FeeConfig'))) return null;
  const steps = Math.min(d.readUInt32LE(65), Math.floor((d.length - 69) / 40));
  if (!steps) return null;
  let at = 69;
  for (let i = 1; i < steps; i++) {
    const j = 69 + i * 40;
    if (n(d, j) + (n(d, j + 8) << 64n) > cap) break;
    at = j;
  }
  return { lp: n(d, at + 16), protocol: n(d, at + 24), creator: n(d, at + 32) };
}
export const marketKeys = (mint) => {
  const p = X.poolOf(mint);
  return [X.curveOf(mint), p, X.ata(mint, p), X.wsolOf(p), mint, X.lpOf(mint)];
};
/** The coin's market as it is now. `locked`: the part of the pool that nobody can ever take out again. */
export function market([cv, pl, bv, qv, mt, lp], fees) {
  const curve = X.readCurve(cv),
    pool = X.readPool(pl);
  if (!curve || !mt) return null;
  const quote = pool ? X.tokenAmount(qv) + pool.extraQuote : curve.virtualSol,
    base = pool ? X.tokenAmount(bv) : curve.virtualToken;
  if (quote <= 0n || base <= 0n) return null;
  const supply = n(mt.data, 36),
    cap = (quote * (pool ? supply : curve.supply)) / base,
    list = pool ? fees.pool : fees.curve,
    fee = feeNow(list, cap);
  if (mt.owner !== X.T22 || curve.mayhem || (!pool && !curve.plain)) return null; // only the normal kind of coin, priced in SOL
  const locked = pool ? (pool.lp && lp ? (quote * sub(pool.lp, n(lp.data, 36))) / pool.lp : 0n) : quote;
  // the fees fall in steps while a coin grows: somebody could come in just under a step and leave above it, so the lower fee ahead counts already
  const low =
    fee &&
    least(
      fee.protocol,
      feeNow(list, (cap * 112n) / 100n).protocol,
      feeNow(pool ? list : (fees.pool ?? list), cap).protocol,
      100n,
    );
  return {
    pooled: !!pool,
    low,
    moving: curve.complete && !pool,
    quote,
    base,
    supply,
    fee,
    locked,
    room: pool ? quote : (quote * curve.realToken) / base / 4n,
    price: Number(quote) / Number(base) / 1e3,
    worth: Number((quote * supply) / base) / 1e9,
  };
}
/** The most that may be spent at once, in lamports: 40 % of what pump.fun itself takes on a trade, times the depth that is locked for good.
 *  Whoever comes in and leaves again pays that fee twice, also through a coin of their own, so they lose more than the purchases bring them. */
export function full(m) {
  return m?.fee ? (m.locked * m.low * 40n) / 1_000_000n : 0n;
}
export const REFILL = 3600; // seconds until all of it may be spent again
/** At least this many coins, or the purchase is refused. */
export function expect(m, lamports, slack = 60n) {
  const all = m.fee.lp + m.fee.protocol + m.fee.creator,
    net = (lamports * 10_000n) / (10_000n + all + 2n);
  return (((m.base * net) / (m.quote + net)) * (10_000n - slack)) / 10_000n;
}
/** The usual price: the middle of the last ten (or `minutes`) minutes, one value a minute, from the trades we saw ourselves. However many trades somebody
 *  makes in one minute, it stays one value. `trades`: [{ t (ms), price (SOL per coin) }] in any order. null: we know too little. */
export function usual(trades, now, minutes = 10) {
  const ts = trades.filter((t) => t.price > 0 && t.t <= now).sort((a, b) => a.t - b.t);
  if (!ts.length) return null;
  const marks = [];
  let i = 0,
    last = null;
  for (let k = minutes - 1; k >= 0; k--) {
    const until = now - k * 60_000;
    while (i < ts.length && ts[i].t <= until) last = ts[i++].price;
    if (last !== null) marks.push(last);
  }
  if (marks.length < 3) return null;
  marks.sort((a, b) => a - b);
  return marks[marks.length >> 1];
}

/** Fees of the coin that wait at pump.fun, in all places where they can lie. */
const feeKeys = (mint) => {
  const k = X.keysOf(mint);
  return [k.vault, k.vaultWsol, k.poolVaultWsol, k.sharing];
};
function waiting(cv, pl, [v, vw, pw]) {
  const curve = X.readCurve(cv),
    pool = X.readPool(pl),
    w = {
      curve: curve?.waiting ?? 0n,
      pool: pool?.waiting ?? 0n,
      vault: v ? sub(v.lamports, RENT) : 0n,
      poolVault: X.tokenAmount(pw),
    };
  return {
    ...w,
    total: w.curve + w.pool + w.vault + X.tokenAmount(vw) + w.poolVault,
    stuck: !!curve?.complete && !pool,
  };
}
const claimIxs = (me, mint, w) =>
  X.sweepAll(me, mint, me, {
    curve: w.curve > 0n,
    pool: !w.curve && (w.pool > 0n || w.poolVault > 0n),
    poolSweep: w.pool > 0n,
  });
export const burnIx = (who, mint, amount) =>
  X.ix(X.T22, [X.w(X.ata(mint, who)), X.w(mint), X.s(who)], [8], X.u64(amount));

/** The burner. `chain` = { many(keys), send(ixs, {units}) }, `prices()` = trades we saw, or null when our data is late, `kept(have)` = lamports
 *  of the `have` in the wallet that are not to be spent yet, `book` = { heat, at } which the caller keeps over a restart. One `round()` is one look. */
export function burner({
  chain,
  me,
  mint,
  prices,
  kept = () => 0n,
  book = {},
  save = () => {},
  tell = () => {},
  rand = Math.random,
  clock = Date.now,
  pace = 1,
}) {
  let fees = null,
    helper = null,
    feesAt = -1e15,
    due = clock() + rand() * 60_000 * pace,
    pause = 0,
    wait = 0,
    claimAt = 0;
  book.heat ??= 0;
  book.at ??= clock();
  const home = X.ata(mint, me),
    view = { why: 'starting', bag: 0n, market: null, fees: 0n };
  const trouble = (what, out) => {
    wait = Math.min(600_000, wait * 2 || 5000);
    pause = clock() + wait;
    tell({ kind: 'trouble', what, err: out.err });
    return (view.why = 'trouble');
  };
  async function round() {
    const now = clock();
    if (now < pause) return view.why;
    if (now - feesAt > 60_000) {
      const [c, p, g] = await chain.many([X.CURVE_FEES, X.POOL_FEES, X.GLOBAL]);
      fees = { curve: c, pool: p };
      helper = X.readGlobal(g).feeHelper;
      feesAt = now;
    }
    const rows = await chain.many([...marketKeys(mint), me, home, X.wsolOf(me), ...feeKeys(mint)]),
      m = (view.market = market(rows.slice(0, 6), fees)),
      w = waiting(rows[0], rows[1], rows.slice(9)),
      who = X.readSharing(rows[12])?.shareholders ?? [];
    const have = rows[6]?.lamports ?? 0n,
      ours = who.length === 1 && who[0].address === X.id(me);
    view.fees = ours ? w.total : 0n;
    view.bag = sub(have, KEEP + kept(have));
    if (!m) return (view.why = 'no market');
    if (m.moving) return (view.why = 'the coin is moving to its pool');
    // creator fees come home
    if (ours && w.total >= CLAIM && !w.stuck && now >= claimAt && have > 5_000_000n) {
      claimAt = now + 60_000;
      const out = await chain.send(claimIxs(X.id(me), mint, w), { units: 260_000 });
      if (out.err) return trouble('fees', out);
      tell({ kind: 'fees', lamports: w.total, sig: out.sig });
      return (view.why = 'fees fetched');
    }
    // what was spent lately counts less and less, and is gone after an hour
    const most = full(m);
    book.heat = Math.max(0, book.heat - ((now - book.at) / 1000 / REFILL) * Number(most));
    book.at = now;
    if (now < due) return (view.why = 'resting');
    if (view.bag < LEAST) return (view.why = 'no money');
    const room = sub(most, BigInt(Math.ceil(book.heat))),
      size = (most * BigInt(Math.floor(80 + rand() * 220))) / 1000n,
      spend = least(view.bag, room, size < LEAST ? LEAST : size, m.room);
    if (spend < LEAST) {
      due = now + 60_000;
      return (view.why = 'enough for now');
    }
    // the price must be a usual one, by our own trades and not only by the pool at this moment
    const seen = await prices(),
      mid = seen && usual(seen, now);
    if (!mid) return (view.why = 'too little known');
    if (m.price > mid * (1 + JUMP)) return (view.why = 'price jumped');
    const min = expect(m, spend);
    if (min <= 0n) return (view.why = 'enough for now');
    const all = X.tokenAmount(rows[7]) + min,
      ixs = [];
    if (!rows[7]) ixs.push(X.openAta(me, me, mint));
    if (m.pooled && !rows[8]) ixs.push(X.openAta(me, me, X.WSOL, X.TOKEN));
    ixs.push(
      ...(m.pooled ? X.wrapSol(me, spend) : []),
      (m.pooled ? X.poolTrade : X.curveTrade)(me, mint, true, spend, min, helper),
      burnIx(X.id(me), mint, all),
    );
    due = now + (20_000 + -Math.log(1 - rand() * 0.98) * 150_000) * pace; // nobody can know the next moment: 20 seconds to ten minutes
    const out = await chain.send(ixs, { units: 260_000 });
    if (out.err === 'unknown') {
      book.heat += Number(spend);
      save(book);
    } // it may have gone through, so it counts
    if (out.err) return trouble('purchase', out);
    wait = 0;
    book.heat += Number(spend);
    save(book);
    tell({ kind: 'burn', lamports: spend, coins: all, sig: out.sig, t: now });
    return (view.why = 'bought and burned');
  }
  return { round, view };
}
