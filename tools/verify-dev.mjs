// What did the dev wallet do with $unpaid? Reads every transaction of its coin account straight from Solana. Does not ask our server.
// node tools/verify-dev.mjs [coin] [wallet] [--list]      --list also prints every burn and every lock with its transaction
import * as w from '@solana/web3.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--')),
  list = process.argv.includes('--list');
const COIN = args[0] || 'JBfA7XS64uQ2dxY2MqMCCFSgsyoAnwBtPkFnSZ8Bpump',
  WALLET = args[1] || '2YssyotmVoXAKtf5EvirUBnUZz1h3QeMEoH3Pb7TbGB1';
const SERVERS = process.env.RPC
  ? [process.env.RPC]
  : ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const STREAMFLOW = 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const post = async (url, body) => {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20e3),
  });
  if (!r.ok) throw new Error(r.status);
  return r.json();
};
const ask = async (method, params) => {
  for (let i = 0; i < 10; i++) {
    try {
      const r = await post(SERVERS[i % SERVERS.length], { jsonrpc: '2.0', id: 1, method, params });
      if (r.result != null) return r.result;
    } catch {
      /* ask again */
    }
    await sleep(500 + 300 * i);
  }
  throw new Error('Solana does not answer: ' + method);
};
// What never comes is counted and said.
const HOW = { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' };
const transaction = (sig) => ask('getTransaction', [sig, HOW]).catch(() => null);

const mint = await ask('getAccountInfo', [COIN, { encoding: 'base64' }]);
if (!mint.value) throw new Error('There is no such coin.');
const key = (k) => new w.PublicKey(k).toBuffer();
const account = w.PublicKey.findProgramAddressSync(
  [key(WALLET), key(mint.value.owner), key(COIN)],
  new w.PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
)[0].toBase58();

const all = [];
for (let before; ;) {
  const page = await ask('getSignaturesForAddress', [account, { limit: 1000, ...(before && { before }) }]);
  all.push(...page);
  if (page.length < 1000) break;
  before = page.at(-1).signature;
}
const sigs = all.filter((s) => !s.err).map((s) => s.signature);
console.log(
  `Coin    ${COIN}\nWallet  ${WALLET}\n${all.length} transactions touch the wallet's coin account, ${sigs.length} went through. Reading them...`,
);

let bought = 0,
  spent = 0,
  unread = 0,
  done = 0;
const burns = [],
  locks = [],
  elsewhere = [];
const steps = (t) => [
  ...t.transaction.message.instructions,
  ...(t.meta.innerInstructions || []).flatMap((i) => i.instructions),
];
const look = async (sig, t) => {
  const has = (l) =>
    Number((l || []).find((b) => b.owner === WALLET && b.mint === COIN)?.uiTokenAmount.uiAmountString || 0);
  const burned = steps(t)
    .filter(
      (i) => /^burn/.test(i.parsed?.type || '') && i.parsed.info.mint === COIN && i.parsed.info.account === account,
    )
    .reduce((n, i) => n + Number(i.parsed.info.tokenAmount?.amount ?? i.parsed.info.amount) / 1e6, 0);
  if (burned) burns.push({ coins: burned, at: t.blockTime, sig });
  const moved = has(t.meta.postTokenBalances) - has(t.meta.preTokenBalances) + burned;
  if (moved > 0.001) {
    bought += moved;
    const me = t.transaction.message.accountKeys.findIndex((k) => k.pubkey === WALLET);
    if (me >= 0) spent += (t.meta.preBalances[me] - t.meta.postBalances[me]) / 1e9;
  }
  if (moved < -0.001) {
    const step = steps(t).find((i) => i.programId === STREAMFLOW && i.accounts?.length > 6);
    const lock = step && (await ask('getAccountInfo', [step.accounts[3], { encoding: 'base64' }])).value;
    if (!lock) return elsewhere.push({ coins: -moved, at: t.blockTime, sig });
    // the lock's own account: how much, when it opens, and whether somebody may cancel it or hand it to somebody else
    const d = Buffer.from(lock.data[0], 'base64'),
      n = (at) => Number(d.readBigUInt64LE(at));
    locks.push({
      coins: n(417) / 1e6,
      opens: n(441),
      atOnce: n(449) >= n(417),
      cancel: !!(d[457] || d[458]),
      move: !!(d[460] || d[461]),
      taken: n(17) / 1e6,
      sig,
    });
  }
};
const open = [...sigs];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let sig; (sig = open.shift());) {
      const t = await transaction(sig);
      if (t) await look(sig, t);
      else unread++;
      if (process.stdout.isTTY) process.stdout.write(`\r  ${++done} of ${sigs.length}`);
    }
  }),
);
if (process.stdout.isTTY) process.stdout.write('\r' + ' '.repeat(30) + '\r');

const supply = +(await ask('getTokenSupply', [COIN])).value.uiAmountString;
const sum = (l) => l.reduce((n, x) => n + x.coins, 0),
  m = (n) => (n / 1e6).toFixed(2).padStart(8) + 'M',
  day = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const row = (what, n, more = '') => console.log(`  ${what.padEnd(26)}${m(n)}  ${more}`);
console.log(`\nThe dev wallet, on ${day(Date.now() / 1000)}`);
row('got', bought, `${spent.toFixed(2)} SOL left the wallet for it, network costs included`);
row(
  'burned',
  sum(burns),
  burns.length ? `${burns.length} burns, the last on ${day(Math.max(...burns.map((b) => b.at)))}` : '',
);
row(
  'locked',
  sum(locks),
  locks.length
    ? `${locks.length} locks, they open from ${day(Math.min(...locks.map((l) => l.opens)))} to ${day(Math.max(...locks.map((l) => l.opens)))}`
    : '',
);
row('sold or sent elsewhere', sum(elsewhere), elsewhere.length ? `${elsewhere.length} times` : '');
row('still in the wallet', bought - sum(burns) - sum(locks) - sum(elsewhere));
if (locks.length)
  console.log(
    `\n  Locks that can be cancelled: ${locks.filter((l) => l.cancel).length}. That can be moved to somebody else: ${locks.filter((l) => l.move).length}. Already taken out: ${(sum(locks.map((l) => ({ coins: l.taken }))) / 1e6).toFixed(2)}M.`,
  );
console.log(
  `  All burns of this coin by anybody: ${((1e9 - supply) / 1e6).toFixed(2)}M of the 1,000M it started with.`,
);
if (unread)
  console.log(
    `\n  ATTENTION: ${unread} transactions could not be read, so these numbers are not complete. Try again, or use your own server: RPC=<address> node tools/verify-dev.mjs`,
  );
for (const e of elsewhere) console.log(`  elsewhere  ${m(e.coins)}  ${day(e.at)}  ${e.sig}`);
if (list)
  for (const [name, l] of [
    ['burned', burns],
    ['locked', locks],
  ])
    for (const x of l) console.log(`  ${name}  ${m(x.coins)}  ${x.at ? day(x.at) : 'opens ' + day(x.opens)}  ${x.sig}`);
console.log('\nThis is one wallet. It says nothing about wallets nobody told us about.');
