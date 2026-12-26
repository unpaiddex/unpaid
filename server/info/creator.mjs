// Who may change a coin's page: the wallet that Solana itself names as the coin's creator right now.
import { PublicKey } from '@solana/web3.js';
const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'),
  AMM = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'),
  FEES = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
const WSOL = new PublicKey('So11111111111111111111111111111111111111112'),
  B = (s) => Buffer.from(s);
const pda = (seeds, prog) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const DISC = { curve: '17b7f83760d8ac60', pool: 'f19a6d0411b16dbc', share: 'd84a0900388c5d4b' };
const key = (b, o) => new PublicKey(b.subarray(o, o + 32));
const none = (k) => k.equals(PublicKey.default);

export function creatorReader({ rpc, log }) {
  const cache = new Map();
  const accounts = async (keys) => {
    let err;
    for (const url of rpc)
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getMultipleAccounts',
            params: [keys.map(String), { encoding: 'base64', commitment: 'confirmed' }],
          }),
        });
        const j = await r.json();
        if (!Array.isArray(j.result?.value)) throw new Error(j.error?.message || 'status ' + r.status);
        return j.result.value.map((a) => a && { owner: a.owner, data: Buffer.from(a.data[0], 'base64') });
      } catch (e) {
        err = e;
      }
    log?.('creator could not be read:', err?.message);
    throw Object.assign(new Error('Solana did not answer. Try again in a moment.'), { status: 503, plain: true });
  };
  const is = (a, prog, d) => a && a.owner === String(prog) && a.data.subarray(0, 8).toString('hex') === d;
  const read = async (mint) => {
    const m = new PublicKey(mint),
      auth = pda([B('pool-authority'), m.toBuffer()], PUMP),
      poolOf = (q) => pda([B('pool'), Buffer.from([0, 0]), auth.toBuffer(), m.toBuffer(), q.toBuffer()], AMM);
    const shareKey = pda([B('sharing-config'), m.toBuffer()], FEES);
    let [curve, pool, share] = await accounts([pda([B('bonding-curve'), m.toBuffer()], PUMP), poolOf(WSOL), shareKey]);
    if (!is(curve, PUMP, DISC.curve)) return null; // not a pump.fun coin
    const bonded = curve.data[48] === 1,
      quote = curve.data.length >= 115 ? key(curve.data, 83) : PublicKey.default;
    if (bonded && !none(quote) && !quote.equals(WSOL)) [pool] = await accounts([poolOf(quote)]);
    let who = key(curve.data, 49);
    if (bonded && is(pool, AMM, DISC.pool) && pool.data.length >= 243 && !none(key(pool.data, 211)))
      who = key(pool.data, 211);
    // Fees shared between several wallets: then the "creator" is a small account of pump.fun, and its admin is the person.
    if (who.equals(shareKey)) {
      if (!is(share, FEES, DISC.share)) return { signer: null, shared: true };
      const admin = key(share.data, 43);
      return { signer: none(admin) ? null : String(admin), shared: true };
    }
    if (none(who) || !PublicKey.isOnCurve(who.toBytes())) return { signer: null, shared: false };
    return { signer: String(who), shared: false };
  };
  return async (mint, fresh) => {
    const c = cache.get(mint);
    if (!fresh && c && c.until > Date.now()) return c.v;
    const v = await read(mint);
    cache.set(mint, { v, until: Date.now() + 20e3 });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return v;
  };
}
