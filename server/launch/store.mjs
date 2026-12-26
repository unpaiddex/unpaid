// Where a new coin's picture and text live: on Arweave, so that they stay even when our server is off.
// Small files are free there (ArDrive's upload service, limits read from its own /v1/info). A file's address is known
// before it is sent, so nothing is uploaded until somebody has really signed a launch.
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto';

const UPLOAD = 'https://upload.ardrive.io/v1',
  b64 = (b) => Buffer.from(b).toString('base64url');
const sha384 = (b) => createHash('sha384').update(b).digest();
const deep = (x) => {
  // Arweave's "deep hash" over a nested list
  if (Array.isArray(x))
    return x.reduce((acc, y) => sha384(Buffer.concat([acc, deep(y)])), sha384(Buffer.from('list' + x.length)));
  const b = Buffer.from(x);
  return sha384(Buffer.concat([sha384(Buffer.from('blob' + b.length)), sha384(b)]));
};
const zig = (n) => {
  const out = [];
  let v = n * 2;
  while (v > 127) {
    out.push((v & 127) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return Buffer.from(out);
};
const word = (s) => {
  const b = Buffer.from(s);
  return Buffer.concat([zig(b.length), b]);
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

// turbo-gateway.com shows a file at once, arweave.net only after a while. The part after the slash works at every Arweave gateway.
export function createStore({
  log = () => {},
  gateway = 'https://turbo-gateway.com',
  tag = randomBytes(32).toString('hex'),
} = {}) {
  // `tag` only names who uploaded. No money is ever on it.
  const privateKey = createPrivateKey({
      key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(tag, 'hex')]),
      format: 'der',
      type: 'pkcs8',
    }),
    owner = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32);
  let max = 100 * 1024,
    shut = 0,
    asked = 0;
  /** Wraps a file. Gives its final address, nothing is sent yet. */
  const wrap = (data, type) => {
    data = Buffer.from(data);
    const list = [['Content-Type', type]],
      tags = Buffer.concat([zig(list.length), ...list.flatMap(([k, v]) => [word(k), word(v)]), Buffer.from([0])]);
    const sig = sign(null, deep(['dataitem', '1', '2', owner, '', '', tags, data]), privateKey),
      id = b64(createHash('sha256').update(sig).digest());
    return {
      id,
      url: `${gateway}/${id}`,
      bytes: Buffer.concat([
        Buffer.from([2, 0]),
        sig,
        owner,
        Buffer.from([0, 0]),
        u64(list.length),
        u64(tags.length),
        tags,
        data,
      ]),
    };
  };
  const send = async (item) => {
    const r = await fetch(UPLOAD + '/tx', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: item.bytes,
        signal: AbortSignal.timeout(20e3),
      }),
      t = await r.text();
    if (!r.ok) {
      shut = Date.now() + (r.status === 402 || r.status === 403 ? 6 * 3600e3 : 60e3);
      log('Arweave said no', r.status, t.slice(0, 200));
      throw Object.assign(new Error('Arweave ' + r.status), { status: r.status });
    }
    const got = JSON.parse(t).id;
    if (got !== item.id) throw new Error('Arweave gave another address');
    return item.url;
  };
  /** Ask for the files once, so that the gateway has them ready when pump.fun and the wallets come. */
  const warm = (urls, ms = 6000) =>
    Promise.allSettled(urls.map((u) => fetch(u, { signal: AbortSignal.timeout(ms) }).then((r) => r.arrayBuffer())));
  /** Is the free store open for us right now? */
  const open = async () => {
    if (Date.now() < shut) return false;
    if (Date.now() - asked > 3600e3)
      try {
        const o = await (await fetch(UPLOAD + '/info', { signal: AbortSignal.timeout(6e3) })).json();
        max = Math.min(100 * 1024, +o.freeUploadLimitBytes || 0);
        asked = Date.now();
      } catch {
        shut = Date.now() + 60e3;
        return false;
      }
    return max > 0;
  };
  return {
    wrap,
    send,
    open,
    warm,
    get max() {
      return max;
    },
    close: (ms) => {
      shut = Date.now() + ms;
    },
  };
}
