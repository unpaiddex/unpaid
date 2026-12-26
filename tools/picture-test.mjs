// Pictures made to blow up the memory are refused, normal ones are drawn.  node tools/picture-test.mjs
import sharp from 'sharp';
import { picture, tooHeavy } from '../server/engine/meta.mjs';
let ok = 0,
  bad = 0;
const is = (what, good, more = '') => {
  good ? ok++ : bad++;
  console.log(`  ${good ? 'ok  ' : 'BAD '}  ${what} ${good ? '' : more}`);
};
const flat = (w, h, channels = 4) =>
  sharp({
    create: { width: w, height: h, channels, background: { r: 20, g: 200, b: 90, alpha: 0.5 } },
    limitInputPixels: false,
  });
const no = async (what, buf) => {
  const t = Date.now(),
    why = await picture(buf).then(
      () => null,
      (e) => e.message,
    );
  is(`refused: ${what} (${Math.round(buf.length / 1e3)} KB)`, why && Date.now() - t < 1000, 'was drawn');
};
const yes = async (what, buf, w, h) => {
  const m = await picture(buf, w, h).then(
    (b) => sharp(b).metadata(),
    (e) => ({ why: e.message }),
  );
  is(`drawn: ${what}`, m.format === 'webp' && m.width <= (w || 256), JSON.stringify(m));
};

await no(
  '16 bit png in layers, 40 million pixels',
  await flat(6300, 6300).toColourspace('rgb16').png({ progressive: true, compressionLevel: 3 }).toBuffer(),
);
await no(
  '16 bit png in layers, 9 million pixels',
  await flat(3000, 3000).toColourspace('rgb16').png({ progressive: true, compressionLevel: 3 }).toBuffer(),
);
await no('webp with 25 million pixels', await flat(4990, 4990).webp({ lossless: true, effort: 0 }).toBuffer());
await no('gif with 25 million pixels', await flat(4990, 4990, 3).gif({ effort: 1 }).toBuffer());
await no('jpeg in layers, 25 million pixels', await flat(4990, 4990, 3).jpeg({ progressive: true }).toBuffer());
await no(
  'svg',
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="99" height="99"><rect width="99" height="99"/></svg>'),
);
await no('not a picture', Buffer.from('<html>'.repeat(50)));
await yes('normal logo', await flat(1024, 1024).png().toBuffer());
await yes('logo in layers', await flat(1024, 1024).png({ progressive: true }).toBuffer());
await yes('photo from a phone, turned', await flat(4032, 3024, 3).jpeg().withMetadata({ orientation: 6 }).toBuffer());
await yes('wide banner', await flat(1500, 500, 3).webp().toBuffer(), 1200, 400);
await yes('small gif', await flat(300, 300, 3).gif().toBuffer());
is('no size at all is too heavy', tooHeavy({ format: 'png' }));
await Promise.all(
  Array.from({ length: 20 }, (_, i) => picture(i % 2 ? Buffer.from('x') : Buffer.from('y')).catch(() => {})),
);
await yes('one after twenty broken ones', await flat(64, 64).png().toBuffer());
console.log(`\n${ok} ok, ${bad} bad`);
process.exit(bad ? 1 : 0);
