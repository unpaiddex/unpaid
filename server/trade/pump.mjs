// pump.fun's curve and its PumpSwap pool: addresses, reading their accounts, and the buy and sell steps.
// Account lists follow pump.fun's public docs (TRADE_V3.md, PUMP_SWAP_TRADE_V2.md; cashback coins need the longer older ones).
import web3 from '@solana/web3.js';
import { createHash } from 'node:crypto';
const { PublicKey, TransactionInstruction, SystemProgram, ComputeBudgetProgram } = web3;

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
  FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
export const SYS = '11111111111111111111111111111111',
  TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  WSOL = 'So11111111111111111111111111111111111111112';
const P = (k) => (k instanceof PublicKey ? k : new PublicKey(k)),
  id = (b) => new PublicKey(b).toBase58();
const pda = (program, ...seeds) =>
  PublicKey.findProgramAddressSync(
    seeds.map((s) =>
      typeof s === 'string' && s.length < 30 && !/^[1-9A-HJ-NP-Za-km-z]{32,}$/.test(s)
        ? Buffer.from(s)
        : Buffer.isBuffer(s)
          ? s
          : P(s).toBuffer(),
    ),
    P(program),
  )[0].toBase58();
export const ata = (mint, owner, token) => pda(ATA, P(owner).toBuffer(), P(token).toBuffer(), P(mint).toBuffer());
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const r = (k) => [k, 0, 0],
  w = (k) => [k, 0, 1],
  s = (k) => [k, 1, 1];
const ix = (program, keys, data) =>
  new TransactionInstruction({
    programId: P(program),
    keys: keys.map(([k, a, b]) => ({ pubkey: P(k), isSigner: !!a, isWritable: !!b })),
    data,
  });
const call = (program, name, keys, ...data) =>
  ix(
    program,
    keys,
    Buffer.concat([
      createHash('sha256')
        .update('global:' + name)
        .digest()
        .subarray(0, 8),
      ...data,
    ]),
  );

export const GLOBAL = pda(PUMP, 'global'),
  CONFIG = pda(AMM, 'global_config'),
  CURVE_FEES = pda(FEES, 'fee_config', P(PUMP).toBuffer()),
  POOL_FEES = pda(FEES, 'fee_config', P(AMM).toBuffer());
const EVENT = pda(PUMP, '__event_authority'),
  AMM_EVENT = pda(AMM, '__event_authority'),
  VOL = pda(PUMP, 'global_volume_accumulator'),
  AMM_VOL = pda(AMM, 'global_volume_accumulator');
export const curveOf = (mint) => pda(PUMP, 'bonding-curve', P(mint).toBuffer());
export const poolOf = (mint) =>
  pda(
    AMM,
    'pool',
    Buffer.alloc(2),
    P(pda(PUMP, 'pool-authority', P(mint).toBuffer())).toBuffer(),
    P(mint).toBuffer(),
    P(WSOL).toBuffer(),
  );
export const volumeOf = (program, who) => pda(program, 'user_volume_accumulator', P(who).toBuffer());
export const wsolOf = (who) => ata(WSOL, who, TOKEN);

// ---- reading ----
const named = (a, owner, name) =>
  a &&
  a.owner === owner &&
  a.data.subarray(0, 8).equals(
    createHash('sha256')
      .update('account:' + name)
      .digest()
      .subarray(0, 8),
  );
const at = (d, o) => (d.length >= o + 8 ? d.readBigUInt64LE(o) : 0n),
  flag = (d, o) => d.length > o && d[o] === 1;
export const tokenAmount = (a) => (a && a.data.length >= 72 ? a.data.readBigUInt64LE(64) : null);
export function readCurve(a) {
  if (!named(a, PUMP, 'BondingCurve')) return null;
  const d = a.data,
    q = d.length >= 115 ? id(d.subarray(83, 115)) : SYS;
  return {
    b: at(d, 8),
    q: at(d, 16),
    left: at(d, 24),
    realQ: at(d, 32),
    supply: at(d, 40),
    complete: d[48] === 1,
    creator: id(d.subarray(49, 81)),
    mayhem: flag(d, 81),
    cashback: flag(d, 82),
    quote: q === SYS ? WSOL : q,
    own: at(d, 115),
    bornSlot: at(d, 166),
  };
}
export function readPool(a) {
  if (!named(a, AMM, 'Pool')) return null;
  const d = a.data;
  return {
    base: id(d.subarray(43, 75)),
    quote: id(d.subarray(75, 107)),
    baseVault: id(d.subarray(139, 171)),
    quoteVault: id(d.subarray(171, 203)),
    creator: id(d.subarray(211, 243)),
    mayhem: flag(d, 243),
    cashback: flag(d, 244),
    extra: d.length >= 261 ? d.readBigInt64LE(253) * (1n << 64n) + d.readBigUInt64LE(245) : 0n,
    own: at(d, 261),
  };
}
export const readGlobal = (a) => {
  if (!named(a, PUMP, 'Global')) throw Error('pump.fun settings not readable');
  const d = a.data;
  return {
    move: at(d, 146),
    takers: [d.subarray(41, 73), ...Array.from({ length: 7 }, (_, i) => d.subarray(162 + i * 32, 194 + i * 32))].map(
      id,
    ),
    mayhemTaker: id(d.subarray(483, 515)),
    helpers: Array.from({ length: 8 }, (_, i) => id(d.subarray(741 + i * 32, 773 + i * 32))),
    ownFees: flag(d, 1045),
    tax: at(d, 1096),
  };
};
export const readConfig = (a) => {
  if (!named(a, AMM, 'GlobalConfig')) throw Error('PumpSwap settings not readable');
  const d = a.data;
  return {
    takers: Array.from({ length: 8 }, (_, i) => id(d.subarray(57 + i * 32, 89 + i * 32))),
    mayhemTaker: id(d.subarray(385, 417)),
    ownFees: flag(d, 940),
  };
};
export function readTiers(a) {
  if (!named(a, FEES, 'FeeConfig')) throw Error('fees not readable');
  const d = a.data,
    out = [];
  for (let i = 0, n = d.readUInt32LE(65), o = 69; i < n; i++, o += 40)
    out.push({
      from: d.readBigUInt64LE(o) + (d.readBigUInt64LE(o + 8) << 64n),
      lp: Number(at(d, o + 16)),
      pump: Number(at(d, o + 24)),
      creator: Number(at(d, o + 32)),
    });
  if (!out.length) throw Error('no fees found');
  return out;
}
export const feeAt = (tiers, worth) => {
  let t = tiers[0];
  for (const x of tiers) if (worth >= x.from) t = x;
  return { lp: t.lp, pump: t.pump, creator: t.creator };
};

// ---- the steps of one trade ----
const pick = (l) => {
  const x = l.filter((k) => k !== SYS);
  return x[Math.floor(Math.random() * x.length)];
};
const openAta = (who, mint, token) =>
  ix(ATA, [s(who), w(ata(mint, who, token)), r(who), r(mint), r(SYS), r(token)], Buffer.from([1]));
const closeWsol = (who) => ix(TOKEN, [w(wsolOf(who)), w(who), s(who)], Buffer.from([9]));

/** m = market from market.mjs (server side form), set = { global, config }. */
export function steps(m, set, { who, buy, amount, least, units, price }) {
  const { mint, token } = m,
    bag = ata(mint, who, token),
    sol = wsolOf(who),
    out = [
      ComputeBudgetProgram.setComputeUnitLimit({ units }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: BigInt(price) }),
    ],
    data = [u64(amount), u64(least)];
  if (buy) out.push(openAta(who, mint, token));
  if (m.stage === 'curve') {
    const c = curveOf(mint),
      help = pick(set.global.helpers);
    if (!m.cashback)
      out.push(
        call(
          PUMP,
          buy ? 'buy_exact_quote_in_v3' : 'sell_v3',
          [
            r(GLOBAL),
            r(mint),
            r(WSOL),
            r(token),
            r(TOKEN),
            w(c),
            w(ata(mint, c, token)),
            w(wsolOf(c)),
            s(who),
            w(bag),
            w(sol),
            w(volumeOf(PUMP, who)),
            r(CURVE_FEES),
            w(help),
            r(SYS),
            r(EVENT),
            r(PUMP),
          ],
          ...data,
        ),
      );
    else {
      const f = m.mayhem ? set.global.mayhemTaker : pick(set.global.takers),
        v = pda(PUMP, 'creator-vault', P(m.creator).toBuffer()),
        vol = volumeOf(PUMP, who);
      out.push(
        call(
          PUMP,
          buy ? 'buy_exact_quote_in_v2' : 'sell_v2',
          [
            r(GLOBAL),
            r(mint),
            r(WSOL),
            r(token),
            r(TOKEN),
            r(ATA),
            w(f),
            w(wsolOf(f)),
            w(help),
            w(wsolOf(help)),
            w(c),
            w(ata(mint, c, token)),
            w(wsolOf(c)),
            s(who),
            w(bag),
            w(sol),
            w(v),
            w(wsolOf(v)),
            r(pda(FEES, 'sharing-config', P(mint).toBuffer())),
            ...(buy ? [r(VOL)] : []),
            w(vol),
            w(wsolOf(vol)),
            r(CURVE_FEES),
            r(FEES),
            r(SYS),
            r(EVENT),
            r(PUMP),
          ],
          ...data,
        ),
      );
    }
    return out;
  }
  out.push(openAta(who, WSOL, TOKEN));
  if (buy)
    out.push(
      SystemProgram.transfer({ fromPubkey: P(who), toPubkey: P(sol), lamports: BigInt(amount) }),
      ix(TOKEN, [w(sol)], Buffer.from([17])),
    );
  const help = pick(set.global.helpers),
    vol = volumeOf(AMM, who),
    first = [w(m.pool), s(who), r(CONFIG), r(mint), r(WSOL), w(bag), w(sol), w(m.baseVault), w(m.quoteVault)];
  if (!m.cashback)
    out.push(
      call(
        AMM,
        buy ? 'buy_exact_quote_in_v2' : 'sell_v2',
        [...first, r(token), r(TOKEN), r(SYS), w(vol), r(POOL_FEES), w(wsolOf(help)), r(AMM_EVENT), r(AMM)],
        ...data,
      ),
    );
  else {
    const f = m.mayhem ? set.config.mayhemTaker : pick(set.config.takers),
      v = pda(AMM, 'creator_vault', P(m.creator).toBuffer());
    out.push(
      call(
        AMM,
        buy ? 'buy_exact_quote_in' : 'sell',
        [
          ...first,
          r(f),
          w(wsolOf(f)),
          r(token),
          r(TOKEN),
          r(SYS),
          r(ATA),
          r(AMM_EVENT),
          r(AMM),
          w(wsolOf(v)),
          r(v),
          ...(buy ? [r(AMM_VOL), w(vol)] : []),
          r(POOL_FEES),
          r(FEES),
          w(wsolOf(vol)),
          ...(buy ? [] : [w(vol)]),
          ...(m.creator === SYS ? [] : [r(pda(AMM, 'pool-v2', P(mint).toBuffer()))]),
          r(help),
          w(wsolOf(help)),
        ],
        ...data,
        ...(buy ? [Buffer.from([1])] : []),
      ),
    );
  }
  out.push(closeWsol(who));
  return out;
}

// ---- what went wrong, in plain words ----
const SLIP = 'The price moved more than your limit allows. Nothing was traded. Try again, or allow a little more.',
  POOR = 'There is not enough SOL in your wallet for this trade and its network costs.',
  DRY = 'There is not enough SOL in this coin’s market to pay that out. Sell a smaller part.';
const WORDS = {
  [PUMP]: {
    6002: SLIP,
    6003: SLIP,
    6042: SLIP,
    6005: 'This coin just bonded. Its pool opens in a moment, try again then.',
    6021: 'That is more than the curve has left. Take a smaller amount.',
    6023: 'You do not have that many coins.',
    6040: POOR,
    6041: 'That amount is too small.',
    6024: DRY,
    6020: 'That amount is too small.',
    6022: 'That amount is too small.',
  },
  [AMM]: {
    6004: SLIP,
    6040: SLIP,
    6001: 'That amount is too small.',
    6002: 'That amount is too small.',
    6039: 'That amount is too small.',
    6020: 'pump.fun has switched purchases off right now.',
    6021: 'pump.fun has switched sales off right now.',
    6063: DRY,
  },
  [SYS]: { 1: POOR },
  [TOKEN]: { 1: 'You do not have that many coins.' },
  [T22]: { 1: 'You do not have that many coins.' },
};
export const plainError = (err, programs) => {
  if (err === 'AccountNotFound' || err === 'InsufficientFundsForFee' || err?.InsufficientFundsForRent) return POOR;
  if (err === 'BlockhashNotFound') return 'It took too long and the trade ran out. Nothing was traded. Try again.';
  if (err === 'AlreadyProcessed') return 'This trade was already sent.';
  const [i, why] = err?.InstructionError || [];
  if (why?.Custom != null) {
    const t = WORDS[programs[i]]?.[why.Custom];
    if (t) return t;
  }
  if (why === 'InsufficientFunds') return POOR;
  return `Solana refused this trade (${why?.Custom != null ? 'code ' + why.Custom : typeof why === 'string' ? why : typeof err === 'string' ? err : 'no reason given'}). Nothing was traded.`;
};
export { DRY, SLIP, POOR };
