// pump.fun, PumpSwap and Pump Fees: addresses and the few instructions we need.
// Account lists follow pump.fun's public ABI and were checked against the pinned real programs in chain/fixture.
import { createHash } from 'node:crypto';
import web3 from '@solana/web3.js';
const { PublicKey, TransactionInstruction, SystemProgram } = web3;

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
export const MAYHEM = 'MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e';
export const SYS = '11111111111111111111111111111111';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const RENT_SYSVAR = 'SysvarRent111111111111111111111111111111111';

export const P = (k) => (k instanceof PublicKey ? k : new PublicKey(k.publicKey ?? k));
export const id = (k) => P(k).toBase58();
const seed = (s) =>
  typeof s === 'string'
    ? Buffer.from(s)
    : Buffer.isBuffer(s) || s instanceof Uint8Array
      ? Buffer.from(s)
      : P(s).toBuffer();
export const pda = (program, ...seeds) => PublicKey.findProgramAddressSync(seeds.map(seed), P(program))[0].toBase58();
export const ata = (mint, owner, token = T22) => pda(ATA, P(owner), P(token), P(mint));
export const tag = (kind, name) =>
  createHash('sha256')
    .update(kind + ':' + name)
    .digest()
    .subarray(0, 8);
export const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
export const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const str = (s) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
export const r = (k) => [k, 0, 0],
  w = (k) => [k, 0, 1],
  s = (k) => [k, 1, 1];
export const ix = (program, keys, ...data) =>
  new TransactionInstruction({
    programId: P(program),
    keys: keys.map(([k, signer, writable]) => ({ pubkey: P(k), isSigner: !!signer, isWritable: !!writable })),
    data: Buffer.concat(data.map((d) => Buffer.from(d))),
  });
const call = (program, name, keys, ...data) => ix(program, keys, tag('global', name), ...data);

export const GLOBAL = pda(PUMP, 'global'),
  EVENT = pda(PUMP, '__event_authority');
export const PAIRS = pda(PUMP, 'quote-control'); // pump.fun's own list of what coins may be paired with
export const AMM_CONFIG = pda(AMM, 'global_config'),
  AMM_EVENT = pda(AMM, '__event_authority');
export const FEE_EVENT = pda(FEES, '__event_authority');
export const CURVE_FEES = pda(FEES, 'fee_config', P(PUMP)),
  POOL_FEES = pda(FEES, 'fee_config', P(AMM));
export const curveOf = (mint) => pda(PUMP, 'bonding-curve', P(mint));
export const sharingOf = (mint) => pda(FEES, 'sharing-config', P(mint));
export const poolAuthorityOf = (mint) => pda(PUMP, 'pool-authority', P(mint));
export const poolOf = (mint) => pda(AMM, 'pool', Buffer.alloc(2), P(poolAuthorityOf(mint)), P(mint), P(WSOL));
export const lpOf = (mint) => pda(AMM, 'pool_lp_mint', P(poolOf(mint)));
export const creatorVault = (creator) => pda(PUMP, 'creator-vault', P(creator));
export const ammCreatorVault = (creator) => pda(AMM, 'creator_vault', P(creator));
export const volumeOf = (program, who) => pda(program, 'user_volume_accumulator', P(who));
export const wsolOf = (owner) => ata(WSOL, owner, TOKEN);

/** Create the associated token account if it is missing (never fails if it is there). */
export const openAta = (payer, owner, mint, token = T22) =>
  ix(ATA, [s(payer), w(ata(mint, owner, token)), r(owner), r(mint), r(SYS), r(token)], [1]);

/** pump.fun's create_v2, the same thing the pump.fun website sends. Mayhem off. */
export function createCoin(maker, mint, { name, symbol, uri, creator = maker, fee = 0, pair = [] }) {
  const curve = curveOf(mint),
    solVault = pda(MAYHEM, 'sol-vault');
  return call(
    PUMP,
    'create_v2',
    [
      s(mint),
      r(pda(PUMP, 'mint-authority')),
      w(curve),
      w(ata(mint, curve)),
      r(GLOBAL),
      s(maker),
      r(SYS),
      r(T22),
      r(ATA),
      w(MAYHEM),
      r(pda(MAYHEM, 'global-params')),
      w(solVault),
      w(pda(MAYHEM, 'mayhem-state', P(mint))),
      w(ata(mint, solVault)),
      r(EVENT),
      r(PUMP),
      ...pair,
    ],
    str(name),
    str(symbol),
    str(uri),
    P(creator).toBuffer(),
    [0, 0],
    u64(fee),
    [0],
  );
}

/** Market keys of one coin. `feeHelper` is pump.fun's buyback wallet named in Global. */
export const keysOf = (mint) => {
  const sharing = sharingOf(mint),
    vault = creatorVault(sharing),
    poolVault = ammCreatorVault(sharing);
  return {
    mint: id(mint),
    curve: curveOf(mint),
    sharing,
    vault,
    vaultWsol: wsolOf(vault),
    poolVault,
    poolVaultWsol: wsolOf(poolVault),
    pool: poolOf(mint),
  };
};

/** The one-time lock: pump.fun's fee sharing with a single shareholder at 100%. pump.fun allows this update once,
 *  then nobody, the coin's creator included, can change it. Signed by the coin's creator. */
/** `graduated`: the coin already trades in PumpSwap's pool; pump.fun then wants the pool named as well. */
export function lockFees(creator, mint, shareholder, { graduated = false } = {}) {
  const k = keysOf(mint),
    me = id(creator),
    pool = graduated ? [w(k.pool), r(AMM), r(AMM_EVENT)] : [r(FEES), r(FEES), r(FEES)];
  const make = call(FEES, 'create_fee_sharing_config', [
    r(FEE_EVENT),
    r(FEES),
    s(me),
    r(GLOBAL),
    r(mint),
    w(k.sharing),
    r(SYS),
    w(k.curve),
    r(PUMP),
    r(EVENT),
    ...pool,
  ]);
  const shares = call(
    FEES,
    'update_fee_shares_v2',
    [
      r(FEE_EVENT),
      r(FEES),
      s(me),
      r(GLOBAL),
      r(mint),
      w(k.sharing),
      r(k.curve),
      w(k.vault),
      w(k.vaultWsol),
      r(SYS),
      r(PUMP),
      r(EVENT),
      r(AMM),
      r(AMM_EVENT),
      r(WSOL),
      r(TOKEN),
      r(ATA),
      w(k.poolVault),
      w(k.poolVaultWsol),
      w(me),
      ...(graduated ? [w(k.pool)] : []),
    ],
    u32(1),
    P(shareholder).toBuffer(),
    [0x10, 0x27],
  );
  return [make, shares];
}

/** Before the lock pump.fun keeps the creator's earnings inside the curve. They must be swept out first. */
export const sweepCurveTo = (payer, mint, creator) => {
  const v = creatorVault(creator),
    curve = curveOf(mint);
  return call(PUMP, 'sweep_creator_fee', [
    s(payer),
    r(GLOBAL),
    r(mint),
    r(WSOL),
    r(TOKEN),
    r(ATA),
    r(SYS),
    w(curve),
    w(wsolOf(curve)),
    w(v),
    w(wsolOf(v)),
    r(EVENT),
    r(PUMP),
  ]);
};
/** The same for a coin in PumpSwap's pool: the creator's earnings wait inside the pool and come out as wrapped SOL ... */
export const sweepPoolTo = (payer, mint, creator) => {
  const v = ammCreatorVault(creator),
    pool = poolOf(mint);
  return call(AMM, 'sweep_creator_fee', [
    s(payer),
    r(AMM_CONFIG),
    w(pool),
    r(WSOL),
    r(TOKEN),
    w(wsolOf(pool)),
    r(v),
    w(wsolOf(v)),
    r(SYS),
    r(ATA),
    r(AMM_EVENT),
    r(AMM),
  ]);
};
/** ... and from there into the creator's pump.fun vault, as plain SOL. The wrapped account has to exist, even if it is empty. */
export const poolFeesToPump = (payer, creator) => {
  const v = ammCreatorVault(creator),
    to = creatorVault(creator);
  return call(AMM, 'transfer_creator_fees_to_pump_v2', [
    s(payer),
    r(WSOL),
    r(TOKEN),
    r(SYS),
    r(ATA),
    r(creator),
    w(v),
    w(wsolOf(v)),
    w(to),
    w(wsolOf(to)),
    r(AMM_EVENT),
    r(AMM),
  ]);
};
/** ... or as wrapped SOL into any account of the creator's. Anyone can send this, which is why the program has `gather`. */
export const collectPoolFee = (creator, to = wsolOf(creator)) => {
  const v = ammCreatorVault(creator);
  return call(AMM, 'collect_coin_creator_fee', [
    r(WSOL),
    r(TOKEN),
    r(creator),
    r(v),
    w(wsolOf(v)),
    w(to),
    r(AMM_EVENT),
    r(AMM),
  ]);
};
export const collectCreatorFee = (creator) =>
  call(PUMP, 'collect_creator_fee', [w(creator), w(creatorVault(creator)), r(SYS), r(EVENT), r(PUMP)]);

/** Move every waiting creator fee of a locked coin to its shareholder. Anyone can send these, they need no permission. */
export function sweepAll(payer, mint, shareholder, { curve = true, pool = false, poolSweep = pool } = {}) {
  const k = keysOf(mint),
    out = [];
  if (curve) out.push(sweepCurveTo(payer, mint, k.sharing));
  if (poolSweep) out.push(sweepPoolTo(payer, mint, k.sharing));
  if (pool) out.push(poolFeesToPump(payer, k.sharing));
  out.push(
    call(
      PUMP,
      'distribute_creator_fees_v2',
      [
        s(payer),
        r(mint),
        r(k.curve),
        r(k.sharing),
        w(k.vault),
        r(SYS),
        r(EVENT),
        r(PUMP),
        w(k.vaultWsol),
        r(WSOL),
        r(TOKEN),
        r(ATA),
        w(shareholder),
      ],
      [0],
    ),
  );
  return out;
}

/** Buy or sell on the curve (before graduation) or on PumpSwap (after). `feeHelper` comes from Global. */
export function curveTrade(who, mint, buy, amount, limit, feeHelper) {
  const me = id(who),
    curve = curveOf(mint);
  return call(
    PUMP,
    buy ? 'buy_exact_quote_in_v3' : 'sell_v3',
    [
      r(GLOBAL),
      r(mint),
      r(WSOL),
      r(T22),
      r(TOKEN),
      w(curve),
      w(ata(mint, curve)),
      w(wsolOf(curve)),
      s(me),
      w(ata(mint, me)),
      w(wsolOf(me)),
      w(volumeOf(PUMP, me)),
      r(CURVE_FEES),
      w(feeHelper),
      r(SYS),
      r(EVENT),
      r(PUMP),
    ],
    u64(amount),
    u64(limit),
  );
}
export function poolTrade(who, mint, buy, amount, limit, feeHelper) {
  const me = id(who),
    pool = poolOf(mint);
  return call(
    AMM,
    buy ? 'buy_exact_quote_in_v2' : 'sell_v2',
    [
      w(pool),
      s(me),
      r(AMM_CONFIG),
      r(mint),
      r(WSOL),
      w(ata(mint, me)),
      w(wsolOf(me)),
      w(ata(mint, pool)),
      w(wsolOf(pool)),
      r(T22),
      r(TOKEN),
      r(SYS),
      w(volumeOf(AMM, me)),
      r(POOL_FEES),
      w(wsolOf(feeHelper)),
      r(AMM_EVENT),
      r(AMM),
    ],
    u64(amount),
    u64(limit),
  );
}
export function graduate(payer, mint, admin) {
  const a = poolAuthorityOf(mint),
    p = poolOf(mint),
    c = curveOf(mint),
    lp = pda(AMM, 'pool_lp_mint', P(p)),
    boost = pda(AMM, 'boost_vault', P(p));
  return call(PUMP, 'migrate_v2', [
    r(GLOBAL),
    w(admin),
    r(mint),
    r(WSOL),
    w(c),
    w(ata(mint, c)),
    w(wsolOf(c)),
    s(payer),
    r(SYS),
    r(AMM),
    w(p),
    w(a),
    w(ata(mint, a)),
    w(wsolOf(a)),
    r(AMM_CONFIG),
    w(lp),
    w(ata(lp, a)),
    w(ata(mint, p)),
    w(wsolOf(p)),
    r(T22),
    r(TOKEN),
    r(T22),
    r(ATA),
    r(AMM_EVENT),
    r(RENT_SYSVAR),
    r(EVENT),
    r(PUMP),
    r(boost),
    w(wsolOf(boost)),
  ]);
}
export const wrapSol = (who, lamports) => [
  SystemProgram.transfer({ fromPubkey: P(who), toPubkey: P(wsolOf(who)), lamports: BigInt(lamports) }),
  ix(TOKEN, [w(wsolOf(who))], [17]),
];

// ---- reading ----
const named = (a, owner, name) => a && a.owner === owner && a.data.subarray(0, 8).equals(tag('account', name));
export const tokenAmount = (a) => (a && a.data.length >= 72 ? a.data.readBigUInt64LE(64) : 0n);
/** Global: who may graduate coins (admin) and pump.fun's fee helper wallet. */
export function readGlobal(a) {
  if (!named(a, PUMP, 'Global')) throw Error('not pump.fun Global');
  return { admin: id(a.data.subarray(113, 145)), feeHelper: id(a.data.subarray(741, 773)) };
}
export function readCurve(a) {
  if (!named(a, PUMP, 'BondingCurve')) return null;
  const d = a.data;
  return {
    virtualToken: d.readBigUInt64LE(8),
    virtualSol: d.readBigUInt64LE(16),
    realToken: d.readBigUInt64LE(24),
    realSol: d.readBigUInt64LE(32),
    supply: d.readBigUInt64LE(40),
    complete: d[48] === 1,
    creator: id(d.subarray(49, 81)),
    waiting: d.length >= 133 ? d.readBigUInt64LE(125) : 0n,
    mayhem: !!d[81],
    plain: d.length >= 133 && !d[81] && !d[82] && !d[124] && [SYS, WSOL].includes(id(d.subarray(83, 115))),
  }; // plain: the normal kind, the only one NO HANDS can buy
}
export function readPool(a) {
  if (!named(a, AMM, 'Pool')) return null;
  const d = a.data;
  return {
    creator: id(d.subarray(11, 43)),
    baseMint: id(d.subarray(43, 75)),
    quoteMint: id(d.subarray(75, 107)),
    baseVault: id(d.subarray(139, 171)),
    quoteVault: id(d.subarray(171, 203)),
    coinCreator: id(d.subarray(211, 243)),
    lp: d.readBigUInt64LE(203),
    extraQuote: d.readBigInt64LE(253) * (1n << 64n) + d.readBigUInt64LE(245),
    waiting: d.readBigUInt64LE(279),
  };
}
/** The fee split as pump.fun stores it. */
export function readSharing(a) {
  if (!named(a, FEES, 'SharingConfig')) return null;
  const d = a.data,
    n = d.readUInt32LE(76),
    shareholders = [];
  for (let i = 0; i < n; i++)
    shareholders.push({ address: id(d.subarray(80 + i * 34, 112 + i * 34)), bps: d.readUInt16LE(112 + i * 34) });
  return {
    active: d[10] === 1,
    mint: id(d.subarray(11, 43)),
    admin: id(d.subarray(43, 75)),
    locked: d[75] === 1,
    shareholders,
  };
}
