// Small web server: routes, limits per visitor, safe headers, static files.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, sep } from 'node:path';

export const fail = (status, msg) => Object.assign(new Error(msg), { status, plain: true });
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};
const HEAD = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const loop = (a) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
// Behind Caddy the visitor is the last address Caddy added; from outside the header is not believed.
// One IPv6 home has billions of addresses, so only its first four groups count.
const net6 = (a) => {
  if (!a.includes(':') || a.startsWith('::ffff:')) return a.replace('::ffff:', '');
  const [l, rr] = a.split('%')[0].split('::');
  const L = l ? l.split(':') : [],
    R = rr ? rr.split(':') : [];
  return [...L, ...Array(Math.max(0, rr === undefined ? 0 : 8 - L.length - R.length)).fill('0'), ...R]
    .slice(0, 4)
    .map((x) => x.replace(/^0+(?=.)/, '').toLowerCase())
    .join(':');
};
export const ipOf = (req) => {
  const a = req.socket.remoteAddress || '';
  const f = req.headers['x-forwarded-for'];
  return net6(loop(a) && f ? String(f).split(',').pop().trim() : a);
};

export function createHttp({ log = console.log } = {}) {
  const routes = [],
    buckets = new Map(),
    streams = new Map();
  const add = (r) => {
    const keys = [];
    const re = new RegExp(
      '^' + r.path.replace(/[.+*?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$',
    );
    routes.push({ limit: [240, 60], ...r, re, keys });
  };
  const allowed = (key, [n, s]) => {
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || b.until < now) buckets.set(key, (b = { n: 0, until: now + s * 1000 }));
    return ++b.n <= n;
  };
  setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) if (b.until < now) buckets.delete(k);
  }, 30e3).unref();

  const readBody = (req, max) =>
    new Promise((ok, no) => {
      if (+req.headers['content-length'] > max) return no(fail(413, 'That is too big.'));
      const parts = [];
      let n = 0;
      req.on('data', (d) => {
        n += d.length;
        if (n > max) {
          no(fail(413, 'That is too big.'));
          req.destroy();
        } else parts.push(d);
      });
      req.on('end', () => ok(Buffer.concat(parts)));
      req.on('error', no);
    });
  const json = (res, code, o, extra = {}) => {
    const s = JSON.stringify(o);
    res.writeHead(code, { ...HEAD, 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
    res.end(s);
  };

  // Live stream to a page. At most 12 open ones per visitor, 3000 in all.
  let open = 0;
  const sse = (req, res) => {
    const ip = ipOf(req),
      have = streams.get(ip) || 0;
    if (have >= 12 || open >= 3000) throw fail(429, 'Too many open pages.');
    streams.set(ip, have + 1);
    open++;
    res.writeHead(200, {
      ...HEAD,
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    const offs = [];
    const beat = setInterval(() => res.write(':\n\n'), 20e3);
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearInterval(beat);
      open--;
      const n = (streams.get(ip) || 1) - 1;
      n ? streams.set(ip, n) : streams.delete(ip);
      offs.forEach((f) => f());
      res.end();
    };
    req.on('close', end);
    res.on('error', end);
    // a slow phone must not fill our memory
    const send = (event, data) => {
      if (done) return;
      if (res.writableLength > 1e6) return end();
      res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
    };
    return { send, onEnd: (f) => offs.push(f), end };
  };

  const cache = new Map();
  const file = async (req, res, root, path, { html, status = 200, head } = {}) => {
    const full = normalize(join(root, path));
    if (!full.startsWith(normalize(root) + sep)) throw fail(404, 'Not here.');
    let s;
    try {
      s = await stat(full);
    } catch {
      throw fail(404, 'Not here.');
    }
    if (!s.isFile()) throw fail(404, 'Not here.');
    let c = cache.get(full);
    if (!c || c.m !== s.mtimeMs || html) {
      let buf = await readFile(full);
      if (html) buf = Buffer.from(html(buf.toString('utf8')));
      const type = TYPES[extname(full)] || 'application/octet-stream';
      c = { m: s.mtimeMs, buf, type, tag: '"' + createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"' };
      if (/text|javascript|json|svg/.test(type) && buf.length > 900) c.gz = gzipSync(buf);
      if (!html && buf.length < 2e6 && cache.size < 400) cache.set(full, c);
    }
    const h = {
      ...HEAD,
      'content-type': c.type,
      etag: c.tag,
      'cache-control': /\.(woff2|png|webp|jpg)$/.test(full) ? 'public, max-age=86400' : 'no-cache',
      vary: 'accept-encoding',
      ...head,
    };
    for (const k in h) if (h[k] === undefined) delete h[k];
    if (req.headers['if-none-match'] === c.tag) {
      res.writeHead(304, h);
      return res.end();
    }
    const gz = c.gz && /gzip/.test(req.headers['accept-encoding'] || '');
    if (gz) h['content-encoding'] = 'gzip';
    res.writeHead(status, h);
    res.end(req.method === 'HEAD' ? undefined : gz ? c.gz : c.buf);
  };

  let fallback = null;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'),
        ip = ipOf(req);
      let path;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        throw fail(400, 'Bad address.');
      }
      const m = req.method === 'HEAD' ? 'GET' : req.method;
      for (const r of routes) {
        const hit = r.method === m && r.re.exec(path);
        if (!hit) continue;
        if (!allowed(r.path + '|' + ip, r.limit)) throw fail(429, 'Slow down a little and try again.');
        const params = Object.fromEntries(r.keys.map((k, i) => [k, hit[i + 1]]));
        let body;
        if (m === 'POST' || m === 'PUT') {
          // only our own pages may send things
          const o = req.headers.origin;
          let oh;
          try {
            oh = o && new URL(o).host;
          } catch {
            oh = 'bad';
          }
          if (o && oh !== req.headers.host) throw fail(403, 'Only from our own page.');
          body = await readBody(req, r.raw || 65536);
          if (!r.raw) {
            try {
              body = body.length ? JSON.parse(body) : {};
            } catch {
              throw fail(400, 'That could not be read.');
            }
            if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'That could not be read.');
          }
        }
        const out = await r.handler(req, res, { params, query: Object.fromEntries(url.searchParams), ip, body });
        if (out !== undefined && !res.headersSent) json(res, 200, out);
        return;
      }
      if (fallback) return await fallback(req, res, path);
      throw fail(404, 'Not here.');
    } catch (e) {
      if (!e.plain) log('server error', req.url?.slice(0, 120), e.stack || e);
      if (!res.headersSent)
        json(res, e.plain ? e.status : 500, { error: e.plain ? e.message : 'Something broke on our side.' });
      else res.end();
    }
  });
  server.headersTimeout = 15e3;
  server.requestTimeout = 30e3;
  return {
    add,
    sse,
    json,
    file,
    fail,
    HEAD,
    server,
    setFallback: (f) => {
      fallback = f;
    },
  };
}
