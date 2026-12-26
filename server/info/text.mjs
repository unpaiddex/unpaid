// Cleans everything strangers type: letters that hide or turn text around, too much text, dangerous links.
const BAD =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\u2028\u2029\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u2800\u3164\uFFA0\uFE00-\uFE0E]/gu;
const PILE = /(\p{M}{3})\p{M}+/gu; // towers of accents
const cut = (s, max) => [...s].slice(0, max).join('').trim();
export const cleanLine = (s, max = 80) =>
  typeof s !== 'string'
    ? ''
    : cut(
        s
          .slice(0, max * 8)
          .normalize('NFC')
          .replace(/[\s\u00A0]+/gu, ' ')
          .replace(BAD, '')
          .replace(PILE, '$1')
          .replace(/ {2,}/g, ' ')
          .trim(),
        max,
      );
export const cleanText = (s, max = 400) =>
  typeof s !== 'string'
    ? ''
    : cut(
        s
          .slice(0, max * 8)
          .replace(/\r\n?/g, '\n')
          .split('\n')
          .map((l) => cleanLine(l, max))
          .join('\n')
          .replace(/\n{3,}/g, '\n\n')
          .split('\n')
          .slice(0, 14)
          .join('\n'),
        max,
      );

const X = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']);
const TG = new Set(['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me', 'telegram.dog']);
const NOTAPROFILE =
  /^\/(search|home|explore|login|logout|signup|intent|share|i|settings|messages|notifications|compose|hashtag|oauth|account|jobs|tos|privacy|download)\/?$/i;
const WORD = { x: 'X', tg: 'Telegram', web: 'website' };
export const hostOf = (raw) => {
  try {
    const h = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw).hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '');
    return /^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(h) ? h : null;
  } catch {
    return null;
  }
};

// Gives a clean address, null when empty, or throws a plain sentence.
// strict = typed by a creator here; otherwise it comes from the launch and is only sorted out when bad.
export function cleanLink(slot, raw, strict = true) {
  const no = (t) => {
    throw new Error(t);
  };
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string') no(`The ${WORD[slot]} link could not be read.`);
  let s = raw.trim();
  if (!s) return null;
  if (s.length > 300 || /[\s\\<>"'`{}|^]/u.test(s) || s.replace(BAD, '') !== s)
    no(`The ${WORD[slot]} link has letters in it that do not belong there.`);
  if (slot !== 'web' && /^@?[A-Za-z0-9_]{1,32}$/.test(s))
    s = (slot === 'x' ? 'https://x.com/' : 'https://t.me/') + s.replace(/^@/, '');
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) || s.startsWith('/'))
      no(`The ${WORD[slot]} link has to start with https://`);
    s = 'https://' + s;
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    no(`The ${WORD[slot]} link is not an address.`);
  }
  if (u.username || u.password) no('A link cannot have a user name in it.');
  if (u.port) no('A link cannot have a port number in it.');
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ||
    /^[\d.]+$/.test(h) ||
    /\.(localhost|local|internal|lan|home|arpa|test|invalid|example|onion)$/.test(h)
  )
    no(`The ${WORD[slot]} link does not go to a public website.`);
  u.hostname = h;
  if (slot === 'x') {
    if (!X.has(h)) no('The X link has to go to x.com');
    if (
      strict &&
      (NOTAPROFILE.test(u.pathname) ||
        !/^\/(\w{1,15}(\/status\/\d{1,25})?|i\/(communities|status)\/\d{1,25})\/?$/.test(u.pathname))
    )
      no('The X link has to be a profile, a post or a community.');
    u = new URL('https://x.com' + u.pathname + (strict ? '' : u.search));
  }
  if (slot === 'tg') {
    if (!TG.has(h)) no('The Telegram link has to go to t.me');
    if (!/^\/(\+[\w-]{4,40}|joinchat\/[\w-]{4,40}|[A-Za-z]\w{2,40}(\/\d+)?)\/?$/.test(u.pathname))
      no('The Telegram link has to be a group or a channel.');
    u = new URL('https://t.me' + u.pathname);
  }
  if (u.href.length > 220) no(`The ${WORD[slot]} link is too long.`);
  return u.href;
}

// The whole content a creator can set, always in the same order, so that its fingerprint is always the same.
export function cleanContent(c) {
  if (!c || typeof c !== 'object') throw new Error('Nothing to save.');
  const l = c.links && typeof c.links === 'object' ? c.links : {},
    pic = (v) => {
      if (v == null || v === '') return null;
      if (typeof v !== 'string' || !/^[0-9a-f]{40}$/.test(v)) throw new Error('A picture is missing. Choose it again.');
      return v;
    };
  return {
    desc: cleanText(c.desc ?? '', 400),
    links: { x: cleanLink('x', l.x), tg: cleanLink('tg', l.tg), web: cleanLink('web', l.web) },
    logo: pic(c.logo),
    banner: pic(c.banner),
  };
}
