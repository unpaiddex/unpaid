// Candles kept small: one block of numbers per coin, rows [t, open, high, low, close, usd, buys, sells], only where something was traded.
// usd is NaN where only a price was read out of the past, not all trades.
export const W = 8;
export class Table {
  constructor(max) {
    this.max = max;
    this.a = new Float64Array(W * 4);
    this.n = 0;
  }
  add(t, price, usd, buys, sells, prev) {
    const a = this.a;
    let i = (this.n - 1) * W;
    if (this.n && a[i] > t) {
      while (i >= 0 && a[i] > t) i -= W;
      if (i < 0 || a[i] !== t) return;
    } // a late one only goes into a row that is there
    else if (!this.n || a[i] < t) {
      const o = this.n ? a[i + 4] : (prev ?? price);
      this.row([t, o, Math.max(o, price), Math.min(o, price), price, 0, 0, 0]);
      i = (this.n - 1) * W;
    }
    const b = this.a;
    if (price > b[i + 2]) b[i + 2] = price;
    if (price < b[i + 3]) b[i + 3] = price;
    b[i + 4] = price;
    b[i + 5] += usd;
    b[i + 6] += buys;
    b[i + 7] += sells;
  }
  row(r) {
    if (this.n >= this.max) {
      const cut = Math.ceil(this.max / 5);
      this.a.copyWithin(0, cut * W, this.n * W);
      this.n -= cut;
    }
    if ((this.n + 1) * W > this.a.length) {
      const b = new Float64Array(Math.min(this.max, Math.ceil(this.n * 1.5) + 4) * W);
      b.set(this.a.subarray(0, this.n * W));
      this.a = b;
    }
    this.a.set(r, this.n * W);
    this.n++;
  }
  // older rows that arrive later (history read from the chain)
  before(rows) {
    const first = this.n ? this.a[0] : Infinity,
      keep = rows.filter((r) => r[0] < first).slice(-Math.max(0, this.max - this.n));
    if (!keep.length) return;
    const b = new Float64Array((keep.length + this.n + 4) * W);
    keep.forEach((r, i) => b.set(r, i * W));
    b.set(this.a.subarray(0, this.n * W), keep.length * W);
    this.a = b;
    this.n += keep.length;
  }
  trim(from) {
    let i = 0;
    while (i < this.n && this.a[i * W] < from) i++;
    if (i) {
      this.a = this.a.slice(i * W, this.n * W + W * 2);
      this.n -= i;
    }
  }
  // index of the last row at or before t, -1 when there is none
  at(t) {
    let lo = 0,
      hi = this.n;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      this.a[m * W] <= t ? (lo = m + 1) : (hi = m);
    }
    return lo - 1;
  }
  close(t) {
    const i = this.at(t);
    return i < 0 ? null : this.a[i * W + 4];
  }
  sum(from, col) {
    let s = 0;
    for (let i = this.n - 1; i >= 0 && this.a[i * W] >= from; i--) s += this.a[i * W + col] || 0;
    return s;
  }
  rows(from = -Infinity, to = Infinity) {
    const o = [];
    for (let i = 0; i < this.n; i++) {
      const t = this.a[i * W];
      if (t >= from && t < to) o.push(Array.from(this.a.subarray(i * W, i * W + W)));
    }
    return o;
  }
}
// Bigger candles out of smaller ones. rows: [t, o, h, l, c, v, ...] sorted; step in the same unit as t.
export const bigger = (rows, step) => {
  const out = [];
  let c;
  for (const r of rows) {
    const t = Math.floor(r[0] / step) * step;
    if (!c || c[0] !== t) out.push((c = [t, r[1], r[2], r[3], r[4], r[5], r[6] || 0, r[7] || 0]));
    else {
      if (r[2] > c[2]) c[2] = r[2];
      if (r[3] < c[3]) c[3] = r[3];
      c[4] = r[4];
      c[5] += r[5];
      c[6] += r[6] || 0;
      c[7] += r[7] || 0;
    }
  }
  return out;
};
