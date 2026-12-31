// Publishes the game (the app/ folder only) to the family's web link on GitHub Pages:
//   https://mrpcc123.github.io/Family-Fued-Mine/
// Run: node tools/publish.js "what changed"
// Uses this PC's saved GitHub sign-in. The project's own history stays local.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const REPO = 'https://github.com/MrPCC123/Family-Fued-Mine.git';
const APP = path.join(__dirname, '..', 'app');
const note = process.argv[2] || 'Update the game';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-publish-'));
const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
execFileSync('git', ['clone', '-q', REPO, dir], { stdio: 'inherit' });
git('checkout', '-q', '-B', 'main');
fs.readdirSync(dir).forEach(f => { if (f !== '.git') fs.rmSync(path.join(dir, f), { recursive: true }); });
fs.cpSync(APP, dir, { recursive: true });

// browsers keep files for 10 minutes: a version on every script and style means nobody gets a mix of old and new
const v = Date.now().toString(36);
['index.html', 'host.html', 'buzz.html'].forEach(f => {
  const p = path.join(dir, f);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/((?:src|href)="(?:js|css)\/[^"?]+)"/g, '$1?v=' + v + '"'));
});
fs.writeFileSync(path.join(dir, '.nojekyll'), '');
fs.writeFileSync(path.join(dir, 'README.md'), [
  '# Survey Showdown', '', 'A family survey game for the TV, hosted from one phone.', '',
  '**Play: https://mrpcc123.github.io/Family-Fued-Mine/**', '',
  '1. Open the link on the laptop connected to the TV and click once (sound and full screen).',
  '2. Scan the QR code with the host\'s phone. Any Wi-Fi or mobile data works.',
  '3. Set up the teams on the phone and start.', ''
].join('\n'));
git('add', '-A');
git('-c', 'user.name=MrPCC123', '-c', 'user.email=MrPCC123@users.noreply.github.com', 'commit', '-q', '-m', note);
git('push', '-q', 'origin', 'main');
git('push', '-q', '-f', 'origin', 'main:gh-pages');       // the website is served from this branch
console.log('Published ' + git('rev-parse', '--short', 'HEAD') + ' (version ' + v + ')');
fs.rmSync(dir, { recursive: true, force: true });
