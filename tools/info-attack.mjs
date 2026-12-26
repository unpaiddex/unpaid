// Attacks the free token info, the reports and the owner page. TEST ONLY, own server on 4944. Under a minute.
import { request } from 'node:http';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import sharp from 'sharp';
import { lab, key, playMoney } from './info-lab.mjs';
const PORT = +process.env.PORT || 4944,
  boss = key(),
  L = await lab(PORT, { owner: boss.address });
let good = 0,
  bad = 0,
  n = 0;
const ok = (name, yes, more = '') => {
  yes ? good++ : bad++;
  console.log(yes ? '  ok  ' : ' FAIL ', name, yes ? '' : more);
};
// every call is another visitor behind the web server, unless told otherwise
const ask = (method, path, body, h = {}) =>
  new Promise((yes, no) => {
    const raw = Buffer.isBuffer(body),
      data =
        body === undefined ? null : raw ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    n++;
    const headers = {
      host: 'unpaiddex.com',
      'x-forwarded-for': `10.1.${n >> 8}.${n & 255}`,
      'x-forwarded-proto': 'https',
      ...(data && { 'content-length': data.length }),
      ...h,
    };
    for (const k in headers) if (headers[k] === null) delete headers[k];
    const r = request({ port: PORT, host: '127.0.0.1', method, path, headers, agent: false }, (s) => {
      const p = [];
      s.on('data', (d) => p.push(d));
      s.on('end', () => {
        const b = Buffer.concat(p);
        let j = null;
        try {
          j = JSON.parse(b);
        } catch {}
        yes({ s: s.statusCode, h: s.headers, j, b });
      });
    });
    r.on('error', (e) => yes({ s: 0, h: {}, j: null, e }));
    r.end(data || undefined);
  });
const local = { host: `localhost:${PORT}`, 'x-forwarded-for': null, 'x-forwarded-proto': null };
const C = (o = {}) => ({ desc: 'hello', links: { x: '', tg: '', web: '' }, logo: null, banner: null, ...o });
const change = async (c, content, who = c, over = {}) => {
  const a = await ask('POST', '/api/info/start', { mint: c.mint, address: who.address, content });
  if (a.s !== 200) return a;
  return ask('POST', '/api/info/save', { number: a.j.number, signature: who.sign(a.j.message), ...over });
};
const see = async (c) => (await ask('GET', '/api/coin/' + c.mint)).j;

console.log('Signing');
const a = L.coin(),
  b = L.coin(),
  thief = key();
ok(
  'creator can change the page',
  (await change(a, C({ links: { x: '@mycoin', tg: 't.me/mygroup', web: 'mycoin.com' } }))).s === 200,
);
let v = await see(a);
ok(
  'it shows at once',
  v.infoBy === 'creator' &&
    v.desc === 'hello' &&
    v.links.x === 'https://x.com/mycoin' &&
    v.links.tg === 'https://t.me/mygroup' &&
    v.links.web === 'https://mycoin.com/',
  JSON.stringify(v),
);
ok('somebody else is refused at the start', (await change(a, C(), thief)).s === 403);
let s = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C({ desc: 'evil' }) })).j;
ok(
  'the text names site, coin, wallet and is no transaction',
  ['Site: unpaiddex.com', a.mint, a.address, s.number, 'moves no money'].every((t) => s.message.includes(t)),
);
ok(
  'wrong signer',
  (await ask('POST', '/api/info/save', { number: s.number, signature: thief.sign(s.message) })).s === 403,
);
ok(
  'a number is dead after a wrong try',
  (await ask('POST', '/api/info/save', { number: s.number, signature: a.sign(s.message) })).s === 400,
);
s = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C({ desc: 'once' }) })).j;
const once = { number: s.number, signature: a.sign(s.message) };
const both = await Promise.all([ask('POST', '/api/info/save', once), ask('POST', '/api/info/save', once)]);
ok('used twice at the same moment: works once', both.filter((r) => r.s === 200).length === 1);
ok('used again later', (await ask('POST', '/api/info/save', once)).s === 400);
const s1 = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C({ desc: 'one' }) })).j,
  s2 = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C({ desc: 'two' }) })).j;
ok(
  'signature for other content',
  (await ask('POST', '/api/info/save', { number: s2.number, signature: a.sign(s1.message) })).s === 403,
);
await ask('POST', '/api/info/save', {
  number: s1.number,
  signature: a.sign(s1.message),
  content: C({ desc: 'swapped' }),
  mint: b.mint,
});
ok('content and coin sent along are ignored', (await see(a)).desc === 'one' && (await see(b)).infoBy === 'launch');
const two = L.coin({ key: a }),
  t1 = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C() })).j,
  t2 = (await ask('POST', '/api/info/start', { mint: two.mint, address: a.address, content: C() })).j;
ok(
  "signature for the same creator's other coin",
  (await ask('POST', '/api/info/save', { number: t2.number, signature: a.sign(t1.message) })).s === 403,
);
s = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C({ desc: 'late' }) })).j;
L.clock.skip = 5 * 60e3 + 1000;
ok('late number', (await ask('POST', '/api/info/save', { number: s.number, signature: a.sign(s.message) })).s === 400);
L.clock.skip = 0;
s = (await ask('POST', '/api/info/start', { mint: b.mint, address: b.address, content: C({ desc: 'old creator' }) })).j;
const nk = key();
L.makers.set(b.mint, { signer: nk.address, shared: false });
ok(
  'creator changed between start and signature',
  (await ask('POST', '/api/info/save', { number: s.number, signature: b.sign(s.message) })).s === 403,
);
ok('new creator can', (await change(b, C({ desc: 'new hands' }), nk)).s === 200);
for (const sig of ['', 'AAAA', null, {}, [1], 'é'.repeat(90), Buffer.alloc(64).toString('base64')]) {
  s = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C() })).j;
  const r = await ask('POST', '/api/info/save', { number: s.number, signature: sig });
  if (r.s !== 403) ok('broken signature ' + sig, false, r.s);
}
ok('broken signatures', true);
for (const x of [undefined, null, 5, {}, '__proto__', 'constructor']) {
  const r = await ask('POST', '/api/info/save', { number: x, signature: 'AA' });
  if (r.s !== 400) ok('broken number ' + x, false, r.s);
}
ok('broken numbers', true);
ok(
  'unknown coin',
  (await ask('POST', '/api/info/start', { mint: key().address, address: a.address, content: C() })).s === 404,
);
const many = L.coin();
let last;
for (let i = 0; i < 13; i++) last = await change(many, C({ desc: 'v' + i }));
ok('too many changes in an hour', last.s === 429);

console.log('Text and links');
const evil = '<img src=x onerror=alert(1)>"\'><script>alert(1)</script>',
  c = L.coin({ coin: { name: 'Na\u202Eme' + evil, symbol: 'T\u200BST' } });
ok(
  'script in the text is stored as plain letters',
  (await change(c, C({ desc: evil }))).s === 200 && (await see(c)).desc === evil,
);
await change(c, C({ desc: 'a\u202Eb\u200B\u0000c' + 'e' + '\u0301'.repeat(60) + '\n\n\n\n\nx' + 'z'.repeat(5000) }));
v = await see(c);
ok(
  'hidden letters, towers and length',
  !/[\u202E\u200B\u0000]/.test(v.desc + v.name + v.symbol) &&
    v.desc.length <= 400 &&
    !/\u0301{4}/.test(v.desc) &&
    !/\n{3}/.test(v.desc),
  v.desc.slice(0, 60),
);
const links = {
  web: [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' java\nscript:alert(1)',
    'data:text/html,x',
    'vbscript:x',
    'file:///etc/passwd',
    'https://user:pass@evil.com',
    'https://x.com@evil.com',
    'http://127.0.0.1',
    'http://2130706433',
    'http://[::1]/',
    'http://localhost/',
    'https://a.local',
    'https://evil.com:8443/',
    'https://e\u202Evil.com',
    '//evil.com',
    '/x',
    'https://"onmouseover=alert(1)',
    'https://ex ample.com',
    'https://' + 'a'.repeat(400) + '.com',
  ],
  x: [
    'https://evil.com/x.com',
    'https://x.com.evil.com/a',
    'https://evilx.com/a',
    'https://x.com/a?redirect=https://evil.com/<',
    'https://x.com/search?q=1',
    'https://x.com/../../a/b',
  ],
  tg: ['https://t.me.evil.com/a', 'https://evil.com', 'https://t.me/', 'tg://resolve?domain=a'],
};
let slipped = [];
for (const [slot, l] of Object.entries(links))
  for (const u of l) {
    const r = await ask('POST', '/api/info/start', {
      mint: c.mint,
      address: c.address,
      content: C({ links: { [slot]: u } }),
    });
    if (r.s !== 400) slipped.push(slot + ' ' + u + ' -> ' + JSON.stringify(r.j?.content?.links || r.s));
  }
ok(`${Object.values(links).flat().length} bad links refused`, !slipped.length, slipped.join('\n'));
const lc = L.coin({ coin: { links: { x: 'https://evil.com', tg: 'javascript:alert(1)', web: 'https://fine.org/a' } } });
v = await see(lc);
ok(
  'bad links from the launch are left out, good ones stay',
  v.links.x === null && v.links.tg === null && v.links.web === 'https://fine.org/a',
);
for (const x of [
  null,
  5,
  'x',
  [],
  { links: 5 },
  { desc: {} },
  { links: { x: {} } },
  { logo: '../../etc/passwd' },
  { logo: {} },
]) {
  const r = await ask('POST', '/api/info/start', { mint: c.mint, address: c.address, content: x });
  if (r.s >= 500) ok('odd content ' + JSON.stringify(x), false, r.s);
}
ok('odd content never breaks the server', true);

console.log('Pictures');
const pic = (kind, buf, h) => ask('POST', '/api/info/picture/' + kind, buf, h),
  png = (w, h, o = {}) => sharp({ create: { width: w, height: h, channels: 3, background: '#22aa66', ...o } });
const real = await png(700, 500)
  .withExif({ IFD0: { Copyright: 'SECRET-PLACE' } })
  .jpeg()
  .toBuffer();
let p = await pic('logo', real);
ok('a real picture', p.s === 200);
const got = await ask('GET', p.j.src),
  meta = await sharp(got.b).metadata();
ok(
  'comes back as a 256 px webp without extra data',
  got.h['content-type'] === 'image/webp' &&
    meta.format === 'webp' &&
    meta.width === 256 &&
    meta.height === 256 &&
    !meta.exif &&
    !got.b.includes('SECRET') &&
    got.h['x-content-type-options'] === 'nosniff',
);
const bn = await pic('banner', real),
  bm = await sharp((await ask('GET', bn.j.src)).b).metadata();
ok('banner is 1500 x 500', bm.width === 1500 && bm.height === 500);
ok(
  'picture goes on the page',
  (await change(c, C({ logo: p.j.id, banner: bn.j.id }))).s === 200 && (await see(c)).img === p.j.src,
);
ok(
  'a picture that does not exist',
  (await ask('POST', '/api/info/start', { mint: c.mint, address: c.address, content: C({ logo: 'a'.repeat(40) }) }))
    .s === 400,
);
const chunk = (t, d) => {
  const x = Buffer.concat([Buffer.from(t), d]),
    o = Buffer.alloc(8);
  o.writeUInt32BE(d.length);
  const e = Buffer.alloc(4);
  e.writeUInt32BE(crc32(x) >>> 0);
  return Buffer.concat([o.subarray(0, 4), x, e]);
};
const bomb = (w, h) => {
  const i = Buffer.alloc(13);
  i.writeUInt32BE(w);
  i.writeUInt32BE(h, 4);
  i.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', i),
    chunk('IDAT', deflateSync(Buffer.alloc(Math.min(w * h, 60e6)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
const mem = process.memoryUsage().rss,
  bombs = await Promise.all([
    pic('logo', bomb(7000, 7000)),
    pic('logo', bomb(65000, 65000)),
    pic('banner', bomb(200000, 100)),
  ]);
ok(
  'picture bombs',
  bombs.every((r) => r.s === 400),
  bombs.map((r) => r.s).join(),
);
ok(
  'and they do not eat the memory',
  process.memoryUsage().rss - mem < 220e6,
  (((process.memoryUsage().rss - mem) / 1e6) | 0) + ' MB',
);
const fakes = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  html: '<html><script>alert(1)</script>',
  'png head, html body': Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    Buffer.from('<script>alert(1)</script>'),
  ]),
  'webp head': Buffer.from('RIFF0000WEBP<script>alert(1)</script>'),
  tiff: await png(50, 50).tiff().toBuffer(),
  empty: Buffer.alloc(0),
  cut: real.subarray(0, 900),
  tiny: await png(2, 2).png().toBuffer(),
};
for (const [k, d] of Object.entries(fakes)) {
  const r = await pic('logo', Buffer.from(d));
  ok('refused: ' + k, r.s === 400, r.s);
}
const tail = Buffer.concat([real, Buffer.from('<script>alert(1)</script><?php ?>')]),
  poly = await pic('logo', tail);
ok('code hidden behind a real picture is gone', poly.s === 200 && !(await ask('GET', poly.j.src)).b.includes('script'));
let r = await pic('logo', Buffer.alloc(3e6));
ok('huge picture', r.s === 413 || r.s === 0, r.s);
r = await ask('POST', '/api/info/start', 'x'.repeat(3e5));
ok('huge text', r.s === 413 || r.s === 0, r.s);
r = await ask('POST', '/api/info/start', undefined, { 'content-length': '99999999' });
ok('claims to be huge', r.s === 413 || r.s === 0, r.s);
const paths = [
  '/img/i/../unpaid.db',
  '/img/i/..%2ft.db',
  '/img/i/%2e%2e%2ft.db',
  '/img/i/t.db',
  '/img/i/' + 'a'.repeat(40) + '.webp',
  '/img/i/..%5c..%5ct.db',
  '/img/i/%00.webp',
  '/img/i/' + p.j.id + '.webp%00.png',
];
const pr = await Promise.all(paths.map((x) => ask('GET', x)));
ok(
  'path tricks',
  pr.every((x) => x.s === 404 || x.s === 400),
  pr.map((x) => x.s).join(),
);
const flood = await Promise.all(Array.from({ length: 24 }, () => pic('logo', real, { 'x-forwarded-for': '9.9.9.9' })));
ok(
  'one visitor cannot send pictures without end',
  flood.some((x) => x.s === 429),
);

console.log('Reports');
const rep = (m, h, o = {}) => ask('POST', '/api/info/report', { mint: m, reason: 'link', text: evil, ...o }, h);
ok('a report', (await rep(c.mint)).s === 200);
ok('unknown reason', (await rep(c.mint, {}, { reason: 'constructor' })).s === 400);
ok('unknown coin', (await rep(key().address)).s === 404);
const me = { 'x-forwarded-for': '8.8.4.4' };
await rep(c.mint, me);
ok(
  'same visitor, same coin: counted once',
  (await rep(c.mint, me)).j.again === true &&
    L.db.prepare('SELECT count(*) n FROM info_reports WHERE mint=?').get(c.mint).n === 2,
);
const lots = [];
for (let i = 0; i < 20; i++) lots.push((await rep(L.coin().mint, { 'x-forwarded-for': '8.8.8.8' })).s);
ok(
  'report flood from one visitor stops',
  lots.filter((x) => x === 200).length === 10 && lots.includes(429),
  lots.join(),
);
const six = [];
for (let i = 0; i < 14; i++) six.push((await rep(L.coin().mint, { 'x-forwarded-for': `2001:db8:1:2:${i}::1` })).s);
ok('same house with many IPv6 addresses is one visitor', six.filter((x) => x === 200).length === 10, six.join());
const f = L.coin();
for (let i = 0; i < 230; i++) await rep(f.mint);
ok(
  'flood from many visitors on one coin stays small',
  L.db.prepare('SELECT count(*) n FROM info_reports WHERE mint=?').get(f.mint).n === 200,
);
ok('and never hides a coin by itself', !(await see(f)).hidden);
ok(
  'no address of a visitor is kept',
  !JSON.stringify(L.db.prepare('SELECT * FROM info_reports').all()).includes('8.8.8.8') &&
    L.db.prepare('SELECT who FROM info_reports LIMIT 1').get().who.length === 12,
);

console.log('Owner page');
const doors = {
  'plain visitor': {},
  'forged forwarded header': { 'x-forwarded-for': '127.0.0.1' },
  'says localhost through the web server': { host: 'localhost' },
  'says localhost, empty header': { host: 'localhost', 'x-forwarded-for': '', 'x-forwarded-proto': null },
  'direct, but not as localhost': { ...local, host: 'evil.com' },
  'localhost.evil.com': { ...local, host: 'localhost.evil.com' },
  'x-real-ip': { ...local, 'x-real-ip': '1.2.3.4' },
  forwarded: { ...local, forwarded: 'for=1.2.3.4' },
  'from another site': { ...local, 'sec-fetch-site': 'cross-site' },
  'invented cookie': { cookie: '__Host-unpaid-owner=' + 'a'.repeat(64) },
};
for (const [k, h] of Object.entries(doors)) {
  const x = await Promise.all([
    ask('GET', '/api/owner/all', undefined, h),
    ask('POST', '/api/owner/do', { action: 'hidden', mint: a.mint, value: true }, h),
    ask('GET', '/api/owner/coin/' + a.mint, undefined, h),
  ]);
  ok(
    'closed: ' + k,
    x.every((y) => y.s === 401 || y.s === 403),
    x.map((y) => y.s).join(),
  );
}
ok('open on this computer', (await ask('GET', '/api/owner/all', undefined, local)).s === 200);
process.env.NODE_ENV = 'production';
ok('that door is shut on the live server', (await ask('GET', '/api/owner/all', undefined, local)).s === 401);
delete process.env.NODE_ENV;
for (const o of ['https://evil.com', 'null', 'http://localhost:1']) {
  const x = await ask(
    'POST',
    '/api/owner/do',
    { action: 'hidden', mint: a.mint, value: true },
    { ...local, origin: o },
  );
  ok('forged origin ' + o, x.s >= 400 && !(await see(a)).hidden, x.s);
}
ok(
  'another wallet gets no owner number',
  (await ask('POST', '/api/owner/start', { address: thief.address })).s === 403,
);
s = (await ask('POST', '/api/owner/start', { address: boss.address })).j;
ok(
  'wrong owner signature',
  (await ask('POST', '/api/owner/enter', { number: s.number, signature: thief.sign(s.message) })).s === 403,
);
s = (await ask('POST', '/api/info/start', { mint: a.mint, address: a.address, content: C() })).j;
ok(
  'a coin number does not open the owner page',
  (await ask('POST', '/api/owner/enter', { number: s.number, signature: a.sign(s.message) })).s === 400,
);
s = (await ask('POST', '/api/owner/start', { address: boss.address })).j;
r = await ask('POST', '/api/owner/enter', { number: s.number, signature: boss.sign(s.message) });
const ck = r.h['set-cookie']?.[0] || '';
ok(
  'the owner gets in, with a safe cookie',
  r.s === 200 && /HttpOnly/.test(ck) && /Secure/.test(ck) && /SameSite=Strict/.test(ck) && ck.startsWith('__Host-'),
  ck.replace(/=[0-9a-f]+/, '=…'),
);
const O = { cookie: ck.split(';')[0] },
  act = (b) => ask('POST', '/api/owner/do', b, O);
ok('and sees the reports', (await ask('GET', '/api/owner/all', undefined, O)).j.reports.length > 0);
await act({ action: 'hidden', mint: c.mint, value: true });
v = await see(c);
ok('hide: picture, text and links are gone', v.hidden && !v.img && !v.desc && !v.banner && !v.links.x);
ok('the creator cannot get around it', (await change(c, C())).s === 403);
let h = (await ask('GET', '/api/owner/all', undefined, O)).j.history[0];
await act({ action: 'undo', id: h.id });
v = await see(c);
ok('undo brings all of it back', !v.hidden && v.img === p.j.src);
ok('undo works only once', (await act({ action: 'undo', id: h.id })).s === 409);
await act({ action: 'info', mint: c.mint, version: null });
v = await see(c);
ok('empty: the launch info is back', v.infoBy === 'launch' && v.desc === 'from the launch');
h = (await ask('GET', '/api/owner/all', undefined, O)).j.history[0];
await act({ action: 'undo', id: h.id });
ok('and undo', (await see(c)).infoBy === 'creator');
const vs = (await ask('GET', '/api/owner/coin/' + c.mint, undefined, O)).j.versions;
await act({ action: 'info', mint: c.mint, version: vs.at(-1).id });
ok('an older page can be put back', (await see(c)).desc === evil);
ok('a version of another coin cannot', (await act({ action: 'info', mint: a.mint, version: vs[0].id })).s === 409);
await change(a, C({ links: { web: 'https://sub.bad.site/x' } }));
await act({ action: 'host', host: 'https://bad.site/abc', value: true });
ok('blocked website: links to it vanish, also below it', (await see(a)).links.web === null);
ok('and cannot be set again', (await change(a, C({ links: { web: 'https://bad.site' } }))).s === 400);
ok('x.com itself cannot be blocked', (await act({ action: 'host', host: 'x.com', value: true })).s === 400);
await act({ action: 'note', mint: a.mint, text: 'Careful\u202E <b>' });
ok('warning stands on the coin', (await see(a)).note === 'Careful <b>');
await act({ action: 'done', mint: f.mint });
ok(
  'reports can be ticked off',
  !(await ask('GET', '/api/owner/all', undefined, O)).j.reports.some((x) => x.coin.mint === f.mint),
);
ok(
  'no money part: the page says so',
  (await ask('GET', '/api/owner/money', undefined, O)).j.here === false &&
    (await act({ action: 'payment', sig: 'x', what: 'keep' })).s === 503,
);
const M = playMoney(L, a.mint),
  [o1, o2] = M.owner.list().odd,
  pay = (x, h) => ask('POST', '/api/owner/do', x, h);
{
  const x = [];
  for (const h of [...Object.values(doors), { ...local, origin: 'https://evil.com' }])
    for (const b of [
      { action: 'payment', sig: o1.sig, what: 'back' },
      { action: 'ad-off', id: 'ad_1' },
    ])
      x.push((await pay(b, h)).s);
  for (const h of Object.values(doors)) x.push((await ask('GET', '/api/owner/money', undefined, h)).s);
  ok('money buttons are closed to everybody else', x.every((y) => y === 401 || y === 403) && !M.did.length, x.join());
}
ok(
  'pay back is refused while it is unclear what it does',
  (await act({ action: 'payment', sig: o1.sig, what: 'back' })).s === 503 && !M.did.length,
);
M.owner.backSends = true;
for (const b of [
  { sig: o1.sig, what: 'both' },
  { sig: o1.sig },
  { sig: '__proto__', what: 'keep' },
  { sig: { a: 1 }, what: 'back' },
  { what: 'back' },
]) {
  const x = await act({ action: 'payment', ...b });
  if (x.s < 400 || x.s >= 500) ok('odd payment order', false, JSON.stringify(b) + x.s);
}
ok('odd payment orders do nothing', !M.did.length);
const twice = await Promise.all([
  act({ action: 'payment', sig: o1.sig, what: 'back' }),
  act({ action: 'payment', sig: o1.sig, what: 'back' }),
]);
ok('two clicks pay back once', M.did.join() === 'back' && twice.filter((x) => x.s === 200).length === 1, M.did.join());
await act({ action: 'payment', sig: o2.sig, what: 'keep' });
await act({ action: 'ad-off', id: 'ad_1' });
ok(
  'keep, and take an ad off, once',
  M.did.join() === 'back,keep,pull' && (await act({ action: 'ad-off', id: 'ad_1' })).s === 409,
);
h = (await ask('GET', '/api/owner/all', undefined, O)).j.history;
ok(
  'all of it stands in the history, without undo',
  h.slice(0, 3).every((x) => x.fixed) && (await act({ action: 'undo', id: h[0].id })).s === 404,
);
delete L.ctx.mods.money;
const m2 = await L.again();
const q = m2.decorate(structuredClone(L.coins.get(a.mint)));
ok(
  'everything is still there after a restart',
  q.note === 'Careful <b>' && q.infoBy === 'creator' && m2.isHidden(c.mint) === false,
);
m2.stop();
L.clock.skip = 3 * 3600e3;
ok('the session ends by itself', (await ask('GET', '/api/owner/all', undefined, O)).s === 401);
L.clock.skip = 0;
await ask('POST', '/api/owner/leave', {}, O);
ok('leaving closes the door', (await ask('GET', '/api/owner/all', undefined, O)).s === 401);
const files = readdirSync(join(L.dir, 'info'));
ok(
  'no half files on the disk',
  files.every((x) => /^[0-9a-f]{40}\.webp$/.test(x)) &&
    files.reduce((t, x) => t + statSync(join(L.dir, 'info', x)).size, 0) < 1e6,
);
ok('the server never broke', !L.errors.length, L.errors.slice(0, 3).join('\n'));
await L.close();
console.log(`\n${good} held, ${bad} did not`);
process.exit(bad ? 1 : 0);
