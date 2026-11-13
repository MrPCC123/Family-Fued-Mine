// Round-trip test for app/js/qr.js: encode many strings, decode them with jsQR.
// Run:  cd tools && npm install && node test-qr.js
'use strict';
const path = require('path');
const jsQR = require('jsqr');
const QR = require(path.join(__dirname, '..', 'app', 'js', 'qr.js'));

function decode(text, ecl) {
  const qr = QR.encode(text, ecl);
  const scale = 6, border = 4;
  const dim = (qr.size + border * 2) * scale;
  const data = new Uint8ClampedArray(dim * dim * 4).fill(255);
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
    if (!qr.modules[y][x]) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const px = ((y + border) * scale + dy) * dim + (x + border) * scale + dx;
      data[px * 4] = data[px * 4 + 1] = data[px * 4 + 2] = 0;
    }
  }
  const res = jsQR(data, dim, dim);
  return { ok: !!res && res.data === text, got: res && res.data, version: qr.version, ecl: qr.ecl, mask: qr.mask };
}

const samples = [
  'http://192.168.0.139:8090/host?k=3fa9c1',
  'http://10.0.0.5:8091/host?k=abcdef',
  'http://172.16.254.201:65535/host?k=0a1b2c3d',
  'hello',
  'A',
  'Survey Showdown — سألنا ١٠٠ شخص',
  'x'.repeat(120),
  'https://example.com/' + 'path/'.repeat(40),
];
for (let n = 1; n <= 300; n += 7) samples.push(Array.from({ length: n }, (_, i) => String.fromCharCode(33 + ((i * 7 + n) % 90))).join(''));

let fail = 0;
const versions = new Set();
for (const ecl of ['L', 'M', 'Q', 'H']) {
  for (const s of samples) {
    const r = decode(s, ecl);
    versions.add(r.version);
    if (!r.ok) { fail++; console.log(`FAIL ecl=${ecl} v${r.version} mask${r.mask} len=${s.length} got=${JSON.stringify(r.got)}`); }
  }
}
console.log(`QR test: ${samples.length * 4 - fail}/${samples.length * 4} decoded correctly; versions covered: ${[...versions].sort((a, b) => a - b).join(',')}`);
process.exit(fail ? 1 : 0);
