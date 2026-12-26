// Draws a QR code (bytes, error correction M, up to 213 bytes). Nothing is loaded from outside.
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const EXP = new Uint8Array(512),
  LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const poly = (n) => {
  let p = [1];
  for (let i = 0; i < n; i++) {
    const q = [...p, 0];
    p.forEach((c, j) => {
      q[j + 1] ^= mul(c, EXP[i]);
    });
    p = q;
  }
  return p;
};
const rest = (data, gen) => {
  const r = [...data, ...Array(gen.length - 1).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = r[i];
    if (f)
      gen.forEach((g, j) => {
        r[i + j] ^= mul(g, f);
      });
  }
  return r.slice(data.length);
};
const marks = (v) => {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2,
    size = v * 4 + 17,
    step = Math.ceil((size - 13) / (n * 2 - 2)) * 2;
  return [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - (n - 2 - i) * step)];
};
const raw = (v) => {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (v >= 7) r -= 36;
  }
  return r;
};
export function qr(text, only) {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  const room = (v) => Math.floor(raw(v) / 8) - ECC[v] * BLOCKS[v];
  while (v < 11 && room(v) * 8 < 4 + (v < 10 ? 8 : 16) + bytes.length * 8) v++;
  if (v > 10) throw Error('too long for this code');
  const bits = [],
    put = (x, n) => {
      for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1);
    };
  put(4, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  const cap = room(v) * 8;
  put(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) put(p, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  // blocks
  const nb = BLOCKS[v],
    total = Math.floor(raw(v) / 8),
    short = nb - (total % nb),
    len = Math.floor(total / nb) - ECC[v],
    gen = poly(ECC[v]),
    blocks = [];
  let k = 0;
  for (let i = 0; i < nb; i++) {
    const d = data.slice(k, (k += len + (i < short ? 0 : 1)));
    blocks.push([d, rest(d, gen)]);
  }
  const out = [];
  for (let i = 0; i <= len; i++) for (const [d] of blocks) if (i < d.length) out.push(d[i]);
  for (let i = 0; i < ECC[v]; i++) for (const [, e] of blocks) out.push(e[i]);
  // fixed parts
  const n = v * 4 + 17,
    m = Array.from({ length: n }, () => Array(n).fill(0)),
    fix = m.map((r) => r.map(() => false)),
    set = (x, y, on) => {
      m[y][x] = on ? 1 : 0;
      fix[y][x] = true;
    };
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [n - 4, 3],
    [3, n - 4],
  ])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx,
          y = cy + dy,
          d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && y >= 0 && x < n && y < n) set(x, y, d !== 2 && d !== 4);
      }
  const al = marks(v);
  al.forEach((x, i) =>
    al.forEach((y, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  const format = (mask) => {
    const d = (0 << 3) | mask;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412,
      g = (i) => (b >> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, g(i));
    set(8, 7, g(6));
    set(8, 8, g(7));
    set(7, 8, g(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, g(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, g(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, g(i));
    set(8, n - 8, 1);
  };
  format(0);
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25);
    const b = (v << 12) | r;
    for (let i = 0; i < 18; i++) {
      const a = n - 11 + (i % 3),
        c = Math.floor(i / 3),
        on = (b >> i) & 1;
      set(a, c, on);
      set(c, a, on);
    }
  }
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let w = 0; w < n; w++)
      for (let j = 0; j < 2; j++) {
        const x = right - j,
          y = ((right + 1) & 2) === 0 ? n - 1 - w : w;
        if (!fix[y][x] && i < out.length * 8) {
          m[y][x] = (out[i >> 3] >> (7 - (i & 7))) & 1;
          i++;
        }
      }
  }
  // the mask that scans best
  const MASK = [
    (x, y) => (x + y) % 2,
    (x, y) => y % 2,
    (x) => x % 3,
    (x, y) => (x + y) % 3,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => ((x * y) % 2) + ((x * y) % 3),
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
  ];
  const flip = (f) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fix[y][x] && f(x, y) === 0) m[y][x] ^= 1;
  };
  const cost = () => {
    let c = 0,
      dark = 0;
    for (let a = 0; a < n; a++)
      for (const get of [(b) => m[a][b], (b) => m[b][a]]) {
        let run = 1;
        for (let b = 1; b <= n; b++)
          if (b < n && get(b) === get(b - 1)) run++;
          else {
            if (run >= 5) c += run - 2;
            run = 1;
          }
        const s = Array.from({ length: n }, (_, b) => get(b)).join('');
        for (const p of ['10111010000', '00001011101'])
          for (let z = s.indexOf(p); z >= 0; z = s.indexOf(p, z + 1)) c += 40;
      }
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        dark += m[y][x];
        if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) c += 3;
      }
    return c + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  };
  let top = null;
  MASK.forEach((f, j) => {
    if (only != null && j !== only) return;
    flip(f);
    format(j);
    const c = cost();
    if (!top || c < top.c) top = { c, j };
    flip(f);
  });
  flip(MASK[top.j]);
  format(top.j);
  return m;
}
export function qrSvg(text, size = 208) {
  const m = qr(text),
    n = m.length + 8,
    NS = 'http://www.w3.org/2000/svg',
    s = document.createElementNS(NS, 'svg'),
    bg = document.createElementNS(NS, 'path'),
    p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', `0 0 ${n} ${n}`);
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('shape-rendering', 'crispEdges');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'Code to pay with a wallet on your phone');
  bg.setAttribute('d', `M0 0h${n}v${n}H0z`);
  bg.setAttribute('fill', '#fff');
  p.setAttribute('fill', '#000');
  p.setAttribute('d', m.flatMap((r, y) => r.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join(''));
  s.append(bg, p);
  return s;
}
