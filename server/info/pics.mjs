// Pictures from strangers: looked at by content, redrawn as webp without any extra data, with a limit on the disk.
import sharp from 'sharp';
import { tooHeavy } from '../engine/meta.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

sharp.cache(false);
sharp.concurrency(1);
export const KINDS = { logo: { w: 256, h: 256 }, banner: { w: 1500, h: 500 } };
export const MAX_BYTES = 1.5e6,
  MAX_PIXELS = 12e6;
const magic = (b) =>
  b.length > 16 &&
  (b.readUInt32BE(0) === 0x89504e47
    ? 'png'
    : b.readUIntBE(0, 3) === 0xffd8ff
      ? 'jpeg'
      : /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))
        ? 'gif'
        : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'
          ? 'webp'
          : null);

export function createPics({ dir, inUse, log, maxTotal = 250e6, maxWaiting = 40e6, keep = 3600e3 }) {
  mkdirSync(dir, { recursive: true });
  const have = new Map();
  let total = 0,
    line = Promise.resolve(),
    queued = 0;
  for (const f of readdirSync(dir)) {
    const m = /^([0-9a-f]{40})\.webp$/.exec(f);
    if (!m) continue;
    const s = statSync(join(dir, f));
    have.set(m[1], { size: s.size, at: s.mtimeMs });
    total += s.size;
  }
  const drop = async (id) => {
    const p = have.get(id);
    if (!p) return;
    have.delete(id);
    total -= p.size;
    await unlink(join(dir, id + '.webp')).catch(() => {});
  };
  // Pictures nobody signed for go away after an hour, or earlier when there are too many.
  const tidy = async () => {
    const used = inUse(),
      loose = [...have].filter(([id]) => !used.has(id)).sort((a, b) => a[1].at - b[1].at);
    let sum = loose.reduce((n, [, p]) => n + p.size, 0);
    for (const [id, p] of loose)
      if (Date.now() - p.at > keep || sum > maxWaiting || total > maxTotal) {
        sum -= p.size;
        await drop(id);
      }
  };
  const timer = setInterval(() => tidy().catch((e) => log?.(e.message)), 600e3);
  timer.unref();
  const fail = (m, status = 400) => Object.assign(new Error(m), { status, plain: true });

  const draw = async (kind, buf) => {
    const { w, h } = KINDS[kind],
      kindOf = magic(buf);
    if (!kindOf) throw fail('Only PNG, JPG, WEBP or GIF pictures.');
    let out;
    try {
      const open = () => sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error', pages: 1, animated: false });
      const meta = await open().metadata();
      if (meta.format !== kindOf) throw fail('Only PNG, JPG, WEBP or GIF pictures.');
      if (!(meta.width >= 16 && meta.height >= 16)) throw fail('That picture is too small.');
      if (meta.width * meta.height > MAX_PIXELS || tooHeavy(meta)) throw fail('That picture has too many pixels.');
      out = await open()
        .rotate()
        .resize(w, h, { fit: 'cover' })
        .webp({ quality: 82, effort: 4 })
        .timeout({ seconds: 8 })
        .toBuffer();
    } catch (e) {
      if (e.plain) throw e;
      throw fail(
        /pixel limit/i.test(e.message) ? 'That picture has too many pixels.' : 'That picture could not be read.',
      );
    }
    const id = createHash('sha256').update(out).digest('hex').slice(0, 40);
    if (have.has(id)) {
      have.get(id).at = Date.now();
      return id;
    }
    if (total + out.length > maxTotal) {
      await tidy();
      if (total + out.length > maxTotal) throw fail('No room for more pictures right now.', 503);
    }
    const tmp = join(dir, id + '.tmp');
    await writeFile(tmp, out);
    await rename(tmp, join(dir, id + '.webp'));
    have.set(id, { size: out.length, at: Date.now() });
    total += out.length;
    tidy().catch(() => {});
    return id;
  };
  return {
    has: (id) => have.has(id),
    size: () => ({ files: have.size, bytes: total }),
    tidy,
    stop: () => clearInterval(timer),
    // one after the other, so that many pictures at once cannot eat the memory
    add(kind, buf) {
      if (queued >= 10) throw fail('Many pictures at once. Try again in a moment.', 503);
      queued++;
      const p = line.then(() => draw(kind, buf)).finally(() => queued--);
      line = p.catch(() => {});
      return p;
    },
  };
}
