// Buying and selling on a coin's page. We build the trade and try it out on Solana, the visitor's wallet signs it,
// we pass it on. No keys here, nobody's money passes through us, nothing on top of pump.fun's own fees.
import web3 from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { randomInt, randomUUID } from 'node:crypto';
import { createRpc } from './rpc.mjs';
import { createMarkets, forPage } from './market.mjs';
import * as X from './pump.mjs';
import { decode, MAX_TIP } from '../../site/js/trade-check.js';
import { least as leastOf, market as toMath, quoteBuy, quoteSell } from '../../site/js/trade-math.js';
const { PublicKey, Transaction } = web3;

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  NUMBER = /^[1-9]\d{0,18}$/;
export async function create(ctx) {
  const { settings, http, log } = ctx,
    fail = http.fail,
    isOn = () => settings.trade?.on !== false;
  const rpc = ctx.rpc || createRpc(settings.rpc, { log }),
    markets = createMarkets(rpc);
  const need = (v) => {
    if (typeof v !== 'string' || !ADDRESS.test(v)) throw fail(400, 'That is not an address.');
    return v;
  };
  const open = () => {
    if (!isOn()) throw fail(403, 'Trading on this page is switched off.');
  };
  const late = (f) =>
    f().catch((e) => {
      if (e.plain) throw e;
      log('trade', e.message);
      throw fail(503, 'Solana did not answer just now. Try again in a moment.');
    });

  let hash,
    hashAt = 0;
  const blockhash = async () => {
    if (!hash || Date.now() - hashAt > 4000) {
      hash = (await rpc.ask('getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
      hashAt = Date.now();
    }
    return hash;
  };
  // What Solana wants as a deposit for a new account; it changes over time, so it is asked, not assumed.
  let rentAt = 0,
    rents;
  const rent = async () => {
    if (!rents || Date.now() - rentAt > 3600e3) {
      const [r, old, coin] = await Promise.all(
        [137, 165, 170].map((n) => rpc.ask('getMinimumBalanceForRentExemption', [n])),
      );
      rents = { record: BigInt(r), old: BigInt(old), coin: BigInt(coin) };
      rentAt = Date.now();
    }
    return rents;
  };
  const tips = new Map();
  /** What others pay right now to be quick on this market, between a small floor and our hard limit. */
  const tip = async (m) => {
    const key = m.stage === 'pool' ? m.pool : m.curve,
      have = tips.get(key);
    if (have && Date.now() - have.at < 10e3) return have.v;
    let v = 100_000;
    try {
      const l = (await rpc.ask('getRecentPrioritizationFees', [[key]]))
        .map((x) => x.prioritizationFee)
        .sort((a, b) => a - b);
      if (l.length) v = Math.min(5_000_000, Math.max(50_000, l[Math.floor(l.length * 0.75)]));
    } catch {
      /* the small one will do */
    }
    if (tips.size > 2000) tips.clear();
    tips.set(key, { v, at: Date.now() });
    return v;
  };
  const wallet = async (m, who) => {
    const bag = X.ata(m.mint, who, m.token),
      sol = X.ata(X.WSOL, who, X.TOKEN),
      vol = X.volumeOf(m.stage === 'pool' ? X.AMM : X.PUMP, who);
    const save = m.cashback && m.stage === 'pool' ? X.wsolOf(vol) : null; // cashback coins pay a part back into an account of its own
    const [
      {
        rows: [me, b, w, v, c],
      },
      R,
    ] = await Promise.all([rpc.accounts([who, bag, sol, vol, ...(save ? [save] : [])]), rent()]);
    // One-time deposits Solana asks for new accounts. The one for the coin comes back when the account is closed.
    return {
      bag,
      sol: me?.lamports ?? 0n,
      tokens: X.tokenAmount(b) ?? 0n,
      wrapped: X.tokenAmount(w) ?? 0n,
      deposit: b ? 0n : m.token === X.T22 ? R.coin : R.old,
      record: (v ? 0n : R.record) + (save && !c ? R.old : 0n),
      passing: w || m.stage !== 'pool' ? 0n : R.old,
      back: w && m.stage === 'pool' ? w.lamports : 0n,
    };
  };
  const make = (m, st, who, buy, amount, least, units, price, bh) => {
    const t = new Transaction({
      feePayer: new PublicKey(who),
      blockhash: bh.blockhash,
      lastValidBlockHeight: bh.lastValidBlockHeight,
    });
    t.add(...X.steps(m, st, { who, buy, amount, least, units, price }));
    return t;
  };
  const tryOut = async (tx, addresses, opts = {}) =>
    (
      await rpc.ask('simulateTransaction', [
        tx,
        {
          encoding: 'base64',
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: 'processed',
          accounts: { encoding: 'base64', addresses },
          ...opts,
        },
      ])
    ).value;

  // ---- trades we built and the ones on their way ----
  const built = new Map(),
    sent = new Map();
  const tidy = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of built) if (now - b.at > 180e3) built.delete(k);
    for (const [k, s] of sent) if (now - s.at > 900e3) sent.delete(k);
  }, 15e3);
  tidy.unref();

  async function build({ mint, side, address, amount, least }) {
    const buy = side === 'buy';
    if (!buy && side !== 'sell') throw fail(400, 'Buy or sell?');
    need(address);
    try {
      new PublicKey(address);
    } catch {
      throw fail(400, 'That is not an address.');
    }
    if (!NUMBER.test(amount) || !/^\d{1,19}$/.test(least) || BigInt(least) < 1n)
      throw fail(400, 'That amount is not right.');
    amount = BigInt(amount);
    least = BigInt(least);
    const m = await markets.get(mint, 700);
    if (m.stage === 'moving') throw fail(409, 'This coin just bonded. Its pool opens in a moment, try again then.');
    if (m.stage !== 'curve' && m.stage !== 'pool') throw fail(409, 'This coin cannot be traded here.');
    const [st, bh, price, w] = await Promise.all([markets.settings(), blockhash(), tip(m), wallet(m, address)]);
    if (buy && w.sol < amount + w.deposit + w.record + w.passing + 10_000n) throw fail(400, X.POOR);
    if (!buy && w.tokens < amount) throw fail(400, 'You do not have that many coins.');
    const q = buy ? quoteBuy(toMath(m), amount) : quoteSell(toMath(m), amount);
    if (q.dry) throw fail(409, X.DRY);
    if (q.tooBig) throw fail(409, 'That is more than the curve has left. Take a smaller amount.');
    if (q.get < least) throw fail(409, X.SLIP);
    // First try with room, then the real one with what it needs.
    const probe = make(m, st, address, buy, amount, least, 400_000, 0, bh),
      programs = probe.instructions.map((i) => i.programId.toBase58());
    const raw = (t) => t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
    const v = await tryOut(raw(probe), [address, w.bag]);
    if (v.err) {
      log('trade refused', mint, side, JSON.stringify(v.err));
      throw fail(409, X.plainError(v.err, programs));
    }
    // A few units more or less make every trade its own: the same trade twice would carry the same signature and count once.
    const units = Math.min(1_400_000, Math.ceil(v.unitsConsumed * 1.25) + 8000 + randomInt(1000)),
      most = (MAX_TIP * 1_000_000n) / BigInt(units),
      micro = Number(BigInt(price) < most ? BigInt(price) : most - 1n);
    const tx = make(m, st, address, buy, amount, least, units, micro, bh),
      text = raw(tx),
      after = v.accounts.map((a) => a && { lamports: BigInt(a.lamports), data: Buffer.from(a.data[0], 'base64') });
    const network = 5000n + (BigInt(units) * BigInt(micro) + 999_999n) / 1_000_000n,
      got = buy ? (X.tokenAmount(after[1]) ?? 0n) - w.tokens : null,
      id = randomUUID();
    if (built.size > 5000) built.delete(built.keys().next().value);
    const trade = decode(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).steps.find(
      (s) => s.program === X.PUMP || s.program === X.AMM,
    );
    built.set(id, {
      at: Date.now(),
      who: address,
      mint,
      buy,
      trade,
      programs,
      until: bh.lastValidBlockHeight,
      bag: w.bag,
    });
    return {
      id,
      tx: text,
      network: '' + network,
      deposit: '' + w.deposit,
      record: '' + w.record,
      get: '' + q.get,
      tried: '' + (buy ? got : (after[0]?.lamports ?? 0n) - w.sol),
      solAfter: '' + (after[0]?.lamports ?? 0n),
      units: v.unitsConsumed,
    };
  }

  // Follow a trade until Solana has it, refuses it, or its time is over.
  async function follow(sig, s) {
    let turn = 0;
    while (s.state === 'waiting') {
      try {
        const st = (await rpc.ask('getSignatureStatuses', [[sig]])).value[0];
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
          s.state = st.err ? 'failed' : 'landed';
          if (st.err)
            s.why =
              X.plainError(st.err, s.programs).replace(' Nothing was traded.', '') + ' Only the network fee was paid.';
          break;
        }
        // "Nothing was traded" is only said when its time is well over and every server that answers has never seen it.
        if (!st && turn % 3 === 2 && (await rpc.ask('getBlockHeight', [{ commitment: 'confirmed' }])) > s.until + 20) {
          const all = (
            await Promise.allSettled(
              rpc.urls.map((u) => rpc.one(u, 'getSignatureStatuses', [[sig], { searchTransactionHistory: true }])),
            )
          ).filter((x) => x.status === 'fulfilled');
          if (all.length && all.every((x) => !x.value.value[0])) {
            s.state = 'expired';
            s.why = 'Solana did not take the trade in time. Nothing was traded. Try again.';
            break;
          }
        }
      } catch {
        /* asked again below */
      }
      if (turn++ % 2 === 1) pass(s.raw);
      if (Date.now() - s.at > 180e3) {
        s.state = 'unknown';
        s.why = 'We could not find out what happened. Look at the trade on Solana before you try again.';
        break;
      }
      await new Promise((r) => setTimeout(r, ctx.tradePace || 1500));
    }
    s.raw = null;
    if (s.state === 'landed')
      for (let i = 0; i < 4 && !s.got; i++)
        try {
          const t = await rpc.ask('getTransaction', [
            sig,
            { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 },
          ]);
          if (!t) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          const own = (l) =>
            BigInt((l || []).find((b) => b.mint === s.mint && b.owner === s.who)?.uiTokenAmount.amount || 0);
          s.got = {
            tokens: '' + (own(t.meta.postTokenBalances) - own(t.meta.preTokenBalances)),
            sol: '' + (BigInt(t.meta.postBalances[0]) - BigInt(t.meta.preBalances[0])),
          };
        } catch {
          break;
        }
  }
  const pass = (raw) =>
    Promise.allSettled(
      rpc.urls.map((u) =>
        rpc.one(u, 'sendTransaction', [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]),
      ),
    );

  async function send({ id, tx }) {
    const b = built.get(id);
    if (!b) throw fail(410, 'This trade is too old. Press the button again.');
    if (typeof tx !== 'string' || tx.length > 1700) throw fail(400, 'That is not a trade.');
    const bytes = Buffer.from(tx, 'base64');
    let t;
    try {
      t = decode(bytes);
    } catch {
      throw fail(400, 'That is not a trade.');
    }
    if (
      t.keys[0] !== b.who ||
      t.signers !== 1 ||
      !nacl.sign.detached.verify(t.message, t.signatures[0], bs58.decode(b.who))
    )
      throw fail(400, 'Your wallet did not sign this trade.');
    // Some wallets add a guard of their own. The trade itself must still be the one we built.
    const same = t.steps.filter((s) => s.program === X.PUMP || s.program === X.AMM);
    if (
      same.length !== 1 ||
      same[0].program !== b.trade.program ||
      Buffer.compare(Buffer.from(same[0].data), Buffer.from(b.trade.data)) ||
      (!t.tables && same[0].accounts.join() !== b.trade.accounts.join())
    )
      throw fail(400, 'This is not the trade we built.');
    const sig = bs58.encode(t.signatures[0]);
    if (sent.has(sig)) return { sig };
    try {
      const v = await tryOut(tx, [b.who], { sigVerify: true, replaceRecentBlockhash: false });
      if (v.err)
        throw fail(
          409,
          X.plainError(
            v.err,
            t.steps.map((s) => s.program),
          ),
        );
    } catch (e) {
      if (e.plain) throw e; /* no try-out possible right now: Solana itself decides */
    }
    const s = {
      at: Date.now(),
      state: 'waiting',
      raw: tx,
      until: b.until,
      programs: t.steps.map((x) => x.program),
      mint: b.mint,
      who: b.who,
      buy: b.buy,
    };
    built.delete(id);
    if (sent.size > 5000) sent.delete(sent.keys().next().value);
    sent.set(sig, s);
    const out = await pass(tx);
    if (out.every((o) => o.status === 'rejected')) {
      const no = out.find((o) => !o.reason?.net)?.reason;
      log('nobody took the trade', no?.message || 'no answer');
    }
    follow(sig, s);
    return { sig };
  }

  const G = (path, handler, limit) => ({ method: 'GET', path, handler, limit }),
    O = (path, handler, limit) => ({ method: 'POST', path, handler, limit });
  return {
    markets,
    build,
    send,
    sent,
    rpc,
    stop: () => clearInterval(tidy),
    routes: [
      G(
        '/api/trade/:mint/market',
        (q, s, { params }) => {
          if (!isOn()) return { on: false };
          const mint = need(params.mint);
          return late(async () => ({ on: true, ...forPage(await markets.get(mint)) }));
        },
        [90, 60],
      ),
      O(
        '/api/trade/:mint/wallet',
        (q, s, { params, body }) => {
          open();
          const mint = need(params.mint),
            who = need(body.address);
          return late(async () => {
            const m = await markets.get(mint, 60e3);
            if (!m.token || m.stage === 'pair') return { sol: null };
            const w = await wallet(m, who);
            return {
              sol: '' + w.sol,
              tokens: '' + w.tokens,
              wrapped: '' + w.wrapped,
              deposit: '' + w.deposit,
              record: '' + w.record,
              passing: '' + w.passing,
              back: '' + w.back,
            };
          });
        },
        [60, 60],
      ),
      O(
        '/api/trade/:mint/build',
        (q, s, { params, body }) => {
          open();
          return late(() =>
            build({
              mint: need(params.mint),
              side: body.side,
              address: body.address,
              amount: String(body.amount),
              least: String(body.least),
            }),
          );
        },
        [30, 60],
      ),
      O(
        '/api/trade/send',
        (q, s, { body }) => {
          open();
          return late(() => send(body));
        },
        [20, 60],
      ),
      G(
        '/api/trade/sent/:sig',
        (q, s, { params }) => {
          const x = sent.get(params.sig);
          if (!x) throw fail(404, 'We do not know this trade.');
          return { state: x.state, why: x.why, got: x.got, buy: x.buy };
        },
        [120, 60],
      ),
    ],
  };
}
export { leastOf };
