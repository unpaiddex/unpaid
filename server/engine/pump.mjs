// Reads what pump.fun and PumpSwap write into the Solana logs. Layouts: github.com/pump-fun/pump-public-docs (idl).
import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const WSOL = 'So11111111111111111111111111111111111111112',
  NOKEY = '11111111111111111111111111111111';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
const ATA = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
  P = (k) => new PublicKey(k),
  key = Object.fromEntries([PUMP, AMM, META, WSOL].map((k) => [k, P(k)]));
export const b58 = (b) => bs58.encode(b);
const pda = (prog, ...seeds) =>
  PublicKey.findProgramAddressSync(
    seeds.map((s) => (typeof s === 'string' ? Buffer.from(s) : s)),
    key[prog],
  )[0];
export const curveOf = (mint) => pda(PUMP, 'bonding-curve', P(mint).toBuffer()).toBase58();
export const metaOf = (mint) => pda(META, 'metadata', key[META].toBuffer(), P(mint).toBuffer()).toBase58();
export const ataOf = (mint, owner, program) =>
  PublicKey.findProgramAddressSync([P(owner).toBuffer(), P(program).toBuffer(), P(mint).toBuffer()], ATA)[0].toBase58();
export const authOf = (mint) => pda(PUMP, 'pool-authority', P(mint).toBuffer());
// The one pool a coin moves to when its curve is full. Pools made by anybody else are not used for prices.
// pump.fun's own bot in mayhem mode. It is given a billion extra coins at the launch and trades them itself: not a buyer (seen on 26 December 2026)
export const BOT = 'BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s';
export const lpOf = (pool) => pda(AMM, 'pool_lp_mint', P(pool).toBuffer()).toBase58(); // made together with the pool, hardly touched afterwards
export const poolOf = (mint, quote = WSOL) =>
  pda(AMM, 'pool', Buffer.from([0, 0]), authOf(mint).toBuffer(), P(mint).toBuffer(), P(quote).toBuffer()).toBase58();

// A reader that gives null after the end instead of rubbish: old events are shorter, new ones longer.
class R {
  constructor(b, i = 0) {
    this.b = b;
    this.i = i;
  }
  has(n) {
    return this.i + n <= this.b.length;
  }
  u8() {
    return this.has(1) ? this.b[this.i++] : ((this.i = 1e9), null);
  }
  bool() {
    const v = this.u8();
    return v == null ? null : v === 1;
  }
  u16() {
    if (!this.has(2)) return ((this.i = 1e9), null);
    const v = this.b.readUInt16LE(this.i);
    this.i += 2;
    return v;
  }
  u64() {
    if (!this.has(8)) return ((this.i = 1e9), null);
    const v = this.b.readUInt32LE(this.i) + this.b.readUInt32LE(this.i + 4) * 4294967296;
    this.i += 8;
    return v;
  }
  i64() {
    if (!this.has(8)) return ((this.i = 1e9), null);
    const v = Number(this.b.readBigInt64LE(this.i));
    this.i += 8;
    return v;
  }
  i128() {
    if (!this.has(16)) return ((this.i = 1e9), null);
    const v = Number(this.b.readBigInt64LE(this.i + 8)) * 2 ** 64 + Number(this.b.readBigUInt64LE(this.i));
    this.i += 16;
    return v;
  }
  key() {
    if (!this.has(32)) return ((this.i = 1e9), null);
    const v = bs58.encode(this.b.subarray(this.i, this.i + 32));
    this.i += 32;
    return v;
  }
  str(max = 2000) {
    if (!this.has(4)) return ((this.i = 1e9), null);
    const n = this.b.readUInt32LE(this.i);
    if (n > max || !this.has(4 + n)) return ((this.i = 1e9), null);
    const v = this.b.toString('utf8', this.i + 4, this.i + 4 + n);
    this.i += 4 + n;
    return v;
  }
  skip(n) {
    this.i += n;
    return this;
  }
}
const quoteKey = (k) => (!k || k === NOKEY ? WSOL : k);

const read = {
  [PUMP]: {
    bddb7fd34ee661ee(r) {
      // trade on the curve; reserves are the ones AFTER the trade
      const e = {
        kind: 'trade',
        where: 'curve',
        mint: r.key(),
        quoteAmt: r.u64(),
        tokens: r.u64(),
        buy: r.bool(),
        user: r.key(),
        t: r.i64(),
        vQuote: r.u64(),
        vToken: r.u64(),
        rQuote: r.u64(),
        rToken: r.u64(),
      };
      r.skip(48);
      e.creator = r.key();
      r.skip(16);
      r.skip(33);
      r.str();
      e.mayhem = r.bool();
      r.skip(32);
      const n = r.has(4) ? r.b.readUInt32LE(r.i) : null;
      if (n != null && n <= 100) r.skip(4 + n * 34);
      else r.i = 1e9;
      const q = r.key(),
        amt = r.u64(),
        vq = r.u64(),
        rq = r.u64();
      e.quote = quoteKey(q);
      if (e.quote !== WSOL) {
        if (amt == null || vq == null || rq == null) return null;
        e.quoteAmt = amt;
        e.vQuote = vq;
        e.rQuote = rq;
      }
      return e.vToken > 0 && e.vQuote > 0 ? e : null;
    },
    '1b72a94ddeeb6376'(r) {
      const e = {
        kind: 'create',
        name: r.str(),
        symbol: r.str(),
        uri: r.str(),
        mint: r.key(),
        curve: r.key(),
        user: r.key(),
        creator: r.key(),
        t: r.i64(),
        vToken: r.u64(),
        vQuote: r.u64(),
        rToken: r.u64(),
        supply: r.u64(),
        program: r.key(),
        mayhem: r.bool(),
      };
      r.skip(1);
      e.quote = quoteKey(r.key());
      const vq = r.u64();
      if (e.quote !== WSOL) e.vQuote = vq;
      return e.mint && e.supply ? e : null;
    },
    '6fb06d8b316cd5fb'(r) {
      // somebody buys while the full curve waits for its pool
      const e = { kind: 'trade', where: 'wait', buy: true, user: r.key(), mint: r.key() };
      r.skip(32);
      e.quote = quoteKey(r.key());
      e.t = r.i64();
      e.tokens = r.u64();
      e.quoteAmt = r.u64();
      r.skip(8 * 7);
      e.vToken = r.u64();
      e.vQuote = e.rQuote = r.u64();
      e.rToken = 0;
      return e.vToken > 0 && e.vQuote > 0 ? e : null;
    },
    '5f72619cd42e9808'(r) {
      r.skip(32);
      return { kind: 'full', mint: r.key(), curve: r.key(), t: r.i64() };
    },
    bde95db95c94ea94(r) {
      r.skip(32);
      const e = { kind: 'moved', mint: r.key() };
      r.skip(24 + 32);
      e.t = r.i64();
      e.pool = r.key();
      e.quote = quoteKey(r.key());
      return e.pool ? e : null;
    },
  },
  [AMM]: {
    '67f4521f2cf57777': (r) => swap(r, true),
    '3e2f370aa503dc2a': (r) => swap(r, false),
    b1310cd2a076a774(r) {
      const e = { kind: 'pool', t: r.i64(), index: r.u16() };
      r.skip(32);
      e.mint = r.key();
      e.quote = r.key();
      r.skip(2 + 56 + 1);
      e.pool = r.key();
      return e.pool ? e : null;
    },
  },
};
// In PumpSwap events the reserves are the ones BEFORE the trade, so the ones after it are worked out here.
function swap(r, buy) {
  const e = { kind: 'trade', where: 'pool', buy, t: r.i64(), tokens: r.u64() };
  r.skip(24);
  const base = r.u64(),
    quote = r.u64(),
    amt = r.u64();
  r.skip(32);
  const withLp = r.u64();
  r.skip(8);
  e.pool = r.key();
  e.user = r.key();
  r.skip(128);
  e.creator = r.key();
  r.skip(16);
  if (buy) {
    r.skip(1 + 32 + 8);
    r.str();
  }
  r.skip(32);
  const virt = r.i128();
  r.skip(1);
  const supply = r.u64();
  // buy: the part for the pool's owners stays in the pool; sell: what leaves the pool is without that part
  e.quoteAmt = amt;
  e.rToken = buy ? base - e.tokens : base + e.tokens;
  e.rQuote = buy ? quote + withLp : quote - withLp;
  e.vToken = e.rToken;
  e.vQuote = e.rQuote + (virt || 0);
  e.supply = supply || null;
  e.before = [base, quote];
  return e.pool && e.rToken > 0 && e.vQuote > 0 ? e : null;
}
const decode = (prog, b64) => decodeBytes(prog, Buffer.from(b64, 'base64')),
  decodeBytes = (prog, b) => {
    if (b.length < 40) return null;
    const f = read[prog]?.[b.toString('hex', 0, 8)];
    if (!f) return null;
    try {
      return f(new R(b, 8));
    } catch {
      return null;
    }
  };

// Goes through the log lines of one transaction and keeps track of WHICH program is speaking.
// Another program can print the same bytes; only lines printed while pump or PumpSwap itself runs count.
const INV = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[(\d+)\]$/,
  END = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (success|failed)/;
export function parseLogs(logs) {
  const out = [],
    stack = [];
  for (const l of logs || []) {
    if (l.startsWith('Program data: ')) {
      const top = stack[stack.length - 1];
      if (top === PUMP || top === AMM) {
        const e = decode(top, l.slice(14));
        if (e) out.push(e);
      }
      continue;
    }
    if (l.startsWith('Program log: ')) continue;
    if (l === 'Log truncated') {
      out.cut = true;
      break;
    }
    let m = INV.exec(l);
    if (m) {
      stack.length = Math.min(stack.length, m[2] - 1);
      stack[m[2] - 1] = m[1];
      continue;
    }
    m = END.exec(l);
    if (m && stack[stack.length - 1] === m[1]) stack.pop();
  }
  return out;
}

// Solana cuts the messages of a transaction off after 10,000 letters: with three buyers in one transaction the last one can be missing.
// pump.fun also writes every trade as a call to itself inside the transaction, and those are never cut. Only its own events, in order.
const SELF = 'e445a52e51cb9a1d';
export function parseCalls(tx) {
  const out = [],
    k = [
      ...(tx?.transaction?.message?.accountKeys || []),
      ...(tx?.meta?.loadedAddresses?.writable || []),
      ...(tx?.meta?.loadedAddresses?.readonly || []),
    ];
  for (const g of tx?.meta?.innerInstructions || [])
    for (const i of g.instructions || []) {
      if (k[i.programIdIndex] !== PUMP) continue;
      let b;
      try {
        b = Buffer.from(bs58.decode(i.data));
      } catch {
        continue;
      }
      if (b.length < 48 || b.toString('hex', 0, 8) !== SELF) continue;
      const e = decodeBytes(PUMP, b.subarray(8));
      if (e) out.push(e);
    }
  return out;
}
/** Everything pump.fun did in a transaction that we have as a whole. */
export const parseTx = (tx) => {
  const l = parseLogs(tx?.meta?.logMessages);
  return l.cut ? parseCalls(tx) : l;
};

export const readCurve = (b) => {
  if (!b || b.length < 81 || b.toString('hex', 0, 8) !== '17b7f83760d8ac60') return null;
  const r = new R(b, 8);
  const c = {
    vToken: r.u64(),
    vQuote: r.u64(),
    rToken: r.u64(),
    rQuote: r.u64(),
    supply: r.u64(),
    full: r.bool(),
    creator: r.key(),
    mayhem: r.bool(),
  };
  r.skip(1);
  c.quote = quoteKey(r.key());
  r.skip(8 + 1 + 1 + 8 + 8 + 1);
  c.vQuote0 = r.u64() || null;
  r.skip(16);
  c.slot = r.u64() || null;
  return c;
};
export const readPool = (b) => {
  if (!b || b.length < 211 || b.toString('hex', 0, 8) !== 'f19a6d0411b16dbc') return null;
  const r = new R(b, 9);
  const p = { index: r.u16(), maker: r.key(), mint: r.key(), quote: r.key() };
  r.skip(32);
  p.baseVault = r.key();
  p.quoteVault = r.key();
  r.skip(8);
  p.creator = r.key();
  p.mayhem = r.bool();
  r.skip(1);
  p.virt = r.i128() || 0;
  return p;
};
// Mint account: supply, decimals and, for new coins, the name inside it (Token-2022 metadata).
export const readMint = (b) => {
  if (!b || b.length < 82) return null;
  const m = { supply: Number(b.readBigUInt64LE(36)), decimals: b[44] };
  if (b.length > 166 && b[165] === 1)
    for (let i = 166; i + 4 <= b.length;) {
      const t = b.readUInt16LE(i),
        n = b.readUInt16LE(i + 2);
      if (!t) break;
      if (t === 19) {
        const r = new R(b.subarray(i + 4, i + 4 + n), 64);
        m.name = r.str();
        m.symbol = r.str();
        m.uri = r.str();
      }
      i += 4 + n;
    }
  return m;
};
export const readMeta = (b) => {
  if (!b || b[0] !== 4) return null;
  const r = new R(b, 65),
    z = (s) => s?.replace(/\0+$/g, '');
  return { name: z(r.str()), symbol: z(r.str()), uri: z(r.str()) };
};
export const readAmount = (b) => (b?.length >= 72 ? Number(b.readBigUInt64LE(64)) : null);
