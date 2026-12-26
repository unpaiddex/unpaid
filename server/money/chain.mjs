// Talks to Solana for the money part, and keeps the server's own wallet.
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import web3 from '@solana/web3.js';
const {
  Keypair,
  PublicKey,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  SystemProgram,
  ComputeBudgetProgram,
} = web3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function ask(url, method, params, ms = 9000) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(ms),
  });
  const o = await r.json().catch(() => null);
  if (!o || o.error || !('result' in o))
    throw Object.assign(new Error(`${method}: ${o?.error?.message || r.status}`), { data: o?.error?.data });
  return o.result;
}
/** Where to look for payments. Each question goes to both sources separately. */
export const source = (url) => ({
  url,
  sigs: (ref) =>
    ask(url, 'getSignaturesForAddress', [ref, { limit: 100, commitment: 'finalized' }]).then((l) =>
      l.map((x) => x.signature),
    ),
  tx: (sig) =>
    ask(url, 'getTransaction', [sig, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 1 }]),
});

/** The server's own wallet: made here on first need. The key stays in this file, it is never shown, sent or logged. */
export function wallet(dataDir, { make = false } = {}) {
  const dir = join(dataDir, 'keys'),
    file = join(dir, 'money.json');
  if (!existsSync(file)) {
    if (!make) return null;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: 'wx' });
  }
  try {
    chmodSync(dir, 0o700);
    chmodSync(file, 0o600);
  } catch {
    /* Windows has no such rights */
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, 'utf8'))));
}

/** The buyer's payment, not signed: one plain transfer that carries the order's reference. */
export async function paymentTx(url, { payer, to, lamports, ref }) {
  const { value } = await ask(url, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const pay = SystemProgram.transfer({ fromPubkey: new PublicKey(payer), toPubkey: new PublicKey(to), lamports });
  pay.keys.push({ pubkey: new PublicKey(ref), isSigner: false, isWritable: false });
  const tx = new Transaction({ feePayer: new PublicKey(payer), recentBlockhash: value.blockhash }).add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
    pay,
  );
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}
/** Passes on a signed payment, but only one that names this order and our wallet. */
export async function relay(urls, b64, { to, ref }) {
  const raw = Buffer.from(b64, 'base64');
  if (!raw.length || raw.length > 4096) throw new Error('size');
  const keys = VersionedTransaction.deserialize(raw).message.staticAccountKeys.map((k) => k.toBase58());
  if (!keys.includes(to) || !keys.includes(ref)) throw new Error('not this order');
  const go = (u, skip) =>
    ask(u, 'sendTransaction', [
      b64,
      { encoding: 'base64', skipPreflight: skip, preflightCommitment: 'confirmed', maxRetries: 5 },
    ]);
  const sig = await go(urls[0], false);
  urls.slice(1).forEach((u) => go(u, true).catch(() => {}));
  return sig;
}

/** What the burner needs: read accounts, and send what the server's own wallet signs. */
export function ownChain({ urls, key, microLamports = 40_000 }) {
  let n = 0;
  const row = (a) => a && { owner: a.owner, lamports: BigInt(a.lamports), data: Buffer.from(a.data[0], 'base64') };
  const read = async (m, p) => {
    let last;
    for (const u of urls)
      try {
        return await ask(u, m, p);
      } catch (e) {
        last = e;
      }
    throw last;
  };
  const chain = {
    async many(keys) {
      // free sources answer at most ten accounts at once
      const out = [];
      for (let i = 0; i < keys.length; i += 10)
        out.push(
          ...(
            await read('getMultipleAccounts', [keys.slice(i, i + 10), { encoding: 'base64', commitment: 'confirmed' }])
          ).value.map(row),
        );
      return out;
    },
    async send(ixs, { units = 260_000, dry = false, price = microLamports, signed } = {}) {
      const { value: b } = await read('getLatestBlockhash', [{ commitment: 'confirmed' }]);
      const tx = new VersionedTransaction(
        new TransactionMessage({
          payerKey: key.publicKey,
          recentBlockhash: b.blockhash,
          instructions: [
            ComputeBudgetProgram.setComputeUnitLimit({ units }),
            ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price + (n++ % 1000) }),
            ...ixs,
          ],
        }).compileToLegacyMessage(),
      );
      tx.sign([key]);
      const raw = Buffer.from(tx.serialize()).toString('base64');
      const sim = (await read('simulateTransaction', [raw, { encoding: 'base64', commitment: 'confirmed' }])).value;
      if (sim.err) return { err: JSON.stringify(sim.err), logs: sim.logs || [], refused: true };
      if (dry) return { err: null, logs: sim.logs || [], dry: true };
      const sig = web3BaseSig(tx);
      let sent = false;
      signed?.(sig, b.lastValidBlockHeight); // written down before it goes out
      for (let i = 0; i < 60; i++) {
        if (i % 6 === 0)
          for (const u of urls)
            ask(u, 'sendTransaction', [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 3 }])
              .then(() => {
                sent = true;
              })
              .catch(() => {});
        await sleep(i < 10 ? 500 : 1500);
        for (const u of urls) {
          const s = await ask(u, 'getSignatureStatuses', [[sig]])
            .then((r) => r.value[0])
            .catch(() => null);
          if (s && /confirmed|finalized/.test(s.confirmationStatus))
            return { err: s.err ? JSON.stringify(s.err) : null, sig, logs: [] };
        }
        if (
          i % 8 === 7 &&
          (await read('getBlockHeight', [{ commitment: 'confirmed' }]).catch(() => 0)) > b.lastValidBlockHeight + 10
        )
          return { err: 'expired', sig, sent, logs: [] };
      }
      return { err: 'unknown', sig, sent, logs: [] };
    },
    transfer: (to, lamports, signed) =>
      chain.send([SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: new PublicKey(to), lamports })], {
        units: 2_000,
        price: 2_000_000,
        signed,
      }),
  };
  return chain;
}
import bs58 from 'bs58';
const web3BaseSig = (tx) => bs58.encode(tx.signatures[0]);
export const freshAddress = () => Keypair.generate().publicKey.toBase58(); // only the address is used, its key is thrown away
/** A normal wallet's address has a key behind it, a program's own address never has. */
export const isWallet = (a) => {
  try {
    return PublicKey.isOnCurve(new PublicKey(a).toBytes());
  } catch {
    return false;
  }
};
