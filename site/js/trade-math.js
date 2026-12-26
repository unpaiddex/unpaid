// Prices of a trade, the same sums pump.fun's programs do on Solana. Used by the page and by our server.
// Everything in the smallest units (lamports, token units) as BigInt.
const B = 10_000n,
  up = (a, b) => (a + b - 1n) / b,
  fee = (a, bps) => up(a * bps, B);

/** The market as our server sends it (numbers as text) turned into numbers we can count with. */
export const market = (m) => {
  const n = (k) => BigInt(m[k] ?? 0);
  return {
    ...m,
    q: n('q'),
    b: n('b'),
    left: n('left'),
    bal: n('bal'),
    realQ: n('realQ'),
    move: n('move'),
    supply: n('supply'),
    fees: { lp: BigInt(m.fees?.lp ?? 0), pump: BigInt(m.fees?.pump ?? 0), creator: BigInt(m.fees?.creator ?? 0) },
  };
};
const feesOf = (net, f) => ({ lp: fee(net, f.lp), pump: fee(net, f.pump), creator: fee(net, f.creator) });
const sum = (f) => f.lp + f.pump + f.creator,
  plus = (a, b) => ({ lp: a.lp + b.lp, pump: a.pump + b.pump, creator: a.creator + b.creator });
const none = { lp: 0n, pump: 0n, creator: 0n };

// What of `spend` really goes into the market once the fees are off.
const netOf = (spend, f) => {
  let net = (spend * B) / (B + sum(f));
  if (net <= 0n) return { net: 0n, fees: none };
  const fees = feesOf(net, f),
    over = net + sum(fees) - spend;
  if (over > 0n) net -= over;
  return { net: net > 0n ? net : 0n, fees };
};
// How far the price goes, in parts of a hundred thousand (1234 = 1.234 %).
const moved = (q0, b0, q1, b1) => (q0 > 0n && b1 > 0n ? Number((q1 * b0 * 100_000n) / (q0 * b1) - 100_000n) / 1000 : 0);

/** Spend `spend` lamports (all fees inside). */
export function quoteBuy(m, spend) {
  const bad = { get: 0n, net: 0n, fees: none, move: 0, bonds: false };
  if (spend <= 0n || !m.b || !m.q) return bad;
  const { net, fees } = netOf(spend, m.fees);
  if (net <= 1n) return bad;
  const get = ((net - 1n) * m.b) / (m.q + net - 1n);
  if (m.stage !== 'curve' || get < m.left)
    return { get, net, fees, move: moved(m.q, m.b, m.q + net, m.b - get), bonds: false };
  // This purchase fills the curve. What is over buys on from the coins that go into the new pool.
  const cost = up(m.left * m.q, m.b - m.left) + 1n,
    f1 = feesOf(cost, m.fees),
    over = spend - cost - sum(f1);
  if (m.mayhem)
    return {
      get: m.left,
      net: cost,
      fees: f1,
      move: moved(m.q, m.b, m.q + cost, m.b - m.left),
      bonds: true,
      tooBig: over > 0n,
    };
  let all = m.left,
    total = cost,
    f = f1,
    q1 = m.q + cost,
    b1 = m.b - m.left;
  if (over > 0n) {
    const two = netOf(over, m.fees),
      pb = m.bal - m.left,
      pq = m.realQ + cost - m.move;
    if (two.net > 1n && pb > 0n && pq > 0n) {
      const more = ((two.net - 1n) * pb) / (pq + two.net - 1n);
      all += more;
      total += two.net;
      f = plus(f1, two.fees);
      q1 = pq + two.net;
      b1 = pb - more;
    }
  }
  return { get: all, net: total, fees: f, move: moved(m.q, m.b, q1, b1), bonds: true };
}

/** Sell `amount` token units. dry: the price says so, but there is not that much SOL in there to pay it out. */
export function quoteSell(m, amount) {
  if (amount <= 0n || !m.b || !m.q) return { get: 0n, net: 0n, fees: none, move: 0, dry: false };
  const net = (m.q * amount) / (m.b + amount),
    fees = feesOf(net, m.fees),
    get = net - sum(fees);
  return { get: get > 0n ? get : 0n, net, fees, move: moved(m.q, m.b, m.q - net, m.b + amount), dry: net > m.realQ };
}
export const least = (get, slipBps) => (get * (B - BigInt(slipBps))) / B;

/** "0.25" -> 250000000n. Only plain numbers, never more digits than the coin has. */
export const units = (text, decimals = 9) => {
  const m = /^\s*(\d{0,12})(?:[.,](\d*))?\s*$/.exec(String(text));
  if (!m || (!m[1] && !m[2])) return null;
  return (
    BigInt(m[1] || 0) * 10n ** BigInt(decimals) + BigInt((m[2] || '').slice(0, decimals).padEnd(decimals, '0') || 0)
  );
};
export const float = (v, decimals = 9) => Number(v) / 10 ** decimals;
