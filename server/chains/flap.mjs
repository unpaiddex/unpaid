// Flap: the launchpad whose coins we show on BNB Chain, Base, Robinhood Chain, X Layer and Monad. The same contract runs on all of them.
// What its records mean was checked on 26 December 2026 against the names in Flap's own docs and against the state of real coins.
import { keccak_256 } from '@noble/hashes/sha3.js';
export const topic = (s) => '0x' + Buffer.from(keccak_256(new TextEncoder().encode(s))).toString('hex'),
  sel = (s) => topic(s).slice(0, 10);
export const T = {
  create: topic('TokenCreated(uint256,address,uint256,address,string,string,string)'),
  buy: topic('TokenBought(uint256,address,address,uint256,uint256,uint256,uint256)'),
  sell: topic('TokenSold(uint256,address,address,uint256,uint256,uint256,uint256)'),
  dex: topic('LaunchedToDEX(address,address,uint256,uint256)'),
  curve: topic('TokenCurveSetV2(address,uint256,uint256,uint256)'),
  full: topic('TokenDexSupplyThreshSet(address,uint256)'),
  quote: topic('TokenQuoteSet(address,address)'),
  tax: topic('FlapTokenTaxSet(address,uint256)'),
  tax2: topic('FlapTokenAsymmetricTaxSet(address,uint256,uint256)'),
  sync: topic('Sync(uint112,uint112)'),
  swap: topic('Swap(address,uint256,uint256,uint256,uint256,address)'),
  move: topic('Transfer(address,address,uint256)'),
};
const NAME = Object.fromEntries(Object.entries(T).map(([k, v]) => [v, k]));
export const PORTAL = ['create', 'buy', 'sell', 'dex', 'curve', 'full', 'quote', 'tax', 'tax2'].map((k) => T[k]),
  POOL = [T.sync, T.swap],
  ZERO = '0x' + '0'.repeat(40),
  DEAD = '0x000000000000000000000000000000000000dead',
  ALL = 1e9;

const word = (d, i) => d.slice(2 + 64 * i, 66 + 64 * i),
  adr = (x) => '0x' + x.slice(24).toLowerCase(),
  big = (x) => BigInt('0x' + (x || '0')),
  n18 = (x) => Number(big(x)) / 1e18,
  int = (x) => Number(big(x));
const text = (d, i) => {
  const at = int(word(d, i)) * 2 + 2,
    n = int(d.slice(at, at + 64));
  return n > 4000 ? '' : Buffer.from(d.slice(at + 64, at + 64 + n * 2), 'hex').toString('utf8');
};
export const pad = (a) => a.slice(2).toLowerCase().padStart(64, '0');
/** One record of the chain in plain words; null when it is none of ours or not whole. */
export const read = (l) => {
  const kind = NAME[l.topics?.[0]],
    d = l.data;
  if (!kind || l.removed || typeof d !== 'string') return null;
  const o = {
      kind,
      at: l.address.toLowerCase(),
      block: parseInt(l.blockNumber, 16),
      i: parseInt(l.logIndex, 16),
      tx: l.transactionHash,
      t: l.blockTimestamp ? parseInt(l.blockTimestamp, 16) : null,
    },
    w = (i) => word(d, i),
    n = (d.length - 2) / 64;
  try {
    if (kind === 'create')
      return n < 7
        ? null
        : { ...o, t: int(w(0)), by: adr(w(1)), coin: adr(w(3)), name: text(d, 4), symbol: text(d, 5), uri: text(d, 6) };
    if (kind === 'buy' || kind === 'sell')
      return n < 7
        ? null
        : {
            ...o,
            t: int(w(0)),
            coin: adr(w(1)),
            user: adr(w(2)),
            tokens: n18(w(3)),
            quoteAmt: n18(w(4)),
            pq: n18(w(6)),
          };
    if (kind === 'dex')
      return n < 4 ? null : { ...o, coin: adr(w(0)), pool: adr(w(1)), tokens: n18(w(2)), quoteAmt: n18(w(3)) };
    if (kind === 'curve') return { ...o, coin: adr(w(0)), r: n18(w(1)), h: n18(w(2)), k: n18(w(3)) };
    if (kind === 'full') return { ...o, coin: adr(w(0)), full: n18(w(1)) };
    if (kind === 'quote') return { ...o, coin: adr(w(0)), quote: adr(w(1)) };
    if (kind === 'tax') return { ...o, coin: adr(w(0)), tax: [int(w(1)), int(w(1))] };
    if (kind === 'tax2') return { ...o, coin: adr(w(0)), tax: [int(w(1)), int(w(2))] };
    if (kind === 'sync') return { ...o, a: n18(w(0)), b: n18(w(1)) };
    if (kind === 'swap')
      return {
        ...o,
        by: adr(l.topics[1].slice(2)),
        to: adr(l.topics[2].slice(2)),
        in0: n18(w(0)),
        in1: n18(w(1)),
        out0: n18(w(2)),
        out1: n18(w(3)),
      };
    if (kind === 'move')
      return l.topics.length < 3
        ? null
        : { ...o, from: adr(l.topics[1].slice(2)), to: adr(l.topics[2].slice(2)), n: n18(w(0)) };
  } catch {
    return null;
  }
  return null;
};
/** The curve: money in it r-shifted times coins left h-shifted is always k. All sums follow from the price after a trade. */
export const curve = {
  price: (c, s) => c.k / (ALL + c.h - s) ** 2,
  money: (c, s) => c.k / (ALL + c.h - s) - c.r,
  sold: (c, pq) => ALL + c.h - Math.sqrt(c.k / pq),
  needs: (c) => curve.money(c, c.full),
};
/** Answers of calls to the contracts. */
export const state = (d) =>
  typeof d !== 'string' || d.length < 2 + 64 * 10
    ? null
    : {
        status: int(word(d, 0)),
        money: n18(word(d, 1)),
        sold: n18(word(d, 2)),
        pq: n18(word(d, 3)),
        r: n18(word(d, 5)),
        h: n18(word(d, 6)),
        k: n18(word(d, 7)),
        full: n18(word(d, 8)),
        quote: adr(word(d, 9)),
      };
export const str = (d) => {
    try {
      return typeof d === 'string' && d.length >= 130 ? text(d, 0) : '';
    } catch {
      return '';
    }
  },
  one = (d) => (typeof d === 'string' && d.length >= 66 ? adr(word(d, 0)) : null),
  val = (d, dec = 18) => (typeof d === 'string' && d.length >= 66 ? Number(big(word(d, 0))) / 10 ** dec : null);
export const pair = (d) =>
    typeof d === 'string' && d.length >= 130 ? [big(word(d, 0)), big(word(d, 1))].map(Number) : null,
  sqrtPrice = (d) => (typeof d === 'string' && d.length >= 66 ? Number(big(word(d, 0))) / 2 ** 96 : null),
  small = (d) => val(d, 0);
/** Where a coin's text and picture lie: only the name of the file is taken, it is asked for at Flap's own server first. */
export const GATE = 'https://flap.mypinata.cloud/ipfs/';
export const place = (s) => {
  const m = /(?:^|[/=])((?:baf[a-z0-9]{50,}|Qm[1-9A-HJ-NP-Za-km-z]{44})(?:\/[\w./%-]*)?)$/.exec(String(s || '').trim());
  return m ? GATE + m[1] : /^https:\/\//.test(s) ? String(s).slice(0, 400) : null;
};
