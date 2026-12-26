// X-ray: the sums and the places of the circles. The page, the share picture and the tests all use this file, so they always say the same.
const has = (x) => (x.now || 0) + (x.locked || 0);
/** Still in = the wallet holds (or has locked) at least 1 % of what it bought. */
export const isIn = (x) => has(x) >= x.got * 0.01 && has(x) > 0;
/** How much of what it bought is still there, 0 to 1. */
export const part = (x) => (isIn(x) ? Math.min(1, has(x) / x.got) : 0);
// top = the most they held together at one moment. What each of them bought is never added up: the same coins are often sold and bought again.
export const sums = (d) => {
  const l = d.list,
    add = (f) =>
      Math.min(
        100,
        l.reduce((s, x) => s + (f(x) || 0), 0),
      );
  return {
    n: l.length,
    in: l.filter(isIn).length,
    top: Math.min(100, d.topPct || 0),
    hold: add((x) => x.nowPct),
    locked: add((x) => x.lockedPct),
    same: l.filter((x) => x.block === 0).length,
    samePct: Math.min(100, d.samePct || 0),
  };
};
/** Places for the circles in a coin of radius 100. Everything right of `cut` is the open half. Biggest first, area = share bought. */
export const CUT = -28;
export const pack = (list) => {
  const R = 100,
    l = list.map((x, i) => ({ i, v: Math.max(0, x.pct || 0) })).sort((a, b) => b.v - a.v || a.i - b.i),
    all = l.reduce((s, x) => s + x.v, 0) || 1,
    out = Array(list.length);
  for (let fill = 0.5; fill > 0.05; fill *= 0.92) {
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647,
      room = Math.PI * R * R * 0.68 * fill,
      put = [];
    let ok = true;
    for (const x of l) {
      const r = Math.min(34, Math.max(2.6, Math.sqrt((room * x.v) / all / Math.PI)));
      let best = null,
        far = -1;
      for (let i = 0, hits = 0; i < 900 && hits < (put.length < 6 ? 10 : 3); i++) {
        const px = CUT + 6 + r + rnd() * (R - CUT - 12 - 2 * r),
          py = (rnd() * 2 - 1) * (R - 7 - r);
        if (Math.hypot(px, py) + r > R - 7 || put.some((p) => Math.hypot(p.x - px, p.y - py) < p.r + r + 2.6)) continue;
        hits++;
        const d = put.length
          ? Math.min(...put.map((p) => Math.hypot(p.x - px, p.y - py) - p.r - r))
          : 200 - Math.hypot(px - 30, py);
        if (d > far) {
          far = d;
          best = { x: px, y: py, r };
        }
      }
      if (!best) {
        ok = false;
        break;
      }
      put.push(best);
      out[x.i] = best;
    }
    if (ok) return out;
  }
  return out;
};
export const after = (x, born) => {
  if (x.block === 0) return 'launch block';
  const s = Math.max(0, Math.round((x.t - born) / 1000));
  return s < 1
    ? 'under 1 s'
    : s < 60
      ? `${s} s`
      : s < 3600
        ? `${Math.floor(s / 60)} min${s < 600 && s % 60 ? ` ${s % 60} s` : ''}`
        : s < 86400
          ? `${Math.floor(s / 3600)} h`
          : `${Math.floor(s / 86400)} d`;
};
export const share = (v) => (v == null ? '–' : v > 0 && v < 0.01 ? 'under 0.01%' : `${+v.toFixed(v < 1 ? 2 : 1)}%`);
export const headline = (d, s) => {
  const n = s.n,
    be = s.in === 1 ? 'is' : 'are';
  return n === 1
    ? [s.in ? '1' : '0', s.in ? 'The first buyer is still in.' : 'The first buyer has left.']
    : [
        String(s.in),
        d.max === n || !d.open
          ? `of the first ${n} buyers ${be} still in.`
          : `of its ${n} buyers so far ${be} still in.`,
      ];
};
export const plain = (v) => `${+v.toFixed(v < 1 ? 2 : 1)}%`;
/** "5.1%, all of it locked" */
export const holding = (t) => {
  const h = t.hold + t.locked;
  return h > 0
    ? `${plain(h)}${t.locked > 0.005 ? `, ${t.hold < 0.005 ? 'all' : plain(t.locked)} of it locked` : ''}`
    : 'nothing';
};
