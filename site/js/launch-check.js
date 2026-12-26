// The guard in front of the wallet for a launch. Our server builds it; this file reads it byte by byte in the page
// and refuses when it is anything else than the coin on the screen. It works without trusting the server.
import { ataOf, b58, curveOf, decode, MAX_TIP, PUMP } from './trade-check.js';

const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  BUDGET = 'ComputeBudget111111111111111111111111111111',
  SYS = '11111111111111111111111111111111',
  T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  WSOL = 'So11111111111111111111111111111111111111112';
/** Some wallets add a guard of their own (Lighthouse). It can only stop a transaction, never move anything. */
export const GUARD = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
const CREATE = 'd6904cec5f8b31b4',
  BUY = 'e1f7501ed5b38488';
const no = (why) => {
  throw Object.assign(new Error(`We stopped this launch before anything was signed: ${why}. Nothing happened.`), {
    plain: true,
    stopped: true,
  });
};
const u64 = (d, o) => {
    let n = 0n;
    for (let i = 7; i >= 0; i--) n = (n << 8n) | BigInt(d[o + i]);
    return n;
  },
  hex = (d) => [...d.slice(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');

/**
 * want = { address, mint, name, symbol, domain, uri, buy: bigint, least: bigint }, json = the text file the server says it will keep.
 * wallet = true when it comes back from the wallet, which may have added its own guard.
 */
export async function checkLaunch(raw, want, { json, wallet = false } = {}) {
  let t;
  try {
    t = decode(raw);
  } catch {
    no('we could not read it');
  }
  if (t.signers !== 2 || t.keys[0] !== want.address || t.keys[1] !== want.mint)
    no('it is not made for your wallet and your coin');
  if (t.tables) no('it hides some of its addresses');
  if (json !== undefined) {
    let o;
    try {
      o = JSON.parse(json);
    } catch {
      no('the coin’s text could not be read');
    }
    if (
      o.name !== want.name ||
      o.symbol !== want.symbol ||
      o.description !== want.desc ||
      (o.twitter ?? null) !== want.x ||
      (o.telegram ?? null) !== want.tg
    )
      no('the coin’s text is not what you typed');
    if (o.website !== `https://${want.domain}/c/${want.mint}`) no('the website link is not the coin’s page');
  }
  if (!/^https:\/\/[a-z0-9.-]+\/(m\/[0-9a-f]{20}|[\w-]{43})$/.test(want.uri))
    no('the link to the coin’s text looks wrong');
  let made = 0,
    bought = 0,
    units = 1_400_000n,
    price = 0n;
  for (const s of t.steps) {
    const d = s.data,
      a = s.accounts;
    if (s.program === BUDGET) {
      if (d[0] === 2 && d.length === 5) units = BigInt(d[1] | (d[2] << 8) | (d[3] << 16)) + (BigInt(d[4]) << 24n);
      else if (d[0] === 3 && d.length === 9) price = u64(d, 1);
      else no('it has a network setting we do not know');
    } else if (s.program === PUMP && hex(d) === CREATE) {
      if (++made > 1) no('it makes more than one coin');
      let o = 8;
      const dec = new TextDecoder('utf-8', { fatal: true });
      const text = () => {
        if (o + 4 > d.length) no('it is cut off');
        const n = d[o] | (d[o + 1] << 8) | (d[o + 2] << 16);
        if (d[o + 3] || o + 4 + n > d.length) no('it is cut off');
        const v = dec.decode(d.slice(o + 4, o + 4 + n));
        o += 4 + n;
        return v;
      };
      if (text() !== want.name) no('the name is not the one you typed');
      if (text() !== want.symbol) no('the ticker is not the one you typed');
      if (text() !== want.uri) no('the picture and text are not the ones you chose');
      if (d.length !== o + 33 || b58(d.slice(o, o + 32)) !== want.address) no('somebody else would be its creator');
      if (d[o + 32] !== 0) no('it is a different kind of coin');
      if (
        a.length !== 16 ||
        a[0] !== want.mint ||
        a[5] !== want.address ||
        a[2] !== (await curveOf(want.mint)) ||
        a[7] !== T22
      )
        no('it is for another coin');
    } else if (s.program === ATA) {
      if (
        !want.buy ||
        d.length !== 1 ||
        d[0] !== 1 ||
        a.length !== 6 ||
        a[0] !== want.address ||
        a[1] !== (await ataOf(want.address, want.mint, T22)) ||
        a[2] !== want.address ||
        a[3] !== want.mint ||
        a[4] !== SYS ||
        a[5] !== T22
      )
        no('it opens an account that is not yours');
    } else if (s.program === PUMP && hex(d) === BUY) {
      if (!want.buy) no('it buys something, and you asked for no purchase');
      if (++bought > 1 || !made) no('it holds more than one purchase');
      if (d.length !== 24 || u64(d, 8) !== want.buy) no('the amount is not the one you typed');
      if (u64(d, 16) < want.least) no('you could get fewer coins than the page showed');
      if (
        a[1] !== want.mint ||
        a[2] !== WSOL ||
        a[5] !== (await curveOf(want.mint)) ||
        a[8] !== want.address ||
        a[9] !== (await ataOf(want.address, want.mint, T22))
      )
        no('the coins would go to somebody else');
    } else if (!(wallet && s.program === GUARD)) no('it calls a program that has nothing to do with this launch');
  }
  if (made !== 1) no('there is no new coin in it');
  if (want.buy && bought !== 1) no('your own purchase is missing');
  if ((units * price + 999_999n) / 1_000_000n > MAX_TIP) no('the network fee is far too high');
  return t;
}
