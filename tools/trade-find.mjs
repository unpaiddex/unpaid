// Finds real coins and public wallets that just traded them, straight from Solana (reads only).
import { createRpc } from '../server/trade/rpc.mjs';
import * as X from '../server/trade/pump.mjs';
/** -> [{ mint, who, token, stage: program of the trade }] newest first, each coin once */
export async function find(rpc, { pages = 1, each = 60 } = {}) {
  const out = new Map();
  await Promise.all(
    [X.PUMP, X.AMM].map(async (program) => {
      let before;
      for (let p = 0; p < pages; p++) {
        const sigs = (
          await rpc.ask('getSignaturesForAddress', [
            program,
            { limit: 1000, commitment: 'confirmed', ...(before && { before }) },
          ])
        ).filter((s) => !s.err);
        before = sigs.at(-1)?.signature;
        const some = sigs.filter((_, i) => i % Math.max(1, Math.floor(sigs.length / each)) === 0).slice(0, each);
        for (let i = 0; i < some.length; i += 6) {
          // six at a time, the public servers are shared
          await Promise.all(
            some.slice(i, i + 6).map(async (s) => {
              try {
                const t = await rpc.ask('getTransaction', [
                  s.signature,
                  { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 },
                ]);
                if (!t) return;
                const who = t.transaction.message.accountKeys[0];
                // The person who paid counts as holder; when a bot's own program traded, the coin is still worth knowing (who = null).
                for (const b of t.meta.postTokenBalances || []) {
                  if (b.mint === X.WSOL) continue;
                  const mine = b.owner === who && BigInt(b.uiTokenAmount.amount) > 1000n;
                  if (mine || !out.has(b.mint))
                    out.set(b.mint, {
                      mint: b.mint,
                      who: mine ? who : (out.get(b.mint)?.who ?? null),
                      token: b.programId,
                      program,
                    });
                }
              } catch {
                /* one less */
              }
            }),
          );
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }),
  );
  return [...out.values()];
}
if (process.argv[1]?.endsWith('trade-find.mjs')) {
  const { createMarkets } = await import('../server/trade/market.mjs'),
    rpc = createRpc(['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']),
    M = createMarkets(rpc);
  for (const f of await find(rpc)) {
    const m = await M.get(f.mint);
    console.log(
      f.mint,
      (f.who || '-').slice(0, 6),
      m.stage,
      m.token === X.T22 ? 'new' : 'old',
      m.cashback ? 'CASHBACK' : '',
      m.mayhem ? 'MAYHEM' : '',
      m.q ? (Number(m.q) / 1e9).toFixed(1) + ' SOL' : '',
    );
  }
}
