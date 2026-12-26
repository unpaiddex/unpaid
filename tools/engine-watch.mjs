// One minute on the real Solana: how much, how fast, how heavy. Uses the running copy: node tools/engine-watch.mjs [http://127.0.0.1:4941]
const from = process.argv[2] || 'http://127.0.0.1:4941',
  get = (p) => fetch(from + p).then((r) => r.json());
const lag = [],
  tps = [];
let late = 0,
  bytes = 0,
  ticks = 0,
  opens = 0;
const ac = new AbortController();
(async () => {
  try {
    const r = await fetch(from + '/api/live', { signal: ac.signal });
    const d = new TextDecoder();
    for await (const b of r.body) {
      bytes += b.length;
      const s = d.decode(b);
      ticks += s.split('event: tick').length - 1;
      opens += s.split('event: open').length - 1;
    }
  } catch {}
})();
const a = Date.now();
while (Date.now() - a < 55e3) {
  const t = Date.now(),
    s = await get('/api/status');
  lag.push(s.lagMs);
  tps.push(s.tradesPerSec);
  if (!s.live) late++;
  await new Promise((r) => setTimeout(r, 1000 - (Date.now() - t)));
}
ac.abort();
const mid = (l) => l.sort((x, y) => x - y)[l.length >> 1],
  s = await get('/api/status'),
  t = {};
for (const l of ['climbing', 'open', 'top', 'new', 'hot']) {
  const x = performance.now(),
    r = await get('/api/board?limit=100&list=' + l);
  t[l] = {
    coins: r.coins.length,
    withPicture: r.coins.filter((c) => c.img).length,
    ms: Math.round(performance.now() - x),
  };
}
console.log({
  tradesPerSecond: mid(tps),
  delayMs: { middle: mid(lag), worst: lag.at(-1) },
  secondsLate: late,
  ticks,
  opens,
  liveKBperSecond: Math.round(bytes / 55 / 1024),
  status: s,
  lists: t,
});
process.exit(0);
