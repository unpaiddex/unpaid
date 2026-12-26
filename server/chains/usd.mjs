// What ETH, BNB, OKB and MON cost in dollars, out of pools with real money in them. Two sources have to say the same (3 %), or the price is unknown.
import { asker } from './ask.mjs';
import { pair, sel, sqrtPrice, val } from './flap.mjs';
import { CHAINS } from './list.mjs';
const V2 = (chain, at, flip, decDiff = 0) => ({
  chain,
  at,
  f: (d) => {
    const r = pair(d);
    return r && r[0] && r[1] ? (flip ? r[0] / r[1] : r[1] / r[0]) * 10 ** decDiff : null;
  },
  data: sel('getReserves()'),
});
const V3 = (chain, at, flip, decDiff = 12) => ({
  chain,
  at,
  f: (d) => {
    const q = sqrtPrice(d);
    return q ? (flip ? 1 / (q * q) : q * q) * 10 ** decDiff : null;
  },
  data: sel('slot0()'),
});
const LINK = (chain, at) => ({
  chain,
  at,
  f: (d) => (d ? val('0x' + d.slice(66), 8) : null),
  data: sel('latestRoundData()'),
});
// wrapped coin first in the pool: price = second / first, otherwise turned round
const FROM = {
  BNB: [
    V2('bnb', '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae', true),
    LINK('bnb', '0x0567f2323251f0aab15c8dfb1967e4e8a7d42aee'),
  ],
  ETH: [
    V3('base', '0x6c561b446416e1a00e8e93e221854d6ea4171372', false),
    V3('base', '0xd0b53d9277642d899df5c87a3966a349a798f224', false),
    LINK('base', '0x71041dddad3595f9ced3dccfbe3d1f4b0a16bb70'),
  ],
  OKB: [
    V3('xlayer', '0xe3be6a0137f1b0602fc1a4841686f43b340a5082', true),
    V3('xlayer', '0x63d62734847e55a266fca4219a9ad0a02d5f6e02', true),
  ],
  MON: [
    V3('monad', '0x659bd0bc4167ba25c62e05656f78043e7ed4a9da', false),
    V3('monad', '0x16d564690d32802a0562b4a8a2378350525b365f', false),
  ],
};
export function createUsd({ log, asks = {} }) {
  const now = {},
    bad = {};
  let stop = false;
  const timers = [];
  const look = async (k) => {
    const l = await Promise.all(
        FROM[k].map(async (s) => {
          const a = (asks[s.chain] ||= asker(CHAINS[s.chain].calls || CHAINS[s.chain].rpc, log)),
            [d] = await a.many([[s.at, s.data]]);
          const v = s.f(d);
          return v > 0 && isFinite(v) ? v : null;
        }),
      ),
      good = l.filter((v) => v),
      near = good.length > 1 && good.slice(1).some((v) => Math.abs(v / good[0] - 1) < 0.03);
    if (near) {
      now[k] = { usd: good[0], at: Date.now() };
      bad[k] = 0;
    } else if (++bad[k] === 5) log('price of', k, 'unclear', l.join(' '));
  };
  return {
    get: (k) => (now[k] && Date.now() - now[k].at < 5 * 60e3 ? now[k].usd : null),
    start: async (kinds, ms = 10e3) => {
      const go = async (k) => {
        bad[k] ??= 0;
        try {
          await look(k);
        } catch (e) {
          if (++bad[k] === 5) log('price of', k, e.message);
        }
        if (!stop) timers.push(setTimeout(go, now[k] ? (k === 'BNB' || k === 'ETH' ? ms : ms * 3) : 3000, k).unref());
        if (timers.length > 50) timers.splice(0, 25);
      };
      await Promise.all(kinds.map(go));
    },
    set: (k, usd) => {
      now[k] = { usd, at: Date.now() + 1e12 };
    },
    all: () => Object.fromEntries(Object.entries(now).map(([k, v]) => [k, +v.usd.toPrecision(6)])),
    stop: () => {
      stop = true;
      timers.forEach(clearTimeout);
    },
  };
}
