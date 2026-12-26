// One colour out of a coin's logo, made light enough to read on black and to carry black text.
const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
const toLab = (r, g, b) => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const toRgb = (L, a, b) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};
const fits = (c) => c.every((v) => v >= -0.0005 && v <= 1.0005);
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const BG = 0.0024; // light of the page's black
const maxC = (L, h) => {
  let a = 0,
    b = 0.4;
  for (let i = 0; i < 14; i++) {
    const m = (a + b) / 2;
    fits(toRgb(L, m * Math.cos(h), m * Math.sin(h))) ? (a = m) : (b = m);
  }
  return a;
};

export const fromPixels = (px) => {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, a: 0, b: 0 }));
  let all = 0,
    lively = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 180) continue;
    all++;
    const [L, a, b] = toLab(lin(px[i]), lin(px[i + 1]), lin(px[i + 2])),
      C = Math.hypot(a, b);
    if (C < 0.055 || L < 0.22) continue;
    lively++;
    const k = Math.floor(((Math.atan2(b, a) / (2 * Math.PI) + 1) % 1) * 24),
      w = C * C;
    bins[k].w += w;
    bins[k].a += a * w;
    bins[k].b += b * w;
  }
  if (!all || lively / all < 0.05) return null; // black, white or grey logo
  let best = 0,
    at = 0;
  bins.forEach((_, i) => {
    const w = bins[i].w + 0.6 * (bins[(i + 1) % 24].w + bins[(i + 23) % 24].w);
    if (w > best) {
      best = w;
      at = i;
    }
  });
  const three = [at, (at + 1) % 24, (at + 23) % 24].map((i) => bins[i]),
    W = three.reduce((s, x) => s + x.w, 0);
  const a = three.reduce((s, x) => s + x.a, 0) / W,
    b = three.reduce((s, x) => s + x.b, 0) / W,
    h = Math.atan2(b, a),
    C = Math.hypot(a, b);
  let pick = null;
  for (let L = 0.7; L <= 0.9; L += 0.02) {
    const c = Math.min(maxC(L, h) * 0.97, Math.max(0.12, C * 1.25)),
      rgb = toRgb(L, c * Math.cos(h), c * Math.sin(h));
    if ((lum(rgb) + 0.05) / (BG + 0.05) < 7.2) continue;
    if (!pick || c > pick.c + 0.002) pick = { c, rgb };
  }
  if (!pick) return null;
  const hex =
    '#' +
    pick.rgb
      .map((v) =>
        Math.min(255, Math.max(0, gam(Math.max(0, v))))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  const deg = ((h * 180) / Math.PI + 360) % 360,
    red = Math.abs(((deg - 25 + 540) % 360) - 180) < 48; // too near to our "down" red
  return { hex, red };
};
export const ownColor = (src) =>
  new Promise((ok) => {
    if (!src) return ok(null);
    const i = new Image();
    i.onerror = () => ok(null);
    i.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 28;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(i, 0, 0, 28, 28);
        ok(fromPixels(x.getImageData(0, 0, 28, 28).data));
      } catch {
        ok(null);
      }
    };
    i.src = src;
  });
