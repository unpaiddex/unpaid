import { existsSync } from 'node:fs';
// The picture X shows when somebody shares a dex: logo, ticker, the climb, market value and when it was measured.
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCoin, plain as low } from '../address.mjs';
import { CHAINS } from '../chains/list.mjs';
import { CUT, headline, holding, isIn, pack, part, plain as pc, sums } from '../../site/js/xray-pack.js';

const here = dirname(fileURLToPath(import.meta.url));
const LET = JSON.parse(readFileSync(join(here, 'letters.json'), 'utf8'));
const C = { bg: '#070808', text: '#F3F5F4', dim: '#8A9390', line: '#1E2221', on: '#22E584' };
const W = 1200,
  H = 630,
  DAY = 864e5;

// Only letters we have as outlines are drawn. Emoji, other scripts, hidden and direction signs fall away here.
export const clean = (s, max) =>
  [
    ...String(s ?? '')
      .normalize('NFKC')
      .slice(0, 200),
  ]
    .filter((c) => LET.b[c])
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
const width = (s, size, f = 'b', track = 0) =>
  [...s].reduce((w, c) => w + (((LET[f][c]?.[0] ?? 0) + track) * size) / 1000, 0);
const draw = (s, x, y, size, fill, { f = 'b', track = 0, end = false } = {}) => {
  if (end) x -= width(s, size, f, track);
  let at = 0,
    out = '';
  for (const c of s) {
    const g = LET[f][c];
    if (!g) continue;
    if (g[1]) out += `<path transform="translate(${at} 0)" d="${g[1]}"/>`;
    at += g[0] + track;
  }
  return `<g fill="${fill}" transform="translate(${x.toFixed(1)} ${y}) scale(${size / 1000})">${out}</g>`;
};
const fit = (s, room, big, small, f = 'b', track = 0) => {
  let size = big;
  while (size > small && width(s, size, f, track) > room) size -= 2;
  if (width(s, size, f, track) > room) {
    while (s.length > 1 && width(s + '…', size, f, track) > room) s = s.slice(0, -1).trimEnd();
    s += '…';
  }
  return [s, size];
};
export const money = (v) => {
  if (v == null || !isFinite(v)) return null;
  for (const [n, u] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ])
    if (v >= n * 0.9995) {
      const x = v / n;
      return `$${x.toFixed(x < 100 ? (x < 10 ? 2 : 1) : 0)}${u}`;
    }
  return `$${v.toFixed(0)}`;
};
const nice = (p) => Math.min(99, Math.max(0, Math.floor(p)));
const stamp = (t) => {
  const d = new Date(t);
  return `${d.toISOString().slice(11, 16)} UTC, ${d.getUTCDate()} ${d.toLocaleString('en', { month: 'long', timeZone: 'UTC' })} ${d.getUTCFullYear()}`;
};

// The one line of words, the same on the picture and in the link preview.
export const say = (c, now = Date.now()) => {
  const t = clean(c.symbol, 24) || clean(c.name, 24),
    who = t ? '$' + t.replace(/^\$+/, '') : 'This coin';
  if (c.dex)
    return {
      who,
      line: ['bonded.', c.dexAt && now - c.dexAt < DAY ? 'It has its own dex now.' : 'It has its own dex.'],
    };
  if (c.dexPaid) return { who, line: ['is dex paid', 'on Unpaid.'], paid: true };
  return {
    who,
    line: c.progress == null ? ['is climbing', 'to the bond.'] : [`is ${nice(c.progress)}%`, 'to the bond.'],
  };
};

const LOGO = readFileSync(join(here, '../../site/img/brand/logo.svg'), 'utf8').replace(
  /^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g,
  '',
);
export function svg(c, { pic, at = Date.now() } = {}) {
  const s = say(c, at),
    x0 = 72,
    tx = pic ? 336 : x0,
    room = W - tx - 72,
    o = [];
  o.push(`<rect width="${W}" height="${H}" fill="${C.bg}"/>`);
  const [who, big] = fit(s.who, room, 104, 52, 'b', -22);
  o.push(draw(who, tx - 4, 146, big, C.text, { track: -22 }));
  o.push(
    draw(s.line[0], tx - 2, 222, 60, c.dex || s.paid ? C.on : C.text, { track: -14 }),
    draw(s.line[1], tx - 2, 290, 60, c.dex || s.paid ? C.text : C.dim, { track: -14 }),
  );

  const f = (c.dex && c.facts) || {},
    bits = [
      ['burned', f.burned],
      ['locked', f.locked],
    ]
      .filter((x) => x[1]?.pct >= 0.1)
      .map(([w, x]) => `${+x.pct.toFixed(1)}% ${w}`)
      .join(', ');
  if (bits) o.push(draw(bits, tx - 1, 340, 32, C.text, { f: 'm' }));

  // Lower half. Bonded: the last hour of market value. Still climbing: how far it is.
  const top = bits ? 392 : 366,
    bot = 520,
    sp = (c.spark || []).filter((v) => v > 0 && isFinite(v)),
    val = money(c.mcap);
  const vw = val ? width(val, 64, 'b', -18) : 0,
    end = val ? W - 72 - vw - 40 : W - 72;
  if (c.dex) {
    let y = (top + bot) / 2;
    if (sp.length > 3) {
      const lo = Math.log(Math.min(...sp)),
        hi = Math.log(Math.max(...sp)),
        span = Math.max(hi - lo, 0.06),
        mid = (hi + lo) / 2;
      const pt = sp.map((v, i) => [
        (i / (sp.length - 1)) * end,
        (top + bot) / 2 - ((Math.log(v) - mid) / span) * (bot - top),
      ]);
      y = pt.at(-1)[1];
      o.push(
        `<path d="M${pt.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}" fill="none" stroke="${C.on}" stroke-width="7" stroke-linejoin="round"/>`,
      );
    } else o.push(`<path d="M0 ${y}H${end}" stroke="${C.on}" stroke-width="7"/>`);
    o.push(`<circle cx="${end.toFixed(1)}" cy="${y.toFixed(1)}" r="13" fill="${C.on}"/>`);
    if (val) o.push(draw(val, end + 34, Math.min(bot + 8, Math.max(top + 40, y + 23)), 64, C.text, { track: -18 }));
  } else {
    const p = c.progress == null ? 0 : Math.min(99, Math.max(0, c.progress)) / 100,
      y = 440,
      x1 = W - 72,
      x = x0 + (x1 - x0) * p;
    o.push(
      `<path d="M${x0} ${y}H${x1}" stroke="${C.line}" stroke-width="14"/>`,
      p > 0 ? `<path d="M${x0} ${y}H${x.toFixed(1)}" stroke="${C.on}" stroke-width="14"/>` : '',
    );
    o.push(
      `<path d="M${x1} ${y - 46}V${y + 46}" stroke="${C.text}" stroke-width="5"/>`,
      draw('the bond', x1, y + 88, 30, C.text, { f: 'm', end: true }),
    );
    if (val) o.push(draw(val, x0, y + 92, 44, C.text, { track: -14 }));
    if (s.paid)
      o.push(
        draw('Somebody paid $10 here to open it early. That says nothing about the coin.', x0, 366, 27, C.dim, {
          f: 'm',
        }),
      );
  }
  o.push(`<path d="M0 556H${W}" stroke="${C.line}" stroke-width="2"/>`);
  o.push(
    draw(
      `${val ? 'Market value' : 'Seen'} at ${stamp(at)}${c.dex && sp.length > 3 ? '. Line: last hour' : ''}`,
      x0,
      602,
      24,
      C.dim,
      { f: 'm' },
    ),
  );
  o.push(`<svg x="${W - 72 - 153}" y="572" width="153" height="36" viewBox="0 -75 416.4 98">${LOGO}</svg>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${o.join('')}</svg>`;
}

export async function picture(c, img, at) {
  let pic = null;
  if (img)
    try {
      const mask = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="232" height="232"><rect width="232" height="232" rx="10" fill="#fff"/></svg>',
      );
      pic = await sharp(img, { limitInputPixels: 2e7, failOn: 'error' })
        .resize(232, 232, { fit: 'cover' })
        .flatten({ background: '#161A19' })
        .ensureAlpha()
        .composite([{ input: mask, blend: 'dest-in' }])
        .png()
        .toBuffer();
    } catch {
      pic = null;
    }
  const base = sharp(Buffer.from(svg(c, { pic: !!pic, at })));
  return (pic ? base.composite([{ input: pic, left: 72, top: 68 }]) : base)
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
}

// The X-ray as a picture: the coin, half shut and half open, with the first buyers inside. Same places and same sums as on the page.
const COIN = { x: 884, y: 288, r: 226 };
export function xraySvg(c, d, { pic, at = Date.now() } = {}) {
  const t = sums(d),
    [n, words] = headline(d, t),
    who = say(c, at).who,
    o = [],
    K = COIN.r / 100,
    X = (v) => (COIN.x + v * K).toFixed(1),
    Y = (v) => (COIN.y + v * K).toFixed(1),
    room = 548;
  o.push(`<rect width="${W}" height="${H}" fill="${C.bg}"/>`);
  const [name, big] = fit(who, room, 56, 34, 'b', -14);
  o.push(draw(name, 70, 116, big, C.text, { track: -14 }));
  const size = 64,
    lines = [[]];
  for (const w of [n, ...words.split(' ')]) {
    const l = lines.at(-1);
    if (l.length && width([...l, w].join(' '), size, 'b', -16) > room) lines.push([w]);
    else l.push(w);
  }
  lines.forEach((l, i) => {
    const y = 222 + i * 70,
      s = l.join(' ');
    o.push(draw(s, 70, y, size, C.text, { track: -16 }));
    if (!i) o.push(draw(n, 70, y, size, C.on, { track: -16 }));
  });
  const y1 = 222 + lines.length * 70 + 2,
    hold = holding(t).split(', ');
  o.push(
    draw(`${d.read ? 'At the start' : 'At most'} they held ${pc(t.top)}.`, 71, y1, 29, C.dim, { f: 'm' }),
    draw(`They hold ${hold[0]} now${hold[1] ? ', ' + hold[1] : ''}.`, 71, y1 + 40, 29, C.dim, { f: 'm' }),
  );
  o.push(
    `<defs><clipPath id="r"><rect x="${X(CUT)}" y="0" width="700" height="${H}"/></clipPath><clipPath id="l"><rect x="0" y="0" width="${X(CUT)}" height="${H}"/></clipPath></defs>`,
  );
  if (!pic)
    o.push(
      `<g clip-path="url(#l)"><circle cx="${COIN.x}" cy="${COIN.y}" r="${COIN.r}" fill="${C.text}"/><circle cx="${COIN.x}" cy="${COIN.y}" r="${COIN.r - 22}" fill="none" stroke="${C.bg}" stroke-opacity=".14" stroke-width="5"/></g>`,
    );
  o.push(
    `<g clip-path="url(#r)"><circle cx="${COIN.x}" cy="${COIN.y}" r="${COIN.r - 3}" fill="#0D1110" stroke="${C.on}" stroke-width="6"/></g>`,
  );
  pack(d.list).forEach((p, i) => {
    if (!p) return;
    const x = d.list[i],
      r = p.r * K,
      q = part(x),
      full = q > 0.985;
    o.push(
      `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${(r - 1.7).toFixed(1)}" fill="none" stroke="${full ? C.on : isIn(x) ? '#2C7A50' : '#59615E'}" stroke-width="3.4"/>`,
    );
    if (q)
      o.push(
        `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${(r * Math.max(0.12, Math.sqrt(q))).toFixed(1)}" fill="${C.on}"/>`,
      );
  });
  o.push(
    `<rect x="${(COIN.x + CUT * K - 3.5).toFixed(1)}" y="26" width="7" height="506" rx="3.5" fill="${C.on}"/>`,
    `<path d="M0 556H${W}" stroke="${C.line}" stroke-width="2"/>`,
    draw(`X-ray at ${stamp(at)}`, 72, 602, 24, C.dim, { f: 'm' }),
    `<svg x="${W - 72 - 153}" y="572" width="153" height="36" viewBox="0 -75 416.4 98">${LOGO}</svg>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${o.join('')}</svg>`;
}
export async function xrayPicture(c, d, img, at) {
  let pic = null;
  const side = COIN.r * 2,
    cut = Math.round(COIN.r + (CUT * COIN.r) / 100 - 3);
  if (img)
    try {
      const mask = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><defs><clipPath id="l"><rect width="${cut}" height="${side}"/></clipPath></defs><circle cx="${COIN.r}" cy="${COIN.r}" r="${COIN.r}" fill="#fff" clip-path="url(#l)"/></svg>`,
      );
      pic = await sharp(img, { limitInputPixels: 2e7, failOn: 'error' })
        .resize(side, side, { fit: 'cover' })
        .flatten({ background: '#161A19' })
        .ensureAlpha()
        .composite([{ input: mask, blend: 'dest-in' }])
        .png()
        .toBuffer();
    } catch {
      pic = null;
    }
  const base = sharp(Buffer.from(xraySvg(c, d, { pic: !!pic, at })));
  return (pic ? base.composite([{ input: pic, left: COIN.x - COIN.r, top: COIN.y - COIN.r }]) : base)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export async function create(ctx) {
  const { engine, http, dataDir, siteDir, mods, settings } = ctx,
    kept = new Map(),
    busy = new Map(),
    site = 'https://' + settings.domain;
  let running = 0;
  const queue = [];
  const turn = async (f) => {
    // two at a time, twenty may wait, the rest gets the plain brand picture
    if (running >= 2) {
      if (queue.length >= 20) throw new Error('full');
      await new Promise((r) => queue.push(r));
    }
    running++;
    try {
      return await f();
    } finally {
      running--;
      queue.shift()?.();
    }
  };
  const logo = async (p) => {
    if (typeof p !== 'string' || !/^\/img\/c\/[\w.-]+$/.test(p)) return null;
    try {
      if (engine.remote && !existsSync(join(dataDir, 'img', basename(p)))) {
        const r = await fetch(new URL(p, engine.remote), { signal: AbortSignal.timeout(4000) });
        return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      }
      return await readFile(join(dataDir, 'img', basename(p)));
    } catch {
      return null;
    }
  };
  const make = async (mint, ray) => {
    const c = await engine.coin(mint);
    if (!c) return null;
    for (const m of Object.values(mods)) m.decorate?.(c);
    if (c.hidden) return null;
    if (ray) {
      const d = await ctx.xray?.(mint);
      if (d?.state === 'ok' && d.list.length) return xrayPicture(c, d, await logo(c.img), d.at || Date.now());
    } // not read yet: the normal picture of the coin
    c.facts =
      mods.locks && c.dex
        ? await Promise.race([mods.locks.get(mint).catch(() => null), new Promise((r) => setTimeout(r, 1200, null))])
        : null;
    const now = await engine.status().then(
      (s) => s?.now,
      () => 0,
    );
    return picture(c, await logo(c.img), now || Date.now());
  };
  const plain = (req, res) => http.file(req, res, siteDir, 'img/brand/og.png');
  const handler =
    (ray) =>
    async (req, res, { params }) => {
      const mint = low(params.mint),
        key = (ray ? 'x' : '') + mint;
      if (!isCoin(mint)) throw http.fail(404, 'Not here.');
      let k = kept.get(key);
      if (!k || k.until < Date.now()) {
        let job = busy.get(key);
        if (!job) {
          job = turn(() => make(mint, ray))
            .catch((e) => {
              if (e.message !== 'full') ctx.log('card', e.message);
              return null;
            })
            .finally(() => busy.delete(key));
          busy.set(key, job);
        }
        const png = await job;
        k = { png, until: Date.now() + (png ? (ray ? 25e3 : 60e3) : 10e3) };
        kept.delete(key);
        kept.set(key, k);
        while (kept.size > 120) kept.delete(kept.keys().next().value);
      }
      if (!k.png) return plain(req, res);
      res.writeHead(200, {
        ...http.HEAD,
        'content-type': 'image/png',
        'content-length': k.png.length,
        'cache-control': 'public, max-age=60',
      });
      res.end(req.method === 'HEAD' ? undefined : k.png);
    };
  return {
    routes: [
      { method: 'GET', path: '/card/:mint.png', limit: [60, 60], handler: handler(false) },
      { method: 'GET', path: '/card/x/:mint.png', limit: [60, 60], handler: handler(true) },
    ],
    // tags for /c/<mint>, so the link shows the picture on X, Telegram and Discord
    head(c, ray) {
      const s = say(c),
        title = ray ? `X-ray of ${s.who}` : `${s.who} ${s.line.join(' ')}`,
        v = money(c.mcap),
        url = `${site}/${ray ? 'x' : 'c'}/${c.mint}`;
      const text = ray
        ? 'Who bought first, who is still in and who has left. Read from the chain, on Unpaid.'
        : `${v ? `Market value ${v} at ${stamp(Date.now())}. ` : ''}${c.chain && c.chain !== 'sol' ? `On ${CHAINS[c.chain]?.name}. Chart, trades and links on one page.` : 'Chart, trades, holders and links on one page.'} ${s.paid ? 'Somebody paid $10 on Unpaid to open this dex before the bond. That says nothing about the coin.' : 'Every coin that bonds gets its own dex. Free.'}`;
      // X keeps a picture for days: a new address when the coin bonds or its dex is paid, and every ten minutes
      const img = `${site}/card/${ray ? 'x/' : ''}${c.mint}.png?v=${c.dex ? 'd' : c.dexPaid ? 'p' : 'c'}${Math.floor(Date.now() / 6e5)}`;
      return (
        [
          ['name', 'description', text],
          ['property', 'og:type', 'website'],
          ['property', 'og:site_name', 'Unpaid'],
          ['property', 'og:title', title],
          ['property', 'og:description', text],
          ['property', 'og:url', url],
          ['property', 'og:image', img],
          ['property', 'og:image:width', W],
          ['property', 'og:image:height', H],
          ['name', 'twitter:card', 'summary_large_image'],
          ['name', 'twitter:title', title],
          ['name', 'twitter:description', text],
          ['name', 'twitter:image', img],
        ]
          .map(([a, k, x]) => `<meta ${a}="${k}" content="${escH(x)}">`)
          .join('') + `<link rel="canonical" href="${escH(url)}">`
      );
    },
  };
}
