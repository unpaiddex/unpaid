// Names, texts, links and pictures of coins. Everything here was written by strangers, so nothing is trusted:
// only https, only public addresses (checked for the address we really connect to), small, quick, and pictures are drawn anew.
import https from 'node:https';
import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { mkdirSync, readdirSync, statSync, unlinkSync, existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
sharp.cache(false);
sharp.concurrency(1);

const bad = new BlockList(),
  bad6 = new BlockList(); // two lists: in one, the IPv6 rule for ::ffff would also block every normal address
for (const [a, n] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  bad.addSubnet(a, n, 'ipv4');
for (const [a, n] of [
  ['::', 96],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
])
  bad6.addSubnet(a, n, 'ipv6');
export const publicIp = (ip) => {
  const v = isIP(ip);
  return v === 4 ? !bad.check(ip, 'ipv4') : v === 6 ? !bad6.check(ip, 'ipv6') : false;
};
// The check sits in the name lookup itself, so an address cannot change between checking and connecting.
const safeLookup = (host, o, cb) =>
  lookup(host, { ...o, all: true }, (e, list) => {
    if (e) return cb(e);
    const ok = list.filter((a) => publicIp(a.address));
    if (!ok.length || ok.length !== list.length) return cb(new Error('address not allowed'));
    o.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
  });
export function grab(url, { max, ms = 7000, hops = 3 }) {
  return new Promise((ok, no) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return no(new Error('bad address'));
    }
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || url.length > 600)
      return no(new Error('address not allowed'));
    const h = u.hostname.replace(/^\[|\]$/g, '');
    if (isIP(h) && !publicIp(h)) return no(new Error('address not allowed'));
    const q = https.get(
      u,
      {
        lookup: safeLookup,
        headers: { 'user-agent': 'coin-page/1.0', accept: 'application/json,image/*,*/*;q=0.5' },
        agent: false,
      },
      (r) => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          r.destroy();
          clearTimeout(t);
          if (!hops) return no(new Error('too many turns'));
          let n;
          try {
            n = new URL(r.headers.location, u).href;
          } catch {
            return no(new Error('bad turn'));
          }
          return grab(n, { max, ms, hops: hops - 1 }).then(ok, no);
        }
        if (r.statusCode !== 200) {
          r.destroy();
          clearTimeout(t);
          return no(new Error('answer ' + r.statusCode));
        }
        const parts = [];
        let n = 0;
        r.on('data', (d) => {
          n += d.length;
          if (n > max) {
            r.destroy();
            clearTimeout(t);
            no(new Error('too big'));
          } else parts.push(d);
        });
        r.on('end', () => {
          clearTimeout(t);
          ok(Buffer.concat(parts));
        });
        r.on('error', no);
      },
    );
    const t = setTimeout(() => q.destroy(new Error('too slow')), ms);
    q.on('error', (e) => {
      clearTimeout(t);
      no(e);
    });
  });
}
// Free IPFS servers that answered us (26 December 2026). ipfs.io, dweb.link and w3s.link refuse programs, so ipfs.io is only the last try.
// pump.fun's own pictures are never asked for by building an address; only when the coin's own data on the chain points there.
const GATES = ['https://ipfs.filebase.io/ipfs/', 'https://4everland.io/ipfs/', 'https://ipfs.orbitor.dev/ipfs/'];
let turn = 0;
const REFUSE =
  /^https:\/\/([\w-]+\.)?(ipfs\.io|dweb\.link|w3s\.link|nftstorage\.link|cf-ipfs\.com|cloudflare-ipfs\.com|pump\.mypinata\.cloud)\//;
export const places = (url) => {
  const s = String(url || '').trim();
  const m =
    /^ipfs:\/\/(?:ipfs\/)?([\w./%-]+)$/i.exec(s) ||
    /\/ipfs\/([A-Za-z0-9]{40,}[\w./%-]*)/.exec(s) ||
    /[?&]ipfs=([A-Za-z0-9]{40,})/.exec(s) ||
    /^https:\/\/([a-z0-9]{50,})\.ipfs\./.exec(s);
  if (m) {
    const own = /^https:/.test(s) && !REFUSE.test(s) ? [s] : [],
      k = turn++ % GATES.length;
    return [
      ...new Set(
        [...own, ...GATES.slice(k), ...GATES.slice(0, k)].map((g, i) => (g.endsWith('/ipfs/') ? g + m[1] : g)),
      ),
      'https://gateway.pinata.cloud/ipfs/' + m[1],
    ];
  }
  const ar = /^ar:\/\/([\w-]+)$/.exec(s);
  if (ar) return ['https://arweave.net/' + ar[1]];
  return /^https:\/\//i.test(s) ? [s] : /^http:\/\//i.test(s) ? ['https' + s.slice(4)] : [];
};
// First place that answers wins; the next one starts a little later if the one before is slow.
const first = async (urls, o) => {
  let err = new Error('no address');
  const jobs = [];
  for (let i = 0; i < urls.length; i++) {
    const p = grab(urls[i], o);
    p.catch(() => {});
    jobs.push(p);
    const r = await Promise.race([
      Promise.any(jobs).catch((e) => {
        err = e.errors?.[0] || e;
        return null;
      }),
      new Promise((r) => setTimeout(r, 1800, undefined)),
    ]);
    if (r) return r;
  }
  return Promise.any(jobs).catch((e) => {
    throw e.errors?.[0] || err;
  });
};

// Text: no control signs, no invisible letters, no tricks that turn the writing direction, no towers of accents.
export const clean = (s, max, lines = false) => {
  if (typeof s !== 'string') return null;
  let t = s
    .slice(0, max * 8)
    .normalize('NFC')
    .replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g : /[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(
      /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b\u200c\u200e\u200f\u2028-\u202f\u205f-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\uffff]/g,
      '',
    )
    .replace(/[\u{e0000}-\u{e0fff}]/gu, '')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const chars = [...t];
  if (chars.length > max)
    t =
      chars
        .slice(0, max - 1)
        .join('')
        .trimEnd() + '…';
  return t || null;
};
export const link = (s) => {
  if (typeof s !== 'string' || s.length > 300) return null;
  let t = s.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(t)) t = 'https://' + t;
  let u;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  return /^https?:$/.test(u.protocol) && !u.username && !u.password && u.hostname.includes('.') ? u.href : null;
};
// (x.com or t.me without a name behind it leads to nobody, so it is left out)
export const sortLinks = (o) => {
  const out = { x: null, tg: null, web: null };
  if (!o || typeof o !== 'object') return out;
  const x =
      typeof o.twitter === 'string' && /^@?\w{1,15}$/.test(o.twitter.trim())
        ? 'https://x.com/' + o.twitter.trim().replace('@', '')
        : o.twitter,
    tg =
      typeof o.telegram === 'string' && /^@\w{4,32}$/.test(o.telegram.trim())
        ? 'https://t.me/' + o.telegram.trim().slice(1)
        : o.telegram;
  for (const v of [x, tg, o.website, o.extensions?.twitter, o.extensions?.telegram, o.extensions?.website]) {
    const l = link(v);
    if (!l) continue;
    const h = new URL(l).hostname.replace(/^www\.|^mobile\./, '');
    const k = h === 'x.com' || h === 'twitter.com' ? 'x' : h === 't.me' || h === 'telegram.me' ? 'tg' : 'web';
    if (k !== 'web' && new URL(l).pathname === '/') continue;
    out[k] ||= l;
  }
  return out;
};
// A small file can open up to a gigabyte. A normal png or jpeg is read line by line and stays small; everything else has to be
// opened whole, so there the opened size counts, not the size of the file.
export const tooHeavy = (m) => {
  const px = m.width * m.height,
    whole = !['png', 'jpeg'].includes(m.format) || m.isProgressive || m.orientation > 1;
  return (
    !(px <= 25e6) ||
    (whole &&
      px * (m.channels || 4) * (m.depth === 'uchar' ? 1 : m.depth === 'ushort' || m.depth === 'short' ? 2 : 8) > 52e6)
  );
};
const draw = async (buf, w, h) => {
  const im = sharp(buf, { limitInputPixels: 25e6, failOn: 'error', animated: false, pages: 1 }),
    m = await im.metadata();
  if (!['png', 'jpeg', 'webp', 'gif', 'avif', 'heif', 'tiff'].includes(m.format))
    throw new Error('kind of picture not allowed'); // no svg
  if (tooHeavy(m)) throw new Error('picture opens up too big');
  return im
    .rotate()
    .resize(w, h, { fit: 'cover', withoutEnlargement: w !== h })
    .webp({ quality: w === h ? 78 : 74 })
    .timeout({ seconds: 8 })
    .toBuffer();
};
// one after the other, so that many pictures at once cannot eat the memory
let line = Promise.resolve();
export const picture = (buf, w = 256, h = 256) => {
  const p = line.then(() => draw(buf, w, h));
  line = p.catch(() => {});
  return p;
};

// place = for coins of other chains, whose data names a picture only by the name of the file
export function createMeta({ dir, log, maxMb = 250, jobs = 8, place = (x) => x }) {
  mkdirSync(dir, { recursive: true });
  const wait = [],
    busy = new Set();
  let running = 0,
    stop = false;
  const st = { got: 0, failed: 0 };
  const run = async (j) => {
    const out = { ok: false };
    const c = j.c;
    try {
      const raw = await first(places(place(c.uri)), { max: 100e3 });
      let o;
      try {
        o = JSON.parse(raw.toString('utf8'));
      } catch {
        o = null;
      }
      if (o && typeof o === 'object') {
        out.ok = true;
        out.desc = clean(o.description, 600, true);
        out.links = sortLinks(o);
        const pic = typeof o.image === 'string' ? o.image : null,
          ban = [o.banner, o.banner_uri, o.header].find((v) => typeof v === 'string');
        if (pic)
          try {
            await writeFile(
              join(dir, c.mint + '.webp'),
              await picture(await first(places(place(pic)), { max: 8e6, ms: 12e3 })),
            );
            out.img = `/img/c/${c.mint}.webp`;
          } catch (e) {
            out.why = e.message;
          }
        if (ban)
          try {
            await writeFile(
              join(dir, c.mint + '-b.webp'),
              await picture(await first(places(place(ban)), { max: 8e6, ms: 12e3 }), 1200, 400),
            );
            out.banner = `/img/c/${c.mint}-b.webp`;
          } catch {}
      }
    } catch (e) {
      out.why = e.message;
    }
    out.img || out.ok ? st.got++ : st.failed++;
    return out;
  };
  const go = () => {
    while (running < jobs && wait.length && !stop) {
      wait.sort((a, b) => b.p - a.p);
      const j = wait.shift();
      running++;
      run(j)
        .then(j.done)
        .catch((e) => log('meta', e.message))
        .finally(() => {
          running--;
          busy.delete(j.c.mint);
          go();
        });
    }
  };
  // p = how urgent; done(result) is called once
  const ask = (c, p, done) => {
    if (!c.uri || busy.has(c.mint)) {
      const w = wait.find((j) => j.c.mint === c.mint);
      if (w) w.p = Math.max(w.p, p);
      return;
    }
    if (wait.length > 1500) wait.length = 1000;
    busy.add(c.mint);
    wait.push({ c: { mint: c.mint, uri: c.uri }, p, done });
    go();
  };
  // disk limit: throw the oldest pictures out
  const tidy = () => {
    let all = readdirSync(dir)
        .filter((f) => f.endsWith('.webp'))
        .map((f) => {
          const s = statSync(join(dir, f));
          return { f, n: s.size, m: s.mtimeMs };
        }),
      sum = all.reduce((a, x) => a + x.n, 0);
    if (sum > maxMb * 1e6) {
      all.sort((a, b) => a.m - b.m);
      for (const x of all) {
        if (sum < maxMb * 8e5) break;
        unlinkSync(join(dir, x.f));
        sum -= x.n;
      }
    }
    st.mb = Math.round(sum / 1e6);
  };
  tidy();
  const t = setInterval(tidy, 6e5);
  return {
    ask,
    has: (m) => existsSync(join(dir, m + '.webp')),
    stats: () => ({ ...st, waiting: wait.length + running }),
    stop: () => {
      stop = true;
      clearInterval(t);
    },
  };
}
