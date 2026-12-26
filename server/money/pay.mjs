// Pure checks, no network in here: is this transaction the payment for this order? Is this text fit to be shown?
import bs58 from 'bs58';
export const SYS = '11111111111111111111111111111111';

/** Looks at one finalized transaction (encoding "json", any version up to 1). Only plain SOL transfers at the top level count, and only
 *  when the order's own reference address stands inside that same transfer. What other programs move inside does not count. */
export function judge(tx, order, me) {
  const no = (why, more = {}) => ({ ok: false, why, got: 0, from: null, ...more });
  const m = tx?.transaction?.message,
    meta = tx?.meta;
  if (!m || !meta || !Number.isFinite(tx.blockTime)) return no('missing');
  const at = { slot: tx.slot, time: tx.blockTime };
  if (meta.err !== null) return no('failed', at);
  const keys = [
    ...m.accountKeys,
    ...(meta.loadedAddresses?.writable || []),
    ...(meta.loadedAddresses?.readonly || []),
  ].map((k) => (typeof k === 'string' ? k : k.pubkey));
  let got = 0,
    from = null,
    more = false;
  for (const i of m.instructions || []) {
    if (keys[i.programIdIndex] !== SYS || typeof i.data !== 'string' || !Array.isArray(i.accounts)) continue;
    let d;
    try {
      d = Buffer.from(bs58.decode(i.data));
    } catch {
      continue;
    }
    if (d.length !== 12 || d.readUInt32LE(0) !== 2) continue; // 2 = plain transfer
    const [a, b, ...rest] = i.accounts.map((n) => keys[n]);
    if (b !== me || a === me || !rest.includes(order.ref)) continue;
    got += Number(d.readBigUInt64LE(4));
    more ||= from !== null && from !== a;
    from ??= a;
  }
  if (more) from = null; // two people paid together: nobody can say whose it is
  const i = keys.indexOf(me),
    grew = (meta.postBalances?.[i] ?? 0) - (meta.preBalances?.[i] ?? 0);
  // Money came, but through another program or not with our code: never a payment, yet the owner has to see it. The sender stays unknown.
  if (!got)
    return keys.includes(order.ref) && grew > 0
      ? { ok: false, why: 'inside', got: grew, from: null, ...at }
      : no('nothing', at);
  if (grew < got) return no('nothing', at); // the money has to be there afterwards
  const r = { got, from, ...at };
  if (got < order.lamports) return { ok: false, why: 'little', ...r };
  if (tx.blockTime < order.made / 1000 - 120) return { ok: false, why: 'early', ...r };
  if (tx.blockTime > order.until / 1000) return { ok: false, why: 'late', ...r };
  return { ok: true, why: 'paid', ...r };
}

/** Two sources, one truth. Says "wait" as long as one of them is silent or they tell different stories. */
export function agree(answers, order, me) {
  const [a, b] = answers.map((t) => (t === undefined ? null : judge(t, order, me)));
  if (!a || !b || a.why === 'missing' || b.why === 'missing') return { wait: true, why: 'silent' };
  const same = ['ok', 'why', 'got', 'from', 'slot', 'time'].every((k) => a[k] === b[k]);
  return same ? a : { wait: true, why: 'differ' };
}

// Words that would make an ad sound like our own voice, or like a trap.
const BAD = [
  'safe',
  'safest',
  'safety',
  'verified',
  'verify',
  'trusted',
  'official',
  'guaranteed',
  'guarantee',
  'audited',
  'approved',
  'endorsed',
  'unpaid',
  'admin',
  'support',
  'airdrop',
  'claim',
  'giveaway',
  'refund',
  'seed',
  'phrase',
  'password',
  'presale',
  'whatsapp',
  'telegram',
  'discord',
  'riskfree',
  'norisk',
  'doubleyour',
  'freesol',
  'sendsol',
];
const plainLetters = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(
      /[0134578$@!|]/g,
      (c) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', $: 's', '@': 'a', '!': 'i', '|': 'l' })[c],
    );
/** The buyer's short line. Gives back the cleaned text or the reason why not, in plain words. */
export function cleanText(raw) {
  if (typeof raw !== 'string') return { error: 'Write a short line first.' };
  if (raw.length > 400) return { error: 'At most 60 characters.' };
  const s = raw.normalize('NFKC').replace(/\s+/g, ' ').trim(),
    n = [...s].length;
  if (n < 3) return { error: 'Write a short line first.' };
  if (n > 60) return { error: 'At most 60 characters.' };
  if (
    !/^[\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Nd} .,!?'"&%$+:()#-]+$/u.test(
      s,
    )
  )
    return { error: 'Only letters, numbers and simple signs, please.' };
  if (
    /[\p{L}\p{N}]\.\p{L}{2,}/u.test(s) ||
    /(\.|\bdot)\s?(com|fun|io|xyz|net|org|gg|app|lol|site|me)\b/i.test(s) ||
    /https?|www/i.test(s)
  )
    return { error: "No links. The ad leads to the coin's page here." };
  if (/[1-9A-HJ-NP-Za-km-z]{30,}|0x[0-9a-f]{20,}/i.test(s)) return { error: 'No addresses in the text.' };
  const p = plainLetters(s),
    words = p.split(/[^\p{L}]+/u),
    glued = p.replace(/[^\p{L}]/gu, '');
  const hit = BAD.find((w) => words.includes(w) || (w.length > 6 && glued.includes(w)) || spaced(p, w));
  if (hit) return { error: `The word "${hit}" is not allowed in an ad.` };
  return { text: s };
}
// "s a f e" and "s.a.f.e"
const spaced = (p, w) => new RegExp('(^|[^\\p{L}])' + [...w].join('[^\\p{L}]+') + '($|[^\\p{L}])', 'u').test(p);
/** Visitors with a whole block of new-style addresses count as one. */
export const sameVisitor = (ip) =>
  ip.includes(':') && !ip.startsWith('::ffff:') ? ip.split(':').slice(0, 4).join(':') : ip;
