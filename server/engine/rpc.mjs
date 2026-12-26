// Asks Solana questions over several free servers, slowly enough that none of them throws us out.
export function createRpc(urls, log) {
  const src = urls.map((url) => ({
    url,
    host: new URL(url).host,
    wait: 0,
    bad: 0,
    next: 0,
    shut: {},
    hits: {},
    gap: /mainnet-beta/.test(url) ? 280 : 200,
    max: /publicnode/.test(url) ? 10 : 100,
  }));
  let clock = null,
    asked = 0,
    failed = 0;
  const queue = { hi: [], lo: [] };
  let running = 0;
  // Our own clock can be wrong (it was 52 s slow on the first computer), so the time comes from the servers' answers.
  const now = () => Date.now() + (clock || 0);
  const send = async (s, method, params) => {
    asked++;
    const t0 = Date.now();
    const r = await fetch(s.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(12e3),
    });
    const d = Date.parse(r.headers.get('date') || '');
    if (d) {
      const off = d + 500 - (t0 + Date.now()) / 2;
      clock = clock == null || Math.abs(clock - off) > 5000 ? off : clock * 0.9 + off * 0.1;
    }
    const text = await r.text(),
      much = r.status === 429 || /"code": ?(429|-32005)/.test(text.slice(0, 200));
    // Too many: usually only for this one kind of question, so only that kind waits (longer each time), the rest goes on.
    if (much) {
      const n = (s.hits[method] = Math.min(4, (s.hits[method] || 0) + 1));
      s.shut[method] = Date.now() + 700 * 2 ** n;
      throw new Error('429 ' + s.host);
    }
    s.hits[method] = 0;
    let o;
    try {
      o = JSON.parse(text);
    } catch {
      throw new Error('no answer from ' + s.host);
    }
    if (o.error) throw Object.assign(new Error(o.error.message || 'rpc'), { code: o.error.code });
    return o.result;
  };
  const one = async (method, params, { size = 1, only, until = 20e3 } = {}) => {
    let err;
    const end = Date.now() + until;
    for (let n = 0; n < 6 && Date.now() < end;) {
      const fit = src.filter((s) => s.max >= size && (!only || s.host.includes(only))),
        free = fit.filter((s) => (s.shut[method] || 0) <= Date.now());
      if (!free.length) {
        const t = Math.min(...fit.map((s) => s.shut[method]));
        if (t > end) break;
        await new Promise((r) => setTimeout(r, Math.max(50, t - Date.now())));
        continue;
      }
      // small questions first to the server that allows more of them (PublicNode), big ones to the one that takes 100 accounts at once
      const s = free.sort(
          (a, b) => (a.bad > 3) - (b.bad > 3) || (size <= 10 ? a.max - b.max : 0) || a.next - b.next,
        )[0],
        at = Math.max(Date.now(), s.next);
      if (at > end) break;
      s.next = at + s.gap;
      if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
      n++;
      try {
        const r = await send(s, method, params);
        s.bad = Math.max(0, s.bad - 1);
        return r;
      } catch (e) {
        err = e;
        failed++;
        if (!/^429/.test(e.message)) {
          s.bad = Math.min(5, s.bad + 1);
          if (e.code) throw e;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    }
    throw err || new Error('all servers are busy');
  };
  const pump = () => {
    while (running < 5) {
      const j = queue.hi.shift() || (running < 3 && queue.lo.shift());
      if (!j) return;
      running++;
      one(...j.a)
        .then(j.ok, j.no)
        .finally(() => {
          running--;
          pump();
        });
    }
  };
  const call = (method, params, o = {}) =>
    new Promise((ok, no) => {
      const q = o.lo ? queue.lo : queue.hi;
      if (q.length > 600) return no(new Error('too many questions waiting'));
      q.push({ a: [method, params, o], ok, no });
      pump();
    });
  // Many accounts at once, as raw bytes; null where nothing is there.
  const accounts = async (keys, o = {}) => {
    const out = [];
    for (let i = 0; i < keys.length; i += 100) {
      const part = keys.slice(i, i + 100);
      const r = await call('getMultipleAccounts', [part, { encoding: 'base64', commitment: 'confirmed' }], {
        size: part.length,
        ...o,
      });
      out.push(...r.value.map((a) => a && Object.assign(Buffer.from(a.data[0], 'base64'), { owner: a.owner })));
    }
    return out;
  };
  // All accounts of a coin can be 60 MB of text. It is read piece by piece and thrown away at once; `each` gets the raw bytes of every
  // account. One at a time, at most 80 MB and 25 seconds, else it gives up.
  let big = Promise.resolve(),
    bigs = 0;
  const scan = (method, params, each) => {
    if (bigs >= 6) return Promise.reject(new Error('too many big counts waiting'));
    bigs++;
    const job = big
      .then(async () => {
        const s = src.find((s) => /mainnet-beta/.test(s.host)) || src[0];
        if ((s.shut[method] || 0) > Date.now())
          await new Promise((r) => setTimeout(r, Math.min(9e3, s.shut[method] - Date.now())));
        asked++;
        const r = await fetch(s.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(25e3),
        });
        if (r.status !== 200) {
          failed++;
          s.shut[method] = Date.now() + 5000;
          await r.body?.cancel();
          throw new Error(r.status + ' ' + s.host);
        }
        const dec = new TextDecoder('latin1'),
          re = /"data":\["([A-Za-z0-9+/=]*)"/g;
        let rest = '',
          n = 0,
          size = 0;
        for await (const part of r.body) {
          size += part.length;
          if (size > 80e6) {
            await r.body.cancel().catch(() => {});
            throw new Error('too many holders to count');
          }
          rest += dec.decode(part, { stream: true });
          let m,
            end = 0;
          re.lastIndex = 0;
          while ((m = re.exec(rest))) {
            each(Buffer.from(m[1], 'base64'));
            n++;
            end = re.lastIndex;
          }
          rest = rest.slice(Math.max(end, rest.length - 400));
        }
        return n;
      })
      .finally(() => bigs--);
    big = job.catch(() => {});
    return job;
  };
  return {
    call,
    accounts,
    scan,
    now,
    stats: () => ({ asked, failed, waiting: queue.hi.length + queue.lo.length, clockOff: Math.round(clock || 0) }),
    clockKnown: () => clock != null,
  };
}
