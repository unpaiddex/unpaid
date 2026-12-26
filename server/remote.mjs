// The engine interface, but the data comes from another running copy (for building and testing).
export async function create({ from, log }) {
  const get = async (p, q = {}) => {
    const u = new URL('/api' + p, from);
    for (const [k, v] of Object.entries(q)) if (v != null) u.searchParams.set(k, v);
    const r = await fetch(u, { signal: AbortSignal.timeout(15e3) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('engine copy answered ' + r.status);
    return r.json();
  };
  const subs = { tick: new Set(), trade: new Set(), open: new Set() };
  (async function listen() {
    for (;;) {
      try {
        const r = await fetch(new URL('/api/live?all=1', from));
        let buf = '';
        const dec = new TextDecoder();
        for await (const part of r.body) {
          buf += dec.decode(part, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const b = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.+)$/m.exec(b)?.[1],
              d = /^data: (.+)$/m.exec(b)?.[1];
            if (ev && d && subs[ev]) {
              const o = JSON.parse(d);
              for (const f of subs[ev]) f(o);
            }
          }
        }
      } catch (e) {
        log('waiting for the engine copy at', from);
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  })();
  return {
    status: (mint) => get('/status', { mint }),
    board: (q) => get('/board', q).then((r) => r?.coins || []),
    coin: (m) => get('/coin/' + m),
    candles: (m, tf, to, limit) => get(`/coin/${m}/candles`, { tf, to, limit }).then((r) => r || []),
    trades: (m, limit) => get(`/coin/${m}/trades`, { limit }).then((r) => r || []),
    holders: (m) => get(`/coin/${m}/holders`),
    xray: (m) => get(`/coin/${m}/xray`),
    search: (q) => get('/search', { q }).then((r) => r || []),
    on: (e, f) => {
      subs[e]?.add(f);
      return () => subs[e]?.delete(f);
    },
    remote: from,
  };
}
