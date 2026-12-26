// The steps that make a coin on pump.fun: create_v2, and if wanted the maker's own first purchase in the same go.
// Account list from pump.fun's public docs (COIN_CREATION.md). Plain coin: paired with SOL, no mayhem, no other extras.
import web3 from '@solana/web3.js';
import { createHash } from 'node:crypto';
import * as X from '../trade/pump.mjs';
const { PublicKey, TransactionInstruction, Transaction } = web3;

export const MAYHEM = 'MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e';
const P = (k) => new PublicKey(k),
  pda = (program, ...seeds) =>
    PublicKey.findProgramAddressSync(
      seeds.map((s) => (typeof s === 'string' ? Buffer.from(s) : s)),
      P(program),
    )[0].toBase58();
const str = (s) => {
  const b = Buffer.from(s),
    n = Buffer.alloc(4);
  n.writeUInt32LE(b.length);
  return Buffer.concat([n, b]);
};
const r = (k) => ({ pubkey: P(k), isSigner: false, isWritable: false }),
  w = (k) => ({ pubkey: P(k), isSigner: false, isWritable: true }),
  s = (k) => ({ pubkey: P(k), isSigner: true, isWritable: true });
const AUTH = pda(X.PUMP, 'mint-authority'),
  EVENT = pda(X.PUMP, '__event_authority'),
  PARAMS = pda(MAYHEM, 'global-params'),
  VAULT = pda(MAYHEM, 'sol-vault');
const CREATE = createHash('sha256').update('global:create_v2').digest().subarray(0, 8);

export const createStep = (who, mint, { name, symbol, uri }) => {
  const curve = X.curveOf(mint);
  return new TransactionInstruction({
    programId: P(X.PUMP),
    keys: [
      s(mint),
      r(AUTH),
      w(curve),
      w(X.ata(mint, curve, X.T22)),
      r(X.GLOBAL),
      s(who),
      r(X.SYS),
      r(X.T22),
      r(X.ATA),
      w(MAYHEM),
      r(PARAMS),
      w(VAULT),
      w(pda(MAYHEM, 'mayhem-state', P(mint).toBuffer())),
      w(X.ata(mint, VAULT, X.T22)),
      r(EVENT),
      r(X.PUMP),
    ],
    data: Buffer.concat([CREATE, str(name), str(symbol), str(uri), P(who).toBuffer(), Buffer.from([0])]),
  });
};

export function launchTx(set, { who, mint, name, symbol, uri, buy = 0n, least = 0n, units, price, bh }) {
  const m = { mint, token: X.T22, stage: 'curve', cashback: false },
    all = X.steps(m, set, { who, buy: true, amount: buy || 1n, least: least || 1n, units, price });
  const t = new Transaction({
    feePayer: P(who),
    blockhash: bh.blockhash,
    lastValidBlockHeight: bh.lastValidBlockHeight,
  });
  t.add(...all.slice(0, 2), createStep(who, mint, { name, symbol, uri }), ...(buy ? all.slice(2) : []));
  return t;
}
/** Solana takes at most 1232 bytes. Gives them, or null when it is longer. */
export const bytesOf = (t) => {
  try {
    return t.serialize({ requireAllSignatures: false, verifySignatures: false });
  } catch (e) {
    if (/too large|overruns|out of range|1232/i.test(e.message)) return null;
    throw e;
  }
};

/** A brand-new curve as pump.fun's settings make it, in the form trade-math.js counts with. */
export const newCurve = (globalData, set) => {
  const at = (o) => globalData.readBigUInt64LE(o),
    b = at(73),
    q = at(81),
    left = at(89),
    supply = at(97),
    fees = X.feeAt(set.curve, (q * supply) / b);
  return {
    stage: 'curve',
    q: '' + q,
    b: '' + b,
    left: '' + left,
    supply: '' + supply,
    bal: '' + supply,
    realQ: '0',
    move: '' + set.global.move,
    fees: { lp: 0, pump: fees.pump, creator: fees.creator },
  };
};

const POOR = 'There is not enough SOL in your wallet for this launch and its network costs.';
const WORDS = {
  6043: 'The name is too long for pump.fun.',
  6044: 'The ticker is too long for pump.fun.',
  6045: 'The link to the picture is too long for pump.fun.',
  6046: 'pump.fun has switched off new coins right now.',
  6048: 'pump.fun has switched off this kind of coin right now.',
  6040: POOR,
  6041: 'Your own first buy is too small.',
  6020: 'Your own first buy is too small.',
  6042: 'You would get fewer coins than the page showed. Try again.',
};
export const plain = (err, programs) => {
  if (err === 'AccountNotFound' || err === 'InsufficientFundsForFee' || err?.InsufficientFundsForRent) return POOR;
  if (err === 'BlockhashNotFound') return 'It took too long. No coin was made. Try again.';
  if (err === 'AlreadyProcessed') return 'This launch was already sent.';
  const [i, why] = err?.InstructionError || [],
    code = why?.Custom,
    p = programs[i];
  if (why === 'InsufficientFunds' || (code === 1 && p !== X.PUMP) || (code === 1 && p === X.PUMP)) return POOR;
  if (code === 0) return 'There is already a coin at this address. Load the page again.';
  if (p === X.PUMP && WORDS[code]) return WORDS[code];
  return `pump.fun refused this launch (${code != null ? 'code ' + code : typeof why === 'string' ? why : typeof err === 'string' ? err : 'no reason given'}). No coin was made.`;
};
export { POOR };
