// Asks the public servers of a chain. One that is slow or refuses rests a little, then the next one is asked.
export function asker(urls, log, { ms = 12e3 } = {}) {
  const rest = new Map(),
    st = { asked: 0, failed: 0 };
  let id = 0;
  const post = async (u, body) => {
    st.asked++;
    const r = await fetch(u, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(ms),
      }),
      s = await r.text();
    let o;
    try {
      o = JSON.parse(s);
    } catch {
      throw new Error(`${r.status} from ${new URL(u).host}`);
    }
    return o;
  };
  const turn = async (f) => {
    let err;
    const now = Date.now(),
      list = [...urls].sort((a, b) => (rest.get(a) > now ? 1 : 0) - (rest.get(b) > now ? 1 : 0));
    for (const u of list)
      try {
        return await f(u);
      } catch (e) {
        err = e;
        st.failed++;
        rest.set(u, Date.now() + 20e3);
      }
    throw err;
  };
  const call = (method, params = []) =>
    turn(async (u) => {
      const o = await post(u, { jsonrpc: '2.0', id: ++id, method, params });
      if (o.error || o.result === undefined)
        throw new Error(`${method} ${new URL(u).host}: ${String(o.error?.message || 'no answer').slice(0, 120)}`);
      return o.result;
    });
  /** Many calls to contracts in one question, through Multicall3, a public helper contract that stands at the same address on every chain. What a contract refuses is null. */
  const many = async (list, size = 40) => {
    const out = [];
    for (let i = 0; i < list.length; i += size) {
      const part = list.slice(i, i + size),
        d = await call('eth_call', [{ to: MULTI, data: pack(part) }, 'latest']),
        l = unpack(d);
      if (l.length !== part.length) throw new Error('many: not all answers');
      out.push(...l);
    }
    return out;
  };
  return { call, many, stats: () => ({ ...st }) };
}
const MULTI = '0xca11bde05977b3631167028862be2a173976ca11',
  w = (n) => n.toString(16).padStart(64, '0');
// aggregate3((address,bool,bytes)[]): the list, where each entry begins, then address, "may fail" and the question itself
export const pack = (l) => {
  const e = l.map(([to, data]) => {
    const h = data.slice(2);
    return (
      to.slice(2).toLowerCase().padStart(64, '0') +
      w(1) +
      w(96) +
      w(h.length / 2) +
      h.padEnd(Math.ceil(h.length / 64) * 64, '0')
    );
  });
  let at = l.length * 32;
  return (
    '0x82ad56cb' +
    w(32) +
    w(l.length) +
    e
      .map((x) => {
        const r = w(at);
        at += x.length / 2;
        return r;
      })
      .join('') +
    e.join('')
  );
};
export const unpack = (d) => {
  const h = d.slice(2),
    n = (i) => parseInt(h.slice(i * 2, i * 2 + 64), 16),
    l = n(0),
    c = n(l),
    o = [];
  if (!(c >= 0 && c < 5000)) throw new Error('many: strange answer');
  for (let i = 0; i < c; i++) {
    const at = l + 32 + n(l + 32 + i * 32),
      ok = n(at),
      b = at + n(at + 32),
      len = n(b);
    o.push(ok && len ? '0x' + h.slice((b + 32) * 2, (b + 32 + len) * 2) : null);
  }
  return o;
};
export const hex = (n) => '0x' + Math.max(0, n).toString(16);
