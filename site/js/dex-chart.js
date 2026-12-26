// The candle chart: market value or price, volume, the moment of the bond, the creator's trades, live without redrawing.
import {
  createChart,
  customSeriesDefaultOptions,
  createSeriesMarkers,
  CrosshairMode,
  LineStyle,
} from '/lib/lightweight-charts.js';
import { money, api } from './common.js';
export const TFS = { '1s': 1, '15s': 15, '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
// four digits that matter; 0.0000151 is written $0.0₄4151 (four zeros after the point)
export const priceText = (v) => {
  if (!(v > 0)) return '$0';
  if (v >= 1) return v >= 1000 ? money(v) : '$' + v.toFixed(v < 100 ? 3 : 2);
  let z = Math.max(0, Math.ceil(-Math.log10(v)) - 1),
    d = Math.round(v * 10 ** (z + 4));
  if (d >= 1e4) {
    d = 1000;
    z--;
  }
  const t = String(d).padStart(4, '0').replace(/0+$/, '').padEnd(2, '0');
  return z < 3 ? `$0.${'0'.repeat(z)}${t}` : `$0.0${[...String(z)].map((c) => '₀₁₂₃₄₅₆₇₈₉'[c]).join('')}${t}`;
};
const p2 = (n) => String(n).padStart(2, '0');
const mix = (hex, a) =>
  hex +
  Math.round(a * 255)
    .toString(16)
    .padStart(2, '0');

// Own candles and volume bars: the step between them may be wide, the bodies stay slim. So 15 candles fill the picture without turning into blocks.
const slim = (s) => (s <= 4 ? Math.max(1, s * 0.8) : s <= 18 ? s * 0.76 : 13.7 + (s - 18) * 0.07);
class Bars {
  constructor(volume) {
    this.volume = volume;
    this.d = null;
    this.o = null;
  }
  renderer() {
    return this;
  }
  update(data, options) {
    this.d = data;
    this.o = options;
  }
  priceValueBuilder(r) {
    return this.volume ? [0, r.value] : [r.high, r.low, r.close];
  }
  isWhitespace(r) {
    return r[this.volume ? 'value' : 'close'] === undefined;
  }
  defaultOptions() {
    return { ...customSeriesDefaultOptions, up: '#fff', down: '#888' };
  }
  draw(target, y) {
    const d = this.d,
      o = this.o;
    if (!d?.visibleRange || !d.bars.length) return;
    target.useBitmapCoordinateSpace(({ context: c, horizontalPixelRatio: hx, verticalPixelRatio: vy }) => {
      const wick = Math.max(1, Math.floor(hx)),
        w = Math.max(wick, Math.round(slim(d.barSpacing) * hx)),
        body = (w - wick) % 2 ? w - 1 : w,
        base = this.volume ? Math.round(y(0) * vy) : 0;
      for (const up of [true, false]) {
        c.fillStyle = up ? o.up : o.down;
        for (let i = d.visibleRange.from; i < d.visibleRange.to; i++) {
          const b = d.bars[i],
            r = b.originalData;
          if (r.close >= r.open !== up) continue;
          const x = Math.round(b.x * hx);
          if (this.volume) {
            const t = Math.round(y(r.value) * vy);
            if (r.value > 0) c.fillRect(x - (body >> 1), Math.min(t, base - 1), body, Math.max(1, base - t));
            continue;
          }
          const h = Math.round(y(r.high) * vy),
            l = Math.round(y(r.low) * vy),
            a = Math.round(y(Math.max(r.open, r.close)) * vy),
            z = Math.round(y(Math.min(r.open, r.close)) * vy);
          c.fillRect(x - (wick >> 1), h, wick, Math.max(1, l - h));
          if (body > wick) c.fillRect(x - (body >> 1), a, body, Math.max(1, z - a));
        }
      }
    });
  }
}

// Lines from top to bottom at the moments the dex was paid or the coin bonded, with a word next to them.
class Moments {
  constructor(chart, at) {
    this.chart = chart;
    this.at = at;
    this.color = '#fff';
  }
  attached({ requestUpdate }) {
    this.again = requestUpdate;
  }
  updateAllViews() {}
  // the line lies behind the candles, the word before the grid on a small dark ground
  paneViews() {
    return ['bottom', 'top'].map((z) => ({
      zOrder: () => z,
      renderer: () => ({
        draw: (t) => t.useMediaCoordinateSpace(({ context: c, mediaSize: s }) => this.draw(c, s, z === 'top')),
      }),
    }));
  }
  draw(c, s, words) {
    let end = -1;
    c.strokeStyle = this.color;
    c.lineWidth = 1;
    c.font = "600 11px 'Mona Sans', system-ui, sans-serif";
    c.textBaseline = 'top';
    for (const [t, word] of this.at()) {
      const p = this.chart.timeScale().timeToCoordinate(t);
      if (p == null || p < 0 || p > s.width) continue;
      if (!words) {
        c.setLineDash([4, 4]);
        c.beginPath();
        c.moveTo(Math.round(p) + 0.5, 0);
        c.lineTo(Math.round(p) + 0.5, s.height);
        c.stroke();
        c.setLineDash([]);
        continue;
      }
      const w = c.measureText(word).width,
        x = p + w + 12 > s.width ? p - w - 7 : p + 7,
        y = p < end ? 20 : 4;
      c.fillStyle = '#070808';
      c.fillRect(x - 3, y - 2, w + 6, 15);
      c.fillStyle = this.color;
      c.fillText(word, x, y);
      end = p + w + 14;
    }
  }
}

export function dexChart(box, { mint, supply, theme, moments = [], onLegend, onHole }) {
  let tf = '1m',
    mode = 'mcap',
    rows = [],
    T = theme,
    busy = false,
    oldest = false,
    seq = 0,
    marks = [],
    hover = null,
    touched = false,
    slots = 0;
  const css = getComputedStyle(document.documentElement),
    v = (n) => css.getPropertyValue(n).trim();
  const phone = matchMedia('(max-width:900px)').matches,
    WIDE = phone ? 44 : 96;
  const local = (t) => new Date(t * 1000);
  const chart = createChart(box, {
    autoSize: true,
    layout: {
      background: { color: 'transparent' },
      textColor: v('--dim'),
      fontFamily: "'Mona Sans', system-ui, sans-serif",
      fontSize: 11,
      attributionLogo: true,
    },
    grid: { vertLines: { visible: false }, horzLines: { color: '#0f1111' } },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: '#4a524f', style: LineStyle.Solid, width: 1, labelBackgroundColor: '#2a302e' },
      horzLine: { color: '#4a524f', style: LineStyle.Solid, width: 1, labelBackgroundColor: '#2a302e' },
    },
    rightPriceScale: {
      borderVisible: false,
      entireTextOnly: true,
      scaleMargins: { top: 0.1, bottom: 0.22 },
      minimumWidth: phone ? 50 : 64,
    },
    timeScale: {
      borderVisible: false,
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 4,
      minBarSpacing: 0.8,
      maxBarSpacing: WIDE,
      tickMarkFormatter: (t, kind) => {
        const d = local(t);
        return kind < 2
          ? d.toLocaleDateString('en', { month: 'short', ...(kind === 0 && { year: 'numeric' }) })
          : kind === 2
            ? d.toLocaleDateString('en', { day: 'numeric', month: 'short' })
            : `${p2(d.getHours())}:${p2(d.getMinutes())}${kind === 4 ? ':' + p2(d.getSeconds()) : ''}`;
      },
    },
    localization: {
      timeFormatter: (t) => {
        const d = local(t);
        return `${d.toLocaleDateString('en', { day: 'numeric', month: 'short' })} ${p2(d.getHours())}:${p2(d.getMinutes())}${TFS[tf] < 60 ? ':' + p2(d.getSeconds()) : ''}`;
      },
    },
    handleScroll: { vertTouchDrag: false },
    kineticScroll: { touch: true, mouse: false },
  });
  const k = () => (mode === 'mcap' ? supply : 1);
  // three digits, and one or two more only when the steps on the scale need them
  let extra = 0;
  const cap = (x, e) => {
    for (const [n, u] of [
      [1e9, 'B'],
      [1e6, 'M'],
      [1e3, 'K'],
    ])
      if (x >= n * 0.9995) {
        const q = x / n;
        return `$${q.toFixed((q < 9.995 ? 2 : q < 99.95 ? 1 : 0) + e)}${u}`;
      }
    return money(x);
  };
  const fmt = (x) => (x < 0 ? '' : mode === 'price' ? priceText(x) : cap(x, extra));
  const value = (s) => parseFloat(s.slice(1)) * ({ B: 1e9, M: 1e6, K: 1e3 }[s.at(-1)] || 1);
  const steps = (l) => {
    if (mode === 'mcap' && l.length > 1) {
      const step = Math.abs(l[1] - l[0]),
        p = l.filter((x) => x >= 1e3);
      for (extra = 0; extra < 3 && p.some((x) => Math.abs(value(cap(x, extra)) - x) > step * 0.06);) extra++;
    }
    return l.map(fmt);
  };
  const candles = chart.addCustomSeries(new Bars(false), {
    // never zoom in on less than 2 %, else a move of nothing looks like a crash
    autoscaleInfoProvider: (base) => {
      const r = base(),
        p = r?.priceRange;
      if (p) {
        const m = (p.minValue + p.maxValue) / 2;
        if (p.maxValue - p.minValue < m * 0.02) {
          p.minValue = m * 0.99;
          p.maxValue = m * 1.01;
        }
      }
      return r;
    },
    priceLineStyle: LineStyle.Dotted,
    priceFormat: { type: 'custom', minMove: 1e-14, formatter: fmt, tickmarksFormatter: steps },
  });
  const vol = chart.addCustomSeries(new Bars(true), {
    priceScaleId: 'vol',
    priceLineVisible: false,
    lastValueVisible: false,
    priceFormat: { type: 'custom', formatter: (x) => money(x) },
  });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.87, bottom: 0 }, visible: false });
  const markers = createSeriesMarkers(candles, []);
  // each moment sits on the last candle that began before it, and only when it lies inside what we have
  const lines = new Moments(chart, () =>
    rows.length
      ? moments
          .filter((m) => m.at / 1000 >= rows[0][0])
          .sort((a, b) => a.at - b.at)
          .map((m) => {
            const t = m.at / 1000;
            let a = 0,
              b = rows.length - 1;
            while (a < b) {
              const q = (a + b + 1) >> 1;
              rows[q][0] <= t ? (a = q) : (b = q - 1);
            }
            return [rows[a][0], m.word];
          })
      : [],
  );
  candles.attachPrimitive(lines);

  const paint = () => {
    candles.applyOptions({ up: T.up, down: T.down, color: T.own, priceLineColor: T.own });
    vol.applyOptions({ up: mix(T.up, 0.22), down: mix(T.down, 0.22) });
    lines.color = T.own;
    lines.again?.();
  };
  const c1 = (r) => ({ time: r[0], open: r[1] * k(), high: r[2] * k(), low: r[3] * k(), close: r[4] * k() });
  const v1 = (r) => ({ time: r[0], value: r[5] ?? undefined, open: r[1], close: r[4] });
  const draw = () => {
    candles.setData(rows.map(c1));
    vol.setData(rows.map(v1));
    drawMarks();
    legend();
  };
  const drawMarks = () => {
    if (!rows.length) return markers.setMarkers([]);
    const s = TFS[tf],
      m = new Map(),
      first = rows[0][0];
    for (const t of marks) {
      const at = Math.floor(t.t / 1000 / s) * s;
      if (at < first) continue;
      const id = at + t.side,
        x = m.get(id) || { at, side: t.side, usd: 0 };
      x.usd += t.usd || 0;
      m.set(id, x);
    }
    const all = [...m.values()].sort((a, b) => a.at - b.at),
      last = all.at(-1),
      size = slots ? 0.5 : 0.7; // words only on one or two, else they lie over each other
    markers.setMarkers(
      all.map((x) => ({
        time: x.at,
        position: x.side === 'buy' ? 'belowBar' : 'aboveBar',
        shape: x.side === 'buy' ? 'arrowUp' : 'arrowDown',
        color: v('--text'),
        size,
        text: all.length < 3 ? `creator ${x.side === 'buy' ? 'bought' : 'sold'}` : x === last ? 'creator' : '',
      })),
    );
  };
  // the numbers of one candle, only while the mouse is on it
  const legend = () =>
    onLegend?.(
      hover && { o: hover[1] * k(), h: hover[2] * k(), l: hover[3] * k(), c: hover[4] * k(), v: hover[5], fmt },
    );
  const byTime = (t) => {
    let a = 0,
      b = rows.length - 1;
    while (a <= b) {
      const m = (a + b) >> 1;
      if (rows[m][0] === t) return rows[m];
      rows[m][0] < t ? (a = m + 1) : (b = m - 1);
    }
    return null;
  };
  chart.subscribeCrosshairMove((p) => {
    const h = p.time && p.point ? byTime(p.time) : null;
    if (h !== hover) {
      hover = h;
      legend();
    }
  });
  let asked = false;
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
    if (!asked) {
      asked = true;
      requestAnimationFrame(() => {
        asked = false;
        hole();
      });
    }
  });
  for (const e of ['wheel', 'pointerdown']) box.addEventListener(e, () => (touched = true), { passive: true });
  chart.timeScale().subscribeVisibleLogicalRangeChange(async (r) => {
    if (!r || r.from > 15 || busy || oldest || rows.length < 100) return;
    busy = true;
    const me = seq;
    try {
      const more = await api(`/coin/${mint}/candles?tf=${tf}&to=${rows[0][0] - 1}&limit=500`);
      if (me !== seq) return;
      const old = more.filter((x) => x[0] < rows[0][0]);
      if (!old.length) oldest = true;
      else {
        rows = join(old.concat(rows));
        draw();
      }
    } catch {
      oldest = true;
    } finally {
      if (me === seq) busy = false;
    }
  });

  // Few candles: they begin at the left edge and are spread over the width, with a little room to grow. Many: the newest stand at the right.
  const fit = () => {
    const w = box.clientWidth - (phone ? 50 : 64),
      most = w / (phone ? 5.5 : 7),
      n = rows.length;
    slots = 0;
    if (n + 2 < most) {
      slots = Math.max(w / WIDE, 8);
      while (slots < n + 2) slots *= 1.16;
      slots = Math.min(slots, most);
    }
    chart
      .timeScale()
      .setVisibleLogicalRange(slots ? { from: -0.7, to: slots - 0.7 } : { from: n + 2.5 - most, to: n + 2.5 });
  };
  // is the first candle we have in the picture? null = there is none at all
  const hole = () => {
    if (!rows.length) return onHole?.(null);
    const x = chart.timeScale().timeToCoordinate(rows[0][0]);
    onHole?.(x != null && x >= 0 ? rows[0][0] : 0);
  };
  // Single moments of the past (no money known) have one price only: they begin where the one before ended.
  const join = (l) => {
    for (let i = 1; i < l.length; i++) {
      const r = l[i];
      if (r[5] == null) {
        r[1] = l[i - 1][4];
        r[2] = Math.max(r[1], r[2]);
        r[3] = Math.min(r[1], r[3]);
      }
    }
    return l;
  };
  // look again whether older prices came in; the picture only changes when there is really more
  const past = async () => {
    if (busy || !rows.length || (oldest && rows.length > 300)) return;
    const me = seq,
      t = tf,
      got = await api(`/coin/${mint}/candles?tf=${t}&limit=500`),
      old = got.filter((r) => r[0] < rows[0][0]);
    if (me !== seq || busy || !old.length) return;
    const r = chart.timeScale().getVisibleLogicalRange(),
      soft = !touched && slots;
    if (soft) {
      box.classList.remove('on');
      await new Promise((r) => setTimeout(r, 200));
      if (me !== seq) return box.classList.add('on');
    }
    rows = join(old.concat(rows));
    draw();
    if (soft) fit();
    else if (r) chart.timeScale().setVisibleLogicalRange({ from: r.from + old.length, to: r.to + old.length });
    hole();
    box.classList.add('on');
  };
  const load = async (next = tf, keep, early) => {
    const me = ++seq;
    tf = next;
    busy = true;
    oldest = false;
    hover = null;
    let got = early;
    try {
      got ||= await api(`/coin/${mint}/candles?tf=${tf}&limit=500`);
    } catch (e) {
      if (me === seq) busy = false;
      throw e;
    }
    if (me !== seq) return rows.length;
    rows = join(got);
    busy = false;
    chart.applyOptions({ timeScale: { secondsVisible: TFS[tf] < 60 } });
    draw();
    if (!keep) {
      touched = false;
      chart.priceScale('right').applyOptions({ autoScale: true });
      fit();
    }
    hole();
    return rows.length;
  };
  // all trades of one frame together: only candles that changed are drawn again
  const trades = (list) => {
    if (busy || !list.length) return;
    const s = TFS[tf],
      from = Math.max(0, rows.length - 1);
    let last = false,
      grew = false;
    for (const t of list) {
      if (!(t.price > 0)) continue;
      const at = Math.floor(t.t / 1000 / s) * s;
      let r = rows.at(-1);
      if (r && at < r[0]) {
        const o = byTime(at);
        if (o) {
          o[2] = Math.max(o[2], t.price);
          o[3] = Math.min(o[3], t.price);
          o[5] = (o[5] || 0) + (t.usd || 0);
        }
        continue;
      } // came late: counted, shown at the next redraw
      if (!r || at > r[0]) {
        const o = r ? r[4] : t.price;
        r = [at, o, o, o, o, 0];
        rows.push(r);
        grew = true;
      }
      r[4] = t.price;
      r[2] = Math.max(r[2], t.price);
      r[3] = Math.min(r[3], t.price);
      r[5] = (r[5] || 0) + (t.usd || 0);
      last = true;
    }
    if (!last) return;
    for (let i = from; i < rows.length; i++) {
      candles.update(c1(rows[i]));
      vol.update(v1(rows[i]));
    }
    if (grew && !touched && (slots || rows.length < 3)) fit();
    if (hover) legend();
  };
  paint();
  return {
    load,
    past,
    trades,
    get tf() {
      return tf;
    },
    get rows() {
      return rows;
    },
    setMode: (m) => {
      mode = m;
      draw();
      chart.priceScale('right').applyOptions({ autoScale: true });
    },
    setTheme: (t) => {
      T = t;
      paint();
      draw();
    },
    setSupply: (s) => {
      if (s && s !== supply) {
        supply = s;
        draw();
      }
    },
    setMoments: (l) => {
      moments = l;
      lines.again?.();
    },
    setMarks: (l) => {
      marks = l;
      drawMarks();
    },
    off: () => chart.remove(),
  };
}
