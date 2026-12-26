// Tests of buying and selling. Real coins and public wallets on the real Solana, but only TRIED OUT there
// (simulateTransaction); nothing is signed for real and nothing is sent. The sending path runs against a stand-in.
//   node tools/trade-test.mjs [chain|guard|send|web] [how often]   without a name: all four at the same time
import { createHash } from 'node:crypto';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import web3 from '@solana/web3.js';
import { create } from '../server/trade/index.mjs';
import { createRpc } from '../server/trade/rpc.mjs';
import { forPage } from '../server/trade/market.mjs';
import * as X from '../server/trade/pump.mjs';
import { createHttp, fail } from '../server/http.mjs';
import { check, decode } from '../site/js/trade-check.js';
import { least, market, quoteBuy, quoteSell, units } from '../site/js/trade-math.js';
import { find } from './trade-find.mjs';
const {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  ComputeBudgetProgram,
} = web3;
const RPC = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
  want = process.argv[2];
let good = 0,
  bad = 0,
  skipped = 0;
const ok = (name, yes, more = '') => {
    yes ? good++ : bad++;
    console.log(yes ? '  ok   ' : '  FAIL ', name, more);
  },
  skip = (n, why) => {
    skipped++;
    console.log('  skip ', n, why);
  };
const num64 = (n) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
  },
  X_disc = (n) =>
    createHash('sha256')
      .update('account:' + n)
      .digest()
      .subarray(0, 8);
const quiet = () => {},
  make = (rpc, extra = {}) =>
    create({ settings: { rpc: RPC, trade: { on: true } }, http: { fail }, log: quiet, rpc, ...extra });
const real = createRpc(RPC, { pace: 120, rounds: 5 }),
  past = createRpc([...RPC].reverse(), { pace: 90, rounds: 5 }),
  T = await make(real),
  route = (t, end) => t.routes.find((r) => r.path.endsWith(end)).handler,
  walletOf = (t, mint, address) => route(t, '/wallet')(0, 0, { params: { mint }, body: { address } });
const pub = (s) => new PublicKey(s),
  bytes = (s) => Uint8Array.from(Buffer.from(s, 'base64')),
  refused = async (f) => {
    try {
      await f();
      return null;
    } catch (e) {
      return e.message;
    }
  };
// Public wallets of big exchanges: they hold SOL, so a first purchase can be tried out with them.
const RICH = ['9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9'],
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Somebody who just traded this coin and still holds it: a normal wallet, not a program's account. */
async function holder(m) {
  const sigs = (
      await past.ask('getSignaturesForAddress', [
        m.stage === 'pool' ? m.pool : m.curve,
        { limit: 200, commitment: 'confirmed' },
      ])
    ).filter((s) => !s.err),
    tried = new Set([m.pool, m.curve]);
  for (let i = 0; i < Math.min(sigs.length, 24); i += 4) {
    const seen = await Promise.all(
      sigs
        .slice(i, i + 4)
        .map((s) =>
          past
            .ask('getTransaction', [
              s.signature,
              { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 },
            ])
            .catch(() => null),
        ),
    );
    const own = [
      ...new Set(
        seen.flatMap((t) =>
          (t?.meta.postTokenBalances || [])
            .filter((b) => b.mint === m.mint && BigInt(b.uiTokenAmount.amount) > 10n ** 6n)
            .map((b) => b.owner),
        ),
      ),
    ]
      .filter((o) => o && !tried.has(o))
      .slice(0, 8);
    own.forEach((o) => tried.add(o));
    if (!own.length) continue;
    const { rows } = await real.accounts(own);
    for (let k = 0; k < own.length; k++) {
      const r = rows[k];
      if (!r || r.owner !== X.SYS || r.data.length || r.lamports < 5_000_000n) continue;
      const w = await walletOf(T, m.mint, own[k]);
      const t = BigInt(w.tokens);
      if (t > 10n ** 6n && quoteSell(market(forPage(m)), t / 3n).get > 100_000n) return { who: own[k] };
    }
  }
  return null;
}
let exactly = 0,
  real1 = 0;
const busyNow = (e) => /rate limit|too many requests|no answer|did not answer|timeout|fetch failed/i.test(e.message);
async function one(name, mint, side, amount, who) {
  let lone = !who;
  for (let go = 0; ; go++) {
    // the market moves while we look, so a few tries; what counts is said below
    const M = await T.markets.get(mint, 0),
      m = market(forPage(M));
    if (!who) {
      who = (await holder(M))?.who;
      if (!who) return skip(name, 'nobody found who holds enough of it now');
    }
    const w = await walletOf(T, mint, who),
      a = typeof amount === 'function' ? amount(m, w) : amount,
      buy = side === 'buy',
      q = buy ? quoteBuy(m, a) : quoteSell(m, a),
      low = least(q.get, 1500);
    let r;
    if (q.dry || q.tooBig) {
      const no = await refused(() => T.build({ mint, side, address: who, amount: '' + a, least: '' + low }));
      return ok(
        `${name}: ${side}, ${q.dry ? 'no money in there to pay it out' : 'more than the curve has'}: said plainly`,
        /not enough SOL in this coin|more than the curve has left/.test(no),
        no,
      );
    }
    if (low < 1n || (!buy && q.get < 20_000n && !mint.startsWith('2zAEb6'))) {
      if (!lone) {
        lone = true;
        who = null;
        continue;
      }
      return skip(name, 'what they hold is worth nothing');
    }
    try {
      r = await T.build({ mint, side, address: who, amount: '' + a, least: '' + low });
    } catch (e) {
      if (go < 3) {
        await sleep(700);
        continue;
      }
      if (busyNow(e)) throw e;
      const now = await walletOf(T, mint, who);
      if (now.sol !== w.sol || now.tokens !== w.tokens) return skip(name, 'this wallet is trading itself right now');
      return ok(name, false, e.message);
    }
    const [M2, w2] = await Promise.all([T.markets.get(mint, 0), walletOf(T, mint, who)]),
      m2 = market(forPage(M2)),
      q2 = buy ? quoteBuy(m2, a) : quoteSell(m2, a),
      raw = bytes(r.tx),
      stop = await refused(() =>
        check(raw, { address: who, mint, tokenProgram: m.token, side, amount: a, least: low }),
      );
    if (w.sol !== w2.sol || w.tokens !== w2.tokens) {
      if (go < 3) {
        await sleep(700);
        continue;
      }
      return skip(name, 'this wallet is trading itself all the time');
    }
    // Solana's own try-out against our sum. In between: the network fee, first-time deposits, and wrapped SOL that comes back.
    const once = BigInt(w.record) - BigInt(w.back),
      seen = buy ? BigInt(r.tried) : BigInt(r.tried) + 5000n + once,
      sums = [q.get, BigInt(r.get), q2.get],
      lo = sums.reduce((x, y) => (x < y ? x : y)),
      hi = sums.reduce((x, y) => (x > y ? x : y)),
      room = seen / 5000n + 2n,
      same = sums.includes(seen),
      fits = seen >= lo - room && seen <= hi + room;
    const paid = buy ? BigInt(w.sol) - BigInt(r.solAfter) - a - 5000n - BigInt(w.deposit) - once : 0n; // must be nothing: no hidden cost
    if ((!fits || stop) && go < 3) {
      await sleep(700);
      continue;
    }
    if (same) exactly++;
    real1++;
    return ok(
      `${name}: ${side} ${buy ? +(Number(a) / 1e9).toFixed(3) + ' SOL' : (Number(a) / 10 ** m.decimals).toFixed(0) + ' coins'}`,
      fits && !stop && raw.length <= 1232,
      `sum ${r.get} · Solana ${seen}${same ? ' = exact' : lo !== hi ? ' (market was moving)' : ''} · ${raw.length} bytes · ${r.units} units${q.bonds ? ' · bonds it' : ''}${paid ? ` · ${paid} lamports not explained` : ''}${stop ? ' · ' + stop : ''}`,
    );
  }
}

/** Buy and sell again in one go, for coins where nobody can be found who holds some. */
async function both(name, mint, who) {
  for (let go = 0; ; go++) {
    const M = await T.markets.get(mint, 0),
      m = market(forPage(M)),
      st = await T.markets.settings(),
      first = (l) => l.slice(0, 1),
      S = {
        global: { ...st.global, helpers: first(st.global.helpers), takers: first(st.global.takers) },
        config: st.config,
      },
      w = await walletOf(T, mint, who),
      spend = 200_000_000n,
      a = quoteBuy(m, spend),
      sold = a.get / 2n,
      trade = (l) =>
        l.filter(
          (i) =>
            ![X.SYS, ComputeBudgetProgram.programId.toBase58()].includes(i.programId.toBase58()) ||
            i.programId.toBase58() === X.SYS,
        );
    const o = { who, least: 1n, units: 600_000, price: 0 },
      t = new Transaction({
        feePayer: pub(who),
        blockhash: bs58.encode(nacl.randomBytes(32)),
        lastValidBlockHeight: 1,
      }).add(
        ...X.steps(M, S, { ...o, buy: true, amount: spend }),
        ...trade(X.steps(M, S, { ...o, buy: false, amount: sold })),
      );
    const v = (
      await real.ask('simulateTransaction', [
        Buffer.from(t.serialize({ requireAllSignatures: false, verifySignatures: false })).toString('base64'),
        {
          encoding: 'base64',
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: 'processed',
          accounts: {
            encoding: 'base64',
            addresses: M.stage === 'pool' ? [who, M.baseVault, M.quoteVault, M.pool] : [who, M.curve],
          },
        },
      ])
    ).value;
    if (v.err) {
      if (go < 3) {
        await sleep(700);
        continue;
      }
      return ok(`${name}: buy and sell in one go`, false, JSON.stringify(v.err));
    }
    // The price moves all the time. So the market is taken from the same moment as Solana's try-out: as it was left, put back to just before the sale.
    const [, x, y, z] = v.accounts.map((c) => ({ owner: c.owner, data: Buffer.from(c.data[0], 'base64') })),
      cv = M.stage === 'curve' && X.readCurve(x),
      left = cv ? cv.q : X.tokenAmount(y) + X.readPool(z).extra,
      then = { ...m, b: (cv ? cv.b : X.tokenAmount(x)) - sold, q: left, realQ: left };
    for (let i = 0; i < 60; i++) {
      const g = quoteSell(then, sold);
      then.q = left + g.net - g.fees.lp;
    }
    const b = quoteSell(then, sold),
      seen =
        BigInt(v.accounts[0].lamports) -
        BigInt(w.sol) +
        spend +
        5000n +
        BigInt(w.deposit) +
        BigInt(w.record) -
        BigInt(w.back),
      off = seen - b.get,
      close = (off < 0n ? -off : off) <= 2n;
    if (!close && go < 3) {
      await sleep(700);
      continue;
    }
    if (!off) exactly++;
    real1++;
    return ok(
      `${name}: sell ${(Number(sold) / 1e6).toFixed(0)} coins right after buying them`,
      close,
      `sum ${b.get} · Solana ${seen}${off ? '' : ' = exact'}`,
    );
  }
}

async function chain() {
  console.log('REAL COINS, tried out on Solana');
  const l = (await find(past, { each: 26 })).filter((f) => f.mint.endsWith('pump')),
    kinds = {};
  let lost = 0;
  const put = (k, f, m) => (kinds[k] ??= []).push({ ...f, m }),
    sorted = () => Object.values(kinds).forEach((l) => l.sort((a, b) => !!b.who - !!a.who));
  for (let i = 0; i < l.length; i += 5)
    await Promise.all(
      l.slice(i, i + 5).map(async (f) => {
        const m = await T.markets.get(f.mint).catch((e) => {
          lost++;
          return null;
        });
        if (!m?.q) return;
        put(
          m.mayhem
            ? 'mayhem'
            : m.cashback
              ? 'cashback'
              : m.stage === 'curve'
                ? 'curve'
                : m.q > 3000n * 10n ** 9n
                  ? 'big'
                  : 'small',
          f,
          m,
        );
      }),
    );
  sorted();
  console.log(
    '  found',
    Object.entries(kinds)
      .map(([k, v]) => `${v.length} ${k}`)
      .join(', ') || 'nothing',
    lost ? `· ${lost} not readable` : '',
  );
  const buyer = RICH[0],
    jobs = [],
    add = (k, i, f) => {
      const c = kinds[k]?.[i];
      c ? jobs.push(() => f(c)) : jobs.push(async () => skip(`${k} coin ${i + 1}`, 'none traded in this minute'));
    };
  for (const [k, n] of [
    ['curve', 2],
    ['small', 2],
    ['big', 2],
  ])
    for (let i = 0; i < n; i++) {
      add(k, i, (c) => one(`${k} coin ${i + 1}`, c.mint, 'buy', i ? 10_000_000n : 1_000_000_000n, buyer));
      add(k, i, (c) =>
        one(
          `${k} coin ${i + 1}`,
          c.mint,
          'sell',
          (m, w) => (i ? BigInt(w.tokens) : BigInt(w.tokens) / 3n || 1n),
          c.who,
        ),
      );
    }
  add('curve', 0, (c) =>
    one(
      'fills the curve',
      c.mint,
      'buy',
      (m) => {
        const cost = (m.left * m.q) / (m.b - m.left);
        return (cost * 13n) / 10n;
      },
      buyer,
    ),
  );
  for (const [n, mint] of [
    ['old token program', 'Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump'],
    ['old token program 2', 'H8xQ6poBjB9DTPMDTKWzWPrnxu4bDEhybxiouF8Ppump'],
    ['cashback curve', 'Avfd9e6qhd6D2m1NJrdgtJPowdAK62bfGJ4HGJzPpump'],
    ['cashback pool', '2zAEb6w6G2mmt99efPtiQcH5Gaddgy26dn7BiRZ5pump'],
    ['mayhem curve', '5MzyokFTRZjHe1oJzXqeqmroD3VbQUmYa1v2Qtd3pump'],
    ['mayhem pool', 'HuxQQNJtVqQXdeahGKDeLYxMdkf3bXzHgm4Lz7SWpump'],
  ]) {
    jobs.push(() => one(n, mint, 'buy', 200_000_000n, buyer));
    n.startsWith('cashback') || jobs.push(() => one(n, mint, 'sell', (m, w) => BigInt(w.tokens) / 2n || 1n));
  }
  jobs.push(() =>
    one(
      'cashback pool',
      '2zAEb6w6G2mmt99efPtiQcH5Gaddgy26dn7BiRZ5pump',
      'sell',
      (m, w) => BigInt(w.tokens),
      '7ZbnAxFdHwThDj9keYKr7k4L6zBsWjFMoppwHtfS3Ff3',
    ),
  );
  jobs.push(() => both('cashback curve', 'Avfd9e6qhd6D2m1NJrdgtJPowdAK62bfGJ4HGJzPpump', buyer));
  add('curve', 2, (c) => both('curve coin 3', c.mint, buyer));
  add('small', 0, (c) => both('small coin 1', c.mint, buyer));
  jobs.push(async () => {
    for (const [mint, stage, what] of [
      ['9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', 'else', 'old coin on Raydium'],
      ['DCzzuggk7cQz5u7N6Cacba9Gg8ebPTL6UM5y5xiLpump', 'pair', 'coin paired with another coin'],
      ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'none', 'not a pump.fun coin'],
    ])
      ok(what + ' is named, not traded', (await T.markets.get(mint)).stage === stage);
  });
  let at = 0;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (at < jobs.length) {
        const j = jobs[at++];
        try {
          await j();
        } catch (e) {
          busyNow(e)
            ? skip('one real trade', 'the public Solana servers did not answer')
            : ok('a test broke', false, e.stack);
        }
      }
    }),
  );
  ok('enough real trades were tried', real1 >= 14, `${real1} of them`);
}

// A trade on a made-up market, so that these two parts do not need Solana.
const mint = 'E5s2MunyiWccYvUS6TTGsYZWrk58o8pSpAWXnjWpump',
  other = '58jk15cs2DtTYLZissxqcrsmboescLHEgJvthypApump',
  me = web3.Keypair.generate(),
  thief = web3.Keypair.generate().publicKey.toBase58(),
  who = me.publicKey.toBase58(),
  hash = bs58.encode(nacl.randomBytes(32));
const st = await T.markets.settings(),
  fake = (stage) => ({
    mint,
    token: X.T22,
    decimals: 6,
    stage,
    curve: X.curveOf(mint),
    pool: X.poolOf(mint),
    baseVault: X.ata(mint, X.poolOf(mint), X.T22),
    quoteVault: X.ata(X.WSOL, X.poolOf(mint), X.TOKEN),
    creator: thief,
    q: 80n * 10n ** 9n,
    b: 4n * 10n ** 14n,
    left: 10n ** 14n,
    realQ: 50n * 10n ** 9n,
    bal: 3n * 10n ** 14n,
    move: 15_000_001n,
    supply: 10n ** 15n,
    fees: { lp: 0, pump: 95, creator: 30 },
  });
const pack = (ixs) =>
  Uint8Array.from(
    new Transaction({ feePayer: pub(who), blockhash: hash, lastValidBlockHeight: 1 })
      .add(...ixs)
      .serialize({ requireAllSignatures: false, verifySignatures: false }),
  );

async function guard() {
  console.log('THE GUARD IN THE PAGE: every changed trade must be stopped');
  const out = [];
  for (const stage of ['curve', 'pool'])
    for (const buy of [true, false])
      for (const cashback of [false, true]) {
        const m = { ...fake(stage), cashback },
          amount = 500_000_000n,
          low = 1_000_000n,
          asked = { address: who, mint, tokenProgram: X.T22, side: buy ? 'buy' : 'sell', amount, least: low },
          base = (o = {}, mm = m) =>
            X.steps(mm, st, { who, buy, amount, least: low, units: 120_000, price: 100_000, ...o }),
          name = `${stage} ${buy ? 'buy' : 'sell'}${cashback ? ' cashback' : ''}`;
        const swap = (l, from, to) =>
            l.map(
              (i) =>
                new TransactionInstruction({
                  programId: i.programId,
                  data: i.data,
                  keys: i.keys.map((k) => (k.pubkey.toBase58() === from ? { ...k, pubkey: pub(to) } : k)),
                }),
            ),
          send = (n = 1_000_000) => SystemProgram.transfer({ fromPubkey: pub(who), toPubkey: pub(thief), lamports: n });
        const tok = (keys, data) =>
            new TransactionInstruction({
              programId: pub(X.TOKEN),
              keys: keys.map(([k, s]) => ({ pubkey: pub(k), isSigner: !!s, isWritable: true })),
              data: Buffer.from(data),
            }),
          bag = X.ata(mint, who, X.T22),
          theirs = X.ata(mint, thief, X.T22),
          wsol = X.ata(X.WSOL, who, X.TOKEN),
          tradeOnly = (l) => l.filter((i) => [X.PUMP, X.AMM].includes(i.programId.toBase58()));
        const right = await refused(() => check(pack(base()), asked));
        if (right) out.push(`${name}: the honest trade was stopped: ${right}`);
        const tricks = {
          'a transfer to a thief added': [...base(), send()],
          'a transfer to a thief in front': [send(), ...base()],
          'more SOL than typed': base({ amount: amount + 1n }),
          'less than promised': base({ least: low - 1n }),
          'coins to the thief': swap(base(), bag, theirs),
          'another coin': base({}, { ...m, mint: other }),
          'the other direction': X.steps(m, st, { who, buy: !buy, amount, least: low, units: 120_000, price: 100_000 }),
          'two trades': [...base(), ...tradeOnly(base())],
          'no trade': base().filter((i) => !tradeOnly([i]).length),
          'huge network fee': base({ units: 1_400_000, price: 50_000_000 }),
          'an approval for a thief': [
            ...base(),
            tok([[bag], [thief], [who, 1]], [4, 255, 255, 255, 255, 255, 255, 255, 127]),
          ],
          'a new owner for the coins': [...base(), tok([[bag], [who, 1]], [6, 2, 1, ...pub(thief).toBytes()])],
          'coins sent away': [...base(), tok([[bag], [theirs], [who, 1]], [3, 1, 0, 0, 0, 0, 0, 0, 0])],
          'SOL account closed to the thief': [...base(), tok([[wsol], [thief], [who, 1]], [9])],
          'an unknown program': [
            ...base(),
            new TransactionInstruction({ programId: pub(thief), keys: [], data: Buffer.alloc(0) }),
          ],
          'account opened for the thief': [
            ...base(),
            new TransactionInstruction({
              programId: pub(X.ATA),
              keys: [who, theirs, thief, mint, X.SYS, X.T22].map((k, i) => ({
                pubkey: pub(k),
                isSigner: !i,
                isWritable: i < 2,
              })),
              data: Buffer.from([1]),
            }),
          ],
          'a false market': swap(base(), stage === 'curve' ? X.curveOf(mint) : X.poolOf(mint), thief),
          'extra bytes in the trade': base().map((i) =>
            tradeOnly([i]).length
              ? new TransactionInstruction({ ...i, data: Buffer.concat([i.data, Buffer.from([1, 2, 3, 4])]) })
              : i,
          ),
          'the account handed to a program': [
            ...base(),
            SystemProgram.assign({ accountPubkey: pub(who), programId: pub(thief) }),
          ],
          'a durable nonce': [
            ...base(),
            SystemProgram.nonceAdvance({ noncePubkey: pub(thief), authorizedPubkey: pub(who) }),
          ],
          'an unknown budget setting': [
            ...base(),
            new TransactionInstruction({
              programId: ComputeBudgetProgram.programId,
              keys: [],
              data: Buffer.from([1, 0, 0, 1, 0]),
            }),
          ],
          ...(stage === 'pool' && {
            'SOL to the thief': swap(base(), wsol, X.ata(X.WSOL, thief, X.TOKEN)),
            'SOL left wrapped': base().slice(0, -1),
          }),
        };
        for (const [n, l] of Object.entries(tricks)) {
          let raw;
          try {
            raw = pack(l);
          } catch {
            continue;
          }
          if (!(await refused(() => check(raw, asked)))) out.push(`${name}: ${n}`);
          else guard.n = (guard.n || 0) + 1;
        }
        const raw = pack(base()),
          more = {
            'somebody else pays and signs': [raw, { ...asked, address: thief }],
            'cut off': [raw.slice(0, -3), asked],
            'something stuck on': [Uint8Array.from([...raw, 0]), asked],
            empty: [new Uint8Array(0), asked],
            'other token kind': [raw, { ...asked, tokenProgram: X.TOKEN }],
          };
        const hidden = new VersionedTransaction(
          new TransactionMessage({
            payerKey: pub(who),
            recentBlockhash: hash,
            instructions: base(),
          }).compileToV0Message([
            new web3.AddressLookupTableAccount({
              key: pub(thief),
              state: {
                deactivationSlot: 2n ** 64n - 1n,
                lastExtendedSlot: 0,
                lastExtendedSlotStartIndex: 0,
                addresses: [pub(X.GLOBAL), pub(mint), pub(X.CONFIG)],
              },
            }),
          ]),
        );
        more['hidden addresses'] = [hidden.serialize(), asked];
        const two = new Transaction({ feePayer: pub(who), blockhash: hash, lastValidBlockHeight: 1 }).add(...base());
        two.instructions.at(-1).keys.push({ pubkey: pub(thief), isSigner: true, isWritable: true });
        more['a second signer'] = [
          Uint8Array.from(two.serialize({ requireAllSignatures: false, verifySignatures: false })),
          asked,
        ];
        for (const [n, [r, w]] of Object.entries(more))
          if (!(await refused(() => check(r, w)))) out.push(`${name}: ${n}`);
          else guard.n++;
      }
  ok(`honest trades pass, ${guard.n} changed ones are stopped`, !out.length, out.slice(0, 12).join(' | '));
  ok(
    'derived addresses are the same as in Solana’s own library',
    (
      await Promise.all(
        [other, mint].map(async (m) => (await (await import('../site/js/trade-check.js')).poolOf(m)) === X.poolOf(m)),
      )
    ).every(Boolean),
  );
  ok(
    'amounts are read right',
    units('0.25') === 250_000_000n &&
      units('1,5') === 1_500_000_000n &&
      units('.5') === 500_000_000n &&
      ['', '.', '-1', '1e9', 'abc', '1.2.3', '0x10', ' '].every((t) => units(t) === null) &&
      units('0.0000000019') === 1n,
  );
}

async function send() {
  console.log('SENDING, against a stand-in for Solana');
  let mode = 'land',
    took = [],
    height = 100;
  const curve = Buffer.concat([
      X_disc('BondingCurve'),
      num64(4n * 10n ** 14n),
      num64(80n * 10n ** 9n),
      num64(10n ** 14n),
      num64(50n * 10n ** 9n),
      num64(10n ** 15n),
      Buffer.from([0]),
      pub(thief).toBuffer(),
      Buffer.alloc(125),
    ]),
    mintData = Buffer.alloc(82);
  mintData[44] = 6;
  const acct = (owner, data, lamports = 1n) => ({ owner, data, lamports }),
    tokenAcct = (n) => {
      const d = Buffer.alloc(170);
      d.writeBigUInt64LE(BigInt(n), 64);
      return d;
    };
  // pump.fun's own settings are the real ones, read once; from here on nothing in this part needs the internet.
  const fixed = [X.GLOBAL, X.CONFIG, X.CURVE_FEES, X.POOL_FEES],
    rows = (await real.accounts(fixed, 'confirmed')).rows,
    kept = Object.fromEntries(fixed.map((k, i) => [k, rows[i]]));
  const stand = {
    urls: ['a', 'b'],
    accounts: async (keys) => ({
      slot: 5,
      rows: await Promise.all(
        keys.map(async (k) =>
          k === mint
            ? acct(X.T22, mintData)
            : k === X.curveOf(mint)
              ? acct(X.PUMP, curve)
              : k === X.ata(mint, X.curveOf(mint), X.T22)
                ? acct(X.T22, tokenAcct(3n * 10n ** 14n))
                : k === who
                  ? acct(X.SYS, Buffer.alloc(0), 5n * 10n ** 9n)
                  : k === X.ata(mint, who, X.T22)
                    ? acct(X.T22, tokenAcct(10n ** 12n))
                    : (kept[k] ?? null),
        ),
      ),
    }),
    ask: async (m, p) =>
      ({
        getLatestBlockhash: () => ({ value: { blockhash: hash, lastValidBlockHeight: 150 } }),
        getRecentPrioritizationFees: () => [{ prioritizationFee: 9e12 }],
        getMinimumBalanceForRentExemption: () => 760_000,
        getBlockHeight: () => height,
        simulateTransaction: () => ({
          value:
            mode === 'badsim' && p[1].sigVerify
              ? { err: { InstructionError: [3, { Custom: 6042 }] } }
              : { err: null, unitsConsumed: 80_000, accounts: [{ lamports: 4e9, data: ['', 'base64'] }, null] },
        }),
        getSignatureStatuses: () => ({
          value: [
            mode === 'land'
              ? { confirmationStatus: 'confirmed', err: null }
              : mode === 'fail'
                ? { confirmationStatus: 'confirmed', err: { InstructionError: [3, { Custom: 6042 }] } }
                : null,
          ],
        }),
        getTransaction: () => ({
          meta: {
            preTokenBalances: [],
            postTokenBalances: [{ mint, owner: who, uiTokenAmount: { amount: '777' } }],
            preBalances: [100],
            postBalances: [40],
          },
        }),
      })[m](),
    one: async (u, m, p) => {
      if (m !== 'sendTransaction') return stand.ask(m, p);
      took.push([u, m, p[0]]);
      return 'sig';
    },
  };
  const S = await make(stand, { tradePace: 20 }),
    amount = 100_000_000n,
    low = 1_000_000n,
    get = () => S.build({ mint, side: 'buy', address: who, amount: '' + amount, least: '' + low });
  const sign = (tx, key = me) => {
      const t = Transaction.from(Buffer.from(tx, 'base64'));
      t.sign(key);
      return t.serialize().toString('base64');
    },
    end = async (sig) => {
      for (let i = 0; i < 200; i++) {
        const s = await route(S, '/sent/:sig')(0, 0, { params: { sig } });
        if (s.state !== 'waiting' && (s.state !== 'landed' || s.got || i > 150)) return s;
        await sleep(10);
      }
      return { state: 'stuck' };
    };
  let b = await get();
  ok(
    'the network fee has a hard limit',
    (await check(bytes(b.tx), { address: who, mint, tokenProgram: X.T22, side: 'buy', amount, least: low })).tip <=
      3_000_000n,
    b.network + ' lamports although "others" pay a fortune',
  );
  ok('not signed: refused', /did not sign/.test(await refused(() => S.send({ id: b.id, tx: b.tx }))));
  ok('unknown trade: refused', /too old/.test(await refused(() => S.send({ id: 'x', tx: b.tx }))));
  ok(
    'rubbish: refused',
    /not a trade/.test(await refused(() => S.send({ id: b.id, tx: 'AAAA' }))) &&
      /not a trade/.test(await refused(() => S.send({ id: b.id, tx: 'A'.repeat(9000) }))),
  );
  const t = Transaction.from(Buffer.from(b.tx, 'base64'));
  t.instructions.at(-1).data = Buffer.concat([
    t.instructions.at(-1).data.subarray(0, 8),
    num64(amount * 2n),
    num64(1n),
  ]);
  t.sign(me);
  ok(
    'changed after building: refused',
    /not the trade we built/.test(await refused(() => S.send({ id: b.id, tx: t.serialize().toString('base64') }))),
  );
  const plain = new Transaction({ feePayer: me.publicKey, blockhash: hash, lastValidBlockHeight: 1 }).add(
    SystemProgram.transfer({ fromPubkey: me.publicKey, toPubkey: pub(thief), lamports: 1 }),
  );
  plain.sign(me);
  ok(
    'we do not pass on other people’s transactions',
    /not the trade we built/.test(await refused(() => S.send({ id: b.id, tx: plain.serialize().toString('base64') }))),
  );
  ok('nothing left the house so far', took.length === 0);
  let r = await S.send({ id: b.id, tx: sign(b.tx) }),
    e = await end(r.sig);
  ok(
    'landed is told as landed, with what really came in',
    e.state === 'landed' && e.got?.tokens === '777' && e.got?.sol === '-60',
    JSON.stringify(e),
  );
  ok(
    'passed on to every server',
    new Set(took.map((x) => x[0])).size === 2 && took.every((x) => x[1] === 'sendTransaction'),
  );
  ok('the same trade cannot be sent twice', /too old/.test(await refused(() => S.send({ id: b.id, tx: sign(b.tx) }))));
  mode = 'fail';
  b = await get();
  r = await S.send({ id: b.id, tx: sign(b.tx) });
  S.sent.get(r.sig).programs[3] = X.PUMP;
  e = await end(r.sig);
  ok(
    'a failed trade is told with its reason',
    e.state === 'failed' && /price moved more/.test(e.why) && /network fee was paid/.test(e.why),
    e.why,
  );
  mode = 'badsim';
  b = await get();
  took = [];
  ok(
    'a trade that would fail now is not sent at all',
    !!(await refused(() => S.send({ id: b.id, tx: sign(b.tx) }))) && !took.length,
  );
  mode = 'never';
  height = 999;
  b = await S.build({ mint, side: 'buy', address: who, amount: '' + (amount + 5n), least: '' + low });
  r = await S.send({ id: b.id, tx: sign(b.tx) });
  e = await end(r.sig);
  ok('a trade Solana never took is told as run out', e.state === 'expired' && /Nothing was traded/.test(e.why), e.why);
  ok(
    'too little SOL is said before the wallet opens',
    /not enough SOL/.test(
      await refused(() => S.build({ mint, side: 'buy', address: who, amount: '4999999999', least: '1' })),
    ),
  );
  ok(
    'more coins than held is refused',
    /do not have that many/.test(
      await refused(() => S.build({ mint, side: 'sell', address: who, amount: '' + 10n ** 13n, least: '1' })),
    ),
  );
  ok(
    'a promise the market cannot keep is refused',
    /price moved more/.test(
      await refused(() => S.build({ mint, side: 'buy', address: who, amount: '1000000', least: '' + 10n ** 15n })),
    ),
  );
  curve[48] = 1;
  const S2 = await make(stand);
  ok(
    'between curve and pool: a plain word',
    (await S2.markets.get(mint)).stage === 'moving' &&
      /just bonded/.test(
        await refused(() => S2.build({ mint, side: 'buy', address: who, amount: '1000000', least: '1' })),
      ),
  );
  curve[48] = 0;
  S.stop();
  S2.stop();
}

async function web() {
  console.log('THE WEB SIDE');
  const h = createHttp({ log: quiet }),
    settings = { rpc: RPC, trade: { on: true } },
    W = await create({ settings, http: h, log: quiet });
  W.routes.forEach((r) => h.add(r));
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${h.server.address().port}/api/trade`;
  const post = async (p, body, headers = {}) => {
      const r = await fetch(at + p, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      return { s: r.status, o: await r.json().catch(() => null) };
    },
    get = async (p) => {
      const r = await fetch(at + p);
      return { s: r.status, o: await r.json().catch(() => null) };
    };
  const junk = [
    {},
    { side: 'buy' },
    { side: 'steal', address: who, amount: '1', least: '1' },
    { side: 'buy', address: 'x'.repeat(44), amount: '1', least: '1' },
    { side: 'buy', address: '1'.repeat(44), amount: '1', least: '1' },
    { side: 'buy', address: who, amount: '-5', least: '1' },
    { side: 'buy', address: who, amount: '1e9', least: '1' },
    { side: 'buy', address: who, amount: '9'.repeat(40), least: '1' },
    { side: 'buy', address: who, amount: '1000', least: '0' },
    { side: 'buy', address: who, amount: { a: 1 }, least: [] },
    { side: 'buy', address: [who], amount: '1000', least: '1' },
    { side: '__proto__', address: who, amount: '5', least: '1' },
  ];
  const res = await Promise.all(junk.map((j) => post(`/${mint}/build`, j)));
  ok(
    'wrong input gets a plain no, never a crash',
    res.every((r) => r.s === 400 && r.o?.error),
    res.map((r) => r.s).join(),
  );
  ok(
    'a wrong coin address is refused',
    (await get('/abc/market')).s === 400 && (await get('/' + '0'.repeat(44) + '/market')).s === 400,
  );
  ok(
    'unreadable text is refused',
    (await post(`/${mint}/build`, '{"a":')).s === 400 && (await post('/send', '[1]')).s === 400,
  );
  ok(
    'other websites cannot use it',
    (await post(`/${mint}/wallet`, { address: who }, { origin: 'https://evil.example' })).s === 403,
  );
  ok('an unknown trade is not found', (await get('/sent/abc')).s === 404);
  const many = await Promise.all(Array.from({ length: 40 }, () => post('/send', { id: 'x', tx: '' })));
  ok(
    'too many tries are slowed down',
    many.some((r) => r.s === 429),
  );
  settings.trade.on = false;
  ok(
    'switched off: no market, no trades',
    (await get(`/${mint}/market`)).o?.on === false && (await post(`/${mint}/build`, junk[1])).s === 403,
  );
  W.stop();
  h.server.close();
  h.server.closeAllConnections();
}
const times = Math.max(1, +process.argv[3] || 1),
  t0 = Date.now(),
  parts = { chain, guard, send, web },
  run = want ? Array(times).fill(parts[want]) : Object.values(parts);
await Promise.all(run.map((f) => f().catch((e) => ok(f.name + ' broke', false, e.stack))));
T.stop();
if (exactly) console.log(`\n${exactly} of the real trades came out to the last digit`);
console.log(`\n${good} passed, ${bad} failed, ${skipped} skipped, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(bad ? 1 : 0);
