// "Dex paid" shows on every chart: half of the $10 buys that coin once, on its own curve or pool, and burns it in the same transaction.
// One real trade from our known wallet with a memo on it. One per payment, never more. If no good moment comes within an hour, the SOL goes to our own coin's buy back.
import web3 from '@solana/web3.js';
import { createRpc } from '../trade/rpc.mjs';
import { createMarkets } from '../trade/market.mjs';
import * as T from '../trade/pump.mjs';
import { market as toMath, quoteBuy } from '../../site/js/trade-math.js';
import { usual } from './burn.mjs';
import * as X from './pump.mjs';
const { PublicKey, TransactionInstruction } = web3,
  MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const TOO_HIGH = 0.03; // waits while the price is more than 3 % over the middle of the last three minutes, or while $5 alone would move it that much
const ROOM = 99n,
  TRIES = 8,
  sec = 1000,
  COSTS = 1_000_000n; // network costs and Solana's one-time deposit come out of the half as well

/** Buys exactly `get` coins for at most `most` lamports, burns `burn` of them and closes the empty account again, with a line of text. */
export function buyAndBurn(m, set, { who, get, most, burn, close = true, text }) {
  const named = { [X.PUMP]: m.cashback ? 'buy_v2' : 'buy_v3', [X.AMM]: m.cashback ? 'buy' : 'buy_v2' },
    bag = T.ata(m.mint, who, m.token); // the exact-amount twins of the trade page's purchases
  const ixs = T.steps(m, set, { who, buy: true, amount: get, least: most, units: 1, price: 1 })
    .slice(2)
    .map((i) => {
      const p = i.programId.toBase58(),
        data = Buffer.from(i.data);
      if (named[p]) X.tag('global', named[p]).copy(data, 0);
      else if (p === X.SYS) X.u64(most).copy(data, 4);
      else return i; // the pool takes wrapped SOL: wrap the most it may cost, the rest comes back
      return new TransactionInstruction({ programId: i.programId, keys: i.keys, data });
    });
  ixs.push(X.ix(m.token, [X.w(bag), X.w(m.mint), X.s(who)], [8], X.u64(burn)));
  if (close) ixs.push(X.ix(m.token, [X.w(bag), X.w(who), X.s(who)], [9]));
  if (text) ixs.push(new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [], data: Buffer.from(text) }));
  return ixs;
}

/** `book` = the buys in the order book, `coin(mint)` = the coin as the pages see it, `arrived` = asks both sources about a sent transaction, `done(mint)` = something changed. */
export function shower({
  chain,
  me,
  urls,
  engine,
  book,
  coin,
  arrived,
  done = () => {},
  own = null,
  text,
  clock = Date.now,
  rand = Math.random,
  log = () => {},
  rpc = createRpc(urls, { log }),
}) {
  const markets = createMarkets(rpc);
  async function one(b) {
    const now = clock(),
      later = (why, s = 45) => book.wait(b.id, why, now + (s + rand() * 15) * sec),
      skip = (why) => {
        book.set(b.id, 'skipped', why);
        log('coin buy', b.mint, 'skipped:', why);
        done(b.mint);
      };
    if (now >= b.until || b.tries >= TRIES) return skip(b.why || 'no good moment came');
    if (b.mint.startsWith('0x')) return skip('this coin is not on Solana');
    const c = await coin(b.mint);
    if (!c) return later('the coin did not load');
    if (c.hidden) return skip('the page was taken down');
    const m = await markets.get(b.mint, 0);
    if (m.stage === 'pair' || m.stage === 'else') return skip('this coin does not trade against SOL');
    if (m.stage !== 'curve' && m.stage !== 'pool') return later('the coin is moving to its pool', 15);
    const s = await engine.status();
    if (!s.live || !(s.solUsd > 0)) return later('the data is late', 20);
    const mid = usual(
      (await engine.candles(b.mint, '1m', undefined, 40)).map((k) => ({
        t: Math.min(now, (k[0] + 60) * 1000),
        price: k[4] / s.solUsd,
      })),
      now,
      3,
    );
    if (!mid) return later('too little is known about the price', 30);
    if (Number(m.q) / Number(m.b) / 1e3 > mid * (1 + TOO_HIGH)) return later('the price jumped');
    const most = BigInt(b.lamports) - COSTS,
      q = quoteBuy(toMath(m), (most * ROOM) / 100n);
    if (q.get <= 0n || q.bonds || q.tooBig) return later('the curve is almost full', 30);
    if (q.move > TOO_HIGH * 100) return later('there is too little money in this market', 120);
    const [row] = await chain.many([T.ata(b.mint, me, m.token)]),
      burn = q.get + X.tokenAmount(row),
      set = await markets.settings();
    const ixs = buyAndBurn(m, set, { who: me, get: q.get, most, burn, close: b.mint !== own && b.tries < 3, text }); // somebody could send us dust to stop the closing, so later tries do without
    if (!book.claim(b.id, burn, q.net + q.fees.lp + q.fees.pump + q.fees.creator)) return;
    let signed = false,
      out; // first closed, then sent
    try {
      out = await chain.send(ixs, {
        units: 400_000,
        signed: (sig, last) => {
          book.signed(b.id, sig, last);
          signed = true;
        },
      });
    } catch (e) {
      out = { err: e.message, refused: !signed };
    }
    if (!out.err) {
      book.set(b.id, 'bought', null);
      log('coin buy', b.mint, 'done', out.sig);
      return done(b.mint, true);
    }
    log(
      'coin buy',
      b.mint,
      String(out.err).slice(0, 160),
      out.refused
        ? (out.logs || [])
            .filter((l) => /rror/.test(l))
            .slice(-2)
            .join(' ')
            .slice(0, 300)
        : 'please check',
    );
    if (out.refused) return later('Solana refused it');
    book.set(b.id, 'please check', null);
    done(b.mint, true);
  }
  return {
    markets,
    async round() {
      for (const b of book.waiting(clock()))
        await one(b).catch((e) => {
          log('coin buy', b.mint, e.message);
          if (book.get(b.id).state === 'waiting') book.wait(b.id, 'Solana did not answer', clock() + 30_000);
        });
    },
    /** After a stop or silence: did it arrive? Only a sure no lets it be tried again. */
    async check() {
      for (const b of book.loose()) {
        const ok = b.sig ? await arrived(b.sig, b.last, b.paysig) : false;
        if (ok === null || book.get(b.id).state !== 'please check') continue;
        if (ok) book.set(b.id, 'bought', null);
        else book.wait(b.id, 'it did not arrive', clock());
        log('coin buy', b.mint, ok ? 'it arrived' : 'it never went out');
        done(b.mint, true);
      }
    },
  };
}
