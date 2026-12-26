// Asks Solana. One server slow or refusing: the next one is asked.
// pace: at least so many ms between two questions, rounds: how often all servers are tried.
export function createRpc(urls, { log = () => {}, timeout = 7000, pace = 0, rounds = 2 } = {}) {
  const rest = new Map();
  let n = 0,
    next = 0;
  const one = async (url, method, params) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
      signal: AbortSignal.timeout(timeout),
    });
    if (r.status === 429 || r.status === 403) rest.set(url, Date.now() + (r.status === 429 ? 3000 : 30000));
    const o = await r.json().catch(() => null);
    if (!o) throw Object.assign(Error(`${method}: no answer (${r.status})`), { net: true });
    if (o.error)
      throw Object.assign(Error(`${method}: ${o.error.message}`), {
        code: o.error.code,
        data: o.error.data,
        net: r.status === 429 || o.error.code === -32005,
      });
    return o.result;
  };
  const ask = async (method, params) => {
    if (pace) {
      const at = (next = Math.max(Date.now(), next + pace));
      if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
    }
    const now = Date.now(),
      order = [...urls].sort((a, b) => (rest.get(a) > now) - (rest.get(b) > now));
    let last;
    for (let round = 0; round < rounds; round++) {
      for (const u of order)
        try {
          return await one(u, method, params);
        } catch (e) {
          last = e;
        }
      if (round < rounds - 1) await new Promise((r) => setTimeout(r, round ? 2000 : 400));
    }
    log('solana did not answer', last?.message);
    throw last;
  };
  const accounts = async (keys, commitment = 'processed') => {
    const parts = [];
    for (let i = 0; i < keys.length; i += 10) parts.push(keys.slice(i, i + 10));
    const got = await Promise.all(
      parts.map((p) => ask('getMultipleAccounts', [p, { encoding: 'base64', commitment }])),
    );
    return {
      slot: Math.min(...got.map((g) => g.context.slot)),
      rows: got
        .flatMap((g) => g.value)
        .map((a) => a && { owner: a.owner, lamports: BigInt(a.lamports), data: Buffer.from(a.data[0], 'base64') }),
    };
  };
  return { ask, one, urls, accounts };
}
