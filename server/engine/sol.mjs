// Price of SOL in dollars, read from three big SOL/USDC pools on the chain; the middle one counts.
import { USDC, WSOL } from './pump.mjs';
import bs58 from 'bs58';
const at = (b, i) => bs58.encode(b.subarray(i, i + 32)),
  u128 = (b, i) => Number(b.readBigUInt64LE(i)) + Number(b.readBigUInt64LE(i + 8)) * 2 ** 64;
const fromRoot = (b, i, a, c) => {
  const p = (u128(b, i) / 2 ** 64) ** 2;
  return at(b, a) === WSOL && at(b, c) === USDC ? p * 1000 : at(b, a) === USDC && at(b, c) === WSOL ? 1000 / p : null;
};
const POOLS = [
  ['Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', (b) => fromRoot(b, 65, 101, 181)], // Orca
  ['3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv', (b) => fromRoot(b, 253, 73, 105)], // Raydium
  ['8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj', (b) => fromRoot(b, 253, 73, 105)], // Raydium, second one
];
export const SOL_POOLS = POOLS.map((p) => p[0]);
export function createSol(rpc, log) {
  let usd = null,
    when = 0;
  const each = POOLS.map(() => ({ p: null, t: 0 }));
  let asked = 0;
  const judge = () => {
    const ok = each
      .filter((e) => e.p > 1 && e.p < 1e5 && Date.now() - e.t < 60e3)
      .map((e) => e.p)
      .sort((a, b) => a - b);
    if (!ok.length) return;
    const mid = ok[Math.floor((ok.length - 1) / 2)]; // at least two have to agree, or it has to be near the last known price
    if (ok.filter((p) => Math.abs(p / mid - 1) < 0.02).length >= 2 || (usd && Math.abs(mid / usd - 1) < 0.02)) {
      usd = mid;
      when = Date.now();
    }
  };
  // comes by itself through the stream; only when that is quiet for 15 s we ask
  const put = (key, buf) => {
    const i = POOLS.findIndex((p) => p[0] === key);
    if (i < 0) return;
    try {
      const p = POOLS[i][1](buf);
      if (p) each[i] = { p, t: Date.now() };
    } catch {}
    if (Date.now() - when > 1000) judge();
  };
  const ask = async () => {
    if (Date.now() - when < 15e3 || Date.now() - asked < 8e3) return;
    asked = Date.now();
    try {
      (await rpc.accounts(SOL_POOLS)).forEach((b, i) => b && put(SOL_POOLS[i], b));
      judge();
    } catch (e) {
      if (Date.now() - when > 45e3) log('SOL price late:', e.message);
    }
  };
  const t = setInterval(ask, 5e3);
  return {
    start: ask,
    put,
    get: () => (usd && Date.now() - when < 60e3 ? usd : null),
    last: () => usd,
    set: (v) => {
      if (!usd) usd = v;
    },
    each: () => each.map((e) => e.p),
    stop: () => clearInterval(t),
  };
}
