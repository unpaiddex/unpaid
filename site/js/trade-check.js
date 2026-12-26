// The guard in front of the wallet. Our server builds the trade; this file reads it byte by byte in the page and
// refuses when it is anything else than what the person asked for. It works without trusting the server.
export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const SYS = '11111111111111111111111111111111',
  TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  BUDGET = 'ComputeBudget111111111111111111111111111111',
  WSOL = 'So11111111111111111111111111111111111111112';
/** The most we ever let a trade pay the network on top of the base fee: 0.003 SOL. */
export const MAX_TIP = 3_000_000n;

// ---- base58 and Solana's derived addresses ----
const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const b58 = (bytes) => {
  let n = 0n,
    s = '';
  for (const x of bytes) n = n * 256n + BigInt(x);
  while (n) {
    s = ABC[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const x of bytes) {
    if (x) break;
    s = '1' + s;
  }
  return s;
};
export const un58 = (s, len = 32) => {
  let n = 0n;
  for (const c of s) {
    const i = ABC.indexOf(c);
    if (i < 0) throw Error('not an address');
    n = n * 58n + BigInt(i);
  }
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  if (n) throw Error('not an address');
  return out;
};
const P = 2n ** 255n - 19n,
  mod = (a) => ((a % P) + P) % P;
const pow = (b, e) => {
  let r = 1n;
  for (b = mod(b); e; e >>= 1n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
  }
  return r;
};
const D = mod(-121665n * pow(121666n, P - 2n));
// Is this a real key (a point on the curve)? Derived addresses must not be one.
const onCurve = (bytes) => {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 127 : bytes[i]);
  y = mod(y);
  const y2 = (y * y) % P,
    x2 = (mod(y2 - 1n) * pow(D * y2 + 1n, P - 2n)) % P;
  if (!x2) return !(bytes[31] >> 7);
  return pow(x2, (P - 1n) / 2n) === 1n;
};
const txt = new TextEncoder(),
  done = new Map();
export const pda = async (program, ...seeds) => {
  const key = program + seeds.map((s) => (typeof s === 'string' ? s : b58(s))).join('|');
  if (done.has(key)) return done.get(key);
  const parts = [...seeds.map((s) => (typeof s === 'string' ? txt.encode(s) : s))],
    tail = [un58(program), txt.encode('ProgramDerivedAddress')];
  for (let bump = 255; bump >= 0; bump--) {
    const all = [...parts, Uint8Array.of(bump), ...tail],
      buf = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of all) {
      buf.set(p, o);
      o += p.length;
    }
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    if (!onCurve(h)) {
      const a = b58(h);
      if (done.size > 200) done.clear();
      done.set(key, a);
      return a;
    }
  }
  throw Error('no address');
};
export const ataOf = (owner, mint, program) => pda(ATA, un58(owner), un58(program), un58(mint));
export const curveOf = (mint) => pda(PUMP, 'bonding-curve', un58(mint));
export const poolOf = async (mint) =>
  pda(AMM, 'pool', new Uint8Array(2), un58(await pda(PUMP, 'pool-authority', un58(mint))), un58(mint), un58(WSOL));

// ---- reading a transaction ----
/** Raw transaction bytes -> { signatures, message, keys, steps }. Throws on anything it does not know. */
export function decode(raw) {
  let o = 0;
  const need = (n) => {
      if (o + n > raw.length) throw Error('cut off');
    },
    byte = () => (need(1), raw[o++]),
    take = (n) => {
      need(n);
      const b = raw.slice(o, o + n);
      o += n;
      return b;
    };
  const len = () => {
    let n = 0,
      s = 0;
    for (;;) {
      const b = byte();
      n |= (b & 127) << s;
      if (!(b & 128)) return n;
      s += 7;
      if (s > 14) throw Error('bad length');
    }
  };
  const signatures = Array.from({ length: len() }, () => take(64)),
    start = o;
  let version = 'legacy';
  if (raw[o] & 128) {
    version = byte() & 127;
    if (version !== 0) throw Error('unknown kind of transaction');
  }
  const signers = byte(),
    roSigned = byte(),
    roPlain = byte(),
    keys = Array.from({ length: len() }, () => b58(take(32))),
    blockhash = b58(take(32));
  const steps = Array.from({ length: len() }, () => {
    const program = byte(),
      accounts = Array.from(take(len())),
      data = take(len());
    return { program: keys[program], accounts: accounts.map((i) => keys[i]), at: accounts, data };
  });
  let tables = 0;
  if (version === 0) {
    tables = len();
    for (let i = 0; i < tables; i++) {
      take(32);
      take(len());
      take(len());
    }
  }
  if (o !== raw.length) throw Error('something is stuck to the end');
  if (signatures.length !== signers) throw Error('signatures do not fit');
  return { signatures, message: raw.slice(start), version, signers, roSigned, roPlain, keys, blockhash, steps, tables };
}
const u64 = (d, o) => {
  let n = 0n;
  for (let i = 7; i >= 0; i--) n = (n << 8n) | BigInt(d[o + i]);
  return n;
};
const hex = (d) => [...d.slice(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');

// The only trades we let through, and where in their account list stand: coin, person, their coin account, market (and their SOL account).
const V3 = { coin: 1, who: 8, bag: 9, market: 5 },
  V2 = { coin: 1, who: 13, bag: 14, market: 10 },
  POOL = { coin: 3, who: 1, bag: 5, market: 0, sol: 6 };
const TRADES = {
  [PUMP]: {
    e1f7501ed5b38488: { buy: true, ...V3 },
    '1c92de7726c469d5': { buy: false, ...V3 },
    c2ab1c46684d5b2f: { buy: true, ...V2 },
    '5df6823ce7e940b2': { buy: false, ...V2 },
  },
  [AMM]: {
    c2ab1c46684d5b2f: { buy: true, ...POOL },
    '5df6823ce7e940b2': { buy: false, ...POOL },
    c62e1552b4d9e870: { buy: true, ...POOL },
    '33e685a4017f83ad': { buy: false, ...POOL },
  },
};

const no = (why) => {
  throw Object.assign(new Error(`We stopped this trade before your wallet opened: ${why}. Nothing happened.`), {
    plain: true,
    stopped: true,
  });
};
/**
 * want = { address, mint, tokenProgram, side: 'buy'|'sell', amount: bigint, least: bigint }
 * Gives back { tip } when everything is as asked, else throws with a plain sentence.
 */
export async function check(raw, want) {
  let t;
  try {
    t = decode(raw);
  } catch {
    no('we could not read it');
  }
  if (t.signers !== 1 || t.keys[0] !== want.address) no('it is not made for your wallet');
  if (t.tables) no('it hides some of its addresses');
  if (![TOKEN, T22].includes(want.tokenProgram)) no('the coin has an unknown kind');
  const me = want.address,
    buy = want.side === 'buy',
    wsol = await ataOf(me, WSOL, TOKEN),
    bag = await ataOf(me, want.mint, want.tokenProgram);
  let trades = 0,
    wrapped = 0n,
    units = 1_400_000n,
    price = 0n,
    closed = false,
    pooled = false;
  for (const s of t.steps) {
    const d = s.data,
      a = s.accounts;
    if (s.program === BUDGET) {
      if (d[0] === 2 && d.length === 5) units = BigInt(d[1] | (d[2] << 8) | (d[3] << 16)) + (BigInt(d[4]) << 24n);
      else if (d[0] === 3 && d.length === 9) price = u64(d, 1);
      else no('it has a network setting we do not know');
    } else if (s.program === ATA) {
      // opens an account for the person themself, nothing else
      const known =
        (a[1] === wsol && a[3] === WSOL && a[5] === TOKEN) ||
        (a[1] === bag && a[3] === want.mint && a[5] === want.tokenProgram);
      if (d.length !== 1 || d[0] !== 1 || a.length !== 6 || a[0] !== me || a[2] !== me || a[4] !== SYS || !known)
        no('it opens an account that is not yours');
    } else if (s.program === SYS) {
      // only: put SOL into the person's own wrapped SOL account
      if (d.length !== 12 || d[0] !== 2 || d[1] || d[2] || d[3] || a[0] !== me || a[1] !== wsol)
        no('it sends SOL somewhere else');
      wrapped += u64(d, 4);
      if (!buy || wrapped > want.amount) no('it takes more SOL than you typed');
    } else if (s.program === TOKEN) {
      // only: count the wrapped SOL, or close that account back to the person
      if (d.length === 1 && d[0] === 17 && a[0] === wsol) continue;
      if (d.length === 1 && d[0] === 9 && a.length === 3 && a[0] === wsol && a[1] === me && a[2] === me) {
        closed = true;
        continue;
      }
      no('it touches your tokens in a way you did not ask for');
    } else if (s.program === PUMP || s.program === AMM) {
      const k = TRADES[s.program][hex(d)];
      if (!k) no('it is a different kind of action');
      if (++trades > 1) no('it holds more than one trade');
      if (k.buy !== buy) no(buy ? 'it is a sale' : 'it is a purchase');
      if (a[k.coin] !== want.mint) no('it is for another coin');
      if (a[k.who] !== me || a[k.bag] !== bag) no('the coins would go to somebody else');
      if (a[k.market] !== (await (s.program === PUMP ? curveOf : poolOf)(want.mint)))
        no('it uses a market we do not know');
      if (k.sol != null) {
        pooled = true;
        if (a[k.sol] !== wsol) no('the SOL would go to somebody else');
      }
      if (d.length < 24 || u64(d, 8) !== want.amount) no('the amount is not the one you typed');
      if (u64(d, 16) < want.least) no('you could get less than the page promised');
      if (d.length > 24 && !(d.length <= 26 && [...d.slice(24)].every((x) => x <= 1)))
        no('it has something extra in it');
    } else no('it calls a program that has nothing to do with this trade');
  }
  if (trades !== 1) no('there is no trade in it');
  if (pooled && !closed) no('your SOL would stay wrapped');
  if (pooled && buy && wrapped !== want.amount) no('the amount is not the one you typed');
  const tip = (units * price + 999_999n) / 1_000_000n;
  if (tip > MAX_TIP) no('the network fee is far too high');
  return { tip };
}
